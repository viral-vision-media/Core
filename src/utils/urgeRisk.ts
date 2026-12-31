/**
 * v4 urge-risk forecast — learns the hour (and weekday) urges hit, so the coach can
 * warn 15 minutes before the window opens instead of after the slip.
 */
import type { TriggerLog } from '../types/core';
import { addDays } from './date';

export interface RiskWindow {
  hour: number;
  /** 0 = Sunday … 6 = Saturday, or null when the pattern ignores the weekday. */
  weekday: number | null;
  count: number;
  label: string;
  /** Next time the window opens. */
  nextAt: Date | null;
  minutesUntil: number | null;
}

export const RISK_LEAD_MINUTES = 15;
export const MIN_TRIGGERS = 3;

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * Buckets urge + relapse logs by weekday × hour, then by hour alone.
 * The weekday split is used only when one pair clearly dominates (≥ 2 and ≥ half of its hour).
 */
export function topRiskWindow(triggers: TriggerLog[] | undefined, now = new Date()): RiskWindow | null {
  const events = (triggers || []).filter((t) => t.kind === 'urge' || t.kind === 'relapse');
  if (events.length < MIN_TRIGGERS) return null;
  const byPair = new Map<string, number>();
  const byHour = new Map<number, number>();
  for (const t of events) {
    const hour = t.hour >= 0 && t.hour <= 23 && Number.isFinite(t.hour) ? t.hour : new Date(t.timestamp).getHours();
    const day = new Date(t.timestamp).getDay();
    if (!Number.isFinite(hour) || !Number.isFinite(day)) continue;
    byPair.set(`${day}-${hour}`, (byPair.get(`${day}-${hour}`) || 0) + 1);
    byHour.set(hour, (byHour.get(hour) || 0) + 1);
  }
  if (!byHour.size) return null;
  const [hour, hourCount] = [...byHour.entries()].sort((a, b) => b[1] - a[1])[0];
  const pair = [...byPair.entries()].sort((a, b) => b[1] - a[1])[0];
  let weekday: number | null = null;
  let count = hourCount;
  if (pair && hourCount >= 2 && Number(pair[0].split('-')[1]) === hour && pair[1] >= Math.max(2, Math.ceil(hourCount / 2))) {
    weekday = Number(pair[0].split('-')[0]);
    count = pair[1];
  }
  let nextAt = new Date(now);
  nextAt.setHours(hour, 0, 0, 0);
  if (weekday !== null) {
    // the coming occurrence of that weekday at that hour
    for (let i = 0; i < 8; i++) {
      const d = new Date(nextAt);
      d.setDate(d.getDate() + i);
      d.setHours(hour, 0, 0, 0);
      if (d.getDay() === weekday && d.getTime() > now.getTime()) {
        nextAt = d;
        break;
      }
    }
  } else if (nextAt.getTime() <= now.getTime()) nextAt.setDate(nextAt.getDate() + 1);
  const minutesUntil = Math.round((nextAt.getTime() - now.getTime()) / 60000);
  const label = weekday === null ? `around ${String(hour).padStart(2, '0')}:00` : `${DAY_NAMES[weekday]}s around ${String(hour).padStart(2, '0')}:00`;
  return { hour, weekday, count, label, nextAt, minutesUntil };
}

export function formatMinutesAway(min: number): string {
  if (min <= 0) return 'now';
  if (min < 60) return `in ${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `in ${h} h ${m} min` : `in ${h} h`;
}

/** The warning text spoken / shown when the shield fires. */
export function shieldLine(window: RiskWindow, why?: string): string {
  const base = `Urge shield: your risky window ${window.label} opens in ${RISK_LEAD_MINUTES} minutes. Move away from the trigger.`;
  return why ? `${base} Your why: ${why}` : base;
}

/** True when the next window (computed for the current minute) opens within the lead-up. */
export function shieldDue(window: RiskWindow | null): boolean {
  if (!window || window.minutesUntil === null) return false;
  return window.minutesUntil > 0 && window.minutesUntil <= RISK_LEAD_MINUTES;
}

/** Reminder time for the shield: 15 min before the window, clamped inside the day. */
export function shieldReminderTime(hour: number): string {
  const h = hour - 1;
  return `${String(h < 0 ? 23 : h).padStart(2, '0')}:45`;
}

/** Key that changes once per upcoming window, used to avoid repeating the warning. */
export function shieldKey(window: RiskWindow): string {
  return window.nextAt ? window.nextAt.toISOString().slice(0, 13) : `${window.hour}`;
}

/** Date key (YYYY-MM-DD) of the next occurrence — for one-off reminders when the weekday is unknown. */
export function nextOccurrenceDate(window: RiskWindow, today: string): string {
  if (window.nextAt) {
    const d = window.nextAt;
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  return addDays(today, 1);
}
