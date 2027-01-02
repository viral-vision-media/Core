import React, { useEffect, useState } from 'react';
import {
  AlarmClock,
  BatteryWarning,
  BedDouble,
  Bell,
  BookOpen,
  CheckCircle2,
  Droplets,
  Dumbbell,
  EyeOff,
  Moon,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Utensils,
  Volume2,
  Wind,
} from 'lucide-react';
import { Reminder } from '../types/core';
import { formatTime12h } from '../utils/date';

export interface ActiveLockAlert {
  kind: 'reminder' | 'alarm' | 'night' | 'battery' | 'screentime' | 'routineStep';
  title: string;
  message: string;
  reminder?: Reminder;
  quote?: string;
  alarmEndsAt?: number; // timestamp (30 min hard ring window)
  /** v5: id of the custom alarm that rang (empty for the primary wake alarm) — used for solved stats. */
  alarmId?: string;
  /** v8: the timed routine step whose clock time arrived (completing the check-in ticks the step). */
  routineId?: string;
  stepId?: string;
}

interface DisciplineLockModalProps {
  alert: ActiveLockAlert | null;
  now: Date;
  speaking: boolean;
  frictionDelaySeconds?: number;
  /** v3: Hard / Extreme strictness removes the snooze control. */
  snoozeAllowed?: boolean;
  snoozeMinutes?: number;
  onSpeakText: (text: string) => void;
  onComplete: () => void;
  onSnooze: (minutes: number) => void;
  onQuickAction: (action: 'water' | 'breathing' | 'gym' | 'sleep' | 'meals' | 'discipline') => void;
}

interface MathChallenge {
  a: number;
  b: number;
  op: '+' | '-' | '×';
  answer: number;
}

function makeMathChallenge(): MathChallenge {
  const roll = Math.random();
  if (roll < 0.35) {
    const a = 14 + Math.floor(Math.random() * 29);
    const b = 12 + Math.floor(Math.random() * 26);
    return { a, b, op: '+', answer: a + b };
  }
  if (roll < 0.7) {
    const a = 42 + Math.floor(Math.random() * 48);
    const b = 11 + Math.floor(Math.random() * 27);
    return { a, b, op: '-', answer: a - b };
  }
  const a = 6 + Math.floor(Math.random() * 7);
  const b = 4 + Math.floor(Math.random() * 6);
  return { a, b, op: '×', answer: a * b };
}

export const DisciplineLockModal: React.FC<DisciplineLockModalProps> = ({
  alert,
  now,
  speaking,
  frictionDelaySeconds = 30,
  snoozeAllowed = true,
  snoozeMinutes = 10,
  onSpeakText,
  onComplete,
  onSnooze,
  onQuickAction,
}) => {
  const [challenge, setChallenge] = useState<MathChallenge>(() => makeMathChallenge());
  const [solvedCount, setSolvedCount] = useState(0);
  const [mathInput, setMathInput] = useState('');
  const [phraseInput, setPhraseInput] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [mode, setMode] = useState<'math' | 'phrase'>('math');
  const [snoozeUnlockIn, setSnoozeUnlockIn] = useState(0);

  useEffect(() => {
    if (!alert) return;
    if (alert.kind === 'alarm') {
      setSolvedCount(0);
      setChallenge(makeMathChallenge());
      setMathInput('');
      setPhraseInput('');
      setFeedback(null);
      setMode('math');
    }
    const isStrict = Boolean(alert.reminder?.strict) || alert.kind === 'night' || alert.kind === 'screentime' || alert.kind === 'routineStep';
    setSnoozeUnlockIn(!snoozeAllowed ? 0 : isStrict ? Math.max(0, Math.min(120, frictionDelaySeconds)) : 0);
  }, [alert?.kind, alert?.title, alert?.alarmEndsAt, alert?.reminder?.strict, frictionDelaySeconds, snoozeAllowed]);

  useEffect(() => {
    if (!alert || snoozeUnlockIn <= 0) return;
    const id = window.setInterval(() => {
      setSnoozeUnlockIn((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [alert, snoozeUnlockIn]);

  if (!alert) return null;

  const isAlarm = alert.kind === 'alarm';
  const isNight = alert.kind === 'night';
  const isBattery = alert.kind === 'battery';
  const isScreenTime = alert.kind === 'screentime';
  const category = alert.reminder?.category || 'General';

  const remainingMs = isAlarm && alert.alarmEndsAt ? Math.max(0, alert.alarmEndsAt - now.getTime()) : 0;
  const remMin = Math.floor(remainingMs / 60000);
  const remSec = Math.floor((remainingMs % 60000) / 1000);

  const Icon = isAlarm
    ? AlarmClock
    : isNight
    ? Moon
    : isBattery
    ? BatteryWarning
    : isScreenTime
    ? Smartphone
    : category === 'Water'
    ? Droplets
    : category === 'Breathing'
    ? Wind
    : category === 'Gym'
    ? Dumbbell
    : category === 'Meal'
    ? Utensils
    : category === 'Room'
    ? BedDouble
    : category === 'Care'
    ? Sparkles
    : category === 'Stoic'
    ? BookOpen
    : category === 'Sleep'
    ? Moon
    : Bell;

  const accentBg = isAlarm
    ? 'from-rose-600 via-orange-600 to-amber-500'
    : isNight
    ? 'from-indigo-600 to-slate-900'
    : isScreenTime
    ? 'from-amber-600 via-rose-600 to-rose-700'
    : isBattery
    ? 'from-rose-600 to-amber-600'
    : category === 'Water'
    ? 'from-sky-500 to-cyan-600'
    : category === 'Breathing'
    ? 'from-teal-500 to-emerald-600'
    : category === 'Gym'
    ? 'from-emerald-500 to-teal-700'
    : category === 'Room'
    ? 'from-emerald-600 to-slate-900'
    : category === 'Stoic'
    ? 'from-slate-800 to-slate-950'
    : 'from-teal-600 to-slate-900';

  const handleMathSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(mathInput.trim());
    if (num !== challenge.answer) {
      setFeedback('Wrong answer — alarm keeps ringing. Focus and solve it.');
      setMathInput('');
      return;
    }
    const nextSolved = solvedCount + 1;
    setMathInput('');
    if (nextSolved >= 3) {
      setFeedback(null);
      onComplete();
    } else {
      setSolvedCount(nextSolved);
      setChallenge(makeMathChallenge());
      setFeedback(`Correct! ${3 - nextSolved} more to unlock the alarm.`);
    }
  };

  const handlePhraseSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (phraseInput.trim().toUpperCase() === 'I AM AWAKE') {
      setFeedback(null);
      onComplete();
    } else {
      setFeedback('Type exact phrase: I AM AWAKE');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-950/90 backdrop-blur-md"
      role="alertdialog"
      aria-modal="true"
      aria-label={alert.title}
    >
      <div className="w-full max-w-md rounded-[2rem] overflow-hidden bg-white dark:bg-[#101620] border border-slate-200/80 dark:border-slate-700/80 shadow-2xl animate-slide-up">
        {/* Top Banner */}
        <div className={`p-6 sm:p-7 text-white bg-gradient-to-br ${accentBg} text-center space-y-2.5`}>
          <div className="mx-auto h-16 w-16 rounded-2xl bg-white/15 backdrop-blur-md flex items-center justify-center">
            <Icon className={`w-8 h-8 ${isAlarm ? 'animate-alarm-bell' : ''}`} />
          </div>
          <p className="text-[11px] font-mono uppercase tracking-widest opacity-90">
            {isAlarm
              ? 'Unstoppable 30-Min Hard Alarm · No Snooze'
              : isNight
              ? 'Night Discipline Guard'
              : isScreenTime
              ? 'Screen-Time Overuse Warning'
              : isBattery
              ? 'Low Battery Alert'
              : `${category} · Required Check-In`}
          </p>
          <p className="text-3xl font-bold font-mono tabular-nums tracking-tight">
            {formatTime12h(now, true)}
          </p>
          {isAlarm && alert.alarmEndsAt && (
            <p className="text-xs font-mono bg-black/25 inline-block px-3 py-1 rounded-full">
              Will keep ringing: {String(remMin).padStart(2, '0')}:{String(remSec).padStart(2, '0')} left
            </p>
          )}
        </div>

        {/* Body */}
        <div className="p-6 sm:p-7 space-y-4 text-center">
          <div className="space-y-1.5">
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">{alert.title}</h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {alert.message}
            </p>
          </div>

          {alert.quote && (
            <blockquote className="rounded-2xl bg-slate-50 dark:bg-[#0B1017] border border-slate-200 dark:border-slate-800 p-4 text-xs italic text-slate-600 dark:text-slate-300 leading-relaxed">
              “{alert.quote}”
            </blockquote>
          )}

          {/* Voice Playback Button */}
          <button
            type="button"
            disabled={speaking}
            onClick={() =>
              onSpeakText(
                alert.quote ? `${alert.title}. ${alert.quote}` : `${alert.title}. ${alert.message}`
              )
            }
            className="mx-auto inline-flex items-center gap-2 px-4 h-9 rounded-full border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60"
          >
            <Volume2 className="w-3.5 h-3.5 text-teal-500" />
            {speaking ? 'Speaking…' : 'Hear Male Coach Voice'}
          </button>

          {/* HARD 30-MIN ALARM UNLOCK CHALLENGE */}
          {isAlarm ? (
            <div className="text-left space-y-3 pt-1">
              <div className="flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => {
                    setMode('math');
                    setFeedback(null);
                  }}
                  className={`flex-1 py-1.5 rounded-lg transition ${
                    mode === 'math'
                      ? 'bg-white dark:bg-[#101620] text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500'
                  }`}
                >
                  3 Math Checks ({solvedCount}/3)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('phrase');
                    setFeedback(null);
                  }}
                  className={`flex-1 py-1.5 rounded-lg transition ${
                    mode === 'phrase'
                      ? 'bg-white dark:bg-[#101620] text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500'
                  }`}
                >
                  Type Phrase
                </button>
              </div>

              {mode === 'math' ? (
                <form onSubmit={handleMathSubmit} className="space-y-3">
                  <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/60 text-center">
                    <p className="text-[11px] font-mono uppercase text-rose-600 dark:text-rose-400">
                      Solve to silence alarm · Challenge {solvedCount + 1} of 3
                    </p>
                    <p className="text-3xl font-bold font-mono text-slate-900 dark:text-white mt-1">
                      {challenge.a} {challenge.op} {challenge.b} = ?
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      inputMode="numeric"
                      autoFocus
                      value={mathInput}
                      onChange={(e) => setMathInput(e.target.value)}
                      placeholder="Answer"
                      className="flex-1 px-4 h-12 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-lg font-mono font-bold text-center text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-500"
                    />
                    <button
                      type="submit"
                      className="px-5 h-12 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-sm"
                    >
                      Verify
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handlePhraseSubmit} className="space-y-3">
                  <p className="text-xs text-slate-500 dark:text-slate-400 text-center">
                    Type <strong className="text-slate-900 dark:text-white font-mono">I AM AWAKE</strong> to silence the alarm:
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      autoFocus
                      value={phraseInput}
                      onChange={(e) => setPhraseInput(e.target.value)}
                      placeholder="I AM AWAKE"
                      className="flex-1 px-4 h-12 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-sm font-mono font-bold uppercase text-center text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-500"
                    />
                    <button
                      type="submit"
                      className="px-5 h-12 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-sm"
                    >
                      Stop
                    </button>
                  </div>
                </form>
              )}

              {feedback && (
                <p className="text-xs font-medium text-center text-rose-600 dark:text-rose-400">
                  {feedback}
                </p>
              )}
              <p className="text-[11px] text-center text-slate-400">
                Single taps and snooze are locked until you prove you are awake.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5 pt-1">
              {category === 'Water' && alert.kind === 'reminder' ? (
                <button
                  type="button"
                  onClick={() => {
                    onQuickAction('water');
                    onComplete();
                  }}
                  className="w-full h-12 rounded-2xl bg-sky-600 hover:bg-sky-700 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 active:scale-[0.98] transition"
                >
                  <Droplets className="w-4 h-4" />
                  I Drank Water (+250ml Logged)
                </button>
              ) : category === 'Breathing' && alert.kind === 'reminder' ? (
                <button
                  type="button"
                  onClick={() => {
                    onQuickAction('breathing');
                    onComplete();
                  }}
                  className="w-full h-12 rounded-2xl bg-teal-600 hover:bg-teal-700 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 active:scale-[0.98] transition"
                >
                  <Wind className="w-4 h-4" />
                  Open Breathing Session
                </button>
              ) : category === 'Gym' && alert.kind === 'reminder' ? (
                <button
                  type="button"
                  onClick={() => {
                    onQuickAction('gym');
                    onComplete();
                  }}
                  className="w-full h-12 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 active:scale-[0.98] transition"
                >
                  <Dumbbell className="w-4 h-4" />
                  Start Workout Session
                </button>
              ) : isScreenTime ? (
                <button
                  type="button"
                  onClick={onComplete}
                  className="w-full h-12 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 active:scale-[0.98] transition"
                >
                  <EyeOff className="w-4 h-4" />
                  Putting Phone Down Now
                </button>
              ) : category === 'Room' && alert.kind === 'reminder' ? (
                <button
                  type="button"
                  onClick={() => {
                    onQuickAction('meals');
                    onComplete();
                  }}
                  className="w-full h-12 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 active:scale-[0.98] transition"
                >
                  <BedDouble className="w-4 h-4" />
                  Open Room &amp; Care Checklist
                </button>
              ) : isBattery ? (
                <button
                  type="button"
                  onClick={onComplete}
                  className="w-full h-12 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 active:scale-[0.98] transition"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  I Plugged It In — Stop Alerts
                </button>
              ) : isNight || category === 'Sleep' ? (
                <button
                  type="button"
                  onClick={() => {
                    onQuickAction('sleep');
                    onComplete();
                  }}
                  className="w-full h-12 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 active:scale-[0.98] transition"
                >
                  <Moon className="w-4 h-4" />
                  Open Sleep Sanctuary
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onComplete}
                  className="w-full h-12 rounded-2xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 font-semibold text-sm inline-flex items-center justify-center gap-2 active:scale-[0.98] transition"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  Check In — Done
                </button>
              )}

              <div className="flex items-center justify-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={onComplete}
                  className="px-4 h-10 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  Mark Checked In
                </button>
                {snoozeAllowed && (
                  <button
                    type="button"
                    disabled={snoozeUnlockIn > 0}
                    onClick={() => onSnooze(snoozeMinutes)}
                    className="px-4 h-10 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 disabled:opacity-60 whitespace-nowrap shrink-0"
                  >
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-500" />
                    {snoozeUnlockIn > 0 ? `Snooze locked (${snoozeUnlockIn}s)` : `Snooze ${snoozeMinutes}m`}
                  </button>
                )}
              </div>
              {category === 'Wake' && (
                <button
                  type="button"
                  onClick={() => {
                    onQuickAction('discipline');
                    onComplete();
                  }}
                  className="w-full h-10 rounded-xl text-xs font-semibold text-teal-600 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/30"
                >
                  Lock Morning Contract (3 Must-Wins) →
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
