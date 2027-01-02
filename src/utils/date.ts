import { DailyMetrics, Habit } from '../types/core';
import { now, realNowMs, wall } from './clock';

/**
 * Date key (YYYY-MM-DD) of a wall-clock Date. With no argument it uses the user's LOCATION clock
 * (v5) — so every `toDateKey()` call in the app is right even when the phone's zone is wrong.
 */
export function toDateKey(date: Date = wall()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function fromDateKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDays(key: string, offset: number): string {
  const date = fromDateKey(key);
  date.setDate(date.getDate() + offset);
  return toDateKey(date);
}

/** v5: Monday of the ISO week containing `key`. */
export function weekStartKey(key: string): string {
  const d = fromDateKey(key);
  const dow = (d.getDay() + 6) % 7; // Monday = 0
  d.setDate(d.getDate() - dow);
  return toDateKey(d);
}

/** v5: "YYYY-MM" of the month containing `key`. */
export function monthKey(key: string): string {
  return key.slice(0, 7);
}

/** v5: first day (date key) of the month containing `key`. */
export function monthStartKey(key: string): string {
  return `${key.slice(0, 7)}-01`;
}

/** v5: days in the month containing `key` (28..31). */
export function daysInMonth(key: string): number {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}

/** v5: last day (date key) of the month containing `key`. */
export function monthEndKey(key: string): string {
  return `${key.slice(0, 7)}-${String(daysInMonth(key)).padStart(2, '0')}`;
}

/** v5: all date keys of the ISO week containing `key` (Monday → Sunday). */
export function weekDays(key: string): string[] {
  const start = weekStartKey(key);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

/** v5: all date keys of the month containing `key`. */
export function monthDays(key: string): string[] {
  const start = monthStartKey(key);
  return Array.from({ length: daysInMonth(key) }, (_, i) => addDays(start, i));
}

/** v5: whole days between two date keys (b - a). */
export function keyDiffDays(a: string, b: string): number {
  return Math.round((fromDateKey(b).getTime() - fromDateKey(a).getTime()) / 86_400_000);
}

/**
 * v5: "3 days", "2 weeks", "1 month" — age of an ISO timestamp or date key, for "Started 12 days
 * ago" lines. Returns '' when `since` is missing or not a date.
 */
export function formatAge(since: string | undefined | null, today = toDateKey()): string {
  if (!since) return '';
  const key = since.length === 10 ? since : toDateKey(new Date(since));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return '';
  const days = keyDiffDays(key, today);
  if (days < 0) return '';
  if (days === 0) return 'today';
  if (days === 1) return '1 day';
  if (days < 14) return `${days} days`;
  if (days < 60) return `${Math.round(days / 7)} weeks`;
  if (days < 365) return `${Math.round(days / 30)} months`;
  const years = Math.floor(days / 365);
  return `${years} ${years === 1 ? 'year' : 'years'}`;
}

/** v5: short "Dec 3" date label for a date key or ISO timestamp. */
export function formatSince(since: string | undefined | null): string {
  if (!since) return '';
  const key = since.length === 10 ? since : toDateKey(new Date(since));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return '';
  return fromDateKey(key).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function getLastNDays(endKey: string, count: number): string[] {
  const result: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    result.push(addDays(endKey, -i));
  }
  return result;
}

export function formatShortDate(key: string): string {
  const d = fromDateKey(key);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** Bengali weekday names — the only weekday labels shown anywhere in Core (v2). */
export const BANGLA_WEEKDAYS_SHORT = ['রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহঃ', 'শুক্র', 'শনি'] as const;
export const BANGLA_WEEKDAYS = ['রবিবার', 'সোমবার', 'মঙ্গলবার', 'বুধবার', 'বৃহস্পতিবার', 'শুক্রবার', 'শনিবার'] as const;

/** Day-of-week label for a date key (e.g. "সোম" for Monday). */
export function formatWeekdayShort(key: string): string {
  const d = fromDateKey(key);
  return BANGLA_WEEKDAYS_SHORT[d.getDay()];
}

/** Full Bengali weekday name for a Date (e.g. "বৃহস্পতিবার"). */
export function formatWeekdayBangla(date: Date): string {
  return BANGLA_WEEKDAYS[date.getDay()];
}

/** "বৃহস্পতিবার, Dec 31" — Bengali weekday with a short English date. */
export function formatFullDate(key: string): string {
  const d = fromDateKey(key);
  return `${BANGLA_WEEKDAYS[d.getDay()]}, ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
}

/** Whole days between an ISO timestamp and `endDate` (v10: the network-corrected "now" by default). */
export function daysBetween(startIso: string, endDate: Date = now()): number {
  const start = new Date(startIso);
  const diff = endDate.getTime() - start.getTime();
  return Math.max(0, Math.floor(diff / (1000 * 60 * 60 * 24)));
}

export function emptyDailyMetrics(): DailyMetrics {
  return {
    waterMl: 0,
    sleepHours: 0,
    sleepQuality: 0,
    mood: 0,
    energy: 0,
    workoutMinutes: 0,
    workoutType: '',
    focusMinutes: 0,
    screenTimeHours: 0,
    gratitude: '',
  };
}

export function isHabitComplete(habit: Habit, value: number | undefined): boolean {
  if (!value) return false;
  return habit.type === 'boolean' ? value >= 1 : value >= habit.target;
}

export function getHabitStreak(
  habit: Habit,
  habitLogs: Record<string, Record<string, number>>,
  todayKey: string
): { current: number; best: number } {
  let current = 0;
  let cursor = todayKey;

  // Allow today to be incomplete while preserving yesterday's streak
  if (!isHabitComplete(habit, habitLogs[cursor]?.[habit.id])) {
    cursor = addDays(cursor, -1);
  }

  for (let i = 0; i < 365; i++) {
    if (isHabitComplete(habit, habitLogs[cursor]?.[habit.id])) {
      current++;
      cursor = addDays(cursor, -1);
    } else {
      break;
    }
  }

  // Best streak across recorded dates
  const keys = Object.keys(habitLogs).sort();
  let best = 0;
  let run = 0;
  let prevKey: string | null = null;
  for (const key of keys) {
    if (isHabitComplete(habit, habitLogs[key]?.[habit.id])) {
      if (prevKey && addDays(prevKey, 1) === key) {
        run++;
      } else {
        run = 1;
      }
      if (run > best) best = run;
      prevKey = key;
    } else {
      run = 0;
      prevKey = key;
    }
  }

  return { current, best: Math.max(best, current) };
}

export function createId(prefix: string): string {
  return `${prefix}_${realNowMs().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function getGreeting(date: Date = wall()): string {
  const hour = date.getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export function getMoodLabel(mood: number): string {
  switch (mood) {
    case 1: return 'Rough';
    case 2: return 'Low';
    case 3: return 'Okay';
    case 4: return 'Good';
    case 5: return 'Great';
    default: return 'Unlogged';
  }
}

/** Formats a Date object in crisp 12-hour AM/PM format (e.g., "7:45 AM" or "7:45:09 AM"). */
export function formatTime12h(date: Date, withSeconds = false): string {
  return date.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    ...(withSeconds ? { second: '2-digit' } : {}),
    hour12: true,
  });
}

/** Splits a Date into numeric time + AM/PM period for large hero clocks. */
export function splitTime12h(date: Date): { time: string; seconds: string; period: string } {
  const h24 = date.getHours();
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const min = String(date.getMinutes()).padStart(2, '0');
  const sec = String(date.getSeconds()).padStart(2, '0');
  return { time: `${h12}:${min}`, seconds: sec, period };
}

/** Formats a 24-hour "HH:MM" string into 12-hour "h:MM AM/PM". */
export function formatHHMM12h(hhmm: string): string {
  if (!hhmm || !hhmm.includes(':')) return hhmm || '--:--';
  const [rawH, rawM] = hhmm.split(':').map(Number);
  const h = Number.isFinite(rawH) ? rawH : 0;
  const m = Number.isFinite(rawM) ? rawM : 0;
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${period}`;
}

/** Returns minutes from now until the next occurrence of `hhmm` (0..1439). */
export function minutesUntilHHMM(now: Date, hhmm: string): number {
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const targetMin = parseHHMMToMinutes(hhmm, 0);
  return ((targetMin - nowMin) % 1440 + 1440) % 1440;
}

/** Formats minutes as "6h 15m" or "42m". */
export function formatDurationHm(totalMinutes: number): string {
  const m = Math.max(0, Math.round(totalMinutes));
  const hrs = Math.floor(m / 60);
  const mins = m % 60;
  if (hrs === 0) return `${mins}m`;
  if (mins === 0) return `${hrs}h`;
  return `${hrs}h ${mins}m`;
}

/** Parses "HH:MM" into minutes since midnight. Returns `fallbackMinutes` for malformed input. */
export function parseHHMMToMinutes(hhmm: string | undefined | null, fallbackMinutes: number): number {
  if (!hhmm || !hhmm.includes(':')) return fallbackMinutes;
  const [rawH, rawM] = hhmm.split(':').map(Number);
  if (!Number.isFinite(rawH) || !Number.isFinite(rawM)) return fallbackMinutes;
  return Math.max(0, Math.min(23, rawH)) * 60 + Math.max(0, Math.min(59, rawM));
}

/** Checks if `now` falls inside the overnight sleep window [bedTime, wakeTime). */
export function isWithinSleepWindow(now: Date, bedTime: string, wakeTime: string): boolean {
  const cur = now.getHours() * 60 + now.getMinutes();
  // 22:30 / 06:00 defaults; a real "23:00" or "00:15" must not be pushed around by 0-value fallbacks.
  const bed = parseHHMMToMinutes(bedTime, 22 * 60 + 30);
  const wake = parseHHMMToMinutes(wakeTime, 6 * 60);
  if (bed === wake) return false;
  if (bed > wake) {
    return cur >= bed || cur < wake;
  }
  return cur >= bed && cur < wake;
}

/** Returns ideal bedtimes for 4, 5, and 6 full 90-minute sleep cycles before `wakeTime`. */
export function getOptimalBedtimes(wakeTime: string): Array<{ cycles: number; hours: number; label: string }> {
  const wakeMin = parseHHMMToMinutes(wakeTime, 6 * 60);
  return [6, 5, 4].map((cycles) => {
    const durationMin = cycles * 90 + 15; // +15 min to fall asleep
    const bedMin = ((wakeMin - durationMin) % 1440 + 1440) % 1440;
    const h = String(Math.floor(bedMin / 60)).padStart(2, '0');
    const m = String(bedMin % 60).padStart(2, '0');
    return {
      cycles,
      hours: cycles * 1.5,
      label: formatHHMM12h(`${h}:${m}`),
    };
  });
}


/** Parses spoken / typed clock text ("22:30", "10:30 PM", "11pm", "7", "06:00:00") → "HH:MM", or '' when hopeless. */
export function parseSpokenTime(raw: unknown): string {
  const s = String(raw ?? '').trim().toLowerCase().replace(/^at\s+/, '');
  if (!s) return '';
  const m = /^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*(am|pm|a\.m\.|p\.m\.)?$/.exec(s);
  if (!m) return '';
  let h = Number(m[1]);
  const min = Number(m[2] || 0);
  const mer = m[3] ? (m[3].startsWith('p') ? 'pm' : m[3].startsWith('a') ? 'am' : '') : '';
  if (mer === 'pm' && h < 12) h += 12;
  if (mer === 'am' && h === 12) h = 0;
  if (!Number.isFinite(h) || h < 0 || h > 23 || min < 0 || min > 59) return '';
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}
