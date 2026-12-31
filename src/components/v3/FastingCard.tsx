/**
 * v3 fasting window tracker (Meals page).
 */
import React, { useMemo, useState } from 'react';
import { Clock, FlaskConical, Timer } from 'lucide-react';
import type { FastingState, FastLogs } from '../../types/core';
import { useNow } from '../../hooks/useAgentExecutor';
import { getLastNDays, toDateKey } from '../../utils/date';
import { fastAdherence, fastingStatus } from '../../utils/fasting';
import { Btn, Chip, inputCls, Label, Meter, V3Card } from './v3ui';

export interface FastingCardProps {
  fasting?: FastingState;
  fastLogs?: FastLogs;
  onUpdate: (patch: Partial<FastingState>) => void;
  onLogFast: (hours: number) => void;
  onClearFast: (dateKey: string) => void;
}

const TARGETS = [14, 16, 18, 20, 24];

function hm(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h}h${m ? ` ${m}m` : ''}` : `${m}m`;
}

export const FastingCard: React.FC<FastingCardProps> = ({ fasting, fastLogs, onUpdate, onLogFast, onClearFast }) => {
  const now = useNow(30000);
  const state = fasting || { enabled: false, windowStart: '12:00', windowEnd: '20:00', targetHours: 16 };
  const [hours, setHours] = useState(String(state.targetHours || 16));
  const status = useMemo(() => fastingStatus(state, now), [state, now]);
  const today = toDateKey(now);
  const share = fastAdherence(fastLogs, state.targetHours, today, 7);
  const days = getLastNDays(today, 7);

  return (
    <V3Card
      title="Fasting window"
      icon={<FlaskConical className="w-4 h-4 text-amber-500" />}
      action={
        <button type="button" role="switch" aria-checked={state.enabled} aria-label="Fasting tracker" onClick={() => onUpdate({ enabled: !state.enabled })} className={`w-11 h-6 rounded-full transition-colors p-0.5 ${state.enabled ? 'bg-teal-600 dark:bg-teal-500' : 'bg-slate-300 dark:bg-slate-700'}`}>
          <span className={`block h-5 w-5 rounded-full bg-white shadow transition-transform ${state.enabled ? 'translate-x-5' : 'translate-x-0'}`} />
        </button>
      }
    >
      {!state.enabled ? (
        <p className="text-xs text-slate-500 dark:text-slate-400">Switch on to track an eating window (16:8 by default) with a live timer.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <label className="space-y-1 block"><Label>Window opens</Label><input type="time" value={state.windowStart} onChange={(e) => e.target.value && onUpdate({ windowStart: e.target.value })} aria-label="Eating window start" className={`${inputCls} w-full`} /></label>
            <label className="space-y-1 block"><Label>Window closes</Label><input type="time" value={state.windowEnd} onChange={(e) => e.target.value && onUpdate({ windowEnd: e.target.value })} aria-label="Eating window end" className={`${inputCls} w-full`} /></label>
            <label className="space-y-1 block sm:col-span-1 col-span-2"><Label>Target fast</Label><select value={state.targetHours} onChange={(e) => onUpdate({ targetHours: Number(e.target.value) })} aria-label="Target fast hours" className={`${inputCls} w-full`}>{TARGETS.map((t) => (<option key={t} value={t}>{t} hours</option>))}</select></label>
          </div>

          <div className="rounded-2xl bg-slate-50 dark:bg-[#0D131B] p-3 flex items-center gap-3">
            <span className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 ${status.phase === 'fasting' ? 'bg-teal-500 text-white' : 'bg-amber-500 text-white'}`}>
              <Timer className="w-5 h-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                {status.phase === 'fasting' ? 'Fasting now' : 'Eating window open'}
                <Chip color={status.phase === 'fasting' ? 'teal' : 'amber'}>{status.fastHours}h fast</Chip>
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                {status.phase === 'fasting' ? `${hm(status.minutesInPhase)} in · opens in ${hm(status.minutesLeft)} (${state.windowStart})` : `${hm(status.minutesLeft)} left · closes ${state.windowEnd}`}
              </p>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-500 dark:text-slate-400 inline-flex items-center gap-1"><Clock className="w-3 h-3" /> 7-day adherence</span>
              <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">{Math.round(share * 100)}%</span>
            </div>
            <Meter ratio={share} />
            <div className="flex gap-1">
              {days.map((d) => {
                const logged = fastLogs?.[d]?.hours || 0;
                const ok = logged >= state.targetHours;
                return <div key={d} title={`${d}: ${logged ? `${logged}h` : 'not logged'}`} className={`h-2 flex-1 rounded ${ok ? 'bg-teal-500' : logged ? 'bg-amber-400' : 'bg-slate-200 dark:bg-slate-700/70'}`} />;
              })}
            </div>
          </div>

          <form onSubmit={(e) => { e.preventDefault(); const n = Number(hours); if (Number.isFinite(n) && n > 0) onLogFast(n); }} className="flex items-center gap-2">
            <input value={hours} onChange={(e) => setHours(e.target.value)} inputMode="decimal" maxLength={4} aria-label="Hours fasted" className={`${inputCls} w-24 text-center`} />
            <Btn type="submit" tone="ghost">Log today's fast</Btn>
            {fastLogs?.[today] && <button type="button" onClick={() => onClearFast(today)} className="text-[11px] text-rose-600 dark:text-rose-400">Remove</button>}
          </form>
        </>
      )}
    </V3Card>
  );
};
