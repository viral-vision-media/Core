/**
 * v3 weekly assessment — pure.
 * Collects the last 7 days (scores, habit completion, check-ins, water, training, focus, sleep,
 * stakes, best focus hours) into one object that feeds the AI weekly review and the Charts page.
 * Unit-tested in tests/v3.test.ts.
 */
import type { CoreData, DailyMetrics } from '../types/core';
import { getLastNDays, isHabitComplete, toDateKey } from './date';
import { now as clockNow, wallOf } from './clock';
import { calculateDisciplineScore } from './discipline';
import { focusHourStats, type FocusHourStat } from './timeline';
import { fastAdherence } from './fasting';

export interface HabitWeekStat {
  id: string;
  title: string;
  done: number;
  total: number;
  ratio: number;
}

export interface WeeklyAssessment {
  weekKey: string;
  days: string[];
  loggedDays: number;
  avgScore: number;
  bestScore: number;
  scoreByDay: Array<{ date: string; score: number }>;
  habitChecks: number;
  habitDone: number;
  habitCompletion: number;
  habits: HabitWeekStat[];
  checkinDays: number;
  waterAvgMl: number;
  workoutMinutes: number;
  focusMinutes: number;
  pagesRead: number;
  sleepAvgHours: number;
  stakesKept: number;
  stakesBroke: number;
  auditsDone: number;
  focusHours: FocusHourStat[];
  fastingAdherence: number;
}

/** ISO week key like "2026-W01". `date` is a REAL instant; the week is the location's. */
export function isoWeekKey(date: Date = clockNow()): string {
  const w = wallOf(date);
  const d = new Date(Date.UTC(w.getFullYear(), w.getMonth(), w.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

export function weeklyAssessment(data: CoreData, todayKey: string = toDateKey()): WeeklyAssessment {
  const days = getLastNDays(todayKey, 7);
  const byDay = days.map((date) => ({ date, m: data.dailyLogs?.[date] }));
  const scoreByDay = byDay.map(({ date, m }) => ({ date, score: m ? calculateDisciplineScore(data, date).score : 0 }));
  const logged = byDay.filter((x) => x.m);
  const avg = (pick: (m: DailyMetrics) => number) =>
    logged.length ? Math.round((logged.reduce((sum, x) => sum + pick(x.m), 0) / logged.length) * 10) / 10 : 0;

  const habits: HabitWeekStat[] = (data.habits || []).map((h) => {
    let done = 0;
    for (const date of days) if (isHabitComplete(h, data.habitLogs?.[date]?.[h.id])) done += 1;
    return { id: h.id, title: h.title, done, total: days.length, ratio: done / days.length };
  });
  const habitDone = habits.reduce((s, h) => s + h.done, 0);
  const habitChecks = habits.length * days.length;

  let stakesKept = 0;
  let stakesBroke = 0;
  let auditsDone = 0;
  let checkinDays = 0;
  for (const date of days) {
    const verdicts = Object.values(data.stakeLogs?.[date] || {});
    stakesKept += verdicts.filter((v) => v === 'kept').length;
    stakesBroke += verdicts.filter((v) => v === 'broke').length;
    auditsDone += data.audits?.[date] || 0;
    if ((data.activitySamples || []).some((s) => s.date === date)) checkinDays += 1;
  }

  return {
    weekKey: isoWeekKey(),
    days,
    loggedDays: logged.length,
    avgScore: scoreByDay.length ? Math.round((scoreByDay.reduce((s, x) => s + x.score, 0) / scoreByDay.length) * 10) / 10 : 0,
    bestScore: scoreByDay.length ? Math.max(...scoreByDay.map((x) => x.score)) : 0,
    scoreByDay,
    habitChecks,
    habitDone,
    habitCompletion: habitChecks ? habitDone / habitChecks : 0,
    habits,
    checkinDays,
    waterAvgMl: avg((m) => m.waterMl || 0),
    workoutMinutes: logged.reduce((s, x) => s + (x.m.workoutMinutes || 0), 0),
    focusMinutes: logged.reduce((s, x) => s + (x.m.focusMinutes || 0), 0),
    pagesRead: logged.reduce((s, x) => s + (x.m.pagesRead || 0), 0),
    sleepAvgHours: avg((m) => m.sleepHours || 0),
    stakesKept,
    stakesBroke,
    auditsDone,
    focusHours: focusHourStats(data.focusSessions, todayKey, 30),
    fastingAdherence: data.fasting?.enabled ? fastAdherence(data.fastLogs, data.fasting.targetHours, todayKey, 7) : 0,
  };
}

export function assessmentToText(a: WeeklyAssessment): string {
  const sorted = [...a.habits].sort((x, y) => y.ratio - x.ratio);
  const best = sorted[0];
  const worst = sorted[sorted.length - 1];
  return [
    `Week ${a.weekKey} (${a.days[0]}..${a.days[a.days.length - 1]}):`,
    `days logged ${a.loggedDays}/7, avg discipline score ${a.avgScore}, best ${a.bestScore},`,
    `scores by day ${a.scoreByDay.map((x) => `${x.date.slice(5)}=${x.score}`).join(', ')};`,
    `habit completion ${Math.round(a.habitCompletion * 100)}% (${a.habitDone}/${a.habitChecks})`,
    best && worst ? `(best "${best.title}" ${best.done}/${best.total}, weakest "${worst.title}" ${worst.done}/${worst.total})` : '',
    `; check-in days ${a.checkinDays}/7, surprise audits passed ${a.auditsDone};`,
    `water avg ${Math.round(a.waterAvgMl)}ml/day, training ${a.workoutMinutes} min, focus ${a.focusMinutes} min, pages ${a.pagesRead}, sleep avg ${a.sleepAvgHours}h;`,
    `stakes kept ${a.stakesKept} / broke ${a.stakesBroke};`,
    a.fastingAdherence > 0 ? `fasting on target ${Math.round(a.fastingAdherence * 100)}% of days.` : '',
  ]
    .filter(Boolean)
    .join(' ');
}
