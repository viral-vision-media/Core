/**
 * v9: hydration intelligence — pure functions over the per-drink log.
 *
 * Every drink is stored with its time (`DailyMetrics.waterLog`). From that history the app learns
 * WHEN the user usually drinks, spots the long dry gaps, and the coach can schedule a reminder
 * into the next gap on its own.
 */
import { wallOf } from './clock';

export interface WaterDrink {
  /** ISO instant. */
  at: string;
  ml: number;
}

export type WaterLog = Record<string, WaterDrink[]>;

export function drinksOn(log: WaterLog | undefined, dateKey: string): WaterDrink[] {
  return [...(log?.[dateKey] || [])].sort((a, b) => a.at.localeCompare(b.at));
}

export function minutesOf(atIso: string, dateKey: string): number | null {
  const d = new Date(atIso);
  if (Number.isNaN(d.getTime())) return null;
  // The drink's wall time (user's zone) on its own day.
  const w = wallOf(d);
  if (`${w.getFullYear()}-${String(w.getMonth() + 1).padStart(2, '0')}-${String(w.getDate()).padStart(2, '0')}` !== dateKey) return null;
  return w.getHours() * 60 + w.getMinutes();
}

export interface HydrationPattern {
  /** Usual drink times as 2-hour buckets ("08–10"), most frequent first. */
  usualBuckets: Array<{ label: string; count: number; avgMl: number }>;
  /** Longest gap between drinks today (minutes), and when it started. */
  longestGapToday: { minutes: number; fromMin: number } | null;
  /** Minutes since the last drink today (null when nothing was drunk). */
  sinceLastDrink: number | null;
  /** Average daily total over the logged days. */
  avgDailyMl: number;
  /** Days with any drink log. */
  daysLogged: number;
  /** The next 2-hour window today in which the user usually drinks but has not yet. */
  nextUsualWindow: { label: string; startMin: number; endMin: number } | null;
}

export function hydrationPattern(log: WaterLog | undefined, dateKey: string, nowMin: number): HydrationPattern {
  const buckets: Record<string, { count: number; ml: number }> = {};
  let days = 0;
  let totalMl = 0;
  for (const [day, drinks] of Object.entries(log || {})) {
    if (!Array.isArray(drinks) || !drinks.length) continue;
    days++;
    for (const d of drinks) {
      const m = minutesOf(d.at, day);
      if (m === null) continue;
      const b = Math.floor(m / 120) * 2;
      const key = `${String(b).padStart(2, '0')}–${String(b + 2).padStart(2, '0')}`;
      buckets[key] = buckets[key] || { count: 0, ml: 0 };
      buckets[key].count += 1;
      buckets[key].ml += Math.max(0, d.ml || 0);
      totalMl += Math.max(0, d.ml || 0);
    }
  }
  const usualBuckets = Object.entries(buckets)
    .map(([label, v]) => ({ label, count: v.count, avgMl: Math.round(v.ml / v.count) }))
    .sort((a, b) => b.count - a.count);
  const today = drinksOn(log, dateKey)
    .map((d) => ({ ...d, min: minutesOf(d.at, dateKey) }))
    .filter((d): d is WaterDrink & { min: number } => d.min !== null);
  let longest: HydrationPattern['longestGapToday'] = null;
  let prev: number | null = today.length ? 6 * 60 : null;
  for (const d of today) {
    const gap = d.min - (prev ?? d.min);
    if (prev !== null && (!longest || gap > longest.minutes)) longest = { minutes: gap, fromMin: prev };
    prev = d.min;
  }
  const last = today[today.length - 1];
  const sinceLastDrink = last ? nowMin - last.min : null;
  if (last && (!longest || nowMin - last.min > longest.minutes)) longest = { minutes: Math.max(0, nowMin - last.min), fromMin: last.min };
  const seenToday = new Set(today.map((d) => Math.floor(d.min / 120) * 2));
  const nextUsualWindow = usualBuckets
    .map((b) => ({ label: b.label, startMin: Number(b.label.slice(0, 2)) * 60, endMin: (Number(b.label.slice(0, 2)) + 2) * 60 }))
    .find((w) => !seenToday.has(w.startMin / 60) && w.endMin > nowMin) || null;
  return { usualBuckets: usualBuckets.slice(0, 5), longestGapToday: longest, sinceLastDrink, avgDailyMl: days ? Math.round(totalMl / days) : 0, daysLogged: days, nextUsualWindow };
}

/** What the coach says about the pattern (one or two lines). */
export function hydrationInsight(p: HydrationPattern, goalMl: number, todayMl: number): string {
  const parts: string[] = [];
  if (p.usualBuckets.length) parts.push(`usually drinks in the ${p.usualBuckets.slice(0, 2).map((b) => b.label).join(' and ')} windows`);
  if (p.sinceLastDrink !== null && p.sinceLastDrink >= 120) parts.push(`nothing for ${Math.round(p.sinceLastDrink / 60)} h now`);
  if (p.sinceLastDrink === null) parts.push('nothing drunk yet today');
  if (goalMl > 0) parts.push(`${Math.round((todayMl / goalMl) * 100)}% of the ${Math.round(goalMl / 100) / 10} L goal`);
  return parts.join('; ') || 'no pattern yet — log a few drinks and the coach learns your rhythm';
}

/** The minute for an automatic hydration reminder: inside the next usual window, or 90 min from now. */
export function suggestedHydrationMinute(p: HydrationPattern, nowMin: number): number | null {
  if (p.nextUsualWindow) return Math.max(nowMin + 5, p.nextUsualWindow.startMin + 10);
  if (p.sinceLastDrink === null || p.sinceLastDrink >= 90) return nowMin + 5;
  return nowMin + Math.max(10, 90 - p.sinceLastDrink);
}
