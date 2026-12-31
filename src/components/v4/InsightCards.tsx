import React, { useMemo } from 'react';
import { AlertTriangle, Sparkles, TrendingDown, TrendingUp } from 'lucide-react';
import type { CoreData } from '../../types/core';
import { buildInsights, heatmap12w, INSIGHT_WINDOW_DAYS } from '../../utils/insights';
import { addDays, toDateKey } from '../../utils/date';

/** v4: zero-token insight cards computed from the user's own logs. */
export function InsightCards({ data }: { data: CoreData }) {
  const list = useMemo(() => buildInsights(data), [data]);
  if (!list.length) return null;
  return (
    <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3" aria-label="Insights">
      <div className="flex items-center gap-2">
        <Sparkles className="w-4 h-4 text-teal-500" />
        <h2 className="text-base font-semibold text-slate-900 dark:text-white">What your data says</h2>
        <span className="ml-auto text-[10px] font-mono text-slate-400">last {INSIGHT_WINDOW_DAYS} days</span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {list.map((c) => {
          const Icon = c.tone === 'good' ? TrendingUp : c.tone === 'bad' ? TrendingDown : AlertTriangle;
          const color = c.tone === 'good' ? 'text-emerald-600 dark:text-emerald-400' : c.tone === 'bad' ? 'text-rose-600 dark:text-rose-400' : 'text-teal-600 dark:text-teal-400';
          return (
            <div key={c.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 flex gap-2.5">
              <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${color}`} />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900 dark:text-white leading-snug">{c.title}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">{c.detail}</p>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** 12 weeks × 7 days habit-completion strip (GitHub style, today last). */
export function StreakStrip12w({ data }: { data: CoreData }) {
  const cells = useMemo(() => heatmap12w(data), [data]);
  const today = toDateKey();
  const tracked = cells.filter((c) => c >= 0).length;
  const full = cells.filter((c) => c >= 1).length;
  const level = (v: number) => (v < 0 ? 'bg-slate-100 dark:bg-slate-800' : v === 0 ? 'bg-slate-200 dark:bg-slate-700' : v < 0.5 ? 'bg-teal-200 dark:bg-teal-900' : v < 1 ? 'bg-teal-400' : 'bg-teal-600 dark:bg-teal-400');
  return (
    <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3" aria-label="12-week habit heatmap">
      <div className="flex items-baseline justify-between gap-3 flex-wrap">
        <h2 className="text-base font-semibold text-slate-900 dark:text-white">12 weeks of habits</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          <span className="font-semibold text-slate-800 dark:text-slate-100">{full}</span> perfect days ·{' '}
          <span className="font-semibold text-slate-800 dark:text-slate-100">{tracked}</span> tracked
        </p>
      </div>
      <div className="grid grid-flow-col grid-rows-7 gap-[3px] w-fit" role="img" aria-label="Heatmap of habit completion for the last 12 weeks">
        {cells.map((v, i) => {
          const key = addDays(today, -(83 - i));
          return (
            <div
              key={key}
              title={v < 0 ? `${key}: no data` : `${key}: ${Math.round(v * 100)}% habits`}
              className={`h-3 w-3 rounded-[3px] ${level(v)} ${i === 83 ? 'ring-2 ring-slate-900/60 dark:ring-white/70 ring-offset-1 ring-offset-white dark:ring-offset-[#121820]' : ''}`}
            />
          );
        })}
      </div>
      <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
        less
        {[-1, 0, 0.3, 0.7, 1].map((v, i) => (
          <span key={i} className={`h-2.5 w-2.5 rounded-[2px] ${level(v)}`} />
        ))}
        more
      </div>
    </section>
  );
}
