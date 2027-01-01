import type { LiveServerMessage } from '@google/genai';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getGeminiKey, isNativeApp, resolveAiRoute } from '../services/ai';
import { AI_MODELS, isAllowedVoice } from '../services/aiModels';
import { VoiceName } from '../types/core';

export type LiveCoachStatus = 'off' | 'connecting' | 'listening' | 'speaking';

/** Normalised messages emitted by both the server relay and the direct Gemini Live session. */
interface LiveMessage {
  type: 'ready' | 'interrupted' | 'audio' | 'input_text' | 'output_text' | 'turn_complete' | 'error' | 'closed';
  data?: string;
  text?: string;
  message?: string;
}

type Outgoing = { type: 'audio'; data: string } | { type: 'text'; text: string };

type Transport = {
  send: (payload: Outgoing) => void;
  close: () => void;
};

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
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const pcm16 = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
  const audioBuffer = ctx.createBuffer(1, pcm16.length, 24000);
  const channel = audioBuffer.getChannelData(0);
  for (let i = 0; i < pcm16.length; i++) {
    channel[i] = pcm16[i] / 32768;
  }
  return audioBuffer;
}

export interface UseGeminiLiveCoachOptions {
  voiceName: VoiceName;
  onUserTranscript?: (text: string) => void;
  onModelTranscript?: (text: string) => void;
  onTurnComplete?: (fullUserText: string, fullModelText: string) => void;
}

const DEFAULT_SYSTEM =
  'You are Core Coach, a real-time grounded masculine personal discipline and workout mentor. Speak naturally like a real human trainer in short encouraging conversational phrases. You help the user lock in their posture, reps, room habits, hydration, protein nutrition, screen discipline, and calm breathing.';

export function useGeminiLiveCoach(options: UseGeminiLiveCoachOptions) {
  const [status, setStatus] = useState<LiveCoachStatus>('off');
  const [micLevel, setMicLevel] = useState(0);
  const [liveUserText, setLiveUserText] = useState('');
  const [liveModelText, setLiveModelText] = useState('');
  const [error, setError] = useState('');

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

  useEffect(() => {
    optionsRef.current = options;
  }, [options]);

  const stopPlayback = useCallback(() => {
    activeSourcesRef.current.forEach((src) => {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already ended
      }
    });
    activeSourcesRef.current.clear();
    if (playbackCtxRef.current) {
      nextStartTimeRef.current = playbackCtxRef.current.currentTime;
    } else {
      nextStartTimeRef.current = 0;
    }
  }, []);

  const disconnect = useCallback(() => {
    sessionOpenRef.current = false;
    stopPlayback();

    try {
      processorRef.current?.disconnect();
    } catch {
      // Ignore
    }
    processorRef.current = null;

    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;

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
    setStatus('off');
  }, [stopPlayback]);

  const enqueueAudioChunk = useCallback(async (base64Pcm: string) => {
    let ctx = playbackCtxRef.current;
    if (!ctx || ctx.state === 'closed') {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctx = new AudioCtx({ sampleRate: 24000 });
      playbackCtxRef.current = ctx;
      nextStartTimeRef.current = ctx.currentTime;
    }
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }
    if (!playbackCtxRef.current) return; // session closed while resuming

    const buffer = base64Pcm24kToAudioBuffer(ctx, base64Pcm);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const startTime = Math.max(nextStartTimeRef.current, ctx.currentTime + 0.02);
    source.start(startTime);
    nextStartTimeRef.current = startTime + buffer.duration;
    activeSourcesRef.current.add(source);
    setStatus('speaking');

    source.onended = () => {
      activeSourcesRef.current.delete(source);
      if (activeSourcesRef.current.size === 0 && sessionOpenRef.current) {
        setStatus('listening');
      }
    };
  }, []);

  /** Direct Gemini Live session (APK / static hosting with the user's API key). */
  const connectDirect = useCallback(
    async (systemInstruction: string, voiceName: VoiceName, onMessage: (msg: LiveMessage) => void): Promise<Transport> => {
      const apiKey = getGeminiKey();
      if (!apiKey) {
        throw new Error('Live voice needs a Gemini API key. Add it in Settings → AI Coach (aistudio.google.com/apikey).');
      }
      const { GoogleGenAI, Modality } = await import('@google/genai');
      const ai = new GoogleGenAI({ apiKey, apiVersion: 'v1beta' });
      const session = await ai.live.connect({
        model: AI_MODELS.live,
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } },
          systemInstruction,
          inputAudioTranscription: {},
          outputAudioTranscription: {},
        },
        callbacks: {
          onopen: () => onMessage({ type: 'ready' }),
          onmessage: (liveMsg: LiveServerMessage) => {
            const sc = liveMsg.serverContent;
            if (!sc) return;
            if (sc.interrupted) onMessage({ type: 'interrupted' });
            if (sc.inputTranscription?.text) onMessage({ type: 'input_text', text: sc.inputTranscription.text });
            if (sc.outputTranscription?.text) onMessage({ type: 'output_text', text: sc.outputTranscription.text });
            for (const part of sc.modelTurn?.parts || []) {
              if (part.inlineData?.data && part.inlineData?.mimeType?.startsWith('audio/pcm')) {
                onMessage({ type: 'audio', data: part.inlineData.data });
              }
            }
            if (sc.turnComplete) onMessage({ type: 'turn_complete' });
          },
          onerror: (e: { message?: string }) =>
            onMessage({ type: 'error', message: e?.message || 'Live voice session encountered a connection error.' }),
          onclose: () => onMessage({ type: 'closed' }),
        },
      });
      return {
        send: (payload: Outgoing) => {
          if (payload.type === 'audio') {
            session.sendRealtimeInput({ audio: { data: payload.data, mimeType: 'audio/pcm;rate=16000' } });
          } else {
            session.sendRealtimeInput({ text: payload.text });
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

  const connect = useCallback(
    async (systemInstruction: string, openingCue?: string) => {
      if (sessionOpenRef.current) disconnect();
      setError('');
      setStatus('connecting');
      sessionOpenRef.current = true;

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
        });
        if (!sessionOpenRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;

        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

        // Playback context at 24kHz matching Gemini Live PCM output
        const pbCtx = new AudioCtx({ sampleRate: 24000 });
        playbackCtxRef.current = pbCtx;
        nextStartTimeRef.current = pbCtx.currentTime;

        const voiceName = isAllowedVoice(optionsRef.current.voiceName) ? optionsRef.current.voiceName : 'Charon';
        const system = systemInstruction.trim() || DEFAULT_SYSTEM;

        const handle = (msg: LiveMessage) => {
          if (!sessionOpenRef.current) return;

          if (msg.type === 'ready') {
            setStatus('listening');
            // Start 16kHz PCM mic capture stream
            const capCtx = new AudioCtx({ sampleRate: 16000 });
            captureCtxRef.current = capCtx;
            const src = capCtx.createMediaStreamSource(stream);
            const proc = capCtx.createScriptProcessor(2048, 1, 1);
            processorRef.current = proc;

            proc.onaudioprocess = (e) => {
              const transport = transportRef.current;
              if (!transport || !sessionOpenRef.current) return;
              const inputData = e.inputBuffer.getChannelData(0);
              let peak = 0;
              for (let i = 0; i < inputData.length; i++) {
                const abs = Math.abs(inputData[i]);
                if (abs > peak) peak = abs;
              }
              setMicLevel(Math.min(1, peak * 3.8));
              transport.send({ type: 'audio', data: float32ToPcm16Base64(inputData, capCtx.sampleRate, 16000) });
            };

            // Connect through silent gain so Chrome triggers onaudioprocess without mic feedback
            const silentGain = capCtx.createGain();
            silentGain.gain.value = 0;
            src.connect(proc);
            proc.connect(silentGain);
            silentGain.connect(capCtx.destination);

            if (openingCue) transportRef.current?.send({ type: 'text', text: openingCue });
            return;
          }

          if (msg.type === 'interrupted') {
            stopPlayback();
            setStatus('listening');
            return;
          }

          if (msg.type === 'audio' && msg.data) {
            void enqueueAudioChunk(msg.data);
            return;
          }

          if (msg.type === 'input_text' && msg.text) {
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
            const u = userTurnAccRef.current.trim();
            const m = modelTurnAccRef.current.trim();
            if (u || m) {
              optionsRef.current.onTurnComplete?.(u, m);
            }
            userTurnAccRef.current = '';
            modelTurnAccRef.current = '';
            if (activeSourcesRef.current.size === 0) {
              setStatus('listening');
            }
            return;
          }

          if (msg.type === 'error') {
            setError(msg.message || 'Live AI session error.');
            disconnect();
            return;
          }

          if (msg.type === 'closed') {
            // The session ended — release the mic and audio contexts instead of leaking them.
            disconnect();
          }
        };

        // Native app: there is no relay server → talk to Gemini Live directly with the device API key.
        // v5.4: a static host (GitHub Pages) that already failed its /api probe is routed 'direct' —
        // do not make the user wait for a relay socket that can never open there.
        if (isNativeApp() || resolveAiRoute() === 'direct') {
          transportRef.current = await connectDirect(system, voiceName, handle);
          return;
        }

        // Web: try the bundled server relay first; fall back to direct Gemini when it is unreachable.
        const tryRelay = (): Promise<boolean> =>
          new Promise((resolve) => {
            let settled = false;
            const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
            let ws: WebSocket;
            try {
              ws = new WebSocket(`${proto}//${window.location.host}/ws/live`);
            } catch {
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
            const finish = (ok: boolean) => {
              if (settled) return;
              settled = true;
              resolve(ok);
            };
            ws.onopen = () => {
              ws.send(JSON.stringify({ type: 'init', voiceName, systemInstruction: system }));
            };
            ws.onerror = () => finish(false);
            ws.onclose = () => {
              if (!settled) finish(false);
              else handle({ type: 'closed' });
            };
            ws.onmessage = (event) => {
              try {
                const msg = JSON.parse(String(event.data)) as LiveMessage;
                if (msg.type === 'ready') {
                  transportRef.current = relay;
                  finish(true);
                }
                if (msg.type === 'error') {
                  // Before the session is up this just means "no usable relay" → fall back to direct mode.
                  if (!settled) finish(false);
                  else handle(msg);
                  return;
                }
                if (settled) handle(msg);
              } catch {
                // Ignore malformed socket message
              }
            };
            // Static hosts may accept the upgrade then drop it, or hang — never wait forever.
            window.setTimeout(() => finish(false), 6000);
          });

        const relayOk = await tryRelay();
        if (!sessionOpenRef.current) return;
        if (!relayOk) {
          if (getGeminiKey()) {
            transportRef.current = await connectDirect(system, voiceName, handle);
          } else {
            throw new Error('Live voice is unavailable here. Add a free Gemini API key in Settings → AI Coach to enable it.');
          }
        }
      } catch (err) {
        if (sessionOpenRef.current) {
          setError(err instanceof Error ? err.message : 'Please allow microphone access for Live AI Coach.');
        }
        sessionOpenRef.current = true;
        disconnect();
      }
    },
    [connectDirect, disconnect, enqueueAudioChunk, stopPlayback]
  );

  const sendTextCue = useCallback((text: string) => {
    const transport = transportRef.current;
    if (transport && sessionOpenRef.current && text.trim()) {
      transport.send({ type: 'text', text: text.trim() });
    }
  }, []);

  useEffect(() => {
    return () => {
      sessionOpenRef.current = true; // ensure disconnect() tears everything down on unmount
      disconnect();
    };
  }, [disconnect]);

  return {
    status,
    isLive: status !== 'off',
    micLevel,
    liveUserText,
    liveModelText,
    error,
    connect,
    disconnect,
    sendTextCue,
    stopPlayback,
  };
}
