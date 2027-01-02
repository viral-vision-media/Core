/**
 * v9: the Life Command Center — six life areas scored from what was actually logged today, the one
 * area that needs attention first, and the concrete next action for it. Pure logic.
 */
import type { CoreData } from '../types/core';

export type LifeAreaId = 'training' | 'nutrition' | 'hydration' | 'sleep' | 'focus' | 'mind';

export interface LifeArea {
  id: LifeAreaId;
  title: string;
  /** 0..100 — how much of today's target is met. */
  score: number;
  /** The number behind the score ("42/60 min"). */
  detail: string;
  /** The concrete next action when this area is chosen. */
  action: string;
}

export interface LifeCommand {
  areas: LifeArea[];
  /** The weakest area that still has time today (null when everything is done). */
  priority: LifeArea | null;
  /** One sentence the coach says. */
  line: string;
}

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

export function lifeCommand(data: CoreData, today: string, nowMin: number, bedMin: number): LifeCommand {
  const m = data.dailyLogs[today];
  const s = data.settings;
  const trained = (data.workoutLogs || []).some((w) => w.date === today) || (m?.workoutMinutes || 0) > 0;
  const trainGoal = s.workoutGoalMinutes || 30;
  const proteinGoal = s.proteinGoalGrams || 140;
  const protein = (data.meals || []).filter((x) => x.date === today).reduce((n, x) => n + (x.proteinGrams || 0), 0);
  const calories = (data.meals || []).filter((x) => x.date === today).reduce((n, x) => n + (x.calories || 0), 0);
  const meals = (data.meals || []).filter((x) => x.date === today).length;
  const waterGoal = Math.min(6000, Math.max(500, s.waterGoalMl || 2500));
  const water = m?.waterMl || 0;
  const sleepGoal = s.sleepGoalHours || 8;
  const sleepH = m?.sleepHours || 0;
  const focusGoal = s.focusGoalMinutes || 120;
  const focusMin = m?.focusMinutes || 0;
  const readGoal = s.readingGoalPages || 10;
  const pages = m?.pagesRead || 0;
  const journaled = (data.journal || []).some((j) => j.date === today && (j.note || j.win || j.gratitude));
  const todayReminderLog = data.reminderLogs?.[today] || {};
  const breathed = Object.entries(todayReminderLog).some(([id, o]) => o.status === 'done' && data.reminders.find((r) => r.id === id)?.category === 'Breathing');

  const hoursLeft = bedMin > nowMin ? Math.round((bedMin - nowMin) / 60) : 0;
  const training: LifeArea = {
    id: 'training',
    title: 'Training',
    score: clamp(((m?.workoutMinutes || 0) / trainGoal) * 100),
    detail: trained ? `${m?.workoutMinutes || 0} min` : 'not yet',
    action: hoursLeft >= 1 ? `Start a ${Math.min(trainGoal, 20)}-minute session now — the gym coach is one tap away.` : 'Train first thing tomorrow; tonight is for winding down.',
  };
  const nutrition: LifeArea = {
    id: 'nutrition',
    title: 'Nutrition',
    score: clamp(meals === 0 ? 0 : 40 + (protein / proteinGoal) * 60),
    detail: `${Math.round(protein)} g protein`,
    action: protein < proteinGoal * 0.5 ? `Add a protein source to your next meal — ${Math.round(proteinGoal - protein)} g short of ${proteinGoal} g.` : 'Log your next meal so the macros stay honest.',
  };
  const hydration: LifeArea = {
    id: 'hydration',
    title: 'Hydration',
    score: clamp((water / waterGoal) * 100),
    detail: `${(water / 1000).toFixed(1)} / ${(waterGoal / 1000).toFixed(1)} L`,
    action: water < waterGoal ? `Drink ${Math.ceil((waterGoal - water) / 250)} more glasses (${Math.round(waterGoal - water)} ml) before ${toHm(bedMin - 60)}.` : 'Goal met — keep sipping small.',
  };
  const sleep: LifeArea = {
    id: 'sleep',
    title: 'Sleep',
    score: clamp(sleepH <= 0 ? 35 : (Math.min(sleepH, sleepGoal) / sleepGoal) * 100),
    detail: sleepH > 0 ? `${sleepH} h last night` : 'not logged',
    action: sleepH > 0 && sleepH < sleepGoal - 1 ? `Tonight: lights out by ${toHm(bedMin - 45)} to recover the missing ${Math.round((sleepGoal - sleepH) * 10) / 10} h.` : 'Log last night\'s hours so the coach can protect tonight.',
  };
  const focus: LifeArea = {
    id: 'focus',
    title: 'Focus',
    score: clamp((focusMin / focusGoal) * 100),
    detail: `${focusMin} min`,
    action: focusMin < focusGoal ? `One ${Math.min(45, focusGoal - focusMin || 25)}-minute deep-work block before ${toHm(nowMin + 120)}.` : 'Deep-work goal met — protect the rest of the day.',
  };
  const mind: LifeArea = {
    id: 'mind',
    title: 'Mind',
    score: clamp(Math.min(100, (pages / Math.max(1, readGoal)) * 60 + (journaled ? 25 : 0) + (breathed ? 15 : 0))),
    detail: [pages ? `${pages} pages` : '', journaled ? 'journal' : '', breathed ? 'breathed' : ''].filter(Boolean).join(' · ') || 'quiet',
    action: !breathed && nowMin >= 9 * 60 ? 'Two minutes of box breathing now — it resets the nervous system.' : pages < readGoal ? `Read ${readGoal - pages} pages tonight, phone in another room.` : 'Write three lines in the journal before bed.',
  };
  const areas = [training, hydration, focus, nutrition, sleep, mind];
  const open = areas.filter((a) => a.score < 80);
  const priority = open.length ? [...open].sort((a, b) => a.score - b.score)[0] : null;
  const name = s.name || 'Champion';
  const line = priority ? `${name}, your strongest lever right now is ${priority.title.toLowerCase()}: ${priority.action}` : `${name}, every area is green today. Lock it in with an early night.`;
  return { areas, priority, line };
}

const toHm = (min: number) => `${String(Math.floor(((min % 1440) + 1440) % 1440 / 60)).padStart(2, '0')}:${String(((min % 60) + 60) % 60).padStart(2, '0')}`;
