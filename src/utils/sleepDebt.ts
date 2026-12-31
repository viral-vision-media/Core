/**
 * v3 sleep debt + nap presets — pure.
 * Sleep debt: cumulative difference between logged sleep and the goal over the last N days
 * (only days with a logged value count, so a quiet week is not "debt").
 * Unit-tested in tests/v3.test.ts.
 */
import type { DailyMetrics } from '../types/core';
import { getLastNDays, parseHHMMToMinutes } from './date';

export interface SleepDebtDay {
  date: string;
  minutes: number; // 0 = nothing logged
  diff: number; // minutes vs goal, 0 when nothing logged
}

export interface SleepDebt {
  goalMinutes: number;
  loggedDays: number;
  avgMinutes: number;
  /** Sum of (logged − goal). Negative = deficit. */
  debtMinutes: number;
  days: SleepDebtDay[];
}

export function sleepDebt(
  dailyLogs: Record<string, DailyMetrics> | undefined,
  goalHours: number,
  todayKey: string,
  days = 14
): SleepDebt {
  const goal = Math.max(60, Math.round((Number(goalHours) || 8) * 60));
  const keys = getLastNDays(todayKey, days);
  const out: SleepDebtDay[] = [];
  let sum = 0;
  let logged = 0;
  for (const key of keys) {
    const hours = dailyLogs?.[key]?.sleepHours;
    const minutes = hours && hours > 0 ? Math.round(Math.min(20, hours) * 60) : 0;
    if (minutes > 0) {
      logged += 1;
      sum += minutes;
    }
    out.push({ date: key, minutes, diff: minutes > 0 ? minutes - goal : 0 });
  }
  return {
    goalMinutes: goal,
    loggedDays: logged,
    avgMinutes: logged ? Math.round(sum / logged) : 0,
    debtMinutes: logged ? sum - goal * logged : 0,
    days: out,
  };
}

export function formatDebt(minutes: number): string {
  if (minutes === 0) return 'Even with the goal';
  const abs = Math.abs(minutes);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  const span = h && m ? `${h}h ${m}m` : h ? `${h}h` : `${m}m`;
  return minutes < 0 ? `${span} behind` : `${span} ahead`;
}

export function formatMinutesShort(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h && m ? `${h}h ${m}m` : h ? `${h}h` : `${m}m`;
}

export interface NapPreset {
  id: string;
  label: string;
  minutes: number;
  note: string;
}

/** Cycle-safe naps: 20 min stays in light sleep, 90 min completes one full cycle. */
export const NAP_PRESETS: NapPreset[] = [
  { id: 'nap20', label: 'Power nap', minutes: 20, note: 'Light sleep only — wakes you refreshed, not groggy' },
  { id: 'nap90', label: 'Full cycle', minutes: 90, note: 'One complete sleep cycle incl. deep sleep' },
];

/** 90-minute naps are safe with a long stretch before bed; close to bedtime only the 20-minute nap is. */
export function recommendedNap(now: Date, bedTime: string | undefined): NapPreset {
  const bed = parseHHMMToMinutes(bedTime, 22 * 60);
  const untilBed = (bed - (now.getHours() * 60 + now.getMinutes()) + 1440) % 1440;
  return untilBed >= 480
    ? NAP_PRESETS[1]
    : NAP_PRESETS[0];
}

export function sleepDebtToText(debt: SleepDebt): string {
  if (debt.loggedDays === 0) return 'No sleep logged in the last 14 days.';
  return `Sleep (14 d): ${debt.loggedDays} nights logged, avg ${formatMinutesShort(debt.avgMinutes)}, goal ${formatMinutesShort(debt.goalMinutes)}, ${formatDebt(debt.debtMinutes)}.`;
}
