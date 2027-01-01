import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TypedText } from '../components/v4/TypedText';
import {
  CheckSquare,
  ImagePlus,
  MessageSquareText,
  Mic,
  MicOff,
  Radio,
  RefreshCw,
  Send,
  Square,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { useGeminiLiveCoach } from '../hooks/useGeminiLiveCoach';
import { WeatherState } from '../hooks/useWeather';
import { CoreData, AgentMemoryCategory, AgentMemoryEntry, TTSEngine, UserSettings, VoiceName } from '../types/core';
import { COACH_VOICES, isSpeechifyVoice, voiceById } from '../services/voices';
import { cleanSpeechText, isEchoOf } from '../utils/voiceText';
import { createSentenceFeed } from '../utils/streamText';
import { stripActions } from '../services/agentTools';
import { memoryToText } from '../utils/agentMemory';
import { v3ContextLines } from '../utils/aiSnapshot';
import { compressProofImage } from '../utils/discipline';
import { AgentMemoryPanel } from '../components/v3/AgentMemoryPanel';
import {
  getAllLocalVoices,
  LocalVoiceOption,
  onLocalVoicesChanged,
  speakCoachSpeech,
  startStreamSpeech,
  stopActiveSpeech,
  unlockAudio,
  type StreamSpeech,
} from '../utils/audio';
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
import { aiRequest, hasGeminiLive } from '../services/ai';
import { configuredProfileCount, hasAnyProvider, useAiProfiles } from '../services/aiProfiles';
import { medicinesToText } from '../utils/medicines';
import { activityToText } from '../utils/activity';
import { currentZone, wall } from '../utils/clock';
import { STT_LANGUAGES, canRecord, hasSttProvider, listen, looksLikeEcho, recordUntil, transcribeWithProvider } from '../utils/speech';
import { appAudioEndedAtMs, isAppAudioPlaying, micSafeToOpen } from '../utils/audio';
import { getAiProfiles } from '../services/aiProfiles';

export interface AgentAction {
  name: string;
  args: Record<string, unknown>;
}

/** v5.5: the reply placeholder that grows while the model streams. */
function upsertStream(prev: ChatMessage[], id: string, text: string): ChatMessage[] {
  const idx = prev.findIndex((m) => m.id === id);
  if (idx === -1) return [...prev, { id, role: 'assistant', text, streaming: true }];
  const next = [...prev];
  next[idx] = { ...next[idx], text };
  return next;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  actions?: string[];
  error?: boolean;
  streaming?: boolean;
  viaLive?: boolean;
  /** v2: which AI provider served the reply. */
  provider?: string;
  local?: boolean;
  /** v3: a photo the user attached (compressed data URL). */
  photo?: string;
}

interface AgentViewProps {
  data: CoreData;
  weather: WeatherState;
  onExecuteActions: (actions: AgentAction[]) => string[];
  onChangeVoice: (voice: VoiceName) => void;
  onUpdateSettings?: (patch: Partial<UserSettings>) => void;
  onToggleAutoSpeak: () => void;
  onToggleTalkative?: () => void;
  /** v2: open the "What are you doing right now?" check-in card. */
  onOpenCheckIn?: (prompt?: string) => void;
  /** v3: "what the coach knows" panel + photo feedback */
  onRemember?: (fact: string, category: AgentMemoryCategory, source: AgentMemoryEntry['source']) => void;
  onForget?: (id: string) => void;
  onToast?: (text: string, kind?: 'info' | 'success' | 'warn') => void;
}

/** v5.4: the coach voice catalog (services/voices.ts) — measured deep Speechify voices, Gemini as backup. */
const VOICES: Array<{ id: VoiceName; label: string; style: string }> = COACH_VOICES.map((v) => ({ id: v.id, label: v.label, style: v.style }));

/** v5.4 captions: words already spoken in normal ink, the current word highlighted, the rest dimmed. */
const CaptionedText: React.FC<{ text: string; spokenIndex: number }> = ({ text, spokenIndex }) => {
  const words = React.useMemo(() => cleanSpeechText(text).split(' '), [text]);
  return (
    <p className="leading-relaxed">
      {words.map((w, i) => (
        <span key={i} className={`transition-colors duration-150 ${i < spokenIndex ? 'text-slate-800 dark:text-slate-100' : i === spokenIndex ? 'text-teal-700 dark:text-teal-300 font-semibold' : 'text-slate-400 dark:text-slate-500'}`}>
          {w}{' '}
        </span>
      ))}
    </p>
  );
};

const QUICK_PROMPTS = [
  'Compare my push-ups today vs 10 days ago',
  'Did I brush teeth, wash face & check shampoo?',
  'Give me a weather & time action plan',
  'Help me get out of bed right now',
  'I feel a smoking / scroll urge',
  'Log raw garlic & fresh ginger',
  'Break my goal into tasks',
  'Plan my day',
];

export const AgentView: React.FC<AgentViewProps> = ({
  data,
  weather,
  onExecuteActions,
  onChangeVoice,
  onUpdateSettings,
  onToggleAutoSpeak,
  onToggleTalkative,
  onOpenCheckIn,
  onRemember,
  onForget,
  onToast,
}) => {
  const aiStore = useAiProfiles();
  // ---- v3 ----
  const [photo, setPhoto] = useState<{ dataUrl: string; base64: string; mimeType: string } | null>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const voiceTalkOnRef = useRef(false);
  const speakingIdRef = useRef<string | null>(null);
  const [voiceTalk, setVoiceTalk] = useState(false);
  const [voiceTalkError, setVoiceTalkError] = useState('');
  const speechRecoRef = useRef<{ stop: () => void; abort: () => void } | null>(null);
  const providerStopRef = useRef(false);
  const watchdogRef = useRef<number | null>(null);
  const coachLastLineRef = useRef('');
  const emptyTurnsRef = useRef(0);
  const oneShotRef = useRef(false);
  const [heardText, setHeardText] = useState('');
  const [micLevel, setMicLevel] = useState(0);
  /** v5.4 captions: the word the coach is saying right now over the last reply (−1 = none). */
  const [spokenIndex, setSpokenIndex] = useState(-1);
  const [backupVoice, setBackupVoice] = useState(false);
  /** v5.4 experimental: a recognizer that runs while the coach speaks so the user can interrupt by voice. */
  const bargeInRef = useRef<{ stop: () => void; abort: () => void } | null>(null);
  const lastTurnVoiceRef = useRef(false);
  /** v5.5: the live speak queue fed by the LLM stream. */
  const streamRef = useRef<StreamSpeech | null>(null);
  /** Forward references: sendMessage / startBargeIn are declared below the callbacks that use them. */
  const sendMessageRef = useRef<(text: string, attach?: null, viaVoice?: boolean) => Promise<void>>(async () => undefined);
  const startBargeInRef = useRef<() => void>(() => undefined);
  const [bargeIn, setBargeIn] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: `Ready, ${data.settings.name}. I can log anything, change your bedtime or alarm, play your music, write scripts to read aloud, plan your day, remember what matters to you and ask what you're doing. Send a meal photo and I'll read it. Try Voice Talk to speak with me on any provider.`,
    },
  ]);
  const [input, setInput] = useState('');
  const [textThinking, setTextThinking] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [localVoices, setLocalVoices] = useState<LocalVoiceOption[]>(() => getAllLocalVoices());

  useEffect(() => {
    const refresh = () => setLocalVoices(getAllLocalVoices());
    refresh();
    return onLocalVoicesChanged(refresh);
  }, []);

  const messagesRef = useRef(messages);
  const busyRef = useRef(false);

  const talkative = data.settings.talkativeCoach ?? true;
  const ttsEngine: TTSEngine = data.settings.ttsEngine || 'gemini';
  const captionsOn = data.settings.coachCaptions !== false;
  const selectedVoice = voiceById(data.settings.voiceName);

  // v4: scroll the conversation list itself (not the page) and keep it pinned to the newest line
  // while a reply types out — unless the user scrolled up to read.
  const listRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  useEffect(() => {
    stickRef.current = true;
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const target = el.firstElementChild as Element | null;
    if (!target || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (stickRef.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(target);
    return () => ro.disconnect();
  }, []);
  const onListScroll = () => {
    const el = listRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 56;
  };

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
    const todayMealEntries = (data.meals || []).filter((m) => m.date === today);
    const todayCalories = todayMealEntries.reduce((s, m) => s + (m.calories || 0), 0);
    const todayProtein = todayMealEntries.reduce((s, m) => s + (m.proteinGrams || 0), 0);
    const todayMeals = todayMealEntries.map(
      (m) =>
        `${m.type}: ${m.description}${m.calories ? ` (${m.calories} kcal` : ''}${m.proteinGrams ? `, ${m.proteinGrams}g P)` : m.calories ? ')' : ''}`
    );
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

    const calGoal = data.settings.calorieGoal || 2200;
    const protGoal = data.settings.proteinGoalGrams || 140;
    const screenLimit = data.settings.screenTimeLimitHours || 3;
    const quitList = (data.quitHabits || []).map((q) => {
      const days = ((Date.now() - new Date(q.startedAt).getTime()) / 86400000).toFixed(1);
      const saved = (Number(days) * (q.dailyCost || 0)).toFixed(2);
      return `${q.title}: ${days}d clean, ${q.cravingsDefeated} urges beaten, $${saved} saved`;
    });
    const boosterLogs = data.boosterLogs?.[today] || {};
    const boosterSummary = (data.healthBoosters || [])
      .map((b) => `${b.title} (${boosterLogs[b.id] ? 'done' : 'pending'})`)
      .join(', ');
    const bed = data.bedEscape;
    const bedLine = bed
      ? `Bed-Loop Breaker: ${bed.inBedNow ? 'CURRENTLY IN BED' : 'OUT of bed'} | Escapes today: ${bed.escapesToday?.[today] || 0} | Out-of-bed mins: ${bed.minutesOutToday?.[today] || 0}m | Streak: ${bed.bedEscapeStreak}d`
      : 'Bed-Loop Breaker: not initialized';

    const logs = data.workoutLogs || [];
    const tenDaysAgo = addDays(today, -10);
    const isPush = (id: string, nm: string) =>
      id === 'pushups' ||
      id === 'incline_pushups' ||
      id === 'decline_pushups' ||
      nm.toLowerCase().includes('push');
    const pushToday = logs
      .filter((w) => w.date === today && isPush(w.exerciseId, w.exerciseName))
      .reduce((s, w) => s + w.amount, 0);
    const pushYesterday = logs
      .filter((w) => w.date === yesterday && isPush(w.exerciseId, w.exerciseName))
      .reduce((s, w) => s + w.amount, 0);
    const push10Ago = logs
      .filter((w) => w.date === tenDaysAgo && isPush(w.exerciseId, w.exerciseName))
      .reduce((s, w) => s + w.amount, 0);

    const shampoo = data.shampoo || { washDates: [], targetEveryDays: 3 };
    const lastWash = shampoo.washDates[0] || '';
    const washesLast7d = shampoo.washDates.filter((d) => d >= addDays(today, -6)).length;
    const nextWashDue = lastWash ? addDays(lastWash, shampoo.targetEveryDays) : today;

    const books = data.books || [];
    const activeBook = books.find((b) => !b.completed) || books[0];
    const bookSummary = activeBook
      ? `${activeBook.title} (${activeBook.currentPage}/${activeBook.totalPages} pages), Today read: ${metrics.pagesRead || 0}p`
      : `Today read: ${metrics.pagesRead || 0}p`;

    const proofs = data.proofs || [];
    const verifiedProofs = proofs.filter((p) => p.aiVerified).length;

    const musicLine = (data.musicTracks || []).length
      ? `Music library: ${(data.musicTracks || []).map((t) => `"${t.name}" (${t.scope})`).join(', ')} | procedural mixes: epic (workout), calm (meditation), focus, sleep`
      : 'Music library: no uploads yet | procedural mixes available: epic, calm, focus, sleep';
    const scriptLine = (data.scripts || []).length
      ? `Scripts saved: ${(data.scripts || []).map((x) => `"${x.title}"`).join(', ')}`
      : 'Scripts saved: none yet (use save_script to write one)';

    return [
      `Time now: ${formatTime12h(wall())} | Date: ${today} | User: ${data.settings.name}${data.settings.placeMode ? ` | Place: ${data.settings.placeMode}` : ''}`,
      `Live weather: ${weatherLine}`,
      `Alarms: Primary ${data.settings.alarmEnabled ? `ON at ${formatHHMM12h(data.settings.wakeTime)}` : 'OFF'} | Extra alarms: ${(data.customAlarms || []).filter((a) => a.enabled).length} active | Bedtime: ${formatHHMM12h(data.settings.bedTime)}`,
      `Today habits: ${doneHabits}/${data.habits.length} [${habitTitles.join(', ')}]`,
      `Today body: Water ${Math.min(6000, metrics.waterMl)}/${Math.min(6000, data.settings.waterGoalMl)}ml (HARD 6.0L SAFETY CAP), Sleep ${metrics.sleepHours}h, Mood ${metrics.mood}/5, Energy ${metrics.energy}/5, Workout ${metrics.workoutMinutes}m`,
      `10-Day Push-Ups & Workout Archive: Push-Ups today=${pushToday}, yesterday=${pushYesterday}, 10 days ago=${push10Ago} (delta ${pushToday - push10Ago >= 0 ? '+' : ''}${pushToday - push10Ago}) | Total saved sets: ${logs.length}`,
      `Nutrition today: ${todayCalories}/${calGoal} kcal, Protein ${todayProtein}g/${protGoal}g | Meals: [${todayMeals.length > 0 ? todayMeals.join('; ') : 'none logged yet'}]`,
      `Screen time today: ${metrics.screenTimeHours || 0}h logged vs ${screenLimit}h limit (${metrics.screenTimeHours >= screenLimit ? 'OVER LIMIT' : 'within target'})`,
      `Room & Hygiene today: MakeBed=${care.makeBed ? 'done' : 'pending'}, OpenWindows=${care.openWindows ? 'done' : 'pending'}, CleanRoom=${care.cleanRoom ? 'done' : 'pending'}, Shower=${care.bath ? 'done' : 'pending'} | Brush Teeth AM=${care.brushAm ? 'done' : 'pending'}, Eve=${care.brushEve ? 'done' : 'pending'}, Night=${care.brushNight ? 'done' : 'pending'} | Face Wash AM=${care.faceWashAm ? 'done' : 'pending'}, Eve=${care.faceWashEve ? 'done' : 'pending'}, Night=${care.faceWashNight ? 'done' : 'pending'}`,
      `Weekly Shampoo: ${washesLast7d} washes in 7 days (every ${shampoo.targetEveryDays}d) | Last wash: ${lastWash || 'none'} | Next due: ${nextWashDue <= today ? 'TODAY' : nextWashDue}`,
      `Book & Reading: ${bookSummary}`,
      `100-Day Photo Proof Vault: ${proofs.length} stored (${verifiedProofs} AI-verified)`,
      `Quit Addictions: [${quitList.length > 0 ? quitList.join(' | ') : 'none yet'}]`,
      `Natural Boosters today: [${boosterSummary || 'none yet'}]`,
      bedLine,
      `Yesterday (${yesterday}) missed habits: [${missedYesterday.length > 0 ? missedYesterday.join(', ') : 'none!'}] | Yesterday water: ${yMetrics.waterMl}ml | Yesterday missed tasks: [${yMissedTasks.join(', ') || 'none'}]`,
      `7-day habit average: ${avg7Pct}% | 30-day average water: ${avg30Water}ml`,
      `Open tasks: [${openTasks.join('; ')}]`,
      medicinesToText(data.medicines || [], data.medicationLogs, new Date(), today),
      activityToText(data.activitySamples, today),
      musicLine,
      scriptLine,
      ...v3ContextLines(data),
    ].join('\n');
  }, [data, weather]);

  const handleLiveTurnComplete = useCallback((userTxt: string, modelTxt: string) => {
    setMessages((prev) => {
      const next = [...prev];
      if (userTxt) {
        next.push({
          id: `lu_${Date.now()}`,
          role: 'user',
          text: userTxt,
          viaLive: true,
        });
      }
      if (modelTxt) {
        next.push({
          id: `la_${Date.now() + 1}`,
          role: 'assistant',
          text: modelTxt,
          viaLive: true,
        });
      }
      return next;
    });
  }, []);

  const liveCoach = useGeminiLiveCoach({
    voiceName: data.settings.voiceName,
    onTurnComplete: handleLiveTurnComplete,
  });

  const liveSystemInstruction = useMemo(
    () =>
      [
        `You are Core Coach — ${data.settings.name}'s energetic, grounded, authoritative masculine discipline mentor having a real-time spoken conversation.`,
        talkative
          ? 'Speak naturally and richly like a real mentor talking face-to-face: weave vivid encouragement, room/bed/hygiene accountability, screen-time discipline ("put the phone down when it counts"), protein/calories fuel, and clear next moves.'
          : 'Keep spoken replies direct, motivating, and punchy (2-3 crisp sentences).',
        'Never use markdown formatting. Speak warmly with strong conversational rhythm.',
        `Live snapshot of ${data.settings.name}'s day:\n${buildSnapshot()}`,
      ].join('\n\n'),
    [buildSnapshot, data.settings.name, talkative]
  );

  /** v5.5: stops the live speak queue (the voice engine's stop settles its playback promises). */
  const stopStream = useCallback(() => {
    streamRef.current?.stop();
    streamRef.current = null;
  }, []);

  const stopAISpeech = useCallback(() => {
    stopStream();
    stopActiveSpeech();
    liveCoach.stopPlayback();
    bargeInRef.current?.abort();
    bargeInRef.current = null;
    setBargeIn(false);
    speakingIdRef.current = null;
    setSpeakingId(null);
    setSpokenIndex(-1);
  }, [liveCoach, stopStream]);

  const stopBargeIn = useCallback(() => {
    bargeInRef.current?.abort();
    bargeInRef.current = null;
    setBargeIn(false);
  }, []);


  /**
   * v5.4 (experimental, "Interrupt" button): while the coach speaks, the recognizer listens for a
   * genuine interruption. Our own voice comes back through the speaker as a subset of the reply →
   * rejected by isEchoOf; anything else stops the coach and takes the turn.
   */
  const startBargeIn = useCallback(() => {
    if (bargeInRef.current || !speakingIdRef.current) return;
    const lang = data.settings.sttLanguage || 'en-US';
    const session = listen(lang, {
      onInterim: () => {},
      onFinal: (said) => {
        const text = said.trim();
        if (!text || !speakingIdRef.current) return;
        if (isEchoOf(text, coachLastLineRef.current)) return;
        stopBargeIn();
        stopAISpeech();
        // Let the interrupted turn unwind (its speak promise settles on stop) before taking the turn.
        window.setTimeout(() => void sendMessageRef.current(text, undefined, true), 150);
      },
      onError: (message) => {
        if (message) setVoiceTalkError(message);
      },
      onEnd: () => {
        bargeInRef.current = null;
        setBargeIn(false);
        if (speakingIdRef.current) startBargeInRef.current();
      },
    });
    if (!session) return;
    bargeInRef.current = session;
    setBargeIn(true);
  }, [data.settings.sttLanguage, stopAISpeech, stopBargeIn]);
  startBargeInRef.current = startBargeIn;

  const speakReply = useCallback(
    async (msgId: string, text: string) => {
      try {
        unlockAudio();
        stopActiveSpeech();
        coachLastLineRef.current = text;
        speakingIdRef.current = msgId;
        setSpeakingId(msgId);
        setSpokenIndex(-1);
        setBackupVoice(false);
        if (data.settings.voiceInterrupt && lastTurnVoiceRef.current) startBargeIn();
        await speakCoachSpeech(text, data.settings, selectedVoice.style, {
          isCue: false,
          onWord: (wordIndex) => setSpokenIndex(wordIndex),
          onProvider: (info) => setBackupVoice(isSpeechifyVoice(selectedVoice.id) && Boolean(info.provider && !info.provider.startsWith('Speechify'))),
          onEnd: () => {
            if (speakingIdRef.current === msgId) speakingIdRef.current = null;
            stopBargeIn();
            setSpeakingId((cur) => (cur === msgId ? null : cur));
            setSpokenIndex(-1);
          },
        });
      } catch (err) {
        stopBargeIn();
        setSpeakingId(null);
        setErrorMsg(err instanceof Error ? err.message : 'Voice playback unavailable.');
      }
    },
    [data.settings, selectedVoice, startBargeIn, stopBargeIn]
  );

  const sendMessage = useCallback(
    async (textToSend: string, attach?: { dataUrl: string; base64: string; mimeType: string } | null, viaVoice = false) => {
      lastTurnVoiceRef.current = viaVoice;
      const trimmed = textToSend.trim();
      // v3: a pending photo goes with the next message unless the caller says otherwise.
      const attachment = attach === undefined ? photo : attach;
      if ((!trimmed && !attachment) || busyRef.current) return;

      busyRef.current = true;
      setErrorMsg('');
      const userMsg: ChatMessage = { id: `u_${Date.now()}`, role: 'user', text: trimmed || '📷 Photo', photo: attachment?.dataUrl };
      const history = [...messagesRef.current, { ...userMsg, photo: undefined, text: trimmed || '(sent a photo)' }].filter((m) => !m.error).slice(-10);
      setMessages((prev) => [...prev, userMsg]);
      setInput('');
      setPhoto(null);

      // Fast zero-token local execution for clear instant logs (never for photos)
      const localCmd = attachment ? null : parseQuickLocalCommand(trimmed);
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
        } else if (localCmd.kind === 'booster') {
          applied = onExecuteActions([{ name: 'log_booster', args: { titleMatch: localCmd.titleMatch, done: true } }]);
        } else if (localCmd.kind === 'bed_escape') {
          const action =
            localCmd.mode === 'escape'
              ? 'open_mission'
              : localCmd.mode === 'in_bed'
              ? 'in_bed'
              : 'out_of_bed';
          applied = onExecuteActions([{ name: 'log_bed_escape', args: { action } }]);
        } else if (localCmd.kind === 'quit_craving') {
          applied = onExecuteActions([{ name: 'log_quit_craving', args: { habitMatch: localCmd.habitMatch, outcome: 'defeated' } }]);
        } else if (localCmd.kind === 'panic') {
          applied = onExecuteActions([{ name: 'open_panic_reset', args: {} }]);
        } else if (localCmd.kind === 'bedtime') {
          applied = onExecuteActions([{ name: 'set_bedtime', args: { time: localCmd.time } }]);
        } else if (localCmd.kind === 'wake') {
          applied = onExecuteActions([{ name: 'set_alarm', args: { time: localCmd.time, enabled: true } }]);
        } else if (localCmd.kind === 'music') {
          applied = onExecuteActions([{ name: localCmd.stop ? 'stop_music' : 'play_music', args: localCmd.stop ? {} : { scope: localCmd.scope, procedural: localCmd.procedural } }]);
        }
        const aiMsg: ChatMessage = {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: localCmd.reply,
          actions: applied,
          local: true,
        };
        setMessages((prev) => [...prev, aiMsg]);
        if (data.settings.autoSpeak) {
          speakReply(aiMsg.id, aiMsg.text).catch(() => {});
        }
        busyRef.current = false;
        return;
      }

      setTextThinking(true);
      // v5.5 stream-to-speak: every sentence is spoken the moment the model finishes it (Gemini
      // streams; providers that deliver the whole reply fall back to the pipelined path below).
      const feed = createSentenceFeed();
      const streamId = `a_${Date.now()}`;
      const live: { stream: StreamSpeech | null } = { stream: null };
      const canStream = data.settings.autoSpeak && ttsEngine !== 'local';
      const onDelta = canStream
        ? (partial: string) => {
            const shown = stripActions(partial);
            coachLastLineRef.current = shown;
            setMessages((prev) => upsertStream(prev, streamId, shown));
            for (const sentence of feed.push(partial)) {
              if (!live.stream) {
                live.stream = startStreamSpeech(data.settings, selectedVoice.style, {
                  onWord: (wordIndex) => setSpokenIndex(wordIndex),
                  onProvider: (info) => setBackupVoice(isSpeechifyVoice(selectedVoice.id) && Boolean(info.provider && !info.provider.startsWith('Speechify'))),
                  onStart: () => {
                    if (data.settings.voiceInterrupt && lastTurnVoiceRef.current) startBargeIn();
                  },
                  onEnd: () => {
                    stopBargeIn();
                    setSpeakingId((cur) => (cur === streamId ? null : cur));
                    setSpokenIndex(-1);
                  },
                });
                streamRef.current = live.stream;
                speakingIdRef.current = streamId;
                setSpeakingId(streamId);
                setSpokenIndex(-1);
                setBackupVoice(false);
              }
              live.stream.push(sentence);
            }
          }
        : undefined;
      try {
        const payload = await aiRequest<{ reply?: string; actions?: AgentAction[]; provider?: string }>(
          '/api/agent',
          {
            message: trimmed,
            imageBase64: attachment?.base64,
            mimeType: attachment?.mimeType,
            strictness: data.settings.strictness || 'normal',
            memory: memoryToText(data.agentMemory, 12),
            talkative,
            name: data.settings.name,
            timeText: formatTime12h(wall()),
            zone: currentZone(),
            timeRule: `The user sleeps ${formatHHMM12h(data.settings.bedTime)} → ${formatHHMM12h(data.settings.wakeTime)}. Right now it is ${formatTime12h(wall())}. Never suggest workouts, tasks, meals or any "do it now" action during those sleep hours — if it is night, tell them to sleep and schedule it for tomorrow after ${formatHHMM12h(data.settings.wakeTime)}. Judge every time you mention against the actual clock.`,
            weather: weather.tempC !== null ? `${weather.tempC}°C ${weather.condition}` : '',
            place: data.settings.placeMode,
            contextSummary: buildSnapshot(),
            history: history.filter((m) => !m.local).map((m) => ({ role: m.role, text: m.text })),
          },
          60000,
          { onDelta }
        );
        if (live.stream) {
          const rest = feed.flush();
          if (rest) live.stream.push(rest);
        }

        const applied =
          Array.isArray(payload.actions) && payload.actions.length > 0
            ? onExecuteActions(payload.actions)
            : [];

        const aiMsg: ChatMessage = {
          id: live.stream ? streamId : `a_${Date.now()}`,
          role: 'assistant',
          text: payload.reply || 'Done! Updated right inside Core.',
          actions: applied,
          provider: payload.provider,
        };
        setMessages((prev) => [...prev.filter((m) => m.id !== streamId), aiMsg]);

        if (live.stream) {
          // Everything the feed saw is already queued; wait for the voice to end so Voice Talk
          // re-arms only after the coach truly finished.
          await live.stream.finish();
        } else if (data.settings.autoSpeak && aiMsg.text) {
          await speakReply(aiMsg.id, aiMsg.text);
        }
      } catch (err) {
        stopStream();
        setMessages((prev) => [
          ...prev.filter((m) => m.id !== streamId),
          {
            id: `e_${Date.now()}`,
            role: 'assistant',
            text: err instanceof Error ? err.message : 'Something went wrong.',
            error: true,
          },
        ]);
      } finally {
        setTextThinking(false);
        busyRef.current = false;
      }
    },
    [buildSnapshot, data.settings, onExecuteActions, photo, selectedVoice, speakReply, startBargeIn, stopBargeIn, stopStream, talkative, ttsEngine, weather]
  );
  sendMessageRef.current = sendMessage;

  // v3: attach a photo (meal, proof, anything) — compressed locally, sent to a vision-capable provider.
  const pickPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await compressProofImage(file);
      const base64 = dataUrl.split(',')[1] || '';
      if (!base64) throw new Error('empty');
      setPhoto({ dataUrl, base64, mimeType: dataUrl.match(/^data:([^;]+);/)?.[1] || 'image/jpeg' });
    } catch {
      onToast?.('Could not read that photo — try another one.', 'warn');
    }
  };

  useEffect(() => {
    speakingIdRef.current = speakingId;
  }, [speakingId]);

  const toggleLiveVoice = () => {
    unlockAudio();
    setErrorMsg('');
    if (liveCoach.isLive) {
      liveCoach.disconnect();
    } else {
      stopActiveSpeech();
      liveCoach.connect(
        liveSystemInstruction,
        `Hey coach, give ${data.settings.name} a brief energized greeting and ask how I'm feeling right now.`
      );
    }
  };

  // v2 Voice Talk: continuous dictation → agent → spoken reply. Works on every provider.
  const stopVoiceTalk = useCallback(() => {
    voiceTalkOnRef.current = false;
    providerStopRef.current = true;
    if (watchdogRef.current) {
      window.clearTimeout(watchdogRef.current);
      watchdogRef.current = null;
    }
    speechRecoRef.current?.abort();
    speechRecoRef.current = null;
    setVoiceTalk(false);
    setHeardText('');
    setMicLevel(0);
  }, []);

  /** A transcript that is really the user's voice: not our own echo coming back. */
  const acceptTranscript = useCallback((text: string): boolean => {
    const said = text.trim();
    if (!said) return false;
    if (looksLikeEcho(said, coachLastLineRef.current, appAudioEndedAtMs())) {
      // Our own voice through the speaker — ignore and keep listening; this is the bug where
      // Voice Talk "thought the user always talked" and stopped after starting.
      return false;
    }
    emptyTurnsRef.current = 0;
    if (!busyRef.current) void sendMessage(said, undefined, true);
    return true;
  }, [sendMessage]);

  /** Re-arms the mic after the coach has finished speaking, so the conversation stays hands-free. */
  const rearmVoiceTalk = useCallback(() => {
    window.setTimeout(function rearm() {
      if (!voiceTalkOnRef.current) return;
      if (busyRef.current || speakingIdRef.current || isAppAudioPlaying() || !micSafeToOpen()) {
        window.setTimeout(rearm, 400);
        return;
      }
      // One-shot tap-to-talk does not re-arm; it stops cleanly after one exchange.
      if (oneShotRef.current) {
        stopVoiceTalk();
        return;
      }
      voiceTalkOnRef.current = false;
      startVoiceTalk();
    }, 350);
    // startVoiceTalk is defined below; the ref indirection keeps this stable
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** v5 engine 2 — record with the microphone and transcribe through the AI provider. */
  const startProviderListening = useCallback(() => {
    if (!canRecord()) {
      setVoiceTalkError('Voice Talk needs a microphone. Check the permission and try again.');
      stopVoiceTalk();
      return;
    }
    if (!hasSttProvider(getAiProfiles())) {
      setVoiceTalkError('This device has no working built-in speech engine. Add an AI key with speech-to-text (Gemini or Groq Whisper) in Settings → AI Providers and Core will transcribe your voice with it.');
      stopVoiceTalk();
      return;
    }
    voiceTalkOnRef.current = true;
    providerStopRef.current = false;
    setVoiceTalk(true);
    setHeardText('Listening… just speak, it stops when you pause.');
    void (async () => {
      // Never open the microphone while our own voice is still playing (echo) or within its tail.
      for (let i = 0; i < 50 && !micSafeToOpen(); i++) await new Promise((r) => setTimeout(r, 200));
      if (!voiceTalkOnRef.current) return;
      const rec = await recordUntil(() => providerStopRef.current, 30_000, {
        onLevel: (lvl) => setMicLevel(lvl),
        onSpeechStart: () => setHeardText('Listening…'),
        openDelayMs: 250,
      });
      setMicLevel(0);
      if (!voiceTalkOnRef.current || providerStopRef.current) return; // the user tapped stop
      if (!rec) {
        setVoiceTalkError('Could not access the microphone — allow the microphone for Core and try again.');
        stopVoiceTalk();
        return;
      }
      setHeardText('Transcribing…');
      const text = await transcribeWithProvider(rec);
      if (!voiceTalkOnRef.current) return;
      setHeardText('');
      if (text && acceptTranscript(text)) {
        rearmVoiceTalk();
      } else if (text) {
        // Our own echo came back — keep listening without burning a turn.
        if (voiceTalkOnRef.current) startProviderListening();
      } else if ((rec as { tooShort?: boolean }).tooShort || rec.durationMs < 2500) {
        emptyTurnsRef.current++;
        if (emptyTurnsRef.current >= 4 && !oneShotRef.current) {
          setVoiceTalkError('Voice Talk kept hearing its own voice. Tap the mic to restart it, or use Tap-to-talk.');
          stopVoiceTalk();
        } else if (voiceTalkOnRef.current) {
          startProviderListening();
        }
      } else {
        setVoiceTalkError('Nothing was heard. Speak a little louder, closer to the microphone.');
        stopVoiceTalk();
      }
    })();
  }, [rearmVoiceTalk, stopVoiceTalk]);

  const startVoiceTalk = useCallback(() => {
    const lang = data.settings.sttLanguage || 'en-US';
    const providerAvailable = hasSttProvider(getAiProfiles());
    let started = false;
    let gotResult = false;
    // Watchdog: on some Android WebViews the browser engine exists but never starts. If it has not
    // started within 2.5 s, switch to the AI-provider engine instead of silently switching off.
    watchdogRef.current = window.setTimeout(() => {
      if (started || !voiceTalkOnRef.current) return;
      speechRecoRef.current?.abort();
      speechRecoRef.current = null;
      if (providerAvailable || canRecord()) startProviderListening();
      else {
        setVoiceTalkError('The built-in speech engine did not start on this device. Add an AI key with speech-to-text in Settings → AI Providers.');
        stopVoiceTalk();
      }
    }, 2500);
    const session = listen(lang, {
      onStart: () => {
        started = true;
        if (watchdogRef.current) {
          window.clearTimeout(watchdogRef.current);
          watchdogRef.current = null;
        }
        setVoiceTalk(true);
        setHeardText('Listening…');
      },
      onInterim: (t) => setHeardText(t),
      onFinal: (said) => {
        gotResult = true;
        setHeardText('');
        if (said) {
          const accepted = acceptTranscript(said);
          if (!accepted) {
            emptyTurnsRef.current++;
            if (emptyTurnsRef.current >= 3 && !oneShotRef.current) {
              setVoiceTalkError('Voice Talk kept hearing its own voice. Tap the mic to restart it, or use Tap-to-talk.');
              stopVoiceTalk();
            }
          }
        }
      },
      onError: (msg) => setVoiceTalkError(msg),
      onEnd: () => {
        if (!voiceTalkOnRef.current) {
          setVoiceTalk(false);
          return;
        }
        // The engine gave up without ever starting or hearing anything → fall back to the provider.
        if (!started && !gotResult && (providerAvailable || canRecord())) {
          speechRecoRef.current = null;
          startProviderListening();
          return;
        }
        rearmVoiceTalk();
      },
    });
    if (!session) {
      if (watchdogRef.current) {
        window.clearTimeout(watchdogRef.current);
        watchdogRef.current = null;
      }
      startProviderListening();
      return;
    }
    speechRecoRef.current = session;
    voiceTalkOnRef.current = true;
  }, [data.settings.sttLanguage, rearmVoiceTalk, startProviderListening, stopVoiceTalk]);

  const toggleVoiceTalk = () => {
    unlockAudio();
    setErrorMsg('');
    setVoiceTalkError('');
    setHeardText('');
    emptyTurnsRef.current = 0;
    if (voiceTalk || voiceTalkOnRef.current) {
      stopVoiceTalk();
      return;
    }
    oneShotRef.current = false;
    bargeInRef.current?.abort();
    bargeInRef.current = null;
    setBargeIn(false);
    startVoiceTalk();
  };

  /** v5.3: Tap-to-talk — one exchange, no auto re-arm, no echo risk. The always-working fallback. */
  const tapToTalk = () => {
    unlockAudio();
    setErrorMsg('');
    setVoiceTalkError('');
    setHeardText('');
    emptyTurnsRef.current = 0;
    if (voiceTalk || voiceTalkOnRef.current) stopVoiceTalk();
    oneShotRef.current = true;
    startVoiceTalk();
  };

  useEffect(
    () => () => {
      voiceTalkOnRef.current = false;
      providerStopRef.current = true;
      if (watchdogRef.current) window.clearTimeout(watchdogRef.current);
      speechRecoRef.current?.abort();
    },
    []
  );

  useEffect(() => {
    return () => {
      stopActiveSpeech();
      liveCoach.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const orbLabel =
    voiceTalk
      ? 'Voice Talk — listening, speak naturally'
      : bargeIn
      ? 'Speaking — talk to interrupt'
      : liveCoach.status === 'connecting'
      ? 'Connecting live Gemini voice…'
      : liveCoach.status === 'speaking'
      ? 'Speaking — talk anytime to interrupt'
      : liveCoach.status === 'listening'
      ? 'Live mic active — speak naturally'
      : textThinking
      ? 'Coach thinking…'
      : speakingId
      ? 'Speaking reply…'
      : hasGeminiLive()
      ? 'Tap orb for Real-Time AI Voice'
      : 'Voice Talk works on any provider — add a Gemini key for live audio';
  const selectedVoiceSpec = voiceById(data.settings.voiceName);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono text-teal-600 dark:text-teal-400">
            Multi-provider agent · {configuredProfileCount()} API profile{configuredProfileCount() === 1 ? '' : 's'} · {hasAnyProvider('chat') ? 'ready' : 'not connected'}
          </p>
          <h1 className="mt-1 text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
            AI Voice Coach
          </h1>
          <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
            Talks, acts and rotates between your AI providers automatically. Replies speak in about half a second in a deep male voice; Voice Talk works on any provider.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start">
          {onUpdateSettings && (
            <select
              value={ttsEngine}
              onChange={(e) => onUpdateSettings({ ttsEngine: e.target.value as TTSEngine })}
              aria-label="Voice TTS Engine"
              className="h-10 px-3 rounded-xl border border-teal-500/40 bg-teal-50/70 dark:bg-teal-950/30 text-xs font-semibold text-teal-900 dark:text-teal-200"
            >
              <option value="gemini">AI Voice ({selectedVoiceSpec.label.split(' · ')[0]})</option>
              <option value="hybrid">Hybrid (Device Cues + AI Voice)</option>
              <option value="local">Device Voice (Phone Offline)</option>
            </select>
          )}

          {ttsEngine === 'local' && onUpdateSettings && localVoices.length > 0 ? (
            <select
              value={data.settings.localVoiceURI || ''}
              onChange={(e) => onUpdateSettings({ localVoiceURI: e.target.value })}
              aria-label="Phone male voice"
              className="h-10 px-3 max-w-[210px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#121820] text-xs font-medium"
            >
              <option value="">Auto Best Male Voice ({localVoices[0]?.name.slice(0, 18)})</option>
              {localVoices.map((lv) => (
                <option key={lv.voiceURI} value={lv.voiceURI}>
                  {lv.label}
                </option>
              ))}
            </select>
          ) : (
            <select
              value={data.settings.voiceName}
              onChange={(e) => onChangeVoice(e.target.value as VoiceName)}
              aria-label="Coach male voice"
              className="h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#121820] text-xs font-medium"
            >
              <optgroup label="Deep coach voice (Speechify)">
                {VOICES.filter((v) => isSpeechifyVoice(v.id)).map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Backup voice (Gemini)">
                {VOICES.filter((v) => !isSpeechifyVoice(v.id)).map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </optgroup>
            </select>
          )}

          {onToggleTalkative && (
            <button
              type="button"
              onClick={onToggleTalkative}
              className={`h-10 px-3.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 ${
                talkative
                  ? 'border-teal-600 bg-teal-50 text-teal-800 dark:bg-teal-950/40 dark:text-teal-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#121820]'
              }`}
              title="Switch between rich motivating dialogue or short crisp replies"
            >
              <MessageSquareText className="w-3.5 h-3.5" />
              {talkative ? 'Rich Talk' : 'Concise'}
            </button>
          )}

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

      {/* Main Split: Live Voice Orb Stage + Conversation */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: Real-Time Gemini Live Stage */}
        <section className="lg:col-span-5 bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-8 flex flex-col items-center justify-center text-center gap-5">
          <div className="relative h-56 w-56 flex items-center justify-center">
            <div
              className={`absolute inset-0 rounded-full transition-transform duration-150 ${
                liveCoach.status === 'speaking' || speakingId
                  ? 'bg-teal-500/20'
                  : liveCoach.status === 'listening'
                  ? 'bg-emerald-500/20'
                  : liveCoach.status === 'connecting' || textThinking
                  ? 'bg-amber-500/20'
                  : 'bg-slate-200/50 dark:bg-slate-800/40'
              }`}
              style={{
                transform: `scale(${liveCoach.isLive ? 1 + liveCoach.micLevel * 0.36 : speakingId ? 1.15 : bargeIn ? 1.05 : 0.96})`,
              }}
            />
            <button
              type="button"
              onClick={toggleLiveVoice}
              className={`relative h-36 w-36 rounded-full shadow-2xl flex flex-col items-center justify-center gap-2 text-white transition-all active:scale-95 ${
                speakingId || liveCoach.status === 'speaking'
                  ? 'bg-gradient-to-br from-teal-500 to-cyan-600'
                  : liveCoach.status === 'listening'
                  ? 'bg-gradient-to-br from-emerald-500 to-teal-600'
                  : liveCoach.status === 'connecting'
                  ? 'bg-gradient-to-br from-amber-500 to-orange-600 animate-pulse'
                  : 'bg-gradient-to-br from-slate-800 to-slate-900 dark:from-teal-500 dark:to-emerald-600 dark:text-slate-950'
              }`}
            >
              {speakingId && !liveCoach.isLive ? (
                <div className="flex items-end gap-1 h-8">
                  <span className="w-1.5 h-8 bg-white rounded-full animate-eq-1" />
                  <span className="w-1.5 h-8 bg-white rounded-full animate-eq-3" />
                  <span className="w-1.5 h-8 bg-white rounded-full animate-eq-2" />
                  <span className="w-1.5 h-8 bg-white rounded-full animate-eq-1" />
                </div>
              ) : liveCoach.status === 'speaking' ? (
                <div className="flex items-end gap-1 h-8">
                  <span className="w-1.5 h-8 bg-white rounded-full animate-eq-1" />
                  <span className="w-1.5 h-8 bg-white rounded-full animate-eq-2" />
                  <span className="w-1.5 h-8 bg-white rounded-full animate-eq-3" />
                  <span className="w-1.5 h-8 bg-white rounded-full animate-eq-2" />
                </div>
              ) : liveCoach.isLive ? (
                <Mic className="w-8 h-8" />
              ) : (
                <MicOff className="w-8 h-8 opacity-90" />
              )}
              <span className="text-[11px] font-semibold inline-flex items-center gap-1">
                {liveCoach.isLive ? (
                  <>
                    <Radio className="w-3 h-3 animate-pulse" /> Live ON
                  </>
                ) : (
                  'Start Live'
                )}
              </span>
            </button>
          </div>

          <div className="space-y-1">
            <p className="text-sm font-semibold text-slate-900 dark:text-white">{orbLabel}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs">
              {hasGeminiLive() ? 'Real-time Gemini voice channel. Interrupt anytime simply by speaking.' : 'Live audio needs a free Gemini key (Settings → AI Providers). Voice Talk and spoken replies work with every provider.'}
            </p>
          </div>

          {/* Real-time live stream captions */}
          {(liveCoach.liveUserText || liveCoach.liveModelText) && (
            <div className="w-full rounded-2xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200 dark:border-slate-800 p-3 text-left text-xs space-y-1.5">
              {liveCoach.liveUserText && (
                <p className="text-slate-500 dark:text-slate-400">
                  <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                    You:{' '}
                  </span>
                  {liveCoach.liveUserText}
                </p>
              )}
              {liveCoach.liveModelText && (
                <p className="text-teal-700 dark:text-teal-300 leading-relaxed">
                  <span className="font-mono font-semibold">Coach: </span>
                  {liveCoach.liveModelText}
                </p>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={toggleLiveVoice}
              disabled={!hasGeminiLive()}
              title={hasGeminiLive() ? 'Live Gemini audio' : 'Add a Gemini key in Settings → AI Providers for live audio'}
              className={`h-11 px-5 rounded-2xl text-xs font-semibold transition-colors disabled:opacity-40 ${
                liveCoach.isLive
                  ? 'bg-rose-600 text-white hover:bg-rose-700'
                  : 'bg-teal-600 text-white hover:bg-teal-700'
              }`}
            >
              {liveCoach.isLive ? 'End Live Voice' : 'Live Gemini Voice'}
            </button>
            <button
              type="button"
              onClick={toggleVoiceTalk}
              className={`h-11 px-5 rounded-2xl text-xs font-semibold inline-flex items-center gap-2 transition-colors ${
                voiceTalk ? 'bg-rose-600 text-white animate-pulse' : 'bg-slate-800 text-white dark:bg-teal-500 dark:text-slate-950'
              }`}
            >
              <Mic className="w-3.5 h-3.5" />
              {voiceTalk ? 'Stop Voice Talk' : 'Voice Talk'}
            </button>
            {/* v5.3: Tap-to-talk — one question, one answer, always safe from echo */}
            <button
              type="button"
              onClick={tapToTalk}
              className="h-11 px-5 rounded-2xl bg-slate-800 text-white dark:bg-teal-500 dark:text-slate-950 text-xs font-semibold inline-flex items-center gap-2"
            >
              <Mic className="w-3.5 h-3.5" />
              Tap-to-talk
            </button>
            {/* v5.4: interrupt a spoken reply by starting to speak (experimental) */}
            <button
              type="button"
              onClick={() => onUpdateSettings?.({ voiceInterrupt: !(data.settings.voiceInterrupt === true) })}
              aria-pressed={data.settings.voiceInterrupt === true}
              title="While a reply is playing, start speaking to interrupt the coach (the recognizer rejects Core's own voice)"
              className={`h-11 px-4 rounded-2xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${data.settings.voiceInterrupt === true ? 'border-teal-500 bg-teal-50 text-teal-800 dark:bg-teal-500/15 dark:text-teal-200' : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'}`}
            >
              <Zap className="w-3.5 h-3.5" />
              {data.settings.voiceInterrupt === true ? 'Interrupt: on' : 'Interrupt: off'}
            </button>
            {bargeIn && (
              <span className="inline-flex items-center gap-1 text-[11px] text-teal-700 dark:text-teal-300">
                <RefreshCw className="w-3 h-3 animate-spin" /> listening for you
              </span>
            )}
            {/* v5: speech language — Bangla, Hindi, English and more */}
            <select
              value={data.settings.sttLanguage || 'en-US'}
              onChange={(e) => onUpdateSettings?.({ sttLanguage: e.target.value })}
              aria-label="Spoken language"
              className="h-11 px-2.5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0D131B] text-xs max-w-[150px]"
            >
              {STT_LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
            </select>
            {onOpenCheckIn && (
              <button type="button" onClick={() => onOpenCheckIn(undefined)} className="h-11 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5">
                <CheckSquare className="w-3.5 h-3.5" /> Check in
              </button>
            )}
            {(liveCoach.status === 'speaking' || speakingId) && (
              <button
                type="button"
                onClick={stopAISpeech}
                className="h-11 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                Interrupt AI
              </button>
            )}
          </div>

          {(liveCoach.error || errorMsg || voiceTalkError) && (
            <p className="text-xs text-rose-600 dark:text-rose-400">
              {liveCoach.error || errorMsg || voiceTalkError}
            </p>
          )}
          {/* v5 live transcript — what Core hears while you speak */}
          {voiceTalk && (
            <div className="rounded-2xl border border-teal-200 dark:border-teal-500/30 bg-teal-50/70 dark:bg-teal-500/10 px-4 py-3 flex items-center gap-3" aria-live="polite">
              <span className="relative h-3 w-3 shrink-0">
                <span className="absolute inset-0 rounded-full bg-teal-500" />
                <span className="absolute -inset-1 rounded-full bg-teal-500/40 transition-transform" style={{ transform: `scale(${1 + micLevel * 1.6})` }} />
              </span>
              <p className="text-sm text-teal-900 dark:text-teal-100 min-w-0 flex-1 truncate">{heardText || 'Listening…'}</p>
            </div>
          )}
        </section>

        {/* Right: Conversation + Actions */}
        <section className="lg:col-span-7 bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 flex flex-col justify-between gap-4 min-h-[430px]">
          <div ref={listRef} onScroll={onListScroll} className="flex-1 overflow-y-auto max-h-[400px] pr-1">
            <div className="space-y-3.5">
            {messages.map((msg, i) => (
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
                  {msg.photo && <img src={msg.photo} alt="Attached photo" className="max-h-44 rounded-xl mb-2 border border-white/10" />}
                  {msg.role === 'assistant' && !msg.error && speakingId === msg.id && captionsOn ? (
                    <CaptionedText text={msg.text} spokenIndex={spokenIndex} />
                  ) : msg.role === 'assistant' && !msg.error && msg.streaming ? (
                    <p>{msg.text}<span className="inline-block w-1.5 h-3.5 align-[-2px] ml-0.5 bg-teal-500 animate-pulse" /></p>
                  ) : msg.role === 'assistant' && !msg.error && i === messages.length - 1 ? (
                    <TypedText text={msg.text} />
                  ) : (
                    <p>{msg.text}</p>
                  )}
                  {msg.role === 'assistant' && !msg.error && i === messages.length - 1 && speakingId === msg.id && backupVoice && (
                    <p className="mt-1 text-[10px] text-amber-600 dark:text-amber-400">Spoken with the Gemini backup voice — the primary voice is over its rate or monthly limit.</p>
                  )}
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
            </div>
          </div>

          <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
            {photo && (
              <div className="inline-flex items-center gap-2 rounded-xl bg-teal-50 dark:bg-teal-500/10 border border-teal-200 dark:border-teal-500/30 p-1.5 pr-2">
                <img src={photo.dataUrl} alt="Photo to send" className="h-12 w-12 rounded-lg object-cover" />
                <span className="text-[11px] text-teal-800 dark:text-teal-200">Photo ready — add a caption or just send</span>
                <button type="button" onClick={() => setPhoto(null)} aria-label="Remove photo" className="p-1 text-teal-700 dark:text-teal-300 hover:text-rose-500">×</button>
              </div>
            )}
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
              <button
                type="button"
                onClick={() => photoInputRef.current?.click()}
                aria-label="Attach a photo"
                title="Attach a photo (meal, proof, anything) — analysed by your vision AI"
                className={`h-12 w-12 rounded-2xl border flex items-center justify-center shrink-0 active:scale-95 transition ${photo ? 'border-teal-500 bg-teal-50 dark:bg-teal-500/15 text-teal-600' : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-300 hover:text-teal-600'}`}
              >
                <ImagePlus className="w-4 h-4" />
              </button>
              <input ref={photoInputRef} type="file" accept="image/*" capture="environment" onChange={(e) => void pickPhoto(e)} className="hidden" />
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask Coach to check stats, log food/workouts, or motivate me…"
                className="flex-1 min-w-0 h-12 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131B] text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/40"
              />
              <button
                type="submit"
                disabled={(!input.trim() && !photo) || textThinking}
                aria-label="Send"
                className="h-12 w-12 rounded-2xl bg-teal-600 text-white flex items-center justify-center hover:bg-teal-700 disabled:opacity-40 active:scale-95 transition"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        </section>
        {/* v3: what the coach knows */}
        {onRemember && onForget && <AgentMemoryPanel data={data} compact onRemember={onRemember} onForget={onForget} />}
      </div>
    </div>
  );
};

interface SpeechReco {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: unknown) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}
