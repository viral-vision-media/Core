/**
 * v3 strictness levels — pure, zero-token.
 *
 * One setting changes how hard the app pushes: the delay before a locked alert can be dismissed,
 * whether snoozing is allowed, how often the coach checks in, the tone the AI is told to use, how
 * loud the wake alarm is allowed to get and how many surprise audits a day gets.
 * Unit-tested in tests/v3.test.ts.
 */
import type { CustomAlarm, Strictness, UserSettings } from '../types/core';

export type CoachTone = 'gentle' | 'direct' | 'stern' | 'drill';

export interface StrictnessProfile {
  level: Strictness;
  label: string;
  tagline: string;
  /** Seconds the dismiss control stays locked on a lock alert. */
  frictionSeconds: number;
  snoozeAllowed: boolean;
  snoozeMinutes: number;
  /** Activity check-in cadence when the user has not set their own. */
  checkinMinutes: number;
  tone: CoachTone;
  /** Multiplier applied to the wake-alarm gain (clamped by the audio engine). */
  alarmMultiplier: number;
  auditsPerDay: number;
  /** Digital Sunset starts this long before bedtime. */
  windDownMinutes: number;
}

const PROFILES: Record<Strictness, StrictnessProfile> = {
  relaxed: {
    level: 'relaxed',
    label: 'Relaxed',
    tagline: 'Gentle reminders, snooze whenever you like.',
    frictionSeconds: 0,
    snoozeAllowed: true,
    snoozeMinutes: 10,
    checkinMinutes: 180,
    tone: 'gentle',
    alarmMultiplier: 0.85,
    auditsPerDay: 0,
    windDownMinutes: 30,
  },
  normal: {
    level: 'normal',
    label: 'Normal',
    tagline: 'The balanced default: one snooze, real check-ins.',
    frictionSeconds: 15,
    snoozeAllowed: true,
    snoozeMinutes: 5,
    checkinMinutes: 90,
    tone: 'direct',
    alarmMultiplier: 1,
    auditsPerDay: 0,
    windDownMinutes: 60,
  },
  hard: {
    level: 'hard',
    label: 'Hard',
    tagline: 'No snooze. Two surprise audits a day.',
    frictionSeconds: 45,
    snoozeAllowed: false,
    snoozeMinutes: 0,
    checkinMinutes: 45,
    tone: 'stern',
    alarmMultiplier: 1.15,
    auditsPerDay: 2,
    windDownMinutes: 90,
  },
  extreme: {
    level: 'extreme',
    label: 'Extreme',
    tagline: 'Drill-sergeant coach, locked wake alarm, three audits a day.',
    frictionSeconds: 90,
    snoozeAllowed: false,
    snoozeMinutes: 0,
    checkinMinutes: 30,
    tone: 'drill',
    alarmMultiplier: 1.25,
    auditsPerDay: 3,
    windDownMinutes: 120,
  },
};

export const STRICTNESS_ORDER: Strictness[] = ['relaxed', 'normal', 'hard', 'extreme'];

export function strictnessProfile(level?: Strictness | null): StrictnessProfile {
  return PROFILES[level || 'normal'] || PROFILES.normal;
}

/** Lock-alert dismiss delay: Relaxed keeps the user's own setting, the others never go below the level. */
export function effectiveFrictionSeconds(settings: Pick<UserSettings, 'frictionDelaySeconds' | 'strictness'> | undefined): number {
  const profile = strictnessProfile(settings?.strictness);
  const own = settings?.frictionDelaySeconds ?? 30;
  return profile.level === 'relaxed' ? own : Math.max(own, profile.frictionSeconds);
}

export const DEFAULT_CHECKIN_MINUTES = 90;

/** The user's own check-in interval wins as soon as they change it from the default. */
export function effectiveCheckinMinutes(settings: Pick<UserSettings, 'activityCheckinMinutes' | 'strictness'> | undefined): number {
  const profile = strictnessProfile(settings?.strictness);
  const own = settings?.activityCheckinMinutes;
  return own === undefined || own === DEFAULT_CHECKIN_MINUTES ? profile.checkinMinutes : own;
}

/** Minutes before bedtime that Digital Sunset starts. */
export function windDownMinutes(settings: Pick<UserSettings, 'strictness'> | undefined): number {
  return strictnessProfile(settings?.strictness).windDownMinutes;
}

/** Alarm gain after the strictness multiplier, clamped to what the audio engine accepts. */
export function alarmGainFor(settings: Pick<UserSettings, 'strictness'> | undefined, base = 2.4): number {
  const gain = base * strictnessProfile(settings?.strictness).alarmMultiplier;
  return Math.max(1, Math.min(2.8, Math.round(gain * 100) / 100));
}

/** On Hard / Extreme the wake alarm can never be dismissed without solving its challenge. */
export function alarmHardUnlock(settings: Pick<UserSettings, 'strictness'> | undefined, alarm: Pick<CustomAlarm, 'hardUnlock'>): boolean {
  const level = settings?.strictness || 'normal';
  return level === 'hard' || level === 'extreme' ? true : Boolean(alarm.hardUnlock);
}

/** Number of surprise audits today: the user's toggle, then the level default. */
export function auditsPerDay(settings: Pick<UserSettings, 'strictness' | 'surpriseAudits'> | undefined): number {
  const enabled = settings?.surpriseAudits ?? ((): boolean => {
    const level = settings?.strictness || 'normal';
    return level === 'hard' || level === 'extreme';
  })();
  return enabled ? strictnessProfile(settings?.strictness).auditsPerDay : 0;
}

/** The line added to every AI prompt so the coach's voice follows the level. */
export function toneInstruction(level?: Strictness | null): string {
  switch (strictnessProfile(level).tone) {
    case 'gentle':
      return 'Tone: gentle and warm. Encourage first, never scold. Short sentences.';
    case 'stern':
      return 'Tone: stern, direct coach. Name the excuse, give the order, no flattery. Max two sentences.';
    case 'drill':
      return 'Tone: drill sergeant. Blunt, commanding, zero softness. Max 18 words unless asked for more.';
    default:
      return 'Tone: direct, grounded coach. Plain words, no hype, no emoji.';
  }
}
