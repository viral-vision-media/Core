import type { LiveServerMessage } from '@google/genai';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getGeminiKey, isNativeApp } from '../services/ai';
import { AI_MODELS } from '../services/aiModels';
import { geminiVoiceFor } from '../services/voices';
import { beginAppPlayback } from '../utils/audio';
import { duckMusic } from '../utils/music';
import { realNowMs } from '../utils/clock';
import { VoiceName } from '../types/core';

/**
 * 'off'          no session
 * 'connecting'   first connect (mic + socket + Gemini session)
 * 'reconnecting' the session dropped without the user asking — retrying with backoff
 * 'listening'    live and waiting for the user to speak
 * 'speaking'     model audio is playing
 */
export type LiveCoachStatus = 'off' | 'connecting' | 'listening' | 'speaking' | 'reconnecting';

/** Normalised messages emitted by both the server relay and the direct Gemini Live session. */
export interface LiveMessage {
  type: 'ready' | 'interrupted' | 'audio' | 'input_text' | 'output_text' | 'turn_complete' | 'error' | 'closed' | 'tool_call' | 'ping' | 'pong';
  data?: string;
  text?: string;
  message?: string;
  mimeType?: string;
  code?: number;
  reason?: string;
  calls?: LiveToolCall[];
}

/** A function call the Live model emitted (Gemini `toolCall.functionCalls[]`). */
export interface LiveToolCall {
  id?: string;
  name: string;
  args: Record<string, unknown>;
}

/** What the app reports back for one call. `result` is the JSON the model sees. */
export interface LiveToolResult {
  id?: string;
  name: string;
  result: Record<string, unknown>;
}

type Outgoing =
  | { type: 'audio'; data: string }
  | { type: 'text'; text: string }
  | { type: 'tool_response'; responses: LiveToolResult[] }
  | { type: 'interrupt' };

type Transport = {
  send: (payload: Outgoing) => void;
  close: () => void;
};

/** Raised for failures a retry can never fix (no key, no mic permission, bad voice config). */
class FatalLiveError extends Error {}

export interface UseGeminiLiveCoachOptions {
  voiceName: VoiceName;
  onUserTranscript?: (text: string) => void;
  onModelTranscript?: (text: string) => void;
  onTurnComplete?: (fullUserText: string, fullModelText: string) => void;
  /**
   * v6: the model asked to use a tool. Resolve with one result per call — the hook sends them back
   * as `toolResponse` so the coach can confirm what really happened. Never throws to the model:
   * a rejection is reported as `{ ok:false, error:'failed' }`.
   */
  onToolCall?: (calls: LiveToolCall[]) => Promise<LiveToolResult[]>;
}

export const LIVE_DEFAULT_SYSTEM =
  'You are Core Coach, a real-time grounded masculine personal discipline and workout mentor. Speak naturally like a real human trainer in short encouraging conversational phrases. You help the user lock in their posture, reps, room habits, hydration, protein nutrition, screen discipline, and calm breathing.';

const RECONNECT_BASE_MS = 1200;
const RECONNECT_MAX_MS = 30_000;
const RECONNECT_MAX_ATTEMPTS = 6;
/** A relay socket that has not said "ready" by now is treated as absent (static hosts). */
const RELAY_READY_TIMEOUT_MS = 8000;
/** v7: longest time audio stays muted after a manual interrupt when the turn never reports its end. */
const INTERRUPT_MAX_DROP_MS = 6000;

/** Set once a relay attempt failed before opening — later connects on this page skip the dead relay. */
let relayKnownDead = false;

function float32ToPcm16Base64(input: Float32Array, inputRate: number, targetRate = 16000): string {
  let samples: Float32Array;
  if (inputRate === targetRate) {
    samples = input;
  } else {
    const ratio = inputRate / targetRate;
    const outLen = Math.max(1, Math.floor(input.length / ratio));
    samples = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const idx = Math.min(input.length - 1, Math.floor(i * ratio));
      samples[i] = input[idx];
    }
  }
  const pcm16 = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    pcm16[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  const bytes = new Uint8Array(pcm16.buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64Pcm24kToAudioBuffer(ctx: AudioContext, base64: string): AudioBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const pcm16 = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
  const audioBuffer = ctx.createBuffer(1, pcm16.length, 24000);
  const channel = audioBuffer.getChannelData(0);
  for (let i = 0; i < pcm16.length; i++) channel[i] = pcm16[i] / 32768;
  return audioBuffer;
}

function audioCtxCtor(): typeof AudioContext {
  return window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
}

/**
 * v6: an explicit `sampleRate` is rejected on some WebViews (NotSupportedError). The browser
 * resamples buffers anyway, so fall back to the default-rate context instead of failing.
 */
function createAudioContext(sampleRate?: number): AudioContext {
  const Ctor = audioCtxCtor();
  try {
    return sampleRate ? new Ctor({ sampleRate }) : new Ctor();
  } catch {
    try {
      return new Ctor();
    } catch {
      return new Ctor();
    }
  }
}

async function resumeContext(ctx: AudioContext | null): Promise<void> {
  if (ctx && ctx.state === 'suspended') {
    try {
      await ctx.resume();
    } catch {
      // A closed context — the caller re-creates it.
    }
  }
}

function isFatal(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  const status = (err as { status?: number })?.status;
  return (
    err instanceof FatalLiveError ||
    (typeof status === 'number' && [400, 401, 403, 404].includes(status)) ||
    /NotAllowedError|Permission denied|not allowed|permission/i.test(msg) ||
    /API key|API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)
  );
}

export function useGeminiLiveCoach(options: UseGeminiLiveCoachOptions) {
  const [status, setStatus] = useState<LiveCoachStatus>('off');
  const [micLevel, setMicLevel] = useState(0);
  const [micMuted, setMicMuted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [liveUserText, setLiveUserText] = useState('');
  const [liveModelText, setLiveModelText] = useState('');
  const [error, setError] = useState('');
  const [reconnectAttempt, setReconnectAttempt] = useState(0);

  const transportRef = useRef<Transport | null>(null);
  const captureCtxRef = useRef<AudioContext | null>(null);
  const playbackCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextStartTimeRef = useRef(0);
  const userTurnAccRef = useRef('');
  const modelTurnAccRef = useRef('');
  const optionsRef = useRef(options);
  const sessionOpenRef = useRef(false);
  /** The user wants a live session — survives unexpected drops and drives reconnects. */
  const wantLiveRef = useRef(false);
  const mutedRef = useRef(false);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const lastSystemRef = useRef('');
  const lastCueRef = useRef<string | undefined>(undefined);
  const duckedRef = useRef(false);
  /** v6: replay nothing from a session that was closed while a tool call was in flight. */
  const sessionGenRef = useRef(0);
  const errorTimerRef = useRef<number | null>(null);
  /** v6: after a manual interrupt the model's turn may still be streaming — drop its audio until the turn ends. */
  const dropAudioRef = useRef(false);
  const interruptTimerRef = useRef<number | null>(null);

  useEffect(() => {
    optionsRef.current = options;
  }, [options]);

  const setDuck = useCallback((on: boolean) => {
    if (duckedRef.current === on) return;
    duckedRef.current = on;
    try {
      duckMusic(on);
    } catch {
      // Music module not loaded — nothing to duck.
    }
  }, []);

  /**
   * v7: while the Live voice plays it counts as "the app is speaking" (`isAppAudioPlaying()`), so
   * coach cues, Voice Talk and every other voice path stay silent for exactly as long as the model
   * is actually talking.
   */
  const livePlaybackReleaseRef = useRef<(() => void) | null>(null);
  const releaseLivePlayback = useCallback(() => {
    if (livePlaybackReleaseRef.current) {
      livePlaybackReleaseRef.current();
      livePlaybackReleaseRef.current = null;
    }
  }, []);

  const stopPlayback = useCallback(() => {
    activeSourcesRef.current.forEach((src) => {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // Already ended
      }
    });
    activeSourcesRef.current.clear();
    if (playbackCtxRef.current) nextStartTimeRef.current = playbackCtxRef.current.currentTime;
    else nextStartTimeRef.current = 0;
    releaseLivePlayback();
    setDuck(false);
  }, [releaseLivePlayback, setDuck]);

  const clearReconnect = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  /** Tears down every resource of the current session without touching `wantLiveRef`. */
  const teardown = useCallback(() => {
    sessionGenRef.current++;
    sessionOpenRef.current = false;
    dropAudioRef.current = false;
    if (interruptTimerRef.current !== null) {
      window.clearTimeout(interruptTimerRef.current);
      interruptTimerRef.current = null;
    }
    if (errorTimerRef.current !== null) {
      window.clearTimeout(errorTimerRef.current);
      errorTimerRef.current = null;
    }
    stopPlayback();
    try {
      processorRef.current?.disconnect();
    } catch {
      // Ignore
    }
    processorRef.current = null;
    const stream = streamRef.current;
    streamRef.current = null;
    if (stream) {
      const track = stream.getTracks()[0];
      if (track) track.onended = null;
      stream.getTracks().forEach((t) => t.stop());
    }
    captureCtxRef.current?.close().catch(() => {});
    captureCtxRef.current = null;
    playbackCtxRef.current?.close().catch(() => {});
    playbackCtxRef.current = null;
    const transport = transportRef.current;
    transportRef.current = null;
    if (transport) {
      try {
        transport.close();
      } catch {
        // Ignore
      }
    }
    userTurnAccRef.current = '';
    modelTurnAccRef.current = '';
    setMicLevel(0);
    setLiveUserText('');
    setLiveModelText('');
    setBusy(false);
  }, [stopPlayback]);

  const disconnect = useCallback(() => {
    wantLiveRef.current = false;
    clearReconnect();
    teardown();
    setReconnectAttempt(0);
    setStatus('off');
  }, [clearReconnect, teardown]);
  const enqueueAudioChunk = useCallback(
    async (base64Pcm: string) => {
      if (dropAudioRef.current) return;
      let ctx = playbackCtxRef.current;
      if (!ctx || ctx.state === 'closed') {
        ctx = createAudioContext(24000);
        playbackCtxRef.current = ctx;
        nextStartTimeRef.current = ctx.currentTime;
      }
      await resumeContext(ctx);
      // v7: the session may have been closed, interrupted or replaced while the context resumed.
      if (!sessionOpenRef.current || playbackCtxRef.current !== ctx || dropAudioRef.current) return;

      const buffer = base64Pcm24kToAudioBuffer(ctx, base64Pcm);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      const startTime = Math.max(nextStartTimeRef.current, ctx.currentTime + 0.02);
      source.start(startTime);
      nextStartTimeRef.current = startTime + buffer.duration;
      const wasSilent = activeSourcesRef.current.size === 0;
      activeSourcesRef.current.add(source);
      if (wasSilent) livePlaybackReleaseRef.current = beginAppPlayback();
      setDuck(true);
      setStatus((cur) => (cur === 'reconnecting' || cur === 'connecting' ? cur : 'speaking'));

      source.onended = () => {
        activeSourcesRef.current.delete(source);
        if (activeSourcesRef.current.size === 0) {
          releaseLivePlayback();
          setDuck(false);
          if (sessionOpenRef.current) setStatus((cur) => (cur === 'reconnecting' || cur === 'connecting' ? cur : 'listening'));
        }
      };
    },
    [releaseLivePlayback, setDuck]
  );

  /** v6: run the model's tool calls and answer them. Errors become a failed result, never a hang. */
  const handleToolCalls = useCallback(
    async (calls: LiveToolCall[], gen: number) => {
      const handler = optionsRef.current.onToolCall;
      const respond = (results: LiveToolResult[]) => {
        if (gen !== sessionGenRef.current) return;
        transportRef.current?.send({ type: 'tool_response', responses: results });
      };
      if (!handler) {
        respond(calls.map((c) => ({ id: c.id, name: c.name, result: { ok: false, error: 'unsupported', message: 'Tools are not available in this session.' } })));
        return;
      }
      setBusy(true);
      try {
        const results = await handler(calls);
        respond(
          calls.map((c, i) => {
            const r = results[i];
            return r && r.name ? r : { id: c.id, name: c.name, result: { ok: false, error: 'failed', message: 'No result was produced.' } };
          })
        );
      } catch (err) {
        respond(calls.map((c) => ({ id: c.id, name: c.name, result: { ok: false, error: 'failed', message: err instanceof Error ? err.message : 'The action failed.' } })));
      } finally {
        if (gen === sessionGenRef.current) setBusy(false);
      }
    },
    []
  );

  /** Direct Gemini Live session (APK / static hosting with the user's API key). */
  const connectDirect = useCallback(
    async (systemInstruction: string, voiceName: VoiceName, onMessage: (msg: LiveMessage) => void): Promise<Transport> => {
      const apiKey = getGeminiKey();
      if (!apiKey) throw new FatalLiveError('Live voice needs a Gemini API key. Add it in Settings → AI Coach (aistudio.google.com/apikey).');
      const { GoogleGenAI, Modality } = await import('@google/genai');
      const ai = new GoogleGenAI({ apiKey, apiVersion: 'v1beta' });
      const { toLiveFunctionDeclarations } = await import('../services/agentTools');
      const session = await ai.live.connect({
        model: AI_MODELS.live,
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: geminiVoiceFor(voiceName) } } },
          systemInstruction,
          tools: [{ functionDeclarations: toLiveFunctionDeclarations() as never }],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
        },
        callbacks: {
          // v7: `ready` is NOT emitted here. `onopen` fires before `connect()` below has assigned
          // the transport, so the opening cue and the first mic frames were silently dropped on
          // APK / static hosts. `connect()` emits `ready` once the transport is in place.
          onopen: () => undefined,
          onmessage: (liveMsg: LiveServerMessage) => {
            const tc = liveMsg.toolCall;
            if (tc?.functionCalls?.length) {
              onMessage({
                type: 'tool_call',
                calls: tc.functionCalls
                  .filter((c) => c && c.name)
                  .map((c) => ({ id: c.id, name: String(c.name), args: (c.args || {}) as Record<string, unknown> })),
              });
            }
            const sc = liveMsg.serverContent;
            if (!sc) return;
            if (sc.interrupted) onMessage({ type: 'interrupted' });
            if (sc.inputTranscription?.text) onMessage({ type: 'input_text', text: sc.inputTranscription.text });
            if (sc.outputTranscription?.text) onMessage({ type: 'output_text', text: sc.outputTranscription.text });
            for (const part of sc.modelTurn?.parts || []) {
              const mime = part.inlineData?.mimeType || '';
              // v6: the API returns audio/pcm (24kHz) or audio/l16 — both are raw 16-bit PCM.
              if (part.inlineData?.data && (mime.startsWith('audio/pcm') || mime.startsWith('audio/l16'))) {
                onMessage({ type: 'audio', data: part.inlineData.data, mimeType: mime });
              }
            }
            if (sc.turnComplete) onMessage({ type: 'turn_complete' });
          },
          onerror: (e: { message?: string }) => onMessage({ type: 'error', message: e?.message || 'Live voice session encountered a connection error.' }),
          onclose: (e?: { code?: number; reason?: string }) => onMessage({ type: 'closed', code: e?.code, reason: e?.reason }),
        },
      });
      return {
        send: (payload: Outgoing) => {
          if (payload.type === 'audio') {
            session.sendRealtimeInput({ audio: { data: payload.data, mimeType: 'audio/pcm;rate=16000' } });
          } else if (payload.type === 'text') {
            session.sendRealtimeInput({ text: payload.text });
          } else if (payload.type === 'tool_response') {
            session.sendToolResponse({
              functionResponses: payload.responses.map((r) => ({ id: r.id, name: r.name, response: r.result })),
            });
          } else if (payload.type === 'interrupt') {
            // Marks "the user started speaking" so the server stops generating even when the mic is muted.
            try {
              session.sendRealtimeInput({ activityStart: {} });
              session.sendRealtimeInput({ activityEnd: {} });
            } catch {
              // Older sessions ignore activity markers — local playback is already stopped.
            }
          }
        },
        close: () => {
          try {
            session.close();
          } catch {
            // Ignore
          }
        },
      };
    },
    []
  );

  /** v6: the socket/mic dropped without the user asking — retry with exponential backoff. */
  const scheduleReconnect = useCallback(
    (attempt: number) => {
      if (!wantLiveRef.current) return;
      if (attempt > RECONNECT_MAX_ATTEMPTS) {
        wantLiveRef.current = false;
        teardown();
        setStatus('off');
        setError('Live voice lost its connection. Tap Live Voice to start again.');
        return;
      }
      setStatus('reconnecting');
      setReconnectAttempt(attempt);
      const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** (attempt - 1)) * (0.75 + Math.random() * 0.5);
      const run = () => {
        reconnectTimerRef.current = null;
        if (!wantLiveRef.current) return;
        if (typeof document !== 'undefined' && document.hidden) {
          // Do not burn attempts while the tab is hidden — the visibility handler restarts us
          // at this same attempt number.
          reconnectAttemptsRef.current = attempt - 1;
          return;
        }
        void connectRef.current(lastSystemRef.current, lastCueRef.current, true);
      };
      reconnectTimerRef.current = window.setTimeout(run, delay);
    },
    [teardown]
  );

  const handleClosed = useCallback(
    (why: string) => {
      const wasWanted = wantLiveRef.current;
      teardown();
      if (!wasWanted) {
        setStatus('off');
        return;
      }
      scheduleReconnect(reconnectAttemptsRef.current + 1);
      setError(`Live connection lost (${why}). Reconnecting…`);
    },
    [scheduleReconnect, teardown]
  );

  /** Opens the bundled server relay; resolves false when it cannot be used (so direct mode follows). */
  const tryRelay = useCallback(
    (system: string, voiceName: string, handle: (msg: LiveMessage) => void, gen: number): Promise<boolean> =>
      new Promise((resolve) => {
        let settled = false;
        let opened = false;
        let accepted = false;
        let ws: WebSocket;
        try {
          const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
          ws = new WebSocket(`${proto}//${window.location.host}/ws/live`);
        } catch {
          relayKnownDead = true;
          resolve(false);
          return;
        }
        const relay: Transport = {
          send: (payload) => {
            if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
          },
          close: () => {
            try {
              ws.close();
            } catch {
              // Ignore
            }
          },
        };
        const timer = window.setTimeout(() => finish(false), RELAY_READY_TIMEOUT_MS);
        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          accepted = ok;
          window.clearTimeout(timer);
          if (!ok) {
            try {
              ws.close();
            } catch {
              // Ignore
            }
            // v7: a relay that lost the race must not stay registered as the transport.
            if (transportRef.current === relay) transportRef.current = null;
            // Only a relay that failed before opening (static host) is remembered as dead;
            // an open relay that errored gets another chance next time.
            if (!opened) relayKnownDead = true;
          }
          resolve(ok);
        };
        ws.onopen = () => {
          opened = true;
          ws.send(JSON.stringify({ type: 'init', voiceName, systemInstruction: system }));
        };
        ws.onerror = () => finish(false);
        ws.onclose = (ev) => {
          if (!settled) finish(false);
          else if (accepted && gen === sessionGenRef.current) handle({ type: 'closed', code: ev.code, reason: ev.reason });
        };
        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(String(event.data)) as LiveMessage;
            if (msg.type === 'pong') return;
            if (msg.type === 'ping') {
              ws.send(JSON.stringify({ type: 'pong', t: realNowMs() }));
              return;
            }
            if (msg.type === 'ready') {
              // v7: only a relay that is still in the race may become the transport — a late
              // `ready` from a relay that already lost must never resurrect it next to the direct
              // session (that was two live voices at once).
              if (settled) return;
              transportRef.current = relay;
              finish(true);
            }
            if (msg.type === 'error') {
              if (!settled) finish(false);
              else if (accepted) handle(msg);
              return;
            }
            if (accepted && gen === sessionGenRef.current) handle(msg);
          } catch {
            // Ignore malformed socket message
          }
        };
      }),
    []
  );

  const connect = useCallback(
    async (systemInstruction: string, openingCue?: string, isReconnect = false) => {
      if (sessionOpenRef.current) teardown();
      clearReconnect();
      wantLiveRef.current = true;
      lastSystemRef.current = systemInstruction;
      lastCueRef.current = openingCue;
      setError('');
      setStatus(isReconnect ? 'reconnecting' : 'connecting');
      sessionOpenRef.current = true;
      const gen = sessionGenRef.current;

      const fail = (err: unknown) => {
        const message = err instanceof Error ? err.message : 'Please allow microphone access for Live AI Coach.';
        const fatal = isFatal(err);
        teardown();
        if (!fatal && wantLiveRef.current) {
          scheduleReconnect(reconnectAttemptsRef.current + 1);
          setError(`Live voice hiccup (${message}). Reconnecting…`);
          return;
        }
        wantLiveRef.current = false;
        setStatus('off');
        setReconnectAttempt(0);
        setError(message);
      };

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
        });
        if (!sessionOpenRef.current || gen !== sessionGenRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        // The OS revoking the mic (tab switch on mobile, another app) ends the track: treat it as a drop.
        const track = stream.getTracks()[0];
        if (track) track.onended = () => handleClosed('microphone released');

        const pbCtx = createAudioContext(24000);
        playbackCtxRef.current = pbCtx;
        nextStartTimeRef.current = pbCtx.currentTime;

        const system = systemInstruction.trim() || LIVE_DEFAULT_SYSTEM;
        let lastErrorText = '';

        const handle = (msg: LiveMessage) => {
          if (!sessionOpenRef.current || gen !== sessionGenRef.current) return;

          if (msg.type === 'ready') {
            // Start 16kHz PCM mic capture (connected through a silent gain so Chrome fires onaudioprocess).
            const capCtx = createAudioContext(16000);
            captureCtxRef.current = capCtx;
            const src = capCtx.createMediaStreamSource(stream);
            const proc = capCtx.createScriptProcessor(2048, 1, 1);
            processorRef.current = proc;
            proc.onaudioprocess = (e) => {
              const transport = transportRef.current;
              if (!transport || !sessionOpenRef.current || gen !== sessionGenRef.current) return;
              if (mutedRef.current) {
                setMicLevel(0);
                return;
              }
              const inputData = e.inputBuffer.getChannelData(0);
              let peak = 0;
              for (let i = 0; i < inputData.length; i++) {
                const abs = Math.abs(inputData[i]);
                if (abs > peak) peak = abs;
              }
              setMicLevel(Math.min(1, peak * 3.8));
              transport.send({ type: 'audio', data: float32ToPcm16Base64(inputData, capCtx.sampleRate, 16000) });
            };
            const silentGain = capCtx.createGain();
            silentGain.gain.value = 0;
            src.connect(proc);
            proc.connect(silentGain);
            silentGain.connect(capCtx.destination);
            void resumeContext(capCtx);

            setStatus('listening');
            setReconnectAttempt(0);
            reconnectAttemptsRef.current = 0;
            setError('');
            if (openingCue) transportRef.current?.send({ type: 'text', text: isReconnect ? `${openingCue} (You were briefly disconnected; pick up naturally.)` : openingCue });
            return;
          }

          if (msg.type === 'tool_call' && msg.calls?.length) {
            void handleToolCalls(msg.calls, gen);
            return;
          }

          if (msg.type === 'interrupted') {
            dropAudioRef.current = false;
            stopPlayback();
            setStatus((cur) => (cur === 'reconnecting' ? cur : 'listening'));
            return;
          }

          if (msg.type === 'audio' && msg.data) {
            void enqueueAudioChunk(msg.data);
            return;
          }

          if (msg.type === 'input_text' && msg.text) {
            // v7: the user speaking does NOT end the drop window. After a manual interrupt the
            // interrupted turn may still be streaming (a relay that never got the interrupt); its
            // remaining audio must stay muted until the turn really ends, otherwise the old turn
            // and the new reply played at the same time.
            userTurnAccRef.current += msg.text;
            setLiveUserText(userTurnAccRef.current);
            optionsRef.current.onUserTranscript?.(msg.text);
            return;
          }

          if (msg.type === 'output_text' && msg.text) {
            modelTurnAccRef.current += msg.text;
            setLiveModelText(modelTurnAccRef.current);
            optionsRef.current.onModelTranscript?.(msg.text);
            return;
          }

          if (msg.type === 'turn_complete') {
            dropAudioRef.current = false;
            const u = userTurnAccRef.current.trim();
            const m = modelTurnAccRef.current.trim();
            if (u || m) optionsRef.current.onTurnComplete?.(u, m);
            userTurnAccRef.current = '';
            modelTurnAccRef.current = '';
            if (activeSourcesRef.current.size === 0) setStatus((cur) => (cur === 'reconnecting' ? cur : 'listening'));
            return;
          }

          if (msg.type === 'error') {
            // The socket reports the failure and then closes — let `closed` decide between a
            // retry and a hard stop so we never double-handle one incident. A relay that only
            // reports the error is handled here after a short grace period.
            lastErrorText = msg.message || 'Live AI session error.';
            if (errorTimerRef.current !== null) window.clearTimeout(errorTimerRef.current);
            errorTimerRef.current = window.setTimeout(() => {
              errorTimerRef.current = null;
              if (sessionOpenRef.current && gen === sessionGenRef.current) handleClosed(lastErrorText);
            }, 1500);
            return;
          }

          if (msg.type === 'closed') {
            if (errorTimerRef.current !== null) {
              window.clearTimeout(errorTimerRef.current);
              errorTimerRef.current = null;
            }
            handleClosed(lastErrorText || (msg.code ? `code ${msg.code}${msg.reason ? `: ${msg.reason}` : ''}` : 'connection closed'));
          }
        };

        // Native app: no relay server → talk to Gemini Live directly with the device API key.
        const canTryRelay = !isNativeApp() && !relayKnownDead;
        if (canTryRelay) {
          const relayOk = await tryRelay(system, geminiVoiceFor(optionsRef.current.voiceName), handle, gen);
          // v7: stopped or restarted while the relay was connecting — close it instead of leaving a
          // second live session open next to the new one.
          if (!sessionOpenRef.current || gen !== sessionGenRef.current) {
            if (relayOk) {
              try {
                transportRef.current?.close();
              } catch {
                // Ignore
              }
              transportRef.current = null;
            }
            return;
          }
          if (relayOk) return;
        }
        if (getGeminiKey()) {
          const direct = await connectDirect(system, optionsRef.current.voiceName, handle);
          if (!sessionOpenRef.current || gen !== sessionGenRef.current) {
            try {
              direct.close();
            } catch {
              // Ignore
            }
            return;
          }
          transportRef.current = direct;
          // v7: `ready` only now that the transport really exists — the opening cue and the first
          // microphone frames are sent instead of silently dropped (the old `onopen` race).
          handle({ type: 'ready' });
          return;
        }
        throw new FatalLiveError('Live voice is unavailable here. Add a free Gemini API key in Settings → AI Coach to enable it, or run the Core server.');
      } catch (err) {
        fail(err);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clearReconnect, connectDirect, enqueueAudioChunk, handleClosed, handleToolCalls, scheduleReconnect, stopPlayback, teardown]
  );
  const connectRef = useRef(connect);
  connectRef.current = connect;

  const sendTextCue = useCallback((text: string) => {
    const transport = transportRef.current;
    if (transport && sessionOpenRef.current && text.trim()) transport.send({ type: 'text', text: text.trim() });
  }, []);

  const sendToolResponses = useCallback((responses: LiveToolResult[]) => {
    const transport = transportRef.current;
    if (transport && sessionOpenRef.current && responses.length) transport.send({ type: 'tool_response', responses });
  }, []);

  /** v6: Pause Mic keeps the session but stops sending audio (and silences the level meter). */
  const toggleMute = useCallback(() => {
    const next = !mutedRef.current;
    mutedRef.current = next;
    setMicMuted(next);
    if (next) setMicLevel(0);
  }, []);

  const setMicMutedState = useCallback((muted: boolean) => {
    mutedRef.current = muted;
    setMicMuted(muted);
    if (muted) setMicLevel(0);
  }, []);

  /** v6: stop the coach mid-sentence and (when possible) tell the model it was interrupted. */
  const interrupt = useCallback(() => {
    dropAudioRef.current = true;
    stopPlayback();
    const transport = transportRef.current;
    if (transport && sessionOpenRef.current) transport.send({ type: 'interrupt' });
    if (sessionOpenRef.current) setStatus((cur) => (cur === 'reconnecting' ? cur : 'listening'));
    // v7: the muted turn ends for sure when the server confirms (`interrupted`) or the turn
    // completes. This timer is only the safety net for a turn that never reports either — long
    // enough that a slow old turn cannot outlive it and talk over the next reply.
    if (interruptTimerRef.current !== null) window.clearTimeout(interruptTimerRef.current);
    interruptTimerRef.current = window.setTimeout(() => {
      interruptTimerRef.current = null;
      dropAudioRef.current = false;
    }, INTERRUPT_MAX_DROP_MS);
  }, [stopPlayback]);

  // v6: keep the session alive across tab switches — resume audio and resume reconnects on return.
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) return;
      void resumeContext(playbackCtxRef.current);
      void resumeContext(captureCtxRef.current);
      if (wantLiveRef.current && !sessionOpenRef.current && reconnectTimerRef.current === null) {
        scheduleReconnect(reconnectAttemptsRef.current + 1);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [scheduleReconnect]);

  useEffect(() => {
    return () => {
      wantLiveRef.current = false;
      clearReconnect();
      teardown();
    };
  }, [clearReconnect, teardown]);

  return {
    status,
    isLive: status !== 'off',
    micLevel,
    micMuted,
    /** true while a Live tool call is being executed ("Thinking / Doing"). */
    busy,
    liveUserText,
    liveModelText,
    error,
    reconnectAttempt,
    connect,
    disconnect,
    sendTextCue,
    sendToolResponses,
    stopPlayback,
    interrupt,
    toggleMute,
    setMicMuted: setMicMutedState,
  };
}
