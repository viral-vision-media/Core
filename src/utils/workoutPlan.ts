/**
 * v3 AI workout plan — pure validation + helpers.
 * The model proposes 7 days; only exercises that exist in the app survive, numbers are clamped and
 * a plan with fewer than two training days is rejected.
 * Unit-tested in tests/v3.test.ts.
 */
import type { WorkoutPlan, WorkoutPlanDay } from '../types/core';
import { now as clockNow } from './clock';

export type WorkoutGoal = NonNullable<WorkoutPlan>['goal'];
export type WorkoutLevel = NonNullable<WorkoutPlan>['level'];

export const WORKOUT_GOALS: Array<{ value: WorkoutGoal; label: string }> = [
  { value: 'strength', label: 'Build strength' },
  { value: 'fatloss', label: 'Lose fat' },
  { value: 'flexibility', label: 'Move better' },
  { value: 'endurance', label: 'Last longer' },
];

export const WORKOUT_LEVELS: Array<{ value: WorkoutLevel; label: string }> = [
  { value: 'beginner', label: 'Beginner' },
  { value: 'intermediate', label: 'Intermediate' },
  { value: 'advanced', label: 'Advanced' },
];

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export function validateWorkoutPlan(
  raw: unknown,
  knownExerciseIds: string[],
  goal: WorkoutGoal,
  level: WorkoutLevel
): WorkoutPlan | null {
  const x = (raw || {}) as { days?: Record<string, unknown>; notes?: string };
  if (!x.days || typeof x.days !== 'object') return null;
  const known = new Set(knownExerciseIds);
  const days: Record<string, WorkoutPlanDay | null> = {};
  let trainingDays = 0;
  for (let d = 0; d < 7; d++) {
    const key = String(d);
    const day = x.days[key];
    const dayObj = (day || null) as { title?: unknown; exerciseIds?: unknown; exercises?: unknown; sets?: unknown; reps?: unknown } | null;
    if (!dayObj || typeof dayObj !== 'object') {
      days[key] = null;
      continue;
    }
    const idsRaw = Array.isArray(dayObj.exerciseIds) ? dayObj.exerciseIds : Array.isArray(dayObj.exercises) ? dayObj.exercises : [];
    const ids = idsRaw.map((id) => String(id)).filter((id) => known.has(id)).slice(0, 8);
    if (ids.length === 0) {
      days[key] = null;
      continue;
    }
    trainingDays += 1;
    days[key] = {
      title: String(dayObj.title || '').trim().slice(0, 60) || `Day ${d + 1}`,
      exerciseIds: ids,
      sets: clamp(dayObj.sets, 1, 10, 3),
      reps: clamp(dayObj.reps, 1, 100, 10),
    };
  }
  if (trainingDays < 2) return null;
  return { goal, level, days, notes: String(x.notes || '').slice(0, 300), createdAt: clockNow().toISOString() };
}

export function todaySession(plan: WorkoutPlan | null | undefined, now: Date): WorkoutPlanDay | null {
  if (!plan) return null;
  return plan.days[String(now.getDay())] || null;
}

export function planToText(plan: WorkoutPlan | null | undefined, nameOf: (id: string) => string): string {
  if (!plan) return 'Workout plan: none.';
  const days = Object.keys(plan.days)
    .sort()
    .map((d) => {
      const day = plan.days[d];
      if (!day) return `${d}:rest`;
      return `${d}:${day.title}(${day.exerciseIds.map(nameOf).join('+')} ${day.sets}x${day.reps})`;
    });
  return `Workout plan (${plan.goal}, ${plan.level}, weekday 0=Sun): ${days.join('; ')}.`;
}
