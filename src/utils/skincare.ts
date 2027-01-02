/**
 * v8: skincare — defaults, clock times, streaks. Pure and framework-free.
 *
 * The default routine is a real, ordered AM / PM regimen with a picture and a how-to for every
 * step. AM step times follow the wake-up time (like the morning routine); PM steps lead up to
 * bedtime. Logs are `dateKey → stepId → ISO`.
 */
import type { SkincareLogs, SkincarePeriod, SkincareState, SkincareStep } from '../types/core';
import { getLastNDays, toDateKey } from './date';
import { parseHm, toHm } from './routineTimeline';

export interface SkincareStepSeed {
  key: string;
  title: string;
  hint: string;
  icon: SkincareStep['icon'];
  period: SkincarePeriod;
  seconds: number;
  photo?: boolean;
}

/** Order matters — it is the order the steps are done in. */
export const DEFAULT_SKINCARE_STEPS: SkincareStepSeed[] = [
  { key: 'cleanse_am', title: 'Cleanser', hint: 'Lukewarm water, gentle cleanser, 60 seconds.', icon: 'skincare', period: 'AM', seconds: 60, photo: true },
  { key: 'tone_am', title: 'Toner', hint: 'Pat in — do not rub. Lets the serum absorb.', icon: 'water', period: 'AM', seconds: 20 },
  { key: 'serum_am', title: 'Vitamin C serum', hint: '3–4 drops on the face and neck. Brightens and protects.', icon: 'vitamins', period: 'AM', seconds: 30 },
  { key: 'moist_am', title: 'Moisturizer', hint: 'A pea-size amount, upward strokes.', icon: 'skincare', period: 'AM', seconds: 30 },
  { key: 'spf_am', title: 'Sunscreen SPF 50', hint: 'Two finger-lengths. The most important step of the day.', icon: 'sunlight', period: 'AM', seconds: 30, photo: true },
  { key: 'brush_am', title: 'Brush teeth', hint: 'Two minutes, before you leave the bathroom.', icon: 'brush', period: 'AM', seconds: 120 },
  { key: 'cleanse_pm', title: 'Cleanser', hint: 'Remove the day — sunscreen and sweat need a proper cleanse.', icon: 'skincare', period: 'PM', seconds: 60, photo: true },
  { key: 'exfoliate_pm', title: 'Exfoliate (2× a week)', hint: 'Only on Tuesday and Friday. Skip it on the other days.', icon: 'shower', period: 'PM', seconds: 30 },
  { key: 'serum_pm', title: 'Night serum', hint: 'Niacinamide or retinol — never both on the same night.', icon: 'vitamins', period: 'PM', seconds: 30 },
  { key: 'eye_pm', title: 'Eye cream', hint: 'Ring finger, one tap at a time — no pulling.', icon: 'skincare', period: 'PM', seconds: 20 },
  { key: 'moist_pm', title: 'Night moisturizer', hint: 'A slightly thicker layer than in the morning.', icon: 'skincare', period: 'PM', seconds: 30, photo: true },
  { key: 'brush_pm', title: 'Brush + floss', hint: 'Brush two minutes, then floss. Last thing before bed.', icon: 'brush', period: 'PM', seconds: 150 },
];

export function seedSkincare(): SkincareState {
  const steps: SkincareStep[] = DEFAULT_SKINCARE_STEPS.map((s) => ({
    id: `sk_${s.key}`,
    title: s.title,
    hint: s.hint,
    icon: s.icon,
    period: s.period,
    seconds: s.seconds,
    photo: Boolean(s.photo),
    builtin: true,
  }));
  return { steps, logs: {}, seeded: true };
}

/** Visible steps of one period in order. */
export function stepsForPeriod(state: SkincareState | undefined, period: SkincarePeriod): SkincareStep[] {
  return (state?.steps || []).filter((s) => s.period === period && !s.hidden);
}

export function isSkincareDone(logs: SkincareLogs | undefined, dateKey: string, stepId: string): boolean {
  return Boolean(logs?.[dateKey]?.[stepId]);
}

export function skincareDoneCount(state: SkincareState | undefined, dateKey: string, period: SkincarePeriod): { done: number; total: number } {
  const steps = stepsForPeriod(state, period);
  return { done: steps.filter((s) => isSkincareDone(state?.logs, dateKey, s.id)).length, total: steps.length };
}

/** Day is complete when every visible step of the period is logged. */
export function skincareDayComplete(state: SkincareState | undefined, dateKey: string, period: SkincarePeriod): boolean {
  const { done, total } = skincareDoneCount(state, dateKey, period);
  return total > 0 && done === total;
}

/**
 * Consecutive days (ending today or yesterday) on which BOTH periods were completed.
 * `getLastNDays` is oldest-first, so the walk starts at today and goes backwards.
 */
export function skincareStreak(state: SkincareState | undefined, today = toDateKey()): number {
  let streak = 0;
  const days = getLastNDays(today, 400).reverse();
  for (const key of days) {
    if (skincareDayComplete(state, key, 'AM') && skincareDayComplete(state, key, 'PM')) streak++;
    else if (key !== today) break;
  }
  return streak;
}

export function skincareBestStreak(state: SkincareState | undefined, today = toDateKey()): number {
  let best = 0;
  let run = 0;
  for (const key of getLastNDays(today, 400)) {
    if (skincareDayComplete(state, key, 'AM') && skincareDayComplete(state, key, 'PM')) {
      run++;
      best = Math.max(best, run);
    } else run = 0;
  }
  return best;
}

/** Last 7 days as a ratio per day (both periods done = 1, one = 0.5, none = 0). */
export function skincareWeek(state: SkincareState | undefined, today = toDateKey()): Array<{ dateKey: string; ratio: number }> {
  return getLastNDays(today, 7).map((dateKey) => {
    const am = skincareDayComplete(state, dateKey, 'AM');
    const pm = skincareDayComplete(state, dateKey, 'PM');
    return { dateKey, ratio: am && pm ? 1 : am || pm ? 0.5 : 0 };
  });
}

/** One step's length in whole minutes (steps are stored in seconds; a step never shows shorter than a minute). */
export function stepMinutes(step: SkincareStep): number {
  return Math.max(1, Math.ceil(Math.max(10, step.seconds || 30) / 60));
}

/**
 * Clock times for the steps of one period. AM steps start two minutes after the morning routine
 * ends (`morningEnd`, minutes since midnight; wake-up + 5 when there is no morning routine); PM
 * steps are placed so the last one ends five minutes before bedtime.
 */
export function skincareTimes(steps: SkincareStep[], period: SkincarePeriod, wakeTime: string | undefined, bedTime: string | undefined, morningEnd?: number): Array<{ step: SkincareStep; start: number; end: number }> {
  if (!steps.length) return [];
  const out: Array<{ step: SkincareStep; start: number; end: number }> = [];
  if (period === 'AM') {
    let cursor = typeof morningEnd === 'number' ? morningEnd + 2 : parseHm(wakeTime, 6 * 60) + 7;
    for (const step of steps) {
      const start = step.time ? parseHm(step.time, cursor) : cursor;
      const end = start + stepMinutes(step);
      out.push({ step, start, end });
      cursor = end;
    }
    return out;
  }
  const total = steps.reduce((sum, x) => sum + stepMinutes(x), 0);
  let cursor = parseHm(bedTime, 22 * 60 + 30) - total - 5;
  for (const step of steps) {
    const start = step.time ? parseHm(step.time, cursor) : cursor;
    const end = start + stepMinutes(step);
    out.push({ step, start, end });
    cursor = end;
  }
  return out;
}

/** Minutes since midnight when the morning routine(s) end (wake-up + 5 when there are none). */
export function morningRoutineEnd(routines: Array<{ period: string; steps: Array<{ minutes: number; offsetMinutes?: number }>; timed?: boolean }>, wakeTime: string | undefined): number {
  let end = parseHm(wakeTime, 6 * 60) + 5;
  for (const r of routines) {
    if (r.period !== 'Morning' || r.timed === false || !r.steps.length) continue;
    let cursor = end;
    for (const s of r.steps) {
      const start = typeof s.offsetMinutes === 'number' ? parseHm(wakeTime, 6 * 60) + 5 + s.offsetMinutes : cursor;
      cursor = start + Math.max(1, s.minutes || 1);
    }
    end = Math.max(end, cursor);
  }
  return end;
}

export function skincareTimelineLine(state: SkincareState | undefined, today = toDateKey()): string {
  if (!state) return 'Skincare: not set up';
  const am = skincareDoneCount(state, today, 'AM');
  const pm = skincareDoneCount(state, today, 'PM');
  return `Skincare today: AM ${am.done}/${am.total}, PM ${pm.done}/${pm.total}; streak ${skincareStreak(state, today)}d`;
}

export { toHm };
