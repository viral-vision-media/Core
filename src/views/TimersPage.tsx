import React, { useEffect, useRef, useState } from 'react';
import { Flag, Pause, Play, RotateCcw } from 'lucide-react';
import { MiniRing } from '../components/Charts';
import { CoreData } from '../types/core';
import { playReminderChime, playTone } from '../utils/audio';
import { toDateKey } from '../utils/date';

interface TimersPageProps {
  data: CoreData;
  onAddWorkoutMinutes: (dateKey: string, minutes: number, workoutType?: string) => void;
}

export const TimersPage: React.FC<TimersPageProps> = ({ data, onAddWorkoutMinutes }) => {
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

  // Classic Countdown
  const [cdTotal, setCdTotal] = useState(300);
  const [cdLeft, setCdLeft] = useState(300);
  const [cdRun, setCdRun] = useState(false);

  // Stopwatch
  const [swMs, setSwMs] = useState(0);
  const [swRun, setSwRun] = useState(false);
  const [laps, setLaps] = useState<number[]>([]);
  const swStartRef = useRef(0);

  useEffect(() => {
    if (!intervalRun) return;
    const id = window.setInterval(() => {
      setIntervalLeft((prev) => {
        if (prev <= 4 && prev > 1 && data.settings.soundAlerts) playTone(520, 0.08, 0.035);
        if (prev <= 1) {
          if (phase === 'Work') {
            if (curSet >= sets) {
              setIntervalRun(false);
              setPhase('Done');
              if (data.settings.soundAlerts) playReminderChime();
              onAddWorkoutMinutes(todayKey, Math.max(1, Math.round(((workSec + restSec) * sets) / 60)), 'HIIT Interval');
              return 0;
            }
            setPhase('Rest');
            if (data.settings.soundAlerts) playTone(392, 0.25, 0.06);
            return restSec;
          }
          setCurSet((s) => s + 1);
          setPhase('Work');
          if (data.settings.soundAlerts) playTone(659, 0.25, 0.06);
          return workSec;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [intervalRun, phase, curSet, sets, workSec, restSec, data.settings.soundAlerts, onAddWorkoutMinutes, todayKey]);

  useEffect(() => {
    if (!cdRun) return;
    const id = window.setInterval(() => {
      setCdLeft((prev) => {
        if (prev <= 1) {
          setCdRun(false);
          if (data.settings.soundAlerts) playReminderChime();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [cdRun, data.settings.soundAlerts]);

  useEffect(() => {
    if (!swRun) return;
    swStartRef.current = Date.now() - swMs;
    const id = window.setInterval(() => setSwMs(Date.now() - swStartRef.current), 50);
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
                <input
                  type="number"
                  min={5}
                  value={workSec}
                  onChange={(e) => {
                    const v = Math.max(5, Number(e.target.value) || 40);
                    setWorkSec(v);
                    if (!intervalRun && phase === 'Work') setIntervalLeft(v);
                  }}
                  className="mt-1 w-full bg-transparent font-mono font-bold text-lg focus:outline-none"
                />
              </label>
              <label className="block bg-slate-50 dark:bg-[#0D131B] p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800">
                <span className="text-slate-500">Rest (s)</span>
                <input
                  type="number"
                  min={5}
                  value={restSec}
                  onChange={(e) => setRestSec(Math.max(5, Number(e.target.value) || 20))}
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
            <div className="flex flex-wrap justify-center gap-2">
              {[60, 180, 300, 600, 900, 1500, 2700].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    setCdRun(false);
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
            <div className="relative flex items-center justify-center">
              <MiniRing value={cdTotal - cdLeft} max={cdTotal} size={250} strokeWidth={13} />
              <span className="absolute text-6xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {fmtMMSS(cdLeft)}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setCdRun((r) => !r)}
                className="h-13 px-8 rounded-2xl bg-teal-600 text-white text-sm font-semibold inline-flex items-center gap-2"
              >
                {cdRun ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                {cdRun ? 'Pause' : 'Start Timer'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setCdRun(false);
                  setCdLeft(cdTotal);
                }}
                className="h-13 w-13 rounded-2xl border border-slate-200 dark:border-slate-700 flex items-center justify-center"
                aria-label="Reset countdown"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            </div>
          </>
        )}

        {mode === 'stopwatch' && (
          <>
            <p className="text-6xl sm:text-7xl font-bold font-mono tabular-nums tracking-tight text-slate-900 dark:text-white py-6">
              {fmtSw(swMs)}
            </p>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setSwRun((r) => !r)}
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
                }}
                className="h-13 w-13 rounded-2xl border border-slate-200 dark:border-slate-700 flex items-center justify-center"
                aria-label="Reset stopwatch"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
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
      </section>
    </div>
  );
};
