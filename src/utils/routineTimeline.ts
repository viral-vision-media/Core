/**
 * v8: the routine clock — pure math that turns a routine's step list into real clock times.
 *
 * The user sets a wake-up time (Settings → Sleep). A morning routine is anchored to it: the first
 * step starts at wake-up (or a few minutes after — see `ROUTINE_START_DELAY`), every step lasts
 * its `minutes`, and the next one starts when the previous ends. "Make Bed 2m · Brush Teeth 3m"
 * with a 6:00 wake-up therefore reads "Make Bed 6:05 → 6:07 · Brush Teeth 6:07 → 6:10".
 *
 * Evening routines are anchored to bedtime so the last step ends exactly when the user should be
 * asleep. A step may carry an explicit `offsetMinutes` (minutes after the anchor) to leave gaps.
 *
 * Framework-free so it is unit-tested in tests/v8-routine-clock.test.ts.
 */
import type { Routine, RoutineStep, UserSettings } from '../types/core';

/** Minutes after the anchor before the first step starts (a wake-up alarm needs a moment). */
export const ROUTINE_START_DELAY = 5;
/** A step that was not started counts as "overdue" for this long after its end. */
export const STEP_OVERDUE_GRACE_MIN = 20;

export interface StepTime {
  step: RoutineStep;
  /** Minutes since midnight (may exceed 24 × 60 for a routine that ends after midnight). */
  start: number;
  end: number;
  /** Explicit gap before this step (minutes), 0 when it follows directly. */
  gapBefore: number;
}

export type StepStatus = 'done' | 'now' | 'overdue' | 'upcoming' | 'skipped';

export function parseHm(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const [h, m] = value.split(':').map(Number);
  if (!Number.isFinite(h) || h < 0 || h > 24) return fallback;
  return h * 60 + (Number.isFinite(m) ? m : 0);
}

export function toHm(minutes: number): string {
  const wrapped = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(wrapped / 60)).padStart(2, '0')}:${String(wrapped % 60).padStart(2, '0')}`;
}

/** 24-hour minutes → "6:05 AM" (12-hour clock, like the rest of the app). */
export function formatMinutes12h(minutes: number): string {
  const wrapped = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

/** "6:05 – 6:10 AM" — the second suffix is dropped when both are in the same half of the day. */
export function formatRange(start: number, end: number): string {
  const a = formatMinutes12h(start);
  const b = formatMinutes12h(end);
  const [aTime, aSuffix] = a.split(' ');
  const [bTime, bSuffix] = b.split(' ');
  return aSuffix === bSuffix ? `${aTime} – ${bTime} ${aSuffix}` : `${a} – ${b}`;
}

/** True when the routine is due on the given weekday (0 = Sunday … 6 = Saturday). */
export function routineDueOn(routine: Routine, weekday: number): boolean {
  const days = routine.repeatDays;
  if (!days || days.length === 0) return true;
  return days.includes(weekday);
}

/** Minutes the whole routine takes (sum of the steps plus explicit gaps). */
export function routineTotalMinutes(routine: Routine): number {
  return routine.steps.reduce((sum, s) => sum + Math.max(1, s.minutes || 1), 0);
}

/**
 * The minute the routine's clock is anchored to. Morning routines start at wake-up (+ the start
 * delay), evening ones are placed so that they END at bedtime, custom ones use their own time.
 */
export function anchorMinutes(routine: Routine, settings: Pick<UserSettings, 'wakeTime' | 'bedTime'>): number {
  const anchor = routine.anchor || (routine.period === 'Evening' ? 'bed' : 'wake');
  if (anchor === 'custom') return parseHm(routine.startTime, routine.period === 'Evening' ? 21 * 60 : 7 * 60);
  if (anchor === 'bed') {
    const bed = parseHm(settings.bedTime, 22 * 60 + 30);
    return bed - routineTotalMinutes(routine);
  }
  const wake = parseHm(settings.wakeTime, 6 * 60);
  return wake + ROUTINE_START_DELAY;
}

/**
 * Clock times for every step. Steps without `offsetMinutes` follow each other; a step with one
 * starts exactly that many minutes after the anchor (a gap). Steps are sorted by start time so a
 * manual offset can never produce an overlapping, confusing timeline.
 */
export function stepTimes(routine: Routine, settings: Pick<UserSettings, 'wakeTime' | 'bedTime'>): StepTime[] {
  if (!routine.steps.length) return [];
  const anchor = anchorMinutes(routine, settings);
  let cursor = anchor;
  const out: StepTime[] = [];
  for (const step of routine.steps) {
    const duration = Math.max(1, step.minutes || 1);
    const start = typeof step.offsetMinutes === 'number' && step.offsetMinutes >= 0 ? anchor + step.offsetMinutes : cursor;
    const gapBefore = Math.max(0, start - cursor);
    out.push({ step, start, end: start + duration, gapBefore });
    cursor = start + duration;
  }
  return out;
}

/** Whole-minute "now" (minutes since midnight) of a Date. */
export function nowMinutes(now: Date): number {
  return now.getHours() * 60 + now.getMinutes();
}

/**
 * Where a step stands right now. `done` wins over everything; a step is "now" while its window is
 * open, "overdue" for a grace period after its window, and "upcoming" before it.
 */
export function stepStatus(time: StepTime, nowMin: number, done: boolean): StepStatus {
  if (done) return 'done';
  if (nowMin >= time.start && nowMin < time.end) return 'now';
  if (nowMin >= time.end && nowMin < time.end + STEP_OVERDUE_GRACE_MIN) return 'overdue';
  if (nowMin < time.start) return 'upcoming';
  return 'skipped';
}

export interface TimedStep extends StepTime {
  routine: Routine;
  status: StepStatus;
}

/** Every timed step of every due routine with its live status, sorted by start time. */
export function timedStepsForDay(data: { routines: Routine[]; settings: Pick<UserSettings, 'wakeTime' | 'bedTime'> }, now: Date): TimedStep[] {
  const nowMin = nowMinutes(now);
  const weekday = now.getDay();
  const out: TimedStep[] = [];
  for (const routine of data.routines) {
    if (routine.timed === false || !routine.steps.length || !routineDueOn(routine, weekday)) continue;
    for (const time of stepTimes(routine, data.settings)) {
      out.push({ ...time, routine, status: stepStatus(time, nowMin, time.step.done) });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

export interface ActiveStep {
  routine: Routine;
  step: RoutineStep;
  time: StepTime;
  status: 'now' | 'overdue';
  /** Minutes since the step's window opened. */
  minutesLate: number;
}

/**
 * The step the coach should force right now: the open step that started most recently (so an
 * overdue earlier step does not shadow the one that is due now). Null when nothing is due.
 */
export function activeRoutineStep(data: { routines: Routine[]; settings: Pick<UserSettings, 'wakeTime' | 'bedTime'> }, now: Date): ActiveStep | null {
  const open = timedStepsForDay(data, now).filter((t) => t.status === 'now' || t.status === 'overdue');
  if (!open.length) return null;
  // Prefer a step whose window is open; among those, the latest that started.
  const live = open.filter((t) => t.status === 'now');
  const pick = (live.length ? live : open).reduce((best, t) => (t.start > best.start ? t : best));
  return {
    routine: pick.routine,
    step: pick.step,
    time: pick,
    status: pick.status === 'overdue' ? 'overdue' : 'now',
    minutesLate: Math.max(0, nowMinutes(now) - pick.start),
  };
}

export interface NextStep {
  routine: Routine;
  step: RoutineStep;
  time: StepTime;
  /** Whole minutes until the step starts. */
  inMinutes: number;
}

/** The next step that has not started yet today (null when the day's routines are finished). */
export function nextRoutineStep(data: { routines: Routine[]; settings: Pick<UserSettings, 'wakeTime' | 'bedTime'> }, now: Date): NextStep | null {
  const nowMin = nowMinutes(now);
  const upcoming = timedStepsForDay(data, now)
    .filter((t) => t.status === 'upcoming' && !t.step.done)
    .sort((a, b) => a.start - b.start);
  if (!upcoming.length) return null;
  const first = upcoming[0];
  return { routine: first.routine, step: first.step, time: first, inMinutes: Math.max(0, first.start - nowMin) };
}

/** Share (0..1) of a routine's clock that has passed, for the progress rail on the timeline. */
export function routineProgress(routine: Routine, settings: Pick<UserSettings, 'wakeTime' | 'bedTime'>, now: Date): number {
  const times = stepTimes(routine, settings);
  if (!times.length) return 0;
  const start = times[0].start;
  const end = times[times.length - 1].end;
  if (end <= start) return 0;
  const nowMin = nowMinutes(now);
  return Math.max(0, Math.min(1, (nowMin - start) / (end - start)));
}

/** The offset a NEW step at `index` should get so it does not collide (appended = after the last). */
export function offsetForNewStep(routine: Routine, index?: number): number | undefined {
  const steps = routine.steps;
  if (!steps.length) return undefined;
  const at = index === undefined || index < 0 || index >= steps.length ? steps.length - 1 : index;
  const prev = steps[at];
  const prevOffset = prev.offsetMinutes ?? steps.slice(0, at).reduce((s, x) => s + Math.max(1, x.minutes || 1), 0);
  return prevOffset + Math.max(1, prev.minutes || 1);
}

/** "Make Bed 6:05–6:10, Brush Teeth 6:10–6:13" — one line for the coach's snapshot / voice. */
export function routineTimelineLine(routine: Routine, settings: Pick<UserSettings, 'wakeTime' | 'bedTime'>): string {
  return stepTimes(routine, settings)
    .map((t) => `${t.step.title} ${formatRange(t.start, t.end)}${t.step.done ? ' ✓' : ''}`)
    .join(', ');
}

/** A short forcing line the coach says when a step's time arrives. */
export function stepNudgeLine(step: RoutineStep, time: StepTime, minutesLate: number, name: string): string {
  const window = formatRange(time.start, time.end);
  const who = name ? `${name}` : 'Champion';
  if (minutesLate <= 1) return `It's time: ${step.title}. ${window}. Start now — ${Math.max(1, step.minutes)} minutes, nothing else.`;
  return `${who}, ${step.title} was due ${minutesLate} minutes ago. ${window}. Do it now, before the next step.`;
}
