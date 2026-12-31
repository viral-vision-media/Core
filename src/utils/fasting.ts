/**
 * v3 fasting window tracker — pure.
 * The eating window is a daily HH:MM range (may cross midnight). Everything outside it is the fast.
 * Unit-tested in tests/v3.test.ts.
 */
import type { FastingState, FastLogs } from '../types/core';
import { getLastNDays, parseHHMMToMinutes, toDateKey } from './date';

export type FastingPhase = 'eating' | 'fasting';

export interface FastingStatus {
  phase: FastingPhase;
  /** Minutes until the phase flips (0 when the window is degenerate). */
  minutesLeft: number;
  /** Minutes since the current phase began. */
  minutesInPhase: number;
  windowMinutes: number;
  fastHours: number;
  targetHours: number;
}

function until(nowMin: number, target: number): number {
  return (target - nowMin + 1440) % 1440;
}

export function fastingStatus(state: FastingState | undefined, now: Date): FastingStatus {
  const s = state || { enabled: false, windowStart: '12:00', windowEnd: '20:00', targetHours: 16 };
  const start = parseHHMMToMinutes(s.windowStart, 12 * 60);
  const end = parseHHMMToMinutes(s.windowEnd, 20 * 60);
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const window = start === end ? 1440 : (end - start + 1440) % 1440 || 60;
  const fastMinutes = start === end ? 0 : 1440 - window;
  const eating = start < end ? nowMin >= start && nowMin < end : nowMin >= start || nowMin < end;
  if (eating) {
    return {
      phase: 'eating',
      minutesLeft: until(nowMin, end),
      minutesInPhase: (nowMin - start + 1440) % 1440,
      windowMinutes: window,
      fastHours: Math.round((fastMinutes / 60) * 10) / 10,
      targetHours: s.targetHours,
    };
  }
  return {
    phase: 'fasting',
    minutesLeft: until(nowMin, start),
    minutesInPhase: (nowMin - end + 1440) % 1440,
    windowMinutes: window,
    fastHours: Math.round((fastMinutes / 60) * 10) / 10,
    targetHours: s.targetHours,
  };
}

/** Share of the last N days on which a fast of at least the target length was logged. */
export function fastAdherence(fastLogs: FastLogs | undefined, targetHours: number, todayKey: string, days = 7): number {
  const keys = getLastNDays(todayKey, days);
  let ok = 0;
  for (const key of keys) {
    const logged = fastLogs?.[key]?.hours || 0;
    if (logged >= targetHours) ok += 1;
  }
  return keys.length ? ok / keys.length : 0;
}

export function fastingToText(state: FastingState | undefined, fastLogs: FastLogs | undefined, now: Date): string {
  if (!state?.enabled) return 'Fasting: off.';
  const status = fastingStatus(state, now);
  const target = `${state.targetHours}h target`;
  const today = fastLogs?.[toDateKey(now)];
  if (status.phase === 'eating') {
    return `Fasting ${target} (${state.windowStart}–${state.windowEnd} eating window): eating window open, ${Math.round(status.minutesLeft)} min left in it${today ? `, today's fast logged ${today.hours}h` : ''}.`;
  }
  return `Fasting ${target} (${state.windowStart}–${state.windowEnd} eating window): fasting now, ${Math.floor(status.minutesInPhase / 60)}h done, window opens in ${Math.round(status.minutesLeft)} min.`;
}
