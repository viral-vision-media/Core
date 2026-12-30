import { useCallback, useEffect, useRef, useState } from 'react';
import { VoiceName } from '../types/core';

export type LiveCoachStatus = 'off' | 'connecting' | 'listening' | 'speaking';

interface LiveMessage {
  type?: string;
  data?: string;
  text?: string;
  message?: string;
}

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

export function useGeminiLiveCoach(options: UseGeminiLiveCoachOptions) {
  const [status, setStatus] = useState<LiveCoachStatus>('off');
  const [micLevel, setMicLevel] = useState(0);
  const [liveUserText, setLiveUserText] = useState('');
  const [liveModelText, setLiveModelText] = useState('');
  const [error, setError] = useState('');

  const wsRef = useRef<WebSocket | null>(null);
  const captureCtxRef = useRef<AudioContext | null>(null);
  const playbackCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextStartTimeRef = useRef(0);
  const userTurnAccRef = useRef('');
  const modelTurnAccRef = useRef('');
  const optionsRef = useRef(options);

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

    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // Ignore
      }
      wsRef.current = null;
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
      if (activeSourcesRef.current.size === 0 && wsRef.current?.readyState === WebSocket.OPEN) {
        setStatus('listening');
      }
    };
  }, []);

  const connect = useCallback(
    async (systemInstruction: string, openingCue?: string) => {
      disconnect();
      setError('');
      setStatus('connecting');

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1,
          },
        });
        streamRef.current = stream;

        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

        // Playback context at 24kHz matching Gemini 4 Live PCM output
        const pbCtx = new AudioCtx({ sampleRate: 24000 });
        playbackCtxRef.current = pbCtx;
        nextStartTimeRef.current = pbCtx.currentTime;

        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(`${proto}//${window.location.host}/ws/live`);
        wsRef.current = ws;

        ws.onopen = () => {
          ws.send(
            JSON.stringify({
              type: 'init',
              voiceName: optionsRef.current.voiceName,
              systemInstruction,
            })
          );
        };

        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(String(event.data)) as LiveMessage;

            if (msg.type === 'ready') {
              setStatus('listening');
              // Start 16kHz PCM mic capture stream
              const capCtx = new AudioCtx({ sampleRate: 16000 });
              captureCtxRef.current = capCtx;
              const src = capCtx.createMediaStreamSource(stream);
              const proc = capCtx.createScriptProcessor(2048, 1, 1);
              processorRef.current = proc;

              proc.onaudioprocess = (e) => {
                if (ws.readyState !== WebSocket.OPEN) return;
                const inputData = e.inputBuffer.getChannelData(0);
                let peak = 0;
                for (let i = 0; i < inputData.length; i++) {
                  const abs = Math.abs(inputData[i]);
                  if (abs > peak) peak = abs;
                }
                setMicLevel(Math.min(1, peak * 3.8));
                const b64 = float32ToPcm16Base64(inputData, capCtx.sampleRate, 16000);
                ws.send(JSON.stringify({ type: 'audio', data: b64 }));
              };

              // Connect through silent gain so Chrome triggers onaudioprocess without mic feedback
              const silentGain = capCtx.createGain();
              silentGain.gain.value = 0;
              src.connect(proc);
              proc.connect(silentGain);
              silentGain.connect(capCtx.destination);

              if (openingCue) {
                ws.send(JSON.stringify({ type: 'text', text: openingCue }));
              }
              return;
            }

            if (msg.type === 'interrupted') {
              stopPlayback();
              setStatus('listening');
              return;
            }

            if (msg.type === 'audio' && msg.data) {
              enqueueAudioChunk(msg.data);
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
              disconnect();
            }
          } catch {
            // Ignore malformed socket message
          }
        };

        ws.onerror = () => {
          setError('Could not connect Live AI audio stream. Check connection and try again.');
          disconnect();
        };

        ws.onclose = () => {
          setStatus((s) => (s === 'off' ? 'off' : 'off'));
        };
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Please allow microphone access for Live AI Coach.'
        );
        disconnect();
      }
    },
    [disconnect, enqueueAudioChunk, stopPlayback]
  );

  const sendTextCue = useCallback((text: string) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN && text.trim()) {
      ws.send(JSON.stringify({ type: 'text', text: text.trim() }));
    }
  }, []);

  useEffect(() => {
    return () => {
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
