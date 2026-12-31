/**
 * v4 Routine Run mode — pure state helpers (timers and voice live in the component).
 * Zero tokens: the coach lines are assembled on-device.
 */
import type { RoutineStep } from '../types/core';

export function nextStepIndex(steps: RoutineStep[], from: number): number {
  for (let i = from; i < steps.length; i++) if (!steps[i].done) return i;
  return -1;
}

export function runModeTotalMinutes(steps: RoutineStep[]): number {
  return steps.reduce((n, s) => n + (s.minutes > 0 ? s.minutes : 0), 0);
}

/** Seconds a step gets: its own duration, or the average of the routine (min 20 s). */
export function stepSeconds(steps: RoutineStep[], index: number): number {
  const own = steps[index]?.minutes || 0;
  if (own > 0) return own * 60;
  const total = runModeTotalMinutes(steps);
  if (total <= 0) return 45;
  return Math.max(20, Math.round((total * 60) / Math.max(1, steps.length)));
}

export function stepLine(title: string, index: number, count: number, steps: RoutineStep[]): string {
  const minutes = steps[index]?.minutes || 0;
  const time = minutes > 0 ? `${minutes} minute${minutes === 1 ? '' : 's'}` : 'go at your pace';
  return `Step ${index + 1} of ${count}: ${steps[index]?.title}. ${time}.`;
}

export function timeUpLine(nextTitle: string | null): string {
  return nextTitle ? `Time. Next: ${nextTitle}.` : 'Time. Finish strong.';
}

export function completeLine(title: string, steps: RoutineStep[]): string {
  const minutes = runModeTotalMinutes(steps);
  return minutes > 0 ? `${title} complete — ${minutes} minutes, all steps done. Locked in.` : `${title} complete. Every step done. Locked in.`;
}

export function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
