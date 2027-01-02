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
import type { AiCapability, AiProfile } from '../types/core';
import { buildAgentSystemPrompt, buildToolResultsTurn, memoryLine, toneLine } from './agentPrompt';
import { JUDGED_CATEGORIES } from '../utils/captures';
import type { ProofCategory } from '../types/core';
import { parseActions, stripActions } from './agentTools';
import { AI_MODELS, isAllowedVoice } from './aiModels';
import { geminiVoiceFor, speechifyVoiceFor, SPEECHIFY_API_BASE, SPEECHIFY_DEFAULT_FORMAT, SPEECHIFY_DEFAULT_MODEL, SPEECHIFY_MAX_INFLIGHT_PER_KEY } from './voices';
import type { TokenCount } from './aiProfiles';
import { JSON_ENDPOINTS, extractJson, num, textOf, type JsonEndpointSpec } from './jsonEndpoints';
import { ensurePlayableAudio } from '../utils/audioFormat';
import { countWords } from '../utils/voiceText';

import { parseGeminiRetry } from './aiProfiles';
import { now } from '../utils/clock';
import { AiError, fetchWithTimeout, isOffline, type Json } from './aiCore';

const DEFAULT_TIMEOUT_MS = 45000;
/** v6: an agent reply must never be cut off by its output budget — this is the floor for any chat call. */
export const MIN_AGENT_MAX_TOKENS = 512;

/** Re-exported for the tests and the server (the helper now lives with the endpoint specs). */
export { toHhmmText } from './jsonEndpoints';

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

/** Reads token counts from any provider's response shape (OpenAI usage / Gemini usage / Interactions usage). */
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
    // v9: Google's answer says whether the minute window or the whole day is gone, and how long to wait.
    const hint = parseGeminiRetry(msg);
    const err = new AiError(
      hint.daily ? `${profileLabel}: today's free quota is used up — rotating to the next key.` : `${profileLabel}: per-minute rate limit — rotating to the next key.`,
      'rate-limit',
      429
    );
    err.retryMs = hint.retryMs;
    err.daily = hint.daily;
    return err;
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
    else {
      // v6: a vision turn arrives as Interactions-style parts ({ type: 'image', data, mime_type }).
      // generateContent wants `inlineData` — the old code flattened every part to text and the photo never reached the model.
      for (const part of input) {
        if (part && typeof part === 'object' && part.type === 'image' && typeof part.data === 'string') {
          parts.push({ inlineData: { data: part.data, mimeType: String(part.mime_type || part.mimeType || 'image/jpeg').split(';')[0] } });
        } else if (typeof part === 'string') {
          parts.push({ text: part });
        } else {
          parts.push({ text: String((part as { text?: string } | null)?.text || '') });
        }
      }
    }
    const config = {
      ...(chat.system ? { systemInstruction: chat.system } : {}),
      ...(chat.search ? { tools: [{ googleSearch: {} }] } : {}),
      // v6: never let a reply be cut off — 512 tokens is the floor for every chat call.
      maxOutputTokens: Math.max(MIN_AGENT_MAX_TOKENS, Math.round(chat.maxTokens) || 0),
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
  // A photo must reach the model: a plain-text prompt becomes a text part next to the image part.
  // (Only an array input used to carry the image, so the JSON vision endpoints sent none.)
  const content = image ? withImage(Array.isArray(chat.input) ? chat.input : [{ type: 'text', text: chat.input }], image) : chat.input;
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
 * v6: speaks with Gemini TTS through the v1beta Interactions API — `ai.interactions.create` with an
 * audio `response_format` (the SDK types: `AudioResponseFormat { type: 'audio', mime_type, sample_rate }`)
 * and the voice in `generation_config.speech_config`. The response carries `output_audio`
 * (`{ data, mime_type, sample_rate, type: 'audio' }`), which is already a WAV container when the API
 * honours the request — so the payload is inspected and a WAV header is added ONLY for raw PCM.
 */
async function geminiTtsInteractions(ai: GeminiClient, model: string, text: string, voice: string, style: string): Promise<{ audioBase64: string; mimeType: string; tokens?: TokenCount }> {
  const interaction = await withTimeout(
    ai.interactions.create({
      model,
      input: `Say exactly the following words out loud, in a ${style}. Do not add anything else:\n${text}`,
      generation_config: { speech_config: [{ voice }] },
      response_format: { type: 'audio', mime_type: 'audio/wav', sample_rate: 24000 },
      store: false,
    }),
    DEFAULT_TIMEOUT_MS,
    'Voice generation'
  );
  const audio = interaction.output_audio;
  if (!audio?.data) throw new AiError('The voice model returned no audio.', 'parse', 502);
  const clip = ensurePlayableAudio(audio.data, audio.mime_type, audio.sample_rate || 24000);
  return { audioBase64: clip.audioBase64, mimeType: clip.mimeType, tokens: readTokens(interaction) };
}

/**
 * The proven `models.generateContent` path (raw PCM at 24 kHz) — used when the Interactions API
 * rejects the audio request shape or returns no audio for this model.
 */
async function geminiTtsGenerateContent(ai: GeminiClient, model: string, text: string, voice: string, style: string): Promise<{ audioBase64: string; mimeType: string }> {
  const response = (await withTimeout(
    ai.models.generateContent({
      model,
      contents: [{ text: `Say exactly the following words out loud, in a ${style}. Do not add anything else:\n${text}` }],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
      },
    } as never),
    DEFAULT_TIMEOUT_MS,
    'Voice generation'
  )) as unknown as {
    candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> } }>;
  };
  const inline = response.candidates?.[0]?.content?.parts?.find((pt) => pt.inlineData?.data)?.inlineData;
  if (!inline?.data) throw new AiError('The voice model returned no audio.', 'parse', 502);
  // Raw PCM → a playable WAV; a container that slipped through (RIFF/WAVE, MP3) passes untouched.
  return ensurePlayableAudio(inline.data, inline.mimeType, 24000);
}

/** True when an error means "this request shape is not accepted here" (so the older path may still work). */
function isRequestShapeError(err: unknown): boolean {
  const e = err as { status?: number; message?: string } | null;
  const status = Number(e?.status) || 0;
  if (status === 400 || status === 404 || status === 415 || status === 422) return true;
  return /unknown (field|argument)|unrecognized|unsupported|not supported|invalid argument|no such (model|field)/i.test(String(e?.message || ''));
}

async function geminiTtsOnce(ai: GeminiClient, model: string, text: string, voice: string, style: string): Promise<{ audioBase64: string; mimeType: string; tokens?: TokenCount }> {
  const safeVoice = isAllowedVoice(voice) ? voice : 'Charon';
  try {
    return await geminiTtsInteractions(ai, model, text, safeVoice, style);
  } catch (err) {
    // Only a request-shape problem is worth a second attempt on generateContent — quota / key /
    // network errors are reported as they are (the router already handles them).
    if (err instanceof AiError ? err.code !== 'parse' : !isRequestShapeError(err)) throw err;
    return geminiTtsGenerateContent(ai, model, text, safeVoice, style);
  }
}

async function geminiTts(profile: AiProfile, text: string, voice: string, style: string): Promise<{ audioBase64: string; mimeType: string; tokens?: TokenCount }> {
  const model = profile.ttsModel || AI_MODELS.tts;
  const ai = await geminiClient(profile.apiKey);
  // Full-quality voice first; the other TTS model when the first is unavailable or over quota.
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

/**
 * v6: transcribes through the Interactions API — the recording is an audio content part
 * (`{ type: 'audio', data, mime_type }`, see `Interactions.AudioContent`) next to the instruction,
 * and the transcript is `output_text`.
 */
async function geminiStt(profile: AiProfile, audioBase64: string, mimeType: string): Promise<string> {
  const ai = await geminiClient(profile.apiKey);
  const model = profile.sttModel || AI_MODELS.transcribe;
  const mime = (mimeType || 'audio/webm').split(';')[0];
  const instruction = 'Transcribe this spoken audio. Reply with the exact words only — no commentary, no quotes.';
  const transcribe = async (): Promise<string> => {
    const interaction = await withTimeout(
      ai.interactions.create({
        model,
        input: [
          { type: 'audio', data: audioBase64, mime_type: mime },
          { type: 'text', text: instruction },
        ],
        store: false,
      }),
      DEFAULT_TIMEOUT_MS,
      'Transcription'
    );
    return (interaction.output_text || '').trim();
  };
  const transcribeLegacy = async (): Promise<string> => {
    const response = (await withTimeout(
      ai.models.generateContent({
        model,
        contents: [{ inlineData: { data: audioBase64, mimeType: mime } }, { text: instruction }],
      } as never),
      DEFAULT_TIMEOUT_MS,
      'Transcription'
    )) as unknown as { text?: string; candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    const text = response.text ?? (response.candidates || []).map((c) => (c.content?.parts || []).map((pt) => pt?.text || '').join('')).join('');
    return (text || '').trim();
  };
  try {
    try {
      return await transcribe();
    } catch (err) {
      if (isRequestShapeError(err)) return await transcribeLegacy();
      throw err;
    }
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

// toneLine / memoryLine (agentPrompt.ts) and textOf / listOf / num / toHhmmText / initiativeAction
// (jsonEndpoints.ts) are shared with the Express server; the ones this file still uses are imported above.

// ---------------------------------------------------------------------------
// v10: "Match my body" — the full-body photo assessment (/api/avatar/body)
// The prompt is shared with the Express server (server.ts imports it). The answer is the model's
// JSON as is (or { error: 'not_full_body' }); the app parses and clamps it with `parseBodyProfile`
// (src/utils/avatar/engine.ts), so no transport normalises it.
// ---------------------------------------------------------------------------

/** System instruction for the body-photo assessment. */
export const AVATAR_BODY_SYSTEM = [
  'You are a careful, honest fitness assessor. You look at ONE full-body photo and estimate the person\'s build, body fat, muscle and posture.',
  'Everything you give is a rough estimate from a single photo, not a measurement and not medical advice.',
  'Judge only what is visible. Never assume or comment on gender, ethnicity or skin colour, and never use gendered words of address (sir, ma\'am, bro).',
  'Answer with STRICT JSON only: no markdown, no code fences, no prose before or after the JSON.',
].join('\n');

/**
 * The user turn for the body-photo assessment. The keys are the ones `parseBodyProfile` reads,
 * plus `confidence` and `muscleByPart`, which the model is asked for and the parser ignores for now.
 */
export function buildAvatarBodyPrompt(name: unknown): string {
  const who = String(name ?? '')
    .trim()
    .slice(0, 60);
  return [
    'Assess the body of the person in this one photo.',
    who ? `The person\'s name is ${who}; you may use it once in the notes.` : '',
    'Return strict JSON only with exactly these keys: {"bodyFatPct": number (estimated body-fat percentage, 6 to 45), "muscle": level (overall muscle), "muscleByPart": {"chest": level, "shoulders": level, "arms": level, "back": level, "core": level, "legs": level} (muscle per body part; core means the midsection), "build": "slim" | "average" | "broad", "belly": number (belly fat, 0 = flat to 1 = very prominent), "posture": "slouched" | "neutral" | "upright", "confidence": number (0 to 1, how sure you are of this estimate), "notes": string (at most 200 characters, friendly, plain language: it says that this is an estimate from a photo and makes no medical claims)} where level is "low" | "average" | "high" | "very_high".',
    'If the photo is not a full-body photo of one person (a face or upper body only, the head or feet cut off, several people, no person, a drawing or a screenshot), answer with exactly {"error": "not_full_body"} and nothing else.',
    'When something is hard to see, lower "confidence" instead of guessing. This is an estimate, not medical advice.',
  ]
    .filter(Boolean)
    .join('\n');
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
      // v6: a reply must never be cut off by its output budget — 512 tokens is the floor.
      const maxTokens = Math.max(MIN_AGENT_MAX_TOKENS, smart ? (talkative ? 450 : 280) : talkative ? 700 : 420);
      // v3: a photo (meal, proof, anything) goes to a vision-capable profile as a multimodal turn.
      const photoData = String(body.imageBase64 || '').trim();
      const photo = photoData ? { data: photoData, mimeType: String(body.mimeType || 'image/jpeg').split(';')[0] } : undefined;
      const photoSystem = `${system}\n\nThe user attached a photo. Look at it carefully, say in one sentence what you see, then answer their message about it.`;

      // v6 truthful tool loop: the app executed the actions of the previous turn and reports what really
      // happened. No new actions are parsed — the model gets the real outcomes and writes the final answer.
      if (Array.isArray(body.actionResults)) {
        const followUp = `${input}\n\n${buildToolResultsTurn(body.actionResults)}`;
        const out = await chatAny(
          profile,
          {
            system: `${photo ? photoSystem : system}\n\nThis turn only asks for the final spoken answer about the tool results below — do not emit another action block.`,
            input: photo ? ([{ type: 'text', text: followUp }] as never) : followUp,
            maxTokens,
          },
          photo,
          60000,
          stream.onDelta
        );
        const reply = stripActions(out.text) || 'Done — that is what changed in Core.';
        return { reply, actions: [], provider: profile.label, tokens: out.tokens };
      }

      const out = await chatAny(
        profile,
        photo
          ? { system: photoSystem, input: [{ type: 'text', text: input }] as never, maxTokens: Math.max(maxTokens, 520) }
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
        // v6: `words` is the WORD COUNT of the input text (Gemini has no speech marks); `chars` the billed length.
        return { audioBase64: res.audioBase64, mimeType: res.mimeType, words: countWords(text), chars: text.length, voice, provider: profile.label, ...(res.tokens ? { tokens: res.tokens } : {}) };
      }
      // OpenAI-compatible voices do not take a style; strip punctuation that causes long pauses.
      const res = await openAiTts(profile, text.replace(/\*/g, ''));
      return { audioBase64: res.audioBase64, mimeType: res.mimeType, words: countWords(text), chars: text.length, voice: profile.ttsVoice || '', provider: profile.label };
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
        body.hourly ? `Rest of today: ${String(body.hourly).slice(0, 120)}.` : '',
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
    case '/api/books/page': {
      const imageBase64 = String(body.imageBase64 || '').trim();
      const mimeType = String(body.mimeType || 'image/jpeg').split(';')[0];
      if (!imageBase64) throw new AiError('Page image is required.', 'server', 400);
      const bookTitle = textOf(body.title, 120) || 'the book';
      const pageNum = Number(body.page || 0);
      const prompt = [
        `This is a photograph of page ${pageNum || '?'} of the paper book "${bookTitle}".`,
        '1) Transcribe the printed text on the page exactly as written (keep paragraph breaks; ignore page numbers, headers and marginalia; use [illegible] for unreadable words).',
        '2) Explain in 2-3 sentences what this page says and why it matters for the argument or story.',
        '3) Give one suggestion that helps the reader get more out of this page.',
        'Return strict JSON only: {"text": string (the transcription), "note": string (the explanation), "suggestion": string (one sentence)}.',
      ].join('\n');
      const parsed = await generateJson<Json>(profile, prompt, 'You are a careful reader transcribing and explaining a book page. Return only valid JSON.', 2400, { data: imageBase64, mimeType });
      if (!parsed || (!textOf(parsed.text) && !textOf(parsed.note))) throw new AiError('Could not read the page.', 'parse', 502);
      return { text: textOf(parsed.text, 6000), note: textOf(parsed.note, 700), suggestion: textOf(parsed.suggestion, 300), provider: profile.label };
    }
    case '/api/avatar/body': {
      // v10: the answer is returned as the model gave it (or { error: 'not_full_body' }) — the app's
      // parseBodyProfile is tolerant and clamps, so nothing is normalised here.
      const imageBase64 = String(body.imageBase64 || '').trim();
      const mimeType = String(body.mimeType || 'image/jpeg').split(';')[0];
      if (!imageBase64) throw new AiError('Full-body photo is required.', 'server', 400);
      const parsed = await generateJson<Json>(profile, buildAvatarBodyPrompt(body.name), AVATAR_BODY_SYSTEM, 400, { data: imageBase64, mimeType });
      if (!parsed || Array.isArray(parsed)) throw new AiError('Could not read the body from the photo.', 'parse', 502);
      return { ...parsed, provider: profile.label };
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
      return { items: list, updatedAt: now().toISOString(), provider: profile.label };
    }
    // ---- v2/v3 JSON endpoints: prompt + parser live in jsonEndpoints.ts, shared with the Express server ----
    case '/api/coach/checkin':
    case '/api/medicine/analyze':
    case '/api/script/generate':
    case '/api/coach/plan-day':
    case '/api/coach/quit-review':
    case '/api/coach/phone-review':
    case '/api/coach/lines-batch':
    case '/api/coach/initiative':
    case '/api/coach/weekly-review':
    case '/api/workout/plan':
    case '/api/goal/breakdown':
    case '/api/books/guide':
    case '/api/books/ask':
    case '/api/coach/autopilot': {
      const spec = JSON_ENDPOINTS[path] as JsonEndpointSpec<Json>;
      const parsed = await generateJson<Json>(profile, spec.buildPrompt(body), spec.system, spec.maxTokens);
      return { ...spec.parse(parsed, body), provider: profile.label };
    }
    default:
      throw new AiError(`Unknown AI request: ${path}`, 'server', 404);
  }
}

