import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Pause, Play, X } from 'lucide-react';
import type { Routine, RoutineStep, UserSettings } from '../../types/core';
import { speakCoachSpeech, stopActiveSpeech } from '../../utils/audio';
import { haptic } from '../../utils/haptics';
import { completeLine, formatCountdown, nextStepIndex, runModeTotalMinutes, stepLine, stepSeconds, timeUpLine } from '../../utils/runMode';

interface RunRoutineModalProps {
  routine: Routine;
  settings: Partial<UserSettings>;
  voice: boolean;
  onToggleStep: (routineId: string, stepId: string) => void;
  onClose: () => void;
}

/**
 * v4 Run mode: full-screen, one step at a time, with a per-step countdown and the coach
 * voice calling each step. The timer runs only while this overlay is open (battery-safe).
 */
export function RunRoutineModal({ routine, settings, voice, onToggleStep, onClose }: RunRoutineModalProps) {
  const [index, setIndex] = useState(() => nextStepIndex(routine.steps, 0));
  const [remaining, setRemaining] = useState(() => stepSeconds(routine.steps, nextStepIndex(routine.steps, 0)));
  const [paused, setPaused] = useState(false);
  const [finished, setFinished] = useState(false);
  const spokenRef = useRef('');

  const cur: RoutineStep | undefined = index >= 0 ? routine.steps[index] : undefined;
  const done = routine.steps.filter((s) => s.done).length;
  const total = routine.steps.length;
  const stepTotal = cur ? stepSeconds(routine.steps, index) : 1;

  const say = useCallback(
    (text: string) => {
      if (!voice || !text) return;
      void speakCoachSpeech(text, settings, undefined, { isCue: true });
    },
    [voice, settings],
  );

  const spokenKey = cur ? `${routine.id}:${cur.id}` : `${routine.id}:done`;
  useEffect(() => {
    if (!cur) return;
    if (spokenRef.current === spokenKey) return;
    spokenRef.current = spokenKey;
    say(stepLine(cur.title, index, total, routine.steps));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spokenKey]);

  useEffect(() => {
    if (finished) {
      say(completeLine(routine.title, routine.steps));
      const t = window.setTimeout(() => onClose(), 3200);
      return () => window.clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finished]);

  const isZero = remaining <= 0;
  // 1-second tick, only while a step is running and the overlay is open
  useEffect(() => {
    if (!cur || paused || finished || isZero) return;
    const id = window.setInterval(() => setRemaining((r) => Math.max(0, r - 1)), 1000);
    return () => window.clearInterval(id);
  }, [spokenKey, paused, finished, isZero]);

  // time's up — say what comes next (once per step)
  useEffect(() => {
    if (!cur || paused || finished || !isZero) return;
    haptic('warn', settings);
    const after = routine.steps.map((s) => (s.id === cur.id ? { ...s, done: true } : s));
    const nextIdx = nextStepIndex(after, index + 1);
    say(timeUpLine(nextIdx >= 0 ? routine.steps[nextIdx]?.title || null : null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isZero, paused, finished, spokenKey]);

  useEffect(() => () => stopActiveSpeech(), []);

  const advance = (markDone: boolean) => {
    if (!cur) return;
    haptic('tap', settings);
    const after = routine.steps.map((s) => (s.id === cur.id && markDone ? { ...s, done: true } : s));
    if (markDone && !cur.done) onToggleStep(routine.id, cur.id);
    const nextIdx = nextStepIndex(after, index + 1);
    if (nextIdx < 0) setFinished(true);
    else {
      setIndex(nextIdx);
      setRemaining(stepSeconds(routine.steps, nextIdx));
    }
  };

  const pct = stepTotal > 0 ? remaining / stepTotal : 0;
  const ring = 2 * Math.PI * 54;

  if (finished || !cur) {
    return (
      <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-6" role="dialog" aria-modal="true" aria-label="Routine complete">
        <div className="w-full max-w-sm bg-white dark:bg-[#121820] rounded-3xl p-8 text-center space-y-4 animate-slide-up">
          <div className="mx-auto h-16 w-16 rounded-full bg-teal-500 flex items-center justify-center">
            <Check className="w-8 h-8 text-white stroke-[3]" />
          </div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-white">{routine.title} complete</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {runModeTotalMinutes(routine.steps) ? `${runModeTotalMinutes(routine.steps)} minutes, ` : ''}all steps done.
          </p>
          <button type="button" onClick={onClose} className="h-11 px-6 rounded-xl bg-teal-600 text-white text-sm font-semibold">
            Back to routines
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/85 backdrop-blur-sm p-5" role="dialog" aria-modal="true" aria-label={`Run ${routine.title}`}>
      <button type="button" onClick={onClose} aria-label="End run" className="absolute top-4 right-4 h-11 w-11 rounded-full bg-white/10 text-white flex items-center justify-center">
        <X className="w-5 h-5" />
      </button>
      <div className="w-full max-w-md space-y-6 text-center">
        <p className="text-xs font-mono uppercase tracking-widest text-teal-300">
          {routine.title} · step {index + 1} of {total}
        </p>
        <div className="relative mx-auto h-56 w-56">
          <svg viewBox="0 0 120 120" className="h-56 w-56 -rotate-90">
            <circle cx="60" cy="60" r="54" fill="none" strokeWidth="7" className="stroke-white/10" />
            <circle cx="60" cy="60" r="54" fill="none" strokeWidth="7" strokeLinecap="round" className="stroke-teal-400 transition-[stroke-dashoffset] duration-1000 ease-linear" strokeDasharray={ring} strokeDashoffset={ring * (1 - pct)} />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="font-mono text-5xl font-bold text-white tabular-nums">{formatCountdown(remaining)}</span>
            {paused && <span className="mt-1 text-[11px] font-semibold uppercase tracking-widest text-amber-300">paused</span>}
          </div>
        </div>
        <h2 className="text-2xl font-bold text-white leading-tight px-2">{cur.title}</h2>
        <p className="text-xs text-slate-400 h-4">{cur.minutes > 0 ? `${cur.minutes} min planned` : 'free pace'}</p>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setPaused((p) => !p)} aria-label={paused ? 'Resume timer' : 'Pause timer'} className="h-12 w-12 rounded-2xl bg-white/10 text-white flex items-center justify-center active:scale-95 transition">
            {paused ? <Play className="w-5 h-5" /> : <Pause className="w-5 h-5" />}
          </button>
          <button type="button" onClick={() => advance(false)} className="h-12 flex-1 rounded-2xl border border-white/20 text-white text-sm font-semibold active:scale-[0.98] transition">
            Skip
          </button>
          <button type="button" onClick={() => advance(true)} className="h-12 flex-1 rounded-2xl bg-teal-500 text-slate-950 text-sm font-bold active:scale-[0.98] transition">
            Done →
          </button>
        </div>
        <p className="text-[11px] text-slate-500">{done}/{total} steps done{voice ? ' · coach voice on' : ''}</p>
      </div>
    </div>
  );
}
