/**
 * v3 starter packs — pure merge rules.
 * A pack is a ready-made plan (habits, alerts, routines, a training slot, sleep times). Merging never
 * duplicates a habit / alert the user already has and never deletes anything.
 * Unit-tested in tests/v3.test.ts.
 */
import type {
  CoreData,
  HabitCategory,
  Reminder,
  ReminderCategory,
  Routine,
  RoutineStep,
  TrainingSlot,
  UserSettings,
} from '../types/core';
import { now as clockNow, wallOf } from './clock';
import { createId, toDateKey } from './date';

export interface PackHabit {
  title: string;
  category: HabitCategory;
  type: 'boolean' | 'target';
  target: number;
  unit: string;
}

export interface PackReminder {
  time: string;
  title: string;
  category: ReminderCategory;
  strict?: boolean;
  repeatDays?: number[];
  aiNote?: string;
}

export interface PackRoutine {
  period: 'Morning' | 'Evening';
  title: string;
  steps: Array<{ title: string; minutes: number }>;
}

export interface PackQuit {
  title: string;
  category: 'Bad Scroll' | 'TV' | 'Smoking' | 'Other';
  dailyCost: number;
  dailyMinutesWasted: number;
  why: string;
  replacement: string;
  dailyLimitMinutes?: number;
}

export interface StarterPack {
  key: string;
  title: string;
  tagline: string;
  emoji: string;
  habits: PackHabit[];
  reminders: PackReminder[];
  routines: PackRoutine[];
  training?: Array<Pick<TrainingSlot, 'label' | 'time' | 'discipline'>>;
  settings?: Partial<
    Pick<UserSettings, 'wakeTime' | 'bedTime' | 'waterGoalMl' | 'focusGoalMinutes' | 'readingGoalPages' | 'screenTimeLimitHours' | 'workoutGoalMinutes'>
  >;
  quit?: PackQuit;
}

export const STARTER_PACKS: StarterPack[] = [
  {
    key: 'morning',
    title: 'Morning Ritual',
    tagline: 'Own the first hour: bed, cold shower, stillness, reading.',
    emoji: '🌅',
    settings: { wakeTime: '05:30', bedTime: '22:00', readingGoalPages: 10 },
    habits: [
      { title: 'Up at 5:30, no snooze', category: 'Health', type: 'boolean', target: 1, unit: 'time' },
      { title: 'Make the bed', category: 'Health', type: 'boolean', target: 1, unit: 'time' },
      { title: 'Cold shower', category: 'Health', type: 'boolean', target: 1, unit: 'time' },
      { title: 'Sit in stillness', category: 'Mind', type: 'target', target: 10, unit: 'min' },
      { title: 'Read before the phone', category: 'Growth', type: 'target', target: 10, unit: 'pages' },
      { title: 'No phone for the first hour', category: 'Health', type: 'boolean', target: 1, unit: 'time' },
    ],
    reminders: [
      { time: '05:35', title: 'Feet on the floor, make the bed', category: 'Care', strict: true },
      { time: '06:00', title: 'Ten minutes of stillness', category: 'Breathing', aiNote: 'Sit first. The phone can wait.' },
      { time: '07:00', title: 'Read ten pages', category: 'Stoic' },
      { time: '21:00', title: 'Night routine', category: 'Sleep' },
    ],
    routines: [
      {
        period: 'Morning',
        title: 'The first hour',
        steps: [
          { title: 'Make the bed', minutes: 2 },
          { title: 'Cold shower', minutes: 5 },
          { title: 'Stillness', minutes: 10 },
          { title: 'Read ten pages', minutes: 15 },
          { title: 'Plan the day', minutes: 5 },
        ],
      },
      {
        period: 'Evening',
        title: 'Wind down',
        steps: [
          { title: 'Screens off', minutes: 1 },
          { title: "Tomorrow's top task", minutes: 3 },
          { title: 'Stretch', minutes: 5 },
          { title: 'Lights out', minutes: 1 },
        ],
      },
    ],
    training: [{ label: 'Morning', time: '06:30', discipline: 'Calisthenics' }],
  },
  {
    key: 'student',
    title: 'Student',
    tagline: 'Two protected study blocks, notes reviewed, phone in another room.',
    emoji: '📚',
    settings: { wakeTime: '06:00', bedTime: '22:30', focusGoalMinutes: 150, screenTimeLimitHours: 2.5 },
    habits: [
      { title: 'Deep study', category: 'Work', type: 'target', target: 120, unit: 'min' },
      { title: 'Review notes', category: 'Growth', type: 'boolean', target: 1, unit: 'time' },
      { title: 'No phone during study blocks', category: 'Health', type: 'boolean', target: 1, unit: 'time' },
      { title: 'Move', category: 'Health', type: 'target', target: 20, unit: 'min' },
      { title: 'Sleep by 22:30', category: 'Health', type: 'boolean', target: 1, unit: 'time' },
    ],
    reminders: [
      { time: '08:00', title: 'Study block 1 — phone in another room', category: 'Focus', strict: true },
      { time: '12:00', title: "Review yesterday's notes", category: 'Stoic' },
      { time: '16:00', title: 'Study block 2', category: 'Focus', strict: true },
      { time: '21:30', title: 'Plan tomorrow', category: 'Stoic' },
    ],
    routines: [
      { period: 'Morning', title: 'Study sprint', steps: [{ title: 'Review notes', minutes: 15 }, { title: 'Study block', minutes: 90 }, { title: 'Break', minutes: 15 }] },
      { period: 'Evening', title: 'Close the day', steps: [{ title: 'Review the day', minutes: 10 }, { title: 'Plan tomorrow', minutes: 5 }] },
    ],
    training: [{ label: 'Evening', time: '17:30', discipline: 'Calisthenics' }],
  },
  {
    key: 'athlete',
    title: 'Athlete',
    tagline: 'Train, eat, hydrate, sleep — recovery counted like training.',
    emoji: '🏋️',
    settings: { wakeTime: '06:00', bedTime: '22:00', waterGoalMl: 3000, workoutGoalMinutes: 45 },
    habits: [
      { title: 'Train', category: 'Health', type: 'target', target: 30, unit: 'min' },
      { title: 'Protein with every meal', category: 'Health', type: 'boolean', target: 1, unit: 'time' },
      { title: 'Water', category: 'Health', type: 'target', target: 3000, unit: 'ml' },
      { title: 'Sleep', category: 'Health', type: 'target', target: 8, unit: 'h' },
      { title: 'Stretch', category: 'Health', type: 'target', target: 10, unit: 'min' },
    ],
    reminders: [
      { time: '06:30', title: 'Training — warm up and go', category: 'Gym', strict: true },
      { time: '13:00', title: 'Protein on the plate', category: 'Meal' },
      { time: '18:30', title: 'Mobility', category: 'Breathing' },
      { time: '21:30', title: 'Sleep is the second workout', category: 'Sleep' },
    ],
    routines: [
      { period: 'Morning', title: 'Train', steps: [{ title: 'Mobility', minutes: 10 }, { title: 'Training', minutes: 30 }, { title: 'Protein breakfast', minutes: 10 }] },
    ],
    training: [
      { label: 'Morning', time: '06:30', discipline: 'Calisthenics' },
      { label: 'Evening', time: '18:30', discipline: 'Stretching' },
    ],
  },
  {
    key: 'quitphone',
    title: 'Quit Phone',
    tagline: 'A hard screen limit, no feed before 9, the phone sleeps outside the bedroom.',
    emoji: '📵',
    settings: { wakeTime: '06:30', bedTime: '22:30', screenTimeLimitHours: 2 },
    quit: {
      title: 'Endless scrolling',
      category: 'Bad Scroll',
      dailyCost: 0,
      dailyMinutesWasted: 150,
      why: 'My evenings and my attention are worth more than a feed.',
      replacement: 'Open a book or stand up and stretch.',
      dailyLimitMinutes: 90,
    },
    habits: [
      { title: 'Screen time under the limit', category: 'Health', type: 'boolean', target: 1, unit: 'time' },
      { title: 'No scrolling before 9', category: 'Health', type: 'boolean', target: 1, unit: 'time' },
      { title: 'Phone outside the bedroom', category: 'Health', type: 'boolean', target: 1, unit: 'time' },
      { title: 'Read instead of scroll', category: 'Growth', type: 'target', target: 10, unit: 'pages' },
    ],
    reminders: [
      { time: '08:00', title: 'Phone down until 9', category: 'Wake', strict: true },
      { time: '13:00', title: 'Screen check — how many hours?', category: 'Stoic' },
      { time: '20:00', title: 'Last feed of the day', category: 'Stoic', strict: true },
      { time: '22:00', title: 'Phone on the dresser, not the bed', category: 'Sleep', strict: true },
    ],
    routines: [
      { period: 'Evening', title: 'Feed cutoff', steps: [{ title: 'Feed off', minutes: 1 }, { title: 'Charger outside the bedroom', minutes: 2 }, { title: 'Read ten pages', minutes: 15 }, { title: 'Lights out', minutes: 1 }] },
    ],
  },
  {
    key: 'earlybird',
    title: 'Early Bird',
    tagline: '5 a.m., sunlight, movement, day planned before the world wakes.',
    emoji: '🐓',
    settings: { wakeTime: '05:00', bedTime: '21:30', readingGoalPages: 10 },
    habits: [
      { title: 'Sleep by 21:30', category: 'Health', type: 'boolean', target: 1, unit: 'time' },
      { title: 'Up at 5:00 — no snooze', category: 'Health', type: 'boolean', target: 1, unit: 'time' },
      { title: 'Sunlight within 30 minutes', category: 'Health', type: 'boolean', target: 1, unit: 'time' },
      { title: 'Plan the day', category: 'Work', type: 'boolean', target: 1, unit: 'time' },
      { title: 'Move', category: 'Health', type: 'target', target: 15, unit: 'min' },
    ],
    reminders: [
      { time: '05:05', title: 'Feet on the floor', category: 'Wake', strict: true },
      { time: '05:30', title: 'Plan the day', category: 'Stoic' },
      { time: '21:00', title: 'Start the wind-down', category: 'Sleep' },
    ],
    routines: [
      { period: 'Morning', title: 'The 5 a.m. hour', steps: [{ title: 'Water', minutes: 1 }, { title: 'Sunlight', minutes: 10 }, { title: 'Move', minutes: 15 }, { title: 'Plan the day', minutes: 10 }] },
      { period: 'Evening', title: 'Sunset', steps: [{ title: 'Screens off', minutes: 1 }, { title: 'Read ten pages', minutes: 15 }, { title: 'Lights out', minutes: 1 }] },
    ],
  },
];

export function getStarterPack(key: string): StarterPack | undefined {
  return STARTER_PACKS.find((p) => p.key === key);
}

function sameTitle(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** Merges a pack into the current data. Nothing the user already has is removed. `now` is a REAL instant. */
export function mergeStarterPack(data: CoreData, pack: StarterPack, now: Date = clockNow()): CoreData {
  const todayKey = toDateKey(wallOf(now));
  const createdAt = now.toISOString();

  const habits = [...(data.habits || [])];
  for (const h of pack.habits) {
    if (habits.some((x) => sameTitle(x.title, h.title))) continue;
    habits.push({ id: createId('hab'), title: h.title, category: h.category, type: h.type, target: h.target, unit: h.unit, createdAt });
  }

  const reminders = [...(data.reminders || [])];
  for (const r of pack.reminders) {
    if (reminders.some((x) => sameTitle(x.title, r.title))) continue;
    const reminder: Reminder = {
      id: createId('rem'),
      title: r.title,
      category: r.category,
      time: r.time,
      intervalMinutes: 0,
      enabled: true,
      strict: Boolean(r.strict),
      repeatDays: r.repeatDays,
      aiNote: r.aiNote,
    };
    reminders.push(reminder);
  }

  const routines = [...(data.routines || [])];
  for (const r of pack.routines) {
    const steps: RoutineStep[] = r.steps.map((s) => ({ id: createId('step'), title: s.title, minutes: s.minutes, done: false }));
    const existing = routines.find((x) => sameTitle(x.title, r.title));
    if (existing) {
      routines[routines.indexOf(existing)] = { ...existing, steps, lastResetDate: todayKey };
      continue;
    }
    const routine: Routine = { id: createId('routine'), title: r.title, period: r.period, steps, lastResetDate: todayKey };
    routines.push(routine);
  }

  const quitHabits = [...(data.quitHabits || [])];
  if (pack.quit && !quitHabits.some((q) => sameTitle(q.title, pack.quit!.title))) {
    quitHabits.push({
      id: createId('quit'),
      title: pack.quit.title,
      category: pack.quit.category,
      startedAt: createdAt,
      dailyCost: pack.quit.dailyCost,
      dailyMinutesWasted: pack.quit.dailyMinutesWasted,
      cravingsDefeated: 0,
      resets: 0,
      why: pack.quit.why,
      replacement: pack.quit.replacement,
      dailyLimitMinutes: pack.quit.dailyLimitMinutes,
    });
  }

  const trainingSchedule: TrainingSlot[] | undefined = pack.training
    ? pack.training.map((t, i) => ({ id: `ts_pack_${pack.key}_${i}`, label: t.label, time: t.time, discipline: t.discipline, enabled: true }))
    : undefined;

  return {
    ...data,
    habits,
    reminders,
    routines,
    quitHabits,
    settings: { ...data.settings, ...pack.settings, ...(trainingSchedule ? { trainingSchedule } : {}) },
  };
}
