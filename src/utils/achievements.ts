/**
 * v9: gym achievements — the "paid app" feel of badges that unlock as the athlete pushes harder and
 * crosses old limits. Pure logic over the workout logs, the daily metrics and the habit history;
 * nothing here reads the UI. Every achievement explains its own progress (value / target).
 */
import type { CoreData, WorkoutLogEntry } from '../types/core';
import { addDays, toDateKey } from './date';
import { wallHoursOf } from './clock';

export type AchievementCategory = 'strength' | 'volume' | 'consistency' | 'limits' | 'body' | 'mind';

export interface Achievement {
  id: string;
  title: string;
  description: string;
  category: AchievementCategory;
  target: number;
  value: number;
  unlocked: boolean;
  /** The day the target was reached (for the "unlocked on" line). */
  unlockedOn?: string;
  /** Unit shown after the numbers (reps, days, pages…). */
  unit: string;
  tier: 1 | 2 | 3;
}

const A = (
  id: string,
  title: string,
  description: string,
  category: AchievementCategory,
  unit: string,
  target: number,
  value: number,
  unlockedOn?: string,
  tier: 1 | 2 | 3 = 1
): Achievement => ({ id, title, description, category, target, value: Math.min(value, target), unlocked: value >= target, unlockedOn: value >= target ? unlockedOn : undefined, unit, tier });

const isPush = (w: WorkoutLogEntry) => /push/i.test(w.exerciseName) || /push/.test(w.exerciseId);

/** Day-by-day cumulative fold: returns the first date on which `pick(dayTotal)` summed up to `target`. */
function reachDate(dailyTotals: Array<{ date: string; n: number }>, target: number): string | undefined {
  let sum = 0;
  for (const d of dailyTotals) {
    sum += d.n;
    if (sum >= target) return d.date;
  }
  return undefined;
}

export function evaluateAchievements(data: CoreData, today: string = toDateKey()): Achievement[] {
  const logs = (data.workoutLogs || []).slice().sort((a, b) => a.date.localeCompare(b.date));
  const dayKeys = Object.keys(data.dailyLogs).sort();
  const perDay = new Map<string, { volume: number; sets: number; workouts: number; pushups: number; minutes: number }>();
  for (const w of logs) {
    const d = perDay.get(w.date) || { volume: 0, sets: 0, workouts: 0, pushups: 0, minutes: 0 };
    d.volume += Math.max(0, w.amount) * Math.max(1, w.sets);
    d.sets += Math.max(1, w.sets);
    d.workouts += 1;
    if (isPush(w)) d.pushups += Math.max(0, w.amount) * Math.max(1, w.sets);
    perDay.set(w.date, d);
  }
  for (const k of dayKeys) {
    const m = data.dailyLogs[k];
    if (!m?.workoutMinutes) continue;
    const d = perDay.get(k) || { volume: 0, sets: 0, workouts: 0, pushups: 0, minutes: 0 };
    d.minutes = Math.max(d.minutes, m.workoutMinutes);
    if (!perDay.has(k)) perDay.set(k, d);
  }
  const days = [...perDay.entries()].filter(([, d]) => d.workouts > 0 || d.minutes > 0).sort((a, b) => a[0].localeCompare(b[0]));
  const totalVolume = days.reduce((s, [, d]) => s + d.volume, 0);
  const totalPush = days.reduce((s, [, d]) => s + d.pushups, 0);
  const totalSets = days.reduce((s, [, d]) => s + d.sets, 0);
  const workoutDays = days.length;
  const volumeByDay = days.map(([date, d]) => ({ date, n: d.volume }));
  const pushByDay = days.map(([date, d]) => ({ date, n: d.pushups }));
  const setsByDay = days.map(([date, d]) => ({ date, n: d.sets }));
  const dayListOfDays = days.map(([date]) => ({ date, n: 1 }));

  // Longest workout streak (workout minutes or set logs on consecutive days).
  let streak = 0;
  let bestStreak = 0;
  let bestStreakEnd = '';
  let prev = '';
  for (const [date] of days) {
    streak = prev && addDays(prev, 1) === date ? streak + 1 : 1;
    if (streak > bestStreak) {
      bestStreak = streak;
      bestStreakEnd = date;
    }
    prev = date;
  }

  // Personal records: a set whose reps beat every earlier set of the same exercise.
  const bestSoFar = new Map<string, number>();
  let prCount = 0;
  let prDate = '';
  let prStreak = 0;
  let prDates: string[] = [];
  for (const w of logs) {
    if (w.unit !== 'reps') continue;
    const best = bestSoFar.get(w.exerciseId) ?? 0;
    if (w.amount > best) {
      bestSoFar.set(w.exerciseId, w.amount);
      if (best > 0) {
        prCount += 1;
        prDate = w.date;
        prDates.push(w.date);
      }
    }
  }
  prDates = [...new Set(prDates)].sort();
  let bestPrWeek = 0;
  for (let i = 0; i < prDates.length; i++) bestPrWeek = Math.max(bestPrWeek, prDates.filter((d) => d >= prDates[i] && d <= addDays(prDates[i], 6)).length);

  // Limit breaker: a day whose volume beats the previous best day by 20% or more.
  let prevBest = 0;
  let limitBreaks = 0;
  let limitDate = '';
  const limitDays: string[] = [];
  for (const [date, d] of days) {
    if (prevBest > 0 && d.volume >= prevBest * 1.2) {
      limitBreaks += 1;
      limitDate = date;
      limitDays.push(date);
    }
    prevBest = Math.max(prevBest, d.volume);
  }

  // Early bird: workouts started before 8 AM.
  const earlyDates = [...new Set(logs.filter((w) => wallHoursOf(new Date(w.timestamp)) < 8).map((w) => w.date))].sort();

  // Mind & body: reading, hydration, sleep, habits streak.
  const readDays = new Map<string, number>();
  for (const b of data.books || []) for (const l of b.logs) readDays.set(l.date, (readDays.get(l.date) || 0) + l.pages);
  const pagesByDay = [...readDays.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, n]) => ({ date, n }));
  const totalRead = [...readDays.values()].reduce((s, n) => s + n, 0);
  const hydratedDays = dayKeys.filter((k) => (data.dailyLogs[k]?.waterMl || 0) >= (data.settings.waterGoalMl || 2500));
  const coldDays = dayKeys.filter((k) => data.dailyLogs[k]?.dailyChecklist?.coldShower).length;
  let habitStreak = 0;
  let bestHabitStreak = 0;
  let bestHabitEnd = '';
  for (let i = 0; i < 120; i++) {
    const k = addDays(today, -i);
    const done = (data.habits || []).filter((h) => (data.habitLogs[k]?.[h.id] || 0) > 0).length;
    if (done > 0 && done >= (data.habits || []).length) {
      habitStreak += 1;
      if (habitStreak > bestHabitStreak) {
        bestHabitStreak = habitStreak;
        bestHabitEnd = k;
      }
    } else if (i > 0) break;
  }
  const perfectDays = dayKeys.filter((k) => (data.habits || []).length > 0 && (data.habits || []).every((h) => (data.habitLogs[k]?.[h.id] || 0) > 0)).length;

  return [
    // Strength
    A('first-session', 'First Session', 'Log your first workout set.', 'strength', 'sets', 1, totalSets, setsByDay[0]?.date, 1),
    A('sets-100', 'Hundred Sets', 'Complete 100 sets in total.', 'strength', 'sets', 100, totalSets, reachDate(setsByDay, 100), 1),
    A('sets-500', 'Five Hundred Sets', 'Complete 500 sets in total.', 'strength', 'sets', 500, totalSets, reachDate(setsByDay, 500), 2),
    A('sets-2000', 'Two Thousand Sets', 'Complete 2,000 sets in total.', 'strength', 'sets', 2000, totalSets, reachDate(setsByDay, 2000), 3),
    A('push-1000', 'Thousand Push-Ups', '1,000 push-ups in total.', 'strength', 'push-ups', 1000, totalPush, reachDate(pushByDay, 1000), 1),
    A('push-5000', 'Five Thousand Push-Ups', '5,000 push-ups in total.', 'strength', 'push-ups', 5000, totalPush, reachDate(pushByDay, 5000), 2),
    A('push-20000', 'Twenty Thousand Push-Ups', '20,000 push-ups in total.', 'strength', 'push-ups', 20000, totalPush, reachDate(pushByDay, 20000), 3),
    // Volume
    A('volume-10k', 'Ten K Volume', '10,000 total reps across every exercise.', 'volume', 'reps', 10000, totalVolume, reachDate(volumeByDay, 10000), 1),
    A('volume-50k', 'Fifty K Volume', '50,000 total reps.', 'volume', 'reps', 50000, totalVolume, reachDate(volumeByDay, 50000), 2),
    A('volume-100k', 'Hundred K Club', '100,000 total reps.', 'volume', 'reps', 100000, totalVolume, reachDate(volumeByDay, 100000), 3),
    // Consistency
    A('days-10', 'Ten Training Days', 'Train on 10 different days.', 'consistency', 'days', 10, workoutDays, reachDate(dayListOfDays, 10), 1),
    A('days-50', 'Fifty Training Days', 'Train on 50 different days.', 'consistency', 'days', 50, workoutDays, reachDate(dayListOfDays, 50), 2),
    A('days-100', 'Hundred Training Days', 'Train on 100 different days.', 'consistency', 'days', 100, workoutDays, reachDate(dayListOfDays, 100), 3),
    A('streak-7', 'Week Warrior', 'Train 7 days in a row.', 'consistency', 'days in a row', 7, bestStreak, bestStreakEnd, 1),
    A('streak-30', 'Thirty-Day Machine', 'Train 30 days in a row.', 'consistency', 'days in a row', 30, bestStreak, bestStreakEnd, 2),
    A('perfect-7', 'Perfect Week', 'Complete every habit on 7 days.', 'consistency', 'days', 7, perfectDays, undefined, 2),
    // Limits
    A('pr-1', 'New Record', 'Beat one of your own bests.', 'limits', 'records', 1, prCount, prDate, 1),
    A('pr-5', 'Record Breaker', 'Set 5 personal records.', 'limits', 'records', 5, prCount, prDates[4], 2),
    A('pr-15', 'Limit Pusher', 'Set 15 personal records.', 'limits', 'records', 15, prCount, prDates[14], 3),
    A('pr-week-3', 'Hot Week', 'Set 3 personal records within one week.', 'limits', 'records in a week', 3, bestPrWeek, prDates[2] ? prDates[2] : undefined, 2),
    A('limit-1', 'Limit Breaker', 'Beat your best training day by 20% or more.', 'limits', 'times', 1, limitBreaks, limitDays[0], 1),
    A('limit-5', 'Beyond Limits', 'Beat your best day by 20% on 5 different days.', 'limits', 'times', 5, limitBreaks, limitDays[4], 3),
    // Body
    A('early-10', 'Early Bird', 'Train before 8 AM on 10 days.', 'body', 'days', 10, earlyDates.length, earlyDates[9], 1),
    A('cold-10', 'Cold Shower Veteran', 'Take 10 cold showers.', 'body', 'cold showers', 10, coldDays, undefined, 1),
    A('hydrate-30', 'Hydrated Month', 'Hit your water goal on 30 days.', 'body', 'days', 30, hydratedDays.length, undefined, 2),
    // Mind
    A('read-100', 'Hundred Pages', 'Read 100 pages.', 'mind', 'pages', 100, totalRead, reachDate(pagesByDay, 100), 1),
    A('read-1000', 'Thousand Pages', 'Read 1,000 pages.', 'mind', 'pages', 1000, totalRead, reachDate(pagesByDay, 1000), 2),
    A('habits-streak-7', 'Seven Perfect Days', 'Complete every habit 7 days in a row.', 'mind', 'days in a row', 7, bestHabitStreak, bestHabitEnd, 1),
  ];
}

/** Newly unlocked ids (compared with what the athlete has seen), and the new "seen" list. */
export function newlyUnlocked(current: Achievement[], seenIds: string[]): { fresh: Achievement[]; seen: string[] } {
  const unlockedIds = current.filter((a) => a.unlocked).map((a) => a.id);
  const seen = new Set(seenIds);
  return { fresh: current.filter((a) => a.unlocked && !seen.has(a.id)), seen: unlockedIds };
}

export const ACHIEVEMENT_CATEGORY_LABEL: Record<AchievementCategory, string> = {
  strength: 'Strength',
  volume: 'Volume',
  consistency: 'Consistency',
  limits: 'Push harder',
  body: 'Body',
  mind: 'Mind',
};
