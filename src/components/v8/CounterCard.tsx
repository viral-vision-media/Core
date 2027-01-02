import React, { useState } from 'react';
import { Flame, Minus, Plus, RotateCcw, Target, Trash2, TrendingUp } from 'lucide-react';
import type { Counter } from '../../types/core';
import { daysBetween } from '../../utils/date';
import { wallOf } from '../../utils/clock';
import { bestValue, counterIconEmoji, counterIconFor, dailyTotals, sparkline, todayDelta } from '../../utils/counterStats';

export interface CounterCardProps {
  counter: Counter;
  onStep: (id: string, delta: number) => void;
  onReset: (id: string) => void;
  onDelete: (id: string) => void;
  /** Seconds the reset button waits before it fires (quit streaks get a friction delay). */
  resetDelaySeconds?: number;
}

/**
 * v8: the counter card that explains itself — a big number, what it means ("+12 today", "3 days
 * since you started", "5 to your goal"), a goal ring, a 14-day activity strip and a sparkline of
 * the last changes. Before v8 a counter was a number with two buttons and nothing else.
 */
export const CounterCard: React.FC<CounterCardProps> = ({ counter, onStep, onReset, onDelete, resetDelaySeconds = 0 }) => {
  const [confirmReset, setConfirmReset] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const isStreak = counter.kind === 'streak';
  const value = isStreak ? daysBetween(counter.startedAt) : counter.value;
  const goal = counter.goal || 0;
  const ratio = goal ? Math.min(1, value / goal) : 0;
  const delta = isStreak ? 0 : todayDelta(counter);
  const best = isStreak ? Math.max(value, counter.best || 0) : bestValue(counter);
  const icon = counterIconFor(counter.title);
  const emoji = counterIconEmoji(icon);
  const line = sparkline(counter, 24);
  const bars = dailyTotals(counter, 14);
  const maxBar = Math.max(1, ...bars.map((b) => b.total));
  const toGo = goal ? Math.max(0, goal - value) : 0;
  const r = 30;
  const c = 2 * Math.PI * r;

  const reset = () => {
    if (resetDelaySeconds > 0 && !confirmReset) {
      setConfirmReset(resetDelaySeconds);
      return;
    }
    onReset(counter.id);
    setConfirmReset(0);
  };
  React.useEffect(() => {
    if (confirmReset <= 0) return;
    const t = window.setTimeout(() => setConfirmReset((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [confirmReset]);

  return (
    <div className="relative overflow-hidden bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-4 sm:p-5 flex flex-col gap-3 shadow-xs">
      {/* header */}
      <div className="flex items-start gap-3">
        <span className="h-11 w-11 rounded-2xl bg-gradient-to-br from-indigo-500/15 to-violet-500/15 flex items-center justify-center text-2xl shrink-0" aria-hidden="true">{emoji}</span>
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-mono uppercase tracking-wider text-indigo-600 dark:text-indigo-300">{isStreak ? 'Clean streak' : 'Counter'}</p>
          <p className="text-sm font-bold text-slate-900 dark:text-white truncate">{counter.title}</p>
        </div>
        <button type="button" onClick={() => onDelete(counter.id)} className="h-8 w-8 rounded-lg text-slate-300 hover:text-rose-500 hover:bg-rose-500/10 flex items-center justify-center" aria-label={`Delete ${counter.title}`}><Trash2 className="h-4 w-4" /></button>
      </div>

      {/* the number + ring */}
      <div className="flex items-center gap-4">
        <div className="relative shrink-0">
          <svg width="78" height="78" viewBox="0 0 78 78" aria-hidden="true">
            <circle cx="39" cy="39" r={r} fill="none" stroke="currentColor" className="text-slate-100 dark:text-slate-800" strokeWidth="7" />
            {goal > 0 && (
              <circle cx="39" cy="39" r={r} fill="none" stroke="url(#cgrad)" strokeWidth="7" strokeLinecap="round" strokeDasharray={`${c * ratio} ${c}`} transform="rotate(-90 39 39)" className="transition-[stroke-dasharray] duration-500" />
            )}
            <defs><linearGradient id="cgrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stopColor="#6366f1" /><stop offset="100%" stopColor="#a855f7" /></linearGradient></defs>
          </svg>
          <span className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white leading-none">{value}</span>
            {goal > 0 && <span className="text-[9px] font-mono text-slate-400 mt-0.5">/ {goal}</span>}
          </span>
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
            <span className="font-semibold text-slate-700 dark:text-slate-200">{counter.unit || (isStreak ? 'days' : 'count')}</span>
            {isStreak ? ` · since ${wallOf(new Date(counter.startedAt)).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : delta > 0 ? <span className="text-emerald-600 dark:text-emerald-400 font-semibold"> · +{delta} today</span> : ' · nothing yet today'}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1 flex-wrap">
            {goal > 0 && toGo > 0 ? (
              <><Target className="h-3 w-3 text-indigo-500" /> {toGo} {counter.unit || 'to go'}</>
            ) : goal > 0 ? (
              <span className="text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1"><Target className="h-3 w-3" /> goal reached</span>
            ) : null}
            {goal > 0 && <span>·</span>}
            <span className="inline-flex items-center gap-0.5"><TrendingUp className="h-3 w-3 text-amber-500" /> best {best}</span>
          </p>
        </div>
      </div>

      {/* 14-day activity strip */}
      {!isStreak && (
        <div className="flex items-end gap-[3px] h-8" aria-label="Last 14 days">
          {bars.map((b, i) => (
            <span key={b.dateKey} title={`${b.dateKey}: ${b.total}`} className={`flex-1 rounded-sm ${i === bars.length - 1 ? 'bg-indigo-500' : b.total > 0 ? 'bg-indigo-400/80' : 'bg-slate-200 dark:bg-slate-800'}`} style={{ height: `${b.total > 0 ? Math.max(20, (b.total / maxBar) * 100) : 12}%` }} />
          ))}
        </div>
      )}

      {/* controls */}
      <div className="flex items-center gap-2">
        {!isStreak ? (
          <>
            <button type="button" onClick={() => onStep(counter.id, -counter.step)} className="h-12 flex-1 rounded-2xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-white flex items-center justify-center gap-1.5 active:scale-95 transition font-mono tabular-nums" aria-label={`Subtract ${counter.step}`}>
              <Minus className="h-4 w-4" />{counter.step}
            </button>
            <button type="button" onClick={() => onStep(counter.id, counter.step)} className="h-12 flex-[1.6] rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white font-bold flex items-center justify-center gap-1.5 active:scale-95 transition shadow-lg shadow-indigo-500/25 font-mono tabular-nums" aria-label={`Add ${counter.step}`}>
              <Plus className="h-5 w-5" />{counter.step}
            </button>
          </>
        ) : (
          <div className="flex-1 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center gap-2 text-emerald-700 dark:text-emerald-300 text-xs font-semibold">
            <Flame className="h-4 w-4" /> Auto-counted every clean day
          </div>
        )}
        <button type="button" onClick={reset} className={`h-12 px-3 rounded-2xl flex items-center gap-1.5 text-[11px] font-semibold transition ${confirmReset ? 'bg-rose-500 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-rose-500'}`} aria-label="Reset counter">
          <RotateCcw className="h-4 w-4" />
          {confirmReset ? `${confirmReset}s` : isStreak ? 'Break' : 'Reset'}
        </button>
      </div>
      {confirmReset > 0 && <p className="text-[10px] text-rose-500 -mt-2">Breaking a streak is permanent — the button fires in {confirmReset}s. Tap again now to break it.</p>}

      {/* sparkline (tap to toggle) */}
      {line.length > 2 && (
        <button type="button" onClick={() => setExpanded((v) => !v)} className="text-[10px] text-slate-400 hover:text-slate-600 text-left" aria-expanded={expanded}>
          {expanded ? 'Hide' : 'Show'} history ({line.length} changes)
        </button>
      )}
      {expanded && line.length > 1 && (
        <svg viewBox={`0 0 ${line.length * 10} 40`} className="w-full h-10" preserveAspectRatio="none" aria-label="Value history">
          <polyline fill="none" stroke="#6366f1" strokeWidth="2" strokeLinejoin="round" points={line.map((v, i) => `${i * 10 + 1},${38 - (v / Math.max(1, ...line)) * 34}`).join(' ')} />
          {line.map((v, i) => <circle key={i} cx={i * 10 + 1} cy={38 - (v / Math.max(1, ...line)) * 34} r="1.6" fill="#6366f1" />)}
        </svg>
      )}
    </div>
  );
};

export default CounterCard;
