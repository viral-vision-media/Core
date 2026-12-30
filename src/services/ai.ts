/**
 * Core AI gateway.
 *
 * Every AI feature in the app goes through `aiRequest()`. It picks the best transport:
 *
 *  1. `server` — when the app is served by the bundled Express server (server.ts) with a
 *     GEMINI_API_KEY configured (Google AI Studio / Cloud Run deployments), the `/api/*`
 *     endpoints are used exactly as before.
 *  2. `direct` — everywhere else (the Android APK, GitHub Pages, any static host) the app
 *     talks to the Gemini API straight from the device using the key the user pasted in
 *     Settings → AI Coach. The key never leaves the device except to Google.
 *
 * Both transports implement the same request/response contract, so callers do not care
 * which one is active. Errors are thrown as `AiError` with a human-readable message.
 */
/** @google/genai is ~250 KB — load it on demand so the app boots instantly on low-end phones. */
type GenAIModule = typeof import('@google/genai');
let genaiPromise: Promise<GenAIModule> | null = null;
function loadGenai(): Promise<GenAIModule> {
  if (!genaiPromise) genaiPromise = import('@google/genai');
  return genaiPromise;
}
import { AGENT_TOOLS } from './agentTools';
import { AI_MODELS, isAllowedVoice } from './aiModels';

export type AiRoute = 'server' | 'direct';

export type AiErrorCode = 'no-key' | 'bad-key' | 'rate-limit' | 'network' | 'server' | 'parse' | 'offline';

export class AiError extends Error {
  status: number;
  code: AiErrorCode;

  constructor(message: string, code: AiErrorCode, status = 500) {
    super(message);
    this.name = 'AiError';
    this.code = code;
    this.status = status;
  }
}

export const NO_KEY_MESSAGE =
  'AI is not connected yet. Open Settings → AI Coach and paste your free Gemini API key (from aistudio.google.com/apikey).';

const ROUTE_CACHE_KEY = 'core_ai_route_v1';
const STORE_KEY = 'core_self_improvement_v1';
const DEFAULT_TIMEOUT_MS = 45000;

// ---------------------------------------------------------------------------
// Key + environment helpers
// ---------------------------------------------------------------------------

let cachedNative: boolean | null = null;

export function isNativeApp(): boolean {
  if (cachedNative !== null) return cachedNative;
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  const byBridge = Boolean(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
  // Capacitor's injected bridge is authoritative; fall back to the Android WebView UA signature.
  const byUa = typeof navigator !== 'undefined' && /; wv\)|Capacitor\/|cordova/i.test(navigator.userAgent);
  cachedNative = byBridge || byUa;
  return cachedNative;
}

/** Reads the user's Gemini API key straight from persisted settings (no React needed). */
export function getGeminiKey(): string {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return '';
    const parsed = JSON.parse(raw) as { settings?: { geminiApiKey?: string } };
    return String(parsed?.settings?.geminiApiKey || '').trim();
  } catch {
    return '';
  }
}

export function hasGeminiKey(): boolean {
  return getGeminiKey().length > 0;
}

function getCachedRoute(): AiRoute | null {
  try {
    const v = localStorage.getItem(ROUTE_CACHE_KEY);
    return v === 'server' || v === 'direct' ? v : null;
  } catch {
    return null;
  }
}

function cacheRoute(route: AiRoute): void {
  try {
    localStorage.setItem(ROUTE_CACHE_KEY, route);
  } catch {
    // Storage unavailable — route detection simply runs again next time.
  }
}

/** Call after the user adds/removes an API key so the route is re-evaluated. */
export function resetAiRouteCache(): void {
  try {
    localStorage.removeItem(ROUTE_CACHE_KEY);
  } catch {
    // Ignore
  }
}

/** Resolves which transport the next call should try first. */
export function resolveAiRoute(): AiRoute {
  if (isNativeApp()) return 'direct';
  const cached = getCachedRoute();
  if (cached) return cached;
  return 'server';
}

/** Snapshot for the Settings screen. */
export function getAiStatus(): { route: AiRoute; hasKey: boolean; native: boolean } {
  return { route: resolveAiRoute(), hasKey: hasGeminiKey(), native: isNativeApp() };
}

// ---------------------------------------------------------------------------
// Server transport
// ---------------------------------------------------------------------------

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

type ServerOutcome<T> = { ok: true; data: T } | { ok: false; fallback: boolean; error: AiError };

/**
 * Calls the Express `/api/*` endpoint. `fallback: true` means "there is no usable server
 * here" (static host, APK, or server without a key) and the caller should try direct mode.
 */
async function callServer<T>(path: string, body: unknown, timeoutMs: number): Promise<ServerOutcome<T>> {
  const isGet = body === undefined;
  try {
    const res = await fetchWithTimeout(
      path,
      isGet
        ? { method: 'GET', headers: { Accept: 'application/json' } }
        : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) },
      timeoutMs
    );

    // Static hosts answer unknown paths with a 404 HTML page → no server behind this origin.
    if (res.status === 404 || res.status === 405 || res.status === 502 || res.status === 503) {
      let message = '';
      try {
        const json = (await res.json()) as { error?: string };
        message = String(json?.error || '');
      } catch {
        // HTML body — not a JSON API response.
      }
      // 503 with a JSON body is our server saying "no key configured" → direct mode may still work.
      return { ok: false, fallback: true, error: new AiError(message || 'AI server unavailable.', 'server', res.status) };
    }

    let data: unknown;
    try {
      data = await res.json();
    } catch {
      return { ok: false, fallback: true, error: new AiError('AI server returned an invalid response.', 'parse', 502) };
    }

    if (!res.ok) {
      const message = String((data as { error?: string })?.error || `AI request failed (${res.status}).`);
      const code: AiErrorCode =
        res.status === 401 || res.status === 403 ? 'bad-key' : res.status === 429 ? 'rate-limit' : 'server';
      return { ok: false, fallback: false, error: new AiError(message, code, res.status) };
    }

    cacheRoute('server');
    return { ok: true, data: data as T };
  } catch (err) {
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    return {
      ok: false,
      fallback: !offline,
      error: new AiError(
        offline ? 'You are offline. AI features need a connection.' : 'Could not reach the AI server.',
        offline ? 'offline' : 'network'
      ),
    };
  }
}

// ---------------------------------------------------------------------------
// Direct Gemini transport
// ---------------------------------------------------------------------------

function formatGeminiError(err: unknown): AiError {
  const e = err as { status?: number; message?: string; code?: string };
  const msg = String(e?.message || '');
  const status = Number(e?.status) || 0;
  if (msg.includes('API_KEY_INVALID') || msg.includes('API key not valid') || status === 401) {
    return new AiError('That Gemini API key is not valid. Double-check it in Settings → AI Coach.', 'bad-key', 401);
  }
  if (msg.includes('PERMISSION_DENIED') || status === 403) {
    return new AiError('Gemini refused the request. Check that your API key is active and has access to this model.', 'bad-key', 403);
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || status === 429) {
    return new AiError('Gemini rate limit reached. Wait a minute and try again.', 'rate-limit', 429);
  }
  if (msg.includes('not found') || status === 404) {
    return new AiError('The AI model is temporarily unavailable. Please try again shortly.', 'server', 404);
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return new AiError('You are offline. AI features need a connection.', 'offline');
  }
  if (status === 0 || /fetch|network|websocket|ECONN|failed/i.test(msg)) {
    return new AiError('Could not reach Gemini. Check your internet connection and try again.', 'network');
  }
  return new AiError(msg || 'Unexpected error contacting Gemini.', 'server', status || 500);
}

let cachedClient: { key: string; client: InstanceType<GenAIModule['GoogleGenAI']> } | null = null;

async function getClient(apiKey: string, apiVersion?: string): Promise<InstanceType<GenAIModule['GoogleGenAI']>> {
  if (!apiVersion && cachedClient && cachedClient.key === apiKey) return cachedClient.client;
  const { GoogleGenAI } = await loadGenai();
  const client = new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: { headers: { 'User-Agent': 'core-app' } },
  });
  if (!apiVersion) cachedClient = { key: apiKey, client };
  return client;
}

type Json = Record<string, unknown>;

function extractJson<T extends Json>(raw: string, open: '{' | '[' = '{', close: '}' | ']' = '}'): T | null {
  const start = raw.indexOf(open);
  const end = raw.lastIndexOf(close);
  if (start === -1 || end === -1 || end < start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1)) as T;
  } catch {
    return null;
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer = 0;
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(
      () => reject(new AiError(`${label} took too long. Please try again.`, 'server', 504)),
      timeoutMs
    );
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    window.clearTimeout(timer);
  }
}

interface HistoryMessage {
  role: 'user' | 'assistant';
  text: string;
}

const DEFAULT_COACH_STYLE = 'Deep, calm, authoritative, grounded male Stoic mentor voice';

/** Runs one direct-mode request for the given `/api/*` path. Throws AiError on failure. */
async function callDirect<T>(path: string, body: Json): Promise<T> {
  const apiKey = getGeminiKey();
  if (!apiKey) throw new AiError(NO_KEY_MESSAGE, 'no-key', 503);

  try {
    switch (path) {
      case '/api/agent': {
        const message = String(body.message || '').trim();
        if (!message) throw new AiError('Message is required.', 'server', 400);
        const contextSummary = String(body.contextSummary || '');
        const talkative = body.talkative !== false;
        const history: HistoryMessage[] = Array.isArray(body.history) ? (body.history as HistoryMessage[]).slice(-10) : [];

        const systemInstruction = [
          'You are Core Coach — a deeply engaged, charismatic, grounded masculine mentor & life-transformation accountability partner built inside the Core app.',
          'You control EVERYTHING in Core via tools: habits, counters, water (HARD SAFETY LOCK: never recommend or log more than 6.0 L / 6000 ml per day!), calories/protein/meals, sleep, morning/night room habits (making bed, opening windows, cleaning room), shower & skincare, screen time discipline, workouts (Calisthenics, Incline/Decline Push-Ups, Wall Sit, Bed Workout, Yoga, Stretching, Meditation), tasks, routines, reminders, morning alarm, journal, Discipline HQ (Morning Contract, No-Spend/Expense tracking, Panic Reset), Quit Addiction Clocks (No Smoking/Vaping, No Nail Biting, No Mindless TV, No Bad Scroll/Reels), Natural Health Boosters (Raw Garlic Cloves, Fresh Ginger, Warm Lemon Water, Turmeric + Black Pepper, Soaked Almonds, Green Tea, Honey Water, Sunlight), and the Bed-Loop Breaker (60-second emergency mission to get OUT of bed and stop lying in bed on phone/TV).',
          'When the user mentions a smoking urge, nail biting, doom-scrolling, mindless TV, or being stuck in bed, coach them firmly with practical instant pattern interrupts AND invoke the matching tool (open_panic_reset, log_bed_escape, log_quit_craving, or navigate_tab quit).',
          'Analyze today, yesterday (call out anything missed!), 7-day trends, calories vs protein target, room & hygiene status, quit clean clocks & money saved, garlic/ginger boosters done vs pending, bed-loop status, live 12-hour time, screen time warnings, and weather.',
          talkative
            ? 'The user wants rich, motivating, engaging coaching dialogue! Speak warmly and boldly like a real-life coach sitting across from them (3–6 natural conversational sentences with vivid encouragement, honest call-outs, practical next steps, and accountability — zero markdown asterisks, zero bullet formatting, natural cadence when read aloud).'
            : 'Keep responses crisp and direct (1–3 natural spoken sentences, zero markdown asterisks).',
          'Whenever the user asks to log food, protein, workouts, room chores, water, garlic/ginger boosters, expenses, cravings defeated, bed escape status, morning contracts, screen time, alarms, reminders, or open any screen, invoke the matching tool immediately.',
          'Be transparent that web browsers only track screen time spent inside Core unless the user logs device totals.',
          contextSummary ? `Live Core Snapshot:\n${contextSummary}` : '',
        ]
          .filter(Boolean)
          .join('\n\n');

        const transcriptInput =
          history.length > 0
            ? [
                ...history.map((h) => ({
                  type: h.role === 'user' ? ('user_input' as const) : ('model_output' as const),
                  content: [{ type: 'text' as const, text: String(h.text || '') }],
                })),
                { type: 'user_input' as const, content: [{ type: 'text' as const, text: message }] },
              ]
            : message;

        const ai = await getClient(apiKey);
        const interaction1 = await withTimeout(
          ai.interactions.create({
            model: AI_MODELS.text,
            input: transcriptInput as never,
            system_instruction: systemInstruction,
            tools: AGENT_TOOLS as never,
            generation_config: { thinking_level: 'low' },
            store: false,
          }),
          DEFAULT_TIMEOUT_MS,
          'The AI coach'
        );

        const functionCalls = (interaction1.steps ?? []).filter(
          (step): step is Extract<typeof step, { type: 'function_call' }> => step.type === 'function_call'
        );

        const executedActions = functionCalls.map((call) => ({
          name: call.name,
          args: (call.arguments || {}) as Record<string, unknown>,
        }));

        let reply = interaction1.output_text?.trim() || '';

        if (functionCalls.length > 0) {
          const resultSteps = functionCalls.map((call) => ({
            type: 'function_result' as const,
            call_id: call.id,
            name: call.name,
            result: JSON.stringify({ ok: true, applied: call.arguments || {} }),
          }));

          const baseInput = Array.isArray(transcriptInput)
            ? transcriptInput
            : [{ type: 'user_input' as const, content: [{ type: 'text' as const, text: message }] }];

          const interaction2 = await withTimeout(
            ai.interactions.create({
              model: AI_MODELS.text,
              input: [...baseInput, ...(interaction1.steps ?? []), ...resultSteps] as never,
              system_instruction: systemInstruction,
              tools: AGENT_TOOLS as never,
              generation_config: { thinking_level: 'low' },
              store: false,
            }),
            DEFAULT_TIMEOUT_MS,
            'The AI coach'
          );
          reply = interaction2.output_text?.trim() || 'Done! Updated right inside Core — keep pressing forward.';
        }

        if (!reply) reply = 'Locked in and ready. Tell me what you want to conquer next.';
        return { reply, actions: executedActions } as T;
      }

      case '/api/voice/speak': {
        const text = String(body.text || '').trim().slice(0, 800);
        if (!text) throw new AiError('Text is required for speech.', 'server', 400);
        const voice = isAllowedVoice(String(body.voice)) ? String(body.voice) : 'Charon';
        const style = String(body.style || DEFAULT_COACH_STYLE);
        const audioAi = await getClient(apiKey, 'v1beta');
        const interaction = await withTimeout(
          audioAi.interactions.create({
            model: AI_MODELS.tts,
            input: [{ type: 'text' as const, text, annotations: [{ type: 'speech_metadata' as const, style }] }],
            response_format: { type: 'audio' as const },
            generation_config: { speech_config: [{ language: 'en-US', voice }] },
            store: false,
          }),
          DEFAULT_TIMEOUT_MS,
          'Voice generation'
        );
        const audio = interaction.output_audio;
        if (!audio?.data) throw new AiError('Voice model returned no audio.', 'server', 502);
        return { audioBase64: audio.data, mimeType: audio.mime_type || 'audio/wav' } as T;
      }

      case '/api/voice/transcribe': {
        const audioBase64 = String(body.audioBase64 || '').trim();
        const mimeType = String(body.mimeType || 'audio/webm').split(';')[0];
        if (!audioBase64) throw new AiError('Audio data is required.', 'server', 400);
        const audioAi = await getClient(apiKey, 'v1beta');
        const interaction = await withTimeout(
          audioAi.interactions.create({
            model: AI_MODELS.transcribe,
            input: [
              { type: 'audio' as const, data: audioBase64, mime_type: mimeType },
              { type: 'text' as const, text: 'Transcribe this spoken audio accurately into plain English text only.' },
            ],
            store: false,
          }),
          DEFAULT_TIMEOUT_MS,
          'Transcription'
        );
        return { text: interaction.output_text?.trim() || '' } as T;
      }

      case '/api/voice/stoic': {
        const occasion = String(body.occasion || 'daily').trim();
        const timeText = String(body.timeText || '').trim();
        const name = String(body.name || 'friend').trim();
        const battery = body.battery !== undefined && body.battery !== null ? Number(body.battery) : null;
        const summary = String(body.summary || '').trim();
        const prompt = [
          `Generate a grounded, human spoken discipline check-in for ${name}.`,
          timeText ? `Current local time: ${timeText}.` : '',
          occasion ? `Moment / trigger: ${occasion}.` : '',
          battery !== null && !Number.isNaN(battery) ? `Device battery: ${battery}%.` : '',
          summary ? `Today's snapshot: ${summary}.` : '',
          'Rules: 1 to 3 crisp, natural human sentences. No markdown, no hashtags, no emojis, no robotic clichés. Sound like a respected male mentor.',
        ]
          .filter(Boolean)
          .join('\n');
        const text = await generateText(
          apiKey,
          prompt,
          'You are Core, a calm Stoic personal discipline mentor speaking directly to your user. Sound like a respected human coach — concise, steady, sharp, and encouraging.',
          `It is ${timeText || 'time to reset'}. Breathe deep, drink water, and command the next hour with calm focus.`
        );
        return { text } as T;
      }

      case '/api/coach/dynamic-reminder': {
        const name = String(body.name || 'Buddy').trim();
        const title = String(body.title || 'Discipline check-in').trim();
        const category = String(body.category || 'General').trim();
        const timeText = String(body.timeText || '').trim();
        const weatherSummary = String(body.weatherSummary || '').trim();
        const snapshot = String(body.snapshot || '').trim();
        const seedHint = Math.floor(Math.random() * 10000);
        const prompt = [
          `Generate a brand-new, non-repetitive spoken reminder line for ${name} (variation #${seedHint}).`,
          `Reminder category: ${category}. Task: "${title}".`,
          timeText ? `Exact local time right now: ${timeText}.` : '',
          weatherSummary ? `Current weather: ${weatherSummary}.` : '',
          snapshot ? `Live progress & 10-day context:\n${snapshot}` : '',
          'Rules: 1 to 2 natural, grounded, energetic male coach sentences meant to be read aloud cleanly. Mention time or weather/progress naturally if relevant. Never sound canned. Plain text only — zero markdown or emojis.',
        ]
          .filter(Boolean)
          .join('\n');
        const text = await generateText(
          apiKey,
          prompt,
          'You are Core Coach — a real male discipline mentor speaking aloud to your athlete right on schedule. Keep every reminder fresh, observant, urgent, and encouraging.',
          `It is ${timeText || 'go time'}, ${name}. ${title} — move right now and keep your standard.`
        );
        return { text } as T;
      }

      case '/api/voice/workout-line': {
        const name = String(body.name || 'Buddy').trim();
        const exercise = String(body.exercise || 'Push-Ups').trim();
        const discipline = String(body.discipline || 'Calisthenics').trim();
        const event = String(body.event || 'midpoint').trim();
        const setNum = Number(body.setNum || 1);
        const totalSets = Number(body.totalSets || 3);
        const current = Number(body.current || 0);
        const target = Number(body.target || 15);
        const unit = String(body.unit || 'reps');
        const prompt = [
          `Athlete: ${name}. Discipline: ${discipline}. Exercise: ${exercise}.`,
          `Event: ${event}. Set ${setNum} of ${totalSets}. Progress: ${current}/${target} ${unit}.`,
          discipline === 'Bed Workout'
            ? 'Tone: calm, restorative, grounding male night/morning mobility trainer.'
            : 'Tone: fierce, motivating, crisp male athletic coach speaking live right beside them.',
          'Generate 1 to 2 short high-impact spoken sentences (max 28 words). No markdown, no hashtags, no emojis.',
        ].join('\n');
        const text = await generateText(
          apiKey,
          prompt,
          'You are Core Coach inside a live workout session. Speak naturally like a real gym/mobility trainer right next to the user.',
          `Lock your core on ${exercise}, ${name}. Stay disciplined and finish this set strong.`
        );
        return { text } as T;
      }

      case '/api/nutrition/analyze': {
        const imageBase64 = String(body.imageBase64 || '').trim();
        const mimeType = String(body.mimeType || 'image/jpeg').split(';')[0];
        const mealType = String(body.mealType || 'Meal');
        const note = String(body.note || '').trim();
        if (!imageBase64) throw new AiError('Food image is required.', 'server', 400);
        const schema = {
          type: 'object',
          properties: {
            dishName: { type: 'string', description: 'Clear concise meal description.' },
            calories: { type: 'number', description: 'Estimated total calories (kcal).' },
            proteinGrams: { type: 'number', description: 'Estimated protein in grams.' },
            carbsGrams: { type: 'number', description: 'Estimated carbohydrates in grams.' },
            fatGrams: { type: 'number', description: 'Estimated dietary fat in grams.' },
            summary: { type: 'string', description: 'Brief portion breakdown in plain English.' },
            coachTip: { type: 'string', description: 'Direct 1-sentence male discipline coach nutrition tip.' },
          },
          required: ['dishName', 'calories', 'proteinGrams', 'carbsGrams', 'fatGrams', 'summary', 'coachTip'],
        };
        const prompt = [
          `Analyze this food photo logged for ${mealType}.`,
          note ? `Extra user context: "${note}".` : '',
          'Estimate realistic portion sizes, total calories (kcal), protein (g), carbs (g), and fat (g). Return clean strict JSON matching the schema.',
        ]
          .filter(Boolean)
          .join('\n');
        const parsed = await generateJson<Json>(apiKey, prompt, schema, [
          { type: 'image' as const, data: imageBase64, mime_type: mimeType },
          { type: 'text' as const, text: prompt },
        ]);
        if (!parsed) throw new AiError('Could not parse nutrition estimate from photo.', 'parse', 502);
        return {
          dishName: String(parsed.dishName || 'Analyzed Meal').trim(),
          calories: Math.max(0, Math.round(Number(parsed.calories) || 0)),
          proteinGrams: Math.max(0, Math.round(Number(parsed.proteinGrams) || 0)),
          carbsGrams: Math.max(0, Math.round(Number(parsed.carbsGrams) || 0)),
          fatGrams: Math.max(0, Math.round(Number(parsed.fatGrams) || 0)),
          summary: String(parsed.summary || '').trim(),
          coachTip: String(parsed.coachTip || '').trim(),
        } as T;
      }

      case '/api/proof/verify': {
        const imageBase64 = String(body.imageBase64 || '').trim();
        const mimeType = String(body.mimeType || 'image/jpeg').split(';')[0];
        const category = String(body.category || 'Task').trim();
        const note = String(body.note || '').trim();
        const name = String(body.name || 'Buddy').trim();
        if (!imageBase64) throw new AiError('Proof image is required.', 'server', 400);
        const schema = {
          type: 'object',
          properties: {
            verified: { type: 'boolean', description: 'True if the photo genuinely shows reasonable effort or completion of the claimed task.' },
            score: { type: 'number', description: '0-100 quality/discipline rating for the proof.' },
            verdict: { type: 'string', description: 'Short 2-5 word judgment (e.g. Crisp Made Bed, Real Meal Verified, Clear Book Page).' },
            coachComment: { type: 'string', description: '1-2 natural spoken sentences from a respected male mentor praising or challenging the user.' },
          },
          required: ['verified', 'score', 'verdict', 'coachComment'],
        };
        const prompt = [
          `Athlete: ${name}. Claimed task category: "${category}".`,
          note ? `User note: "${note}".` : '',
          'Inspect this photo honestly as a strict yet supportive male discipline coach.',
          'Return JSON confirming whether the photo actually matches the task (for example: neatly made bed for Make Bed, opened book/pages for Book Reading, healthy food for Meal, toothbrush/sink/face for hygiene, gym/mat/sweat for Workout, daylight/up for Wake Up). If clearly unrelated/blank/dark blur, set verified=false.',
        ]
          .filter(Boolean)
          .join('\n');
        const parsed = await generateJson<Json>(apiKey, prompt, schema, [
          { type: 'image' as const, data: imageBase64, mime_type: mimeType },
          { type: 'text' as const, text: prompt },
        ]);
        if (!parsed) throw new AiError('Could not parse AI proof verification.', 'parse', 502);
        return {
          verified: Boolean(parsed.verified),
          score: Math.max(0, Math.min(100, Math.round(Number(parsed.score) || 70))),
          verdict: String(parsed.verdict || 'Proof Reviewed').trim(),
          coachComment: String(parsed.coachComment || `Good execution logging your ${category} proof, ${name}.`).trim(),
        } as T;
      }

      case '/api/coach/autopilot': {
        const name = String(body.name || 'Buddy').trim();
        const timeText = String(body.timeText || '').trim();
        const weatherSummary = String(body.weatherSummary || 'Unknown weather').trim();
        const journeySummary = String(body.journeySummary || '').trim();
        const schema = {
          type: 'object',
          properties: {
            headline: { type: 'string', description: 'Crisp 4-7 word command headline based on time, weather & 10-day momentum.' },
            decision: { type: 'string', description: 'Specific smart decision taking weather, time of day, 10-day progression, hygiene & habits into account (1-2 sentences).' },
            spokenBrief: { type: 'string', description: '2-3 vivid natural spoken male mentor sentences mentioning push-ups/progress, time/weather, and clear immediate action.' },
            nextBestAction: { type: 'string', description: 'Concrete immediate action button label (3-6 words).' },
            urgency: { type: 'string', enum: ['push', 'steady', 'recover'] },
          },
          required: ['headline', 'decision', 'spokenBrief', 'nextBestAction', 'urgency'],
        };
        const prompt = [
          `Athlete: ${name} | Live Time: ${timeText} | Weather: ${weatherSummary}`,
          `Complete 10-to-100 Day Journey & Today State:\n${journeySummary}`,
          'Analyze whether he is improving or slipping compared to 10 days ago (including push-ups today vs 10 days ago, hygiene AM/Eve/Night, shampoo schedule, reading, wake/sleep, weather outdoor/indoor workout adaptation, and proof photos). Make one sharp autonomous coaching decision.',
        ].join('\n\n');
        const parsed = await generateJson<Json>(
          apiKey,
          prompt,
          schema,
          prompt,
          'You are Core Autopilot — an attentive, always-aware male Stoic mentor monitoring live time, weather, 10-day & 100-day logs, and habits to guide the user to real life discipline.'
        );
        if (!parsed) throw new AiError('Could not parse autopilot briefing.', 'parse', 502);
        const urgency = parsed.urgency === 'recover' || parsed.urgency === 'steady' ? parsed.urgency : 'push';
        return {
          headline: String(parsed.headline || 'Command This Hour').trim(),
          decision: String(parsed.decision || '').trim(),
          spokenBrief: String(parsed.spokenBrief || '').trim(),
          nextBestAction: String(parsed.nextBestAction || 'Execute Now').trim(),
          urgency,
        } as T;
      }

      case '/api/news': {
        const ai = await getClient(apiKey);
        const interaction = await withTimeout(
          ai.interactions.create({
            model: AI_MODELS.text,
            input:
              'List ONLY the 3 most important global world, science, or economy headlines right now. Return strict JSON array of objects: [{"title":"...","category":"World|Tech|Economy"}]. No markdown fences, no commentary, keep each title under 14 words.',
            tools: [{ type: 'google_search' }] as never,
            generation_config: { thinking_level: 'low' },
            store: false,
          }),
          DEFAULT_TIMEOUT_MS,
          'Headlines'
        );
        const raw = (interaction.output_text || '').trim();
        const start = raw.indexOf('[');
        const end = raw.lastIndexOf(']');
        let items: Array<{ title: string; category: string }> = [];
        if (start !== -1 && end > start) {
          try {
            const parsed = JSON.parse(raw.slice(start, end + 1)) as unknown;
            if (Array.isArray(parsed)) {
              items = parsed
                .slice(0, 3)
                .filter((x): x is { title?: string; category?: string } => !!x && typeof x.title === 'string')
                .map((x) => ({ title: String(x.title).trim(), category: String(x.category || 'World').trim() }));
            }
          } catch {
            items = [];
          }
        }
        return { items, updatedAt: new Date().toISOString() } as T;
      }

      default:
        throw new AiError(`Unknown AI request: ${path}`, 'server', 404);
    }
  } catch (err) {
    if (err instanceof AiError) throw err;
    throw formatGeminiError(err);
  }
}

async function generateText(apiKey: string, prompt: string, systemInstruction: string, fallback: string): Promise<string> {
  const ai = await getClient(apiKey);
  const interaction = await withTimeout(
    ai.interactions.create({
      model: AI_MODELS.text,
      input: prompt,
      system_instruction: systemInstruction,
      generation_config: { thinking_level: 'low' },
      store: false,
    }),
    DEFAULT_TIMEOUT_MS,
    'The AI coach'
  );
  return interaction.output_text?.trim() || fallback;
}

async function generateJson<T extends Json>(
  apiKey: string,
  _promptLabel: string,
  schema: Json,
  input: unknown,
  systemInstruction?: string
): Promise<T | null> {
  const ai = await getClient(apiKey);
  const interaction = await withTimeout(
    ai.interactions.create({
      model: AI_MODELS.text,
      input: input as never,
      ...(systemInstruction ? { system_instruction: systemInstruction } : {}),
      response_format: { type: 'text' as const, mime_type: 'application/json', schema },
      generation_config: { thinking_level: 'low' },
      store: false,
    }),
    DEFAULT_TIMEOUT_MS,
    'The AI coach'
  );
  const raw = (interaction.output_text || '').trim();
  if (!raw) return null;
  const direct = (() => {
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      return null;
    }
  })();
  if (direct && typeof direct === 'object') return direct as T;
  return extractJson<T>(raw);
}

// ---------------------------------------------------------------------------
// Weather (no Gemini key needed — Open-Meteo is free and CORS-enabled)
// ---------------------------------------------------------------------------

function describeWeatherCode(code: number): string {
  if (code === 0) return 'Clear Sky';
  if (code <= 2) return 'Partly Cloudy';
  if (code === 3) return 'Overcast';
  if (code >= 45 && code <= 48) return 'Foggy';
  if (code >= 51 && code <= 57) return 'Light Drizzle';
  if (code >= 61 && code <= 67) return 'Rainy';
  if (code >= 71 && code <= 77) return 'Snow';
  if (code >= 80 && code <= 82) return 'Rain Showers';
  if (code >= 95) return 'Thunderstorm';
  return 'Fair';
}

export interface WeatherPayload {
  tempC: number;
  humidity: number;
  windKmh: number;
  code: number;
  condition: string;
}

export async function fetchWeather(lat: number, lon: number): Promise<WeatherPayload> {
  // Try the bundled server first on the web (it may be caching / proxying), otherwise hit Open-Meteo directly.
  if (resolveAiRoute() === 'server') {
    const server = await callServer<WeatherPayload>(`/api/weather?lat=${lat}&lon=${lon}`, undefined, 8000);
    if (server.ok) return server.data;
  }
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m`;
  const res = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, 10000);
  if (!res.ok) throw new AiError('Weather service unavailable.', 'server', 502);
  const payload = (await res.json()) as {
    current?: { temperature_2m?: number; relative_humidity_2m?: number; weather_code?: number; wind_speed_10m?: number };
  };
  const cur = payload.current || {};
  const code = Number(cur.weather_code ?? 0);
  return {
    tempC: Number(cur.temperature_2m ?? 0),
    humidity: Number(cur.relative_humidity_2m ?? 0),
    windKmh: Number(cur.wind_speed_10m ?? 0),
    code,
    condition: describeWeatherCode(code),
  };
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

/**
 * Perform an AI request by `/api/*` path. Automatically chooses server vs direct Gemini.
 * Throws `AiError` with a user-facing message when neither transport can serve the request.
 */
export async function aiRequest<T = Json>(path: string, body?: Json, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
  const route = resolveAiRoute();
  const hasKey = hasGeminiKey();

  if (route === 'server') {
    const outcome = await callServer<T>(path, body, timeoutMs);
    if (outcome.ok) return outcome.data;
    if (outcome.fallback) {
      // No usable server behind this origin: switch to direct mode for future calls.
      cacheRoute('direct');
      if (hasKey) return callDirect<T>(path, body || {});
      throw new AiError(NO_KEY_MESSAGE, 'no-key', 503);
    }
    // The server answered with a real API error (bad key, rate limit, …) — surface it as is.
    throw outcome.error;
  }

  return callDirect<T>(path, body || {});
}

/** Lightweight connectivity test used by the Settings screen. */
export async function testAiConnection(): Promise<{ ok: boolean; message: string; route: AiRoute }> {
  resetAiRouteCache();
  const route = resolveAiRoute();
  const hasKey = hasGeminiKey();
  if (route === 'direct' && !hasKey) {
    return { ok: false, message: NO_KEY_MESSAGE, route };
  }
  try {
    const res = await aiRequest<{ text?: string }>('/api/voice/stoic', {
      occasion: 'connection test',
      timeText: '',
      name: 'Champ',
      battery: null,
      summary: 'testing',
    }, 20000);
    return { ok: true, message: res.text?.trim() || 'Connected.', route };
  } catch (err) {
    const message = err instanceof AiError ? err.message : 'Connection failed.';
    return { ok: false, message, route };
  }
}
