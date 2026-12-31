/**
 * v3 24-hour time-use timeline — check-ins, focus sessions and sleep on one strip,
 * plus the hours the user actually focuses in.
 */
import React, { useMemo } from 'react';
import { Activity, Zap } from 'lucide-react';
import type { CoreData } from '../../types/core';
import { toDateKey } from '../../utils/date';
import { buildDayTimeline, focusHoursToText, focusHourStats, TIMELINE_KIND_LABEL, type TimelineKind } from '../../utils/timeline';
import { KIND_COLORS, V3Card } from './v3ui';
import { wall } from '../../utils/clock';

export interface TimeUseTimelineProps {
  data: CoreData;
}

const ORDER: TimelineKind[] = ['sleep', 'study', 'focus', 'workout', 'meal', 'phone', 'other'];

export const TimeUseTimeline: React.FC<TimeUseTimelineProps> = ({ data }) => {
  const today = toDateKey();
  const buckets = useMemo(
    () => buildDayTimeline({ samples: data.activitySamples, focusSessions: data.focusSessions, sleepHours: data.dailyLogs[today]?.sleepHours, wakeTime: data.settings.wakeTime, now: new Date() }),
    [data.activitySamples, data.focusSessions, data.dailyLogs, data.settings.wakeTime, today]
  );
  const stats = useMemo(() => focusHourStats(data.focusSessions, today, 30), [data.focusSessions, today]);
  const totals: Partial<Record<TimelineKind, number>> = {};
  for (const b of buckets) for (const k of ORDER) totals[k] = (totals[k] || 0) + (b.minutes[k] || 0);
  const logged = ORDER.reduce((s, k) => s + (totals[k] || 0), 0);
  const nowHour = wall().getHours();

  return (
    <V3Card title="24-hour time use" icon={<Activity className="w-4 h-4 text-sky-500" />} action={<span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">{Math.round(logged / 6) / 10}h recorded</span>}>
      <div className="flex gap-[2px] h-16 items-stretch" role="img" aria-label="Hour by hour time use for today">
        {buckets.map((b) => (
          <div key={b.hour} className="flex-1 flex flex-col-reverse gap-px rounded-sm overflow-hidden bg-slate-100 dark:bg-slate-800/70 relative" title={`${String(b.hour).padStart(2, '0')}:00 ${ORDER.filter((k) => b.minutes[k]).map((k) => `${TIMELINE_KIND_LABEL[k]} ${b.minutes[k]}m`).join(', ') || 'nothing'}`}>
            {ORDER.map((k) => (b.minutes[k] ? <div key={k} className={`w-full ${KIND_COLORS[k]}`} style={{ height: `${((b.minutes[k] || 0) / 60) * 100}%` }} /> : null))}
            {b.hour === nowHour && <span className="absolute -top-0 left-0 right-0 h-[3px] rounded-full bg-teal-600 dark:bg-teal-400" />}
          </div>
        ))}
      </div>
      <div className="flex justify-between text-[10px] font-mono text-slate-400 dark:text-slate-500">
        <span>00</span><span>06</span><span>12</span><span>18</span><span>24</span>
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {ORDER.map((k) => (
          <span key={k} className="inline-flex items-center gap-1 text-[10px] text-slate-500 dark:text-slate-400">
            <span className={`h-2 w-2 rounded-sm ${KIND_COLORS[k]}`} />
            {TIMELINE_KIND_LABEL[k]}{totals[k] ? ` ${Math.round(totals[k] || 0)}m` : ''}
          </span>
        ))}
      </div>
      <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800/80 inline-flex items-start gap-1.5">
        <Zap className="w-3.5 h-3.5 text-teal-500 shrink-0 mt-0.5" />
        {focusHoursToText(stats)} Answer the check-ins so the strip fills itself.
      </p>
    </V3Card>
  );
};
