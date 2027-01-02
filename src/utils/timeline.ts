/**
 * v3 24-hour time-use timeline + focus-hours insight — pure.
 * Builds one bucket per hour of the day from activity check-ins, focus sessions and sleep, so
 * Home / Charts can show where the day actually went and the AI gets a compact text version.
 * Unit-tested in tests/v3.test.ts.
 */
import type { ActivitySample, FocusSession } from '../types/core';
import { instantAtWall, wall, wallHoursOf } from './clock';
import { getLastNDays, parseHHMMToMinutes, toDateKey } from './date';

export type TimelineKind = 'focus' | 'phone' | 'workout' | 'meal' | 'sleep' | 'study' | 'other';

export const TIMELINE_KIND_LABEL: Record<TimelineKind, string> = {
  focus: 'Deep focus',
  phone: 'Phone / scroll',
  workout: 'Training',
  meal: 'Meal',
  sleep: 'Sleep',
  study: 'Study / work',
  other: 'Other',
};

export interface TimelineBucket {
  hour: number;
  minutes: Partial<Record<TimelineKind, number>>;
  total: number;
}

/** The dominant kind of an hour, or null when nothing is recorded. */
export function bucketKind(bucket: TimelineBucket): TimelineKind | null {
  let best: TimelineKind | null = null;
  let bestMin = 0;
  (Object.keys(bucket.minutes) as TimelineKind[]).forEach((k) => {
    const m = bucket.minutes[k] || 0;
    if (m > bestMin) {
      bestMin = m;
      best = k;
    }
  });
  return best;
}

const KIND_RULES: Array<[RegExp, TimelineKind]> = [
  [/(scroll|phone|reel|tiktok|youtube|social|instagram|brows|feed|texting)/i, 'phone'],
  [/(sleep|nap|rest|doze|dozing)/i, 'sleep'],
  [/(workout|train|gym|exercise|run|walk|yoga|sport|stretch|calisthenic|push)/i, 'workout'],
  [/(meal|eat|lunch|dinner|breakfast|food|cook|snack)/i, 'meal'],
  [/(focus|deep work|study|learn|read|class|lecture|homework|code|coding|write|writing|work|practice)/i, 'study'],
];

export function kindForActivity(label: string): TimelineKind {
  for (const [re, kind] of KIND_RULES) if (re.test(label)) return kind;
  return 'other';
}

export interface TimelineInput {
  samples?: ActivitySample[];
  focusSessions?: FocusSession[];
  sleepHours?: number;
  wakeTime?: string;
  now?: Date;
}

function emptyBuckets(): TimelineBucket[] {
  return Array.from({ length: 24 }, (_, hour) => ({ hour, minutes: {}, total: 0 }));
}

function add(buckets: TimelineBucket[], fromMin: number, toMin: number, kind: TimelineKind): void {
  let cursor = Math.max(0, fromMin);
  const end = Math.min(1440, toMin);
  while (cursor < end) {
    const hour = Math.floor(cursor / 60);
    const span = Math.min(60 - (cursor % 60), end - cursor);
    buckets[hour].minutes[kind] = (buckets[hour].minutes[kind] || 0) + span;
    buckets[hour].total += span;
    cursor += span;
  }
}

/** How long one check-in sample is assumed to last when the next one is far away. */
const SAMPLE_MAX_SPAN = 45;

/**
 * `input.now` is the location wall clock (`wall()`): the day and its buckets are the user's.
 * Sample / session times are real instants, placed by their distance from the real instant of the
 * day's midnight in the location zone (`instantAtWall`).
 */
export function buildDayTimeline(input: TimelineInput): TimelineBucket[] {
  const now = input.now || wall();
  const todayKey = toDateKey(now);
  const midnight = instantAtWall(todayKey, 0).getTime();
  const buckets = emptyBuckets();

  const samples = (input.samples || [])
    .filter((s) => s.date === todayKey)
    .map((s) => ({ at: new Date(s.at).getTime(), label: s.activity }))
    .filter((s) => Number.isFinite(s.at))
    .sort((a, b) => a.at - b.at);
  for (let i = 0; i < samples.length; i++) {
    const startMin = Math.floor((samples[i].at - midnight) / 60000);
    const nextMin = i + 1 < samples.length ? Math.floor((samples[i + 1].at - midnight) / 60000) : startMin + SAMPLE_MAX_SPAN;
    const span = Math.min(SAMPLE_MAX_SPAN, Math.max(1, nextMin - startMin));
    add(buckets, startMin, startMin + span, kindForActivity(samples[i].label));
  }

  for (const f of input.focusSessions || []) {
    if (f.date !== todayKey || f.mode === 'Short Break' || f.mode === 'Long Break') continue;
    const endMs = new Date(f.completedAt).getTime();
    if (!Number.isFinite(endMs)) continue;
    const endMin = Math.floor((endMs - midnight) / 60000);
    add(buckets, endMin - f.minutes, endMin, 'focus');
  }

  const sleep = input.sleepHours || 0;
  if (sleep > 0) {
    const wakeMin = parseHHMMToMinutes(input.wakeTime, 6 * 60);
    add(buckets, wakeMin - Math.round(sleep * 60), wakeMin, 'sleep');
  }
  return buckets;
}

/** Compact text for the AI: the contiguous runs of the day's dominant kinds. */
export function timelineToText(buckets: TimelineBucket[], appMinutesToday?: Record<string, number>): string {
  const parts: string[] = [];
  let current: TimelineKind | null = null;
  let start = -1;
  const flush = (endHour: number) => {
    if (current && start >= 0) parts.push(`${String(start).padStart(2, '0')}:00–${String(endHour).padStart(2, '0')}:00 ${TIMELINE_KIND_LABEL[current].toLowerCase()}`);
    current = null;
    start = -1;
  };
  for (const b of buckets) {
    const kind = (b.total >= 20 ? bucketKind(b) : null) as TimelineKind | null;
    if (kind === current) continue;
    flush(b.hour);
    if (kind) {
      current = kind;
      start = b.hour;
    }
  }
  flush(24);
  const phoneTotal = Object.values(appMinutesToday || {}).reduce((sum, m) => sum + (m || 0), 0);
  const phone = phoneTotal > 0 ? ` Measured phone use today: ${Math.round(phoneTotal)} min.` : '';
  if (parts.length === 0) return `Time use today: nothing recorded yet.${phone}`;
  return `Time use today: ${parts.join(', ')}.${phone}`;
}

export interface FocusHourStat {
  hour: number;
  minutes: number;
}

/** Hours of the day with the most focused minutes over the last N days (newest first ties). */
export function focusHourStats(sessions: FocusSession[] | undefined, todayKey: string, days = 30): FocusHourStat[] {
  const since = getLastNDays(todayKey, days)[0];
  const totals = new Array<number>(24).fill(0);
  for (const s of sessions || []) {
    if (s.date < since || (s.mode !== 'Focus' && s.mode !== 'Deep')) continue;
    const hour = wallHoursOf(new Date(s.completedAt));
    totals[Number.isFinite(hour) ? hour : 0] += Math.max(0, s.minutes);
  }
  return totals
    .map((minutes, hour) => ({ hour, minutes }))
    .filter((x) => x.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes)
    .slice(0, 3);
}

export function focusHoursToText(stats: FocusHourStat[]): string {
  if (stats.length === 0) return 'Focus hours: no focus sessions logged yet.';
  return `Best focus hours (30 d): ${stats.map((s) => `${String(s.hour).padStart(2, '0')}:00 (${s.minutes} min)`).join(', ')}.`;
}
