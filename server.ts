import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import { AI_MODELS, ALLOWED_VOICES, isAllowedVoice } from './src/services/aiModels';
import fs from 'fs';
import { createServer } from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Modality, type FunctionDeclaration, type FunctionResponse, type LiveServerMessage } from '@google/genai';
import { AGENT_TOOLS } from './src/services/agentTools';
import { buildAgentSystemInstruction, buildToolResultsTurn, toLiveFunctionDeclarations } from './src/services/agentPrompt';
import { AVATAR_BODY_SYSTEM, buildAvatarBodyPrompt } from './src/services/aiTransport';
import { JSON_ENDPOINTS, extractJson, schemaFor, type JsonEndpointSpec } from './src/services/jsonEndpoints';
import { geminiVoiceFor, speechifyVoiceFor, SPEECHIFY_API_BASE, SPEECHIFY_DEFAULT_FORMAT, SPEECHIFY_DEFAULT_MODEL } from './src/services/voices';
import { countWords } from './src/utils/voiceText';
import { ensurePlayableAudio } from './src/utils/audioFormat';
import { isTransientError, withRetry } from './src/utils/retry';
import { WebSocketServer, WebSocket } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

const APP_VERSION: string = (() => {
  try {
    return String(JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')).version || '');
  } catch {
    return '';
  }
})();

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Dedicated v1beta client for Gemini Live API, TTS, and transcription
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// ---------------------------------------------------------------------------
// Keys, retry, error mapping
// ---------------------------------------------------------------------------

const NO_GEMINI_KEY_MESSAGE = 'Gemini API is not configured yet. Please add GEMINI_API_KEY in Settings > Secrets.';
const DEFAULT_COACH_STYLE = 'Deep, calm, authoritative, grounded male Stoic mentor voice';

const hasGeminiKey = (): boolean => Boolean(process.env.GEMINI_API_KEY);

/** Every `SPEECHIFY_API_KEY*` variable on the server (a single key or a pool), in name order. */
function speechifyKeys(): string[] {
  return Object.keys(process.env)
    .filter((k) => k.startsWith('SPEECHIFY_API_KEY'))
    .sort()
    .map((k) => String(process.env[k] || '').trim())
    .filter(Boolean);
}

const speechifyConfigured = (): boolean => speechifyKeys().length > 0;

/**
 * v6: every Gemini call runs through this — a network drop, a 429 or a 500/502/503 is retried with
 * exponential backoff + jitter (two extra attempts at most); key, quota and request errors are not.
 */
function gemini<T>(fn: () => Promise<T>): Promise<T> {
  return withRetry(fn, { retries: 2, baseMs: 400, shouldRetry: isTransientError });
}

/** True when the API rejected the request SHAPE — the pre-v6 generateContent path may still work. */
function isRequestShapeError(err: unknown): boolean {
  const e = err as { status?: number; message?: string } | null;
  const status = Number(e?.status) || 0;
  if (status === 400 || status === 404 || status === 415 || status === 422) return true;
  return /unknown (field|argument)|unrecognized|unsupported|not supported|invalid argument|no such (model|field)/i.test(String(e?.message || ''));
}

interface HistoryMessage {
  role: 'user' | 'assistant';
  text: string;
}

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

function formatApiError(err: unknown): { status: number; message: string } {
  const e = err as { status?: number; message?: string; code?: string };
  const msg = e?.message || 'Unexpected error contacting Gemini API.';
  if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || e?.status === 403) {
    return { status: 403, message: 'Please check your Gemini API key in Settings > Secrets and try again.' };
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || e?.status === 429) {
    return { status: 429, message: 'API rate limit reached. Please wait a moment and try again.' };
  }
  if (e?.status && e.status >= 400 && e.status < 600) {
    return { status: e.status, message: msg };
  }
  return { status: 500, message: msg };
}

// ---------------------------------------------------------------------------
// v6: Gemini speech — Interactions API first, the proven generateContent path as fallback
// ---------------------------------------------------------------------------

const ttsPrompt = (text: string, style: string) => `Say exactly the following words out loud, in a ${style}. Do not add anything else:\n${text}`;

/**
 * The Interactions API supports audio output in this SDK: `response_format: { type: 'audio',
 * mime_type, sample_rate }` (AudioResponseFormat) and the voice in `generation_config.speech_config`;
 * the audio comes back as `interaction.output_audio` ({ data, mime_type, sample_rate }). With
 * `audio/wav` requested the payload is already a WAV container — `ensurePlayableAudio` passes any
 * real container (RIFF/WAVE, MP3/ID3, OGG, WebM) through untouched and wraps ONLY raw PCM.
 */
async function geminiTtsInteractions(text: string, voice: string, style: string, model: string = AI_MODELS.tts): Promise<{ audioBase64: string; mimeType: string }> {
  const interaction = await ai.interactions.create({
    model,
    input: ttsPrompt(text, style),
    generation_config: { speech_config: [{ voice }] },
    response_format: { type: 'audio', mime_type: 'audio/wav', sample_rate: 24000 },
    store: false,
  });
  const audio = interaction.output_audio;
  if (!audio?.data) throw new Error('Voice model returned no audio.');
  const clip = ensurePlayableAudio(audio.data, audio.mime_type, audio.sample_rate || 24000);
  return { audioBase64: clip.audioBase64, mimeType: clip.mimeType };
}

/** Pre-v6 path: `models.generateContent` with the AUDIO modality — raw PCM (`audio/L16;codec=pcm;rate=24000`). */
async function geminiTtsGenerateContent(text: string, voice: string, style: string, model: string = AI_MODELS.tts): Promise<{ audioBase64: string; mimeType: string }> {
  const response = (await audioAi.models.generateContent({
    model,
    contents: [{ text: ttsPrompt(text, style) }],
    config: {
      responseModalities: [Modality.AUDIO],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
    },
  } as never)) as { candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> } }> };
  const inline = response.candidates?.[0]?.content?.parts?.find((pt) => pt.inlineData?.data)?.inlineData;
  if (!inline?.data) throw new Error('Voice model returned no audio.');
  return ensurePlayableAudio(inline.data, inline.mimeType, 24000);
}

/** One TTS model: the Interactions API first, the proven generateContent path when the shape is rejected. */
async function geminiTtsWithModel(text: string, voice: string, style: string, model: string): Promise<{ audioBase64: string; mimeType: string }> {
  try {
    return await geminiTtsInteractions(text, voice, style, model);
  } catch (err) {
    // Only "this request shape is not accepted" or "no audio came back" earns an attempt on the
    // proven path — quota, key and network failures keep their own meaning for the caller.
    const noAudio = /no audio/i.test(String((err as { message?: string })?.message || ''));
    if (!isRequestShapeError(err) && !noAudio) throw err;
    return geminiTtsGenerateContent(text, voice, style, model);
  }
}

/**
 * v7: the primary voice model, then `AI_MODELS.ttsFallback` before the request fails. Before v7 a
 * quota or 5xx error on the primary model made `/api/voice/speak` fail outright — now the same
 * sentence is simply spoken by the full-quality fallback voice.
 */
async function geminiTts(text: string, voice: string, style: string): Promise<{ audioBase64: string; mimeType: string }> {
  return gemini(async () => {
    try {
      return await geminiTtsWithModel(text, voice, style, AI_MODELS.tts);
    } catch (err) {
      if (isRequestShapeError(err) || /no audio/i.test(String((err as { message?: string })?.message || ''))) throw err;
      try {
        return await geminiTtsWithModel(text, voice, style, AI_MODELS.ttsFallback);
      } catch (fallbackErr) {
        // Both models failed — report the primary failure (it carries the real cause: key / quota).
        throw err;
      }
    }
  });
}

const TRANSCRIBE_INSTRUCTION = 'Transcribe this spoken audio. Reply with the exact words only — no commentary, no quotes.';

/** v6: the recording is an audio content part of the Interactions input; the transcript is `output_text`. */
async function geminiStt(audioBase64: string, mimeType: string): Promise<string> {
  return gemini(async () => {
    try {
      const interaction = await ai.interactions.create({
        model: AI_MODELS.transcribe,
        input: [
          { type: 'audio', data: audioBase64, mime_type: mimeType },
          { type: 'text', text: TRANSCRIBE_INSTRUCTION },
        ],
        store: false,
      });
      const text = (interaction.output_text || '').trim();
      if (text) return text;
      throw new Error('Transcription returned no text.');
    } catch (err) {
      if (!isRequestShapeError(err)) throw err;
      const response = (await audioAi.models.generateContent({
        model: AI_MODELS.transcribe,
        contents: [{ inlineData: { data: audioBase64, mimeType } }, { text: TRANSCRIBE_INSTRUCTION }],
      } as never)) as { text?: string; candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
      return String(response.text ?? (response.candidates || []).map((c) => (c.content?.parts || []).map((pt) => pt?.text || '').join('')).join('')).trim();
    }
  });
}

// ---------------------------------------------------------------------------
// v6: Speechify on the server (POST /v1/audio/speech → { audio_data, speech_marks, billable_characters_count })
// ---------------------------------------------------------------------------

interface SpeechifyWordMark {
  value: string;
  start: number;
  end: number;
}

interface SpeechifyBody {
  audio_data?: string;
  audio_format?: string;
  billable_characters_count?: number;
  speech_marks?: { chunks?: Array<{ value?: unknown; start_time?: unknown; end_time?: unknown }> };
  error?: { code?: string; message?: string };
}

async function speechifyTts(text: string, voiceId: string): Promise<{ audioBase64: string; mimeType: string; words: SpeechifyWordMark[]; chars: number; voice: string }> {
  const keys = speechifyKeys();
  let lastError: Error = new Error('Speechify is not configured.');
  for (const key of keys) {
    try {
      const res = await fetch(`${SPEECHIFY_API_BASE}/v1/audio/speech`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({ input: text, voice_id: voiceId, model: SPEECHIFY_DEFAULT_MODEL, output_format: SPEECHIFY_DEFAULT_FORMAT }),
        signal: AbortSignal.timeout(45_000),
      });
      let body: SpeechifyBody | null = null;
      try {
        body = (await res.json()) as SpeechifyBody;
      } catch {
        body = null;
      }
      // Rate limit / exhausted quota / service error: the next key of the pool gets its turn.
      if (res.status === 429 || res.status === 402 || res.status >= 500) {
        lastError = new Error(`Speechify ${res.status}: ${body?.error?.message || body?.error?.code || 'unavailable'}`);
        continue;
      }
      if (!res.ok) throw new Error(`Speechify ${res.status}: ${body?.error?.message || body?.error?.code || 'request failed'}`);
      if (!body?.audio_data) throw new Error('Speechify returned no audio.');
      const words: SpeechifyWordMark[] = (body.speech_marks?.chunks || [])
        .filter((c) => c && typeof c.start_time === 'number')
        .map((c) => ({ value: String(c.value ?? ''), start: Number(c.start_time), end: typeof c.end_time === 'number' ? Number(c.end_time) : Number(c.start_time) }));
      const format = String(body.audio_format || 'mp3');
      return { audioBase64: body.audio_data, mimeType: format === 'mp3' ? 'audio/mpeg' : `audio/${format}`, words, chars: Number(body.billable_characters_count) || text.length, voice: voiceId };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }
  throw lastError;
}

// ---------------------------------------------------------------------------
// v6: the JSON endpoints — one helper for all eleven
// ---------------------------------------------------------------------------

/**
 * Runs a JSON endpoint spec against Gemini: the spec's prompt + system instruction, a JSON-schema
 * `response_format` (dropped and retried once if the API rejects the schema), the spec's parser for
 * the client-facing shape. 503 without a key; the parser's own status (502) when nothing usable came back.
 */
async function runServerJson<T>(req: Request, res: Response, spec: JsonEndpointSpec<T>): Promise<void> {
  if (!hasGeminiKey()) {
    res.status(503).json({ error: NO_GEMINI_KEY_MESSAGE });
    return;
  }
  const body: Record<string, unknown> = req.body && typeof req.body === 'object' ? req.body : {};
  let prompt: string;
  let schema: Record<string, unknown> | null;
  try {
    prompt = spec.buildPrompt(body);
    schema = schemaFor(spec, body);
  } catch (err) {
    res.status(errorStatusOf(err)).json({ error: err instanceof Error ? err.message : 'Invalid request.' });
    return;
  }
  try {
    const parsed = await gemini(async () => {
      const base = {
        model: AI_MODELS.text,
        input: prompt,
        system_instruction: spec.system,
        generation_config: { thinking_level: 'low', max_output_tokens: Math.max(spec.maxTokens, 256) },
        store: false,
      } as const;
      try {
        const interaction = schema ? await ai.interactions.create({ ...base, response_format: { type: 'text', mime_type: 'application/json', schema } }) : await ai.interactions.create(base);
        return extractJson<Record<string, unknown>>(interaction.output_text || '');
      } catch (err) {
        // A schema Gemini refuses to enforce must not take the endpoint down: the prompt already
        // demands strict JSON, so one more attempt goes without response_format.
        if (!schema || !isRequestShapeError(err)) throw err;
        const interaction = await ai.interactions.create(base);
        return extractJson<Record<string, unknown>>(interaction.output_text || '');
      }
    });
    res.json({ ...spec.parse(parsed, body), provider: 'gemini' });
  } catch (err) {
    res.status(errorStatusOf(err)).json({ error: err instanceof Error ? err.message : 'The AI returned an unusable answer.' });
  }
}

/** HTTP status for a failed endpoint: spec errors (AiError) carry their own, SDK errors are mapped. */
function errorStatusOf(err: unknown): number {
  const e = err as { status?: unknown; code?: unknown } | null;
  const status = Number(e?.status);
  if (e && typeof e === 'object' && typeof e.code === 'string' && Number.isFinite(status) && status >= 400 && status < 600) return status;
  return formatApiError(err).status;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '20mb' }));

  // v6: everything the app needs to know about this server's AI in one answer.
  app.get('/api/health', (_req: Request, res: Response) => {
    const aiConfigured = hasGeminiKey();
    const speechify = speechifyConfigured();
    res.json({
      ok: true,
      aiConfigured,
      speechifyConfigured: speechify,
      ttsAvailable: aiConfigured || speechify,
      sttAvailable: aiConfigured,
      liveAvailable: aiConfigured,
      tools: AGENT_TOOLS.length,
      version: APP_VERSION,
    });
  });

  // Multimodal Photo Calorie & Protein Scanner
  app.post('/api/nutrition/analyze', async (req: Request, res: Response) => {
    if (!hasGeminiKey()) {
      res.status(503).json({ error: NO_GEMINI_KEY_MESSAGE });
      return;
    }

    try {
      const imageBase64 = String(req.body?.imageBase64 || '').trim();
      const mimeType = String(req.body?.mimeType || 'image/jpeg').split(';')[0];
      const mealType = String(req.body?.mealType || 'Meal');
      const note = String(req.body?.note || '').trim();

      if (!imageBase64) {
        res.status(400).json({ error: 'Food image is required.' });
        return;
      }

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

      const interaction = await gemini(() =>
        ai.interactions.create({
          model: AI_MODELS.text,
          input: [
            { type: 'image', data: imageBase64, mime_type: mimeType },
            { type: 'text', text: prompt },
          ],
          response_format: { type: 'text', mime_type: 'application/json', schema },
          generation_config: { thinking_level: 'low' },
          store: false,
        })
      );

      const raw = (interaction.output_text || '').trim();
      const parsed = extractJson<Record<string, unknown>>(raw);
      if (!parsed) {
        res.status(502).json({ error: 'Could not parse nutrition estimate from photo.' });
        return;
      }

      res.json({
        dishName: String(parsed.dishName || 'Analyzed Meal').trim(),
        calories: Math.max(0, Math.round(Number(parsed.calories) || 0)),
        proteinGrams: Math.max(0, Math.round(Number(parsed.proteinGrams) || 0)),
        carbsGrams: Math.max(0, Math.round(Number(parsed.carbsGrams) || 0)),
        fatGrams: Math.max(0, Math.round(Number(parsed.fatGrams) || 0)),
        summary: String(parsed.summary || '').trim(),
        coachTip: String(parsed.coachTip || '').trim(),
      });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // Dynamic Real-Time AI Workout Line (replaces static canned strings)
  app.post('/api/voice/workout-line', async (req: Request, res: Response) => {
    if (!hasGeminiKey()) {
      res.status(503).json({ error: 'Gemini API is not configured yet.' });
      return;
    }

    try {
      const name = String(req.body?.name || 'Buddy').trim();
      const exercise = String(req.body?.exercise || 'Push-Ups').trim();
      const discipline = String(req.body?.discipline || 'Calisthenics').trim();
      const event = String(req.body?.event || 'midpoint').trim();
      const setNum = Number(req.body?.setNum || 1);
      const totalSets = Number(req.body?.totalSets || 3);
      const current = Number(req.body?.current || 0);
      const target = Number(req.body?.target || 15);
      const unit = String(req.body?.unit || 'reps');

      const prompt = [
        `Athlete: ${name}. Discipline: ${discipline}. Exercise: ${exercise}.`,
        `Event: ${event}. Set ${setNum} of ${totalSets}. Progress: ${current}/${target} ${unit}.`,
        discipline === 'Bed Workout'
          ? 'Tone: calm, restorative, grounding male night/morning mobility trainer.'
          : 'Tone: fierce, motivating, crisp male athletic coach speaking live right beside them.',
        'Generate 1 to 2 short high-impact spoken sentences (max 28 words). No markdown, no hashtags, no emojis.',
      ].join('\n');

      const interaction = await gemini(() =>
        ai.interactions.create({
          model: AI_MODELS.text,
          input: prompt,
          system_instruction: 'You are Core Coach inside a live workout session. Speak naturally like a real gym/mobility trainer right next to the user.',
          generation_config: { thinking_level: 'low' },
          store: false,
        })
      );

      res.json({
        text: interaction.output_text?.trim() || `Lock your core on ${exercise}, ${name}. Stay disciplined and finish this set strong.`,
      });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // The agent: photos, native tools, a truthful two-step tool loop and a results follow-up turn.
  app.post('/api/agent', async (req: Request, res: Response) => {
    if (!hasGeminiKey()) {
      res.status(503).json({ error: NO_GEMINI_KEY_MESSAGE });
      return;
    }

    try {
      const body: Record<string, unknown> = req.body && typeof req.body === 'object' ? req.body : {};
      const message = String(body.message || '').trim();
      const imageBase64 = String(body.imageBase64 || '').trim();
      const mimeType = String(body.mimeType || 'image/jpeg').split(';')[0];
      // v6: a photo with no caption is a valid turn (as in the direct transport).
      if (!message && !imageBase64) {
        res.status(400).json({ error: 'Message is required.' });
        return;
      }

      const history: HistoryMessage[] = Array.isArray(body.history) ? (body.history as HistoryMessage[]).slice(-10) : [];
      // v6: the same persona + tool protocol the client uses (agentPrompt.ts).
      const systemInstruction = buildAgentSystemInstruction(body);
      // Interactions API steps (user_input / model_output), typed as the SDK's Content shapes.
      type AgentText = { type: 'text'; text: string };
      type AgentImage = { type: 'image'; data: string; mime_type: string };
      const userContent: Array<AgentText | AgentImage> = [];
      if (imageBase64) userContent.push({ type: 'image', data: imageBase64, mime_type: mimeType });
      userContent.push({ type: 'text', text: message || '(the user sent a photo with no caption)' });
      const transcriptInput: Array<{ type: 'user_input'; content: Array<AgentText | AgentImage> } | { type: 'model_output'; content: AgentText[] }> = [
        ...history
          .filter((h) => h && typeof h.text === 'string')
          .map((h) => (h.role === 'user' ? { type: 'user_input' as const, content: [{ type: 'text' as const, text: String(h.text) }] } : { type: 'model_output' as const, content: [{ type: 'text' as const, text: String(h.text) }] })),
        { type: 'user_input' as const, content: userContent },
      ];

      // v6 truthful tool loop, step 2: the app executed the tool calls on the device and reports the
      // real outcomes — ONE interaction, no tools, which turns the results into the final answer.
      if (Array.isArray(body.actionResults)) {
        const interaction = await gemini(() =>
          ai.interactions.create({
            model: AI_MODELS.text,
            input: [...transcriptInput, { type: 'user_input' as const, content: [{ type: 'text' as const, text: buildToolResultsTurn(body.actionResults) }] }],
            system_instruction: `${systemInstruction}\n\nThis turn only asks for the final spoken answer about the tool results — do not call any tool.`,
            generation_config: { thinking_level: 'low', max_output_tokens: 512 },
            store: false,
          })
        );
        res.json({ reply: interaction.output_text?.trim() || 'Done — that is what changed in Core.', actions: [] });
        return;
      }

      const interaction1 = await gemini(() =>
        ai.interactions.create({
          model: AI_MODELS.text,
          input: transcriptInput,
          system_instruction: systemInstruction,
          tools: AGENT_TOOLS,
          generation_config: { thinking_level: 'low' },
          store: false,
        })
      );

      const functionCalls = (interaction1.steps ?? []).filter((step): step is Extract<typeof step, { type: 'function_call' }> => step.type === 'function_call');

      const executedActions = functionCalls.map((call) => ({
        name: call.name,
        args: (call.arguments || {}) as Record<string, unknown>,
      }));

      let reply = interaction1.output_text?.trim() || '';

      if (functionCalls.length > 0) {
        // v6: nothing is executed yet — the app runs these on the device after this reply. The model
        // is told the truth so it describes what it is doing instead of claiming success; the real
        // outcomes arrive in the follow-up turn (actionResults) above.
        const pendingNote = { pending: true, note: 'Executed on the device after this reply. Describe what you are doing; do not claim it is already done if it depends on matching an existing item.' };
        const resultSteps = functionCalls.map((call) => ({
          type: 'function_result' as const,
          call_id: call.id,
          name: call.name,
          result: JSON.stringify(pendingNote),
        }));

        const interaction2 = await gemini(() =>
          ai.interactions.create({
            model: AI_MODELS.text,
            input: [...transcriptInput, ...(interaction1.steps ?? []), ...resultSteps],
            system_instruction: systemInstruction,
            tools: AGENT_TOOLS,
            generation_config: { thinking_level: 'low' },
            store: false,
          })
        );

        reply = interaction2.output_text?.trim() || 'Doing that now — one moment.';
      }

      if (!reply) {
        reply = 'Locked in and ready. Tell me what you want to conquer next.';
      }

      res.json({ reply, actions: executedActions });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // Coach voice — Gemini through the Interactions API (container passed through, raw PCM wrapped once) or Speechify.
  app.post('/api/voice/speak', async (req: Request, res: Response) => {
    const text = String(req.body?.text || '').trim().slice(0, 800);
    if (!text) {
      res.status(400).json({ error: 'Text is required for speech.' });
      return;
    }
    const engine = String(req.body?.engine || '').trim().toLowerCase();
    const wantSpeechify = engine === 'speechify' || (!hasGeminiKey() && speechifyConfigured());
    if (wantSpeechify) {
      if (!speechifyConfigured()) {
        res.status(503).json({ error: 'Speechify is not configured on the server (set SPEECHIFY_API_KEY).' });
        return;
      }
      try {
        const voiceId = speechifyVoiceFor(String(req.body?.voice || ''));
        const clip = await speechifyTts(text, voiceId);
        res.json({ audioBase64: clip.audioBase64, mimeType: clip.mimeType, words: clip.words, chars: clip.chars, voice: clip.voice, provider: 'speechify' });
      } catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : 'The Speechify voice failed.' });
      }
      return;
    }

    if (!hasGeminiKey()) {
      res.status(503).json({ error: NO_GEMINI_KEY_MESSAGE });
      return;
    }

    try {
      const style = String(req.body?.style || DEFAULT_COACH_STYLE);
      // v6: a Speechify voice id maps to the matching deep Gemini voice; the result is validated
      // against ALLOWED_VOICES (Charon / Fenrir / Puck) before the model is called.
      const voice = geminiVoiceFor(String(req.body?.voice || 'Charon'));
      if (!isAllowedVoice(voice) || !ALLOWED_VOICES.has(voice)) {
        res.status(400).json({ error: 'Unsupported voice.' });
        return;
      }
      const clip = await geminiTts(text, voice, style);
      res.json({ audioBase64: clip.audioBase64, mimeType: clip.mimeType, words: countWords(text), chars: text.length, voice, provider: 'gemini' });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/voice/transcribe', async (req: Request, res: Response) => {
    if (!hasGeminiKey()) {
      res.status(503).json({ error: NO_GEMINI_KEY_MESSAGE });
      return;
    }

    try {
      const audioBase64 = String(req.body?.audioBase64 || '').trim();
      const mimeType = String(req.body?.mimeType || 'audio/webm').split(';')[0];
      if (!audioBase64) {
        res.status(400).json({ error: 'Audio data is required.' });
        return;
      }
      res.json({ text: await geminiStt(audioBase64, mimeType), provider: 'gemini' });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/voice/stoic', async (req: Request, res: Response) => {
    if (!hasGeminiKey()) {
      res.status(503).json({ error: NO_GEMINI_KEY_MESSAGE });
      return;
    }

    try {
      const occasion = String(req.body?.occasion || 'daily').trim();
      const timeText = String(req.body?.timeText || '').trim();
      const name = String(req.body?.name || 'friend').trim();
      const battery = req.body?.battery !== undefined && req.body?.battery !== null ? Number(req.body.battery) : null;
      const summary = String(req.body?.summary || '').trim();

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

      const interaction = await gemini(() =>
        ai.interactions.create({
          model: AI_MODELS.text,
          input: prompt,
          system_instruction: 'You are Core, a calm Stoic personal discipline mentor speaking directly to your user. Sound like a respected human coach — concise, steady, sharp, and encouraging.',
          generation_config: { thinking_level: 'low' },
          store: false,
        })
      );

      res.json({ text: interaction.output_text?.trim() || `It is ${timeText || 'time to reset'}. Breathe deep, drink water, and command the next hour with calm focus.` });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // Multimodal AI Proof Photo Judge (verifies Wake Up, Make Bed, Meal, Workout, Brush Teeth, Face Wash, Book, Clean Room, Shampoo)
  app.post('/api/proof/verify', async (req: Request, res: Response) => {
    if (!hasGeminiKey()) {
      res.status(503).json({ error: NO_GEMINI_KEY_MESSAGE });
      return;
    }

    try {
      const imageBase64 = String(req.body?.imageBase64 || '').trim();
      const mimeType = String(req.body?.mimeType || 'image/jpeg').split(';')[0];
      const category = String(req.body?.category || 'Task').trim();
      const note = String(req.body?.note || '').trim();
      const name = String(req.body?.name || 'Buddy').trim();

      if (!imageBase64) {
        res.status(400).json({ error: 'Proof image is required.' });
        return;
      }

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

      const interaction = await gemini(() =>
        ai.interactions.create({
          model: AI_MODELS.text,
          input: [
            { type: 'image', data: imageBase64, mime_type: mimeType },
            { type: 'text', text: prompt },
          ],
          response_format: { type: 'text', mime_type: 'application/json', schema },
          generation_config: { thinking_level: 'low' },
          store: false,
        })
      );

      const parsed = extractJson<{ verified?: boolean; score?: number; verdict?: string; coachComment?: string }>(interaction.output_text || '');
      if (!parsed) {
        res.status(502).json({ error: 'Could not parse AI proof verification.' });
        return;
      }

      res.json({
        verified: Boolean(parsed.verified),
        score: Math.max(0, Math.min(100, Math.round(Number(parsed.score) || 70))),
        verdict: String(parsed.verdict || 'Proof Reviewed').trim(),
        coachComment: String(parsed.coachComment || `Good execution logging your ${category} proof, ${name}.`).trim(),
      });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // v9: Reading Studio — the AI reads a photographed book page (transcription + explanation)
  app.post('/api/books/page', async (req: Request, res: Response) => {
    if (!hasGeminiKey()) {
      res.status(503).json({ error: NO_GEMINI_KEY_MESSAGE });
      return;
    }
    try {
      const imageBase64 = String(req.body?.imageBase64 || '').trim();
      const mimeType = String(req.body?.mimeType || 'image/jpeg').split(';')[0];
      const bookTitle = String(req.body?.title || 'the book').trim().slice(0, 120);
      const pageNum = Number(req.body?.page || 0);
      if (!imageBase64) {
        res.status(400).json({ error: 'Page image is required.' });
        return;
      }
      const prompt = [
        `This is a photograph of page ${pageNum || '?'} of the paper book "${bookTitle}".`,
        '1) Transcribe the printed text on the page exactly as written (keep paragraph breaks; ignore page numbers, headers and marginalia; use [illegible] for unreadable words).',
        '2) Explain in 2-3 sentences what this page says and why it matters for the argument or story.',
        '3) Give one suggestion that helps the reader get more out of this page.',
      ].join('\n');
      const interaction = await gemini(() =>
        ai.interactions.create({
          model: AI_MODELS.text,
          input: [{ type: 'image', data: imageBase64, mime_type: mimeType }, { type: 'text', text: prompt }],
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: { text: { type: 'string' }, note: { type: 'string' }, suggestion: { type: 'string' } },
              required: ['text', 'note', 'suggestion'],
            },
          },
          generation_config: { thinking_level: 'low' },
          store: false,
        })
      );
      const parsed = extractJson<{ text?: string; note?: string; suggestion?: string }>(interaction.output_text || '');
      if (!parsed || (!parsed.text && !parsed.note)) {
        res.status(502).json({ error: 'Could not read the page.' });
        return;
      }
      res.json({ text: String(parsed.text || '').slice(0, 6000), note: String(parsed.note || '').slice(0, 700), suggestion: String(parsed.suggestion || '').slice(0, 300) });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // v10: Avatar "Match my body" — the AI estimates the body profile from ONE full-body photo. The
  // answer is the model's JSON as is (or { error: 'not_full_body' }); the app parses and clamps it
  // with parseBodyProfile, so nothing is normalised here.
  app.post('/api/avatar/body', async (req: Request, res: Response) => {
    if (!hasGeminiKey()) {
      res.status(503).json({ error: NO_GEMINI_KEY_MESSAGE });
      return;
    }

    try {
      const imageBase64 = String(req.body?.imageBase64 || '').trim();
      const mimeType = String(req.body?.mimeType || 'image/jpeg').split(';')[0];
      const name = req.body?.name;
      if (!imageBase64) {
        res.status(400).json({ error: 'Full-body photo is required.' });
        return;
      }

      const prompt = buildAvatarBodyPrompt(name);
      // Deliberately simple (the subset Gemini enforces: type / description / enum) and without
      // `required`, so the model may answer either { error: 'not_full_body' } or the full assessment.
      const level = (part: string) => ({ type: 'string', enum: ['low', 'average', 'high', 'very_high'], description: `${part} muscle level.` });
      const schema = {
        type: 'object',
        properties: {
          error: { type: 'string', enum: ['not_full_body'], description: 'Only when the photo is not a full-body photo of one person; otherwise leave it out.' },
          bodyFatPct: { type: 'number', description: 'Estimated body-fat percentage, 6 to 45.' },
          muscle: { type: 'string', enum: ['low', 'average', 'high', 'very_high'], description: 'Overall muscle level.' },
          muscleByPart: {
            type: 'object',
            description: 'Muscle level per body part.',
            properties: { chest: level('Chest'), shoulders: level('Shoulder'), arms: level('Arm'), back: level('Back'), core: level('Core'), legs: level('Leg') },
          },
          build: { type: 'string', enum: ['slim', 'average', 'broad'], description: 'Frame width of the shoulders and torso.' },
          belly: { type: 'number', description: 'Belly fat, 0 (flat) to 1 (very prominent).' },
          posture: { type: 'string', enum: ['slouched', 'neutral', 'upright'] },
          confidence: { type: 'number', description: 'How sure the estimate is, 0 to 1.' },
          notes: { type: 'string', description: 'Friendly plain-language note, at most 200 characters: says the estimate comes from a photo and makes no medical claims.' },
        },
      };
      const input: Array<{ type: 'image'; data: string; mime_type: string } | { type: 'text'; text: string }> = [
        { type: 'image', data: imageBase64, mime_type: mimeType },
        { type: 'text', text: prompt },
      ];
      const parsed = await gemini(async () => {
        const base = { model: AI_MODELS.text, input, system_instruction: AVATAR_BODY_SYSTEM, generation_config: { thinking_level: 'low' }, store: false };
        try {
          const interaction = await ai.interactions.create({ ...base, response_format: { type: 'text', mime_type: 'application/json', schema } });
          return extractJson<Record<string, unknown>>(interaction.output_text || '');
        } catch (err) {
          // A schema Gemini refuses to enforce must not take the endpoint down: the prompt already
          // demands strict JSON, so one more attempt goes without response_format.
          if (!isRequestShapeError(err)) throw err;
          const interaction = await ai.interactions.create(base);
          return extractJson<Record<string, unknown>>(interaction.output_text || '');
        }
      });
      if (!parsed) {
        res.status(502).json({ error: 'Could not read the body from the photo.' });
        return;
      }
      res.json(parsed);
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // Fresh Dynamic AI Reminder Speech (unique natural male coaching line every trigger)
  app.post('/api/coach/dynamic-reminder', async (req: Request, res: Response) => {
    if (!hasGeminiKey()) {
      res.status(503).json({ error: 'Gemini API is not configured.' });
      return;
    }

    try {
      const name = String(req.body?.name || 'Buddy').trim();
      const title = String(req.body?.title || 'Discipline check-in').trim();
      const category = String(req.body?.category || 'General').trim();
      const timeText = String(req.body?.timeText || '').trim();
      const weatherSummary = String(req.body?.weatherSummary || '').trim();
      const snapshot = String(req.body?.snapshot || '').trim();
      const seedHint = Math.floor(Math.random() * 10000);

      const prompt = [
        `Generate a brand-new, non-repetitive spoken reminder line for ${name} (variation #${seedHint}).`,
        `Reminder category: ${category}. Task: "${title}".`,
        timeText ? `Exact local time right now: ${timeText}.` : '',
        weatherSummary ? `Current weather: ${weatherSummary}.` : '',
        req.body?.hourly ? `Rest of today: ${String(req.body.hourly).slice(0, 120)}.` : '',
        snapshot ? `Live progress & 10-day context:\n${snapshot}` : '',
        'Rules: 1 to 2 natural, grounded, energetic male coach sentences meant to be read aloud cleanly. Mention time or weather/progress naturally if relevant. Never sound canned. Plain text only — zero markdown or emojis.',
      ]
        .filter(Boolean)
        .join('\n');

      const interaction = await gemini(() =>
        ai.interactions.create({
          model: AI_MODELS.text,
          input: prompt,
          system_instruction: 'You are Core Coach — a real male discipline mentor speaking aloud to your athlete right on schedule. Keep every reminder fresh, observant, urgent, and encouraging.',
          generation_config: { thinking_level: 'low' },
          store: false,
        })
      );

      res.json({ text: interaction.output_text?.trim() || `It is ${timeText || 'go time'}, ${name}. ${title} — move right now and keep your standard.` });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // Autonomous Always-On AI Decision & Pattern Engine (Weather + Live Time + 10-Day Push-up/Hygiene/Sleep Analysis)
  app.post('/api/coach/autopilot', async (req: Request, res: Response) => {
    if (!hasGeminiKey()) {
      res.status(503).json({ error: 'Gemini API is not configured.' });
      return;
    }

    try {
      const name = String(req.body?.name || 'Buddy').trim();
      const timeText = String(req.body?.timeText || '').trim();
      const weatherSummary = String(req.body?.weatherSummary || 'Unknown weather').trim();
      const journeySummary = String(req.body?.journeySummary || '').trim();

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

      const interaction = await gemini(() =>
        ai.interactions.create({
          model: AI_MODELS.text,
          input: prompt,
          response_format: { type: 'text', mime_type: 'application/json', schema },
          system_instruction: 'You are Core Autopilot — an attentive, always-aware male Stoic mentor monitoring live time, weather, 10-day & 100-day logs, and habits to guide the user to real life discipline.',
          generation_config: { thinking_level: 'low' },
          store: false,
        })
      );

      const parsed = extractJson<{ headline?: string; decision?: string; spokenBrief?: string; nextBestAction?: string; urgency?: string }>(interaction.output_text || '');
      if (!parsed) {
        res.status(502).json({ error: 'Could not parse autopilot briefing.' });
        return;
      }

      res.json({
        headline: String(parsed.headline || 'Command This Hour').trim(),
        decision: String(parsed.decision || '').trim(),
        spokenBrief: String(parsed.spokenBrief || '').trim(),
        nextBestAction: String(parsed.nextBestAction || 'Execute Now').trim(),
        urgency: parsed.urgency === 'recover' || parsed.urgency === 'steady' ? parsed.urgency : 'push',
      });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // Live weather proxy (Open-Meteo — free, no API key required)
  app.get('/api/weather', async (req: Request, res: Response) => {
    try {
      const lat = Number(req.query.lat);
      const lon = Number(req.query.lon);
      if (Number.isNaN(lat) || Number.isNaN(lon)) {
        res.status(400).json({ error: 'Valid lat and lon are required.' });
        return;
      }
      // v9: hourly + daily forecast ride along (rain timing, sun windows, shower advice).
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m&hourly=temperature_2m,precipitation_probability,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,uv_index_max,precipitation_probability_max&timezone=auto&forecast_days=2`;
      const upstream = await fetch(url);
      if (!upstream.ok) {
        res.status(502).json({ error: 'Weather service unavailable.' });
        return;
      }
      const payload = (await upstream.json()) as {
        current?: { temperature_2m?: number; relative_humidity_2m?: number; weather_code?: number; wind_speed_10m?: number };
        hourly?: Record<string, unknown>;
        daily?: Record<string, unknown>;
      };
      const cur = payload.current || {};
      const code = Number(cur.weather_code ?? 0);
      res.json({
        tempC: Number(cur.temperature_2m ?? 0),
        humidity: Number(cur.relative_humidity_2m ?? 0),
        windKmh: Number(cur.wind_speed_10m ?? 0),
        code,
        condition: describeWeatherCode(code),
        hourly: payload.hourly,
        daily: payload.daily,
      });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // Concise important daily news headlines via Gemini Search Grounding
  app.post('/api/news', async (_req: Request, res: Response) => {
    if (!hasGeminiKey()) {
      res.status(503).json({ error: NO_GEMINI_KEY_MESSAGE });
      return;
    }

    try {
      const interaction = await gemini(() =>
        ai.interactions.create({
          model: AI_MODELS.text,
          input: 'List ONLY the 3 most important global world, science, or economy headlines right now. Return strict JSON array of objects: [{"title":"...","category":"World|Tech|Economy"}]. No markdown fences, no commentary, keep each title under 14 words.',
          tools: [{ type: 'google_search' }],
          generation_config: { thinking_level: 'low' },
          store: false,
        })
      );

      const items = extractJson<Array<{ title?: string; category?: string }>>(interaction.output_text || '', '[', ']');
      const list = Array.isArray(items)
        ? items
            .slice(0, 3)
            .filter((x) => x && typeof x.title === 'string')
            .map((x) => ({ title: String(x.title).trim(), category: String(x.category || 'World').trim() }))
        : [];
      res.json({ items: list, updatedAt: new Date().toISOString() });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // ---- v6: the eleven JSON endpoints (check-in, medicines, scripts, plans, reviews …), one helper ----
  for (const spec of Object.values(JSON_ENDPOINTS)) {
    app.post(spec.path, (req: Request, res: Response) => {
      void runServerJson(req, res, spec);
    });
  }

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(__dirname, 'dist');
  const server = createServer(app);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Dedicated upgrade handler for the Gemini Live relay (/ws/live) without interfering with Vite/proxy upgrades
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    const rawUrl = request.url || '/';
    const pathname = rawUrl.split('?')[0];
    if (pathname === '/ws/live') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    }
  });

  wss.on('connection', (clientWs: WebSocket) => {
    let liveSession: Awaited<ReturnType<typeof audioAi.live.connect>> | null = null;
    let closed = false;
    // v6: audio / text that arrives before the Gemini session exists waits here and is flushed on connect.
    const earlyInput: Array<{ type: 'audio' | 'text'; data?: string; text?: string }> = [];
    // v6 heartbeat: ping every 25 s, a client that stays silent for 70 s is dropped.
    let lastPong = Date.now();
    const heartbeat = setInterval(() => {
      if (closed || clientWs.readyState !== WebSocket.OPEN) return;
      if (Date.now() - lastPong > 70_000) {
        clientWs.close(4000, 'heartbeat timeout');
        return;
      }
      sendClient({ type: 'ping', t: Date.now() });
    }, 25_000);
    // v6 tool round trip: every call the model makes waits at most 8 s for the app's result.
    const pendingToolCalls = new Map<string, { name: string; timer: NodeJS.Timeout }>();

    const sendClient = (payload: unknown) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    const sendToolResponse = (responses: FunctionResponse[]) => {
      if (!liveSession || closed) return;
      try {
        liveSession.sendToolResponse({ functionResponses: responses });
      } catch {
        // Session already gone — the client reconnects.
      }
    };

    const closeSession = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      for (const p of pendingToolCalls.values()) clearTimeout(p.timer);
      pendingToolCalls.clear();
      try {
        liveSession?.close();
      } catch {
        // Ignore
      }
      liveSession = null;
    };

    clientWs.on('message', async (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as {
          type?: string;
          voiceName?: string;
          systemInstruction?: string;
          data?: string;
          text?: string;
          responses?: Array<{ id?: string; name: string; result: Record<string, unknown> }>;
        };
        // ('interrupt' is one of the `type` values handled below.)

        if (msg.type === 'pong') {
          lastPong = Date.now();
          return;
        }

        if (msg.type === 'init') {
          if (!hasGeminiKey()) {
            sendClient({ type: 'error', message: 'Gemini API key missing on server.' });
            return;
          }

          if (liveSession) {
            try {
              liveSession.close();
            } catch {
              // Ignore
            }
            liveSession = null;
          }

          // v6: a Speechify voice id maps to the matching Gemini voice (voices.geminiVoiceFor).
          const voiceName = geminiVoiceFor(msg.voiceName);
          const systemInstruction =
            String(msg.systemInstruction || '').trim() ||
            'You are Core Coach, a real-time grounded masculine personal discipline and workout mentor. Speak naturally like a real human trainer in short encouraging conversational phrases. You help the user lock in their posture, reps, room habits, hydration, protein nutrition, screen discipline, and calm breathing.';

          // v6: the model gets every agent tool as a native function declaration. The converter emits
          // the wire format (`Schema.type` as the uppercase enum values) without importing the SDK,
          // so the enum-typed field needs this one cast at the boundary.
          const functionDeclarations = toLiveFunctionDeclarations() as unknown as FunctionDeclaration[];

          // `ready` is sent only once the Gemini session really exists — `onopen` could fire early or never.
          liveSession = await gemini(() =>
            audioAi.live.connect({
              model: AI_MODELS.live,
              config: {
                responseModalities: [Modality.AUDIO],
                speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } },
                systemInstruction,
                tools: [{ functionDeclarations }],
                inputAudioTranscription: {},
                outputAudioTranscription: {},
              },
              callbacks: {
                onopen: () => {
                  // Intentionally not sending `ready` here — see below (after connect resolves).
                },
                onmessage: (liveMsg: LiveServerMessage) => {
                  if (closed) return;
                  const sc = liveMsg.serverContent;
                  // v6: the model wants to use a tool → hand the calls to the app, which executes them
                  // and answers with `tool_response`. Each call waits at most 8 s for that answer.
                  if (liveMsg.toolCall?.functionCalls?.length) {
                    const calls = liveMsg.toolCall.functionCalls.map((fc) => ({ id: fc.id, name: String(fc.name || ''), args: (fc.args || {}) as Record<string, unknown> }));
                    sendClient({ type: 'tool_call', calls });
                    for (const call of calls) {
                      const key = call.id || call.name;
                      const timer = setTimeout(() => {
                        if (!pendingToolCalls.delete(key)) return;
                        // The app never answered — tell the model so it never hangs on the call.
                        sendToolResponse([{ id: call.id, name: call.name, response: { result: { ok: false, error: 'timeout' } } }]);
                      }, 8_000);
                      pendingToolCalls.set(key, { name: call.name, timer });
                    }
                  }
                  if (!sc) return;

                  if (sc.interrupted) {
                    sendClient({ type: 'interrupted' });
                  }

                  if (sc.inputTranscription?.text) {
                    sendClient({ type: 'input_text', text: sc.inputTranscription.text });
                  }

                  if (sc.outputTranscription?.text) {
                    sendClient({ type: 'output_text', text: sc.outputTranscription.text });
                  }

                  const parts = sc.modelTurn?.parts || [];
                  for (const part of parts) {
                    // v6: the API sends raw PCM as `audio/pcm` or `audio/l16` (both 16-bit PCM) — forward either.
                    const mime = part.inlineData?.mimeType || '';
                    if (part.inlineData?.data && (mime.startsWith('audio/pcm') || mime.startsWith('audio/l16'))) {
                      sendClient({ type: 'audio', data: part.inlineData.data, mimeType: mime });
                    }
                  }

                  if (sc.turnComplete) {
                    sendClient({ type: 'turn_complete' });
                  }
                },
                onerror: (e: { message?: string }) => {
                  if (!closed) sendClient({ type: 'error', message: e?.message || 'Live voice session encountered a connection error.' });
                },
                onclose: (e: { code?: number; reason?: string }) => {
                  // v6: the real close code and reason reach the client so it can tell "no key" from "timeout".
                  if (!closed) sendClient({ type: 'closed', code: e?.code, reason: e?.reason });
                },
              },
            })
          );
          if (closed) {
            liveSession.close();
            liveSession = null;
            return;
          }
          sendClient({ type: 'ready' });
          // Flush whatever arrived while the session was being set up.
          for (const pending of earlyInput.splice(0)) {
            if (pending.type === 'audio' && pending.data) liveSession.sendRealtimeInput({ audio: { data: pending.data, mimeType: 'audio/pcm;rate=16000' } });
            else if (pending.type === 'text' && pending.text) liveSession.sendRealtimeInput({ text: pending.text });
          }
          return;
        }

        if (msg.type === 'tool_response' && Array.isArray(msg.responses)) {
          // v6: `LiveSendToolResponseParameters.functionResponses: FunctionResponse[]`, each with the
          // call's id + name and the app's JSON under `response.result`.
          sendToolResponse(
            msg.responses.map((r) => {
              const key = r.id || r.name;
              const pending = pendingToolCalls.get(key);
              if (pending) {
                clearTimeout(pending.timer);
                pendingToolCalls.delete(key);
              }
              return { id: r.id, name: r.name, response: { result: r.result } };
            })
          );
          return;
        }

        if (!liveSession) {
          // Session still connecting (or never initialised) — keep the input for when it is ready.
          if (msg.type === 'audio' && msg.data) earlyInput.push({ type: 'audio', data: msg.data });
          else if (msg.type === 'text' && msg.text) earlyInput.push({ type: 'text', text: msg.text });
          return;
        }

        // v7: the user tapped Interrupt. The relay used to ignore it, so Gemini kept generating the
        // old turn and its audio kept playing next to the new reply. The same activity markers the
        // direct client sends make the server treat it as "the user started speaking" and stop.
        if (msg.type === 'interrupt') {
          try {
            liveSession.sendRealtimeInput({ activityStart: {} });
            liveSession.sendRealtimeInput({ activityEnd: {} });
          } catch {
            // Older sessions ignore activity markers — local playback is already stopped.
          }
          return;
        }

        if (msg.type === 'audio' && msg.data) {
          liveSession.sendRealtimeInput({ audio: { data: msg.data, mimeType: 'audio/pcm;rate=16000' } });
        } else if (msg.type === 'text' && msg.text) {
          liveSession.sendRealtimeInput({ text: msg.text });
        }
      } catch (err) {
        sendClient({ type: 'error', message: err instanceof Error ? err.message : 'Live session error.' });
      }
    });

    clientWs.on('close', closeSession);
    clientWs.on('error', closeSession);
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Core server + Live Voice WebSocket listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Core server:', err);
  process.exit(1);
});
