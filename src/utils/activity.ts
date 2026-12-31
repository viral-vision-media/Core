/**
 * Activity ledger — stats over "What are you doing right now?" samples. Pure.
 */
import type { ActivitySample, ActivityVerdict } from '../types/core';
import { getLastNDays } from './date';

export interface ActivityStats {
  total: number;
  good: number;
  neutral: number;
  bad: number;
  /** 0-100: good / (good + bad + neutral). */
  goodPct: number;
  /** 0-100: good + neutral share (time not wasted). */
  qualityScore: number;
  /** Hour 0-23 -> { good, neutral, bad } */
  byHour: Record<number, { good: number; neutral: number; bad: number }>;
  /** Activities most often logged as bad (with counts). */
  topBad: Array<{ activity: string; count: number }>;
  topGood: Array<{ activity: string; count: number }>;
  /** Consecutive days (ending today) with at least 3 samples. */
  streak: number;
  today: number;
  verdicts: Record<ActivityVerdict, number>;
}

export const VERDICT_LABEL: Record<ActivityVerdict, string> = {
  good: 'On track',
  neutral: 'Neutral',
  bad: 'Off track',
  unclear: 'Unclear',
};

const MAX_SAMPLES = 2000;

export function summarizeActivity(samples: ActivitySample[] | undefined, todayKey: string): ActivityStats {
  const list = (samples || []).filter((s) => s && s.activity).slice(0, MAX_SAMPLES);
  const byHour: ActivityStats['byHour'] = {};
  const badCount = new Map<string, number>();
  const goodCount = new Map<string, number>();
  let good = 0;
  let neutral = 0;
  let bad = 0;
  let today = 0;
  const dayCount = new Map<string, number>();
  for (const s of list) {
    const bucket = (byHour[s.hour] ||= { good: 0, neutral: 0, bad: 0 });
    if (s.verdict === 'good') {
      good++;
      bucket.good++;
      bump(goodCount, s.activity);
    } else if (s.verdict === 'bad') {
      bad++;
      bucket.bad++;
      bump(badCount, s.activity);
    } else {
      neutral++;
      bucket.neutral++;
    }
    if (s.date === todayKey) today++;
    dayCount.set(s.date, (dayCount.get(s.date) || 0) + 1);
  }
  const denom = good + bad + neutral;
  let streak = 0;
  for (const key of getLastNDays(todayKey, 30).reverse()) {
    if ((dayCount.get(key) || 0) >= 3) streak++;
    else if (key !== todayKey) break;
  }
  return {
    total: list.length,
    good,
    neutral,
    bad,
    goodPct: denom ? Math.round((good / denom) * 100) : 0,
    qualityScore: denom ? Math.round(((good + neutral * 0.6) / denom) * 100) : 0,
    byHour,
    topBad: top(badCount),
    topGood: top(goodCount),
    streak,
    today,
    verdicts: { good, neutral, bad, unclear: 0 },
  };
}

function bump(map: Map<string, number>, key: string): void {
  const k = key.trim().toLowerCase().slice(0, 40);
  if (k) map.set(k, (map.get(k) || 0) + 1);
}

function top(map: Map<string, number>, n = 3): Array<{ activity: string; count: number }> {
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([activity, count]) => ({ activity: activity.charAt(0).toUpperCase() + activity.slice(1), count }));
}

/** Compact text for the AI snapshot. */
export function activityToText(samples: ActivitySample[] | undefined, todayKey: string): string {
  const list = (samples || []).filter((s) => s.date === todayKey).slice(0, 12);
  if (!list.length) return 'Activity check-ins today: none yet';
  return `Activity check-ins today (${list.map((s) => `${s.activity}=${s.verdict}`).join('; ')})`;
}
