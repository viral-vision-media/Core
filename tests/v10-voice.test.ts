/**
 * v10 — Voice Talk from every page. The bubble on a non-Coach page used to trust the browser's
 * speech recognizer inside the Android WebView (it exists there but never answers), re-armed it
 * forever, and swallowed every error outside the Coach page. These tests cover the pure decisions
 * that now run that path: the recorder MIME type, the engine choice and its honest reasons, what
 * follows a browser-recognizer session, what follows a provider transcription, the microphone
 * failure wording, the voice-state labels, and `recordUntil` / `transcribeWithProviderDetailed`
 * against a stubbed recorder and fetch.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_EMPTY_PROVIDER_TURNS,
  MAX_EMPTY_WEB_SESSIONS,
  RECORDING_MIME_CANDIDATES,
  WEB_RESULT_WATCHDOG_MS,
  WEB_START_WATCHDOG_MS,
  chooseRecordingMime,
  decideListenEngine,
  decideProviderTurn,
  decideWebSessionOutcome,
  describeMicError,
  hasSttProvider,
  isNoSttKeyError,
  judgeTranscript,
  listenBlockerMessage,
  micFailureMessage,
  normalizeAudioMime,
  recordUntil,
  transcribeWithProviderDetailed,
  type ListenEnvironment,
  type ProviderTurnSummary,
  type WebSessionSummary,
} from '../src/utils/speech';
import { describeVoiceState, isTalkStatusLine } from '../src/coach/voiceState';
import { createProfileFromPreset } from '../src/services/aiProfiles';

// ---------------------------------------------------------------------------
// A. The recorder MIME type
// ---------------------------------------------------------------------------

describe('v10 voice: recorder MIME type', () => {
  it('prefers WebM/Opus, which every STT provider accepts', () => {
    assert.equal(RECORDING_MIME_CANDIDATES[0], 'audio/webm;codecs=opus');
    assert.equal(chooseRecordingMime(() => true), 'audio/webm;codecs=opus');
  });

  it('falls back to MP4 on a WebView without a WebM/Opus encoder, and to Ogg only as the last resort', () => {
    const webview = (m: string) => m === 'audio/mp4';
    assert.equal(chooseRecordingMime(webview), 'audio/mp4');
    assert.equal(chooseRecordingMime((m) => m === 'audio/ogg;codecs=opus'), 'audio/ogg;codecs=opus');
    // the plain WebM container when the codec parameter is what the recorder refuses
    assert.equal(chooseRecordingMime((m) => m === 'audio/webm'), 'audio/webm');
  });

  it('returns an empty string when nothing is supported, and tolerates a recorder that throws', () => {
    assert.equal(chooseRecordingMime(() => false), '');
    assert.equal(chooseRecordingMime((m) => {
      if (m.includes('codecs=opus')) throw new Error('not supported');
      return m === 'audio/webm';
    }), 'audio/webm');
  });

  it('normalises the container type the API receives: no codec parameters, aliases folded together', () => {
    assert.equal(normalizeAudioMime('audio/webm;codecs=opus'), 'audio/webm');
    assert.equal(normalizeAudioMime('audio/mp4;codecs=mp4a.40.2'), 'audio/mp4');
    assert.equal(normalizeAudioMime('audio/x-wav'), 'audio/wav');
    assert.equal(normalizeAudioMime('audio/m4a'), 'audio/mp4');
    assert.equal(normalizeAudioMime(''), '');
    assert.equal(normalizeAudioMime(undefined), '');
    assert.equal(normalizeAudioMime('audio/webm'), 'audio/webm');
  });
});

// ---------------------------------------------------------------------------
// B. Which engine listens, and the honest reason when none can
// ---------------------------------------------------------------------------

const chrome: ListenEnvironment = { webEngine: true, canRecord: true, sttProvider: true, nativeApp: false, webEngineFailed: false };

describe('v10 voice: engine choice', () => {
  it('inside the app WebView the provider engine leads — the browser recognizer exists there but does not work', () => {
    const r = decideListenEngine({ ...chrome, nativeApp: true });
    assert.deepEqual(r, { engine: 'provider', message: '' });
  });

  it('in a browser with a working recognizer the free web engine leads, with the provider as its fallback', () => {
    assert.deepEqual(decideListenEngine(chrome), { engine: 'web', message: '' });
    // no key at all: still the web engine
    assert.equal(decideListenEngine({ ...chrome, sttProvider: false }).engine, 'web');
  });

  it('once the browser recognizer failed on this device, the provider engine leads for the rest of the page life', () => {
    assert.equal(decideListenEngine({ ...chrome, webEngineFailed: true }).engine, 'provider');
  });

  it('without a browser recognizer the provider engine is used when a key and a recorder exist', () => {
    assert.equal(decideListenEngine({ ...chrome, webEngine: false }).engine, 'provider');
  });

  it('says why nothing can listen instead of pretending: no speech engine, no STT key, microphone denied', () => {
    const noEngine = decideListenEngine({ ...chrome, webEngine: false, canRecord: false });
    assert.equal(noEngine.engine, 'none');
    assert.equal(noEngine.blocker, 'no-engine');
    assert.match(noEngine.message, /no speech engine/i);

    const noKey = decideListenEngine({ ...chrome, webEngine: false, sttProvider: false });
    assert.equal(noKey.engine, 'none');
    assert.equal(noKey.blocker, 'no-stt-key');
    assert.match(noKey.message, /Add an AI key with speech-to-text/);

    const denied = decideListenEngine({ ...chrome, micPermission: 'denied' });
    assert.equal(denied.engine, 'none');
    assert.equal(denied.blocker, 'mic-denied');
    assert.match(denied.message, /Microphone permission is off/);
    // an unknown or granted answer never blocks
    assert.equal(decideListenEngine({ ...chrome, micPermission: 'unknown' }).engine, 'web');
    assert.equal(decideListenEngine({ ...chrome, micPermission: 'granted' }).engine, 'web');
    assert.equal(listenBlockerMessage('mic-denied'), denied.message);
  });

  it('the built-in Gemini preset counts as an STT provider (caps include stt, enabled, with the key)', () => {
    const preset = createProfileFromPreset('gemini', 'test-key-1234567890');
    assert.ok(preset.caps.includes('stt') && preset.enabled, 'the preset profile can transcribe');
    assert.equal(hasSttProvider([preset]), true);
    assert.equal(hasSttProvider([{ ...preset, apiKey: '' }]), false, 'no key → no provider');
    assert.equal(hasSttProvider([{ ...preset, enabled: false }]), false);
  });
});

// ---------------------------------------------------------------------------
// C. What follows a browser-recognizer session
// ---------------------------------------------------------------------------

const webBase: WebSessionSummary = { started: true, gotResult: false, errorCode: '', providerAvailable: true, emptySessions: 1, hung: false };

describe('v10 voice: browser-recognizer session outcome', () => {
  it('a recognizer that never starts hands over to the provider engine (the old watchdog)', () => {
    assert.deepEqual(decideWebSessionOutcome({ ...webBase, started: false }), { action: 'provider' });
  });

  it('a recognizer that starts and then stays silent is treated as hung and hands over', () => {
    assert.deepEqual(decideWebSessionOutcome({ ...webBase, hung: true }), { action: 'provider' });
    assert.ok(WEB_RESULT_WATCHDOG_MS > WEB_START_WATCHDOG_MS, 'the hang watchdog is slower than the start watchdog');
  });

  it('a "not available here" error code (permission, capture, network, language) hands over at once', () => {
    for (const code of ['not-allowed', 'service-not-allowed', 'audio-capture', 'network', 'language-not-supported']) {
      assert.deepEqual(decideWebSessionOutcome({ ...webBase, errorCode: code, emptySessions: 0 }), { action: 'provider' }, code);
    }
  });

  it('a recognizer that merely hears nothing is retried, but only twice before the provider takes over', () => {
    assert.equal(MAX_EMPTY_WEB_SESSIONS, 2);
    assert.deepEqual(decideWebSessionOutcome({ ...webBase, emptySessions: 1 }), { action: 'rearm' });
    assert.deepEqual(decideWebSessionOutcome({ ...webBase, emptySessions: 2 }), { action: 'provider' });
    // `no-speech` is not an availability error: it only counts as an empty session
    assert.deepEqual(decideWebSessionOutcome({ ...webBase, errorCode: 'no-speech', emptySessions: 2 }), { action: 'provider' });
  });

  it('a session that produced a transcript simply continues', () => {
    assert.deepEqual(decideWebSessionOutcome({ ...webBase, gotResult: true }), { action: 'rearm' });
  });

  it('with no provider to fall back to, the user is told why instead of looping forever', () => {
    const neverStarted = decideWebSessionOutcome({ ...webBase, started: false, providerAvailable: false });
    assert.equal(neverStarted.action, 'stop');
    assert.match((neverStarted as { error: string }).error, /did not start on this device/);

    const blocked = decideWebSessionOutcome({ ...webBase, errorCode: 'not-allowed', providerAvailable: false });
    assert.equal(blocked.action, 'stop');
    assert.match((blocked as { error: string }).error, /Microphone blocked/);

    // a started recognizer that hears nothing keeps trying when nothing else can listen
    assert.deepEqual(decideWebSessionOutcome({ ...webBase, emptySessions: 5, providerAvailable: false }), { action: 'rearm' });
    assert.deepEqual(decideWebSessionOutcome({ ...webBase, hung: true, providerAvailable: false }), { action: 'rearm' });
  });
});

// ---------------------------------------------------------------------------
// D. What follows a provider transcription
// ---------------------------------------------------------------------------

const turn = (over: Partial<ProviderTurnSummary> = {}): ProviderTurnSummary => ({
  text: '',
  error: '',
  durationMs: 4000,
  tooShort: false,
  verdict: 'empty',
  emptyTurnsBefore: 0,
  oneShot: false,
  ...over,
});

describe('v10 voice: provider turn outcome', () => {
  it('sends a real utterance to the coach', () => {
    assert.deepEqual(decideProviderTurn(turn({ text: '  Log two glasses of water ', verdict: 'send' })), { action: 'send', text: 'Log two glasses of water', emptyTurns: 0 });
  });

  it('a transcript that arrives while the coach is still answering re-arms the microphone after the reply', () => {
    assert.deepEqual(decideProviderTurn(turn({ text: 'and then?', verdict: 'busy' })), { action: 'rearm', emptyTurns: 0 });
  });

  it('our own echo keeps listening without burning a turn, a bounded number of times', () => {
    assert.equal(MAX_EMPTY_PROVIDER_TURNS, 4);
    assert.deepEqual(decideProviderTurn(turn({ text: 'Keep going, you are doing great work today!', verdict: 'echo', emptyTurnsBefore: 1 })), { action: 'listen', emptyTurns: 2 });
    const capped = decideProviderTurn(turn({ text: 'Keep going, you are doing great work today!', verdict: 'echo', emptyTurnsBefore: 3 }));
    assert.equal(capped.action, 'stop');
    assert.match((capped as { error: string }).error, /hearing its own voice/);
    // tap-to-talk waits for a real utterance instead of stopping
    assert.deepEqual(decideProviderTurn(turn({ text: 'Keep going', verdict: 'echo', emptyTurnsBefore: 9, oneShot: true })), { action: 'listen', emptyTurns: 10 });
  });

  it('a short burst of noise keeps listening (bounded), a long silent recording is reported honestly', () => {
    assert.deepEqual(decideProviderTurn(turn({ durationMs: 1200 })), { action: 'listen', emptyTurns: 1 });
    assert.deepEqual(decideProviderTurn(turn({ durationMs: 9000, tooShort: true })), { action: 'listen', emptyTurns: 1 });
    const capped = decideProviderTurn(turn({ durationMs: 1200, emptyTurnsBefore: 3 }));
    assert.equal(capped.action, 'stop');
    assert.match((capped as { error: string }).error, /only noise/);
    const silence = decideProviderTurn(turn({ durationMs: 30_000 }));
    assert.equal(silence.action, 'stop');
    assert.match((silence as { error: string }).error, /Nothing was heard/);
  });

  it('a failed transcription request is reported as that — never as "nothing was heard"', () => {
    const failed = decideProviderTurn(turn({ durationMs: 30_000, error: 'Gemini: 400 Unsupported MIME type.' }));
    assert.equal(failed.action, 'stop');
    assert.match((failed as { error: string }).error, /Speech-to-text failed — .*Unsupported MIME type/);
    assert.doesNotMatch((failed as { error: string }).error, /Nothing was heard/);
  });

  it('the no-key case keeps its advice, and a transcript wins over an error', () => {
    assert.ok(isNoSttKeyError('No AI provider is connected yet. Open Settings → AI Providers and add a free API key.'));
    assert.ok(isNoSttKeyError('No Gemini API key configured (503).'));
    assert.ok(!isNoSttKeyError('Gemini: 400 Unsupported MIME type.'));
    const noKey = decideProviderTurn(turn({ durationMs: 4000, error: 'No AI provider is connected yet. Open Settings → AI Providers and add a free API key.' }));
    assert.equal(noKey.action, 'stop');
    assert.match((noKey as { error: string }).error, /Speech-to-text is not available on this route/);
    assert.deepEqual(decideProviderTurn(turn({ text: 'hello', verdict: 'send', error: 'ignored' })), { action: 'send', text: 'hello', emptyTurns: 0 });
  });
});

describe('v10 voice: transcript verdict', () => {
  it('classifies a transcript against the conversation', () => {
    assert.equal(judgeTranscript('   ', { echo: false, busy: false }), 'empty');
    assert.equal(judgeTranscript('keep going you are doing great', { echo: true, busy: false }), 'echo');
    assert.equal(judgeTranscript('what is my water count', { echo: false, busy: true }), 'busy');
    assert.equal(judgeTranscript('what is my water count', { echo: false, busy: false }), 'send');
    // echo is checked before busy: our own voice is never queued as the next turn
    assert.equal(judgeTranscript('keep going', { echo: true, busy: true }), 'echo');
  });
});

// ---------------------------------------------------------------------------
// E. Microphone failures
// ---------------------------------------------------------------------------

describe('v10 voice: microphone failure wording', () => {
  it('classifies getUserMedia rejections', () => {
    const err = (name: string) => Object.assign(new Error('x'), { name });
    assert.equal(describeMicError(err('NotAllowedError')), 'mic-denied');
    assert.equal(describeMicError(err('PermissionDeniedError')), 'mic-denied');
    assert.equal(describeMicError(err('SecurityError')), 'mic-denied');
    assert.equal(describeMicError(err('NotFoundError')), 'no-microphone');
    assert.equal(describeMicError(err('NotReadableError')), 'mic-busy');
    assert.equal(describeMicError(err('AbortError')), 'mic-busy');
    assert.equal(describeMicError(err('OverconstrainedError')), 'mic-busy');
    assert.equal(describeMicError(new Error('boom')), 'mic-unknown');
    assert.equal(describeMicError('NotAllowedError'), 'mic-unknown');
    assert.equal(describeMicError(Object.assign(new Error('Could not start audio source'), { name: 'TrackStartError' })), 'mic-busy');
  });

  it('names the permission, the missing device and the busy microphone', () => {
    assert.match(micFailureMessage('mic-denied'), /Microphone permission is off/);
    assert.match(micFailureMessage('no-microphone'), /No microphone was found/);
    assert.match(micFailureMessage('mic-busy'), /busy in another app/);
    assert.match(micFailureMessage('mic-unknown'), /Could not access the microphone/);
  });
});

// ---------------------------------------------------------------------------
// F. Voice-state labels
// ---------------------------------------------------------------------------

describe('v10 voice: state labels', () => {
  const base = { liveStatus: 'off' as never, isLive: false, liveBusy: false, liveMicMuted: false, reconnectAttempt: 0, voiceTalk: false, heardText: '', textThinking: false, speakingId: null as string | null };

  it('recognises the status lines Voice Talk writes while it is not hearing words', () => {
    assert.ok(isTalkStatusLine('Listening…'));
    assert.ok(isTalkStatusLine('Listening… just speak, it stops when you pause.'));
    assert.ok(isTalkStatusLine('Transcribing…'));
    assert.ok(!isTalkStatusLine('log my water'));
  });

  it('labels the provider engine states as states, never as "Heard: Listening…"', () => {
    assert.deepEqual(describeVoiceState({ ...base, voiceTalk: true, heardText: 'Listening… just speak, it stops when you pause.' }), { label: 'Voice Talk — listening', tone: 'talk' });
    assert.deepEqual(describeVoiceState({ ...base, voiceTalk: true, heardText: '' }), { label: 'Voice Talk — listening', tone: 'talk' });
    assert.deepEqual(describeVoiceState({ ...base, voiceTalk: true, heardText: 'Transcribing…' }), { label: 'Voice Talk — transcribing', tone: 'busy' });
    assert.deepEqual(describeVoiceState({ ...base, voiceTalk: true, heardText: 'log my water' }), { label: 'Heard: log my water', tone: 'talk' });
  });

  it('a session that stopped with an error says so instead of "Voice off"', () => {
    assert.deepEqual(describeVoiceState({ ...base, voiceTalkError: 'Microphone permission is off' }), { label: 'Voice Talk stopped', tone: 'warn' });
    assert.deepEqual(describeVoiceState({ ...base, voiceTalk: true, voiceTalkError: 'Microphone blocked' }), { label: 'Voice Talk — needs attention', tone: 'warn' });
    assert.deepEqual(describeVoiceState(base), { label: 'Voice off', tone: 'idle' });
  });
});

// ---------------------------------------------------------------------------
// G. recordUntil / transcribeWithProviderDetailed against a stubbed recorder and fetch
// ---------------------------------------------------------------------------
const mem = new Map<string, string>();
const realFetch = globalThis.fetch;
const realWindow = (globalThis as { window?: unknown }).window;
const realNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const realMediaRecorder = (globalThis as { MediaRecorder?: unknown }).MediaRecorder;
const realRAF = (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame;
const realCAF = (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame;
let bodies: Array<{ url: string; body: Record<string, unknown> }> = [];

function installRecorder(supported: string[], produces: string): void {
  class FakeRecorder {
    ondataavailable: ((e: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    state = 'inactive';
    mimeType: string;
    constructor(_stream: MediaStream, init?: { mimeType?: string }) {
      this.mimeType = init?.mimeType || produces;
    }
    static isTypeSupported(m: string) {
      return supported.includes(m);
    }
    start() {
      this.state = 'recording';
      setTimeout(() => this.ondataavailable?.({ data: new Blob(['chunk']) }), 5);
    }
    stop() {
      this.state = 'inactive';
      setTimeout(() => this.onstop?.(), 0);
    }
  }
  (globalThis as { MediaRecorder?: unknown }).MediaRecorder = FakeRecorder;
}

function installMic(open: () => Promise<MediaStream>): void {
  Object.defineProperty(globalThis, 'navigator', {
    value: { mediaDevices: { getUserMedia: open }, onLine: true, userAgent: 'node' },
    configurable: true,
  });
}

before(() => {
  (globalThis as { window?: unknown }).window = globalThis;
  // the meter loop is cosmetic in these tests (no AudioContext), but its frame handles still exist
  (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = (cb: (t: number) => void) => setTimeout(() => cb(performance.now()), 16) as unknown as number;
  (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame = (id: number) => clearTimeout(id);
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, String(v)),
    removeItem: (k: string) => void mem.delete(k),
  };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : String(input);
    bodies.push({ url, body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {} });
    if (url.includes('/api/voice/transcribe')) return new Response(JSON.stringify({ text: 'Working out', provider: 'gemini' }), { status: 200, headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify({ error: 'not found' }), { status: 404, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
});

after(() => {
  globalThis.fetch = realFetch;
  (globalThis as { window?: unknown }).window = realWindow;
  if (realNavigator) Object.defineProperty(globalThis, 'navigator', realNavigator);
  else delete (globalThis as { navigator?: unknown }).navigator;
  (globalThis as { MediaRecorder?: unknown }).MediaRecorder = realMediaRecorder;
  (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = realRAF;
  (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame = realCAF;
});

describe('v10 voice: recordUntil and the transcription request', () => {
  it('reports WHY the microphone did not open, instead of a bare null', async () => {
    installRecorder(['audio/webm;codecs=opus'], '');
    const err = Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });
    installMic(async () => {
      throw err;
    });
    const reasons: string[] = [];
    assert.equal(await recordUntil(() => false, 300, { onMicError: (r) => reasons.push(r) }), null);
    assert.deepEqual(reasons, ['mic-denied']);
    assert.equal(micFailureMessage('mic-denied'), 'Microphone permission is off — allow the microphone for Core (Settings → Permissions, or Android → Apps → Core → Permissions) and tap again.');
  });

  it('uses the recorder type the WebView supports and labels the recording with what the recorder really produced', async () => {
    // a WebView with no WebM/Opus encoder: MP4 is chosen, and the recording is labelled audio/mp4
    installRecorder(['audio/mp4'], 'audio/mp4');
    installMic(async () => ({ getTracks: () => [{ stop: () => undefined }] }) as unknown as MediaStream);
    const mp4 = await recordUntil(() => false, 300, { silenceMs: 0 });
    assert.ok(mp4);
    assert.equal(mp4.mime, 'audio/mp4');
    assert.equal(mp4.blob.type, 'audio/mp4');

    // a recorder that supports none of the candidates: the browser default is read back from the recorder
    installRecorder([], 'audio/webm;codecs=opus');
    const fallback = await recordUntil(() => false, 300, { silenceMs: 0 });
    assert.ok(fallback);
    assert.equal(fallback.mime, 'audio/webm');
  });

  it('sends the bare container type to the transcription route, never the codec parameters', async () => {
    installRecorder(['audio/webm;codecs=opus'], 'audio/webm;codecs=opus');
    installMic(async () => ({ getTracks: () => [{ stop: () => undefined }] }) as unknown as MediaStream);
    const rec = await recordUntil(() => false, 300, { silenceMs: 0 });
    assert.ok(rec);
    assert.equal(rec.mime, 'audio/webm', 'the recording is normalised at the source');
    bodies = [];
    const result = await transcribeWithProviderDetailed(rec, 'en-US');
    assert.deepEqual(result, { text: 'Working out', provider: 'gemini' });
    const sent = bodies.find((b) => b.url.includes('/api/voice/transcribe'));
    assert.ok(sent, 'the recording was posted for transcription');
    assert.equal(sent.body.mimeType, 'audio/webm');
    assert.equal(typeof sent.body.audioBase64, 'string');
    assert.ok(String(sent.body.audioBase64).length > 0);
    assert.equal(sent.body.hint, 'en-US');
  });
});
