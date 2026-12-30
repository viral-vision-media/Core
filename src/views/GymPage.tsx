import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  RotateCcw,
  Send,
  SkipForward,
  Sparkles,
  Timer,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { ExerciseAnimation, EXERCISES, ExerciseSpec } from '../components/ExerciseAnimation';
import { CoreData, TrainingDiscipline, TrainingSlot, UserSettings } from '../types/core';
import { playReminderChime, playTone, speakCoachCue, stopCoachCue } from '../utils/audio';
import { formatHHMM12h, formatTime12h, toDateKey } from '../utils/date';
import { parseQuickLocalCommand, parseWorkoutVoiceCommand } from '../utils/quickCommand';

interface GymPageProps {
  data: CoreData;
  onAddWorkoutMinutes: (dateKey: string, minutes: number, workoutType?: string) => void;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  onOpenTimers: () => void;
}

const DISCIPLINES: Array<{
  id: TrainingDiscipline;
  label: string;
  tagline: string;
}> = [
  { id: 'Calisthenics', label: 'Calisthenics', tagline: 'Strength · Cardio · Core' },
  { id: 'Yoga', label: 'Yoga', tagline: 'Vajrasana · Flow · Breath' },
  { id: 'Stretching', label: 'Stretching', tagline: 'Mobility · Release' },
  { id: 'Meditation', label: 'Meditation', tagline: 'Stillness · Focus' },
];

const GUIDED_FLOWS: Array<{
  id: string;
  label: string;
  slot: 'Morning' | 'Evening' | 'Night';
  discipline: TrainingDiscipline;
  sequence: ExerciseSpec['id'][];
  meta: string;
}> = [
  {
    id: 'flow_morning',
    label: 'Morning Cardio & Strength',
    slot: 'Morning',
    discipline: 'Calisthenics',
    sequence: ['jumping_jacks', 'high_knees', 'burpees', 'climbers', 'pushups'],
    meta: '5 moves · High energy ignition',
  },
  {
    id: 'flow_evening',
    label: 'Evening Vajrasana & Calm',
    slot: 'Evening',
    discipline: 'Yoga',
    sequence: ['vajrasana', 'cobra', 'childs_pose', 'meditation'],
    meta: '4 holds · Posture & calm mind',
  },
  {
    id: 'flow_night',
    label: 'Night Recovery Stretch',
    slot: 'Night',
    discipline: 'Stretching',
    sequence: ['forward_fold', 'happy_baby', 'fish_pose'],
    meta: '3 holds · Deep sleep prep',
  },
];

const MOTIVATION_LINES = [
  'Breathe deep, shake out your arms, and stay in the fight.',
  'Pain is temporary. Discipline is permanent. Reset and go again.',
  'Two minutes to recover, not to quit. You own this set.',
  'Steady heart, strong mind. Lock back in when you are ready.',
];

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const DEFAULT_SCHEDULE: TrainingSlot[] = [
  { id: 'ts_morning', label: 'Morning', time: '06:30', discipline: 'Calisthenics', enabled: true },
  { id: 'ts_evening', label: 'Evening', time: '18:00', discipline: 'Yoga', enabled: true },
  { id: 'ts_night', label: 'Night', time: '21:30', discipline: 'Stretching', enabled: true },
];

export const GymPage: React.FC<GymPageProps> = ({
  data,
  onAddWorkoutMinutes,
  onUpdateSettings,
  onOpenTimers,
}) => {
  const [discipline, setDiscipline] = useState<TrainingDiscipline>('Calisthenics');
  const [selected, setSelected] = useState<ExerciseSpec>(EXERCISES[0]);
  const [flowQueue, setFlowQueue] = useState<ExerciseSpec['id'][]>([]);
  const [flowLabel, setFlowLabel] = useState<string | null>(null);

  // Challenge config
  const [targetSets, setTargetSets] = useState(EXERCISES[0].defaultSets);
  const [targetReps, setTargetReps] = useState(EXERCISES[0].defaultReps);
  const [currentSet, setCurrentSet] = useState(1);
  const [speed, setSpeed] = useState<'slow' | 'normal' | 'fast'>('normal');
  const [voiceEnabled, setVoiceEnabled] = useState(true);

  // Active challenge state
  const [challengeState, setChallengeState] = useState<'idle' | 'active' | 'paused' | 'resting'>(
    'idle'
  );
  const [reps, setReps] = useState(0);
  const [holdSec, setHoldSec] = useState(0);
  const [restLeft, setRestLeft] = useState(0);
  const [popKey, setPopKey] = useState(0);
  const [coachBanner, setCoachBanner] = useState<string>(
    'Pick sets & reps, then hit Start Voice Coach for live zero-token rep counting.'
  );

  // Zero-token Voice Commands (SpeechRecognition)
  const [micOn, setMicOn] = useState(false);
  const [lastHeard, setLastHeard] = useState('');
  const [quickCmd, setQuickCmd] = useState('');
  const [log, setLog] = useState<
    Array<{ id: string; name: string; amount: number; unit: string; cal: number; at: string }>
  >([]);

  const todayKey = toDateKey();
  const micActiveRef = useRef(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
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

  const schedule = useMemo(
    () => (data.settings.trainingSchedule?.length ? data.settings.trainingSchedule : DEFAULT_SCHEDULE),
    [data.settings.trainingSchedule]
  );

  const say = useCallback(
    (line: string, rate = 1.02) => {
      setCoachBanner(line);
      if (voiceEnabled) speakCoachCue(line, rate, 0.86);
    },
    [voiceEnabled]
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
      stopCoachCue();
      setSelected(ex);
      setDiscipline(ex.category);
      setTargetSets(ex.defaultSets);
      setTargetReps(ex.defaultReps);
      setCurrentSet(1);
      setReps(0);
      setHoldSec(0);
      setChallengeState('idle');
      setRestLeft(0);
      if (!keepFlow) {
        setFlowQueue([]);
        setFlowLabel(null);
      }
      setCoachBanner(`Ready for ${ex.name} — ${ex.defaultSets} sets × ${ex.defaultReps} ${ex.unit}.`);
    },
    [clearCoachLoop]
  );

  const saveSet = useCallback(
    (advanceNext = false) => {
      clearCoachLoop();
      const amount = selected.unit === 'sec' ? holdRef.current : repsRef.current;
      const loggedAmount = amount > 0 ? amount : targetReps;
      const estMin =
        selected.unit === 'sec'
          ? Math.max(1, Math.round(loggedAmount / 60))
          : Math.max(2, Math.round(loggedAmount / 10));

      setLog((prev) => [
        {
          id: `${Date.now()}`,
          name: selected.name,
          amount: loggedAmount,
          unit: selected.unit,
          cal: selected.caloriesPerSet,
          at: formatTime12h(new Date()),
        },
        ...prev,
      ]);
      onAddWorkoutMinutes(todayKey, estMin, selected.name);
      if (data.settings.soundAlerts) playTone(740, 0.22, 0.05);

      // Advance in guided flow if requested or all sets done
      const queueIdx = flowQueue.indexOf(selected.id);
      const hasNextInFlow = queueIdx >= 0 && queueIdx < flowQueue.length - 1;
      const allSetsDone = setRef.current >= targetSets;

      if ((advanceNext || allSetsDone) && hasNextInFlow) {
        const nextSpec = EXERCISES.find((e) => e.id === flowQueue[queueIdx + 1]);
        if (nextSpec) {
          pickExercise(nextSpec, true);
          say(`Set complete! Next up: ${nextSpec.name}. Tap Start when ready.`);
          return;
        }
      }

      if (allSetsDone) {
        setReps(0);
        setHoldSec(0);
        setCurrentSet(1);
        setChallengeState('idle');
        setRestLeft(0);
        say(`Strong finish! You completed all ${targetSets} sets of ${selected.name}.`);
        return;
      }

      setReps(0);
      setHoldSec(0);
      setCurrentSet((s) => s + 1);
      setChallengeState('resting');
      setRestLeft(60);
      say(`Set ${setRef.current} logged! Rest 60 seconds, then crush set ${setRef.current + 1}.`);
    },
    [
      clearCoachLoop,
      data.settings.soundAlerts,
      flowQueue,
      onAddWorkoutMinutes,
      pickExercise,
      say,
      selected,
      targetReps,
      targetSets,
      todayKey,
    ]
  );

  // Start / Resume Live Voice-Commanded Counting Loop (ZERO Gemini tokens!)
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
      say(
        startingValue > 0
          ? `Locked at ${startingValue}. Start! Go!`
          : `Buddy, ${selected.name}, set ${setRef.current} of ${targetSets}. Start!`,
        1.0
      );

      const paceMs =
        selected.unit === 'sec'
          ? 1000
          : speed === 'slow'
          ? 2800
          : speed === 'fast'
          ? 1500
          : 2100;

      coachTickRef.current = window.setInterval(() => {
        if (stateRef.current !== 'active') return;
        if (selected.unit === 'sec') {
          const next = holdRef.current + 1;
          holdRef.current = next;
          setHoldSec(next);
          if (next === targetReps) {
            say(`${targetReps} seconds done! Hold complete.`);
            saveSet(false);
          } else if (next % 10 === 0 || targetReps - next <= 3) {
            if (voiceEnabled) speakCoachCue(`${targetReps - next}`, 1.05, 0.86);
          }
        } else {
          const next = repsRef.current + 1;
          repsRef.current = next;
          setReps(next);
          setPopKey((k) => k + 1);
          if (data.settings.soundAlerts) playTone(560, 0.05, 0.025);
          if (next >= targetReps) {
            say(`${next}! Target reached. Finish strong!`);
            saveSet(false);
          } else if (next === Math.ceil(targetReps / 2)) {
            if (voiceEnabled) speakCoachCue(`${next}, halfway! Keep pushing!`, 1.02, 0.86);
          } else {
            if (voiceEnabled) {
              speakCoachCue(next % 2 === 0 ? `${next}, hold` : `${next}`, 1.06, 0.86);
            }
          }
        }
      }, paceMs);
    },
    [clearCoachLoop, data.settings.soundAlerts, saveSet, say, selected, speed, targetReps, targetSets, voiceEnabled]
  );

  const pauseChallenge = useCallback(
    (offerTwoMinRest = false) => {
      clearCoachLoop();
      const quote = MOTIVATION_LINES[Math.floor(Math.random() * MOTIVATION_LINES.length)];
      if (offerTwoMinRest) {
        setChallengeState('resting');
        setRestLeft(120);
        say(`Wait two minutes — do not quit. ${quote}`);
      } else {
        setChallengeState('paused');
        say(`Paused at ${selected.unit === 'sec' ? holdRef.current : repsRef.current}. ${quote}`);
      }
    },
    [clearCoachLoop, say, selected.unit]
  );

  // Rest countdown timer
  useEffect(() => {
    if (restLeft <= 0) return;
    const id = window.setInterval(() => {
      setRestLeft((prev) => {
        if (prev <= 1) {
          if (data.settings.soundAlerts) playReminderChime();
          setChallengeState('idle');
          say(`Rest over! Ready for set ${setRef.current}. Say start or tap play.`);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [data.settings.soundAlerts, restLeft, say]);

  // Execute live workout voice commands (zero tokens)
  const handleSpokenTranscript = useCallback(
    (transcript: string) => {
      setLastHeard(transcript);
      const wCmd = parseWorkoutVoiceCommand(transcript);
      if (wCmd) {
        if (wCmd.type === 'rest_two_min') {
          pauseChallenge(true);
          return;
        }
        if (wCmd.type === 'pause') {
          pauseChallenge(false);
          return;
        }
        if (wCmd.type === 'resume') {
          startOrResumeChallenge();
          return;
        }
        if (wCmd.type === 'set_count') {
          const val = wCmd.value;
          if (selected.unit === 'sec') setHoldSec(val);
          else setReps(val);
          say(`Got it — locked at ${val}. Starting from ${val + 1}!`);
          startOrResumeChallenge(val);
          return;
        }
        if (wCmd.type === 'finish_set') {
          saveSet(true);
          return;
        }
        if (wCmd.type === 'next_exercise') {
          const idx = flowQueue.indexOf(selected.id);
          const list =
            idx >= 0
              ? flowQueue.map((id) => EXERCISES.find((e) => e.id === id)!).filter(Boolean)
              : EXERCISES.filter((e) => e.category === discipline);
          const curIdx = list.findIndex((e) => e.id === selected.id);
          const next = list[(curIdx + 1) % list.length];
          if (next) {
            pickExercise(next, idx >= 0);
            say(`Switching to ${next.name}.`);
          }
          return;
        }
      }

      // Check direct quick log commands ("I gave 20 pushups", "I did 50 chin ups")
      const qCmd = parseQuickLocalCommand(transcript);
      if (qCmd?.kind === 'workout_reps') {
        setLog((prev) => [
          {
            id: `${Date.now()}`,
            name: qCmd.exercise.name,
            amount: qCmd.count,
            unit: qCmd.exercise.unit,
            cal: qCmd.exercise.caloriesPerSet,
            at: formatTime12h(new Date()),
          },
          ...prev,
        ]);
        onAddWorkoutMinutes(todayKey, qCmd.estimatedMinutes, qCmd.exercise.name);
        say(qCmd.reply);
      }
    },
    [discipline, flowQueue, onAddWorkoutMinutes, pauseChallenge, pickExercise, saveSet, say, selected, startOrResumeChallenge, todayKey]
  );

  const toggleMic = () => {
    if (micOn) {
      micActiveRef.current = false;
      recognitionRef.current?.stop();
      setMicOn(false);
      return;
    }

    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionLike })
        .webkitSpeechRecognition;

    if (!SpeechRec) {
      setCoachBanner('Live mic commands are supported in Chrome/Android WebView. Use the quick box below.');
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = false;
      rec.lang = 'en-US';
      rec.onresult = (event) => {
        const last = event.results[event.results.length - 1];
        if (last && last.isFinal) {
          handleSpokenTranscript(last[0].transcript);
        }
      };
      rec.onerror = () => {
        // Keep silent if transient
      };
      rec.onend = () => {
        if (micActiveRef.current) {
          try {
            rec.start();
          } catch {
            setMicOn(false);
            micActiveRef.current = false;
          }
        }
      };
      recognitionRef.current = rec;
      micActiveRef.current = true;
      rec.start();
      setMicOn(true);
      say('Mic commands active. Say stop, only five, wait two minutes, or I gave twenty pushups.');
    } catch {
      setCoachBanner('Allow microphone permission to speak workout commands.');
    }
  };

  useEffect(() => {
    return () => {
      clearCoachLoop();
      stopCoachCue();
      micActiveRef.current = false;
      recognitionRef.current?.stop();
    };
  }, [clearCoachLoop]);

  const launchFlow = (flow: (typeof GUIDED_FLOWS)[number]) => {
    const first = EXERCISES.find((e) => e.id === flow.sequence[0]);
    if (!first) return;
    setFlowQueue(flow.sequence);
    setFlowLabel(flow.label);
    pickExercise(first, true);
    say(`${flow.label} loaded! First move: ${first.name}. Tap Start Voice Coach.`);
  };

  const handleQuickCmdSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = quickCmd.trim();
    if (!raw) return;
    handleSpokenTranscript(raw);
    setQuickCmd('');
  };

  const updateSlot = (id: string, patch: Partial<TrainingSlot>) => {
    const next = schedule.map((s) => (s.id === id ? { ...s, ...patch } : s));
    onUpdateSettings({ trainingSchedule: next });
  };

  const visibleExercises = useMemo(
    () => EXERCISES.filter((e) => e.category === discipline),
    [discipline]
  );

  const totalCalories = log.reduce((acc, l) => acc + l.cal, 0);
  const currentValue = selected.unit === 'sec' ? holdSec : reps;
  const pct = Math.min(100, Math.round((currentValue / Math.max(1, targetReps)) * 100));

  return (
    <div className="space-y-7">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono text-emerald-600 dark:text-emerald-400">
            Men’s Voice-Commanded Training Studio
          </p>
          <h1 className="mt-1 text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
            Train & Guided Flows
          </h1>
          <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
            19 unified male 3D studio guides split into 4 disciplines with zero-token live rep counting.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenTimers}
          className="inline-flex items-center gap-2 px-4 h-11 rounded-2xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 text-xs font-semibold self-start hover:border-amber-500/60"
        >
          <Timer className="w-4 h-4 text-amber-500" />
          HIIT & Stopwatch
        </button>
      </div>

      {/* 4 SEPARATE DISCIPLINE TABS */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        {DISCIPLINES.map((d) => {
          const active = discipline === d.id;
          const count = EXERCISES.filter((e) => e.category === d.id).length;
          return (
            <button
              key={d.id}
              type="button"
              onClick={() => {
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
                <span className="text-sm font-bold">{d.label}</span>
                <span
                  className={`text-[10px] font-mono px-2 py-0.5 rounded-full ${
                    active
                      ? 'bg-white/15 dark:bg-slate-950/15'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {count}
                </span>
              </div>
              <p
                className={`mt-1 text-[11px] truncate ${
                  active ? 'opacity-85' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {d.tagline}
              </p>
            </button>
          );
        })}
      </div>

      {/* 3 Guided Daily Flows (Morning Cardio, Evening Vajrasana, Night Recovery) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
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
              <p className="text-[11px] text-slate-500 dark:text-slate-400">{flow.meta}</p>
            </div>
            <span className="h-9 w-9 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 flex items-center justify-center shrink-0">
              <Play className="w-4 h-4 ml-0.5" />
            </span>
          </button>
        ))}
      </div>

      {/* Main Stage: Animation + Voice Challenge Coach */}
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
            <div className="flex items-center gap-2">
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
          </div>

          <ExerciseAnimation
            spec={selected}
            paused={challengeState === 'paused' || challengeState === 'resting'}
            speed={speed}
          />

          {/* Live Voice Coach Feedback Bar */}
          <div className="rounded-2xl bg-slate-900 dark:bg-[#0B121C] border border-slate-800 p-3.5 text-white flex items-start gap-3">
            <Sparkles className="w-4 h-4 text-teal-400 shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium leading-snug text-teal-100">{coachBanner}</p>
              {lastHeard && (
                <p className="mt-1 text-[11px] font-mono text-slate-400 truncate">
                  Heard: “{lastHeard}”
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                if (voiceEnabled) stopCoachCue();
                setVoiceEnabled((v) => !v);
              }}
              className="p-2 rounded-xl bg-white/10 hover:bg-white/15 shrink-0"
              aria-label="Toggle coach voice"
            >
              {voiceEnabled ? (
                <Volume2 className="w-4 h-4 text-teal-300" />
              ) : (
                <VolumeX className="w-4 h-4 text-slate-400" />
              )}
            </button>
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

        {/* Right: Interactive Voice Challenge Coach */}
        <section className="lg:col-span-5 bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 flex flex-col justify-between gap-5">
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
                  onClick={() => setTargetSets((s) => Math.min(8, s + 1))}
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
                    setTargetReps((r) => Math.max(selected.unit === 'sec' ? 10 : 3, r - (selected.unit === 'sec' ? 5 : 1)))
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

          {/* Center Tactile Counter / Rest Ring */}
          <div className="relative flex items-center justify-center py-1">
            {popKey > 0 && selected.unit === 'reps' && (
              <span
                key={`rp-${popKey}`}
                className="pointer-events-none absolute h-48 w-48 rounded-full border-2 border-teal-500 animate-ripple"
              />
            )}
            <button
              key={`rb-${popKey}`}
              type="button"
              onClick={() => {
                if (challengeState === 'resting') return;
                if (selected.unit === 'reps') {
                  setReps((r) => r + 1);
                  setPopKey((k) => k + 1);
                  if (data.settings.soundAlerts) playTone(620, 0.05, 0.03);
                } else {
                  if (challengeState === 'active') pauseChallenge(false);
                  else startOrResumeChallenge();
                }
              }}
              className={`relative h-48 w-48 rounded-full text-white shadow-xl flex flex-col items-center justify-center select-none active:scale-95 transition-all bg-gradient-to-br ${
                challengeState === 'resting'
                  ? 'from-amber-500 to-orange-600'
                  : challengeState === 'active'
                  ? 'from-emerald-500 to-teal-600 ring-4 ring-emerald-400/40'
                  : 'from-slate-800 via-slate-900 to-teal-950'
              }`}
            >
              <span className="text-[11px] font-mono uppercase tracking-wider opacity-85">
                {challengeState === 'resting'
                  ? 'Rest timer'
                  : challengeState === 'active'
                  ? 'Coach counting'
                  : selected.unit === 'sec'
                  ? 'Tap to hold'
                  : 'Tap or Start Coach'}
              </span>
              <span className="text-6xl font-bold font-mono tabular-nums my-1 leading-none">
                {challengeState === 'resting'
                  ? `${restLeft}s`
                  : selected.unit === 'sec'
                  ? `${holdSec}s`
                  : reps}
              </span>
              <span className="text-xs font-mono opacity-85">
                {challengeState === 'resting'
                  ? 'Wait · breathe'
                  : `${pct}% of ${targetReps} ${selected.unit}`}
              </span>
            </button>
          </div>

          {/* Primary Voice Coach Controls */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              {challengeState === 'active' ? (
                <button
                  type="button"
                  onClick={() => pauseChallenge(false)}
                  className="flex-1 h-12 rounded-2xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-sm font-bold inline-flex items-center justify-center gap-2"
                >
                  <Pause className="w-4 h-4" /> Pause Coach
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => startOrResumeChallenge()}
                  className="flex-1 h-12 rounded-2xl bg-teal-600 hover:bg-teal-500 text-white text-sm font-bold inline-flex items-center justify-center gap-2 active:scale-95 transition"
                >
                  <Play className="w-4 h-4" />
                  {challengeState === 'paused' ? 'Resume Voice Coach' : 'Start Voice Coach'}
                </button>
              )}
              <button
                type="button"
                onClick={toggleMic}
                className={`h-12 px-4 rounded-2xl border text-xs font-bold inline-flex items-center gap-1.5 transition ${
                  micOn
                    ? 'bg-rose-600 border-rose-600 text-white animate-pulse'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-teal-500'
                }`}
                title="Live zero-token voice commands"
              >
                {micOn ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                {micOn ? 'Listening' : 'Mic'}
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
                <CheckCircle2 className="w-3.5 h-3.5" /> Done & Next
              </button>
              <button
                type="button"
                onClick={() => {
                  clearCoachLoop();
                  setReps(0);
                  setHoldSec(0);
                  setRestLeft(0);
                  setChallengeState('idle');
                }}
                className="h-10 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center justify-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Reset
              </button>
            </div>
          </div>

          {/* Quick Zero-Token Command Bar */}
          <form onSubmit={handleQuickCmdSubmit} className="space-y-1.5">
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={quickCmd}
                onChange={(e) => setQuickCmd(e.target.value)}
                placeholder='Say/type: "I gave 20 pushups" or "only 5"'
                className="flex-1 min-w-0 h-10 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131B] text-xs"
              />
              <button
                type="submit"
                aria-label="Run workout command"
                className="h-10 w-10 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 flex items-center justify-center shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </div>
            <p className="text-[10px] font-mono text-slate-400">
              Voice cues (0 tokens): “stop” · “only 5” · “lose power” (2m rest) · “done / next”
            </p>
          </form>

          <div className="w-full pt-2.5 border-t border-slate-100 dark:border-slate-800 flex justify-between text-xs font-mono text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1">
              <Dumbbell className="w-3.5 h-3.5 text-emerald-500" /> {log.length} sets saved
            </span>
            <span className="inline-flex items-center gap-1">
              <Flame className="w-3.5 h-3.5 text-amber-500" /> ~{totalCalories} kcal
            </span>
          </div>
        </section>
      </div>

      {/* Discipline-Filtered Exercise Library */}
      <section className="space-y-4">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-xl font-bold text-slate-900 dark:text-white">
            {discipline} Library
          </h2>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
            {visibleExercises.length} male 3D studio guides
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
                <div className="aspect-[16/10] w-full overflow-hidden bg-[#0f172a] relative">
                  <img
                    src={ex.image}
                    alt={ex.name}
                    className="w-[205%] max-w-none h-full object-cover object-left group-hover:scale-[1.03] transition-transform duration-300"
                    style={{ transform: 'translateX(-51.8%)' }}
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

      {/* Multi-Slot Daily Training Scheduler (Morning / Evening / Night) */}
      <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white inline-flex items-center gap-2">
              <Clock className="w-4 h-4 text-teal-500" />
              Daily Training Schedule
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Schedule up to 3 sessions per day — Core alerts you at each slot in 12-hour time.
            </p>
          </div>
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
                  className={`px-2.5 py-1 rounded-full text-[10px] font-mono font-bold ${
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

      {log.length > 0 && (
        <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-6">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">Session Log</h2>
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
