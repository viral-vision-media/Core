/**
 * v4 zero-token insights — plain statements computed from the user's own logs.
 * Each card needs a minimum sample so the coach never states a pattern from two data points.
 */
import type { CoreData } from '../types/core';
import { wall } from './clock';
import { addDays, fromDateKey, isHabitComplete, toDateKey } from './date';

export interface Insight {
  id: string;
  title: string;
  detail: string;
  tone: 'good' | 'bad' | 'info';
}

export const INSIGHT_WINDOW_DAYS = 28;

interface DayStat {
  date: string;
  completion: number; // 0..1
  sleepHours: number;
  trained: boolean;
  focusMinutes: number;
  mood: number;
  gratitude: boolean;
  waterGoal: boolean;
}

function completionRate(data: CoreData, date: string): number {
  if (!data.habits.length) return 0;
  const log = data.habitLogs?.[date] || {};
  const done = data.habits.filter((h) => isHabitComplete(h, log[h.id])).length;
  return done / data.habits.length;
}

export function dayStats(data: CoreData, endKey = toDateKey(), days = INSIGHT_WINDOW_DAYS): Map<string, DayStat> {
  const out = new Map<string, DayStat>();
  const waterGoal = data.settings.waterGoalMl || 2500;
  for (let i = days - 1; i >= 0; i--) {
    const date = addDays(endKey, -i);
    const hasLog = Boolean(data.habitLogs?.[date]);
    const m = data.dailyLogs?.[date];
    if (!hasLog && !m) continue;
    out.set(date, {
      date,
      completion: completionRate(data, date),
      sleepHours: m?.sleepHours || 0,
      trained: (m?.workoutMinutes || 0) > 0,
      focusMinutes: m?.focusMinutes || 0,
      mood: m?.mood || 0,
      gratitude: Boolean(m?.gratitude && String(m.gratitude).trim()),
      waterGoal: (m?.waterMl || 0) >= waterGoal,
    });
  }
  return out;
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
const avg = (xs: number[]) => (xs.length ? xs.reduce((n, v) => n + v, 0) / xs.length : 0);

/** Only keeps the next risky window if the pattern is real (≥ 3 triggers). `now` is the location wall clock (`wall()`). */
export function buildInsights(data: CoreData, now: Date = wall()): Insight[] {
  const endKey = toDateKey(now);
  const stats = dayStats(data, endKey, INSIGHT_WINDOW_DAYS * 2);
  const recent = [...stats.values()].filter((d) => d.date > addDays(endKey, -INSIGHT_WINDOW_DAYS));
  if (recent.length < 5 || !data.habits.length) return [];
  const prior = [...stats.values()].filter((d) => d.date <= addDays(endKey, -INSIGHT_WINDOW_DAYS));
  const out: Insight[] = [];

  // 1. Consistency trend month over month
  const rateNow = avg(recent.map((d) => d.completion));
  if (recent.length >= 7) {
    const ratePrior = avg(prior.map((d) => d.completion));
    if (prior.length >= 7 && Math.abs(rateNow - ratePrior) >= 0.06) {
      const up = rateNow > ratePrior;
      out.push({ id: 'trend', tone: up ? 'good' : 'bad', title: up ? 'Consistency is climbing' : 'Consistency slipped', detail: `${pct(rateNow)} habit completion this month vs ${pct(ratePrior)} last month (${Math.round(Math.abs(rateNow - ratePrior) * 100)} points ${up ? 'up' : 'down'}).` });
    } else {
      out.push({ id: 'trend', tone: 'info', title: `${pct(rateNow)} consistency`, detail: `You completed ${pct(rateNow)} of your habits over the last 4 weeks. ${rateNow >= 0.7 ? 'Hold the line.' : 'Shrink the list or pick two habits that never slip.'}` });
    }
  }

  // 2. Best / worst weekday (need ≥ 3 samples of that weekday)
  const byWeekday: number[][] = Array.from({ length: 7 }, () => []);
  for (const d of [...stats.values()]) byWeekday[fromDateKey(d.date).getDay()].push(d.completion);
  const rated = byWeekday.map((xs, day) => ({ day, n: xs.length, rate: avg(xs) })).filter((w) => w.n >= 3);
  if (rated.length >= 2) {
    const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    rated.sort((a, b) => b.rate - a.rate);
    const best = rated[0];
    const worst = rated[rated.length - 1];
    if (best.rate - worst.rate >= 0.2) {
      out.push({ id: 'weekday-best', tone: 'good', title: `${names[best.day]}s are yours`, detail: `${pct(best.rate)} habit completion on ${names[best.day]}s — your strongest day.` });
      out.push({ id: 'weekday-worst', tone: 'bad', title: `${names[worst.day]}s cost you`, detail: `Only ${pct(worst.rate)} on ${names[worst.day]}s. Give that day one non-negotiable habit.` });
    }
  }

  // 3. Sleep payoff
  const sleptWell = recent.filter((d) => d.sleepHours > 0);
  if (sleptWell.length >= 6) {
    const goal = data.settings.sleepGoalHours || 7;
    const good = avg(sleptWell.filter((d) => d.sleepHours >= goal).map((d) => d.completion));
    const short = avg(sleptWell.filter((d) => d.sleepHours < goal).map((d) => d.completion));
    const nGood = sleptWell.filter((d) => d.sleepHours >= goal).length;
    const nShort = sleptWell.length - nGood;
    if (nGood >= 3 && nShort >= 3 && Math.abs(good - short) >= 0.1) {
      out.push({ id: 'sleep', tone: good > short ? 'good' : 'bad', title: 'Sleep pays your habits', detail: `${pct(good)} completion after ${goal}h+ of sleep vs ${pct(short)} on short nights.` });
    }
  }

  // 4. Training → focus
  const trainDays = recent.filter((d) => d.trained);
  const restDays = recent.filter((d) => !d.trained && d.focusMinutes > 0);
  if (trainDays.length >= 3 && restDays.length >= 3) {
    const t = avg(trainDays.map((d) => d.focusMinutes));
    const r = avg(restDays.map((d) => d.focusMinutes));
    if (Math.abs(t - r) >= 10) {
      out.push({ id: 'train-focus', tone: t > r ? 'good' : 'info', title: t > r ? 'Training days sharpen focus' : 'Rest days carry your focus', detail: `${Math.round(t)} min focus on days you train vs ${Math.round(r)} min otherwise.` });
    }
  }

  // 5. Water
  const waterDays = recent.filter((d) => d.waterGoal).length;
  if (recent.length >= 10 && data.settings.waterGoalMl) {
    if (waterDays / recent.length < 0.4) out.push({ id: 'water', tone: 'bad', title: 'Water is the leak', detail: `Goal hit on ${waterDays} of ${recent.length} days. Fill the first bottle before breakfast.` });
    else if (waterDays / recent.length >= 0.8) out.push({ id: 'water', tone: 'good', title: 'Hydration locked', detail: `Water goal hit on ${waterDays} of ${recent.length} days.` });
  }

  // 6. Gratitude → mood
  const moodDays = recent.filter((d) => d.mood > 0);
  if (moodDays.length >= 6) {
    const g = avg(moodDays.filter((d) => d.gratitude).map((d) => d.mood));
    const ng = avg(moodDays.filter((d) => !d.gratitude).map((d) => d.mood));
    const nG = moodDays.filter((d) => d.gratitude).length;
    if (nG >= 3 && moodDays.length - nG >= 3 && Math.abs(g - ng) >= 0.4) {
      out.push({ id: 'gratitude', tone: 'good', title: 'Gratitude days feel better', detail: `Mood ${g.toFixed(1)}/5 on days you wrote something you're grateful for vs ${ng.toFixed(1)}/5 otherwise.` });
    }
  }

  // 7. Best current streak
  let best = 0;
  let bestTitle = '';
  for (const h of data.habits) {
    let run = 0;
    let cursor = endKey;
    if (!isHabitComplete(h, data.habitLogs?.[cursor]?.[h.id])) cursor = addDays(cursor, -1);
    while (run < 3660 && isHabitComplete(h, data.habitLogs?.[cursor]?.[h.id])) {
      run++;
      cursor = addDays(cursor, -1);
    }
    if (run > best) {
      best = run;
      bestTitle = h.title;
    }
  }
  if (best >= 3) out.push({ id: 'streak', tone: 'good', title: `${best}-day streak: ${bestTitle}`, detail: 'Longest live streak right now. Do it first thing so it survives a bad day.' });

  return out.slice(0, 6);
}

/** 12 weeks × 7 days of completion rates for the streak strip (oldest first, today last). */
export function heatmap12w(data: CoreData, endKey = toDateKey()): number[] {
  const out: number[] = [];
  for (let i = 83; i >= 0; i--) out.push(data.habitLogs?.[addDays(endKey, -i)] ? completionRate(data, addDays(endKey, -i)) : -1);
  return out;
}
