/**
 * v2 AI transports + path handlers — loaded on the first AI call (not at app start) so the
 * Home screen paints without ~45 KB of code most sessions never use. Imports from ai.ts
 * are avoided (ai.ts dynamic-imports this module), so nothing here may import './ai'.
 */
/** @google/genai is ~250 KB — load it on demand so the app boots instantly on low-end phones. */
type GenAIModule = typeof import('@google/genai');
type GeminiClient = InstanceType<GenAIModule['GoogleGenAI']>;
let genaiPromise: Promise<GenAIModule> | null = null;
function loadGenai(): Promise<GenAIModule> {
  if (!genaiPromise) genaiPromise = import('@google/genai');
  return genaiPromise;
}
import type { AiCapability, AiProfile, Strictness } from '../types/core';
import { buildAgentSystemPrompt } from './agentPrompt';
import { JUDGED_CATEGORIES } from '../utils/captures';
import type { ProofCategory } from '../types/core';
import { toneInstruction } from '../utils/strictness';
import { parseActions, stripActions } from './agentTools';
import { AI_MODELS, isAllowedVoice } from './aiModels';
import { geminiVoiceFor, speechifyVoiceFor, SPEECHIFY_API_BASE, SPEECHIFY_DEFAULT_FORMAT, SPEECHIFY_DEFAULT_MODEL, SPEECHIFY_MAX_INFLIGHT_PER_KEY } from './voices';
import type { TokenCount } from './aiProfiles';

import { AiError, fetchWithTimeout, isOffline, type Json } from './aiCore';

const DEFAULT_TIMEOUT_MS = 45000;

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function toIsoDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Reads token counts from any provider's response shape (OpenAI usage / Gemini usage). */
function parseHmLocal(hhmm: string, fallback: number): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return fallback;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min) || h > 23 || min > 59) return fallback;
  return h * 60 + min;
}

function readTokens(raw: unknown): TokenCount {
  const r = (raw ?? {}) as Record<string, unknown>;
  const u = ((r.usage ?? r.usageMetadata ?? r.usage_metadata ?? {}) as Record<string, unknown>) || {};
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const input =
    num(u.input_tokens) ||
    num(u.prompt_tokens) ||
    num(u.promptTokenCount) ||
    num(u.total_input_tokens) ||
    num(u.initial_input_tokens);
  const output = num(u.output_tokens) || num(u.completion_tokens) || num(u.candidatesTokenCount) || num(u.total_output_tokens);
  if (input || output) return { input, output };
  const total = num(u.total_tokens) || num(u.totalTokenCount);
  return { input: total, output: 0 };
}


function extractJson<T>(raw: string, open: '{' | '[' = '{', close: '}' | ']' = '}'): T | null {
  const start = raw.indexOf(open);
  const end = raw.lastIndexOf(close);
  if (start === -1 || end === -1 || end < start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1)) as T;
  } catch {
    try {
      // Tolerate trailing commas.
      return JSON.parse(raw.slice(start, end + 1).replace(/,\s*([\]}])/g, '$1')) as T;
    } catch {
      return null;
    }
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer = 0;
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new AiError(`${label} took too long. Please try again.`, 'timeout', 504)), timeoutMs);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    window.clearTimeout(timer);
  }
}



// ---------------------------------------------------------------------------
// Provider transports
// ---------------------------------------------------------------------------

interface ChatInput {
  system: string;
  /** User text or already-built content parts (vision). */
  input: string | Array<Record<string, unknown>>;
  maxTokens: number;
  /** Ask for JSON (sends response_format where the provider supports it). */
  json?: boolean;
  /** Enables Google Search grounding (Gemini only). */
  search?: boolean;
}

interface ChatOutput {
  text: string;
  tokens: TokenCount;
}

interface ImagePart {
  data: string;
  mimeType: string;
}

/** Model error → AiError for the Gemini SDK. */
function formatGeminiError(err: unknown, profileLabel: string): AiError {
  const e = err as { status?: number; message?: string; code?: string };
  const msg = String(e?.message || '');
  const status = Number(e?.status) || 0;
  if (msg.includes('API_KEY_INVALID') || msg.includes('API key not valid') || msg.includes('API_KEY_EXPIRED') || status === 401) {
    return new AiError(`${profileLabel}: that API key is not valid or expired. Check it in Settings → AI Providers.`, 'bad-key', 401);
  }
  if (msg.includes('PERMISSION_DENIED') || status === 403) {
    return new AiError(`${profileLabel}: refused the request (key may lack access to this model).`, 'bad-key', 403);
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || status === 429) {
    return new AiError(`${profileLabel}: daily quota or rate limit reached — rotating to the next provider.`, 'rate-limit', 429);
  }
  if (msg.includes('quota') || status === 402) {
    return new AiError(`${profileLabel}: quota exhausted.`, 'quota', 402);
  }
  if (msg.includes('not found') || msg.includes('NOT_FOUND') || status === 404) {
    return new AiError(`${profileLabel}: model "${(e as { model?: string })?.model || ''}" not found — check the model id in Settings.`.replace(/"" /, '" '), 'model', 404);
  }
  if (isOffline()) return new AiError('You are offline. AI features need a connection.', 'offline');
  if (status === 0 || /fetch|network|websocket|ECONN|failed/i.test(msg)) {
    return new AiError(`Could not reach ${profileLabel}. Check your internet connection.`, 'network');
  }
  return new AiError(`${profileLabel}: ${msg || 'unexpected error'}`, 'server', status || 500);
}

/** Model error → AiError for OpenAI-compatible endpoints. */
function formatOpenAiError(status: number, message: string, profileLabel: string): AiError {
  const msg = message || '';
  const lower = msg.toLowerCase();
  if (status === 401 || status === 403 || /invalid.*key|incorrect api key|unauthorized|authentication/i.test(lower)) {
    return new AiError(`${profileLabel}: that API key was rejected. Check it in Settings → AI Providers.`, 'bad-key', status);
  }
  if (status === 429 || /rate limit|too many requests|quota|exhausted|concurrency/i.test(lower)) {
    return new AiError(`${profileLabel}: rate limit / quota reached — rotating to the next provider.`, 'rate-limit', 429);
  }
  if (status === 402) return new AiError(`${profileLabel}: billing / quota exhausted.`, 'quota', 402);
  if (status === 404 || /model.*not.*found|does not exist|decommissioned/i.test(lower)) {
    return new AiError(`${profileLabel}: model not found — check the model id in Settings → AI Providers.`, 'model', 404);
  }
  if (status >= 500) return new AiError(`${profileLabel}: server error (${status}).`, 'server', status);
  return new AiError(`${profileLabel}: ${msg || `request failed (${status})`}`, 'server', status);
}

const geminiClients = new Map<string, GeminiClient>();

async function geminiClient(apiKey: string, apiVersion?: string): Promise<GeminiClient> {
  const cacheKey = `${apiKey}|${apiVersion || 'default'}`;
  const hit = geminiClients.get(cacheKey);
  if (hit) return hit;
  const { GoogleGenAI } = await loadGenai();
  const client = new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: { headers: { 'User-Agent': 'core-app' } },
  });
  if (geminiClients.size > 8) geminiClients.clear();
  geminiClients.set(cacheKey, client);
  return client;
}

async function geminiChat(profile: AiProfile, chat: ChatInput, onDelta?: (partial: string) => void): Promise<ChatOutput> {
  const ai = await geminiClient(profile.apiKey);
  try {
    const parts: Array<Record<string, unknown>> = [];
    const input = chat.input as Array<Record<string, unknown>> | string;
    if (typeof input === 'string') parts.push({ text: input });
    else for (const part of input) parts.push(typeof part === 'string' ? { text: part } : { text: String(part?.text || '') });
    const config = {
      ...(chat.system ? { systemInstruction: chat.system } : {}),
      ...(chat.search ? { tools: [{ googleSearch: {} }] } : {}),
      maxOutputTokens: chat.maxTokens,
    };
    if (!onDelta) {
      const response = (await withTimeout(
        ai.models.generateContent({ model: profile.model, contents: parts, config } as never),
        DEFAULT_TIMEOUT_MS,
        'The AI coach'
      )) as unknown as {
        text?: string;
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        usageMetadata?: Record<string, unknown>;
      };
      const text =
        response.text ??
        (response.candidates || [])
          .map((c) => (c.content?.parts || []).map((pt) => pt?.text || '').join(''))
          .join('')
          .trim();
      return { text: (text || '').trim(), tokens: readTokens(response) };
    }
    // v5.5 stream-to-speak: every chunk is handed to the caller (partial text so far) so the voice
    // engine can synthesize the first sentence while the model is still writing.
    const stream = (await withTimeout(
      Promise.resolve(ai.models.generateContentStream({ model: profile.model, contents: parts, config } as never)),
      DEFAULT_TIMEOUT_MS,
      'The AI coach'
    )) as unknown as AsyncIterable<{ text?: string; usageMetadata?: Record<string, unknown> }>;
    let text = '';
    let last: { text?: string; usageMetadata?: Record<string, unknown> } = {};
    const consume = (async () => {
      for await (const chunk of stream) {
        const piece = chunk?.text ?? '';
        if (piece) {
          text += piece;
          onDelta(text);
        }
        if (chunk?.usageMetadata) last = { text: '', usageMetadata: chunk.usageMetadata };
      }
    })();
    await withTimeout(consume, Math.max(DEFAULT_TIMEOUT_MS * 4, 180_000), 'The AI coach');
    return { text: text.trim(), tokens: readTokens(last) };
  } catch (err) {
    if (err instanceof AiError) throw err;
    throw formatGeminiError(err, profile.label);
  }
}

async function openAiPost(profile: AiProfile, path: string, body: unknown, timeoutMs: number): Promise<Response> {
  const url = `${profile.baseUrl}${path}`;
  try {
    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${profile.apiKey}` },
        body: JSON.stringify(body),
      },
      timeoutMs
    );
    if (!res.ok) {
      let message = '';
      try {
        const j = (await res.json()) as { error?: { message?: string } | string };
        message = typeof j.error === 'string' ? j.error : j.error?.message || '';
      } catch {
        // Non-JSON error body
      }
      throw formatOpenAiError(res.status, message, profile.label);
    }
    return res;
  } catch (err) {
    if (err instanceof AiError) throw err;
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new AiError(`${profile.label} took too long to answer.`, 'timeout', 504);
    }
    if (isOffline()) throw new AiError('You are offline. AI features need a connection.', 'offline');
    // fetch() throws a TypeError for network failures AND blocked CORS preflights.
    throw new AiError(`Could not reach ${profile.label} (network or CORS blocked endpoint).`, 'cors');
  }
}

function withImage(input: Array<Record<string, unknown>>, image: ImagePart): Array<Record<string, unknown>> {
  return [
    { type: 'image_url', image_url: { url: `data:${image.mimeType};base64,${image.data}` } },
    ...input,
  ];
}

async function openAiChat(profile: AiProfile, chat: ChatInput, image?: ImagePart): Promise<ChatOutput> {
  const content = image && Array.isArray(chat.input) ? withImage(chat.input, image) : chat.input;
  const res = await openAiPost(
    profile,
    '/chat/completions',
    {
      model: image && profile.visionModel ? profile.visionModel : profile.model,
      messages: [
        { role: 'system', content: chat.system },
        { role: 'user', content },
      ],
      max_tokens: chat.maxTokens,
      temperature: 0.8,
    },
    DEFAULT_TIMEOUT_MS
  );
  const data = (await res.json()) as { choices?: Array<{ message?: { content?: unknown } }>; usage?: unknown };
  const raw = data.choices?.[0]?.message?.content;
  const text = typeof raw === 'string' ? raw : Array.isArray(raw) ? raw.map((p) => String((p as { text?: string })?.text || '')).join('') : '';
  return { text: text.trim(), tokens: readTokens(data) };
}

async function openAiTts(profile: AiProfile, text: string): Promise<{ audioBase64: string; mimeType: string }> {
  const model = profile.ttsModel;
  if (!model) throw new AiError(`${profile.label} has no TTS model set.`, 'unsupported', 400);
  const res = await openAiPost(
    profile,
    '/audio/speech',
    { model, input: text, voice: profile.ttsVoice || 'onyx', response_format: 'wav', speed: 1.0 },
    DEFAULT_TIMEOUT_MS
  );
  const buffer = await res.arrayBuffer();
  if (!buffer.byteLength) throw new AiError(`${profile.label}: voice model returned no audio.`, 'parse', 502);
  return { audioBase64: arrayBufferToBase64(buffer), mimeType: 'audio/wav' };
}

async function openAiStt(profile: AiProfile, audioBase64: string, mimeType: string): Promise<string> {
  const model = profile.sttModel;
  if (!model) throw new AiError(`${profile.label} has no speech-to-text model set.`, 'unsupported', 400);
  const cleanMime = mimeType.split(';')[0] || 'audio/webm';
  const bytes = new Uint8Array(base64ToArrayBuffer(audioBase64));
  const form = new FormData();
  form.append('file', new Blob([bytes as BlobPart], { type: cleanMime }), `voice.${cleanMime.includes('mp4') ? 'm4a' : cleanMime.includes('wav') ? 'wav' : 'webm'}`);
  form.append('model', model);
  form.append('language', 'en');
  let res: Response;
  try {
    res = await fetchWithTimeout(`${profile.baseUrl}/audio/transcriptions`, { method: 'POST', headers: { Authorization: `Bearer ${profile.apiKey}` }, body: form }, DEFAULT_TIMEOUT_MS);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw new AiError(`${profile.label} took too long.`, 'timeout', 504);
    if (isOffline()) throw new AiError('You are offline.', 'offline');
    throw new AiError(`Could not reach ${profile.label} (network or CORS blocked endpoint).`, 'cors');
  }
  if (!res.ok) {
    let message = '';
    try {
      const j = (await res.json()) as { error?: { message?: string } | string };
      message = typeof j.error === 'string' ? j.error : j.error?.message || '';
    } catch {
      // Ignore
    }
    throw formatOpenAiError(res.status, message, profile.label);
  }
  const data = (await res.json()) as { text?: string };
  return String(data.text || '').trim();
}

/**
 * v5.2: speaks with the real Gemini TTS API — `models.generateContent` with
 * `responseModalities: ['AUDIO']` and a prebuilt voice (Charon / Fenrir / Puck are genuine Gemini
 * voice names). The API returns raw PCM (audio/L16 at 24 kHz), which we wrap in a WAV header so
 * any browser can play it. The speaking style is steered with a natural-language lead-in.
 */
async function geminiTtsOnce(ai: GeminiClient, model: string, text: string, voice: string, style: string): Promise<{ audioBase64: string; mimeType: string }> {
  const safeVoice = isAllowedVoice(voice) ? voice : 'Charon';
  const response = (await withTimeout(
    ai.models.generateContent({
      model,
      contents: [{ text: `Say exactly the following words out loud, in a ${style}. Do not add anything else:\n${text}` }],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: safeVoice } } },
      },
    } as never),
    DEFAULT_TIMEOUT_MS,
    'Voice generation'
  )) as unknown as {
    candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> } }>;
  };
  const inline = response.candidates?.[0]?.content?.parts?.find((pt) => pt.inlineData?.data)?.inlineData;
  if (!inline?.data) throw new AiError('The voice model returned no audio.', 'parse', 502);
  // Raw PCM → a playable WAV. The mime carries the sample rate, e.g. "audio/L16;codec=pcm;rate=24000".
  const rate = Number(/rate=(\d+)/.exec(inline.mimeType || '')?.[1]) || 24000;
  const wav = pcmBase64ToWavBase64(inline.data, rate);
  return { audioBase64: wav, mimeType: 'audio/wav' };
}

async function geminiTts(profile: AiProfile, text: string, voice: string, style: string): Promise<{ audioBase64: string; mimeType: string }> {
  const model = profile.ttsModel || AI_MODELS.tts;
  const ai = await geminiClient(profile.apiKey);
  // Full-quality voice first; the lighter model when the first is unavailable or over quota.
  try {
    return await geminiTtsOnce(ai, model, text, voice, style);
  } catch (err) {
    if (model !== AI_MODELS.ttsFallback) {
      try {
        return await geminiTtsOnce(ai, AI_MODELS.ttsFallback, text, voice, style);
      } catch {
        // fall through with the original error
      }
    }
    if (err instanceof AiError) throw err;
    throw formatGeminiError(err, profile.label);
  }
}

async function geminiStt(profile: AiProfile, audioBase64: string, mimeType: string): Promise<string> {
  const ai = await geminiClient(profile.apiKey);
  try {
    const response = (await withTimeout(
      ai.models.generateContent({
        model: profile.sttModel || AI_MODELS.transcribe,
        contents: [
          { inlineData: { data: audioBase64, mimeType: (mimeType || 'audio/webm').split(';')[0] } },
          { text: 'Transcribe this spoken audio. Reply with the exact words only — no commentary, no quotes.' },
        ],
      } as never),
      DEFAULT_TIMEOUT_MS,
      'Transcription'
    )) as unknown as { text?: string; candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    const text = response.text ?? (response.candidates || []).map((c) => (c.content?.parts || []).map((pt) => pt?.text || '').join('')).join('');
    return (text || '').trim();
  } catch (err) {
    if (err instanceof AiError) throw err;
    throw formatGeminiError(err, profile.label);
  }
}

// ---------------------------------------------------------------------------
// Speechify voice transport (v5.4) — the primary coach voice
//   POST /v1/audio/speech → { audio_data (base64 mp3), speech_marks (word timings), billable_characters_count }
//   Free plan: 3 concurrent requests per account, burst 10 then 1 request / s. The router already
//   rotates to the second built-in key (then Gemini) on quota errors; here we only keep each key
//   inside its concurrency budget and wait out a per-second 429 once before giving the key up.
// ---------------------------------------------------------------------------

/** Word timing of a synthesized clip (milliseconds from the start of the audio). */
export interface WordMark {
  value: string;
  start: number;
  end: number;
}

export interface VoiceClip {
  audioBase64: string;
  mimeType: string;
  words: WordMark[];
  /** Characters the provider billed for this clip. */
  chars: number;
  voice: string;
}

const speechifyInflight = new Map<string, number>();
const speechifyWaiters = new Map<string, Array<() => void>>();

/** Holds a concurrency slot for this key until the returned release is called. */
async function acquireSpeechifySlot(profile: AiProfile): Promise<() => void> {
  for (;;) {
    const n = speechifyInflight.get(profile.id) || 0;
    if (n < SPEECHIFY_MAX_INFLIGHT_PER_KEY) {
      speechifyInflight.set(profile.id, n + 1);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        speechifyInflight.set(profile.id, Math.max(0, (speechifyInflight.get(profile.id) || 1) - 1));
        const queue = speechifyWaiters.get(profile.id);
        if (queue && queue.length) queue.shift()!();
      };
    }
    await new Promise<void>((resolve) => {
      const queue = speechifyWaiters.get(profile.id) || [];
      queue.push(resolve);
      speechifyWaiters.set(profile.id, queue);
      // Safety net: a leaked slot must never deadlock the voice.
      window.setTimeout(resolve, 8000);
    });
  }
}

interface SpeechifyErrorBody {
  error?: { code?: string; message?: string };
}

function speechifyError(status: number, body: SpeechifyErrorBody | undefined, label: string, headers?: Headers): AiError {
  const code = String(body?.error?.code || '');
  const message = String(body?.error?.message || '');
  const haystack = `${code} ${message}`.toLowerCase();
  if (status === 401 || status === 403 || /unauthorized|forbidden|invalid.*key|api.?key/.test(haystack)) {
    return new AiError(`${label}: that voice key was rejected. Check it in Settings → AI Providers.`, 'bad-key', status);
  }
  if (status === 429 || code === 'rate_limited' || code === 'concurrency_limit_reached') {
    const reset = Number(headers?.get('ratelimit-reset')) || 0;
    const err = new AiError(`${label}: voice rate limit reached — rotating to the next voice key.`, 'rate-limit', 429);
    (err as AiError & { retryMs?: number }).retryMs = Math.max(600, Math.min(3000, reset * 1000 || 1000));
    return err;
  }
  if (status === 402 || /quota|credit|balance|insufficient|limit_exceeded|exhausted/.test(haystack)) {
    return new AiError(`${label}: this month's free voice characters are used up — rotating to the next voice key.`, 'quota', 402);
  }
  if (status === 400 || code === 'validation_failed') {
    return new AiError(`${label}: voice request rejected (${message.slice(0, 120) || status}) — using the next voice.`, 'model', 400);
  }
  return new AiError(`${label}: voice service error${status ? ` (${status})` : ''}.`, 'server', status || 500);
}

async function speechifyAttempt(profile: AiProfile, text: string, voiceId: string): Promise<VoiceClip> {
  const url = `${(profile.baseUrl || SPEECHIFY_API_BASE).replace(/\/+$/, '')}/v1/audio/speech`;
  let res: Response;
  try {
    res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${profile.apiKey}` },
        body: JSON.stringify({
          input: text,
          voice_id: voiceId,
          model: profile.ttsModel || SPEECHIFY_DEFAULT_MODEL,
          output_format: profile.ttsFormat || SPEECHIFY_DEFAULT_FORMAT,
        }),
      },
      DEFAULT_TIMEOUT_MS
    );
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw new AiError(`${profile.label} took too long to speak.`, 'timeout', 504);
    if (isOffline()) throw new AiError('You are offline. AI features need a connection.', 'offline');
    throw new AiError(`Could not reach ${profile.label} (network or CORS blocked endpoint).`, 'cors');
  }
  let body: (SpeechifyErrorBody & { audio_data?: string; audio_format?: string; billable_characters_count?: number; speech_marks?: { chunks?: Array<{ value?: unknown; start_time?: unknown; end_time?: unknown }> } }) | undefined;
  try {
    body = (await res.json()) as typeof body;
  } catch {
    body = undefined;
  }
  if (!res.ok) throw speechifyError(res.status, body, profile.label, res.headers);
  if (!body?.audio_data) throw new AiError(`${profile.label} returned no audio.`, 'parse', 502);
  const words: WordMark[] = (body.speech_marks?.chunks || [])
    .filter((c) => c && typeof c.start_time === 'number')
    .map((c) => ({ value: String(c.value ?? ''), start: Number(c.start_time), end: typeof c.end_time === 'number' ? Number(c.end_time) : Number(c.start_time) }));
  const format = String(body.audio_format || 'mp3');
  return {
    audioBase64: body.audio_data,
    mimeType: format === 'mp3' ? 'audio/mpeg' : `audio/${format}`,
    words,
    chars: Number(body.billable_characters_count) || text.length,
    voice: voiceId,
  };
}

async function speechifyTts(profile: AiProfile, text: string, voiceId: string): Promise<VoiceClip> {
  const release = await acquireSpeechifySlot(profile);
  try {
    try {
      return await speechifyAttempt(profile, text, voiceId);
    } catch (err) {
      const retryMs = (err as { retryMs?: number } | null)?.retryMs;
      // A per-second burst limit clears within a second — wait it out once before giving the key up.
      if (err instanceof AiError && err.code === 'rate-limit' && typeof retryMs === 'number') {
        await new Promise<void>((r) => window.setTimeout(r, retryMs));
        return speechifyAttempt(profile, text, voiceId);
      }
      throw err;
    }
  } finally {
    release();
  }
}

/** Wraps raw 16-bit little-endian mono PCM (base64) in a WAV container (base64). */
function pcmBase64ToWavBase64(pcmB64: string, sampleRate: number): string {
  const bytes = base64ToArrayBuffer(pcmB64);
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const ascii = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };
  const dataLen = bytes.byteLength;
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + dataLen, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate (16-bit mono)
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  ascii(36, 'data');
  view.setUint32(40, dataLen, true);
  const out = new Uint8Array(44 + dataLen);
  out.set(new Uint8Array(header), 0);
  out.set(new Uint8Array(bytes), 44);
  // Chunked btoa avoids call-stack limits on long audio.
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < out.length; i += CHUNK) {
    binary += String.fromCharCode(...out.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

// ---------------------------------------------------------------------------
// Generic chat helpers (provider-agnostic)
// ---------------------------------------------------------------------------

async function chatAny(
  profile: AiProfile,
  chat: ChatInput,
  image?: ImagePart,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  onDelta?: (partial: string) => void
): Promise<ChatOutput> {
  if (profile.provider === 'gemini') {
    // Gemini's default timeout is applied inside geminiChat; keep the public timeout for parity.
    void timeoutMs;
    if (image) return geminiChat(profile, { ...chat, input: geminiImageParts(chat.input, image) as never });
    return geminiChat(profile, chat, onDelta);
  }
  return openAiChat(profile, chat, image);
}

/**
 * Gemini Interactions API input parts for a vision call: the photo first, then the prompt text.
 * (v2 dropped the image on this path — meal and proof photos never reached a Gemini model.)
 */
function geminiImageParts(input: ChatInput['input'], image: ImagePart): Array<Record<string, unknown>> {
  const text =
    typeof input === 'string'
      ? input
      : Array.isArray(input)
        ? input.map((p) => String((p as { text?: string })?.text || '')).join('\n')
        : String(input);
  return [
    { type: 'image', data: image.data, mime_type: image.mimeType },
    { type: 'text', text },
  ];
}

async function generateText(
  profile: AiProfile,
  prompt: string,
  systemInstruction: string,
  fallback: string,
  maxTokens = 120
): Promise<string> {
  try {
    const out = await chatAny(profile, { system: systemInstruction, input: prompt, maxTokens }, undefined, 25000);
    return out.text || fallback;
  } catch (err) {
    if (err instanceof AiError && (err.code === 'offline' || err.code === 'no-key')) throw err;
    return fallback;
  }
}

/** Prompt asking for strict JSON, then parse with fallbacks. */
async function generateJson<T extends Json>(
  profile: AiProfile,
  prompt: string,
  systemInstruction: string,
  maxTokens: number,
  image?: ImagePart
): Promise<T | null> {
  const out = await chatAny(profile, { system: systemInstruction, input: prompt, maxTokens, json: true }, image);
  const raw = (out.text || '').trim();
  if (!raw) return null;
  try {
    const direct = JSON.parse(raw) as unknown;
    if (direct && typeof direct === 'object') return direct as T;
  } catch {
    // fall through to extraction
  }
  return extractJson<T>(raw);
}

const DEFAULT_COACH_STYLE = 'Deep, calm, authoritative, grounded male Stoic mentor voice';

/** Prompt line that makes the coach's voice follow the user's strictness level. */
function toneLine(level: unknown): string {
  return toneInstruction(['relaxed', 'normal', 'hard', 'extreme'].includes(String(level)) ? (String(level) as Strictness) : 'normal');
}

function memoryLine(memory: unknown): string {
  const text = String(memory || '').trim().slice(0, 1200);
  return text ? `What you know about the user (true — personalise with it, never invent facts about them):\n${text}` : '';
}

type InitiativeAction = 'speak' | 'ask' | 'remind' | 'none';
const INITIATIVE_ACTIONS: InitiativeAction[] = ['speak', 'ask', 'remind', 'none'];
const PLAN_CATEGORIES = ['Water', 'Breathing', 'Gym', 'Focus', 'Sleep', 'Stoic', 'Meal', 'Care', 'Room', 'Wake', 'Posture', 'Activity', 'Medicine', 'General'];
const PLAN_GOALS = ['strength', 'fatloss', 'flexibility', 'endurance'];
const PLAN_LEVELS = ['beginner', 'intermediate', 'advanced'];

function textOf(v: unknown, max = 800): string {
  return String(v ?? '').trim().slice(0, max);
}

function listOf(v: unknown, max = 6, each = 200): string[] {
  return Array.isArray(v) ? v.map((s) => textOf(s, each)).filter(Boolean).slice(0, max) : [];
}

function num(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

// ---------------------------------------------------------------------------
// Path handlers (direct mode, provider-agnostic)
// ---------------------------------------------------------------------------

interface HistoryMessage {
  role: 'user' | 'assistant';
  text: string;
}

interface ConvSettings { name?: string; talkativeCoach?: boolean; placeMode?: string }

export function buildAgentConversation(body: Json, smart: boolean, settings: Partial<ConvSettings>): { system: string; input: string } {
  const message = String(body.message || '').trim();
  const hasPhoto = Boolean(String(body.imageBase64 || '').trim());
  if (!message && !hasPhoto) throw new AiError('Message is required.', 'server', 400);
  const talkative = body.talkative !== false;
  const historyLimit = smart ? 6 : 10;
  const charLimit = smart ? 400 : 900;
  const history: HistoryMessage[] = Array.isArray(body.history) ? (body.history as HistoryMessage[]).slice(-historyLimit) : [];
  const system = buildAgentSystemPrompt({
    name: String(body.name || settings.name || 'friend'),
    talkative,
    compact: smart,
    timeText: String(body.timeText || ''),
    timeRule: String(body.timeRule || ''),
    weatherLine: String(body.weather || ''),
    place: body.place !== undefined ? String(body.place) : settings.placeMode,
    snapshot: String(body.contextSummary || ''),
    tone: toneLine(body.strictness),
    memory: memoryLine(body.memory),
  });
  const transcript = history
    .filter((h) => h && h.text)
    .map((h) => `${h.role === 'user' ? 'User' : 'Coach'}: ${h.text.slice(0, charLimit)}`)
    .join('\n');
  const spoken = message || '(the user sent a photo with no caption)';
  const input = transcript ? `Conversation so far:\n${transcript}\n\nUser: ${spoken}` : spoken;
  return { system, input };
}

/** v5.5: `onDelta` receives the partial reply text as it streams (Gemini chat only; others ignore it). */
export interface DirectStreamOptions {
  onDelta?: (partial: string) => void;
}

export async function handleDirect(path: string, body: Json, profile: AiProfile, smart: boolean, settings: Partial<ConvSettings>, stream: DirectStreamOptions = {}): Promise<unknown> {
  switch (path) {
    case '/api/agent': {
      const { system, input } = buildAgentConversation(body, smart, settings);
      const talkative = body.talkative !== false;
      const maxTokens = smart ? (talkative ? 450 : 280) : talkative ? 700 : 420;
      // v3: a photo (meal, proof, anything) goes to a vision-capable profile as a multimodal turn.
      const photoData = String(body.imageBase64 || '').trim();
      const photo = photoData ? { data: photoData, mimeType: String(body.mimeType || 'image/jpeg').split(';')[0] } : undefined;
      const out = await chatAny(
        profile,
        photo
          ? {
              system: `${system}\n\nThe user attached a photo. Look at it carefully, say in one sentence what you see, then answer their message about it.`,
              input: [{ type: 'text', text: input }],
              maxTokens: Math.max(maxTokens, 520),
            }
          : { system, input, maxTokens },
        photo,
        60000,
        // a streamed reply is spoken sentence by sentence while it arrives
        !photo ? stream.onDelta : undefined
      );
      const actions = parseActions(out.text);
      const reply = stripActions(out.text) || (actions.length ? 'Done — updated right inside Core.' : "Locked in and ready. Tell me what you want to conquer next.");
      return { reply, actions, provider: profile.label, tokens: out.tokens };
    }
    case '/api/voice/speak': {
      // v5.4: the voice layer sends one sentence at a time (≤ ~190 chars), so the limit only guards abuse.
      const text = String(body.text || '').trim().slice(0, profile.provider === 'speechify' ? 2000 : 800);
      if (!text) throw new AiError('Text is required for speech.', 'server', 400);
      if (profile.provider === 'speechify') {
        const clip = await speechifyTts(profile, text, speechifyVoiceFor(String(body.voice)));
        return { audioBase64: clip.audioBase64, mimeType: clip.mimeType, words: clip.words, chars: clip.chars, voice: clip.voice, provider: profile.label, tokens: { input: clip.chars, output: 0, voiceChars: clip.chars } };
      }
      if (profile.provider === 'gemini') {
        // A Speechify voice id on the Gemini fallback maps to the matching deep Gemini voice.
        const voice = geminiVoiceFor(String(body.voice));
        const res = await geminiTts(profile, text, voice, String(body.style || DEFAULT_COACH_STYLE));
        return { audioBase64: res.audioBase64, mimeType: res.mimeType, words: [], chars: text.length, voice, provider: profile.label };
      }
      // OpenAI-compatible voices do not take a style; strip punctuation that causes long pauses.
      const res = await openAiTts(profile, text.replace(/\*/g, ''));
      return { audioBase64: res.audioBase64, mimeType: res.mimeType, words: [], chars: text.length, voice: profile.ttsVoice || '', provider: profile.label };
    }
    case '/api/voice/transcribe': {
      const audioBase64 = String(body.audioBase64 || '').trim();
      if (!audioBase64) throw new AiError('Audio data is required.', 'server', 400);
      const mimeType = String(body.mimeType || 'audio/webm').split(';')[0];
      const text = profile.provider === 'gemini' ? await geminiStt(profile, audioBase64, mimeType) : await openAiStt(profile, audioBase64, mimeType);
      return { text, provider: profile.label };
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
        'Rules: 1 to 3 crisp, natural human sentences (max 55 words). No markdown, no hashtags, no emojis, no robotic clichés. Sound like a respected male mentor. Output only the spoken line.',
      ]
        .filter(Boolean)
        .join('\n');
      const text = await generateText(
        profile,
        prompt,
        'You are Core, a calm Stoic personal discipline mentor speaking directly to your user. Sound like a respected human coach — concise, steady, sharp, and encouraging.',
        `It is ${timeText || 'time to reset'}. Breathe deep, drink water, and command the next hour with calm focus.`
      );
      return { text, provider: profile.label };
    }
    case '/api/coach/proactive': {
      // v5: the coach notices something on its own (a missed reminder, pending habits, a quiet day) and speaks first.
      const name = String(body.name || 'Buddy').trim();
      const reason = String(body.reason || 'check-in').trim();
      const detail = String(body.detail || '').trim();
      const timeText = String(body.timeText || '').trim();
      const snapshot = String(body.snapshot || '').trim();
      const seedHint = Math.floor(Math.random() * 10000);
      const prompt = [
        `You are speaking FIRST — ${name} did not ask anything. Produce one short proactive nudge (variation #${seedHint}).`,
        `Why now: ${reason}. ${detail}`,
        timeText ? `Exact local time right now: ${timeText}.` : '',
        snapshot ? `Live progress:\n${snapshot}` : '',
        'Rules: 1 to 2 natural spoken sentences (max 40 words), warm but direct, mention the specific thing and why it matters right now, end with one clear action. Plain text only — zero markdown or emojis.',
      ]
        .filter(Boolean)
        .join('\n');
      const text = await generateText(
        profile,
        prompt,
        'You are Core Coach — a grounded male discipline mentor who notices what is slipping and speaks up before being asked, like a trainer who is paying attention. Never naggy, never canned.',
        detail ? `${detail} — do it now, ${name}.` : `Check in with your day now, ${name}.`
      );
      return { text, provider: profile.label };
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
        'Rules: 1 to 2 natural, grounded, energetic male coach sentences meant to be read aloud cleanly (max 45 words). Mention time or weather/progress naturally if relevant. Never sound canned. Plain text only — zero markdown or emojis.',
      ]
        .filter(Boolean)
        .join('\n');
      const text = await generateText(
        profile,
        prompt,
        'You are Core Coach — a real male discipline mentor speaking aloud to your athlete right on schedule. Keep every reminder fresh, observant, urgent, and encouraging.',
        `It is ${timeText || 'go time'}, ${name}. ${title} — move right now and keep your standard.`
      );
      return { text, provider: profile.label };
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
        profile,
        prompt,
        'You are Core Coach inside a live workout session. Speak naturally like a real gym/mobility trainer right next to the user.',
        `Lock your core on ${exercise}, ${name}. Stay disciplined and finish this set strong.`,
        90
      );
      return { text, provider: profile.label };
    }
    case '/api/nutrition/analyze': {
      const imageBase64 = String(body.imageBase64 || '').trim();
      const mimeType = String(body.mimeType || 'image/jpeg').split(';')[0];
      const mealType = String(body.mealType || 'Meal');
      const note = String(body.note || '').trim();
      if (!imageBase64) throw new AiError('Food image is required.', 'server', 400);
      const prompt = [
        `Analyze this food photo logged for ${mealType}.`,
        note ? `Extra user context: "${note}".` : '',
        'Estimate realistic portion sizes, total calories (kcal), protein (g), carbs (g), and fat (g).',
        'Return strict JSON only: {"dishName": string, "calories": number, "proteinGrams": number, "carbsGrams": number, "fatGrams": number, "summary": string (portion breakdown), "coachTip": string (1-sentence male discipline coach nutrition tip)}.',
      ]
        .filter(Boolean)
        .join('\n');
      const parsed = await generateJson<Json>(profile, prompt, 'You are a precise nutrition analyst. Return only valid JSON.', 400, { data: imageBase64, mimeType });
      if (!parsed) throw new AiError('Could not parse nutrition estimate from photo.', 'parse', 502);
      return {
        dishName: textOf(parsed.dishName, 120) || 'Analyzed Meal',
        calories: Math.max(0, Math.round(num(parsed.calories))),
        proteinGrams: Math.max(0, Math.round(num(parsed.proteinGrams))),
        carbsGrams: Math.max(0, Math.round(num(parsed.carbsGrams))),
        fatGrams: Math.max(0, Math.round(num(parsed.fatGrams))),
        summary: textOf(parsed.summary, 400),
        coachTip: textOf(parsed.coachTip, 300),
        provider: profile.label,
      };
    }
    case '/api/proof/verify': {
      const imageBase64 = String(body.imageBase64 || '').trim();
      const mimeType = String(body.mimeType || 'image/jpeg').split(';')[0];
      const category = String(body.category || 'Task').trim();
      const note = String(body.note || '').trim();
      const name = String(body.name || 'Buddy').trim();
      if (!imageBase64) throw new AiError('Proof image is required.', 'server', 400);
      // v5.5 captures (Memory, Challenge, Habit, …) are described, not judged.
      if (!JUDGED_CATEGORIES.includes(category as ProofCategory)) {
        const prompt = [
          `This is a photo ${name} saved as "${category}"${note ? ` with the note "${note.slice(0, 200)}"` : ''}.`,
          'Describe in one short sentence what the photo shows (be specific: objects, place, light, action). Then add one warm, honest sentence from a grounded male discipline coach about it. No markdown, no emojis.',
          'Return strict JSON only: {"caption": string (one sentence, max 24 words), "coachComment": string (one sentence)}.',
        ].join('\n');
        const parsed = await generateJson<Json>(profile, prompt, 'You are a precise photo describer and a grounded coach. Return only valid JSON.', 160, { data: imageBase64, mimeType });
        return {
          verified: undefined,
          score: undefined,
          verdict: 'Captured',
          coachComment: parsed?.coachComment ? textOf(parsed.coachComment, 240) : '',
          caption: parsed?.caption ? textOf(parsed.caption, 240) : '',
          provider: profile.label,
        };
      }
      const prompt = [
        `Athlete: ${name}. Claimed task category: "${category}".`,
        note ? `User note: "${note}".` : '',
        'Inspect this photo honestly as a strict yet supportive male discipline coach.',
        'Confirm whether the photo matches the task (neatly made bed for Make Bed, opened book for Book Reading, healthy food for Meal, toothbrush/sink/face for hygiene, gym/mat/sweat for Workout, daylight/up for Wake Up). If clearly unrelated, blank or a dark blur, set verified=false.',
        'Return strict JSON only: {"verified": boolean, "score": number 0-100, "verdict": string (2-5 words), "coachComment": string (1-2 spoken sentences)}.',
      ]
        .filter(Boolean)
        .join('\n');
      const parsed = await generateJson<Json>(profile, prompt, 'You are an honest discipline coach judging a proof photo. Return only valid JSON.', 300, { data: imageBase64, mimeType });
      if (!parsed) throw new AiError('Could not parse AI proof verification.', 'parse', 502);
      return {
        verified: Boolean(parsed.verified),
        score: Math.max(0, Math.min(100, Math.round(num(parsed.score, 70)))),
        verdict: textOf(parsed.verdict, 60) || 'Proof Reviewed',
        coachComment: textOf(parsed.coachComment, 400) || `Good execution logging your ${category} proof, ${name}.`,
        provider: profile.label,
      };
    }
    case '/api/coach/autopilot': {
      const name = String(body.name || 'Buddy').trim();
      const timeText = String(body.timeText || '').trim();
      const weatherSummary = String(body.weatherSummary || 'Unknown weather').trim();
      const journeySummary = String(body.journeySummary || '').trim();
      const prompt = [
        `Athlete: ${name} | Live Time: ${timeText} | Weather: ${weatherSummary}`,
        `Complete 10-to-100 Day Journey & Today State:\n${journeySummary}`,
        'Decide whether he is improving or slipping compared to 10 days ago (push-ups today vs 10 days ago, hygiene, shampoo schedule, reading, wake/sleep, weather for outdoor/indoor training, proof photos). Make ONE sharp autonomous coaching decision.',
        'Return strict JSON only: {"headline": string (4-7 words), "decision": string (1-2 sentences), "spokenBrief": string (2-3 vivid spoken sentences), "nextBestAction": string (3-6 word button label), "urgency": "push"|"steady"|"recover"}.',
      ].join('\n\n');
      const parsed = await generateJson<Json>(
        profile,
        prompt,
        'You are Core Autopilot — an attentive, always-aware male Stoic mentor monitoring live time, weather, 10-day & 100-day logs, and habits to guide the user to real life discipline. Return only valid JSON.',
        450
      );
      if (!parsed) throw new AiError('Could not parse autopilot briefing.', 'parse', 502);
      const urgency = parsed.urgency === 'recover' || parsed.urgency === 'steady' ? parsed.urgency : 'push';
      return {
        headline: textOf(parsed.headline, 80) || 'Command This Hour',
        decision: textOf(parsed.decision, 400),
        spokenBrief: textOf(parsed.spokenBrief, 500),
        nextBestAction: textOf(parsed.nextBestAction, 60) || 'Execute Now',
        urgency,
        provider: profile.label,
      };
    }
    case '/api/news': {
      if (profile.provider !== 'gemini') {
        // Live headlines need Google Search grounding; other providers would invent stale news.
        throw new AiError('Live headlines need a Gemini profile.', 'unsupported', 400);
      }
      const out = await chatAny(
        profile,
        {
          system: 'You are a news editor. Return only a strict JSON array of the 3 most important global world, science or economy headlines right now: [{"title":"...","category":"World|Tech|Economy"}]. Each title under 14 words. No markdown, no commentary.',
          input: 'List the 3 most important global world, science, or economy headlines right now.',
          maxTokens: 200,
          json: true,
          search: true,
        },
        undefined,
        30000
      );
      const items = extractJson<Array<{ title?: string; category?: string }>>(out.text, '[', ']');
      const list = Array.isArray(items)
        ? items
            .slice(0, 3)
            .filter((x) => !!x && typeof x.title === 'string')
            .map((x) => ({ title: String(x.title).trim(), category: String(x.category || 'World').trim() }))
        : [];
      return { items: list, updatedAt: new Date().toISOString(), provider: profile.label };
    }
    // ---- v2 endpoints (direct only) ----
    case '/api/coach/checkin': {
      const name = String(body.name || 'friend').trim();
      const activity = String(body.activity || '').trim();
      if (!activity) throw new AiError('Activity text is required.', 'server', 400);
      const prompt = [
        `User ${name} was asked "What are you doing right now?" and answered: "${activity.slice(0, 300)}"`,
        `Time: ${String(body.timeText || '')}. Place: ${String(body.place || 'unknown')}.`,
        'Classify the activity and answer like a grounded male coach. Output strict JSON only: {"verdict": "good"|"neutral"|"bad"|"unclear", "category": string (one word: training, sleep, work, study, food, rest, scroll, entertainment, hygiene, other), "reply": string (1-2 spoken sentences, max 40 words, honest and encouraging or firmly redirecting), "nudge": string or null (a concrete next action when verdict is bad/neutral)}.',
      ].join('\n');
      const parsed = await generateJson<Json>(profile, prompt, 'You are Core Coach. Return only valid JSON.', 220);
      if (!parsed) throw new AiError('Could not read that answer.', 'parse', 502);
      const verdict = ['good', 'neutral', 'bad', 'unclear'].includes(String(parsed.verdict)) ? String(parsed.verdict) : 'unclear';
      return { verdict, category: textOf(parsed.category, 30), reply: textOf(parsed.reply, 300), nudge: parsed.nudge ? textOf(parsed.nudge, 120) : null, provider: profile.label };
    }
    case '/api/medicine/analyze': {
      const medicines = String(body.medicines || '').trim();
      const adherence = String(body.adherence || '').trim();
      if (!medicines) throw new AiError('No medicines to analyse.', 'server', 400);
      const prompt = [
        'Analyse this medicine / supplement schedule honestly and in depth.',
        `Schedule:\n${medicines.slice(0, 3000)}`,
        adherence ? `Adherence:\n${adherence.slice(0, 1500)}` : '',
        'Cover: what each medicine is typically used for, why the before/after-food timing matters for it, common timing mistakes in this schedule, well-known food or supplement interactions and duplication, what adherence patterns suggest, and what to ask the doctor or pharmacist. Never change doses.',
        'Return strict JSON only: {"summary": string (2-3 sentences), "insights": string[] (4-7 specific points, one sentence each), "warnings": string[] (0-4 red flags in plain language, empty array when none), "scheduleTips": string[] (2-4 practical timing tips), "disclaimer": string}.',
      ]
        .filter(Boolean)
        .join('\n');
      const parsed = await generateJson<Json>(profile, prompt, 'You are a careful health educator. Return only valid JSON, never medical advice beyond general education.', 900);
      if (!parsed) throw new AiError('Could not analyse the medicines.', 'parse', 502);
      const arr = (v: unknown) => (Array.isArray(v) ? v.map((s) => textOf(s, 300)).filter(Boolean) : []);
      return {
        summary: textOf(parsed.summary, 600),
        insights: arr(parsed.insights),
        warnings: arr(parsed.warnings),
        scheduleTips: arr(parsed.scheduleTips),
        disclaimer: textOf(parsed.disclaimer, 300) || 'General education only — confirm with your doctor or pharmacist.',
        provider: profile.label,
      };
    }
    case '/api/script/generate': {
      const title = String(body.title || '').trim();
      const kind = String(body.kind || 'motivation').trim();
      const brief = String(body.brief || '').trim();
      const name = String(body.name || 'friend').trim();
      const prompt = [
        `Write a powerful spoken script titled "${title || kind + ' script'}" of kind "${kind}" for ${name}.`,
        brief ? `What the user asked for: "${brief.slice(0, 500)}"` : '',
        'Rules: written to be READ ALOUD by a calm, deep male coach voice. Natural spoken English, short sentences, second person, no markdown, no stage directions in brackets, no emojis. Break it into 4-8 sections, each 60-140 words, with a short section label.',
        'Return strict JSON only: {"title": string, "kind": "' + kind + '", "voiceStyle": string (e.g. "calm bedtime narrator"), "sections": [{"label": string, "text": string}]}',
      ]
        .filter(Boolean)
        .join('\n');
      const parsed = await generateJson<Json>(profile, prompt, 'You are a master motivational writer. Return only valid JSON.', 2400);
      if (!parsed || !Array.isArray(parsed.sections)) throw new AiError('Could not generate that script. Try again.', 'parse', 502);
      const sections = (parsed.sections as Json[])
        .map((s) => ({ label: textOf(s.label, 60), text: textOf(s.text, 1200), pauseAfterSec: 2 }))
        .filter((s) => s.text);
      if (!sections.length) throw new AiError('The script came back empty. Try again.', 'parse', 502);
      const text = sections.map((s) => (s.label ? `${s.label}: ` : '') + s.text).join('\n\n');
      return { title: textOf(parsed.title, 100) || title || 'Coach Script', kind, voiceStyle: textOf(parsed.voiceStyle, 80), sections, text, provider: profile.label };
    }
    case '/api/coach/plan-day': {
      const name = String(body.name || 'friend').trim();
      const prompt = [
        `Plan today for ${name}.`,
        `Context:\n${String(body.snapshot || '').slice(0, 1800)}`,
        `Already scheduled:\n${String(body.existing || 'nothing').slice(0, 1200)}`,
        `Current local time: ${String(body.timeText || '').trim()}. The user sleeps from ${String(body.bedTime || '23:00')} to ${String(body.wakeTime || '06:00')} — NEVER plan anything during those hours; it is night, not exercise time.`,
        'Create a realistic schedule from now until bedtime using reminders. Avoid duplicates with what already exists. Each item needs a time, a short title, a category (Water, Breathing, Gym, Focus, Sleep, Stoic, Meal, Care, Room, Wake, Posture, Activity, General) and an aiNote coaching line (max 14 words) the coach will say at that moment. No item later than bedtime.',
        'Return strict JSON only: {"items": [{"time": "HH:MM 24h", "title": string, "category": string, "aiNote": string}]} — 4 to 9 items.',
      ].join('\n');
      const parsed = await generateJson<Json>(profile, prompt, 'You are Core Coach planning a disciplined day. Return only valid JSON.', 900);
      const items = Array.isArray(parsed?.items) ? (parsed.items as Json[]) : [];
      const nowMin = Number(body.nowMinutes || 0);
      // v5.2: hard sleep-window guard — a plan item during the user's night is dropped, whatever the model said.
      const bedMin = parseHmLocal(String(body.bedTime || '23:00'), 23 * 60);
      const wakeMin = parseHmLocal(String(body.wakeTime || '06:00'), 6 * 60);
      const inSleep = (min: number) => (bedMin > wakeMin ? min >= bedMin || min < wakeMin : min >= bedMin && min < wakeMin);
      const plan = items
        .map((it) => {
          const time = /^([01]?\d|2[0-3]):[0-5]\d$/.test(String(it.time)) ? String(it.time).padStart(5, '0') : '';
          const [h, m] = time ? time.split(':').map(Number) : [NaN, NaN];
          const minutes = Number.isFinite(h) ? h * 60 + m : -1;
          const category = String(it.category || 'General');
          const allowed = ['Water', 'Breathing', 'Gym', 'Focus', 'Sleep', 'Stoic', 'Meal', 'Care', 'Room', 'Wake', 'Posture', 'Activity', 'Medicine', 'General'];
          const sleepSafe = minutes < 0 || !inSleep(minutes) || category === 'Sleep';
          return {
            time,
            title: textOf(it.title, 80),
            category: allowed.includes(category) ? category : 'General',
            aiNote: textOf(it.aiNote, 120),
            valid: Boolean(time && minutes >= nowMin && it.title && sleepSafe),
          };
        })
        .filter((p) => p.valid)
        .sort((a, b) => a.time.localeCompare(b.time))
        .slice(0, 9)
        .map(({ valid: _valid, ...rest }) => rest);
      return { items: plan, provider: profile.label };
    }
    case '/api/coach/quit-review': {
      const prompt = [
        'Review this quit / addiction progress as a firm, warm coach.',
        `Quit clocks & history:\n${String(body.summary || '').slice(0, 2500)}`,
        'Identify the risky hours and triggers, praise real progress, and design a concrete plan. Return strict JSON only: {"summary": string (2 sentences), "riskTimes": string[] (e.g. "23:00–01:00"), "advice": string[] (3-5 specific lines), "protocol": string[] (4-6 short imperative steps to follow when an urge hits), "commitment": string (a daily "I will not … because …" sentence in the user\'s voice)}.',
      ].join('\n');
      const parsed = await generateJson<Json>(profile, prompt, 'You are Core Coach, an addiction-recovery mentor. Return only valid JSON.', 700);
      if (!parsed) throw new AiError('Could not review that habit.', 'parse', 502);
      const arr = (v: unknown) => (Array.isArray(v) ? v.map((s) => textOf(s, 240)).filter(Boolean) : []);
      return {
        summary: textOf(parsed.summary, 500),
        riskTimes: arr(parsed.riskTimes),
        advice: arr(parsed.advice),
        protocol: arr(parsed.protocol),
        commitment: textOf(parsed.commitment, 200),
        provider: profile.label,
      };
    }
    case '/api/coach/phone-review': {
      const prompt = [
        'Review this phone usage report as a discipline coach.',
        `Report:\n${String(body.report || '').slice(0, 1800)}`,
        'Return strict JSON only: {"summary": string (2 sentences), "worstApps": string[] (0-3 app names), "advice": string[] (2-4 practical lines)}.',
      ].join('\n');
      const parsed = await generateJson<Json>(profile, prompt, 'You are Core Coach reviewing screen time. Return only valid JSON.', 400);
      const arr = (v: unknown) => (Array.isArray(v) ? v.map((s) => textOf(s, 240)).filter(Boolean) : []);
      return { summary: textOf(parsed?.summary, 500), worstApps: arr(parsed?.worstApps), advice: arr(parsed?.advice), provider: profile.label };
    }
    case '/api/coach/lines-batch': {
      const keys = Array.isArray(body.keys) ? (body.keys as string[]).map((k) => String(k)).slice(0, 12) : [];
      if (!keys.length) throw new AiError('Nothing to generate.', 'server', 400);
      const prompt = [
        `Write fresh spoken coaching lines for ${String(body.name || 'friend')} for tomorrow's schedule. Time: ${String(body.timeText || '')}. Weather: ${String(body.weather || 'unknown')}.`,
        `Today snapshot: ${String(body.snapshot || '').slice(0, 900)}`,
        'Return strict JSON only: an object whose keys are exactly the request keys below and whose values are 1-2 spoken sentences (max 32 words), each tailored to that moment, no markdown.',
        `Request keys: ${JSON.stringify(keys)}`,
        `Moment hints: ${String(body.hints || '{}').slice(0, 1500)}`,
      ].join('\n');
      const parsed = await generateJson<Json>(profile, prompt, 'You are Core Coach writing tomorrow\'s spoken nudges in one go. Return only valid JSON.', 1300);
      const lines: Record<string, string> = {};
      keys.forEach((k) => {
        const v = textOf(parsed?.[k], 220);
        if (v && !/^\s*\{/.test(v)) lines[k] = v;
      });
      return { lines, provider: profile.label };
    }
    // ---- v3 ----
    case '/api/coach/initiative': {
      const name = String(body.name || 'friend').trim();
      const prompt = [
        `You are the always-on discipline coach inside the Core app. It is check-in time for ${name} (the app checks in every ${Math.round(Number(body.intervalMinutes) || 60)} minutes while it is open).`,
        `Local time: ${String(body.timeText || '')}.`,
        `Live snapshot:\n${String(body.snapshot || '').slice(0, 1600)}`,
        memoryLine(body.memory),
        toneLine(body.tone),
        `Coach decides next. Rules: "speak" = one short out-loud nudge when something is clearly off track; "ask" = open the "what are you doing right now?" card when the activity is unknown or vague; "remind" = create ONE concrete reminder only when something specific and time-sensitive is still unscheduled (max 1 a day, never a duplicate of what exists); "none" = stay quiet when the day is on track or the user is focused. Prefer none or speak over ask unless you truly do not know what they are doing.`,
        'Return strict JSON only: {"action": "speak"|"ask"|"remind"|"none", "text": string (the spoken line for speak, max 35 words, plain text, empty otherwise), "question": string (optional short check-in question for ask), "reminder": {"title": string, "time": "HH:MM 24h", "category": string}}.',
      ]
        .filter(Boolean)
        .join('\n');
      const parsed = await generateJson<Json>(profile, prompt, 'You are Core Coach deciding your next move. Return only valid JSON.', 260);
      if (!parsed) throw new AiError('The coach had nothing to say.', 'parse', 502);
      const action = initiativeAction(parsed.action);
      const rawReminder = (parsed.reminder && typeof parsed.reminder === 'object' ? parsed.reminder : null) as Json | null;
      const time = rawReminder ? toHhmmText(rawReminder.time) : '';
      const category = rawReminder ? String(rawReminder.category || '') : '';
      const reminder = rawReminder && time && PLAN_CATEGORIES.includes(category) ? { title: textOf(rawReminder.title, 80) || 'Coach reminder', time, category } : null;
      return {
        action,
        text: action === 'speak' ? textOf(parsed.text, 240) || 'Eyes up. Back to the plan.' : '',
        question: action === 'ask' ? textOf(parsed.question, 120) : '',
        reminder,
        provider: profile.label,
      };
    }
    case '/api/coach/weekly-review': {
      const name = String(body.name || 'friend').trim();
      const prompt = [
        `Write the weekly review for ${name} as Core Coach, a grounded male mentor.`,
        toneLine(body.tone),
        memoryLine(body.memory),
        `Week in numbers:\n${String(body.assessment || '').slice(0, 2400)}`,
        String(body.context || '').trim() ? `Extra context:\n${String(body.context).slice(0, 900)}` : '',
        'Return strict JSON only: {"title": string (max 8 words), "summary": string (3-5 honest sentences spoken to the user in second person, plain text, no flattery), "wins": string[] (2-4 short lines), "misses": string[] (2-4 short lines, blame-free), "plan": string[] (3-5 concrete actions for next week, one line each), "score": number 0-100}.',
      ]
        .filter(Boolean)
        .join('\n');
      const parsed = await generateJson<Json>(profile, prompt, 'You are Core Coach writing a weekly review. Return only valid JSON.', 800);
      if (!parsed || !textOf(parsed.summary)) throw new AiError('The weekly review came back empty.', 'parse', 502);
      return {
        title: textOf(parsed.title, 80) || 'Weekly review',
        summary: textOf(parsed.summary, 900),
        wins: listOf(parsed.wins, 5, 200),
        misses: listOf(parsed.misses, 5, 200),
        plan: listOf(parsed.plan, 6, 220),
        score: Math.max(0, Math.min(100, Math.round(Number(parsed.score) || 0))),
        provider: profile.label,
      };
    }
    case '/api/workout/plan': {
      const goal = PLAN_GOALS.includes(String(body.goal)) ? String(body.goal) : 'strength';
      const level = PLAN_LEVELS.includes(String(body.level)) ? String(body.level) : 'beginner';
      const prompt = [
        `Design a 7-day workout plan for ${String(body.name || 'the user')}. Goal: ${goal}. Level: ${level}.`,
        `Minutes available per session: ${Math.round(Number(body.minutes) || 30)}. Rest days wanted: ${Math.round(Number(body.restDays) || 2)}.`,
        `Constraints / notes: ${String(body.notes || 'none').slice(0, 400)}`,
        `Exercises the app can run (use these ids exactly):\n${String(body.catalog || '').slice(0, 1800)}`,
        'Return strict JSON only: {"days": {"1": {"title": string, "exerciseIds": string[], "sets": number, "reps": number}}, "notes": string}. Keys are "0" to "6" (0 = Sunday); leave rest days out. 3 to 5 training days, balanced across Upper / Lower / Core / Cardio, realistic for the level. notes = two sentences of guidance.',
      ].join('\n');
      const parsed = await generateJson<Json>(profile, prompt, 'You are Core Coach, a careful strength coach. Return only valid JSON.', 800);
      const days = parsed && parsed.days && typeof parsed.days === 'object' ? (parsed.days as Json) : {};
      if (!Object.keys(days).length) throw new AiError('No usable plan came back.', 'parse', 502);
      return { days, notes: textOf(parsed?.notes, 400), provider: profile.label };
    }
    case '/api/goal/breakdown': {
      const prompt = [
        `Break this goal into concrete doable tasks for ${String(body.name || 'the user')}.`,
        `Goal: "${String(body.goalTitle || '').slice(0, 160)}" — ${Number(body.current) || 0}/${Number(body.target) || '?'} ${String(body.unit || '')}, deadline ${String(body.deadline || 'none')}.`,
        `Notes: ${String(body.notes || 'none').slice(0, 400)}`,
        'Return strict JSON only: {"tasks": string[]} — 4 to 8 short imperative tasks, each starting with a verb, max 12 words, ordered first to last.',
      ].join('\n');
      const parsed = await generateJson<Json>(profile, prompt, 'You are Core Coach planning next steps. Return only valid JSON.', 400);
      const tasks = listOf(parsed?.tasks, 8, 140);
      if (!tasks.length) throw new AiError('No tasks came back for that goal.', 'parse', 502);
      return { tasks, provider: profile.label };
    }
    default:
      throw new AiError(`Unknown AI request: ${path}`, 'server', 404);
  }
}

function initiativeAction(raw: unknown): InitiativeAction {
  const action = String(raw || '').toLowerCase();
  return (INITIATIVE_ACTIONS as string[]).includes(action) ? (action as InitiativeAction) : 'none';
}

/** "9:5", "09:30", "21:00" → "HH:MM" or ''. */
export function toHhmmText(raw: unknown): string {
  const m = /^(\d{1,2}):(\d{1,2})$/.exec(String(raw ?? '').trim());
  if (!m) return '';
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return '';
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}
