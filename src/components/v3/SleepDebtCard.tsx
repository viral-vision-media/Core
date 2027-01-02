/**
 * v3 sleep debt tracker + nap presets (Sleep page).
 */
import React, { useMemo } from 'react';
import { BatteryMedium, Moon } from 'lucide-react';
import type { CoreData, NavTab } from '../../types/core';
import { formatWeekdayBangla, toDateKey } from '../../utils/date';
import { wall } from '../../utils/clock';
import { NAP_PRESETS, formatDebt, formatMinutesShort, recommendedNap, sleepDebt } from '../../utils/sleepDebt';
import { V3Card } from './v3ui';

export interface SleepDebtCardProps {
  data: CoreData;
  onNavigate: (tab: NavTab) => void;
}

export const SleepDebtCard: React.FC<SleepDebtCardProps> = ({ data, onNavigate }) => {
  const today = toDateKey();
  const goal = data.settings.sleepGoalHours || 8;
  const debt = useMemo(() => sleepDebt(data.dailyLogs, goal, today, 14), [data.dailyLogs, goal, today]);
  const max = Math.max(debt.goalMinutes, ...debt.days.map((d) => d.minutes), 1);
  const pick = recommendedNap(wall(), data.settings.bedTime);

  return (
    <V3Card
      title="Sleep debt · 14 days"
      icon={<BatteryMedium className="w-4 h-4 text-indigo-500" />}
      action={<span className={`text-[11px] font-mono tabular-nums ${debt.debtMinutes < 0 ? 'text-rose-600 dark:text-rose-400' : debt.debtMinutes > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'}`}>{formatDebt(debt.debtMinutes)}</span>}
    >
      <p className="text-xs text-slate-500 dark:text-slate-400">
        {debt.loggedDays === 0
          ? 'Log your sleep hours to see the running deficit against your goal.'
          : `${debt.loggedDays} nights logged · avg ${formatMinutesShort(debt.avgMinutes)} vs goal ${formatMinutesShort(debt.goalMinutes)}.`}
      </p>

      <div className="flex items-end gap-[3px] h-16" role="img" aria-label="Last 14 nights of sleep against the goal">
        {debt.days.map((d) => {
          const h = d.minutes ? Math.max(6, (d.minutes / max) * 100) : 4;
          const isGoal = Math.abs(d.minutes - debt.goalMinutes) < 1;
          return (
            <div key={d.date} className="flex-1 flex flex-col items-center gap-0.5 min-w-0" title={`${d.date}: ${d.minutes ? formatMinutesShort(d.minutes) : 'not logged'}`}>
              <div className={`w-full rounded-sm ${d.minutes === 0 ? 'bg-slate-200 dark:bg-slate-700/60' : d.minutes >= debt.goalMinutes ? 'bg-emerald-500' : 'bg-amber-400'}`} style={{ height: `${isGoal ? 100 : h}%` }} />
            </div>
          );
        })}
      </div>
      <div className="flex justify-between text-[10px] text-slate-400 dark:text-slate-500 font-mono">
        <span>{debt.days[0].date.slice(5)}</span>
        <span>{debt.days[debt.days.length - 1].date.slice(5)}</span>
      </div>

      <div className="rounded-2xl bg-slate-50 dark:bg-[#0D131B] p-3 space-y-2">
        <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5"><Moon className="w-3.5 h-3.5 text-indigo-500" /> Cycle-safe naps</p>
        <div className="grid grid-cols-2 gap-2">
          {NAP_PRESETS.map((n) => (
            <button key={n.id} type="button" onClick={() => onNavigate('timers')} className="text-left rounded-xl border border-slate-200 dark:border-slate-700 p-2.5 hover:border-teal-500/60 transition active:scale-[0.98]">
              <p className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">{n.label}<span className="font-mono text-[10px] text-slate-400">{n.minutes} min</span></p>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">{n.note}</p>
            </button>
          ))}
        </div>
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          Today <span className="font-mono text-teal-600 dark:text-teal-300">{formatWeekdayBangla(wall())}</span>: {pick.id === 'nap90' ? 'a full 90-minute cycle is safe' : 'keep it to the 20-minute power nap'} — it starts from the Timers page.
        </p>
      </div>
    </V3Card>
  );
};
