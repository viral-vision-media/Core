import React, { useMemo } from 'react';
import { Award, Flame, TrendingDown, TrendingUp, Trophy } from 'lucide-react';
import type { CoreData, Goal } from '../../types/core';
import { addDays, getLastNDays, isHabitComplete, toDateKey } from '../../utils/date';
import { wallOf } from '../../utils/clock';
import { habitStreak } from '../../utils/recurrence';
import { cleanDays } from '../../utils/quitEngine';
import { rankState } from '../../utils/xp';

/** One day's growth score 0..100: habits, a workout, focus, water, journal / review, a clean quit clock. */
export function dayGrowthScore(data: CoreData, key: string): { score: number; parts: number } {
  const log = data.habitLogs?.[key] || {};
  const daily = data.dailyLogs?.[key];
  const habits = data.habits.length ? data.habits.filter((h) => isHabitComplete(h, log[h.id])).length / data.habits.length : 0;
  const workout = (daily?.workoutMinutes || 0) > 0 ? 1 : 0;
  const focus = (daily?.focusMinutes || 0) >= 25 ? 1 : (daily?.focusMinutes || 0) > 0 ? 0.5 : 0;
  const water = data.settings.waterGoalMl > 0 && (daily?.waterMl || 0) >= data.settings.waterGoalMl ? 1 : (daily?.waterMl || 0) > 0 ? 0.4 : 0;
  const reflect = (data.journal || []).some((j) => j.date === key) || data.dayReviews?.[key] ? 1 : 0;
  const quitList = data.quitHabits || [];
  const relapsed = (data.triggers || []).some((t) => t.kind === 'relapse' && toDateKey(wallOf(new Date(t.timestamp))) === key);
  const clean = quitList.length ? (relapsed ? 0 : 1) : 0;
  const parts = [habits * 40, workout * 20, focus * 15, water * 10, reflect * 10, clean * 5];
  return { score: Math.round(parts.reduce((a, b) => a + b, 0)), parts: parts.filter((p) => p > 0).length };
}

export interface GrowthDay {
  key: string;
  score: number;
  /** Anything at all was logged that day. */
  active: boolean;
}

export function growthSeries(data: CoreData, days = 84, today = toDateKey()): GrowthDay[] {
  return getLastNDays(today, days).map((key) => {
    const log = data.habitLogs?.[key];
    const daily = data.dailyLogs?.[key];
    const active = Boolean(log && Object.keys(log).length) || Boolean(daily && Object.keys(daily || {}).length > 3);
    return { key, score: active ? dayGrowthScore(data, key).score : 0, active };
  });
}

/**
 * v8: the growth dashboard — one screen that answers "am I growing?": the 12-week growth heatmap
 * with month labels, the 30-day trend with its direction, the personal records, the live streaks
 * and the goal rings. Everything is computed on the device from the user's own logs.
 */
export const GrowthDashboard: React.FC<{ data: CoreData }> = ({ data }) => {
  const today = toDateKey();
  const series = useMemo(() => growthSeries(data, 84, today), [data, today]);
  const last30 = series.slice(-30);
  const prev30 = series.slice(-60, -30);
  const avg = (xs: GrowthDay[]) => (xs.length ? Math.round(xs.reduce((s, x) => s + x.score, 0) / xs.length) : 0);
  const avgNow = avg(last30);
  const avgBefore = avg(prev30);
  const delta = avgNow - avgBefore;
  const best = series.reduce((b, x) => (x.score > b.score ? x : b), series[0]);
  const activeDays = series.filter((x) => x.active).length;
  const rank = useMemo(() => rankState(data), [data]);
  const streaks = useMemo(
    () =>
      data.habits
        .map((h) => ({ title: h.title, ...habitStreak(h, data.habitLogs, today) }))
        .filter((s) => s.current > 0)
        .sort((a, b) => b.current - a.current)
        .slice(0, 4),
    [data, today]
  );
  const quits = useMemo(() => (data.quitHabits || []).map((q) => ({ title: q.title, days: cleanDays(q.startedAt) })).sort((a, b) => b.days - a.days).slice(0, 3), [data]);
  const goals = useMemo(
    () =>
      (data.goals || [])
        .filter((g) => g.target > 0 && g.current < g.target)
        .sort((a, b) => b.current / b.target - a.current / a.target)
        .slice(0, 4),
    [data]
  );
  const perfectDays = series.filter((x) => x.score >= 90).length;

  // 12-week grid: 7 rows (Mon..Sun) × 12 columns, oldest first, starting on a Monday.
  const first = addDays(today, -83);
  const firstDate = new Date(`${first}T12:00:00`);
  const offset = (firstDate.getDay() + 6) % 7;
  const gridStart = addDays(first, -offset);
  const cells = useMemo(() => {
    const map = new Map(series.map((d) => [d.key, d]));
    const out: Array<GrowthDay & { future: boolean }> = [];
    for (let i = 0; i < 84 + offset; i++) {
      const key = addDays(gridStart, i);
      out.push({ score: 0, active: false, ...(map.get(key) || {}), key, future: key > today });
    }
    return out;
  }, [series, gridStart, offset, today]);
  const columns: Array<Array<(GrowthDay & { future: boolean })>> = [];
  for (let i = 0; i < cells.length; i += 7) columns.push(cells.slice(i, i + 7));
  const monthLabels = columns.map((col, i) => {
    const d = new Date(`${col[0].key}T12:00:00`);
    const prev = i > 0 ? new Date(`${columns[i - 1][0].key}T12:00:00`) : null;
    return prev && prev.getMonth() === d.getMonth() ? '' : d.toLocaleDateString(undefined, { month: 'short' });
  });

  const level = (s: number) => (s >= 80 ? 'bg-emerald-500' : s >= 60 ? 'bg-emerald-400' : s >= 40 ? 'bg-emerald-300 dark:bg-emerald-500/70' : s > 0 ? 'bg-emerald-200 dark:bg-emerald-500/40' : 'bg-slate-100 dark:bg-slate-800');

  return (
    <section className="space-y-4" aria-label="Growth">
      {/* Hero: trend */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="sm:col-span-2 rounded-3xl bg-gradient-to-br from-slate-900 via-slate-900 to-teal-900 text-white p-5 relative overflow-hidden">
          <div className="absolute -right-10 -top-10 h-44 w-44 rounded-full bg-teal-500/20 blur-3xl" aria-hidden="true" />
          <p className="text-[11px] font-mono uppercase tracking-wider text-teal-300">Growth · last 30 days</p>
          <div className="flex items-end gap-3 mt-1">
            <p className="text-5xl font-bold font-mono tabular-nums leading-none">{avgNow}</p>
            <span className="text-sm text-white/60 mb-1">/ 100</span>
            <span className={`mb-1 text-xs font-bold inline-flex items-center gap-1 px-2 py-0.5 rounded-lg ${delta >= 0 ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'}`}>
              {delta >= 0 ? <TrendingUp className="h-3.5 w-3.5" /> : <TrendingDown className="h-3.5 w-3.5" />} {delta >= 0 ? '+' : ''}{delta} vs the month before
            </span>
          </div>
          <p className="text-xs text-white/70 mt-2">{avgNow >= 75 ? 'Strong month — this is what compounding looks like.' : avgNow >= 50 ? 'Solid. One more habit done daily would move this a lot.' : 'Early days. Log a few things daily and the line starts climbing.'}</p>
          {/* mini bars */}
          <div className="flex items-end gap-[2px] h-12 mt-4" aria-hidden="true">
            {last30.map((d) => (
              <span key={d.key} title={`${d.key}: ${d.score}`} className={`flex-1 rounded-sm ${d.key === today ? 'bg-teal-300' : d.score >= 80 ? 'bg-emerald-400' : d.score >= 40 ? 'bg-emerald-500/70' : d.active ? 'bg-emerald-700/70' : 'bg-white/10'}`} style={{ height: `${Math.max(8, d.score)}%` }} />
            ))}
          </div>
        </div>
        <div className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-4 flex flex-col gap-3">
          <p className="text-[11px] font-mono uppercase tracking-wider text-slate-500">Records</p>
          <Record icon={<Trophy className="h-4 w-4 text-amber-500" />} label="Best day" value={best ? `${best.score}` : '—'} sub={best && best.score > 0 ? best.key : 'log a day'} />
          <Record icon={<Award className="h-4 w-4 text-emerald-500" />} label="Perfect days (90+)" value={`${perfectDays}`} sub="in 12 weeks" />
          <Record icon={<Flame className="h-4 w-4 text-orange-500" />} label="Active days" value={`${activeDays}`} sub="of 84" />
          <Record icon={<TrendingUp className="h-4 w-4 text-teal-500" />} label="Level" value={`${rank.level}`} sub={rank.rank} />
        </div>
      </div>

      {/* 12-week heatmap */}
      <div className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-4 sm:p-5">
        <div className="flex items-center justify-between">
          <p className="text-sm font-bold text-slate-900 dark:text-white">Growth heatmap · 12 weeks</p>
          <div className="flex items-center gap-1 text-[10px] text-slate-400">
            less {[0, 40, 60, 80].map((t, i) => <span key={t} className={`h-3 w-3 rounded-sm ${level(i === 0 ? 0 : t)}`} />)} more
          </div>
        </div>
        <div className="overflow-x-auto no-scrollbar -mx-1 px-1 mt-3">
          <div className="inline-grid gap-[3px]" style={{ gridTemplateColumns: `auto repeat(${columns.length}, 1fr)` }}>
            <span />
            {monthLabels.map((m, i) => <span key={i} className="text-[9px] font-mono text-slate-400 h-3 leading-3">{m}</span>)}
            {['M', '', 'W', '', 'F', '', 'S'].map((d, r) => (
              <React.Fragment key={r}>
                <span className="text-[9px] font-mono text-slate-400 pr-1 leading-none flex items-center">{d}</span>
                {columns.map((col, c) => {
                  const cell = col[r];
                  return <span key={c} title={cell ? `${cell.key}: ${cell.score}` : ''} className={`h-3.5 w-3.5 rounded-[3px] ${cell?.future ? 'bg-transparent' : level(cell?.score || 0)} ${cell?.key === today ? 'ring-2 ring-teal-400' : ''}`} />;
                })}
              </React.Fragment>
            ))}
          </div>
        </div>
      </div>

      {/* Streaks + goals */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-4 space-y-2">
          <p className="text-sm font-bold text-slate-900 dark:text-white">Live streaks</p>
          {streaks.length === 0 && quits.length === 0 && <p className="text-xs text-slate-400">Complete a habit today to start one.</p>}
          {streaks.map((s) => (
            <div key={s.title} className="flex items-center gap-2 text-sm">
              <Flame className={`h-4 w-4 ${s.current >= 14 ? 'text-orange-500' : 'text-amber-400'}`} />
              <span className="flex-1 truncate text-slate-800 dark:text-slate-100">{s.title}</span>
              <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-white">{s.current}d</span>
              <span className="text-[10px] text-slate-400 font-mono w-12 text-right">best {s.best}</span>
            </div>
          ))}
          {quits.map((q) => (
            <div key={q.title} className="flex items-center gap-2 text-sm">
              <Award className="h-4 w-4 text-emerald-500" />
              <span className="flex-1 truncate text-slate-800 dark:text-slate-100">Clean · {q.title}</span>
              <span className="font-mono tabular-nums font-bold text-emerald-600 dark:text-emerald-400">{q.days}d</span>
            </div>
          ))}
        </div>
        <div className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-4 space-y-3">
          <p className="text-sm font-bold text-slate-900 dark:text-white">Goals in progress</p>
          {goals.length === 0 && <p className="text-xs text-slate-400">Every goal is done — or none yet. Set one on the Goals page.</p>}
          {goals.map((g) => <GoalRing key={g.id} goal={g} />)}
        </div>
      </div>
    </section>
  );
};

const Record: React.FC<{ icon: React.ReactNode; label: string; value: string; sub: string }> = ({ icon, label, value, sub }) => (
  <div className="flex items-center gap-2">
    {icon}
    <div className="flex-1 min-w-0">
      <p className="text-[11px] text-slate-500 truncate">{label}</p>
      <p className="text-[10px] text-slate-400 truncate">{sub}</p>
    </div>
    <p className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">{value}</p>
  </div>
);

const GoalRing: React.FC<{ goal: Goal }> = ({ goal }) => {
  const pct = Math.min(1, goal.current / Math.max(1, goal.target));
  const r = 18;
  const c = 2 * Math.PI * r;
  return (
    <div className="flex items-center gap-3">
      <svg width="44" height="44" viewBox="0 0 44 44" aria-hidden="true">
        <circle cx="22" cy="22" r={r} fill="none" stroke="currentColor" className="text-slate-100 dark:text-slate-800" strokeWidth="4" />
        <circle cx="22" cy="22" r={r} fill="none" stroke="#14b8a6" strokeWidth="4" strokeLinecap="round" strokeDasharray={`${c * pct} ${c}`} transform="rotate(-90 22 22)" />
        <text x="22" y="26" textAnchor="middle" fontSize="10" fontWeight="700" className="fill-slate-900 dark:fill-white">{Math.round(pct * 100)}%</text>
      </svg>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">{goal.title}</p>
        <p className="text-[10px] text-slate-500 font-mono">{goal.current} / {goal.target} {goal.unit}</p>
      </div>
    </div>
  );
};

export default GrowthDashboard;
