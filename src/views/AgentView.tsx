import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Send, Square, Volume2, VolumeX } from 'lucide-react';
import { WeatherState } from '../hooks/useWeather';
import { CoreData, VoiceName } from '../types/core';
import { speakCoachCue, speakWithGemini, stopActiveSpeech } from '../utils/audio';
import { parseQuickLocalCommand } from '../utils/quickCommand';
import {
  addDays,
  emptyDailyMetrics,
  formatHHMM12h,
  formatTime12h,
  getLastNDays,
  isHabitComplete,
  toDateKey,
} from '../utils/date';

export interface AgentAction {
  name: string;
  args: Record<string, unknown>;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  actions?: string[];
  error?: boolean;
}

interface AgentViewProps {
  data: CoreData;
  weather: WeatherState;
  onExecuteActions: (actions: AgentAction[]) => string[];
  onChangeVoice: (voice: VoiceName) => void;
  onToggleAutoSpeak: () => void;
}

const VOICES: Array<{ id: VoiceName; label: string; style: string }> = [
  {
    id: 'Charon',
    label: 'Charon · Deep Stoic Male',
    style: 'Deep, calm, authoritative, grounded male Stoic mentor voice',
  },
  {
    id: 'Fenrir',
    label: 'Fenrir · Bold Mentor Male',
    style: 'Strong, resonant, motivating, firm male coach voice',
  },
  {
    id: 'Puck',
    label: 'Puck · Crisp Coach Male',
    style: 'Clear, energetic, direct, supportive male coach voice',
  },
];

const QUICK_PROMPTS = [
  'Check what I missed yesterday',
  'Log my breakfast: eggs & oats',
  'Set my morning alarm to 5:45 AM',
  'Log 500ml water',
  'How is my 7-day discipline?',
  'Remind me to do night skincare at 10 PM',
];

type VoiceState = 'idle' | 'listening' | 'thinking' | 'speaking';

export const AgentView: React.FC<AgentViewProps> = ({
  data,
  weather,
  onExecuteActions,
  onChangeVoice,
  onToggleAutoSpeak,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: `Ready, ${data.settings.name}. I speak in a male mentor voice with echo protection so I only listen to you — never myself. Ask about today, yesterday’s missed habits, or tell me to update anything in Core.`,
    },
  ]);
  const [input, setInput] = useState('');
  const [voiceState, setVoiceState] = useState<VoiceState>('idle');
  const [handsFree, setHandsFree] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  const stateRef = useRef<VoiceState>('idle');
  const handsFreeRef = useRef(false);
  const messagesRef = useRef(messages);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const vadRafRef = useRef<number | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const speechFramesRef = useRef(0);
  const silenceStartRef = useRef<number | null>(null);
  const recordingStartMsRef = useRef<number>(0);
  const playbackEndGuardUntilRef = useRef<number>(0);
  const recordingRef = useRef(false);
  const busyRef = useRef(false);
  const scrollEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    stateRef.current = voiceState;
  }, [voiceState]);

  useEffect(() => {
    handsFreeRef.current = handsFree;
  }, [handsFree]);

  useEffect(() => {
    messagesRef.current = messages;
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const stopAISpeech = useCallback(() => {
    stopActiveSpeech();
    setSpeakingId(null);
    if (stateRef.current === 'speaking') {
      setVoiceState(handsFreeRef.current ? 'listening' : 'idle');
    }
  }, []);

  const buildSnapshot = useCallback(() => {
    const today = toDateKey();
    const yesterday = addDays(today, -1);
    const metrics = data.dailyLogs[today] || emptyDailyMetrics();
    const yMetrics = data.dailyLogs[yesterday] || emptyDailyMetrics();
    const hLog = data.habitLogs[today] || {};
    const yLog = data.habitLogs[yesterday] || {};
    const doneHabits = data.habits.filter((h) => isHabitComplete(h, hLog[h.id])).length;
    const missedYesterday = data.habits
      .filter((h) => !isHabitComplete(h, yLog[h.id]))
      .map((h) => h.title);
    const openTasks = data.tasks.filter((t) => !t.completed).slice(0, 6).map((t) => t.title);
    const yMissedTasks = data.tasks
      .filter((t) => !t.completed && t.dueDate === yesterday)
      .map((t) => t.title);
    const todayMeals = (data.meals || [])
      .filter((m) => m.date === today)
      .map((m) => `${m.type}: ${m.description}`);
    const care = metrics.dailyChecklist || {};
    const habitTitles = data.habits.map(
      (h) => `${h.title} (${isHabitComplete(h, hLog[h.id]) ? 'done' : 'pending'})`
    );

    const last7 = getLastNDays(today, 7);
    const avg7Pct =
      data.habits.length > 0
        ? Math.round(
            last7.reduce((sum, key) => {
              const l = data.habitLogs[key] || {};
              const d = data.habits.filter((h) => isHabitComplete(h, l[h.id])).length;
              return sum + (d / data.habits.length) * 100;
            }, 0) / last7.length
          )
        : 0;
    const last30 = getLastNDays(today, 30);
    const avg30Water = Math.round(
      last30.reduce((sum, key) => sum + (data.dailyLogs[key]?.waterMl || 0), 0) / last30.length
    );

    const weatherLine =
      weather.tempC !== null
        ? `${weather.tempC}°C / ${weather.tempF}°F, ${weather.condition}, Humidity ${weather.humidity}%`
        : 'unavailable';

    return [
      `Time now: ${formatTime12h(new Date())} | Date: ${today} | User: ${data.settings.name}`,
      `Live weather: ${weatherLine}`,
      `Morning alarm: ${data.settings.alarmEnabled ? `ON at ${formatHHMM12h(data.settings.wakeTime)} (30m hard math alarm)` : 'OFF'} | Bedtime: ${formatHHMM12h(data.settings.bedTime)}`,
      `Today habits: ${doneHabits}/${data.habits.length} [${habitTitles.join(', ')}]`,
      `Today body: Water ${metrics.waterMl}/${data.settings.waterGoalMl}ml, Sleep ${metrics.sleepHours}h, Mood ${metrics.mood}/5, Energy ${metrics.energy}/5, Workout ${metrics.workoutMinutes}m`,
      `Today meals: [${todayMeals.length > 0 ? todayMeals.join('; ') : 'none logged yet'}]`,
      `Today care: Bath=${care.bath ? 'done' : 'pending'}, AM Skincare=${care.skincareAm ? 'done' : 'pending'}, PM Skincare=${care.skincarePm ? 'done' : 'pending'}`,
      `Yesterday (${yesterday}) missed habits: [${missedYesterday.length > 0 ? missedYesterday.join(', ') : 'none!'}] | Yesterday water: ${yMetrics.waterMl}ml | Yesterday missed tasks: [${yMissedTasks.join(', ') || 'none'}]`,
      `7-day habit average: ${avg7Pct}% | 30-day average water: ${avg30Water}ml`,
      `Open tasks: [${openTasks.join('; ')}]`,
    ].join('\n');
  }, [data, weather]);

  const speakReply = useCallback(
    async (msgId: string, text: string) => {
      try {
        stopActiveSpeech();
        const voiceSpec = VOICES.find((v) => v.id === data.settings.voiceName) || VOICES[0];
        setSpeakingId(msgId);
        setVoiceState('speaking');
        const audio = await speakWithGemini(text, voiceSpec.id, voiceSpec.style);
        audio.onended = () => {
          // Guard mic against tail echo right after TTS finishes
          playbackEndGuardUntilRef.current = performance.now() + 650;
          setSpeakingId(null);
          setVoiceState((prev) =>
            prev === 'speaking' ? (handsFreeRef.current ? 'listening' : 'idle') : prev
          );
        };
        audio.onerror = () => {
          playbackEndGuardUntilRef.current = performance.now() + 400;
          setSpeakingId(null);
          setVoiceState(handsFreeRef.current ? 'listening' : 'idle');
        };
      } catch (err) {
        setSpeakingId(null);
        setVoiceState(handsFreeRef.current ? 'listening' : 'idle');
        setErrorMsg(err instanceof Error ? err.message : 'Voice playback unavailable.');
      }
    },
    [data.settings.voiceName]
  );

  const sendMessage = useCallback(
    async (textToSend: string) => {
      const trimmed = textToSend.trim();
      if (!trimmed || busyRef.current) return;

      busyRef.current = true;
      setErrorMsg('');
      const userMsg: ChatMessage = { id: `u_${Date.now()}`, role: 'user', text: trimmed };
      const history = [...messagesRef.current, userMsg].filter((m) => !m.error).slice(-8);
      setMessages((prev) => [...prev, userMsg]);
      setInput('');

      // ZERO-TOKEN FAST PATH: handle rep logs, water, ideas, tasks & navigation locally
      const localCmd = parseQuickLocalCommand(trimmed);
      if (localCmd) {
        let applied: string[] = [];
        if (localCmd.kind === 'workout_reps') {
          applied = onExecuteActions([
            {
              name: 'log_workout',
              args: {
                minutes: localCmd.estimatedMinutes,
                workoutType: `${localCmd.exercise.name} (${localCmd.count} ${localCmd.exercise.unit})`,
              },
            },
          ]);
        } else if (localCmd.kind === 'water') {
          applied = onExecuteActions([{ name: 'log_water', args: { amountMl: localCmd.amountMl } }]);
        } else if (localCmd.kind === 'journal') {
          applied = onExecuteActions([{ name: 'add_journal', args: { note: localCmd.note } }]);
        } else if (localCmd.kind === 'task') {
          applied = onExecuteActions([{ name: 'add_task', args: { title: localCmd.title } }]);
        } else if (localCmd.kind === 'navigate') {
          applied = onExecuteActions([{ name: 'navigate_tab', args: { tab: localCmd.tab } }]);
        }
        const aiMsg: ChatMessage = {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: localCmd.reply,
          actions: applied,
        };
        setMessages((prev) => [...prev, aiMsg]);
        if (data.settings.autoSpeak || handsFreeRef.current) {
          speakCoachCue(localCmd.reply, 1.0, 0.86);
        }
        setVoiceState(handsFreeRef.current ? 'listening' : 'idle');
        busyRef.current = false;
        return;
      }

      setVoiceState('thinking');

      try {
        const res = await fetch('/api/agent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: trimmed,
            contextSummary: buildSnapshot(),
            history: history.map((m) => ({ role: m.role, text: m.text })),
          }),
        });

        const payload = (await res.json().catch(() => ({}))) as {
          reply?: string;
          actions?: AgentAction[];
          error?: string;
        };

        if (!res.ok) throw new Error(payload.error || 'Could not reach Gemini coach.');

        const applied =
          Array.isArray(payload.actions) && payload.actions.length > 0
            ? onExecuteActions(payload.actions)
            : [];

        const aiMsg: ChatMessage = {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: payload.reply || 'Done!',
          actions: applied,
        };
        setMessages((prev) => [...prev, aiMsg]);

        if ((data.settings.autoSpeak || handsFreeRef.current) && aiMsg.text) {
          await speakReply(aiMsg.id, aiMsg.text);
        } else {
          setVoiceState('idle');
        }
      } catch (err) {
        setMessages((prev) => [
          ...prev,
          {
            id: `e_${Date.now()}`,
            role: 'assistant',
            text: err instanceof Error ? err.message : 'Something went wrong.',
            error: true,
          },
        ]);
        setVoiceState(handsFreeRef.current ? 'listening' : 'idle');
      } finally {
        busyRef.current = false;
      }
    },
    [buildSnapshot, data.settings.autoSpeak, onExecuteActions, speakReply]
  );

  const transcribeAndSend = useCallback(
    async (blob: Blob, durationMs: number) => {
      // Quota & noise guard: ignore tiny bursts or accidental clicks
      if (durationMs < 650 || blob.size < 1200) {
        setVoiceState(handsFreeRef.current ? 'listening' : 'idle');
        return;
      }
      setVoiceState('thinking');
      const reader = new FileReader();
      reader.onloadend = async () => {
        try {
          const base64 = String(reader.result || '').split(',')[1] || '';
          const res = await fetch('/api/voice/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ audioBase64: base64, mimeType: blob.type || 'audio/webm' }),
          });
          const payload = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
          if (!res.ok) {
            setErrorMsg(payload.error || 'Could not transcribe voice.');
            setVoiceState(handsFreeRef.current ? 'listening' : 'idle');
            return;
          }
          if (payload.text && payload.text.trim()) {
            await sendMessage(payload.text.trim());
          } else {
            setVoiceState(handsFreeRef.current ? 'listening' : 'idle');
          }
        } catch {
          setVoiceState(handsFreeRef.current ? 'listening' : 'idle');
        }
      };
      reader.readAsDataURL(blob);
    },
    [sendMessage]
  );

  const startUtteranceCapture = useCallback(() => {
    const stream = streamRef.current;
    if (!stream || recordingRef.current) return;

    const mimeType = MediaRecorder.isTypeSupported('audio/webm')
      ? 'audio/webm'
      : MediaRecorder.isTypeSupported('audio/mp4')
      ? 'audio/mp4'
      : '';
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);

    chunksRef.current = [];
    recordingRef.current = true;
    recordingStartMsRef.current = performance.now();
    silenceStartRef.current = null;
    setVoiceState('listening');

    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunksRef.current.push(e.data);
    };
    recorder.onstop = () => {
      recordingRef.current = false;
      const durationMs = performance.now() - recordingStartMsRef.current;
      const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
      transcribeAndSend(blob, durationMs);
    };

    recorderRef.current = recorder;
    recorder.start();
  }, [transcribeAndSend]);

  const stopHandsFree = useCallback(() => {
    setHandsFree(false);
    handsFreeRef.current = false;
    if (vadRafRef.current) cancelAnimationFrame(vadRafRef.current);
    vadRafRef.current = null;
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    audioCtxRef.current?.close().catch(() => {});
    audioCtxRef.current = null;
    setMicLevel(0);
    setVoiceState('idle');
  }, []);

  // Hands-Free Live Conversation with INSTANT BARGE-IN!
  const toggleHandsFree = async () => {
    setErrorMsg('');
    if (handsFree) {
      stopHandsFree();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      streamRef.current = stream;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);

      const dataArr = new Uint8Array(analyser.frequencyBinCount);
      setHandsFree(true);
      handsFreeRef.current = true;
      setVoiceState('listening');

      // Echo-free thresholds: require stronger direct human voice while AI speaker is active
      const LISTEN_THRESHOLD = 22;
      const BARGE_IN_THRESHOLD = 44;
      const SILENCE_MS = 1200;

      const tick = () => {
        if (!handsFreeRef.current) return;
        const nowPerf = performance.now();

        // Post-playback echo cooldown: ignore room tail echo right after AI stops speaking
        if (nowPerf < playbackEndGuardUntilRef.current && stateRef.current !== 'speaking') {
          speechFramesRef.current = 0;
          setMicLevel(0);
          vadRafRef.current = requestAnimationFrame(tick);
          return;
        }

        analyser.getByteFrequencyData(dataArr);
        let sum = 0;
        for (let i = 0; i < dataArr.length; i++) sum += dataArr[i];
        const avg = sum / dataArr.length;
        setMicLevel(Math.min(1, avg / 58));

        const isAISpeaking = stateRef.current === 'speaking';
        const activeThreshold = isAISpeaking ? BARGE_IN_THRESHOLD : LISTEN_THRESHOLD;
        const speakingNow = avg > activeThreshold;

        if (speakingNow) {
          speechFramesRef.current++;
          silenceStartRef.current = null;

          // ECHO-FREE BARGE-IN: Only interrupt if sustained louder voice hits 6+ frames (~100ms)
          if (isAISpeaking && speechFramesRef.current >= 6) {
            stopActiveSpeech();
            setSpeakingId(null);
            speechFramesRef.current = 0;
            playbackEndGuardUntilRef.current = nowPerf + 60;
            window.setTimeout(() => {
              if (handsFreeRef.current && !recordingRef.current && !busyRef.current) {
                startUtteranceCapture();
              }
            }, 60);
          } else if (
            !recordingRef.current &&
            !busyRef.current &&
            stateRef.current === 'listening' &&
            speechFramesRef.current >= 3
          ) {
            speechFramesRef.current = 0;
            startUtteranceCapture();
          }
        } else {
          speechFramesRef.current = 0;
          if (recordingRef.current) {
            if (silenceStartRef.current === null) {
              silenceStartRef.current = nowPerf;
            } else if (nowPerf - silenceStartRef.current > SILENCE_MS) {
              if (recorderRef.current && recorderRef.current.state !== 'inactive') {
                recorderRef.current.stop();
              }
            }
          }
        }

        vadRafRef.current = requestAnimationFrame(tick);
      };

      vadRafRef.current = requestAnimationFrame(tick);
    } catch {
      setErrorMsg('Please allow microphone access to use Live Voice with barge-in.');
      stopHandsFree();
    }
  };

  useEffect(() => {
    return () => {
      stopActiveSpeech();
      stopHandsFree();
    };
  }, [stopHandsFree]);

  const orbLabel =
    voiceState === 'speaking'
      ? 'Speaking — speak to interrupt'
      : voiceState === 'listening'
      ? handsFree
        ? 'Listening to you...'
        : 'Ready to talk'
      : voiceState === 'thinking'
      ? 'Thinking...'
      : 'Tap orb to start Live Voice';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono text-teal-600 dark:text-teal-400">Live Voice & Agent</p>
          <h1 className="mt-1 text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
            AI Voice Coach
          </h1>
          <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
            Natural Gemini voice that stops immediately whenever you start talking.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start">
          <select
            value={data.settings.voiceName}
            onChange={(e) => onChangeVoice(e.target.value as VoiceName)}
            className="h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#121820] text-xs font-medium"
          >
            {VOICES.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => {
              if (data.settings.autoSpeak) stopAISpeech();
              onToggleAutoSpeak();
            }}
            className={`h-10 px-3.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 ${
              data.settings.autoSpeak
                ? 'border-teal-600 bg-teal-50 text-teal-800 dark:bg-teal-950/40 dark:text-teal-300'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#121820]'
            }`}
          >
            {data.settings.autoSpeak ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            Auto Voice
          </button>
        </div>
      </div>

      {/* Main Split: Voice Orb Stage + Conversation */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: Live Voice Barge-in Stage */}
        <section className="lg:col-span-5 bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-8 flex flex-col items-center justify-center text-center gap-6">
          <div className="relative h-56 w-56 flex items-center justify-center">
            <div
              className={`absolute inset-0 rounded-full transition-all duration-150 ${
                voiceState === 'speaking'
                  ? 'bg-teal-500/20'
                  : voiceState === 'listening'
                  ? 'bg-emerald-500/20'
                  : voiceState === 'thinking'
                  ? 'bg-amber-500/20'
                  : 'bg-slate-200/50 dark:bg-slate-800/40'
              }`}
              style={{
                transform: `scale(${
                  handsFree
                    ? 1 + micLevel * 0.35
                    : voiceState === 'speaking'
                    ? 1.16
                    : 0.96
                })`,
              }}
            />
            <button
              type="button"
              onClick={toggleHandsFree}
              className={`relative h-36 w-36 rounded-full shadow-2xl flex flex-col items-center justify-center gap-2 text-white transition-all active:scale-95 ${
                voiceState === 'speaking'
                  ? 'bg-gradient-to-br from-teal-500 to-cyan-600'
                  : handsFree
                  ? 'bg-gradient-to-br from-emerald-500 to-teal-600'
                  : 'bg-gradient-to-br from-slate-800 to-slate-900 dark:from-teal-500 dark:to-emerald-600 dark:text-slate-950'
              }`}
            >
              {voiceState === 'speaking' ? (
                <div className="flex items-end gap-1 h-8">
                  <span className="w-1.5 h-8 bg-white rounded-full animate-eq-1" />
                  <span className="w-1.5 h-8 bg-white rounded-full animate-eq-2" />
                  <span className="w-1.5 h-8 bg-white rounded-full animate-eq-3" />
                  <span className="w-1.5 h-8 bg-white rounded-full animate-eq-2" />
                </div>
              ) : handsFree ? (
                <Mic className="w-8 h-8" />
              ) : (
                <MicOff className="w-8 h-8 opacity-90" />
              )}
              <span className="text-[11px] font-semibold">
                {handsFree ? 'Live ON' : 'Start Live'}
              </span>
            </button>
          </div>

          <div className="space-y-1">
            <p className="text-sm font-semibold text-slate-900 dark:text-white">{orbLabel}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs">
              Hands-free mode listens continuously and automatically pauses AI speech the moment you talk.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={toggleHandsFree}
              className={`h-11 px-5 rounded-2xl text-xs font-semibold transition-colors ${
                handsFree
                  ? 'bg-rose-600 text-white hover:bg-rose-700'
                  : 'bg-teal-600 text-white hover:bg-teal-700'
              }`}
            >
              {handsFree ? 'Stop Live Voice' : 'Enable Live Voice'}
            </button>
            {voiceState === 'speaking' && (
              <button
                type="button"
                onClick={stopAISpeech}
                className="h-11 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                Stop AI
              </button>
            )}
          </div>

          {errorMsg && <p className="text-xs text-rose-600 dark:text-rose-400">{errorMsg}</p>}
        </section>

        {/* Right: Conversation + Actions */}
        <section className="lg:col-span-7 bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 flex flex-col justify-between gap-4 min-h-[420px]">
          <div className="flex-1 space-y-3.5 overflow-y-auto max-h-[380px] pr-1">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'} animate-slide-up`}
              >
                <div
                  className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                    msg.role === 'user'
                      ? 'bg-slate-900 text-white dark:bg-teal-500 dark:text-slate-950'
                      : msg.error
                      ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-200 border border-rose-200 dark:border-rose-900'
                      : 'bg-slate-100 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100'
                  }`}
                >
                  <p>{msg.text}</p>
                  {msg.actions && msg.actions.length > 0 && (
                    <div className="mt-2 pt-2 border-t border-slate-200/70 dark:border-slate-700 text-xs font-mono text-teal-700 dark:text-teal-300 space-y-1">
                      {msg.actions.map((a, i) => (
                        <div key={i}>Updated: {a}</div>
                      ))}
                    </div>
                  )}
                </div>
                {msg.role === 'assistant' && !msg.error && (
                  <button
                    type="button"
                    onClick={() => (speakingId === msg.id ? stopAISpeech() : speakReply(msg.id, msg.text))}
                    className="mt-1 px-2 text-xs text-slate-500 hover:text-teal-600 inline-flex items-center gap-1"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    {speakingId === msg.id ? 'Stop' : 'Speak'}
                  </button>
                )}
              </div>
            ))}
            <div ref={scrollEndRef} />
          </div>

          <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => sendMessage(q)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:border-teal-500/60 whitespace-nowrap shrink-0"
                >
                  {q}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage(input);
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Type a message or command..."
                className="flex-1 min-w-0 h-12 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131B] text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/40"
              />
              <button
                type="submit"
                disabled={!input.trim()}
                aria-label="Send"
                className="h-12 w-12 rounded-2xl bg-teal-600 text-white flex items-center justify-center hover:bg-teal-700 disabled:opacity-40 active:scale-95 transition"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        </section>
      </div>
    </div>
  );
};
