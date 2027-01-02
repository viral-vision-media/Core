/**
 * v8: counter statistics — the numbers the big counter card shows. Pure and framework-free.
 */
import type { Counter } from '../types/core';
import { wall, wallOf } from './clock';
import { addDays, toDateKey } from './date';

export const COUNTER_HISTORY_MAX = 120;

/** Appends a change to a counter's history (newest last), keeping the list bounded. */
export function pushHistory(history: Counter['history'] | undefined, value: number, at: string): NonNullable<Counter['history']> {
  const next = [...(history || []), { at, value }];
  return next.slice(-COUNTER_HISTORY_MAX);
}

/** Sum of today's positive changes ("+12 today"). Each entry stores the value AFTER the change. */
export function todayDelta(counter: Counter, today = toDateKey()): number {
  let delta = 0;
  let prev: number | null = null;
  for (const h of counter.history || []) {
    if (prev !== null && toDateKey(wallOf(new Date(h.at))) === today) delta += Math.max(0, h.value - prev);
    prev = h.value;
  }
  return delta;
}

/** The last `count` values for the sparkline (oldest → newest). */
export function sparkline(counter: Counter, count = 24): number[] {
  const h = counter.history || [];
  if (h.length <= 1) return [counter.value, counter.value];
  return h.slice(-count).map((x) => x.value);
}

/** Day-by-day totals of the last `days` days (oldest → newest), for the activity bars. */
export function dailyTotals(counter: Counter, days = 14): Array<{ dateKey: string; total: number }> {
  const out: Array<{ dateKey: string; total: number }> = [];
  const perDay: Record<string, number> = {};
  let prev: number | null = null;
  for (const h of counter.history || []) {
    const key = toDateKey(wallOf(new Date(h.at)));
    if (prev !== null) perDay[key] = (perDay[key] || 0) + Math.max(0, h.value - prev);
    prev = h.value;
  }
  const today = toDateKey(wall());
  for (let i = days - 1; i >= 0; i--) {
    const key = addDays(today, -i);
    out.push({ dateKey: key, total: perDay[key] || 0 });
  }
  return out;
}

/** Best value reached (history max, or the live value when there is no history). */
export function bestValue(counter: Counter): number {
  const values = (counter.history || []).map((h) => h.value);
  return Math.max(counter.value, ...(values.length ? values : [0]));
}

/** Average per day over the history (0 when there is no history yet). */
export function averagePerDay(counter: Counter): number {
  const totals = dailyTotals(counter, 14);
  const active = totals.filter((t) => t.total > 0);
  if (!active.length) return 0;
  return totals.reduce((s, t) => s + t.total, 0) / 14;
}

/** A short picture key for a counter title — the card shows a matching illustration. */
export function counterIconFor(title: string): 'pushup' | 'water' | 'book' | 'money' | 'run' | 'meditate' | 'coffee' | 'generic' {
  const t = (title || '').toLowerCase();
  if (/push|pull|squat|rep|workout|gym/.test(t)) return 'pushup';
  if (/water|drink|sip|hydrat/.test(t)) return 'water';
  if (/book|page|read/.test(t)) return 'book';
  if (/money|sav(e|ings?|ed)|taka|dollar|£|\$|euro|€|spend|cost|budget/i.test(t)) return 'money';
  if (/run|km|mile|walk|step/.test(t)) return 'run';
  if (/meditat|breath|yoga|mind/.test(t)) return 'meditate';
  if (/coffee|tea|caffeine/.test(t)) return 'coffee';
  return 'generic';
}

export function counterIconEmoji(icon: ReturnType<typeof counterIconFor>): string {
  switch (icon) {
    case 'pushup': return '💪';
    case 'water': return '💧';
    case 'book': return '📖';
    case 'money': return '💰';
    case 'run': return '🏃';
    case 'meditate': return '🧘';
    case 'coffee': return '☕';
    default: return '🔢';
  }
}

/** "12 push-ups · 3 away from your goal of 15" — one line for the coach. */
export function counterLine(counter: Counter, today = toDateKey()): string {
  const delta = todayDelta(counter, today);
  const goal = counter.goal ? ` · goal ${counter.goal}${counter.value >= (counter.goal || 0) ? ' (reached)' : ` · ${Math.max(0, counter.goal - counter.value)} to go`}` : '';
  return `${counter.title}: ${counter.value} ${counter.unit}${delta ? ` · +${delta} today` : ''}${goal} · best ${bestValue(counter)}`;
}
