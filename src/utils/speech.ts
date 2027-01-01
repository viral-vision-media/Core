/**
 * v5 speech input — one place for "turn what the user says into text".
 *
 * Two engines:
 *  - `web`: the browser's SpeechRecognition (Android Chrome / WebView). Free, on-device-ish,
 *    supports live interim results. Not available in Firefox or iOS Safari.
 *  - `provider`: record with MediaRecorder and transcribe through the user's AI provider
 *    (Gemini audio model or a Whisper model on any OpenAI-compatible provider). Works wherever a
 *    key with the `stt` capability exists — this is the fallback that makes Voice Talk usable in
 *    browsers without SpeechRecognition.
 *
 * v6: `listenWithFallback` chains the two — the web engine when the browser has it, otherwise (or
 * when it fails to start) a recording that is transcribed by the provider — so a caller gets the
 * same `onFinal` / `onEnd` contract either way.
 *
 * Everything here is defensive: no microphone, no MediaRecorder, no provider → a clear reason.
 */
import { aiRequest } from '../services/ai';

export type SttEngine = 'web' | 'provider' | 'none';

export const STT_LANGUAGES: Array<{ code: string; label: string }> = [
  { code: 'en-US', label: 'English (US)' },
  { code: 'en-GB', label: 'English (UK)' },
  { code: 'bn-BD', label: 'বাংলা (Bangla)' },
  { code: 'hi-IN', label: 'हिन्दी (Hindi)' },
  { code: 'ar-SA', label: 'العربية (Arabic)' },
  { code: 'es-ES', label: 'Español (Spanish)' },
  { code: 'fr-FR', label: 'Français (French)' },
  { code: 'de-DE', label: 'Deutsch (German)' },
  { code: 'pt-BR', label: 'Português (Brazil)' },
  { code: 'tr-TR', label: 'Türkçe (Turkish)' },
  { code: 'id-ID', label: 'Bahasa Indonesia' },
  { code: 'ja-JP', label: '日本語 (Japanese)' },
];

interface SpeechReco {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
}

type RecoCtor = new () => SpeechReco;

export function getSpeechRecognitionCtor(): RecoCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecoCtor; webkitSpeechRecognition?: RecoCtor };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

/** True when at least one enabled AI profile can transcribe audio. */
export function hasSttProvider(profiles: Array<{ enabled: boolean; caps: string[]; apiKey?: string }> | undefined): boolean {
  return Boolean(profiles?.some((p) => p.enabled && (p.caps || []).includes('stt') && p.apiKey));
}

export function detectSttEngine(profiles: Array<{ enabled: boolean; caps: string[]; apiKey?: string }> | undefined): SttEngine {
  if (getSpeechRecognitionCtor()) return 'web';
  if (hasSttProvider(profiles)) return 'provider';
  return 'none';
}

export interface ListenHandlers {
  onInterim?: (text: string) => void;
  onFinal: (text: string) => void;
  onError: (message: string) => void;
  /** Fires whenever the recognizer stops (silence, error, stop()) — at most once per session. */
  onEnd: () => void;
  onStart?: () => void;
  /** v6: the raw SpeechRecognition error code (`not-allowed`, `network`, …) — lets a wrapper react to the code, not the wording. */
  onErrorCode?: (code: string) => void;
}

export interface ListenSession {
  stop(): void;
  abort(): void;
}

/** Human explanation for a SpeechRecognition error code. */
export function describeRecoError(code: string): string | null {
  switch (code) {
    case 'no-speech':
    case 'aborted':
    case 'audio-capture':
      return null; // benign — the caller re-arms
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone blocked — allow the microphone for Core and try again.';
    case 'network':
      return 'The speech service could not be reached. Check your connection, or add an AI key with speech-to-text (Groq / Gemini) and Core will use it instead.';
    case 'language-not-supported':
      return 'The selected speech language is not supported by this browser — pick another in the voice settings.';
    default:
      return 'Microphone unavailable — check the mic permission.';
  }
}

/**
 * Browser speech recognition with LIVE interim results. Resolves `null` when the engine is not
 * available (callers then fall back to the provider engine). `onEnd` fires at most once, whether the
 * recognizer ends by itself, through `stop()` or through `abort()`.
 */
export function listen(lang: string, handlers: ListenHandlers): ListenSession | null {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) return null;
  let reco: SpeechReco;
  try {
    reco = new Ctor();
  } catch {
    return null;
  }
  reco.lang = lang || 'en-US';
  reco.interimResults = true;
  reco.continuous = false;
  reco.maxAlternatives = 1;
  let finalSeen = false;
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    handlers.onEnd();
  };
  reco.onstart = () => handlers.onStart?.();
  reco.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const res = e.results[i];
      const transcript = String(res[0]?.transcript || '');
      if (res.length && (res as unknown as { isFinal: boolean }).isFinal) {
        finalSeen = true;
        const clean = transcript.trim();
        if (clean) handlers.onFinal(clean);
      } else {
        interim += transcript;
      }
    }
    if (interim.trim()) handlers.onInterim?.(interim.trim());
  };
  reco.onerror = (e) => {
    const code = String(e?.error || '');
    handlers.onErrorCode?.(code);
    const message = describeRecoError(code);
    if (message) handlers.onError(message);
  };
  reco.onend = end;
  try {
    reco.start();
  } catch {
    return null;
  }
  return {
    stop: () => {
      try {
        reco.stop();
      } catch {
        // Already stopped
      }
    },
    abort: () => {
      try {
        reco.abort();
      } catch {
        // Already stopped
      }
      // `abort()` does not fire `onend` everywhere — make sure the caller is released.
      end();
    },
  };
}

// ---------------------------------------------------------------------------
// Provider engine (MediaRecorder → AI transcription)
// ---------------------------------------------------------------------------

export function canRecord(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function' && typeof MediaRecorder !== 'undefined';
}

/** Picks a MIME type the browser can record that the transcription models accept. */
export function pickRecordingMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  return candidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
}

export interface Recording {
  blob: Blob;
  mime: string;
  durationMs: number;
}

/**
 * Records from the microphone until `shouldStop()` returns true or `maxMs` passes.
 * Resolves `null` when the microphone is unavailable or nothing was captured.
 */
export interface RecordOptions {
  /** Stop automatically after this much silence once the user has spoken (default 1400 ms). 0 = off. */
  silenceMs?: number;
  /** Level above which the input counts as speech (0..1). v6 default 0.06 — quieter rooms and distant mics still count as speech. */
  speechLevel?: number;
  /** v5.3: a recording shorter than this after speech started is treated as noise (v6 default 450 ms — short answers like "training" are real speech). */
  minSpeechMs?: number;
  /** v5.3: how long the mic must be quiet before recording starts (guards against hearing our own tail). */
  openDelayMs?: number;
  onLevel?: (level: number) => void;
  onSpeechStart?: () => void;
}

/** v6 defaults of `recordUntil` — exported so callers and tests agree on them. */
export const RECORD_DEFAULTS = { speechLevel: 0.06, minSpeechMs: 450, silenceMs: 1400 } as const;

/**
 * Hands-free recording: stops when `shouldStop()` returns true, after `maxMs`, or — when
 * `silenceMs` > 0 — after the user has spoken and then stayed silent for `silenceMs`.
 *
 * v6: timing uses the wall clock (`Date.now()` deltas between meter ticks, not frames × 32 ms, which
 * drifted with the display refresh rate); the old "spoken for more than 1.5 s with no silence yet"
 * shortcut that cut users off mid-sentence is gone — only real silence ends a turn; a suspended
 * AudioContext (auto-suspended by the browser) is resumed before the meter runs; and `shouldStop()`
 * is checked before the microphone is opened and again right after, so a stop that arrives during
 * the permission prompt never records.
 */
export async function recordUntil(shouldStop: () => boolean, maxMs = 30_000, opts: RecordOptions = {}): Promise<Recording | null> {
  if (!canRecord()) return null;
  const safeShouldStop = () => {
    try {
      return Boolean(shouldStop());
    } catch {
      return false;
    }
  };
  if (safeShouldStop()) return null;
  const silenceMs = opts.silenceMs ?? RECORD_DEFAULTS.silenceMs;
  const speechLevel = opts.speechLevel ?? RECORD_DEFAULTS.speechLevel;
  const minSpeechMs = opts.minSpeechMs ?? RECORD_DEFAULTS.minSpeechMs;
  if (opts.openDelayMs) await new Promise((r) => setTimeout(r, opts.openDelayMs));
  if (safeShouldStop()) return null;
  let spoke = false;
  let spokeFor = 0;
  let speechMs = 0;
  let silentSince = 0;
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch {
    return null;
  }
  if (safeShouldStop()) {
    stream.getTracks().forEach((t) => t.stop());
    return null;
  }
  const mime = pickRecordingMime();
  const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };
  const started = Date.now();
  // Rough loudness meter so the UI can show the mic is alive.
  let raf = 0;
  let ctx: AudioContext | null = null;
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AC && opts.onLevel) {
      ctx = new AC();
      // A context created while the page was backgrounded starts suspended — the meter would never tick.
      if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const buf = new Uint8Array(analyser.frequencyBinCount);
      let lastTick = Date.now();
      const tick = () => {
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = (buf[i] - 128) / 128;
          sum += v * v;
        }
        const level = Math.min(1, Math.sqrt(sum / buf.length) * 4);
        opts.onLevel?.(level);
        const now = Date.now();
        const dt = Math.max(0, Math.min(250, now - lastTick));
        lastTick = now;
        if (level > speechLevel) {
          spokeFor += dt;
          speechMs += dt;
          if (!spoke && spokeFor > 240) {
            spoke = true;
            silentSince = 0;
            opts.onSpeechStart?.();
          }
        } else if (spoke) {
          silentSince = silentSince || now;
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }
  } catch {
    // Meter is cosmetic
  }
  const stopped = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });
  recorder.start(250);
  await new Promise<void>((resolve) => {
    const poll = () => {
      const silentFor = silentSince ? Date.now() - silentSince : 0;
      if (safeShouldStop() || Date.now() - started > maxMs || (spoke && silenceMs > 0 && silentFor > silenceMs)) {
        resolve();
        return;
      }
      window.setTimeout(poll, 120);
    };
    poll();
  });
  try {
    if (recorder.state !== 'inactive') recorder.stop();
  } catch {
    // Already stopped
  }
  await stopped;
  cancelAnimationFrame(raf);
  stream.getTracks().forEach((t) => t.stop());
  if (ctx) void ctx.close().catch(() => undefined);
  if (!chunks.length) return null;
  const recording = { blob: new Blob(chunks, { type: mime || 'audio/webm' }), mime: mime || 'audio/webm', durationMs: Date.now() - started };
  if (spoke && speechMs < minSpeechMs) return { ...recording, tooShort: true } as Recording & { tooShort: true };
  return recording;
}

export interface SpeechPart {
  text: string;
}

/**
 * v5.3 echo rejection — decides whether a transcript is really the USER or the app's own voice
 * coming back through the microphone. True when (a) it arrived within `echoWindowMs` of the app's
 * last sound ending, or (b) it repeats what the coach just said (>= 55 % shared meaningful words).
 */
export function looksLikeEcho(transcript: string, coachLastLine: string, appAudioEndedAt: number, now = Date.now(), echoWindowMs = 900): boolean {
  const clean = (t: string) => t.toLowerCase().replace(/[^a-z\s]/g, '').split(/\s+/).filter((w) => w.length > 2);
  const said = clean(coachLastLine || '');
  const heard = clean(transcript || '');
  if (said.length === 0 || heard.length === 0) return false;
  if (appAudioEndedAt > 0 && now - appAudioEndedAt < echoWindowMs) {
    // inside the echo window it only counts as echo when the words overlap at all
    const setSaid = new Set(said);
    const overlap = heard.filter((w) => setSaid.has(w)).length;
    return overlap >= Math.min(3, Math.floor(said.length * 0.3));
  }
  const setSaid = new Set(said);
  const overlap = heard.filter((w) => setSaid.has(w)).length;
  return overlap / Math.max(1, Math.min(said.length, heard.length)) >= 0.55;
}

async function blobToBase64(blob: Blob): Promise<string> {
  // Blob.arrayBuffer() (every modern browser, and Node in tests) — no FileReader needed.
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary);
}

export interface ProviderTranscript {
  text: string;
  /** Label of the profile / server that transcribed (when the route reports it). */
  provider?: string;
  /** Why nothing came back (no provider, network, …) — for a precise message to the user. */
  error?: string;
}

/**
 * Sends a recording to the AI provider for transcription. Resolves an empty `text` when nothing
 * came back — never throws.
 */
export async function transcribeWithProviderDetailed(rec: Recording, hint = ''): Promise<ProviderTranscript> {
  let audioBase64 = '';
  try {
    audioBase64 = await blobToBase64(rec.blob);
  } catch (err) {
    return { text: '', error: err instanceof Error ? err.message : 'The recording could not be read.' };
  }
  if (!audioBase64) return { text: '', error: 'The recording was empty.' };
  try {
    const json = await aiRequest<{ text?: string; provider?: string }>('/api/voice/transcribe', { audioBase64, mimeType: rec.mime, hint }, 45_000);
    return { text: String(json?.text || '').trim(), ...(json?.provider ? { provider: String(json.provider) } : {}) };
  } catch (err) {
    return { text: '', error: err instanceof Error ? err.message : 'Transcription failed.' };
  }
}

/** Sends a recording to the AI provider for transcription. Resolves '' when nothing came back. */
export async function transcribeWithProvider(rec: Recording, hint = ''): Promise<string> {
  return (await transcribeWithProviderDetailed(rec, hint)).text;
}

/** Error codes of the web engine that mean "this browser cannot use SpeechRecognition here" — the provider engine must take over. */
export const RECO_NOT_AVAILABLE_CODES: ReadonlySet<string> = new Set(['not-allowed', 'service-not-allowed', 'audio-capture', 'network', 'language-not-supported', 'not-available', 'bad-grammar']);

export interface ListenWithFallbackOptions extends RecordOptions {
  /** Longest provider-engine recording (default 30 s). */
  maxMs?: number;
}

/** True when the provider engine could record at all on this device (mic + MediaRecorder). */
export function canListenWithProvider(): boolean {
  return canRecord();
}

/**
 * v6: `listen()` with the provider engine as the automatic fallback. The web engine is tried first;
 * when the browser has none (`listen()` → null) or the recognizer fails with a "not available"
 * error, the microphone is recorded with `recordUntil()` and the recording is transcribed with
 * `transcribeWithProviderDetailed()`. Either way the caller sees the same contract: `onFinal(text)`
 * when something was understood, then `onEnd()` exactly once. Returns null only when neither engine
 * can start (no recognizer AND no microphone / MediaRecorder).
 */
export function listenWithFallback(lang: string, handlers: ListenHandlers, opts: ListenWithFallbackOptions = {}): ListenSession | null {
  let ended = false;
  let handover = false;
  /** The engine that owns the session right now (the web recognizer or the provider recording). */
  let active: ListenSession | null = null;
  const end = () => {
    if (ended) return;
    ended = true;
    handlers.onEnd();
  };
  // The caller gets ONE session; stop()/abort() always reach the engine that is currently listening.
  const session: ListenSession = {
    stop: () => active?.stop(),
    abort: () => active?.abort(),
  };
  const startFallback = (): boolean => {
    const recording = recordThenTranscribe(handlers, opts, end, () => ended, lang);
    if (recording) active = recording;
    return Boolean(recording);
  };
  const wrapped: ListenHandlers = {
    onInterim: (t) => handlers.onInterim?.(t),
    onFinal: (t) => handlers.onFinal(t),
    onError: (m) => handlers.onError(m),
    onStart: () => handlers.onStart?.(),
    onEnd: () => {
      // The web engine ended. After a "not available" error the provider engine has taken over and
      // owns the end of the session — otherwise this is the end.
      if (handover) return;
      end();
    },
    onErrorCode: (code) => {
      handlers.onErrorCode?.(code);
      if (handover || ended || !RECO_NOT_AVAILABLE_CODES.has(code)) return;
      handover = true;
      try {
        active?.stop();
      } catch {
        // Already stopped
      }
      // No microphone / MediaRecorder either → nothing can listen; release the caller.
      if (!startFallback()) {
        handover = false;
        end();
      }
    },
  };

  const web = listen(lang, wrapped);
  if (web) {
    active = web;
    return session;
  }
  // No web engine at all — the provider engine is the only option.
  handover = true;
  return startFallback() ? session : null;
}

/** The provider half of `listenWithFallback`: record until silence / stop, transcribe, report. */
function recordThenTranscribe(handlers: ListenHandlers, opts: ListenWithFallbackOptions, end: () => void, isEnded: () => boolean, lang = ''): ListenSession | null {
  if (!canRecord()) return null;
  let stopped = false;
  let aborted = false;
  const session: ListenSession = {
    stop: () => {
      stopped = true;
    },
    abort: () => {
      aborted = true;
      stopped = true;
      end();
    },
  };
  void (async () => {
    handlers.onStart?.();
    const rec = await recordUntil(() => stopped, opts.maxMs ?? 30_000, opts);
    if (aborted || isEnded()) return;
    if (!rec) {
      handlers.onError('Microphone unavailable — check the mic permission.');
      end();
      return;
    }
    // v7: the spoken language travels as a hint, and the real error decides the message.
    const { text, error } = await transcribeWithProviderDetailed({ blob: rec.blob, mime: rec.mime, durationMs: rec.durationMs }, lang);
    if (aborted || isEnded()) return;
    const clean = text.trim();
    if (clean) handlers.onFinal(clean);
    else if (error && /no ai provider|no key|not configured|api key|503/i.test(error)) handlers.onError('No speech-to-text provider is connected — add a Gemini or Groq key in Settings → AI Providers, or type your answer.');
    else handlers.onError('Nothing was heard — try again a little louder, or type your answer.');
    end();
  })();
  return session;
}
