/**
 * v5.5 habit intentions — the two techniques with the strongest evidence in behaviour-change
 * research, made first-class on every habit:
 *   • habit stacking + implementation intentions ("After I [anchor], I will [tiny behaviour]. If
 *     [obstacle], then [backup].") — Gollwitzer & Sheeran (2006), d = 0.65 on goal attainment;
 *   • identity-based habits — every completion is a "vote" for the person you are becoming
 *     (Clear, Atomic Habits).
 * Plus a forgiving consistency measure (Loop / Fabulous style) instead of brittle streaks alone.
 */
import type { Habit, HabitFrequency } from '../types/core';
import { addDays, getLastNDays, isHabitComplete, monthKey, toDateKey, weekStartKey } from './date';

/**
 * Share of scheduled periods in the last `windowDays` that the habit completed. Daily habits: days.
 * Weekly / monthly habits: weeks / months that reached the target. 0 when nothing is scheduled.
 */
export function consistencyPct(habit: Habit, logs: Record<string, Record<string, number>>, today = toDateKey(), windowDays = 28): number {
  const freq: HabitFrequency = habit.frequency || 'daily';
  if (freq === 'daily') {
    const days = getLastNDays(today, windowDays);
    let done = 0;
    for (const d of days) if (isHabitComplete(habit, logs[d]?.[habit.id])) done++;
    return Math.round((done / Math.max(1, days.length)) * 100);
  }
  if (freq === 'weekly') {
    const weeks: string[] = [];
    for (let w = 0; w < Math.max(1, Math.floor(windowDays / 7)); w++) weeks.push(weekStartKey(addDays(today, -7 * w)));
    let done = 0;
    for (const ws of weeks) if (periodReached(habit, logs, ws, 7)) done++;
    return Math.round((done / weeks.length) * 100);
  }
  const months: string[] = [];
  for (let m = 0; m < Math.max(1, Math.floor(windowDays / 28)); m++) months.push(monthKey(addDays(today, -28 * m)));
  let done = 0;
  for (const mk of months) if (monthReached(habit, logs, mk)) done++;
  return Math.round((done / months.length) * 100);
}

function periodReached(habit: Habit, logs: Record<string, Record<string, number>>, start: string, days: number): boolean {
  let sum = 0;
  for (let i = 0; i < days; i++) {
    const v = logs[addDays(start, i)]?.[habit.id];
    if (v) sum += Number(v) || 0;
  }
  return habit.type === 'boolean' ? sum >= 1 : sum >= Math.max(1, habit.target);
}

function monthReached(habit: Habit, logs: Record<string, Record<string, number>>, mk: string): boolean {
  let sum = 0;
  for (const [date, log] of Object.entries(logs)) {
    if (monthKey(date) !== mk) continue;
    const v = log[habit.id];
    if (v) sum += Number(v) || 0;
  }
  return habit.type === 'boolean' ? sum >= 1 : sum >= Math.max(1, habit.target);
}

/** Every completion ever — one vote per completion for the identity the habit expresses. */
export function identityVotes(habit: Habit, logs: Record<string, Record<string, number>>): number {
  let n = 0;
  for (const log of Object.values(logs || {})) if (isHabitComplete(habit, log[habit.id])) n++;
  return n;
}

export interface IdentitySummary {
  habit: Habit;
  votes: number;
  consistency: number;
}

/** The habit with the most votes — "the thing you keep showing up for". */
export function strongestIdentity(habits: Habit[], logs: Record<string, Record<string, number>>, today = toDateKey()): IdentitySummary | null {
  let best: IdentitySummary | null = null;
  for (const habit of habits) {
    const votes = identityVotes(habit, logs);
    if (!best || votes > best.votes) best = { habit, votes, consistency: consistencyPct(habit, logs, today) };
  }
  return best && best.votes > 0 ? best : null;
}

/** Total votes across all habits. */
export function totalIdentityVotes(habits: Habit[], logs: Record<string, Record<string, number>>): number {
  return habits.reduce((n, h) => n + identityVotes(h, logs), 0);
}

/**
 * "After morning coffee, I will read 10 pages." — the sentence the coach and the card show.
 * A backup written as "obstacle → smaller version" becomes "If obstacle, I do smaller version.";
 * a bare obstacle keeps the default "two-minute version".
 */
export function planSentence(title: string, cue?: string, backup?: string): string | null {
  if (!cue?.trim() && !backup?.trim()) return null;
  const parts: string[] = [];
  if (cue?.trim()) parts.push(`After ${stripTrail(cue)}, I will ${title.trim().toLowerCase()}.`);
  if (backup?.trim()) parts.push(backupSentence(backup));
  return parts.join(' ');
}

export function intentionSentence(habit: Habit): string | null {
  return planSentence(habit.title, habit.cue, habit.backup);
}

function backupSentence(backup: string): string {
  const b = stripTrail(backup);
  const at = b.indexOf('→') > -1 ? b.indexOf('→') : b.indexOf('->');
  if (at === -1) return `If ${b}, I do the two-minute version.`;
  const obstacle = stripTrail(b.slice(0, at));
  const plan = stripTrail(b.slice(at + (b[at + 1] === '>' ? 2 : 1)));
  return obstacle && plan ? `If ${obstacle}, I do ${plan}.` : `If ${b}, I do the two-minute version.`;
}

/** Removes trailing punctuation only — the user's own words read naturally either way. */
function stripTrail(s: string): string {
  return s.trim().replace(/[.,;:!?]+$/, '');
}

/** A habit is "well set up" when it has an anchor (cue). */
export function hasAnchor(habit: Habit): boolean {
  return Boolean(habit.cue && habit.cue.trim());
}

export const ANCHOR_SUGGESTIONS = ['my morning coffee', 'brushing my teeth', 'breakfast', 'my workout', 'lunch', 'getting home', 'my evening shower', 'going to bed'];

export const OBSTACLE_SUGGESTIONS = ['I am travelling', 'it rains', 'I am too tired', 'I run out of time', 'friends call me out', 'I am sick'];

/** Category → the identity the habit votes for (for the identity meter wording). */
export function identityPhrase(habit: Habit): string {
  const t = habit.title.toLowerCase();
  if (/read|book|page|study|learn|practice/.test(t)) return 'a learner';
  if (/push|pull|gym|train|workout|run|walk|squat|plank|yoga|rep/.test(t)) return 'an athlete';
  if (/wake|bed|sleep|morning|alarm/.test(t)) return 'an early riser';
  if (/meditat|breath|journal| gratitud|calm/.test(t)) return 'a calm mind';
  if (/water|drink|eat|meal|protein|vegetable|fruit/.test(t)) return 'someone who fuels well';
  if (/no |quit|stop|less|limit|clean/.test(t)) return 'someone who is free of it';
  if (/work|focus|deep|code|write|study|task/.test(t)) return 'a deep worker';
  return 'the person you are becoming';
}
