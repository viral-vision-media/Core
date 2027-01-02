import React, { useEffect, useRef, useState } from 'react';
import { CommitNumberInput } from '../components/CommitNumberInput';
import { Check, Flag, Moon, Pause, Play, RotateCcw } from 'lucide-react';
import { MiniRing } from '../components/Charts';
import { CoreData } from '../types/core';
import { playReminderChime, playTone } from '../utils/audio';
import { toDateKey } from '../utils/date';
import { realNowMs, wall } from '../utils/clock';
import { NAP_PRESETS } from '../utils/sleepDebt';
import { recommendedNap } from '../utils/sleepDebt';
import { on as busOn, takePending } from '../utils/appBus';

interface TimersPageProps {
  data: CoreData;
  onAddWorkoutMinutes: (dateKey: string, minutes: number, workoutType?: string) => void;
  /** v3 */
  onToast?: (text: string, kind?: 'info' | 'success' | 'warn') => void;
}

export const TimersPage: React.FC<TimersPageProps> = ({ data, onAddWorkoutMinutes, onToast }) => {
  const [mode, setMode] = useState<'interval' | 'classic' | 'stopwatch'>('interval');
  const todayKey = toDateKey();

  // HIIT Interval
  const [workSec, setWorkSec] = useState(40);
  const [restSec, setRestSec] = useState(20);
  const [sets, setSets] = useState(6);
  const [curSet, setCurSet] = useState(1);
  const [phase, setPhase] = useState<'Work' | 'Rest' | 'Done'>('Work');
  const [intervalLeft, setIntervalLeft] = useState(40);
  const [intervalRun, setIntervalRun] = useState(false);
  const intervalEndsAtRef = useRef(0);
  const lastPipRef = useRef(-1);

  // Classic Countdown
  const [cdTotal, setCdTotal] = useState(300);
  const [cdLeft, setCdLeft] = useState(300);
  const [cdRun, setCdRun] = useState(false);
  const [customMinutes, setCustomMinutes] = useState(10);
  const [loggedNote, setLoggedNote] = useState('');
  // Guard so the "Log Xm" buttons can't add the same session twice.
  const [cdLogged, setCdLogged] = useState(false);
  const [swLogged, setSwLogged] = useState(false);
  const cdEndsAtRef = useRef(0);

  // Stopwatch
  const [swMs, setSwMs] = useState(0);
  const [swRun, setSwRun] = useState(false);
  const [laps, setLaps] = useState<number[]>([]);
  const swStartRef = useRef(0);

  // v3: cycle-safe naps (20 min power nap / 90 min full cycle) — buttons here, the Sleep page and the agent's start_nap.
  const startNap = (minutes: number) => {
    setMode('classic');
    setCdRun(false);
    setLoggedNote(`Nap timer: ${minutes} minutes.`);
    setCdLogged(false);
    setCdTotal(minutes * 60);
    setCdLeft(minutes * 60);
    setCdRun(true);
    onToast?.(`Nap timer started — ${minutes} min`, 'info');
  };
  useEffect(() => {
    const pending = takePending('napLaunch');
    if (pending) window.setTimeout(() => startNap(pending.minutes), 250);
    const off = busOn('napLaunch', ({ minutes }) => startNap(minutes));
    return off;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Drift-proof HIIT ticker
  useEffect(() => {
    if (!intervalRun) return;
    intervalEndsAtRef.current = realNowMs() + intervalLeft * 1000;
    lastPipRef.current = -1;
    const id = window.setInterval(() => {
      const rem = Math.max(0, Math.ceil((intervalEndsAtRef.current - realNowMs()) / 1000));
      setIntervalLeft(rem);
    }, 200);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intervalRun, phase, curSet]);

  // Pure HIIT phase & completion transitions
  useEffect(() => {
    if (!intervalRun) return;
    if (intervalLeft > 0 && intervalLeft <= 3 && lastPipRef.current !== intervalLeft) {
      lastPipRef.current = intervalLeft;
      if (data.settings.soundAlerts) playTone(520, 0.08, 0.035);
      return;
    }
    if (intervalLeft > 0) return;

    if (phase === 'Work') {
      if (curSet >= sets) {
        setIntervalRun(false);
        setPhase('Done');
        if (data.settings.soundAlerts) playReminderChime();
        const mins = Math.max(1, Math.round(((workSec + restSec) * sets) / 60));
        onAddWorkoutMinutes(todayKey, mins, 'HIIT Interval');
        setLoggedNote(`Logged ${mins}m HIIT workout.`);
        return;
      }
      intervalEndsAtRef.current = realNowMs() + restSec * 1000;
      setPhase('Rest');
      setIntervalLeft(restSec);
      if (data.settings.soundAlerts) playTone(392, 0.25, 0.06);
      return;
    }

    if (phase === 'Rest') {
      intervalEndsAtRef.current = realNowMs() + workSec * 1000;
      setCurSet((s) => s + 1);
      setPhase('Work');
      setIntervalLeft(workSec);
      if (data.settings.soundAlerts) playTone(659, 0.25, 0.06);
    }
  }, [
    curSet,
    data.settings.soundAlerts,
    intervalLeft,
    intervalRun,
    onAddWorkoutMinutes,
    phase,
    restSec,
    sets,
    todayKey,
    workSec,
  ]);

  // Drift-proof Classic countdown ticker
  useEffect(() => {
    if (!cdRun) return;
    cdEndsAtRef.current = realNowMs() + cdLeft * 1000;
    const id = window.setInterval(() => {
      const rem = Math.max(0, Math.ceil((cdEndsAtRef.current - realNowMs()) / 1000));
      setCdLeft(rem);
    }, 200);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cdRun]);

  useEffect(() => {
    if (cdRun && cdLeft === 0) {
      setCdRun(false);
      if (data.settings.soundAlerts) playReminderChime();
    }
  }, [cdRun, cdLeft, data.settings.soundAlerts]);

  useEffect(() => {
    if (!swRun) return;
    swStartRef.current = realNowMs() - swMs;
    const id = window.setInterval(() => setSwMs(realNowMs() - swStartRef.current), 50);
    return () => window.clearInterval(id);
  }, [swRun]); // eslint-disable-line react-hooks/exhaustive-deps

  const fmtMMSS = (sec: number) =>
    `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;

  const fmtSw = (ms: number) => {
    const mins = Math.floor(ms / 60000);
    const secs = Math.floor((ms % 60000) / 1000);
    const tenths = Math.floor((ms % 1000) / 100);
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono text-teal-600 dark:text-teal-400">Time Controls</p>
          <h1 className="mt-1 text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
            Timers & Stopwatch
          </h1>
          <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
            Dedicated HIIT gym intervals, classic countdown, and precision lap stopwatch.
          </p>
        </div>

        <div className="inline-flex p-1 rounded-2xl bg-slate-200/70 dark:bg-slate-800/80 self-start">
          {(
            [
              { id: 'interval', label: 'HIIT Interval' },
              { id: 'classic', label: 'Classic' },
              { id: 'stopwatch', label: 'Stopwatch' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMode(tab.id)}
              className={`px-4 py-2 text-xs font-medium rounded-xl transition-colors whitespace-nowrap ${
                mode === tab.id
                  ? 'bg-white dark:bg-[#121820] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-8 sm:p-12 flex flex-col items-center gap-8">
            <div className="flex flex-wrap items-center justify-center gap-2 mb-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 inline-flex items-center gap-1"><Moon className="w-3 h-3" /> Naps</span>
              {NAP_PRESETS.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => startNap(n.minutes)}
                  title={`${n.note}${recommendedNap(wall(), data.settings.bedTime).id === n.id ? ' — recommended now' : ''}`}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-indigo-300 dark:border-indigo-500/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/10 active:scale-95 transition"
                >
                  {n.label} · {n.minutes}m
                </button>
              ))}
            </div>
        {mode === 'interval' && (
          <>
            <div className="relative flex items-center justify-center">
              <MiniRing
                value={phase === 'Work' ? workSec - intervalLeft : phase === 'Rest' ? restSec - intervalLeft : 1}
                max={phase === 'Work' ? workSec : phase === 'Rest' ? restSec : 1}
                size={250}
                strokeWidth={13}
                colorClass={phase === 'Rest' ? 'stroke-sky-500' : phase === 'Done' ? 'stroke-emerald-500' : 'stroke-amber-500'}
              />
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  {phase === 'Done' ? 'Session Complete' : `${phase} · Set ${curSet}/${sets}`}
                </span>
                <span className="mt-1 text-6xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {fmtMMSS(intervalLeft)}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3 w-full max-w-md text-xs">
              <label className="block bg-slate-50 dark:bg-[#0D131B] p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800">
                <span className="text-slate-500">Work (s)</span>
                <CommitNumberInput
                  value={workSec}
                  fallback={40}
                  min={5}
                  max={3600}
                  onCommit={(v) => {
                    setWorkSec(v);
                    if (!intervalRun && phase === 'Work') setIntervalLeft(v);
                  }}
                  ariaLabel="Work interval seconds"
                  className="mt-1 w-full bg-transparent font-mono font-bold text-lg focus:outline-none"
                />
              </label>
              <label className="block bg-slate-50 dark:bg-[#0D131B] p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800">
                <span className="text-slate-500">Rest (s)</span>
                <CommitNumberInput
                  value={restSec}
                  fallback={20}
                  min={5}
                  max={3600}
                  onCommit={setRestSec}
                  ariaLabel="Rest interval seconds"
                  className="mt-1 w-full bg-transparent font-mono font-bold text-lg focus:outline-none"
                />
              </label>
              <label className="block bg-slate-50 dark:bg-[#0D131B] p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800">
                <span className="text-slate-500">Sets</span>
                <input
                  type="number"
                  min={1}
                  value={sets}
                  onChange={(e) => setSets(Math.max(1, Number(e.target.value) || 6))}
                  className="mt-1 w-full bg-transparent font-mono font-bold text-lg focus:outline-none"
                />
              </label>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  if (phase === 'Done') {
                    setCurSet(1);
                    setPhase('Work');
                    setIntervalLeft(workSec);
                  }
                  setIntervalRun((r) => !r);
                }}
                className="h-13 px-8 rounded-2xl bg-teal-600 text-white text-sm font-semibold inline-flex items-center gap-2 hover:bg-teal-700 active:scale-95 transition"
              >
                {intervalRun ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                {intervalRun ? 'Pause' : 'Start Interval'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setIntervalRun(false);
                  setCurSet(1);
                  setPhase('Work');
                  setIntervalLeft(workSec);
                }}
                className="h-13 w-13 rounded-2xl border border-slate-200 dark:border-slate-700 flex items-center justify-center"
                aria-label="Reset interval"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            </div>
          </>
        )}

        {mode === 'classic' && (
          <>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {[60, 180, 300, 600, 900, 1500, 2700].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    setCdRun(false);
                    setLoggedNote('');
                    setCdLogged(false);
                    setCdTotal(s);
                    setCdLeft(s);
                  }}
                  className={`px-3.5 py-2 rounded-xl text-xs font-mono ${
                    cdTotal === s
                      ? 'bg-slate-900 text-white dark:bg-teal-500 dark:text-slate-950'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {s / 60}m
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const mins = Math.max(1, Math.min(180, Math.round(customMinutes) || 1));
                  setCdRun(false);
                  setLoggedNote('');
                  setCdLogged(false);
                  setCdTotal(mins * 60);
                  setCdLeft(mins * 60);
                }}
                className="inline-flex items-center gap-1"
              >
                <input
                  type="number"
                  min={1}
                  max={180}
                  value={customMinutes}
                  onChange={(e) => setCustomMinutes(Number(e.target.value))}
                  aria-label="Custom minutes"
                  className="w-16 h-9 px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-xs font-mono text-center"
                />
                <button
                  type="submit"
                  className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium hover:border-teal-500/60"
                >
                  Set m
                </button>
              </form>
            </div>
            <div className="relative flex items-center justify-center">
              <MiniRing value={cdTotal - cdLeft} max={cdTotal} size={250} strokeWidth={13} />
              <span className="absolute text-6xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {fmtMMSS(cdLeft)}
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => {
                  if (cdLeft === 0) setCdLeft(cdTotal);
                  setLoggedNote('');
                  setCdRun((r) => !r);
                }}
                className="h-13 px-8 rounded-2xl bg-teal-600 text-white text-sm font-semibold inline-flex items-center gap-2"
              >
                {cdRun ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                {cdRun ? 'Pause' : 'Start Timer'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setCdRun(false);
                  setCdLogged(false);
                  setCdLeft(cdTotal);
                }}
                className="h-13 w-13 rounded-2xl border border-slate-200 dark:border-slate-700 flex items-center justify-center"
                aria-label="Reset countdown"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
              {cdLeft === 0 && !cdLogged && (
                <button
                  type="button"
                  onClick={() => {
                    const mins = Math.max(1, Math.round(cdTotal / 60));
                    onAddWorkoutMinutes(todayKey, mins, 'Timed Session');
                    setCdLogged(true);
                    setLoggedNote(`Logged ${mins}m session to today's workout.`);
                  }}
                  className="h-13 px-4 rounded-2xl border border-emerald-500/60 text-emerald-700 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Check className="w-4 h-4" /> Log {Math.max(1, Math.round(cdTotal / 60))}m Workout
                </button>
              )}
            </div>
          </>
        )}

        {mode === 'stopwatch' && (
          <>
            <p className="text-6xl sm:text-7xl font-bold font-mono tabular-nums tracking-tight text-slate-900 dark:text-white py-6">
              {fmtSw(swMs)}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setLoggedNote('');
                  setSwRun((r) => !r);
                }}
                className="h-13 px-8 rounded-2xl bg-teal-600 text-white text-sm font-semibold inline-flex items-center gap-2"
              >
                {swRun ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                {swRun ? 'Pause' : 'Start'}
              </button>
              <button
                type="button"
                onClick={() => setLaps((prev) => [swMs, ...prev].slice(0, 10))}
                disabled={swMs === 0}
                className="h-13 px-5 rounded-2xl border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-40"
              >
                <Flag className="w-4 h-4" /> Lap
              </button>
              <button
                type="button"
                onClick={() => {
                  setSwRun(false);
                  setSwMs(0);
                  setLaps([]);
                  setSwLogged(false);
                }}
                className="h-13 w-13 rounded-2xl border border-slate-200 dark:border-slate-700 flex items-center justify-center"
                aria-label="Reset stopwatch"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
              {swMs >= 60000 && !swRun && !swLogged && (
                <button
                  type="button"
                  onClick={() => {
                    const mins = Math.max(1, Math.round(swMs / 60000));
                    onAddWorkoutMinutes(todayKey, mins, 'Stopwatch Session');
                    setSwLogged(true);
                    setLoggedNote(`Logged ${mins}m stopwatch workout.`);
                  }}
                  className="h-13 px-4 rounded-2xl border border-emerald-500/60 text-emerald-700 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Check className="w-4 h-4" /> Log {Math.max(1, Math.round(swMs / 60000))}m
                </button>
              )}
            </div>
            {laps.length > 0 && (
              <div className="w-full max-w-sm divide-y divide-slate-100 dark:divide-slate-800 text-xs font-mono tabular-nums">
                {laps.map((ms, i) => (
                  <div key={`${ms}-${i}`} className="py-2.5 flex justify-between text-slate-600 dark:text-slate-300">
                    <span>Lap {laps.length - i}</span>
                    <span>{fmtSw(ms)}</span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
        {loggedNote && (
          <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">{loggedNote}</p>
        )}
      </section>
    </div>
  );
};
