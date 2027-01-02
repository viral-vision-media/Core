/**
 * v2 Quit engine — milestones, best streaks and urge-risk hours. Pure.
 */
import type { CoreData, QuitHabit, TriggerLog } from '../types/core';
import { now as clockNow } from './clock';

export const QUIT_MILESTONES = [1, 3, 7, 14, 30, 60, 90, 180, 365] as const;

/** `now` is a REAL instant (`now()` from the clock module) — clean time is elapsed time, not a calendar figure. */
export function cleanDays(startedAtIso: string, now: Date = clockNow()): number {
  const ms = now.getTime() - new Date(startedAtIso).getTime();
  return Math.max(0, Math.floor(ms / 86400000));
}

export function formatElapsedClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(totalSec / 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${d}d ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** Milestones reached today that were never celebrated yet. */
export function dueMilestones(habit: QuitHabit, now: Date = clockNow()): number[] {
  const days = cleanDays(habit.startedAt, now);
  const hit = habit.milestonesHit || [];
  return QUIT_MILESTONES.filter((m) => days >= m && !hit.includes(m));
}

/** Hours (0-23) with the most logged urges / relapses, worst first. */
export function riskHours(triggers: TriggerLog[] | undefined, limit = 3): number[] {
  const counts = new Map<number, number>();
  for (const t of triggers || []) {
    if (t.kind === 'urge' || t.kind === 'relapse') counts.set(t.hour, (counts.get(t.hour) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([h]) => h);
}

export function riskWindowLabel(hours: number[]): string {
  if (!hours.length) return 'No urge pattern yet — log urges to reveal risky hours.';
  return `Risky hours: ${hours.map((h) => `${String(h).padStart(2, '0')}:00`).join(', ')}`;
}

/** Text block for the AI snapshot / quit review. */
export function quitSummary(data: CoreData, now: Date = clockNow()): string {
  const hours = riskHours(data.triggers);
  return (data.quitHabits || [])
    .map((q) => {
      const days = cleanDays(q.startedAt, now);
      return `${q.title} [${q.category}]: ${days}d clean (best ${q.bestStreak ?? days}d), ${q.cravingsDefeated} urges beaten, ${q.resets} resets, saved $${(days * (q.dailyCost || 0)).toFixed(1)}, why: "${q.why}", replacement: ${q.replacement}, milestones: ${(q.milestonesHit || []).join(',') || 'none'}, daily limit: ${q.dailyLimitMinutes ? `${q.dailyLimitMinutes} min` : 'n/a'}`;
    })
    .join('\n') + `\nUrge-risk hours (from logs): ${hours.length ? hours.map((h) => `${h}:00`).join(', ') : 'none'}\nRecent urge/relapse notes: ${(data.triggers || []).slice(0, 6).map((t) => `${t.kind} @${String(t.hour).padStart(2, '0')} (${t.reason}) ${t.note}`).join('; ') || 'none'}`;
}
