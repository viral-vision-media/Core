/**
 * v5.3 "time since" formatting — the live counters that make quitting expensive:
 * "20 days 2 h 25 m since you installed Core" / "since you started this challenge" / "since you quit".
 * Pure functions, unit-tested; the UI ticks them once a minute.
 */
export interface SinceParts {
  years: number;
  months: number;
  days: number;
  hours: number;
  minutes: number;
  totalDays: number;
}

/** Adds k months to a noon-anchored date with day clamping (Jan 31 + 1mo = Feb 28). */
function calendarAddMonths(base: Date, k: number): Date {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 12, 0, 0);
  const day = d.getDate();
  d.setMonth(d.getMonth() + k);
  if (d.getDate() < day) d.setDate(0); // the month clamped: step back to its last day
  return d;
}

/** Noon-anchored copy of a date (DST never moves noon by a whole day). */
function atNoon(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0);
}

/** Breaks an elapsed duration (ms) into calendar-accurate parts. */
export function sinceParts(elapsedMs: number, fromIso: string): SinceParts {
  const start = new Date(fromIso);
  const end = new Date(start.getTime() + Math.max(0, elapsedMs));
  // Whole months: the largest k with (start + k months) <= end, computed on noon anchors.
  let totalMonths = (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
  const anchor0 = atNoon(start);
  const endNoon = atNoon(end);
  while (totalMonths > 0 && calendarAddMonths(anchor0, totalMonths) > endNoon) totalMonths--;
  while (calendarAddMonths(anchor0, totalMonths + 1) <= endNoon) totalMonths++;
  // The rest is plain hours-and-minutes from the same time-of-day.
  const anchor = new Date(start.getTime());
  anchor.setMonth(anchor.getMonth() + totalMonths);
  if (anchor.getDate() < start.getDate()) anchor.setDate(0); // respect clamping
  if (anchor.getTime() > end.getTime()) anchor.setMonth(anchor.getMonth() - 1);
  const rest = Math.max(0, end.getTime() - anchor.getTime());
  const days = Math.floor(rest / 86_400_000);
  const hours = Math.floor((rest - days * 86_400_000) / 3_600_000);
  const minutes = Math.floor((rest - days * 86_400_000 - hours * 3_600_000) / 60_000);
  const totalDays = Math.floor(Math.max(0, elapsedMs) / 86_400_000);
  return { years: Math.floor(totalMonths / 12), months: totalMonths % 12, days, hours, minutes, totalDays };
}

/** "20 days 2 h 25 m" — the compact form used on cards. */
export function formatSinceShort(elapsedMs: number, fromIso: string): string {
  const p = sinceParts(elapsedMs, fromIso);
  if (p.totalDays === 0) {
    if (p.hours === 0) return `${p.minutes}m`;
    return `${p.hours}h ${p.minutes}m`;
  }
  const bits: string[] = [];
  if (p.years) bits.push(`${p.years}y`);
  if (p.months) bits.push(`${p.months}mo`);
  if (p.days) bits.push(`${p.days}d`);
  bits.push(`${p.hours}h ${p.minutes}m`);
  return bits.join(' ');
}

/** "20 days, 2 hours, 25 minutes" — the long spoken/read form. */
export function formatSinceLong(elapsedMs: number, fromIso: string): string {
  const p = sinceParts(elapsedMs, fromIso);
  const words: string[] = [];
  if (p.years) words.push(`${p.years} year${p.years === 1 ? '' : 's'}`);
  if (p.months) words.push(`${p.months} month${p.months === 1 ? '' : 's'}`);
  if (p.days) words.push(`${p.days} day${p.days === 1 ? '' : 's'}`);
  if (p.hours) words.push(`${p.hours} hour${p.hours === 1 ? '' : 's'}`);
  words.push(`${p.minutes} minute${p.minutes === 1 ? '' : 's'}`);
  return words.join(', ');
}

/** Spoken line for the coach: "You have been building this for 20 days, 2 hours and 25 minutes." */
export function sinceSpokenLine(subject: string, elapsedMs: number, fromIso: string): string {
  return `${subject} for ${formatSinceLong(elapsedMs, fromIso)} — every minute of it is yours.`;
}

/**
 * The earliest date the data proves the user existed (first habit log, journal entry, log day,
 * reminder, quit clock or alarm creation) — used to backfill `installedAt` for existing users.
 */
export function earliestEvidenceDate(input: {
  habitLogs?: Record<string, unknown>;
  dailyLogs?: Record<string, unknown>;
  journal?: Array<{ createdAt?: string }>;
  reminders?: Array<{ createdAt?: string }>;
  quitHabits?: Array<{ startedAt?: string }>;
  customAlarms?: Array<{ createdAt?: string }>;
  focusSessions?: Array<{ completedAt?: string }>;
}): string | null {
  const stamps: number[] = [];
  const pushKeys = (obj?: Record<string, unknown>) => {
    for (const key of Object.keys(obj || {})) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(key)) stamps.push(new Date(`${key}T00:00:00Z`).getTime());
    }
  };
  pushKeys(input.habitLogs);
  pushKeys(input.dailyLogs);
  for (const j of input.journal || []) if (j.createdAt) stamps.push(new Date(j.createdAt).getTime());
  for (const r of input.reminders || []) if (r.createdAt) stamps.push(new Date(r.createdAt).getTime());
  for (const q of input.quitHabits || []) if (q.startedAt) stamps.push(new Date(q.startedAt).getTime());
  for (const a of input.customAlarms || []) if (a.createdAt) stamps.push(new Date(a.createdAt).getTime());
  for (const f of input.focusSessions || []) if (f.completedAt) stamps.push(new Date(f.completedAt).getTime());
  const valid = stamps.filter((t) => Number.isFinite(t) && t > 0);
  if (!valid.length) return null;
  return new Date(Math.min(...valid)).toISOString();
}
