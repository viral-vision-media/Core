/**
 * v5 proactive coach — decides, from the live state and the clock alone (no tokens), whether the
 * coach should speak FIRST: a reminder that was just missed, habits still pending as the day gets
 * late, a quiet afternoon with nothing logged. Pure and unit-tested; App.tsx turns a decision into
 * a live-generated spoken line.
 */
import type { CoreData } from '../types/core';
import { isHabitCompleteOn } from './recurrence';

export type ProactiveReason = 'missed' | 'pending_habits' | 'quiet_day' | 'evening_wrap';

export interface ProactiveNudge {
  reason: ProactiveReason;
  /** Stable per-day key so each nudge fires once: `${reason}:${ids}`. */
  key: string;
  /** Concrete detail handed to the model ("Morning stretch at 07:00 was missed"). */
  detail: string;
  /** Priority — higher wins when several are due in the same minute. */
  priority: number;
}

export interface ProactiveInput {
  /** Minutes since midnight in the user's location zone. */
  wallMinutes: number;
  todayKey: string;
  /** Ids of reminders that just became missed this minute. */
  justMissed: Array<{ id: string; title: string; time: string }>;
  /** Keys already fired today (persisted by the caller). */
  firedToday: Set<string>;
  /** True inside the sleep window / quiet hours. */
  quiet: boolean;
}

/**
 * Picks at most one nudge for this minute, or null when the coach should stay quiet.
 * Cadence rules keep it human: nothing while quiet, nothing within 90 minutes of the last nudge,
 * and never more than one "pending habits" / "quiet day" nudge a day.
 */
export function pickProactiveNudge(data: CoreData, input: ProactiveInput, lastNudgeMinute = -999): ProactiveNudge | null {
  if (input.quiet) return null;
  if (input.wallMinutes - lastNudgeMinute < 90) return null;

  // 1. Something was just missed — the most useful moment to speak.
  if (input.justMissed.length) {
    const first = input.justMissed[0];
    const key = `missed:${first.id}`;
    if (!input.firedToday.has(key)) {
      const extra = input.justMissed.length > 1 ? ` and ${input.justMissed.length - 1} more reminder${input.justMissed.length === 2 ? '' : 's'}` : '';
      return { reason: 'missed', key, detail: `"${first.title}" scheduled for ${first.time} was not done${extra}`, priority: 3 };
    }
  }

  // 2. Habits still pending once the day is two-thirds gone (after 16:00), once per day.
  const habits = data.habits || [];
  if (habits.length && input.wallMinutes >= 16 * 60) {
    const pending = habits.filter((h) => !isHabitCompleteOn(h, data.habitLogs, input.todayKey));
    if (pending.length) {
      const key = 'pending_habits';
      if (!input.firedToday.has(key)) {
        const names = pending.slice(0, 3).map((h) => h.title).join(', ');
        return { reason: 'pending_habits', key, detail: `${pending.length} of ${habits.length} habits are still open today: ${names}`, priority: 2 };
      }
    }
  }

  // 3. A quiet day: nothing logged by early afternoon (13:00–15:00), once per day.
  const tracked = Boolean(data.dailyLogs?.[input.todayKey]) || Object.keys(data.habitLogs?.[input.todayKey] || {}).length > 0;
  if (!tracked && input.wallMinutes >= 13 * 60 && input.wallMinutes < 15 * 60) {
    const key = 'quiet_day';
    if (!input.firedToday.has(key)) {
      return { reason: 'quiet_day', key, detail: 'Nothing has been logged yet today', priority: 1 };
    }
  }

  // 4. Evening wrap-up: 21:00, remind to do the night audit, once per day.
  if (input.wallMinutes >= 21 * 60 && !(data.nightAudits || []).some((a) => a.date === input.todayKey)) {
    const key = 'evening_wrap';
    if (!input.firedToday.has(key)) {
      return { reason: 'evening_wrap', key, detail: 'The day is ending and the night audit is still open', priority: 1 };
    }
  }
  return null;
}
