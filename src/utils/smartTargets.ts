/**
 * v3 smart targets — pure.
 * Protein goal from the latest body weight (1.8 g / kg, within 90 days) and +500 ml water on hot days.
 * Unit-tested in tests/v3.test.ts.
 */
import type { CoreData, UserSettings } from '../types/core';
import { toDateKey } from './date';

export const PROTEIN_PER_KG = 1.8;
const WEIGHT_FRESH_DAYS = 90;

export function latestWeightKg(data: CoreData, todayKey: string): number | null {
  const fresh = (data.measurements || [])
    .filter((m) => m.weightKg > 0 && m.date <= todayKey && daysAgo(m.date, todayKey) <= WEIGHT_FRESH_DAYS)
    .sort((a, b) => b.date.localeCompare(a.date));
  return fresh[0]?.weightKg ?? null;
}

function daysAgo(dateKey: string, todayKey: string): number {
  const ms = new Date(todayKey + 'T00:00:00').getTime() - new Date(dateKey + 'T00:00:00').getTime();
  return Math.round(ms / 86400000);
}

export function proteinGoalFor(
  data: CoreData,
  settings: Pick<UserSettings, 'proteinGoalGrams' | 'proteinByWeight'>,
  todayKey = toDateKey()
): number {
  const own = settings.proteinGoalGrams ?? 130;
  if (settings.proteinByWeight === false) return own;
  const weight = latestWeightKg(data, todayKey);
  if (!weight) return own;
  return Math.max(40, Math.round((weight * PROTEIN_PER_KG) / 10) * 10);
}

export const HEAT_EXTRA_ML = 500;
export const HEAT_THRESHOLD_C = 30;

export function waterGoalFor(settings: Pick<UserSettings, 'waterGoalMl' | 'waterByHeat'>, tempC: number | null | undefined): number {
  const base = settings.waterGoalMl ?? 2500;
  return settings.waterByHeat !== false && tempC !== null && tempC !== undefined && tempC >= HEAT_THRESHOLD_C ? base + HEAT_EXTRA_ML : base;
}
