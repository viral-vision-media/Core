import React, { lazy, Suspense, useMemo } from 'react';
import { AlertTriangle, Check, CheckCircle2, MapPin, Target, TrendingUp } from 'lucide-react';
import type { CoreData, NavTab, ReminderOutcome } from '../../types/core';
import { addDays, toDateKey } from '../../utils/date';
import { calculateDisciplineScore } from '../../utils/discipline';
import { isReminderDueOn } from '../../utils/recurrence';
import { zoneLabel } from '../../utils/clock';
import { SinceTimer } from './SinceTimer';

// The chart is a separate chunk so Home still paints first.
const CandleChart = lazy(() => import('../CandleChart').then((m) => ({ default: m.CandleChart })));

interface LiveStatsStripProps {
  data: CoreData;
  todayKey: string;
  onLogOutcome: (id: string, status: ReminderOutcome['status'], via?: ReminderOutcome['via'], dateKey?: string) => void;
  onNavigate: (tab: NavTab) => void;
}

/**
 * v5 Home strip: the "Core Index" candlestick chart next to what today looks like right now —
 * reminders done / missed / pending, habits, score vs yesterday — and a one-tap fix for anything
 * missed. Everything is computed from the user's own logs; nothing is sampled or fake.
 */
export const LiveStatsStrip: React.FC<LiveStatsStripProps> = ({ data, todayKey, onLogOutcome, onNavigate }) => {
  const stats = useMemo(() => {
    const day = data.dailyLogs[todayKey];
    const outcomes = data.reminderLogs?.[todayKey] || {};
    const done = Object.values(outcomes).filter((o) => o.status === 'done').length;
    const missed = Object.entries(outcomes).filter(([, o]) => o.status === 'missed').map(([id, o]) => ({ id, o }));
    const dueToday = data.reminders.filter((r) => r.enabled && r.intervalMinutes <= 0 && isReminderDueOn(r, todayKey));
    const pending = dueToday.filter((r) => !outcomes[r.id]).length;
    const habits = data.habits || [];
    const habitsDone = habits.filter((h) => {
      const v = data.habitLogs[todayKey]?.[h.id] || 0;
      return h.type === 'boolean' ? v >= 1 : v >= h.target;
    }).length;
    const todayScore = calculateDisciplineScore(data, todayKey);
    const yesterdayScore = calculateDisciplineScore(data, addDays(todayKey, -1));
    const score = todayScore.score;
    const tracked = todayScore.tracked;
    const yesterday = yesterdayScore.score;
    const yesterdayTracked = yesterdayScore.tracked;
    const samples = data.scoreSamples?.[todayKey] || [];
    return { day, done, missed, pending, dueToday: dueToday.length, habitsDone, habitsTotal: habits.length, score, tracked, yesterday, yesterdayTracked, samples: samples.length };
  }, [data, todayKey]);

  const missedRows = stats.missed.slice(-3).reverse();

  return (
    <section className="rounded-3xl bg-white dark:bg-[#101722] border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4" aria-label="Live statistics">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white inline-flex items-center gap-1.5">
            <TrendingUp className="w-4 h-4 text-teal-500" />Core Index
          </h2>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 inline-flex items-center gap-1 ml-1">
            <MapPin className="w-3 h-3" />{zoneLabel()}
          </p>
        </div>
        <div className="flex items-center gap-4">
          <SinceTimer sinceIso={data.settings.installedAt} label="Building with Core for" tone="teal" size="sm" />
          <button type="button" onClick={() => onNavigate('charts')} className="text-[11px] font-semibold text-teal-600 dark:text-teal-300 hover:underline">
            Open full chart →
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        <div className="lg:col-span-3 min-w-0">
          <Suspense fallback={<div className="sk h-[220px] rounded-2xl" />}>
            <CandleChart data={data} todayKey={todayKey} compact />
          </Suspense>
        </div>

        <div className="lg:col-span-2 grid grid-cols-2 gap-2.5 content-start">
          <Tile label="Reminders" value={`${stats.done}/${stats.dueToday}`} sub={`${stats.pending} pending`} tone={stats.missed.length ? 'rose' : 'teal'} />
          <Tile label="Habits" value={stats.habitsTotal ? `${stats.habitsDone}/${stats.habitsTotal}` : '—'} sub={stats.habitsTotal ? `${Math.round((stats.habitsDone / stats.habitsTotal) * 100)}%` : 'add a habit'} tone="indigo" />
          <Tile label="Score now" value={stats.tracked ? `${stats.score}` : '—'} sub={!stats.tracked ? 'log something to start' : stats.yesterdayTracked ? `yesterday ${stats.yesterday}` : 'first tracked day'} tone={stats.score >= stats.yesterday ? 'emerald' : 'amber'} />
          <Tile label="Focus" value={`${stats.day?.focusMinutes || 0}m`} sub={stats.day?.focusMinutes ? 'deep work today' : 'no focus logged yet'} tone="sky" />
          <button type="button" onClick={() => onNavigate('reminders')} className="col-span-2 rounded-2xl border border-slate-200 dark:border-slate-700/80 px-3 py-2 text-left flex items-center justify-between hover:border-teal-500/50 transition" aria-label="Open reminders">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5">
              {stats.missed.length ? <AlertTriangle className="w-3.5 h-3.5 text-rose-500" /> : <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />}
              {stats.missed.length ? `${stats.missed.length} missed today` : 'Nothing missed today'}
            </span>
            <Target className="w-3.5 h-3.5 text-slate-400" />
          </button>
        </div>
      </div>

      {missedRows.length > 0 && (
        <div className="rounded-2xl bg-rose-50/70 dark:bg-rose-500/10 border border-rose-100 dark:border-rose-500/20 p-3">
          <p className="text-[11px] font-semibold text-rose-700 dark:text-rose-300 mb-2 inline-flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5" />Catch up — mark what you actually did
          </p>
          <ul className="space-y-1.5">
            {missedRows.map((o) => {
              const rem = data.reminders.find((r) => r.id === o.id);
              if (!rem) return null;
              return (
                <li key={o.id} className="flex items-center justify-between gap-2">
                  <span className="text-xs text-slate-700 dark:text-slate-200 truncate">{rem.title}</span>
                  <button type="button" onClick={() => onLogOutcome(rem.id, 'done', 'manual')} className="h-7 px-2.5 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold inline-flex items-center gap-1 active:scale-95 shrink-0">
                    <Check className="w-3 h-3" />Done
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
};

function Tile({ label, value, sub, tone }: { label: string; value: string; sub: string; tone: 'teal' | 'rose' | 'indigo' | 'emerald' | 'amber' | 'sky' }) {
  const toneCls = {
    teal: 'text-teal-600 dark:text-teal-300',
    rose: 'text-rose-600 dark:text-rose-300',
    indigo: 'text-indigo-600 dark:text-indigo-300',
    emerald: 'text-emerald-600 dark:text-emerald-300',
    amber: 'text-amber-600 dark:text-amber-300',
    sky: 'text-sky-600 dark:text-sky-300',
  }[tone];
  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-700/80 px-3 py-2.5">
      <p className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">{label}</p>
      <p className={`mt-0.5 text-xl font-bold font-mono tabular-nums ${toneCls}`}>{value}</p>
      <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">{sub}</p>
    </div>
  );
}
