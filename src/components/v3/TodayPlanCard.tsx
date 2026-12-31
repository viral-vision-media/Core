/**
 * v3 "Today's plan" — the reviewed AI day plan on Home, with the planner entry point.
 */
import React from 'react';
import { CalendarCheck, Sparkles, Trash2 } from 'lucide-react';
import type { CoreData } from '../../types/core';
import { toDateKey } from '../../utils/date';
import { Chip, V3Card } from './v3ui';

export interface TodayPlanCardProps {
  data: CoreData;
  onPlan: () => void;
  onClear: () => void;
}

const CATEGORY_COLOR: Record<string, 'teal' | 'sky' | 'amber' | 'rose' | 'indigo' | 'violet' | 'slate' | 'emerald'> = {
  Water: 'sky', Gym: 'emerald', Focus: 'violet', Sleep: 'indigo', Meal: 'amber', Breathing: 'teal', Stoic: 'slate', Medicine: 'rose', General: 'slate', Care: 'teal', Room: 'slate', Wake: 'amber', Posture: 'teal', Activity: 'violet',
};

export const TodayPlanCard: React.FC<TodayPlanCardProps> = ({ data, onPlan, onClear }) => {
  const items = data.dayPlans?.[toDateKey()] || [];
  return (
    <V3Card
      title="Today's plan"
      icon={<CalendarCheck className="w-4 h-4 text-violet-500" />}
      action={
        <button type="button" onClick={onPlan} className="text-[11px] text-teal-600 dark:text-teal-300 inline-flex items-center gap-1 font-semibold active:scale-95">
          <Sparkles className="w-3 h-3" /> {items.length ? 'Re-plan' : 'Plan my day'}
        </button>
      }
    >
      {items.length === 0 ? (
        <p className="text-xs text-slate-500 dark:text-slate-400">No plan yet. The coach reads your reminders, habits and goals and proposes a schedule you can apply in one tap.</p>
      ) : (
        <>
          <ul className="space-y-1.5">
            {items.map((item, i) => (
              <li key={`${item.time}-${item.title}-${i}`} className="flex items-start gap-2.5 text-xs">
                <span className="font-mono tabular-nums text-slate-400 dark:text-slate-500 shrink-0 w-10">{item.time}</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-slate-900 dark:text-white truncate">{item.title}</span>
                  {item.aiNote && <span className="block text-[10px] text-slate-500 dark:text-slate-400 truncate">{item.aiNote}</span>}
                </span>
                <Chip color={CATEGORY_COLOR[item.category] || 'slate'}>{item.category}</Chip>
              </li>
            ))}
          </ul>
          <button type="button" onClick={onClear} className="text-[11px] text-slate-400 hover:text-rose-500 inline-flex items-center gap-1"><Trash2 className="w-3 h-3" /> Clear plan (reminders stay)</button>
        </>
      )}
    </V3Card>
  );
};
