/**
 * v8: the smart schedule — pure logic.
 *
 * Core already had routines, reminders, tasks, medicines and training slots, but each lived on its
 * own page with no single picture of the day. This module brings them together:
 *
 *  - `buildDayTimeline` merges the wake alarm, timed routine steps, schedule events, reminders,
 *    medicine doses, training slots and custom alarms into ONE ordered timeline.
 *  - `freeSlots` / `findSlot` answer "when is there room for X?".
 *  - `replanAroundAbsence` is the intelligence behind "I'm going outside from 2 to 6": events that
 *    need the user to be home are moved to the nearest free slot, portable ones stay put, fixed
 *    ones (a meeting) are flagged instead of being touched.
 *
 * Framework-free; tested in tests/v8-schedule.test.ts.
 */
import type { CoreData, CustomAlarm, Reminder, ScheduleCategory, ScheduleEvent, SchedulePlace } from '../types/core';
import { CATEGORY_DEFAULT_MINUTES } from './routineIcons';
import { formatRange, parseHm, routineDueOn, stepTimes, toHm } from './routineTimeline';
import { isReminderDueOn } from './recurrence';
import { toDateKey } from './date';

export { parseHm, toHm, formatRange };

export const DEFAULT_EVENT_MINUTES = 30;

/** Place a category usually needs. The coach can override it per event. */
export const HOME_CATEGORIES: ScheduleCategory[] = ['Routine', 'Care'];

export function defaultPlaceFor(category: ScheduleCategory, title = ''): SchedulePlace {
  if (category === 'Routine' || category === 'Care') return 'home';
  if (category === 'Training') return 'gym';
  if (category === 'Work') return 'office';
  if (category === 'Study') return 'school';
  if (category === 'Meal' || category === 'Errand' || category === 'Personal') return 'anywhere';
  if (/\broom|bed|clean|tidy|shower|bath|kitchen|house\b/i.test(title)) return 'home';
  return 'anywhere';
}

export function eventDuration(event: Pick<ScheduleEvent, 'category' | 'start' | 'end'>): number {
  if (event.end) {
    const d = parseHm(event.end, 0) - parseHm(event.start, 0);
    if (d > 0) return d;
  }
  return CATEGORY_DEFAULT_MINUTES[event.category] || DEFAULT_EVENT_MINUTES;
}

export function eventEnd(event: Pick<ScheduleEvent, 'category' | 'start' | 'end'>): number {
  return parseHm(event.start, 0) + eventDuration(event);
}

/** True when the event is on the given day (date..endDate range, weekday rule). */
export function eventOnDay(event: ScheduleEvent, dateKey: string, weekday: number): boolean {
  if (event.repeatDays && event.repeatDays.length && !event.repeatDays.includes(weekday)) return false;
  if (event.date > dateKey) return false;
  if (event.endDate && event.endDate < dateKey) return false;
  if (!event.endDate && event.date !== dateKey) return false;
  return true;
}

export function eventsForDay(events: ScheduleEvent[] | undefined, dateKey: string, weekday: number): ScheduleEvent[] {
  return (events || []).filter((e) => eventOnDay(e, dateKey, weekday)).sort((a, b) => parseHm(a.start, 0) - parseHm(b.start, 0));
}

// ---- the merged timeline -------------------------------------------------------------

export type TimelineSource = 'wake' | 'routine' | 'event' | 'reminder' | 'medicine' | 'training' | 'alarm' | 'task';

export interface TimelineItem {
  id: string;
  title: string;
  /** Minutes since midnight. */
  start: number;
  end: number;
  category: ScheduleCategory;
  place: SchedulePlace;
  source: TimelineSource;
  /** Optional longer text (AI note, medicine dose). */
  note?: string;
  done?: boolean;
  /** For events: the record itself so the page can edit it. */
  event?: ScheduleEvent;
  reminderId?: string;
  routineId?: string;
  stepId?: string;
  taskId?: string;
  /** Set by `replanAroundAbsence` on items that were moved. */
  moved?: boolean;
  flexible?: boolean;
}

export interface TimelineOptions {
  /** Include the wake alarm and custom alarms (default true). */
  alarms?: boolean;
}

export function buildDayTimeline(data: CoreData, dateKey: string, now: Date, opts: TimelineOptions = {}): TimelineItem[] {
  const out: TimelineItem[] = [];
  const weekday = now.getDay();
  const settings = data.settings;
  const alarms = opts.alarms !== false;

  if (alarms && settings.alarmEnabled && settings.wakeTime) {
    out.push({ id: 'wake', title: settings.alarmLabel || 'Wake up', start: parseHm(settings.wakeTime, 360), end: parseHm(settings.wakeTime, 360) + 5, category: 'Wake', place: 'anywhere', source: 'wake' });
  }
  for (const routine of data.routines) {
    if (routine.timed === false || !routineDueOn(routine, weekday)) continue;
    for (const t of stepTimes(routine, settings)) {
      out.push({
        id: `rt_${routine.id}_${t.step.id}`, title: t.step.title, start: t.start, end: t.end, category: 'Routine', place: 'home',
        source: 'routine', done: t.step.done, routineId: routine.id, stepId: t.step.id,
      });
    }
  }
  for (const e of eventsForDay(data.schedule, dateKey, weekday)) {
    out.push({
      id: `ev_${e.id}`, title: e.title, start: parseHm(e.start, 0), end: eventEnd(e), category: e.category, place: e.place || 'anywhere',
      source: 'event', note: e.notes, event: e, done: Boolean(e.doneDates?.[dateKey]), flexible: e.flexible !== false,
    });
  }
  for (const rem of (data.reminders || []) as Reminder[]) {
    if (!rem.enabled || rem.intervalMinutes > 0 || !rem.time) continue;
    if (!isReminderDueOn(rem, dateKey)) continue;
    const start = parseHm(rem.time, 0);
    out.push({ id: `rem_${rem.id}`, title: rem.title, start, end: start + 10, category: reminderCategory(rem.category), place: 'anywhere', source: 'reminder', note: rem.aiNote, reminderId: rem.id });
  }
  for (const slot of settings.trainingSchedule || []) {
    if (!slot.enabled || !slot.time) continue;
    const start = parseHm(slot.time, 0);
    out.push({ id: `tr_${slot.id}`, title: `${slot.discipline} session`, start, end: start + 45, category: 'Training', place: 'gym', source: 'training', note: slot.label });
  }
  const todayDoses = (data.medicines || []).filter((m) => m.enabled);
  for (const med of todayDoses) {
    for (const time of med.times || []) {
      const start = parseHm(time, -1);
      if (start < 0) continue;
      out.push({ id: `md_${med.id}_${time}`, title: `${med.name} — ${med.dose}`, start, end: start + 5, category: 'Medicine', place: 'anywhere', source: 'medicine', note: med.purpose });
    }
  }
  if (alarms) {
    for (const alm of (data.customAlarms || []) as CustomAlarm[]) {
      if (!alm.enabled || !alm.time) continue;
      if (alm.repeatDays && alm.repeatDays.length && !alm.repeatDays.includes(weekday)) continue;
      const start = parseHm(alm.time, -1);
      if (start < 0) continue;
      out.push({ id: `al_${alm.id}`, title: alm.label || 'Alarm', start, end: start + 5, category: 'Other', place: 'anywhere', source: 'alarm' });
    }
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end);
}

function reminderCategory(c: Reminder['category']): ScheduleCategory {
  switch (c) {
    case 'Meal': return 'Meal';
    case 'Gym': return 'Training';
    case 'Medicine': return 'Medicine';
    case 'Care':
    case 'Room': return 'Care';
    case 'Wake': return 'Wake';
    case 'Sleep': return 'Sleep';
    case 'Focus': return 'Work';
    default: return 'Other';
  }
}

/** Open (not done) tasks that are due on or before the day and have no time — the "flexible pool". */
export function flexibleTasksForDay(data: CoreData, dateKey: string) {
  return data.tasks.filter((t) => !t.completed && t.dueDate && t.dueDate <= dateKey);
}

// ---- time math ------------------------------------------------------------------------

export function overlaps(a: Pick<TimelineItem, 'start' | 'end'>, b: Pick<TimelineItem, 'start' | 'end'>): boolean {
  return a.start < b.end && b.start < a.end;
}

export interface Conflict {
  a: TimelineItem;
  b: TimelineItem;
  /** Overlapping minutes. */
  minutes: number;
}

/** Pairs of items that overlap (routine steps and the wake alarm never count as conflicts). */
export function findConflicts(items: TimelineItem[]): Conflict[] {
  const sorted = [...items].sort((a, b) => a.start - b.start || a.end - b.end);
  const out: Conflict[] = [];
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      if (sorted[j].start >= sorted[i].end) break;
      const a = sorted[i];
      const b = sorted[j];
      if (a.source === 'wake' || b.source === 'wake') continue;
      if (a.source === 'routine' && b.source === 'routine') continue;
      if (a.done || b.done) continue;
      if (!overlaps(a, b)) continue;
      out.push({ a, b, minutes: Math.min(a.end, b.end) - Math.max(a.start, b.start) });
    }
  }
  return out;
}

export interface Slot {
  start: number;
  end: number;
}

/** Free windows between `from` and `to` that are at least `minMinutes` long. */
export function freeSlots(items: Array<Pick<TimelineItem, 'start' | 'end' | 'done'>>, from: number, to: number, minMinutes = 15): Slot[] {
  const busy = items.filter((i) => !i.done && i.end > from && i.start < to).map((i) => ({ start: Math.max(from, i.start), end: Math.min(to, i.end) })).sort((a, b) => a.start - b.start);
  const out: Slot[] = [];
  let cursor = from;
  for (const b of busy) {
    if (b.start - cursor >= minMinutes) out.push({ start: cursor, end: b.start });
    cursor = Math.max(cursor, b.end);
  }
  if (to - cursor >= minMinutes) out.push({ start: cursor, end: to });
  return out;
}

/** First free slot of `duration` minutes at or after `after` (same day, before `before`). */
export function findSlot(items: Array<Pick<TimelineItem, 'start' | 'end' | 'done'>>, after: number, duration: number, before = 23 * 60 + 59, step = 5): Slot | null {
  const start = Math.ceil(after / step) * step;
  for (const slot of freeSlots(items, start, before, duration)) {
    if (slot.end - slot.start >= duration) return { start: slot.start, end: slot.start + duration };
  }
  return null;
}

/** The item that is happening now, else the next one that has not started. */
export function nowOrNext(items: TimelineItem[], nowMin: number): { current: TimelineItem | null; next: TimelineItem | null } {
  const current = items.find((i) => !i.done && i.start <= nowMin && i.end > nowMin) || null;
  const next = items.find((i) => !i.done && i.start > nowMin) || null;
  return { current, next };
}

// ---- the intelligence: replanning ----------------------------------------------------

export interface Absence {
  /** Minutes since midnight. */
  from: number;
  to: number;
  /** Where the user is going — events that need THIS place can stay. */
  place: SchedulePlace;
  /** Short reason kept on the moved events ("outside", "meeting"). */
  reason?: string;
}

export interface Move {
  event: ScheduleEvent;
  from: string;
  to: string;
  /** Why the event was moved. */
  why: string;
}

export interface ReplanResult {
  /** Events with their new `start` / `end` (apply with the store's update action). */
  moves: Move[];
  /** Fixed events that collide with the absence and could not be moved. */
  conflicts: ScheduleEvent[];
  /** Events that were left alone because they can be done anywhere / at the destination. */
  kept: ScheduleEvent[];
}

/**
 * Moves the events that cannot happen while the user is away. Home events during an absence,
 * or events tied to another place, are moved to the nearest free slot after the absence — unless
 * the event is fixed (a meeting), which is reported as a conflict for the coach to explain.
 */
export function replanAroundAbsence(events: ScheduleEvent[], day: TimelineItem[], absence: Absence): ReplanResult {
  const moves: Move[] = [];
  const conflicts: ScheduleEvent[] = [];
  const kept: ScheduleEvent[] = [];
  const inWindow = events.filter((e) => parseHm(e.start, -1) >= 0 && parseHm(e.start, -1) < absence.to && eventEnd(e) > absence.from);
  const busy = day.filter((i) => !inWindow.some((e) => i.event?.id === e.id));
  for (const event of inWindow) {
    const place = event.place || 'anywhere';
    const portable = place === 'anywhere' || place === absence.place;
    if (portable) {
      kept.push(event);
      continue;
    }
    if (event.flexible === false) {
      conflicts.push(event);
      continue;
    }
    const duration = eventDuration(event);
    const slot = findSlot([...busy, ...moves.map((m) => ({ start: parseHm(m.to, 0), end: parseHm(m.to, 0) + eventDuration(m.event), done: false }))], absence.to, duration) || findSlot(busy, 0, duration, absence.from);
    if (!slot) {
      conflicts.push(event);
      continue;
    }
    const to = toHm(slot.start);
    moves.push({ event, from: event.start, to, why: absence.reason ? `moved while you are ${absence.reason}` : 'moved around your time out' });
    busy.push({ start: slot.start, end: slot.start + duration, done: false } as TimelineItem);
  }
  return { moves, conflicts, kept };
}

/** Builds schedule events for open tasks that have no place on the day yet (the "plan my day" seed). */
export function planTasksIntoDay(day: TimelineItem[], tasks: Array<{ id: string; title: string }>, opts: { wake: number; bed: number; blockMinutes?: number; after?: number }): Array<{ taskId: string; title: string; start: string; end: string }> {
  const block = opts.blockMinutes || 30;
  const out: Array<{ taskId: string; title: string; start: string; end: string }> = [];
  let cursor = opts.after ?? opts.wake + 60;
  const pool = [...day];
  for (const task of tasks) {
    const slot = findSlot(pool, cursor, block, opts.bed - 60);
    if (!slot) break;
    out.push({ taskId: task.id, title: task.title, start: toHm(slot.start), end: toHm(slot.end) });
    pool.push({ start: slot.start, end: slot.end, done: false } as TimelineItem);
    cursor = slot.end + 10;
  }
  return out;
}

/** "9:00 AM – 5:00 PM · 3 events, 1 moved" — one line for the coach's snapshot. */
export function dayTimelineLine(items: TimelineItem[], dateKey: string): string {
  const open = items.filter((i) => !i.done);
  if (!open.length) return `Nothing scheduled on ${dateKey}.`;
  return open.slice(0, 14).map((i) => `${toHm(i.start)} ${i.title}${i.done ? ' (done)' : ''}`).join('; ');
}

export function describeAbsence(result: ReplanResult): string {
  const parts: string[] = [];
  if (result.moves.length) parts.push(`moved ${result.moves.map((m) => `${m.event.title} to ${m.to}`).join(', ')}`);
  if (result.conflicts.length) parts.push(`could not move ${result.conflicts.map((e) => e.title).join(', ')}`);
  if (result.kept.length) parts.push(`${result.kept.length} can be done where you are`);
  return parts.join('; ') || 'nothing needed to change';
}

export { toDateKey };
