/**
 * v7 time awareness — everything the coach needs to reason about "now", computed from the clock
 * and the user's own schedule. Pure and framework-free so it is unit-tested.
 *
 * Before v7 the prompt only said "Current local time: 2:05 PM" and a bedtime rule. The coach could
 * not see which reminders were done, missed or due, how far away bedtime was, or what part of the
 * day it was — so it suggested workouts at midnight and reminded about things already finished.
 */
import type { CoreData, Reminder } from '../types/core';
import { addDays, formatHHMM12h, parseHHMMToMinutes, toDateKey } from './date';
import { isReminderDueOn, reminderOutcomeOn } from './recurrence';
import { wallMinutes } from './clock';

export type DayPart = 'night' | 'early_morning' | 'morning' | 'midday' | 'afternoon' | 'evening' | 'late_evening';

/** The part of the day a wall-clock minute (0..1439) falls into. */
export function dayPart(minutes: number): DayPart {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  if (m < 5 * 60) return 'night';
  if (m < 7 * 60) return 'early_morning';
  if (m < 11 * 60) return 'morning';
  if (m < 14 * 60) return 'midday';
  if (m < 17 * 60) return 'afternoon';
  if (m < 21 * 60) return 'evening';
  if (m < 23 * 60) return 'late_evening';
  return 'night';
}

export function dayPartLabel(part: DayPart): string {
  switch (part) {
    case 'night':
      return 'night';
    case 'early_morning':
      return 'early morning';
    case 'morning':
      return 'morning';
    case 'midday':
      return 'midday';
    case 'afternoon':
      return 'afternoon';
    case 'evening':
      return 'evening';
    default:
      return 'late evening';
  }
}

function hm(minutes: number): string {
  if (minutes < 60) return `${Math.max(1, Math.round(minutes))} min`;
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return m ? `${h}h ${m}m` : `${h}h`;
}

/** Minutes from `nowMinutes` forward to the next time the clock shows HH:MM (always 0..1439). */
export function minutesUntilNext(nowMinutes: number, hhmm: string, fallback: number): number {
  const target = parseHHMMToMinutes(hhmm, fallback);
  return ((target - nowMinutes) % 1440 + 1440) % 1440;
}

/** English weekday for a YYYY-MM-DD key ("Sat") — the prompts are English even when the UI is not. */
export function englishWeekday(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y || 2027, (m || 1) - 1, d || 1)).toLocaleDateString('en-US', { weekday: 'short' });
}

export interface TimeContextInput {
  /** Minutes since midnight in the user's location zone. */
  wallMinutes: number;
  bedTime?: string;
  wakeTime?: string;
  /** ISO date key of "today" for the user (YYYY-MM-DD). */
  todayKey: string;
  /** Weekday name of today (used only for wording). */
  weekday?: string;
}

export interface TimeContext {
  part: DayPart;
  inSleepWindow: boolean;
  minutesToBed: number;
  minutesSinceWake: number;
  /** Prompt lines describing the moment. */
  lines: string[];
}

/**
 * The "where are we in the day" block every coach prompt carries: part of day, sleep window,
 * time to bedtime / since wake-up. Never mentions a number that makes no sense (e.g. a negative
 * countdown) — it simply leaves that line out.
 */
export function buildTimeContext(input: TimeContextInput): TimeContext {
  const { wallMinutes } = input;
  const part = dayPart(wallMinutes);
  const bed = parseHHMMToMinutes(input.bedTime, 22 * 60 + 30);
  const wake = parseHHMMToMinutes(input.wakeTime, 6 * 60);
  const inSleep = bed !== wake && (bed > wake ? wallMinutes >= bed || wallMinutes < wake : wallMinutes >= bed && wallMinutes < wake);
  const minutesToBed = minutesUntilNext(wallMinutes, input.bedTime || '', bed);
  const minutesSinceWake = ((wallMinutes - wake) % 1440 + 1440) % 1440;
  const clock = `${String(Math.floor(wallMinutes / 60) % 24).padStart(2, '0')}:${String(wallMinutes % 60).padStart(2, '0')}`;
  const lines: string[] = [];
  lines.push(`TIME: it is ${formatHHMM12h(clock)} on ${input.weekday ? input.weekday + ' ' : ''}${input.todayKey} — ${dayPartLabel(part)}.`);
  if (inSleep) {
    lines.push(`The user is inside their sleep window (${formatHHMM12h(input.bedTime || '22:30')} → ${formatHHMM12h(input.wakeTime || '06:00')}). Nothing may be scheduled or suggested "now"; anything they ask for moves to after wake-up.`);
  } else {
    if (minutesToBed > 0) lines.push(`Bedtime is in ${hm(minutesToBed)} (${formatHHMM12h(input.bedTime || '22:30')}).`);
    if (minutesSinceWake >= 0) lines.push(`The user woke ${hm(minutesSinceWake === 0 ? 1 : minutesSinceWake)} ago (${formatHHMM12h(input.wakeTime || '06:00')}).`);
    if (part === 'morning') lines.push('Good moment for: the morning routine, the hardest task first, planning the day.');
    else if (part === 'midday') lines.push('Good moment for: a meal reminder, a posture or water check, a short break.');
    else if (part === 'afternoon') lines.push('Good moment for: training, deep work, a check-in on what is still open today.');
    else if (part === 'evening') lines.push('Good moment for: finishing open items, the evening routine, the day review.');
    else if (part === 'late_evening') lines.push('The day is closing: no new tasks or workouts — wind-down, hygiene, sleep prep only.');
  }
  return { part, inSleepWindow: inSleep, minutesToBed, minutesSinceWake, lines };
}

/** One reminder as the coach sees it right now. */
export interface ReminderStatus {
  id: string;
  title: string;
  time: string;
  category: string;
  status: 'done' | 'skipped' | 'missed' | 'due_now' | 'upcoming' | 'interval';
  /** For upcoming reminders: minutes until they are due. */
  inMinutes?: number;
  strict?: boolean;
  speakAI?: boolean;
  createdByAi?: boolean;
  /** Interval reminders: how often they repeat while the app is open. */
  intervalMinutes?: number;
}

export interface ReminderTimeline {
  /** Every reminder due today, in time order. */
  items: ReminderStatus[];
  /** ids of reminders that are missed or due now and not done — the coach should act on these. */
  attention: ReminderStatus[];
  done: number;
  /** Done / everything already due (done + attention); null when nothing was due yet. */
  adherence: number | null;
  /** Prompt lines. Empty when there are no reminders. */
  lines: string[];
  /** The next upcoming reminder, if any. */
  next: ReminderStatus | null;
}

/** Describes every reminder that is due today with its live status. */
export function buildReminderTimeline(data: Pick<CoreData, 'reminders' | 'reminderLogs'>, todayKey: string, wallMinutes: number, graceMin = 15): ReminderTimeline {
  const items: ReminderStatus[] = [];
  for (const r of (data.reminders || []) as Reminder[]) {
    if (!r.enabled || !r.time) continue;
    if (!isReminderDueOn(r, todayKey)) continue;
    const outcome = reminderOutcomeOn(data.reminderLogs, todayKey, r.id);
    const base = { id: r.id, title: r.title, time: r.time, category: r.category, strict: r.strict, speakAI: r.speakAI, createdByAi: r.createdByAi };
    if (r.intervalMinutes > 0) {
      items.push({ ...base, status: 'interval', intervalMinutes: r.intervalMinutes });
      continue;
    }
    if (outcome) {
      items.push({ ...base, status: outcome.status });
      continue;
    }
    const t = parseHHMMToMinutes(r.time, 0);
    const delta = wallMinutes - t;
    if (delta >= graceMin) items.push({ ...base, status: 'missed' });
    else if (delta >= 0) items.push({ ...base, status: 'due_now' });
    else items.push({ ...base, status: 'upcoming', inMinutes: -delta });
  }
  items.sort((a, b) => parseHHMMToMinutes(a.time, 0) - parseHHMMToMinutes(b.time, 0));
  const attention = items.filter((i) => i.status === 'missed' || i.status === 'due_now');
  const done = items.filter((i) => i.status === 'done').length;
  const dueCount = items.filter((i) => i.status !== 'upcoming' && i.status !== 'interval').length;
  const next = items.find((i) => i.status === 'upcoming') || null;
  const adherence = dueCount ? Math.round((done / dueCount) * 100) : null;
  const lines: string[] = [];
  if (items.length) {
    lines.push(`REMINDERS TODAY (${done} done${attention.length ? `, ${attention.length} need attention` : ''}${adherence === null ? '' : `, ${adherence}% of what was due`}):`);
    for (const i of items) {
      lines.push(`- ${formatHHMM12h(i.time)} ${i.title} [${i.category}] — ${describeStatus(i)}`);
    }
  }
  return { items, attention, done, adherence, lines, next };
}

function describeStatus(i: ReminderStatus): string {
  switch (i.status) {
    case 'done':
      return 'DONE (do not remind again)';
    case 'skipped':
      return 'skipped by the user';
    case 'missed':
      return 'MISSED (time passed, not done) — offer: do it now, or reschedule / create a follow-up reminder';
    case 'due_now':
      return 'DUE NOW — remind them';
    case 'upcoming':
      return `in ${hm(i.inMinutes || 0)}`;
    default:
      return `repeats every ${i.intervalMinutes || 0} min while the app is open`;
  }
}

/** The spoken line for reminders that fire together — one calm sentence instead of five interruptions. */
export function batchReminderLine(titles: Array<{ title: string; time: string }>): string {
  if (!titles.length) return '';
  if (titles.length === 1) return `${titles[0].title} — it's ${formatHHMM12h(titles[0].time)}.`;
  const names = titles.map((t) => t.title);
  const list = names.length === 2 ? `${names[0]} and ${names[1]}` : `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`;
  return `${titles.length} reminders: ${list}.`;
}

/**
 * v7 smart delivery: should this reminder make sound and speak right now?
 * Quiet while a focus session runs (unless the reminder is strict), quiet inside the sleep
 * window, and a reminder the user already handled is never announced again.
 */
export function reminderDelivery(rem: Pick<Reminder, 'strict' | 'intervalMinutes'>, ctx: { focusRunning: boolean; inSleepWindow: boolean; alreadyDone: boolean }): { notify: boolean; chime: boolean; speak: boolean; deferSpeech: boolean } {
  const strict = Boolean(rem.strict);
  if (ctx.alreadyDone) return { notify: false, chime: false, speak: false, deferSpeech: false };
  if (ctx.inSleepWindow && rem.intervalMinutes > 0) return { notify: false, chime: false, speak: false, deferSpeech: false };
  if (ctx.focusRunning && !strict) return { notify: true, chime: false, speak: false, deferSpeech: true };
  return { notify: true, chime: true, speak: true, deferSpeech: false };
}

/** The `timeRule` prompt field: the full time context for the user's settings at `now`. */
export function coachTimeRule(settings: { bedTime?: string; wakeTime?: string }, now: Date): string {
  const today = toDateKey(now);
  return buildTimeContext({ wallMinutes: wallMinutes(now), bedTime: settings.bedTime, wakeTime: settings.wakeTime, todayKey: today, weekday: englishWeekday(today) }).lines.join('\n');
}

// ---------------------------------------------------------------------------
// v7 catch-up reminders ("if I miss, remind me again") — pure so the rule is testable
// ---------------------------------------------------------------------------

export interface CatchUpInput {
  /** The reminder that was just marked missed. */
  reminder: Pick<Reminder, 'title' | 'category' | 'time' | 'intervalMinutes'>;
  /** The user's location clock right now. */
  now: Date;
  bedTime?: string;
  wakeTime?: string;
  todayKey: string;
  /** One-off reminders that already exist (title + date), so nothing is created twice. */
  existing: Array<Pick<Reminder, 'title' | 'oneOffDate'>>;
  /** Minutes after the miss before the catch-up fires (default 30). */
  delayMinutes?: number;
}

/** The reminder to create, or null when none is needed (interval reminder, a catch-up itself, or one already exists). */
export function catchUpReminderFor(input: CatchUpInput): { title: string; category: Reminder['category']; time: string; oneOffDate: string; aiNote: string } | null {
  const rem = input.reminder;
  if (rem.intervalMinutes > 0) return null;
  if (rem.title.startsWith('Catch up:')) return null;
  const delay = input.delayMinutes ?? 30;
  const at = new Date(input.now.getTime() + delay * 60000);
  const pad = (n: number) => String(n).padStart(2, '0');
  let time = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
  let dateKey = input.todayKey;
  // Inside the sleep window the catch-up waits for 30 minutes after wake-up — tomorrow when
  // bedtime is before midnight and the window crosses it.
  const bed = parseHHMMToMinutes(input.bedTime, 22 * 60 + 30);
  const wake = parseHHMMToMinutes(input.wakeTime, 6 * 60);
  const atMin = at.getHours() * 60 + at.getMinutes();
  const inSleep = bed !== wake && (bed > wake ? atMin >= bed || atMin < wake : atMin >= bed && atMin < wake);
  if (inSleep) {
    const wakePlus = wake + 30;
    time = `${pad(Math.floor((wakePlus % 1440) / 60))}:${pad(wakePlus % 60)}`;
    // The catch-up lands on the day of the next wake-up: when the window crosses midnight and the
    // follow-up falls after bedtime, that wake-up is tomorrow.
    dateKey = toDateKey(at);
    if (bed > wake && atMin >= bed) dateKey = addDays(dateKey, 1);
  }
  const title = `Catch up: ${rem.title}`;
  if (input.existing.some((r) => r.title === title && (r.oneOffDate || '') === dateKey)) return null;
  return {
    title,
    category: rem.category,
    time,
    oneOffDate: dateKey,
    aiNote: `You missed "${rem.title}" at ${formatHHMM12h(rem.time)}. Do it now — two minutes, then it is done.`,
  };
}

/** One-off reminders whose date has passed are switched off so they stop counting as active. */
export function expiredOneOffIds(reminders: Array<Pick<Reminder, 'id' | 'enabled' | 'oneOffDate'>>, todayKey: string): string[] {
  return reminders.filter((r) => r.enabled && r.oneOffDate && r.oneOffDate < todayKey).map((r) => r.id);
}
