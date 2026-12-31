/**
 * Time-aware coach engine — pure, zero-token rules evaluated every minute.
 * Produces "what the coach sees right now": local nudges (spoken / shown without any API),
 * the next-up timeline, and whether a "What are you doing?" check-in is due.
 * Unit-tested in tests/v2.test.ts.
 */
import type { CoreData, DailyMetrics, NavTab } from '../types/core';
import { isWithinSleepWindow, parseHHMMToMinutes, toDateKey } from './date';
import { dueWindow, dosesToday, type DoseDue } from './medicines';
import { effectiveCheckinMinutes } from './strictness';

export type RuleSeverity = 'info' | 'nudge' | 'urgent';

export interface CoachRule {
  id: string;
  title: string;
  /** Spoken / shown line (plain text, no markdown). */
  line: string;
  severity: RuleSeverity;
  action?: NavTab;
  actionLabel?: string;
}

export interface NextUpItem {
  at: Date;
  minutesUntil: number;
  title: string;
  subtitle: string;
  kind: 'reminder' | 'medicine' | 'training' | 'task' | 'bed' | 'wake';
  action?: NavTab;
}

export interface CheckInDecision {
  ask: boolean;
  reason: string;
}

export interface CoachMomentInput {
  now: Date;
  data: CoreData;
  metrics: DailyMetrics;
  habitsDone: number;
  habitsTotal: number;
  /** Minutes since the last activity check-in (Infinity when never). */
  minutesSinceCheckIn?: number;
  /** Minutes since the last AI nudge / briefing (Infinity when never). */
  minutesSinceNudge?: number;
  /** Last time any coach line was spoken (ms epoch) — prevents stacking nudges. */
  lastSpokenMs?: number;
}

function pct(v: number, goal: number): number {
  return goal > 0 ? Math.min(1, Math.max(0, v / goal)) : 1;
}

function hhmm(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function minutesBetween(now: Date, time: string): number {
  return parseHHMMToMinutes(time, 0) - (now.getHours() * 60 + now.getMinutes());
}

function evening(now: Date): boolean {
  return now.getHours() >= 18;
}

/** Rules sorted by severity; cheap, deterministic, no network. */
export function evaluateMoment(input: CoachMomentInput): CoachRule[] {
  const { now, data, metrics } = input;
  const s = data.settings;
  const rules: CoachRule[] = [];
  const hour = now.getHours();
  const bed = data.bedEscape;
  const name = s.name || 'Champion';

  if (bed?.inBedNow && hour >= 7 && hour < 22) {
    rules.push({
      id: 'bed_day',
      title: 'Still in bed',
      line: `${name}, you're in bed during the day. Feet on the floor — start the 60-second bed escape now.`,
      severity: 'urgent',
      action: 'quit',
      actionLabel: 'Bed escape',
    });
  }

  if (isWithinSleepWindow(now, s.bedTime, s.wakeTime) && !bed?.inBedNow) {
    rules.push({
      id: 'sleep_window',
      title: 'Sleep window',
      line: `It's inside your sleep window. Put the phone down and rest so tomorrow starts sharp.`,
      severity: 'urgent',
      action: 'sleep',
      actionLabel: 'Night guard',
    });
  }

  const doses = dosesToday(data.medicines || [], data.medicationLogs, now, toDateKey(now));
  const { dueNow, overdue } = dueWindow(doses, 15);
  for (const d of dueNow.slice(0, 2)) {
    rules.push({
      id: `med_due_${d.key}`,
      title: `${d.medicine.name} due`,
      line: `${name}, ${d.medicine.name} ${d.medicine.dose} — ${d.foodLabel === 'any time' ? 'time to take it' : `take it ${d.foodLabel}`}.`,
      severity: 'urgent',
      action: 'medicines',
      actionLabel: 'Log dose',
    });
  }
  if (overdue.length && !dueNow.length) {
    const d = overdue[overdue.length - 1];
    rules.push({
      id: `med_overdue_${d.key}`,
      title: `${d.medicine.name} missed`,
      line: `${name}, your ${d.medicine.name} dose at ${d.time} is not logged. Take it now if it's still safe, or mark it skipped.`,
      severity: 'nudge',
      action: 'medicines',
      actionLabel: 'Open medicines',
    });
  }

  const screenLimit = s.screenTimeLimitHours ?? 3.5;
  if (screenLimit > 0 && (metrics.screenTimeHours || 0) >= screenLimit && (s.screenTimeAlertEnabled ?? true)) {
    rules.push({
      id: 'screen_over',
      title: 'Screen limit crossed',
      line: `${name}, screen time is ${(metrics.screenTimeHours || 0).toFixed(1)}h against your ${screenLimit}h limit. Phone down, eyes up.`,
      severity: 'urgent',
      action: 'quit',
      actionLabel: 'Beat the urge',
    });
  }

  const slot = (s.trainingSchedule || []).find((x) => x.enabled && x.time);
  if (slot) {
    const diff = minutesBetween(now, slot.time);
    if (diff <= 0 && diff > -180 && (metrics.workoutMinutes || 0) < 5 && !isWithinSleepWindow(now, s.bedTime, s.wakeTime)) {
      rules.push({
        id: 'workout_window',
        title: 'Training window open',
        line: `${name}, your ${slot.label} ${slot.discipline} window is open and no training is logged yet. 20 minutes — start now.`,
        severity: 'nudge',
        action: 'gym',
        actionLabel: 'Start training',
      });
    }
  }
  if (evening(now) && (metrics.workoutMinutes || 0) === 0 && hour < 22 && (s.workoutGoalMinutes ?? 30) > 0) {
    rules.push({
      id: 'evening_no_workout',
      title: 'No training yet',
      line: `The day is ending with zero workout minutes, ${name}. Even 10 push-ups count — move now.`,
      severity: 'nudge',
      action: 'gym',
      actionLabel: 'Open workout',
    });
  }

  if (hour >= 11 && pct(metrics.waterMl || 0, s.waterGoalMl) < 0.3) {
    rules.push({
      id: 'water_lag',
      title: 'Hydration lagging',
      line: `Only ${Math.round(metrics.waterMl || 0)}ml of ${s.waterGoalMl}ml so far today, ${name}. Drink a glass right now.`,
      severity: 'nudge',
      action: 'water',
      actionLabel: 'Log water',
    });
  }

  if (evening(now) && input.habitsTotal > 0 && input.habitsDone / input.habitsTotal < 0.5) {
    rules.push({
      id: 'habit_slack',
      title: 'Habits behind',
      line: `${input.habitsDone} of ${input.habitsTotal} habits done and the evening is here, ${name}. Knock out the smallest one first.`,
      severity: 'nudge',
      action: 'habits',
      actionLabel: 'Open habits',
    });
  }

  const focusGoal = s.focusGoalMinutes || 120;
  if (hour >= 15 && pct(metrics.focusMinutes || 0, focusGoal) < 0.5) {
    rules.push({
      id: 'focus_lag',
      title: 'Focus behind',
      line: `${Math.round(metrics.focusMinutes || 0)} of ${focusGoal} focus minutes today, ${name}. One 25-minute block changes the whole day.`,
      severity: 'info',
      action: 'focus',
      actionLabel: 'Start focus',
    });
  }

  const pagesGoal = s.readingGoalPages || 20;
  if (hour >= 20 && pct(metrics.pagesRead || 0, pagesGoal) < 1 && pagesGoal > 0) {
    rules.push({
      id: 'pages_lag',
      title: 'Reading pending',
      line: `${metrics.pagesRead || 0} of ${pagesGoal} pages today, ${name}. Ten pages before bed keeps the streak alive.`,
      severity: 'info',
      action: 'discipline',
      actionLabel: 'Open books',
    });
  }

  const untilBed = minutesBetween(now, s.bedTime);
  if (untilBed <= 60 && untilBed > 0 && !isWithinSleepWindow(now, s.bedTime, s.wakeTime)) {
    rules.push({
      id: 'wind_down',
      title: 'Wind-down time',
      line: `${name}, ${untilBed} minutes to your ${s.bedTime} bedtime. Dim the screen, brush, and start the night routine.`,
      severity: 'nudge',
      action: 'sleep',
      actionLabel: 'Night routine',
    });
  }

  return rules.sort((a, b) => rank(b.severity) - rank(a.severity));
}

function rank(s: RuleSeverity): number {
  return s === 'urgent' ? 2 : s === 'nudge' ? 1 : 0;
}

/** The one line the coach would say right now (most severe rule), or null when all is well. */
export function topRule(rules: CoachRule[]): CoachRule | null {
  return rules[0] || null;
}

/** The "next up" timeline for Home: reminders, doses, training, tasks, bed/wake. */
export function buildNextUp(input: CoachMomentInput, limit = 6): NextUpItem[] {
  const { now, data } = input;
  const todayKey = toDateKey(now);
  const items: NextUpItem[] = [];
  const push = (time: string, kind: NextUpItem['kind'], title: string, subtitle: string, action?: NavTab) => {
    const diff = minutesBetween(now, time);
    const at = new Date(now);
    const [h, m] = time.split(':').map(Number);
    at.setHours(h || 0, m || 0, 0, 0);
    if (diff < 0) at.setDate(at.getDate() + 1);
    items.push({ at, minutesUntil: diff < 0 ? diff + 1440 : diff, kind, title, subtitle, action });
  };

  for (const rem of data.reminders) {
    if (!rem.enabled || rem.intervalMinutes > 0 || rem.snoozedUntil) continue;
    if (rem.oneOffDate && rem.oneOffDate !== todayKey) continue;
    if (rem.repeatDays && rem.repeatDays.length > 0 && rem.repeatDays.length < 7 && !rem.repeatDays.includes(now.getDay())) continue;
    push(rem.time, 'reminder', rem.title, rem.category, rem.category === 'Medicine' ? 'medicines' : rem.category === 'Gym' ? 'gym' : undefined);
  }
  for (const d of dosesToday(data.medicines || [], data.medicationLogs, now, todayKey)) {
    if (d.status) continue;
    if (d.passed) continue;
    push(d.time, 'medicine', `${d.medicine.name} · ${d.medicine.dose}`, d.foodLabel, 'medicines');
  }
  for (const slot of data.settings.trainingSchedule || []) {
    if (slot.enabled && slot.time) push(slot.time, 'training', `${slot.label} ${slot.discipline}`, 'Training slot', 'gym');
  }
  for (const t of data.tasks) {
    if (t.completed || t.dueDate !== todayKey || !/^\d{2}:\d{2}/.test(t.title)) continue;
    push(t.title.slice(0, 5), 'task', t.title.slice(5).trim() || t.title, 'Task', 'tasks');
  }
  push(data.settings.bedTime, 'bed', 'Lights out', 'Bedtime', 'sleep');
  push(data.settings.wakeTime, 'wake', 'Wake up', 'Hard alarm', 'sleep');
  return items.sort((a, b) => a.minutesUntil - b.minutesUntil).slice(0, limit);
}

/** Should the coach ask "What are you doing right now?" */
export function shouldAskCheckIn(
  settings: CoreData['settings'],
  minutesSinceCheckIn: number | undefined,
  now: Date,
  appVisibleMinutes: number
): CheckInDecision {
  if (settings.activityCheckinEnabled === false) return { ask: false, reason: 'disabled' };
  const interval = settings.activityCheckinMinutes === 0 ? 0 : effectiveCheckinMinutes(settings);
  if (interval <= 0) return { ask: false, reason: 'interval off' };
  if (isWithinSleepWindow(now, settings.bedTime, settings.wakeTime) && settings.activityCheckinQuietHours !== false) {
    return { ask: false, reason: 'sleep window' };
  }
  if (appVisibleMinutes < 10) return { ask: false, reason: 'just opened' };
  const since = minutesSinceCheckIn ?? Infinity;
  if (since >= interval) return { ask: true, reason: since === Infinity ? 'first' : 'interval' };
  return { ask: false, reason: 'not yet' };
}

export function formatMinutesUntil(min: number): string {
  if (min <= 0) return 'now';
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

export type { DoseDue };
