/**
 * v3 printable monthly report — pure numbers.
 * Unit-tested in tests/v3.test.ts.
 */
import type { CoreData, DailyMetrics } from '../types/core';
import { getLastNDays, toDateKey } from './date';
import { wall } from './clock';
import { calculateDisciplineScore } from './discipline';
import { isHabitComplete, getHabitStreak } from './date';

export interface MonthHabitStat {
  title: string;
  done: number;
  days: number;
  pct: number;
}

export interface MonthReport {
  monthKey: string;
  label: string;
  days: string[];
  loggedDays: number;
  avgScore: number;
  bestScore: number;
  habitCompletion: number;
  habitDone: number;
  habitChecks: number;
  habits: MonthHabitStat[];
  waterAvgMl: number;
  workoutTotalMin: number;
  focusTotalMin: number;
  pagesTotal: number;
  sleepAvgHours: number;
  expensesTotal: number;
  impulseTotal: number;
  stakesKept: number;
  stakesBroke: number;
  fastDays: number;
  checkinDays: number;
  reviews: number;
  streaks: Array<{ title: string; current: number; best: number }>;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "YYYY-MM" of the location's calendar month (`date` is a wall-clock Date, see `wall()`). */
export function monthKeyOf(date: Date = wall()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function previousMonthKey(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  const month = m || 1;
  return month === 1 ? `${y - 1}-12` : `${y}-${String(month - 1).padStart(2, '0')}`;
}

export function monthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  return `${MONTHS[(m || 1) - 1]} ${y}`;
}

/** Calendar days of the month up to today (future days are excluded). */
export function daysOfMonth(monthKey: string, todayKey = toDateKey()): string[] {
  const [y, m] = monthKey.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  const days: string[] = [];
  for (let d = 1; d <= last; d++) {
    const key = `${monthKey}-${String(d).padStart(2, '0')}`;
    if (key > todayKey) break;
    days.push(key);
  }
  return days;
}

export function monthReport(data: CoreData, monthKey: string, todayKey = toDateKey()): MonthReport {
  const days = daysOfMonth(monthKey, todayKey);
  const logged = days.map((date) => ({ date, m: data.dailyLogs?.[date] })).filter((x) => x.m);
  const avg = (pick: (m: DailyMetrics) => number) =>
    logged.length ? Math.round((logged.reduce((sum, x) => sum + pick(x.m), 0) / logged.length) * 10) / 10 : 0;
  const sum = (pick: (m: DailyMetrics) => number) => logged.reduce((s, x) => s + pick(x.m), 0);
  const scores = days.map((date) => (data.dailyLogs?.[date] ? calculateDisciplineScore(data, date).score : 0)).filter((s) => s > 0);

  const habits: MonthHabitStat[] = (data.habits || []).map((h) => {
    let done = 0;
    for (const date of days) if (isHabitComplete(h, data.habitLogs?.[date]?.[h.id])) done += 1;
    return { title: h.title, done, days: days.length, pct: days.length ? Math.round((done / days.length) * 100) : 0 };
  });
  const habitDone = habits.reduce((s, h) => s + h.done, 0);
  const habitChecks = habits.length * days.length;

  let stakesKept = 0;
  let stakesBroke = 0;
  let fastDays = 0;
  let checkinDays = 0;
  for (const date of days) {
    for (const v of Object.values(data.stakeLogs?.[date] || {})) {
      if (v === 'kept') stakesKept += 1;
      if (v === 'broke') stakesBroke += 1;
    }
    if ((data.fastLogs?.[date]?.hours || 0) >= (data.fasting?.targetHours || 16)) fastDays += 1;
    if ((data.activitySamples || []).some((s) => s.date === date)) checkinDays += 1;
  }
  const expenses = (data.expenses || []).filter((e) => e.date.startsWith(monthKey));

  return {
    monthKey,
    label: monthLabel(monthKey),
    days,
    loggedDays: logged.length,
    avgScore: scores.length ? Math.round((scores.reduce((s, x) => s + x, 0) / scores.length) * 10) / 10 : 0,
    bestScore: scores.length ? Math.max(...scores) : 0,
    habitCompletion: habitChecks ? habitDone / habitChecks : 0,
    habitDone,
    habitChecks,
    habits: habits.sort((a, b) => b.pct - a.pct),
    waterAvgMl: avg((m) => m.waterMl || 0),
    workoutTotalMin: sum((m) => m.workoutMinutes || 0),
    focusTotalMin: sum((m) => m.focusMinutes || 0),
    pagesTotal: sum((m) => m.pagesRead || 0),
    sleepAvgHours: avg((m) => m.sleepHours || 0),
    expensesTotal: expenses.reduce((s, e) => s + (e.amount || 0), 0),
    impulseTotal: expenses.filter((e) => e.category === 'Impulse').reduce((s, e) => s + (e.amount || 0), 0),
    stakesKept,
    stakesBroke,
    fastDays,
    checkinDays,
    reviews: (data.weeklyReviews || []).filter((r) => r.createdAt.slice(0, 7) === monthKey).length,
    streaks: (data.habits || []).map((h) => {
      const s = getHabitStreak(h, data.habitLogs, todayKey);
      return { title: h.title, current: s.current, best: s.best };
    }),
  };
}

export function reportToText(r: MonthReport): string {
  return [
    `${r.label}: ${r.loggedDays}/${r.days.length} days logged,`,
    `avg score ${r.avgScore} (best ${r.bestScore}),`,
    `habits ${Math.round(r.habitCompletion * 100)}% (${r.habitDone}/${r.habitChecks});`,
    `water avg ${Math.round(r.waterAvgMl)} ml, training ${r.workoutTotalMin} min, focus ${r.focusTotalMin} min, pages ${r.pagesTotal}, sleep avg ${r.sleepAvgHours} h;`,
    `money spent ${r.expensesTotal} (impulse ${r.impulseTotal});`,
    `stakes kept ${r.stakesKept} / broke ${r.stakesBroke}; fasts on target ${r.fastDays}; check-in days ${r.checkinDays}.`,
  ].join(' ');
}

export const LAST_N = getLastNDays;
