/**
 * v3 day planner — the coach proposes a schedule from the live snapshot; the user reviews and
 * applies it (one-off reminders for today + the "Today's plan" card on Home).
 */
import React, { useEffect, useState } from 'react';
import { CalendarCheck, RefreshCw, Sparkles, X } from 'lucide-react';
import type { CoreData } from '../../types/core';
import { aiRequestOrLocal } from '../../services/aiResilient';
import { buildContextSnapshot, plannerExistingText } from '../../utils/aiSnapshot';
import { formatHHMM12h, formatTime12h, isHabitComplete, parseHHMMToMinutes, toDateKey } from '../../utils/date';
import { wall } from '../../utils/clock';
import { Btn, Chip } from './v3ui';

export interface PlannerItem {
  time: string;
  title: string;
  category: string;
  aiNote?: string;
}

export interface DayPlannerModalProps {
  open: boolean;
  data: CoreData;
  weatherText: string;
  onClose: () => void;
  onApply: (items: PlannerItem[]) => void;
}

const CAT_COLOR: Record<string, 'teal' | 'sky' | 'amber' | 'rose' | 'violet' | 'indigo' | 'slate' | 'emerald'> = {
  Water: 'sky', Gym: 'emerald', Focus: 'violet', Sleep: 'indigo', Meal: 'amber', Breathing: 'teal', Stoic: 'slate', Medicine: 'rose',
  General: 'slate', Care: 'teal', Room: 'slate', Wake: 'amber', Posture: 'teal', Activity: 'violet',
};

const hmOf = (min: number) => `${String(Math.floor((min / 60) % 24)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/**
 * v10: the day plan the app proposes by itself when no AI key can answer (busy, offline, no key) —
 * the same `{ time, title, category, aiNote }` items the coach returns, built from the day's own
 * facts: water checkpoints for the remaining goal, the first open habit, a focus block on the first
 * open task, a movement break when nothing was trained, and the wind-down before bedtime. Nothing
 * is scheduled before now or inside the sleep window, and nothing that already exists is repeated.
 */
export function localDayPlan(data: CoreData, now: Date = wall()): PlannerItem[] {
  const today = toDateKey(now);
  const metrics = data.dailyLogs?.[today];
  const settings = data.settings || ({} as CoreData['settings']);
  const nowMin = now.getHours() * 60 + now.getMinutes() + 5;
  const bedMin = parseHHMMToMinutes(settings.bedTime, 23 * 60);
  const items: PlannerItem[] = [];
  const existing = new Set<string>(
    [
      ...((data.dayPlans?.[today] || []).map((p) => p.title)),
      ...(data.reminders || []).filter((r) => r.enabled).map((r) => r.title),
    ].map((t) => String(t).toLowerCase())
  );
  const add = (min: number, title: string, category: string, aiNote: string) => {
    const time = Math.round(min);
    if (time < nowMin || time >= bedMin - 15) return; // never in the past, never inside the wind-down
    if (existing.has(title.toLowerCase()) || items.some((it) => it.time === hmOf(time))) return;
    items.push({ time: hmOf(time), title: title.slice(0, 80), category, aiNote });
  };

  const waterDone = metrics?.waterMl || 0;
  const waterGoal = settings.waterGoalMl || 3000;
  const openHabit = (data.habits || []).find((h) => !isHabitComplete(h, data.habitLogs?.[today]?.[h.id]));
  if (openHabit) add(nowMin + 10, openHabit.title, 'General', 'The smallest open habit first — two minutes, then tick it.');
  const openTask = (data.tasks || []).find((t) => !t.completed);
  if (openTask) add(nowMin + 40, `Focus block: ${openTask.title}`, 'Focus', 'One task, one 25-minute timer, nothing else until it rings.');
  if (!metrics?.workoutMinutes) add(Math.max(nowMin + 90, 16 * 60), 'Move for 10 minutes', 'Activity', 'Ten push-ups and twenty squats already count as training.');
  add(bedMin - 60, 'Wind down — phone away', 'Sleep', `Lights out at ${formatHHMM12h(settings.bedTime)}; protect tomorrow's energy.`);
  if (waterDone < waterGoal) {
    const glasses = Math.max(1, Math.ceil((waterGoal - waterDone) / 250));
    for (const t of [9 * 60, 11 * 60 + 30, 14 * 60, 16 * 60 + 30, 19 * 60]) add(t, 'Drink a glass of water', 'Water', `${glasses} more glasses to reach today's goal.`);
  }
  return items.sort((a, b) => a.time.localeCompare(b.time)).slice(0, 9);
}

export const DayPlannerModal: React.FC<DayPlannerModalProps> = ({ open, data, weatherText, onClose, onApply }) => {
  const [items, setItems] = useState<PlannerItem[]>([]);
  const [picked, setPicked] = useState<boolean[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /** v10: one calm line when the schedule on screen came from the app's own rules, not the AI. */
  const [note, setNote] = useState('');
  const [started, setStarted] = useState(false);

  const run = async () => {
    setBusy(true);
    setError('');
    setNote('');
    try {
      const now = wall();
      const res = await aiRequestOrLocal<{ items?: PlannerItem[] }>('/api/coach/plan-day', {
        name: data.settings.name,
        snapshot: buildContextSnapshot(data, weatherText, now),
        existing: plannerExistingText(data, now),
        timeText: formatTime12h(now),
        bedTime: data.settings.bedTime,
        wakeTime: data.settings.wakeTime,
        nowMinutes: now.getHours() * 60 + now.getMinutes() + 5,
      }, () => ({ items: localDayPlan(data, now) }), { timeoutMs: 45000 });
      if (res.local) setNote(res.note || '');
      const list = Array.isArray(res.value?.items) ? res.value.items : [];
      if (!list.length) {
        setError('Nothing left to schedule — the day looks full or it is late.');
        return;
      }
      setItems(list);
      setPicked(list.map(() => true));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not plan the day.');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (open) return;
    setItems([]);
    setPicked([]);
    setError('');
    setNote('');
    setStarted(false);
    setBusy(false);
  }, [open]);

  if (!open) return null;

  const count = picked.filter(Boolean).length;

  return (
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-slate-950/70 backdrop-blur-sm sm:p-6" role="dialog" aria-modal="true" aria-label="Day planner">
      <div className="w-full sm:max-w-xl max-h-[88vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 shadow-2xl animate-slide-up">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-100 dark:border-slate-800/80 bg-white/95 dark:bg-[#121820]/95 backdrop-blur">
          <div>
            <p className="text-sm font-bold text-slate-900 dark:text-white inline-flex items-center gap-2"><CalendarCheck className="w-4 h-4 text-violet-500" /> Plan my day</p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Review the coach's schedule, untick what you don't want, apply.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-2 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800"><X className="w-4 h-4" /></button>
        </div>

        <div className="p-5 space-y-3">
          {!started && items.length === 0 && (
            <div className="rounded-2xl bg-slate-50 dark:bg-[#0D131B] p-4 space-y-3 text-center">
              <Sparkles className="w-6 h-6 text-violet-500 mx-auto" />
              <p className="text-xs text-slate-600 dark:text-slate-300">The coach reads your habits, medicines, training slot, open tasks and the time left today, then proposes 4–9 one-off reminders for today.</p>
              <Btn onClick={() => { setStarted(true); void run(); }} disabled={busy}>
                {busy ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />} Propose a schedule
              </Btn>
            </div>
          )}

          {items.length > 0 && (
            <>
              <ul className="space-y-1.5">
                {items.map((item, i) => (
                  <li key={`${item.time}-${item.title}-${i}`} className="flex items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={picked[i] !== false}
                      onChange={(e) => setPicked((prev) => prev.map((v, idx) => (idx === i ? e.target.checked : v)))}
                      aria-label={`Include ${item.title}`}
                      className="mt-1 h-4 w-4 rounded accent-teal-600"
                    />
                    <span className="font-mono tabular-nums text-[11px] text-slate-400 dark:text-slate-500 w-10 shrink-0">{item.time}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-semibold text-slate-900 dark:text-white">{item.title}</span>
                      {item.aiNote && <span className="block text-[10px] text-slate-500 dark:text-slate-400">{item.aiNote}</span>}
                    </span>
                    <Chip color={CAT_COLOR[item.category] || 'slate'}>{item.category}</Chip>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-2">
                <Btn onClick={() => onApply(items.filter((_, i) => picked[i] !== false))} disabled={count === 0}>Apply {count} item{count === 1 ? '' : 's'}</Btn>
                <Btn tone="ghost" onClick={() => void run()} disabled={busy}>Regenerate</Btn>
              </div>
            </>
          )}
          {note && <p className="text-[11px] text-slate-400 dark:text-slate-500">{note}</p>}
          {error && <p className="text-[11px] text-rose-600 dark:text-rose-400">{error}</p>}
        </div>
      </div>
    </div>
  );
};
