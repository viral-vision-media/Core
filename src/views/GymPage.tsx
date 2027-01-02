import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AchievementsGrid } from '../components/v9/AchievementsGrid';
import { DEFAULT_VOICE_ID, isCoachVoice } from '../services/voices';
import {
  CheckCircle2,
  Clock,
  Dumbbell,
  Flame,
  Mic,
  MicOff,
  Minus,
  Pause,
  Play,
  Plus,
  Radio,
  RotateCcw,
  Send,
  SkipForward,
  Sparkles,
  Square,
  Timer,
  Trophy,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import {
  ExerciseAnimation,
  EXERCISES,
  ExerciseSpec,
} from '../components/ExerciseAnimation';
import { useCoach } from '../coach/CoachProvider';
import {
  CoreData,
  ProofCategory,
  TrainingDiscipline,
  TrainingSlot,
  UserSettings,
  WorkoutLogEntry,
} from '../types/core';
import {
  playReminderChime,
  playRepTick,
  playTone,
  speakCoachSpeech,
  stopActiveSpeech,
  primeRepCountVoice,
  speakRepCount,
  repMilestone,
} from '../utils/audio';
import { playSfx } from '../utils/sfx';
import { addDays, formatHHMM12h, formatTime12h, toDateKey } from '../utils/date';
import { parseQuickLocalCommand, parseWorkoutVoiceCommand } from '../utils/quickCommand';

import { Camera, History, Trash2, TrendingUp } from 'lucide-react';
import { compressProofImage } from '../utils/discipline';
import { aiRequest } from '../services/ai';
import { emit, on as busOn, onOrTakePending } from '../utils/appBus';
import { WorkoutPlanCard } from '../components/v3/WorkoutPlanCard';
import type { WorkoutPlan } from '../types/core';
import { playByRequest, playProcedural, playTrack, stopMusic, tracksForScope, useMusicPlayer, getMusicState } from '../utils/music';
import { assetUrl } from '../utils/assetUrl';
import { realNowMs, wall } from '../utils/clock';

interface GymPageProps {
  data: CoreData;
  onAddWorkoutMinutes: (dateKey: string, minutes: number, workoutType?: string) => void;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  onOpenTimers: () => void;
  onRecordOverload?: (exerciseId: string, stepBonus?: number, reset?: boolean) => void;
  onAddProof?: (
    dateKey: string,
    category: ProofCategory,
    dataUrl: string,
    note: string
  ) => string | void;
  onRecordWorkoutSetLog?: (entry: Omit<WorkoutLogEntry, 'id' | 'timestamp'>) => void;
  onDeleteWorkoutLog?: (id: string) => void;
  /** v3: AI workout plan */
  onSetWorkoutPlan?: (plan: WorkoutPlan | null) => void;
  onToast?: (text: string, kind?: 'info' | 'success' | 'warn') => void;
}

const DISCIPLINES: Array<{
  id: TrainingDiscipline;
  label: string;
  tagline: string;
}> = [
  { id: 'Calisthenics', label: 'Calisthenics', tagline: 'Push · Pull · Core' },
  { id: 'Home & Wall', label: 'Home & Wall', tagline: 'Incline · Decline · Wall Sit' },
  { id: 'Bed Workout', label: 'Bed Workout', tagline: 'Night & Wake Mobility' },
  { id: 'Yoga', label: 'Yoga', tagline: 'Vajrasana · Flow' },
  { id: 'Stretching', label: 'Stretching', tagline: 'Mobility · Release' },
  { id: 'Meditation', label: 'Meditation', tagline: 'Stillness · Focus' },
];

const GUIDED_FLOWS: Array<{
  id: string;
  label: string;
  slot: 'Morning' | 'Home' | 'Evening' | 'Bed';
  discipline: TrainingDiscipline;
  sequence: ExerciseSpec['id'][];
  meta: string;
}> = [
  {
    id: 'flow_home_push',
    label: 'Home Upper & Wall Burn',
    slot: 'Home',
    discipline: 'Home & Wall',
    sequence: ['incline_pushups', 'pushups', 'decline_pushups', 'wall_sit', 'split_squats'],
    meta: '5 moves · Incline, Decline & Wall Sit',
  },
  {
    id: 'flow_bed_night',
    label: 'Night Bed Mobility & Sleep',
    slot: 'Bed',
    discipline: 'Bed Workout',
    sequence: ['bed_bridge', 'bed_knee_chest', 'bed_happy_release', 'bed_chest_open'],
    meta: '4 moves · Do right on your bed',
  },
  {
    id: 'flow_morning',
    label: 'Morning Cardio Ignition',
    slot: 'Morning',
    discipline: 'Calisthenics',
    sequence: ['jumping_jacks', 'high_knees', 'burpees', 'climbers', 'squats'],
    meta: '5 moves · Full body wakeup',
  },
  {
    id: 'flow_evening',
    label: 'Evening Vajrasana & Calm',
    slot: 'Evening',
    discipline: 'Yoga',
    sequence: ['vajrasana', 'cobra', 'childs_pose', 'meditation'],
    meta: '4 holds · Posture & digestion',
  },
];

const DEFAULT_SCHEDULE: TrainingSlot[] = [
  { id: 'ts_morning', label: 'Morning', time: '06:30', discipline: 'Calisthenics', enabled: true },
  { id: 'ts_evening', label: 'Evening', time: '18:00', discipline: 'Home & Wall', enabled: true },
  { id: 'ts_night', label: 'Night', time: '21:45', discipline: 'Bed Workout', enabled: true },
];

const COACH_TTS_STYLE = 'Energetic, grounded, motivating male personal athletic trainer voice';

const GymMusicBar: React.FC<{ data: CoreData }> = ({ data }) => {
  const player = useMusicPlayer();
  const workoutTracks = tracksForScope(data.musicTracks, 'workout').filter((t) => t.scope === 'workout');
  const generalTracks = tracksForScope(data.musicTracks, 'workout').filter((t) => t.scope === 'general');
  const queue = [...workoutTracks, ...generalTracks];
  const playingEpic = player.source === 'procedural' && player.kind === 'epic';
  return (
    <div className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap items-center gap-2">
      <div className="mr-auto min-w-0">
        <p className="text-sm font-bold text-slate-900 dark:text-white">Workout music</p>
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          {player.source === 'none' ? 'Starts automatically with your first set.' : player.source === 'track' ? `Playing "${player.trackName}"` : 'Epic Drive procedural mix'}
          {queue.length === 0 ? ' · Upload tracks in Music → Workout.' : ''}
        </p>
      </div>
      <button type="button" onClick={() => (playingEpic ? stopMusic() : playProcedural('epic'))} className={`h-9 px-3 rounded-xl text-[11px] font-semibold transition ${playingEpic ? 'bg-teal-600 text-white' : 'bg-slate-900 text-white dark:bg-teal-500 dark:text-slate-950'}`}>
        {playingEpic ? 'Stop Epic Drive' : 'Epic Drive mix'}
      </button>
      {queue.slice(0, 4).map((t) => {
        const on = player.source === 'track' && player.trackId === t.id;
        return (
          <button key={t.id} type="button" onClick={() => void playTrack(t, queue)} className={`h-9 max-w-[150px] truncate px-2.5 rounded-xl border text-[11px] font-medium transition ${on ? 'border-teal-500 text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/40' : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'}`}>
            {t.name}
          </button>
        );
      })}
      {queue.length > 0 && (
        <button type="button" onClick={() => void playTrack(queue[0], queue)} className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-600 dark:text-slate-300">Play my tracks</button>
      )}
    </div>
  );
};


export const GymPage: React.FC<GymPageProps> = ({
  data,
  onAddWorkoutMinutes,
  onUpdateSettings,
  onOpenTimers,
  onRecordOverload,
  onAddProof,
  onRecordWorkoutSetLog,
  onDeleteWorkoutLog,
  onSetWorkoutPlan,
  onToast,
}) => {
  const [discipline, setDiscipline] = useState<TrainingDiscipline>('Calisthenics');
  const [selected, setSelected] = useState<ExerciseSpec>(EXERCISES[0]);
  const [flowQueue, setFlowQueue] = useState<ExerciseSpec['id'][]>([]);
  const [flowLabel, setFlowLabel] = useState<string | null>(null);
  const proofInputRef = useRef<HTMLInputElement | null>(null);
  const [proofSaved, setProofSaved] = useState(false);
  const [historyRange, setHistoryRange] = useState<'today' | '10d' | '30d' | '100d'>('10d');
  const [historyFilter, setHistoryFilter] = useState<'all' | 'pushups'>('all');

  // Challenge & rep state
  const [targetSets, setTargetSets] = useState(EXERCISES[0].defaultSets);
  const [targetReps, setTargetReps] = useState(
    EXERCISES[0].defaultReps + (data.exerciseOverload?.[EXERCISES[0].id]?.bonusReps || 0)
  );
  const [currentSet, setCurrentSet] = useState(1);
  const [speed, setSpeed] = useState<'slow' | 'normal' | 'fast'>('normal');
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [challengeState, setChallengeState] = useState<'idle' | 'active' | 'paused' | 'resting'>(
    'idle'
  );
  const [reps, setReps] = useState(0);
  const [holdSec, setHoldSec] = useState(0);
  const [restLeft, setRestLeft] = useState(0);
  // Wall-clock deadline so the rest timer keeps counting when Android throttles timers in the background.
  const restEndsAtRef = useRef(0);
  const targetRepsRef = useRef(1);
  targetRepsRef.current = targetReps;
  const startRest = useCallback((seconds: number) => {
    restEndsAtRef.current = realNowMs() + seconds * 1000;
    setRestLeft(seconds);
    setChallengeState('resting');
  }, []);
  const addRest = useCallback((seconds: number) => {
    const base = Math.max(realNowMs(), restEndsAtRef.current || realNowMs());
    restEndsAtRef.current = base + seconds * 1000;
    setRestLeft((r) => r + seconds);
  }, []);
  const [popKey, setPopKey] = useState(0);
  const [coachBanner, setCoachBanner] = useState<string>(
    'Choose a move or launch Live AI Trainer for real-time voice motivation.'
  );

  // Stop-Time (Live Workout Stopwatch with Laps)
  const [swRunning, setSwRunning] = useState(false);
  const [swMs, setSwMs] = useState(0);
  const [swStartRefMs, setSwStartRefMs] = useState<number | null>(null);
  const [swLaps, setSwLaps] = useState<number[]>([]);

  // Text command bar & daily set log
  const [quickCmd, setQuickCmd] = useState('');
  const todayKey = toDateKey();
  const [log, setLog] = useState<
    Array<{ id: string; name: string; amount: number; unit: string; cal: number; at: string }>
  >(() => {
    try {
      const raw = localStorage.getItem(`core_gym_sets_${toDateKey()}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // Ignore storage error
    }
    return [];
  });

  useEffect(() => {
    try {
      localStorage.setItem(`core_gym_sets_${todayKey}`, JSON.stringify(log));
    } catch {
      // Ignore
    }
  }, [log, todayKey]);

  const [prs, setPrs] = useState<Record<string, number>>(() => {
    try {
      const raw = localStorage.getItem('core_gym_prs_v1');
      if (raw) return JSON.parse(raw) as Record<string, number>;
    } catch {
      // Ignore
    }
    return {};
  });
  const [newPrFlash, setNewPrFlash] = useState(false);
  const tapTimesRef = useRef<number[]>([]);
  const [repsPerMin, setRepsPerMin] = useState(0);
  const [combo, setCombo] = useState(0);

  useEffect(() => {
    try {
      localStorage.setItem('core_gym_prs_v1', JSON.stringify(prs));
    } catch {
      // Ignore
    }
  }, [prs]);

  const recordTapTempo = useCallback((delta = 1) => {
    const now = realNowMs();
    const recent = [...tapTimesRef.current.filter((t) => now - t < 15000), now];
    tapTimesRef.current = recent;
    if (recent.length >= 2) {
      const spanMin = Math.max(0.05, (now - recent[0]) / 60000);
      setRepsPerMin(Math.min(180, Math.round((recent.length - 1) / spanMin)));
    }
    setCombo((c) => c + delta);
  }, []);

  const sessionVolume = useMemo(() => {
    return log.reduce(
      (acc, item) => {
        if (item.unit === 'reps') acc.reps += item.amount;
        else acc.sec += item.amount;
        return acc;
      },
      { reps: 0, sec: 0 }
    );
  }, [log]);

  const coachTickRef = useRef<number | null>(null);
  const repsRef = useRef(0);
  const holdRef = useRef(0);
  const setRef = useRef(1);
  const stateRef = useRef(challengeState);

  useEffect(() => {
    repsRef.current = reps;
  }, [reps]);
  useEffect(() => {
    holdRef.current = holdSec;
  }, [holdSec]);
  useEffect(() => {
    setRef.current = currentSet;
  }, [currentSet]);
  useEffect(() => {
    stateRef.current = challengeState;
  }, [challengeState]);

  // v6: the Gym shares the ONE always-on Live session (CoachProvider) — starting the trainer here no
  // longer opens a second WebSocket that fights the Coach page, and it survives leaving the Gym.
  const coach = useCoach();
  const { addModelTranscriptListener, addUserTranscriptListener, sendLiveCue } = coach;
  const liveTrainer = useMemo(() => ({ isLive: coach.isLive, sendTextCue: sendLiveCue }), [coach.isLive, sendLiveCue]);
  useEffect(
    () =>
      addModelTranscriptListener((chunk) => {
        setCoachBanner((prev) => {
          const next = `${prev.length > 90 ? '' : `${prev} `}${chunk}`.trim();
          return next.slice(-160);
        });
      }),
    [addModelTranscriptListener]
  );
  // Voice commands ("pause", "rest two minutes", "finish set", "20") read the latest callbacks
  // through a ref so the subscription is registered exactly once.
  const workoutCmdRef = useRef<(chunk: string) => void>(() => undefined);
  workoutCmdRef.current = (chunk) => {
    const cmd = parseWorkoutVoiceCommand(chunk);
    if (cmd?.type === 'pause') pauseChallenge(false);
    else if (cmd?.type === 'rest_two_min') pauseChallenge(true);
    else if (cmd?.type === 'resume') startOrResumeChallenge();
    else if (cmd?.type === 'finish_set') saveSet(true);
    else if (cmd?.type === 'set_count' && cmd.value) startOrResumeChallenge(cmd.value);
  };
  useEffect(() => addUserTranscriptListener((chunk) => workoutCmdRef.current(chunk)), [addUserTranscriptListener]);

  // v5: the AI voice counts your reps. Numbers 1–40 are generated once per session in the
  // background so the count is instant from the first tap; motivation is generated live at milestones.
  useEffect(() => {
    if (!voiceEnabled || (data.settings.ttsEngine || 'gemini') === 'local') return;
    void primeRepCountVoice(20, isCoachVoice(data.settings.voiceName) ? data.settings.voiceName : DEFAULT_VOICE_ID);
  }, [data.settings.ttsEngine, data.settings.voiceName, voiceEnabled]);

  const schedule = useMemo(
    () => (data.settings.trainingSchedule?.length ? data.settings.trainingSchedule : DEFAULT_SCHEDULE),
    [data.settings.trainingSchedule]
  );

  // Speak via lightweight local phone male TTS or Hybrid/Gemini TTS (or Live trainer when active)
  const speakRealAI = useCallback(
    async (line: string) => {
      setCoachBanner(line);
      if (!voiceEnabled) return;
      if (liveTrainer.isLive) {
        liveTrainer.sendTextCue(`Trainer update: ${line}. React briefly with real motivation.`);
        return;
      }
      speakCoachSpeech(line, data.settings, COACH_TTS_STYLE, { isCue: true }).catch(() => {});
    },
    [data.settings, liveTrainer, voiceEnabled]
  );

  // Request contextual coaching line & speak via selected phone TTS engine
  const speakDynamicMotivation = useCallback(
    async (event: string, currentVal: number) => {
      try {
        const json = await aiRequest<{ text?: string }>('/api/voice/workout-line', {
          name: data.settings.name,
          exercise: selected.name,
          discipline: selected.category,
          event,
          setNum: setRef.current,
          totalSets: targetSets,
          current: currentVal,
          target: targetReps,
          unit: selected.unit,
        });
        const text = json.text?.trim();
        if (text) {
          setCoachBanner(text);
          if (voiceEnabled && !liveTrainer.isLive) {
            speakCoachSpeech(text, data.settings, COACH_TTS_STYLE, { isCue: false }).catch(() => {});
          }
        }
      } catch {
        // Silent fallback
      }
    },
    [data.settings, liveTrainer.isLive, selected.category, selected.name, selected.unit, targetReps, targetSets, voiceEnabled]
  );

  const clearCoachLoop = useCallback(() => {
    if (coachTickRef.current !== null) {
      window.clearInterval(coachTickRef.current);
      coachTickRef.current = null;
    }
  }, []);

  const pickExercise = useCallback(
    (ex: ExerciseSpec, keepFlow = false) => {
      clearCoachLoop();
      stopActiveSpeech();
      setSelected(ex);
      setDiscipline(ex.category);
      const bonus = data.exerciseOverload?.[ex.id]?.bonusReps || 0;
      setTargetSets(ex.defaultSets);
      setTargetReps(ex.defaultReps + bonus);
      setCurrentSet(1);
      setReps(0);
      setHoldSec(0);
      setChallengeState('idle');
      setRestLeft(0);
      restEndsAtRef.current = 0;
      setCombo(0);
      setRepsPerMin(0);
      tapTimesRef.current = [];
      if (!keepFlow) {
        setFlowQueue([]);
        setFlowLabel(null);
      }
      setCoachBanner(
        `Ready: ${ex.name} — ${ex.defaultSets} sets × ${ex.defaultReps + bonus} ${ex.unit}${
          bonus > 0 ? ` (+${bonus} overload)` : ''
        }. Tap Start AI Coach or Live Mic.`
      );
      if (liveTrainer.isLive) {
        liveTrainer.sendTextCue(
          `User switched to ${ex.name} (${ex.category}). Target ${ex.defaultSets} sets of ${ex.defaultReps + bonus} ${ex.unit}. Give a brief 1-sentence cue.`
        );
      }
    },
    [clearCoachLoop, data.exerciseOverload, liveTrainer]
  );

  // v2: the agent's start_workout tool launches a specific exercise here.
  useEffect(() => {
    const off = onOrTakePending('gymLaunch', ({ exerciseId, sets, reps, autoStart }) => {
      const ex = exerciseId ? EXERCISES.find((e) => e.id === (exerciseId as ExerciseSpec['id'])) : undefined;
      if (ex) {
        pickExercise(ex);
        if (sets) setTargetSets(sets);
        if (reps) setTargetReps(reps);
      }
      setCoachBanner(ex ? `Coach launched ${ex.name}.` : 'Coach opened the studio.');
      // v9: "Start Workout Coach" on Home really starts the live trainer.
      if (autoStart) window.setTimeout(() => toggleLiveTrainerRef.current(), 500);
    });
    return off;
  }, [pickExercise]);

  const saveSet = useCallback(
    (advanceNext = false) => {
      clearCoachLoop();
      const amount = selected.unit === 'sec' ? holdRef.current : repsRef.current;
      // Never log a "phantom" set: Save with nothing done (e.g. during rest) is ignored.
      if (amount <= 0) {
        setCoachBanner('Nothing to save yet — do the reps first, then save the set.');
        return;
      }
      const loggedAmount = amount;
      const estMin =
        selected.unit === 'sec'
          ? Math.max(1, Math.round(loggedAmount / 60))
          : Math.max(2, Math.round(loggedAmount / 10));

      setLog((prev) => [
        {
          id: `${realNowMs()}`,
          name: selected.name,
          amount: loggedAmount,
          unit: selected.unit,
          cal: selected.caloriesPerSet,
          at: formatTime12h(wall()),
        },
        ...prev,
      ]);
      onAddWorkoutMinutes(todayKey, estMin, selected.name);
      onRecordWorkoutSetLog?.({
        date: todayKey,
        exerciseId: selected.id,
        exerciseName: selected.name,
        category: selected.category,
        amount: loggedAmount,
        unit: selected.unit,
        sets: setRef.current,
        calories: selected.caloriesPerSet,
      });
      if (loggedAmount > (prs[selected.id] || 0)) {
        setPrs((prev) => ({ ...prev, [selected.id]: loggedAmount }));
        setNewPrFlash(true);
        window.setTimeout(() => setNewPrFlash(false), 3200);
      }
      setCombo(0);
      if (data.settings.soundAlerts) playTone(740, 0.24, 0.06);

      const queueIdx = flowQueue.indexOf(selected.id);
      const hasNextInFlow = queueIdx >= 0 && queueIdx < flowQueue.length - 1;
      const allSetsDone = setRef.current >= targetSets;

      if (allSetsDone) {
        // Progressive overload is earned by completing every set — in a flow or not.
        const stepBonus = selected.unit === 'sec' ? 5 : 1;
        onRecordOverload?.(selected.id, stepBonus, false);

        // Only a fully completed exercise moves the flow forward (a single saved set must not skip moves).
        if (hasNextInFlow) {
          const nextSpec = EXERCISES.find((e) => e.id === flowQueue[queueIdx + 1]);
          if (nextSpec) {
            pickExercise(nextSpec, true);
            speakRealAI(`All sets of ${selected.name} locked! Next move is ${nextSpec.name}.`);
            return;
          }
        }
        setTargetReps((prev) => prev + stepBonus);
        setReps(0);
        setHoldSec(0);
        setCurrentSet(1);
        setChallengeState('idle');
        setRestLeft(0);
        restEndsAtRef.current = 0;
        speakRealAI(`All sets complete! Progressive overload leveled up plus ${stepBonus} ${selected.unit} for next time.`);
        speakDynamicMotivation('completed all sets cleanly and leveled up target', loggedAmount);
        return;
      }

      setReps(0);
      setHoldSec(0);
      setCurrentSet((s) => s + 1);
      setChallengeState('resting');
      startRest(60);
      speakDynamicMotivation(`finished set ${setRef.current}, now resting 60 seconds`, loggedAmount);
    },
    [
      clearCoachLoop,
      data.settings.soundAlerts,
      flowQueue,
      onAddWorkoutMinutes,
      onRecordOverload,
      onRecordWorkoutSetLog,
      pickExercise,
      prs,
      selected,
      speakDynamicMotivation,
      speakRealAI,
      targetReps,
      targetSets,
      todayKey,
    ]
  );

  // Start / Resume Live AI-Guided Set (Tactile Rep Ticks + Gemini Voice Cues — ZERO Robotic Browser Speech)
  const startOrResumeChallenge = useCallback(
    (startFrom?: number) => {
      clearCoachLoop();
      if (typeof startFrom === 'number') {
        if (selected.unit === 'sec') setHoldSec(startFrom);
        else setReps(startFrom);
      }

      const startingValue =
        typeof startFrom === 'number'
          ? startFrom
          : selected.unit === 'sec'
          ? holdRef.current
          : repsRef.current;

      setChallengeState('active');
      setRestLeft(0);
      // v2: start workout-scope music with the first set (uploaded track, else the Epic Drive mix).
      if (data.settings.autoWorkoutMusic !== false && getMusicState().source === 'none') {
        playByRequest({ scope: 'workout' }, data.musicTracks);
      }
      speakRealAI('Locked in. Go!');
      if (startingValue === 0) {
        speakDynamicMotivation('starting set now', 0);
      }

      const paceMs =
        selected.unit === 'sec'
          ? 1000
          : speed === 'slow'
          ? 2700
          : speed === 'fast'
          ? 1450
          : 2050;

      coachTickRef.current = window.setInterval(() => {
        if (stateRef.current !== 'active') return;
        if (selected.unit === 'sec') {
          const next = holdRef.current + 1;
          holdRef.current = next;
          setHoldSec(next);
          if (next % 10 === 0 || targetRepsRef.current - next <= 3) {
            if (data.settings.soundAlerts) playRepTick(targetRepsRef.current - next <= 3);
          }
          if (next === targetRepsRef.current) {
            saveSet(false);
          } else if (next === Math.floor(targetRepsRef.current / 2)) {
            speakRealAI('Halfway there! Keep driving!');
          } else if (next === targetRepsRef.current - 5) {
            speakRealAI('Last three! Finish strong!');
          }
        } else {
          const next = repsRef.current + 1;
          repsRef.current = next;
          setReps(next);
          setPopKey((k) => k + 1);
          const remaining = targetRepsRef.current - next;
          if (data.settings.soundAlerts) playRepTick(remaining <= 3);

          if (next >= targetRepsRef.current) {
            saveSet(false);
          } else if (next === Math.ceil(targetRepsRef.current / 2)) {
            speakRealAI('Halfway there! Keep driving!');
          } else if (targetRepsRef.current - next === 3) {
            speakRealAI('Last three! Finish strong!');
          } else if (liveTrainer.isLive && next % 5 === 0) {
            liveTrainer.sendTextCue(`Rep ${next} of ${targetRepsRef.current} done on ${selected.name}. Shout a brief 4-word push.`);
          }
        }
      }, paceMs);
    },
    [
      clearCoachLoop,
      data.settings.soundAlerts,
      liveTrainer,
      saveSet,
      selected.name,
      selected.unit,
      speakDynamicMotivation,
      speakRealAI,
      speed,
      targetReps,
    ]
  );

  const pauseChallenge = useCallback(
    (offerTwoMinRest = false) => {
      clearCoachLoop();
      if (offerTwoMinRest) {
        setChallengeState('resting');
        startRest(120);
        speakDynamicMotivation('requested a 2-minute breather without quitting', repsRef.current);
      } else {
        setChallengeState('paused');
        const cur = selected.unit === 'sec' ? holdRef.current : repsRef.current;
        speakDynamicMotivation(`paused briefly at ${cur}`, cur);
      }
    },
    [clearCoachLoop, selected.unit, speakDynamicMotivation]
  );

  // Rest countdown ticker (deadline-based — survives background throttling) with 3-2-1 beeps + GO
  const lastBeepedSecRef = useRef(-1);
  useEffect(() => {
    if (challengeState !== 'resting') {
      lastBeepedSecRef.current = -1;
      return;
    }
    const id = window.setInterval(() => {
      setRestLeft((prev) => {
        const next = Math.max(0, Math.ceil((restEndsAtRef.current - realNowMs()) / 1000));
        if (next !== prev && next <= 3 && next > 0 && next !== lastBeepedSecRef.current) {
          lastBeepedSecRef.current = next;
          if (data.settings.soundAlerts) playSfx('countdown');
        }
        return next;
      });
    }, 250);
    return () => window.clearInterval(id);
  }, [challengeState, data.settings.soundAlerts]);

  useEffect(() => {
    if (challengeState === 'resting' && restLeft === 0) {
      if (data.settings.soundAlerts) {
        playSfx('repPr');
        playSfx('complete', 150);
      }
      setChallengeState('idle');
      speakRealAI('Rest over. Get back in position.');
    }
  }, [challengeState, data.settings.soundAlerts, restLeft, speakRealAI]);

  // Drift-proof Stop-Time Stopwatch Ticker
  useEffect(() => {
    if (!swRunning || swStartRefMs === null) return;
    const id = window.setInterval(() => {
      setSwMs(realNowMs() - swStartRefMs);
    }, 50);
    return () => window.clearInterval(id);
  }, [swRunning, swStartRefMs]);

  const toggleStopwatch = () => {
    if (swRunning) {
      setSwRunning(false);
    } else {
      setSwStartRefMs(realNowMs() - swMs);
      setSwRunning(true);
    }
  };

  const resetStopwatch = () => {
    setSwRunning(false);
    setSwStartRefMs(null);
    setSwMs(0);
    setSwLaps([]);
  };

  const logStopwatchToSession = () => {
    const secs = Math.max(1, Math.round(swMs / 1000));
    const mins = Math.max(1, Math.round(secs / 60));
    setLog((prev) => [
      {
        id: `${realNowMs()}`,
        name: `${selected.name} (Timed)`,
        amount: secs,
        unit: 'sec',
        cal: Math.max(4, Math.round(secs / 6)),
        at: formatTime12h(wall()),
      },
      ...prev,
    ]);
    onAddWorkoutMinutes(todayKey, mins, selected.name);
    onRecordWorkoutSetLog?.({
      date: todayKey,
      exerciseId: selected.id,
      exerciseName: `${selected.name} (Timed)`,
      category: selected.category,
      amount: secs,
      unit: 'sec',
      sets: 1,
      calories: Math.max(4, Math.round(secs / 6)),
    });
    speakRealAI(`Logged ${secs} seconds on stop timer. Strong work.`);
    resetStopwatch();
  };

  const formatSw = (ms: number) => {
    const totalSec = Math.floor(ms / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    const cs = Math.floor((ms % 1000) / 10);
    return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
  };

  const toggleLiveTrainer = () => {
    if (coach.isLive) {
      coach.stopLive();
      return;
    }
    const sysInstruction = [
      `The user is mid-workout in the Core Gym. Discipline: ${selected.category}. Exercise: ${selected.name} (${selected.muscle}).`,
      `Target: ${targetSets} sets of ${targetReps} ${selected.unit}.`,
      selected.category === 'Bed Workout'
        ? 'Speak calmly, soothingly, and help them unwind, breathe, and decompress tension right on bed.'
        : 'Speak with crisp athletic energy, real human warmth, form tips, breathing rhythm reminders, and fierce motivation. Keep turns punchy (1-3 sentences) so you feel responsive mid-set.',
    ].join(' ');

    coach.startLive({
      id: 'workout',
      instruction: sysInstruction,
    });
  };
  const toggleLiveTrainerRef = useRef(toggleLiveTrainer);
  toggleLiveTrainerRef.current = toggleLiveTrainer;

  const handleQuickCmdSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = quickCmd.trim();
    if (!raw) return;
    setQuickCmd('');

    // Rep logging phrases ("I gave 20 pushups") must win over the AI-paced set counter.
    const qCmd = parseQuickLocalCommand(raw);
    const wCmd = qCmd ? null : parseWorkoutVoiceCommand(raw);
    if (wCmd?.type === 'rest_two_min') return pauseChallenge(true);
    if (wCmd?.type === 'pause') return pauseChallenge(false);
    if (wCmd?.type === 'resume') return startOrResumeChallenge();
    if (wCmd?.type === 'finish_set') return saveSet(true);
    if (wCmd?.type === 'set_count') return startOrResumeChallenge(wCmd.value);

    if (qCmd?.kind === 'workout_reps') {
      setLog((prev) => [
        {
          id: `${realNowMs()}`,
          name: qCmd.exercise.name,
          amount: qCmd.count,
          unit: qCmd.exercise.unit,
          cal: qCmd.exercise.caloriesPerSet,
          at: formatTime12h(wall()),
        },
        ...prev,
      ]);
      onAddWorkoutMinutes(todayKey, qCmd.estimatedMinutes, qCmd.exercise.name);
      onRecordWorkoutSetLog?.({
        date: todayKey,
        exerciseId: qCmd.exercise.id,
        exerciseName: qCmd.exercise.name,
        category: qCmd.exercise.category,
        amount: qCmd.count,
        unit: qCmd.exercise.unit,
        sets: 1,
        calories: qCmd.exercise.caloriesPerSet,
      });
      speakRealAI(qCmd.reply);
      return;
    }

    if (liveTrainer.isLive) {
      liveTrainer.sendTextCue(raw);
    } else {
      speakDynamicMotivation(raw, repsRef.current);
    }
  };

  useEffect(() => {
    return () => {
      clearCoachLoop();
      stopActiveSpeech();
    };
  }, [clearCoachLoop]);

  const launchFlow = (flow: (typeof GUIDED_FLOWS)[number]) => {
    const first = EXERCISES.find((e) => e.id === flow.sequence[0]);
    if (!first) return;
    setFlowQueue(flow.sequence);
    setFlowLabel(flow.label);
    pickExercise(first, true);
    speakRealAI(`${flow.label} ready. First up: ${first.name}.`);
  };

  const updateSlot = (id: string, patch: Partial<TrainingSlot>) => {
    const next = schedule.map((s) => (s.id === id ? { ...s, ...patch } : s));
    onUpdateSettings({ trainingSchedule: next });
  };

  const visibleExercises = useMemo(
    () => EXERCISES.filter((e) => e.category === discipline),
    [discipline]
  );

  const persistentLogs = useMemo(() => data.workoutLogs || [], [data.workoutLogs]);
  const isPushUpLog = useCallback((w: WorkoutLogEntry) => {
    const id = String(w.exerciseId || '').toLowerCase();
    const nm = String(w.exerciseName || '').toLowerCase();
    return (
      id === 'pushups' ||
      id === 'incline_pushups' ||
      id === 'decline_pushups' ||
      nm.includes('push-up') ||
      nm.includes('push up') ||
      nm.includes('pushup')
    );
  }, []);

  const tenDayStats = useMemo(() => {
    const tenDaysAgoKey = addDays(todayKey, -10);
    const pushupsToday = persistentLogs
      .filter((w) => w.date === todayKey && isPushUpLog(w))
      .reduce((s, w) => s + w.amount, 0);
    const pushups10DaysAgo = persistentLogs
      .filter((w) => w.date === tenDaysAgoKey && isPushUpLog(w))
      .reduce((s, w) => s + w.amount, 0);
    const total10dReps = persistentLogs
      .filter((w) => w.date >= tenDaysAgoKey && w.unit === 'reps')
      .reduce((s, w) => s + w.amount, 0);
    const totalSets100d = persistentLogs.filter((w) => w.date >= addDays(todayKey, -100)).length;
    return {
      pushupsToday,
      pushups10DaysAgo,
      pushupDelta: pushupsToday - pushups10DaysAgo,
      total10dReps,
      totalSets100d,
    };
  }, [isPushUpLog, persistentLogs, todayKey]);

  const filteredPersistentLogs = useMemo(() => {
    const cutoff =
      historyRange === 'today'
        ? todayKey
        : historyRange === '10d'
        ? addDays(todayKey, -10)
        : historyRange === '30d'
        ? addDays(todayKey, -30)
        : addDays(todayKey, -100);
    return persistentLogs.filter((w) => {
      if (w.date < cutoff) return false;
      if (historyFilter === 'pushups' && !isPushUpLog(w)) return false;
      return true;
    });
  }, [historyFilter, historyRange, isPushUpLog, persistentLogs, todayKey]);

  const totalCalories = log.reduce((acc, l) => acc + l.cal, 0);
  const currentValue = selected.unit === 'sec' ? holdSec : reps;
  const pct = Math.min(100, Math.round((currentValue / Math.max(1, targetReps)) * 100));

  return (
    <div className="space-y-6 sm:space-y-7">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono text-emerald-600 dark:text-emerald-400">
            Real-Time Gemini AI Training Studio
          </p>
          <h1 className="mt-1 text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
            Train, Bed & Wall Studio
          </h1>
          <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
            {EXERCISES.length} home, wall, calisthenics, yoga & bed exercises with Live AI Voice coaching & Stop-Time.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start">
          <button
            type="button"
            onClick={toggleLiveTrainer}
            className={`inline-flex items-center gap-2 px-4 h-11 rounded-2xl text-xs font-bold transition-all active:scale-95 ${
              liveTrainer.isLive
                ? 'bg-rose-600 text-white shadow-lg shadow-rose-600/25'
                : 'bg-teal-600 hover:bg-teal-500 text-white shadow-md shadow-teal-600/20'
            }`}
          >
            <Radio className={`w-4 h-4 ${liveTrainer.isLive ? 'animate-pulse' : ''}`} />
            {coach.liveStatus === 'connecting'
              ? 'Connecting AI…'
              : liveTrainer.isLive
              ? 'Live AI Trainer ON'
              : 'Live AI Trainer'}
          </button>
          <button
            type="button"
            onClick={onOpenTimers}
            className="inline-flex items-center gap-2 px-4 h-11 rounded-2xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 text-xs font-semibold hover:border-amber-500/60"
          >
            <Timer className="w-4 h-4 text-amber-500" />
            HIIT Timers
          </button>
        </div>
      </div>

      {/* v3: AI 7-day workout plan */}
      {onSetWorkoutPlan && onToast && <WorkoutPlanCard data={data} onSetPlan={onSetWorkoutPlan} onToast={onToast} onStart={(exerciseId, sets, reps) => emit('gymLaunch', { exerciseId, sets, reps })} />}

      {/* v9: achievements — push harder, cross the limits */}
      <AchievementsGrid data={data} onToast={onToast} />

      {/* 6 DISCIPLINE TABS */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {DISCIPLINES.map((d) => {
          const active = discipline === d.id;
          const count = EXERCISES.filter((e) => e.category === d.id).length;
          return (
            <button
              key={d.id}
              type="button"
              onClick={() => {
                if (d.id === discipline) return; // tapping the active tab must not wipe the current set
                setDiscipline(d.id);
                const first = EXERCISES.find((e) => e.category === d.id);
                if (first && first.id !== selected.id) pickExercise(first);
              }}
              className={`text-left rounded-2xl p-3.5 border transition-all active:scale-[0.98] ${
                active
                  ? 'bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 border-slate-900 dark:border-teal-400 shadow-lg'
                  : 'bg-white dark:bg-[#121820] border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 hover:border-teal-500/50'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs sm:text-sm font-bold truncate">{d.label}</span>
                <span
                  className={`text-[10px] font-mono px-1.5 py-0.5 rounded-md ${
                    active
                      ? 'bg-white/15 dark:bg-slate-950/15'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {count}
                </span>
              </div>
              <p
                className={`mt-1 text-[10px] truncate ${
                  active ? 'opacity-85' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {d.tagline}
              </p>
            </button>
          );
        })}
      </div>

      {/* 4 Guided Daily Flows (Home Push/Wall, Night Bed, Morning Cardio, Evening Yoga) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {GUIDED_FLOWS.map((flow) => (
          <button
            key={flow.id}
            type="button"
            onClick={() => launchFlow(flow)}
            className={`text-left rounded-2xl p-4 border transition-all flex items-center justify-between gap-3 ${
              flowLabel === flow.label
                ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-500'
                : 'bg-white dark:bg-[#121820] border-slate-200 dark:border-slate-800 hover:border-teal-500/60'
            }`}
          >
            <div className="min-w-0">
              <p className="text-[10px] font-mono uppercase tracking-wider text-teal-600 dark:text-teal-400">
                {flow.slot} Flow
              </p>
              <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                {flow.label}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{flow.meta}</p>
            </div>
            <span className="h-9 w-9 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 flex items-center justify-center shrink-0">
              <Play className="w-4 h-4 ml-0.5" />
            </span>
          </button>
        ))}
      </div>

      {/* Main Stage: Animation + AI Voice Trainer + Stop-Time */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <section className="lg:col-span-7 bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-xs font-mono text-slate-500 dark:text-slate-400">
                <span>{selected.category}</span>
                <span>·</span>
                <span>{selected.muscle}</span>
              </div>
              <h2 className="mt-0.5 text-2xl font-bold text-slate-900 dark:text-white">
                {selected.name}
              </h2>
              {flowLabel && flowQueue.length > 0 && (
                <p className="mt-1 text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                  {flowLabel} · Move {flowQueue.indexOf(selected.id) + 1} of {flowQueue.length}
                </p>
              )}
            </div>
            <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 text-[11px] font-medium">
              {(['slow', 'normal', 'fast'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSpeed(s)}
                  className={`px-2.5 py-1 rounded-lg capitalize ${
                    speed === s
                      ? 'bg-white dark:bg-[#121820] text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>

          <ExerciseAnimation
            spec={selected}
            paused={challengeState === 'paused' || challengeState === 'resting'}
            speed={speed}
          />

          {/* Live AI Voice Coach Feedback Bar */}
          <div className="rounded-2xl bg-slate-900 dark:bg-[#0B121C] border border-slate-800 p-3.5 text-white flex items-start gap-3">
            <Sparkles className={`w-4 h-4 shrink-0 mt-0.5 ${liveTrainer.isLive ? 'text-emerald-400 animate-pulse' : 'text-teal-400'}`} />
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium leading-snug text-teal-100">
                {coach.liveError || coachBanner}
              </p>
              {liveTrainer.isLive && (
                <div className="mt-1.5 flex items-center gap-2 text-[11px] font-mono text-emerald-300">
                  <span>
                    {coach.liveStatus === 'speaking'
                      ? 'AI speaking (interrupt anytime)…'
                      : 'Listening live to your voice & breath…'}
                  </span>
                  <div className="w-16 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-emerald-400 transition-all duration-75"
                      style={{ width: `${Math.round(coach.liveMicLevel * 100)}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => speakDynamicMotivation('instant motivation boost', repsRef.current)}
                className="px-2.5 h-8 rounded-lg bg-teal-500/20 hover:bg-teal-500/30 text-teal-200 text-[11px] font-semibold"
                title="Hear real-time AI hype now"
              >
                Motivate
              </button>
              <button
                type="button"
                onClick={() => {
                  if (voiceEnabled) stopActiveSpeech();
                  setVoiceEnabled((v) => !v);
                }}
                className="p-2 rounded-xl bg-white/10 hover:bg-white/15"
                aria-label="Toggle coach voice"
              >
                {voiceEnabled ? (
                  <Volume2 className="w-4 h-4 text-teal-300" />
                ) : (
                  <VolumeX className="w-4 h-4 text-slate-400" />
                )}
              </button>
            </div>
          </div>

          <ul className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs text-slate-600 dark:text-slate-400">
            {selected.cues.map((cue, i) => (
              <li
                key={i}
                className="rounded-xl bg-slate-50 dark:bg-[#0D131B] border border-slate-100 dark:border-slate-800 p-3 leading-relaxed"
              >
                <span className="font-mono font-bold text-teal-600 dark:text-teal-400 mr-1">
                  {i + 1}.
                </span>
                {cue}
              </li>
            ))}
          </ul>
        </section>

        {/* Right: Interactive Rep Counter + Stop-Time Stopwatch + Voice Controls */}
        <section className="lg:col-span-5 bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 flex flex-col justify-between gap-4">
          {/* Sets & Reps Config */}
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200/70 dark:border-slate-800 p-3">
              <p className="text-[10px] font-mono uppercase text-slate-500">Sets</p>
              <div className="mt-1 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setTargetSets((s) => Math.max(1, s - 1))}
                  className="h-7 w-7 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center"
                  aria-label="Decrease sets"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="font-mono font-bold text-lg text-slate-900 dark:text-white">
                  {currentSet}/{targetSets}
                </span>
                <button
                  type="button"
                  onClick={() => setTargetSets((s) => Math.min(10, s + 1))}
                  className="h-7 w-7 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center"
                  aria-label="Increase sets"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="rounded-2xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200/70 dark:border-slate-800 p-3">
              <p className="text-[10px] font-mono uppercase text-slate-500">
                Target {selected.unit === 'sec' ? 'Sec' : 'Reps'}
              </p>
              <div className="mt-1 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() =>
                    setTargetReps((r) =>
                      Math.max(selected.unit === 'sec' ? 10 : 3, r - (selected.unit === 'sec' ? 5 : 1))
                    )
                  }
                  className="h-7 w-7 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center"
                  aria-label="Decrease target"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="font-mono font-bold text-lg text-slate-900 dark:text-white">
                  {targetReps}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setTargetReps((r) => Math.min(600, r + (selected.unit === 'sec' ? 5 : 1)))
                  }
                  className="h-7 w-7 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center"
                  aria-label="Increase target"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Progressive Overload & Proof Snap Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] px-1">
            <div className="flex items-center gap-2 font-mono text-slate-500 dark:text-slate-400">
              <span>
                Overload:{' '}
                <strong className="text-emerald-600 dark:text-emerald-400">
                  +{data.exerciseOverload?.[selected.id]?.bonusReps || 0} {selected.unit}
                </strong>
              </span>
              {(data.exerciseOverload?.[selected.id]?.bonusReps || 0) > 0 && onRecordOverload && (
                <button
                  type="button"
                  onClick={() => {
                    onRecordOverload(selected.id, 0, true);
                    setTargetReps(selected.defaultReps);
                  }}
                  className="underline text-slate-400 hover:text-rose-500"
                >
                  Reset
                </button>
              )}
            </div>
            {onAddProof && (
              <>
                <input
                  ref={proofInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    try {
                      const url = await compressProofImage(file);
                      onAddProof(todayKey, 'Workout', url, `${selected.name} · ${targetSets}×${targetReps}`);
                      setProofSaved(true);
                      window.setTimeout(() => setProofSaved(false), 2200);
                    } catch {
                      // Ignore invalid image
                    }
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => proofInputRef.current?.click()}
                  className="inline-flex items-center gap-1 px-2.5 h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <Camera className="w-3.5 h-3.5 text-teal-500" />
                  {proofSaved ? 'Proof Saved ✓' : 'Snap Proof'}
                </button>
              </>
            )}
          </div>

          {/* PR, Tempo & Today's Session Volume Bar */}
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className={`rounded-xl border px-2 py-2 ${
              newPrFlash
                ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-400 text-amber-700 dark:text-amber-300'
                : 'bg-slate-50 dark:bg-[#0D131B] border-slate-200/70 dark:border-slate-800'
            }`}>
              <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                <Trophy className="w-3 h-3 text-amber-500" /> Best PR
              </p>
              <p className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {prs[selected.id] || 0} {selected.unit}
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200/70 dark:border-slate-800 px-2 py-2">
              <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                <Zap className="w-3 h-3 text-teal-500" /> Tempo
              </p>
              <p className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {selected.unit === 'reps' ? `${repsPerMin}/m` : `${holdSec}s`}
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200/70 dark:border-slate-800 px-2 py-2">
              <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                Today Vol
              </p>
              <p className="text-sm font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                {sessionVolume.reps}r · {sessionVolume.sec}s
              </p>
            </div>
          </div>

          {/* Center Tactile Counter / Rest Ring */}
          <div className="relative flex flex-col items-center justify-center gap-3 py-1">
            <div className="relative flex items-center justify-center">
              {popKey > 0 && selected.unit === 'reps' && (
                <span
                  key={`rp-${popKey}`}
                  className="pointer-events-none absolute h-46 w-46 rounded-full border-2 border-teal-500 animate-ripple"
                />
              )}
              <button
                key={`rb-${popKey}`}
                type="button"
                onClick={() => {
                  if (challengeState === 'resting') return;
                  if (selected.unit === 'reps') {
                    const nextVal = reps + 1;
                    setReps(nextVal);
                    setPopKey((k) => k + 1);
                    recordTapTempo(1);
                    if (data.settings.soundAlerts) playRepTick(nextVal % 5 === 0 || nextVal >= targetReps);
                    if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(10);
                  } else {
                    if (challengeState === 'active') pauseChallenge(false);
                    else startOrResumeChallenge();
                  }
                }}
                className={`relative h-46 w-46 rounded-full text-white shadow-xl flex flex-col items-center justify-center select-none active:scale-95 transition-all bg-gradient-to-br ${
                  challengeState === 'resting'
                    ? 'from-amber-500 to-orange-600'
                    : challengeState === 'active'
                    ? 'from-emerald-500 to-teal-600 ring-4 ring-emerald-400/40'
                    : newPrFlash
                    ? 'from-amber-500 to-teal-600 ring-4 ring-amber-300/60'
                    : 'from-slate-800 via-slate-900 to-teal-950'
                }`}
              >
                <span className="text-[10px] font-mono uppercase tracking-wider opacity-85">
                  {challengeState === 'resting'
                    ? 'Rest timer'
                    : newPrFlash
                    ? 'NEW PR!'
                    : challengeState === 'active'
                    ? 'AI Pace Active'
                    : selected.unit === 'sec'
                    ? 'Tap to hold'
                    : combo >= 5
                    ? `${combo}x Combo`
                    : 'Tap rep or Start'}
                </span>
                <span className="text-5xl font-bold font-mono tabular-nums my-1 leading-none">
                  {challengeState === 'resting'
                    ? `${restLeft}s`
                    : selected.unit === 'sec'
                    ? `${holdSec}s`
                    : reps}
                </span>
                <span className="text-xs font-mono opacity-85 tabular-nums">
                  {challengeState === 'resting'
                    ? 'Recover · breathe'
                    : `${pct}% of ${targetReps} ${selected.unit}`}
                </span>
              </button>
            </div>

            {/* Quick Burst Rep/Hold Buttons OR Rest +30s / Skip */}
            {challengeState === 'resting' ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => addRest(30)}
                  className="h-9 px-3.5 rounded-xl border border-amber-400/70 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 text-xs font-mono font-semibold"
                >
                  +30s Rest
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRestLeft(0);
                    setChallengeState('idle');
                    speakRealAI('Rest skipped. Back in position!');
                  }}
                  className="h-9 px-3.5 rounded-xl bg-teal-600 text-white text-xs font-semibold inline-flex items-center gap-1"
                >
                  <SkipForward className="w-3.5 h-3.5" /> Skip Rest
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                {selected.unit === 'reps' ? (
                  <>
                    <button
                      type="button"
                      onClick={() => { setReps((r) => Math.max(0, r - 1)); playSfx('tick'); }}
                      className="h-12 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 text-sm font-mono text-slate-600 dark:text-slate-300 active:scale-95 transition"
                    >
                      −1
                    </button>
                    {[1, 5, 10].map((burst) => (
                      <button
                        key={burst}
                        type="button"
                        onClick={() => {
                          const next = reps + burst;
                          setReps(next);
                          setPopKey((k) => k + 1);
                          recordTapTempo(burst);
                          if (data.settings.soundAlerts) playRepTick(burst >= 5);
                          // v5: the AI voice counts — the last number of a burst, instantly.
                          if (voiceEnabled && !liveTrainer.isLive) void speakRepCount(next, data.settings.voiceName || 'Charon');
                          const milestone = repMilestone(next, targetReps);
                          if (milestone && burst === 1) void speakDynamicMotivation(`is at ${next} of ${targetReps} reps mid-set (${milestone})`, next);
                        }}
                        className="h-12 min-w-[76px] px-5 rounded-2xl bg-slate-900 dark:bg-teal-500/20 text-white dark:text-teal-300 border border-transparent dark:border-teal-500/40 text-base font-mono font-bold active:scale-95 transition shadow-lg shadow-slate-900/20 dark:shadow-teal-500/10"
                      >
                        +{burst}
                      </button>
                    ))}
                  </>
                ) : (
                  [10, 15, 30].map((secAdd) => (
                    <button
                      key={secAdd}
                      type="button"
                      onClick={() => {
                        setHoldSec((s) => s + secAdd);
                        setPopKey((k) => k + 1);
                        if (data.settings.soundAlerts) playRepTick(true);
                      }}
                      className="h-9 px-3.5 rounded-xl bg-slate-900 dark:bg-teal-500/20 text-white dark:text-teal-300 border border-transparent dark:border-teal-500/40 text-xs font-mono font-bold active:scale-95 transition"
                    >
                      +{secAdd}s
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Primary Coach Controls + Mic */}
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              {challengeState === 'active' ? (
                <button
                  type="button"
                  onClick={() => pauseChallenge(false)}
                  className="flex-1 h-12 rounded-2xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-sm font-bold inline-flex items-center justify-center gap-2"
                >
                  <Pause className="w-4 h-4" /> Pause Set
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => startOrResumeChallenge()}
                  className="flex-1 h-12 rounded-2xl bg-teal-600 hover:bg-teal-500 text-white text-sm font-bold inline-flex items-center justify-center gap-2 active:scale-95 transition"
                >
                  <Play className="w-4 h-4" />
                  {challengeState === 'paused' ? 'Resume Set' : 'Start AI Pace'}
                </button>
              )}
              <button
                type="button"
                onClick={toggleLiveTrainer}
                className={`h-12 px-4 rounded-2xl border text-xs font-bold inline-flex items-center gap-1.5 transition ${
                  liveTrainer.isLive
                    ? 'bg-rose-600 border-rose-600 text-white animate-pulse'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-teal-500'
                }`}
                title="Hands-free Gemini Live Voice Trainer"
              >
                {liveTrainer.isLive ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                {liveTrainer.isLive ? 'Live' : 'Talk'}
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => pauseChallenge(true)}
                className="h-10 rounded-xl border border-amber-300/70 dark:border-amber-700/60 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 text-xs font-semibold"
              >
                Rest 2m
              </button>
              <button
                type="button"
                onClick={() => saveSet(true)}
                className="h-10 rounded-xl bg-slate-900 dark:bg-emerald-500 text-white dark:text-slate-950 text-xs font-semibold inline-flex items-center justify-center gap-1"
              >
                <CheckCircle2 className="w-3.5 h-3.5" /> Save Set
              </button>
              <button
                type="button"
                onClick={() => {
                  clearCoachLoop();
                  setReps(0);
                  setHoldSec(0);
                  setRestLeft(0);
                  restEndsAtRef.current = 0;
                  setChallengeState('idle');
                  setCombo(0);
                  setRepsPerMin(0);
                  tapTimesRef.current = [];
                }}
                className="h-10 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center justify-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Reset
              </button>
            </div>
          </div>

          {/* Dedicated Stop-Time / Live Stopwatch Module */}
          <div className="rounded-2xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200/80 dark:border-slate-800 p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 inline-flex items-center gap-1">
                <Timer className="w-3 h-3 text-teal-500" /> Stop-Time & Holds
              </span>
              <span className="font-mono font-bold text-lg tabular-nums text-slate-900 dark:text-white">
                {formatSw(swMs)}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={toggleStopwatch}
                className={`flex-1 h-9 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1 ${
                  swRunning
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950'
                }`}
              >
                {swRunning ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {swRunning ? 'Pause' : swMs > 0 ? 'Resume' : 'Start Stop-Time'}
              </button>
              <button
                type="button"
                onClick={() => swMs > 0 && setSwLaps((l) => [swMs, ...l.slice(0, 3)])}
                disabled={swMs === 0}
                className="px-3 h-9 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium disabled:opacity-40"
              >
                Lap
              </button>
              {swMs > 0 && (
                <button
                  type="button"
                  onClick={logStopwatchToSession}
                  className="px-3 h-9 rounded-xl bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1"
                  title="Stop & save to session"
                >
                  <Square className="w-3 h-3 fill-current" /> Log
                </button>
              )}
              <button
                type="button"
                onClick={resetStopwatch}
                aria-label="Reset stop-time"
                className="h-9 w-9 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
            {swLaps.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {swLaps.map((lap, idx) => (
                  <span
                    key={idx}
                    className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-800 text-[10px] font-mono text-slate-600 dark:text-slate-300"
                  >
                    L{swLaps.length - idx}: {formatSw(lap)}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Quick Command / AI Ask Bar */}
          <form onSubmit={handleQuickCmdSubmit} className="flex items-center gap-2">
            <input
              type="text"
              value={quickCmd}
              onChange={(e) => setQuickCmd(e.target.value)}
              placeholder='Type: "20 incline pushups" or ask AI Coach...'
              className="flex-1 min-w-0 h-10 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131B] text-xs"
            />
            <button
              type="submit"
              aria-label="Run workout command"
              className="h-10 w-10 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 flex items-center justify-center shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>

          <div className="w-full pt-2 border-t border-slate-100 dark:border-slate-800 flex justify-between text-xs font-mono text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1">
              <Dumbbell className="w-3.5 h-3.5 text-emerald-500" /> {log.length} sets saved
            </span>
            <span className="inline-flex items-center gap-1">
              <Flame className="w-3.5 h-3.5 text-amber-500" /> ~{totalCalories} kcal
            </span>
          </div>
        </section>
      </div>

      {/* v2: scoped workout music */}
      <GymMusicBar data={data} />

      {/* Discipline-Filtered Exercise Library */}
      <section className="space-y-4">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-xl font-bold text-slate-900 dark:text-white">
            {discipline} Library
          </h2>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
            {visibleExercises.length} studio guides
          </span>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {visibleExercises.map((ex) => {
            const active = ex.id === selected.id;
            return (
              <button
                key={ex.id}
                type="button"
                onClick={() => pickExercise(ex)}
                className={`group text-left rounded-3xl overflow-hidden border transition-all bg-white dark:bg-[#121820] ${
                  active
                    ? 'border-teal-500 ring-2 ring-teal-500/30 shadow-md'
                    : 'border-slate-200 dark:border-slate-800 hover:border-teal-500/50'
                }`}
              >
                <div className="aspect-[16/9] w-full overflow-hidden bg-[#0f172a] relative">
                  <img
                    src={assetUrl(ex.image)}
                    alt={ex.name}
                    referrerPolicy="no-referrer"
                    className="h-full w-auto max-w-none group-hover:scale-[1.03] transition-transform duration-300"
                    style={{ transform: 'translateX(-50%)' }}
                    loading="lazy"
                  />
                  <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded-lg bg-slate-950/75 text-[10px] font-mono text-teal-300">
                    {ex.defaultSets}×{ex.defaultReps} {ex.unit}
                  </span>
                </div>
                <div className="p-3.5">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {ex.name}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {ex.subGroup} · {ex.muscle}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Multi-Slot Daily Training Scheduler */}
      <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 space-y-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white inline-flex items-center gap-2">
            <Clock className="w-4 h-4 text-teal-500" />
            Daily Training Schedule
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Schedule Morning Strength, Home & Wall, or Night Bed Workouts in 12-hour time.
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {schedule.map((slot) => (
            <div
              key={slot.id}
              className={`rounded-2xl p-4 border space-y-3 transition-colors ${
                slot.enabled
                  ? 'bg-slate-50/80 dark:bg-[#0D131B] border-teal-500/40'
                  : 'bg-slate-50/40 dark:bg-[#0D131B]/50 border-slate-200 dark:border-slate-800 opacity-70'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-slate-900 dark:text-white">
                  {slot.label}
                </span>
                <button
                  type="button"
                  onClick={() => updateSlot(slot.id, { enabled: !slot.enabled })}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-mono font-bold ${
                    slot.enabled
                      ? 'bg-teal-600 text-white'
                      : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                  }`}
                >
                  {slot.enabled ? 'ON' : 'OFF'}
                </button>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="time"
                  value={slot.time}
                  onChange={(e) => updateSlot(slot.id, { time: e.target.value })}
                  className="h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#121820] text-xs font-mono"
                />
                <span className="text-[11px] font-mono text-teal-600 dark:text-teal-400">
                  {formatHHMM12h(slot.time)}
                </span>
              </div>
              <select
                value={slot.discipline}
                onChange={(e) =>
                  updateSlot(slot.id, { discipline: e.target.value as TrainingDiscipline })
                }
                className="w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#121820] text-xs font-medium"
              >
                {DISCIPLINES.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </div>
      </section>

      {/* Today vs 10 Days Ago Push-Ups & 100-Day Full Workout Archive */}
      <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-mono uppercase tracking-widest text-teal-600 dark:text-teal-400 inline-flex items-center gap-1.5">
              <TrendingUp className="w-3.5 h-3.5" />
              10-to-100 Day Training Journey
            </p>
            <h2 className="mt-0.5 text-lg font-bold text-slate-900 dark:text-white">
              Total Push-Ups Today & Saved Set Archive
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['today', 'Today'],
                ['10d', '10 Days'],
                ['30d', '30 Days'],
                ['100d', '100 Days'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setHistoryRange(id)}
                className={`h-8 px-2.5 rounded-lg text-[11px] font-semibold transition ${
                  historyRange === id
                    ? 'bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setHistoryFilter((f) => (f === 'all' ? 'pushups' : 'all'))}
              className={`h-8 px-2.5 rounded-lg text-[11px] font-semibold border transition ${
                historyFilter === 'pushups'
                  ? 'bg-emerald-600 border-emerald-600 text-white'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              {historyFilter === 'pushups' ? 'Push-Ups Only' : 'All Exercises'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-2xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200/70 dark:border-slate-800 p-3.5">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Push-Ups Today</p>
            <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
              {tenDayStats.pushupsToday}
            </p>
          </div>
          <div className="rounded-2xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200/70 dark:border-slate-800 p-3.5">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">10 Days Ago</p>
            <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {tenDayStats.pushups10DaysAgo}
            </p>
          </div>
          <div className="rounded-2xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200/70 dark:border-slate-800 p-3.5">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">10-Day Delta</p>
            <p
              className={`mt-1 text-2xl font-bold font-mono tabular-nums ${
                tenDayStats.pushupDelta >= 0
                  ? 'text-teal-600 dark:text-teal-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {tenDayStats.pushupDelta >= 0 ? `+${tenDayStats.pushupDelta}` : tenDayStats.pushupDelta}
            </p>
          </div>
          <div className="rounded-2xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200/70 dark:border-slate-800 p-3.5">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">10D Total Reps</p>
            <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {tenDayStats.total10dReps}
            </p>
          </div>
        </div>

        {filteredPersistentLogs.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
            Complete a set above and it will permanently save here across 100+ days so your AI coach tracks real progression.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto pr-1">
            {filteredPersistentLogs.slice(0, 40).map((item) => (
              <div
                key={item.id}
                className="py-2.5 flex items-center justify-between gap-2 text-xs sm:text-sm"
              >
                <div className="min-w-0">
                  <span className="font-semibold text-slate-900 dark:text-white truncate block">
                    {item.exerciseName}
                  </span>
                  <span className="text-[11px] font-mono text-slate-400">
                    {item.date} · {item.category} · Set #{item.sets}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono font-bold tabular-nums text-teal-600 dark:text-teal-400">
                    {item.amount} {item.unit}
                  </span>
                  {onDeleteWorkoutLog && (
                    <button
                      type="button"
                      onClick={() => onDeleteWorkoutLog(item.id)}
                      aria-label="Delete workout log"
                      className="p-1 text-slate-400 hover:text-rose-500"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {log.length > 0 && (
        <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-6">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white inline-flex items-center gap-2">
              <History className="w-4 h-4 text-teal-500" />
              Live Session Log
            </h2>
            <button
              type="button"
              onClick={() => {
                const idx = visibleExercises.findIndex((e) => e.id === selected.id);
                const next = visibleExercises[(idx + 1) % visibleExercises.length];
                if (next) pickExercise(next);
              }}
              className="text-xs font-semibold text-teal-600 dark:text-teal-400 inline-flex items-center gap-1"
            >
              Next Move <SkipForward className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {log.map((item, i) => (
              <div key={item.id} className="py-2.5 flex items-center justify-between text-sm">
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  Set {log.length - i} · {item.name}
                </span>
                <span className="font-mono tabular-nums text-xs text-teal-700 dark:text-teal-300">
                  {item.amount} {item.unit} · {item.at}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
