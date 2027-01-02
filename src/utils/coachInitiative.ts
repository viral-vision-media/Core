/**
 * v9: the coach's own initiative — pure rules that look at the whole of Core and propose what the
 * coach should do WITHOUT being asked: create a reminder into a gap, say a line now, or point at
 * an overdue task. Every proposal explains itself, respects quiet hours and a daily cap, and is
 * logged so the same nudge never repeats on the same day.
 */
import type { CoreData, ReminderCategory } from '../types/core';
import { addDays, isHabitComplete, toDateKey } from './date';
import { parseHm } from './routineTimeline';
import { hydrationPattern, suggestedHydrationMinute, type HydrationPattern } from './hydration';
import { dayHighlights, type HourPoint } from './weather';
import { habitStreak } from './recurrence';

export type InitiativeKind = 'reminder' | 'speak' | 'task';

export interface InitiativeProposal {
  /** Stable id per day (`hydrate:gap`), used to log it once. */
  id: string;
  kind: InitiativeKind;
  /** For a reminder: its title and HH:MM. */
  title?: string;
  time?: string;
  category?: ReminderCategory;
  /** What the coach says (out loud when `speak`, as the reminder's aiNote otherwise). */
  line: string;
  /** 0..1 — how sure the coach is that this matters now. */
  confidence: number;
  /** Why, in plain words (shown in the coach log). */
  why: string;
  /** For tasks: the task ids. */
  taskIds?: string[];
}

export interface InitiativeContext {
  now: Date;
  todayKey: string;
  nowMin: number;
  /** Today's forecast hours (may be empty when offline / no location). */
  hourly: HourPoint[];
  /** Ids of initiatives already applied today. */
  appliedToday: Set<string>;
  /** Reminders the coach created today (cap). */
  aiRemindersToday: number;
}

export const INITIATIVE_MAX_REMINDERS_PER_DAY = 4;
export const INITIATIVE_MAX_SPOKEN_PER_DAY = 4;

const toHm = (min: number) => `${String(Math.floor((min % 1440) / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

function hasReminder(data: CoreData, todayKey: string, pred: (r: { title: string; category: ReminderCategory; time: string }) => boolean): boolean {
  return data.reminders.some((r) => r.enabled && pred(r) && (!r.oneOffDate || r.oneOffDate >= todayKey));
}

function inSleepWindow(data: CoreData, nowMin: number): boolean {
  const bed = parseHm(data.settings.bedTime, 22 * 60 + 30);
  const wake = parseHm(data.settings.wakeTime, 6 * 60);
  return bed > wake ? nowMin >= bed || nowMin < wake : nowMin >= bed && nowMin < wake;
}

/**
 * Evaluates every rule. Pure: the caller decides what to apply (and logs it).
 */
export function evaluateInitiatives(data: CoreData, ctx: InitiativeContext): InitiativeProposal[] {
  const out: InitiativeProposal[] = [];
  const { nowMin, todayKey } = ctx;
  const daily = data.dailyLogs[todayKey];
  const name = data.settings.name || 'Champion';
  const applied = (id: string) => ctx.appliedToday.has(id);
  const remindersLeft = ctx.aiRemindersToday < INITIATIVE_MAX_REMINDERS_PER_DAY;
  const spoken = [...ctx.appliedToday].filter((id) => id.startsWith('speak:')).length;
  const maySpeak = spoken < INITIATIVE_MAX_SPOKEN_PER_DAY && !inSleepWindow(data, nowMin);
  const wake = parseHm(data.settings.wakeTime, 6 * 60);

  // 1. Hydration — the pattern engine decides when; the coach fills the gap.
  const pattern: HydrationPattern = hydrationPattern(data.waterLog, todayKey, nowMin);
  const todayMl = daily?.waterMl || 0;
  const goal = data.settings.waterGoalMl || 3000;
  const dry = pattern.sinceLastDrink === null ? nowMin >= wake + 120 : pattern.sinceLastDrink >= 120;
  const hasWaterReminder = hasReminder(data, todayKey, (r) => r.category === 'Water');
  if (dry && todayMl < goal && !applied('hydrate:gap')) {
    const when = suggestedHydrationMinute(pattern, nowMin);
    const gapText = pattern.sinceLastDrink === null ? 'nothing yet today' : `${Math.round(pattern.sinceLastDrink / 60)} h since the last drink`;
    if (!hasWaterReminder && remindersLeft && when !== null && when > nowMin) {
      out.push({
        id: 'hydrate:gap',
        kind: 'reminder',
        title: 'Drink water',
        time: toHm(when),
        category: 'Water',
        confidence: 0.9,
        why: `${gapText} and there is no water reminder — scheduled one into your next usual drinking window`,
        line: `${name}, water. ${pattern.usualBuckets.length ? `You usually drink around now — ` : ''}${Math.round((goal - todayMl) / 250)} glasses to go. Drink one now and keep moving.`,
      });
    } else if (hasWaterReminder && maySpeak && pattern.sinceLastDrink !== null && pattern.sinceLastDrink >= 150) {
      out.push({ id: 'speak:hydrate', kind: 'speak', confidence: 0.7, why: `${gapText} although a water reminder exists`, line: `${name}, it has been ${Math.round(pattern.sinceLastDrink / 60)} hours without water. One glass now — then back to work.` });
    }
  }

  // 2. Shower before the rain / after the sun — uses the hourly forecast.
  const highlights = dayHighlights(ctx.hourly, nowMin);
  const bathDone = Boolean(daily?.dailyChecklist?.bath);
  if (highlights.nextRainInMin !== null && highlights.nextRainInMin > 20 && highlights.nextRainInMin < 200 && !bathDone && !applied('shower:rain')) {
    const when = Math.max(nowMin + 5, nowMin + highlights.nextRainInMin - 30);
    if (!hasReminder(data, todayKey, (r) => r.category === 'Care' && /shower|bath/i.test(r.title)) && remindersLeft) {
      out.push({ id: 'shower:rain', kind: 'reminder', title: 'Shower before the rain', time: toHm(when), category: 'Care', confidence: 0.75, why: `${highlights.rain} — a shower now avoids coming home wet and cold`, line: `Shower now, ${name} — ${highlights.rain}. Warm water, ten minutes, done before the weather turns.` });
    }
  }

  // 3. Reading goal behind — a calm evening slot.
  const readToday = daily?.pagesRead || 0;
  const readGoal = data.settings.readingGoalPages || 0;
  if (readGoal > 0 && readToday < readGoal && nowMin >= 17 * 60 + 30 && nowMin < parseHm(data.settings.bedTime, 22 * 60 + 30) - 60 && !applied('read:evening')) {
    const left = readGoal - readToday;
    if (!hasReminder(data, todayKey, (r) => /read/i.test(r.title)) && remindersLeft) {
      out.push({ id: 'read:evening', kind: 'reminder', title: `Read ${left} pages`, time: toHm(Math.max(nowMin + 10, 20 * 60)), category: 'General', confidence: 0.65, why: `${left} of ${readGoal} pages still open and the evening is free`, line: `${left} pages left for today's goal, ${name}. Twenty minutes, phone in another room.` });
    } else if (maySpeak && nowMin >= 21 * 60) {
      out.push({ id: 'speak:read', kind: 'speak', confidence: 0.6, why: 'reading goal not met and the evening is running out', line: `${name}, ${left} pages before bed. Small, but the streak remembers.` });
    }
  }

  // 4. Short sleep last night — protect tonight.
  const lastNight = data.dailyLogs[addDays(todayKey, -1)]?.sleepHours || 0;
  const sleepGoal = data.settings.sleepGoalHours || 8;
  if (lastNight > 0 && lastNight < sleepGoal - 1.5 && nowMin >= 19 * 60 && !applied('sleep:protect') && remindersLeft) {
    const bedMin = parseHm(data.settings.bedTime, 22 * 60 + 30);
    if (!hasReminder(data, todayKey, (r) => r.category === 'Sleep')) {
      out.push({ id: 'sleep:protect', kind: 'reminder', title: 'Wind down early tonight', time: toHm(Math.max(nowMin + 5, bedMin - 75)), category: 'Sleep', confidence: 0.7, why: `only ${lastNight} h of sleep last night (${sleepGoal} h goal)`, line: `You ran on ${lastNight} hours last night, ${name}. Tonight starts ${Math.round(45)} minutes early — no screens, lights low.` });
    }
  }

  // 5. Overdue tasks — say it once, point at them.
  const overdue = data.tasks.filter((t) => !t.completed && t.dueDate && t.dueDate < todayKey).slice(0, 3);
  if (overdue.length && maySpeak && !applied('speak:overdue')) {
    out.push({ id: 'speak:overdue', kind: 'task', taskIds: overdue.map((t) => t.id), confidence: 0.8, why: `${overdue.length} task${overdue.length === 1 ? '' : 's'} past their due date`, line: overdue.length === 1 ? `${name}, "${overdue[0].title}" is past due. Do it first, or move it honestly.` : `${name}, ${overdue.length} tasks are past due — start with "${overdue[0].title}".` });
  }

  // 6. A streak at risk this evening.
  const log = data.habitLogs[todayKey] || {};
  if (nowMin >= 18 * 60 && maySpeak && !applied('speak:streak')) {
    const atRisk = data.habits
      .map((h) => ({ h, s: habitStreak(h, data.habitLogs, todayKey) }))
      .filter(({ h, s }) => s.current >= 3 && !isHabitComplete(h, log[h.id]))
      .sort((a, b) => b.s.current - a.s.current)[0];
    if (atRisk) out.push({ id: 'speak:streak', kind: 'speak', confidence: 0.75, why: `${atRisk.h.title} has a ${atRisk.s.current}-day streak and is still open`, line: `${name}, your ${atRisk.s.current}-day ${atRisk.h.title.toLowerCase()} streak ends tonight unless you do it now. Two minutes.` });
  }

  // 7. Evening skincare / routine check (bedtime − 90).
  const bedMin = parseHm(data.settings.bedTime, 22 * 60 + 30);
  if (nowMin >= bedMin - 95 && nowMin < bedMin - 30 && maySpeak && !applied('speak:winddown')) {
    const pmOpen = data.skincare ? data.skincare.steps.filter((s) => s.period === 'PM' && !s.hidden && !data.skincare!.logs?.[todayKey]?.[s.id]).length : 0;
    const routineOpen = data.routines.filter((r) => r.period === 'Evening').reduce((n, r) => n + r.steps.filter((s) => !s.done).length, 0);
    if (pmOpen || routineOpen) out.push({ id: 'speak:winddown', kind: 'speak', confidence: 0.6, why: `${pmOpen + routineOpen} evening steps still open, bedtime in ${Math.round((bedMin - nowMin) / 60 * 10) / 10} h`, line: `Bedtime in about ${Math.max(1, Math.round((bedMin - nowMin) / 60))} hour${bedMin - nowMin >= 90 ? 's' : ''}, ${name}. ${routineOpen ? `${routineOpen} evening routine step${routineOpen === 1 ? '' : 's'}` : 'your evening routine'}${pmOpen ? ` and ${pmOpen} skincare step${pmOpen === 1 ? '' : 's'}` : ''} still open — start now.` });
  }

  return out.sort((a, b) => b.confidence - a.confidence);
}

/** The minute at which the coach runs its checks while the app is open. */
export const INITIATIVE_INTERVAL_MS = 15 * 60 * 1000;
