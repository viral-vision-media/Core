/**
 * v5 recurrence engine — pure functions that answer "is this due today?" and "was it missed?"
 * for reminders (daily / weekly / monthly / once) and habits (daily / weekly / monthly).
 *
 * Everything here is framework-free and unit-tested. Date keys are YYYY-MM-DD in the user's
 * location zone (see utils/clock.ts).
 */
import type { CoreData, Habit, HabitFrequency, Reminder, ReminderFrequency, ReminderLogs, ReminderOutcome } from '../types/core';
import { addDays, daysInMonth, isHabitComplete, keyDiffDays, monthDays, monthKey, weekDays, weekStartKey } from './date';
import { wallOf } from './clock';

// ---------------------------------------------------------------------------
// Reminders
// ---------------------------------------------------------------------------

/** Normalised frequency — legacy reminders (no `frequency`) are classified from their other fields. */
export function reminderFrequency(r: Pick<Reminder, 'frequency' | 'oneOffDate' | 'repeatDays' | 'intervalMinutes'>): Exclude<ReminderFrequency, 'once'> | 'once' {
  if (r.frequency) return r.frequency;
  if (r.oneOffDate) return 'once';
  const days = r.repeatDays;
  if (days && days.length > 0 && days.length < 7) return 'weekly';
  return 'daily';
}

/** Day of month a monthly reminder fires on (1..28). */
export function reminderDayOfMonth(r: Pick<Reminder, 'dayOfMonth' | 'createdAt'>): number {
  const n = Math.round(Number(r.dayOfMonth));
  if (Number.isFinite(n) && n >= 1 && n <= 28) return n;
  // Legacy / AI-created monthly reminders without a day: use the day they were created.
  if (r.createdAt) {
    const d = wallOf(new Date(r.createdAt)).getDate();
    if (Number.isFinite(d) && d >= 1 && d <= 28) return d;
  }
  return 1;
}

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function weekdayOf(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, m - 1, d).getDay();
}

/** True when the reminder has an occurrence on `dateKey`. */
export function isReminderDueOn(r: Reminder, dateKey: string): boolean {
  const freq = reminderFrequency(r);
  if (freq === 'once') return r.oneOffDate === dateKey;
  const days = r.repeatDays;
  if (days && days.length > 0 && days.length < 7 && !days.includes(weekdayOf(dateKey))) return false;
  if (freq === 'monthly') {
    // Fires on the chosen day (clamped to the month's last day for short months).
    const dim = daysInMonth(dateKey);
    const day = Math.min(reminderDayOfMonth(r), dim);
    return Number(dateKey.slice(8)) === day;
  }
  return true;
}

/** Human label for how a reminder repeats. */
export function reminderDueLabel(r: Reminder): string {
  if (r.intervalMinutes > 0) return `Every ${r.intervalMinutes} min`;
  const freq = reminderFrequency(r);
  if (freq === 'once') return `Once · ${r.oneOffDate || ''}`.trim();
  const days = r.repeatDays && r.repeatDays.length > 0 && r.repeatDays.length < 7 ? r.repeatDays : null;
  if (freq === 'monthly') {
    const dom = reminderDayOfMonth(r);
    return `Monthly · day ${dom}${ordinalSuffix(dom)}`;
  }
  if (days) return `Weekly · ${[...days].sort((a, b) => a - b).map((d) => WEEKDAY_SHORT[d]).join(' ')}`;
  return 'Daily';
}

export function ordinalSuffix(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return s[(v - 20) % 10] || s[v] || s[0];
}

/** Minutes after a reminder's time before an un-done occurrence counts as missed. */
export const DEFAULT_MISSED_GRACE_MIN = 15;

/**
 * Reminders that were due on `dateKey`, whose time is at least `graceMin` in the past, and that
 * have no outcome recorded yet. Interval reminders (every N minutes) are excluded — they repeat
 * all day and are judged by the end-of-day share instead.
 */
export function missedReminders(data: Pick<CoreData, 'reminders' | 'reminderLogs'>, dateKey: string, wallMinutes: number, graceMin = DEFAULT_MISSED_GRACE_MIN): Reminder[] {
  const outcomes = data.reminderLogs?.[dateKey] || {};
  return (data.reminders || []).filter((r) => {
    if (!r.enabled || r.intervalMinutes > 0 || !r.time) return false;
    if (!isReminderDueOn(r, dateKey)) return false;
    if (outcomes[r.id]) return false;
    const [h, m] = r.time.split(':').map(Number);
    return wallMinutes - ((h || 0) * 60 + (m || 0)) >= graceMin;
  });
}

export function reminderOutcomeOn(logs: ReminderLogs | undefined, dateKey: string, id: string): ReminderOutcome | undefined {
  return logs?.[dateKey]?.[id];
}

export interface OutcomeStats {
  done: number;
  missed: number;
  skipped: number;
  /** done / (done + missed + skipped), or null when nothing was due. */
  adherence: number | null;
  /** done / (done + missed), ignoring things the user deliberately skipped. */
  keptRate: number | null;
}

/** Aggregates outcomes of the given reminder ids (all when `ids` is omitted) between two date keys inclusive. */
export function outcomeStats(logs: ReminderLogs | undefined, fromKey: string, toKey: string, ids?: string[]): OutcomeStats {
  let done = 0;
  let missed = 0;
  let skipped = 0;
  const want = ids ? new Set(ids) : null;
  const cursor = fromKey;
  const span = Math.max(0, keyDiffDays(cursor, toKey));
  for (let i = 0; i <= span; i++) {
    const key = addDays(fromKey, i);
    const day = logs?.[key];
    if (!day) continue;
    for (const [id, o] of Object.entries(day)) {
      if (want && !want.has(id)) continue;
      if (o.status === 'done') done++;
      else if (o.status === 'missed') missed++;
      else skipped++;
    }
  }
  const total = done + missed + skipped;
  const kept = done + missed;
  return {
    done,
    missed,
    skipped,
    adherence: total ? done / total : null,
    keptRate: kept ? done / kept : null,
  };
}

// ---------------------------------------------------------------------------
// Habits
// ---------------------------------------------------------------------------

export function habitFrequency(h: Pick<Habit, 'frequency'>): HabitFrequency {
  return h.frequency || 'daily';
}

export interface HabitPeriod {
  key: string;
  label: string;
  startKey: string;
  endKey: string;
}

/** The period (day / ISO week / calendar month) that contains `dateKey` for this habit. */
export function habitPeriod(h: Pick<Habit, 'frequency'>, dateKey: string): HabitPeriod {
  const freq = habitFrequency(h);
  if (freq === 'weekly') {
    const start = weekStartKey(dateKey);
    return { key: `W${start}`, label: `Week of ${start}`, startKey: start, endKey: addDays(start, 6) };
  }
  if (freq === 'monthly') {
    const start = `${monthKey(dateKey)}-01`;
    return { key: `M${monthKey(dateKey)}`, label: monthKey(dateKey), startKey: start, endKey: addDays(start, daysInMonth(dateKey) - 1) };
  }
  return { key: dateKey, label: dateKey, startKey: dateKey, endKey: dateKey };
}

function periodDays(p: HabitPeriod): string[] {
  if (p.startKey === p.endKey) return [p.startKey];
  if (p.key.startsWith('W')) return weekDays(p.startKey);
  if (p.key.startsWith('M')) return monthDays(p.startKey);
  const out: string[] = [];
  for (let i = 0; i <= keyDiffDays(p.startKey, p.endKey); i++) out.push(addDays(p.startKey, i));
  return out;
}

/** Logged amount for one habit inside a period (sum over the period's days). */
export function habitPeriodAmount(h: Habit, logs: CoreData['habitLogs'], p: HabitPeriod): number {
  let sum = 0;
  for (const key of periodDays(p)) {
    const v = logs[key]?.[h.id];
    if (typeof v === 'number' && v > 0) sum += v;
  }
  return sum;
}

export interface HabitProgress {
  period: HabitPeriod;
  current: number;
  target: number;
  done: boolean;
  ratio: number; // 0..1
  /** Days left in the period counting today (0 for a daily habit that is still open → use 1). */
  daysLeft: number;
}

/** Progress of a habit in the period containing `dateKey`. Works for every frequency. */
export function habitProgress(h: Habit, logs: CoreData['habitLogs'], dateKey: string): HabitProgress {
  const period = habitPeriod(h, dateKey);
  const current = habitPeriodAmount(h, logs, period);
  const target = Math.max(1, h.type === 'boolean' && habitFrequency(h) === 'daily' ? 1 : h.target);
  const ratio = target > 0 ? Math.min(1, current / target) : 0;
  const end = keyDiffDays(dateKey, period.endKey);
  return { period, current, target, done: ratio >= 1, ratio, daysLeft: Math.max(0, end) };
}

/** Completion check that respects the habit's frequency. */
export function isHabitCompleteOn(h: Habit, logs: CoreData['habitLogs'], dateKey: string): boolean {
  if (habitFrequency(h) === 'daily') return isHabitComplete(h, logs[dateKey]?.[h.id]);
  return habitProgress(h, logs, dateKey).done;
}

/** Share of a habit's target reached on one DAY (used by the heatmap: 0..1 per day for weekly/monthly habits). */
export function habitDayShare(h: Habit, logs: CoreData['habitLogs'], dateKey: string): number {
  const v = logs[dateKey]?.[h.id] || 0;
  if (habitFrequency(h) === 'daily') return isHabitComplete(h, v) ? 1 : h.type === 'boolean' ? 0 : Math.min(1, v / Math.max(1, h.target));
  return v > 0 ? 1 : 0;
}

/**
 * Finished periods (newest first) in which the habit existed but was not completed, at most
 * `limit`. Only periods after the habit's `createdAt` count, so a habit is never "missed" for
 * time before it existed.
 */
export function habitMissedPeriods(h: Habit, logs: CoreData['habitLogs'], todayKey: string, limit = 12): HabitPeriod[] {
  const missed: HabitPeriod[] = [];
  const freq = habitFrequency(h);
  if (freq === 'daily') {
    // Walk back day by day from yesterday.
    let cursor = addDays(todayKey, -1);
    for (let i = 0; i < 366 && missed.length < limit; i++) {
      if (h.createdAt && cursor < h.createdAt.slice(0, 10)) break;
      if (!isHabitComplete(h, logs[cursor]?.[h.id])) {
        const p: HabitPeriod = { key: cursor, label: cursor, startKey: cursor, endKey: cursor };
        missed.push(p);
      }
      cursor = addDays(cursor, -1);
    }
    return missed;
  }
  // Weekly / monthly: walk finished periods back from the previous period.
  let probe = addDays(habitPeriod(h, todayKey).startKey, -1);
  for (let i = 0; i < 60 && missed.length < limit; i++) {
    const p = habitPeriod(h, probe);
    if (h.createdAt && p.endKey < h.createdAt.slice(0, 10)) break;
    if (!habitProgress(h, logs, p.endKey).done) missed.push(p);
    probe = addDays(p.startKey, -1);
  }
  return missed;
}

/**
 * Frequency-aware streak: consecutive finished periods, counting the current period once it is
 * done (so a weekly habit keeps its streak mid-week).
 */
export function habitStreak(h: Habit, logs: CoreData['habitLogs'], todayKey: string): { current: number; best: number } {
  const freq = habitFrequency(h);
  if (freq === 'daily') {
    const result = { current: 0, best: 0 };
    let cursor = todayKey;
    if (!isHabitComplete(h, logs[cursor]?.[h.id])) cursor = addDays(cursor, -1);
    for (let i = 0; i < 3660; i++) {
      if (isHabitComplete(h, logs[cursor]?.[h.id])) {
        result.current++;
        cursor = addDays(cursor, -1);
      } else break;
    }
    // Best: longest run over recorded days.
    const keys = Object.keys(logs).filter((k) => typeof logs[k]?.[h.id] === 'number').sort();
    let run = 0;
    let prev: string | null = null;
    for (const key of keys) {
      if (isHabitComplete(h, logs[key]?.[h.id])) {
        run = prev && addDays(prev, 1) === key ? run + 1 : 1;
        if (run > result.best) result.best = run;
        prev = key;
      } else {
        run = 0;
        prev = key;
      }
    }
    result.best = Math.max(result.best, result.current);
    return result;
  }
  // Period streak.
  let current = 0;
  let cursor = habitPeriod(h, todayKey);
  if (!habitProgress(h, logs, todayKey).done) cursor = habitPeriod(h, addDays(cursor.startKey, -1));
  for (let i = 0; i < 240; i++) {
    if (h.createdAt && cursor.endKey < h.createdAt.slice(0, 10)) break;
    if (habitProgress(h, logs, cursor.endKey).done) {
      current++;
      cursor = habitPeriod(h, addDays(cursor.startKey, -1));
    } else break;
  }
  // Best: scan all finished periods since creation.
  let best = 0;
  let run = 0;
  if (h.createdAt) {
    const first = habitPeriod(h, h.createdAt.slice(0, 10));
    const last = habitPeriod(h, todayKey);
    let p = first;
    for (let i = 0; i < 600 && p.startKey <= last.startKey; i++) {
      if (habitProgress(h, logs, p.endKey).done) {
        run++;
        if (run > best) best = run;
      } else run = 0;
      p = habitPeriod(h, addDays(p.endKey, 1));
    }
  }
  return { current, best: Math.max(best, current) };
}
