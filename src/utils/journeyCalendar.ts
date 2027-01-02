/**
 * v9: Journey calendar — pure logic that turns the whole app's history into what each day holds,
 * so the calendar can show "what was done on that day" and the gym section can say "smart gym today".
 */
import type { CoreData, ProofPhoto, WorkoutLogEntry } from '../types/core';

export type ActivityKind = 'photo' | 'workout' | 'journal' | 'review' | 'habits' | 'reading' | 'hydration' | 'focus';

export interface DayActivity {
  date: string;
  kinds: ActivityKind[];
  workouts: WorkoutLogEntry[];
  /** Total reps / seconds × sets of the day. */
  volume: number;
  workoutMinutes: number;
  pages: number;
  waterMl: number;
  focusMinutes: number;
  sleepHours: number;
  steps: number;
  tasksDone: number;
  photos: ProofPhoto[];
  /** Score 0..4 of how full the day was (for the heat colour). */
  load: number;
}

export function dayActivity(data: CoreData, date: string): DayActivity {
  const metrics = data.dailyLogs[date];
  const workouts = (data.workoutLogs || []).filter((w) => w.date === date);
  const volume = workouts.reduce((sum, w) => sum + Math.max(0, w.amount) * Math.max(1, w.sets), 0);
  const photos = (data.proofs || []).filter((p) => p.date === date);
  const pages = (data.books || []).reduce((sum, b) => sum + b.logs.filter((l) => l.date === date).reduce((s, l) => s + l.pages, 0), 0);
  const tasksDone = (data.tasks || []).filter((t) => t.completed && t.completedAt && t.completedAt.slice(0, 10) === date).length;
  const journals = (data.journal || []).some((j) => j.date === date && (j.note || j.win || j.lesson || j.gratitude));
  const review = Boolean(data.dayReviews?.[date]?.rating);
  const habitNotes = Object.entries(data.habitDetails || {}).some(([k, d]) => k.startsWith(`${date}:`) && d && (d.note || d.rating));
  const kinds: ActivityKind[] = [];
  if (photos.length) kinds.push('photo');
  if (workouts.length || (metrics?.workoutMinutes || 0) > 0) kinds.push('workout');
  if (journals) kinds.push('journal');
  if (review || habitNotes) kinds.push('review');
  if (pages > 0) kinds.push('reading');
  if ((metrics?.waterMl || 0) >= (data.settings.waterGoalMl || 2500)) kinds.push('hydration');
  if ((metrics?.focusMinutes || 0) > 0) kinds.push('focus');
  const habitDone = Object.values(data.habitLogs?.[date] || {}).some((v) => typeof v === 'number' && v > 0);
  if (habitDone) kinds.push('habits');
  const load = Math.min(4, kinds.filter((k) => k !== 'habits').length);
  return {
    date,
    kinds,
    workouts,
    volume,
    workoutMinutes: metrics?.workoutMinutes || 0,
    pages,
    waterMl: metrics?.waterMl || 0,
    focusMinutes: metrics?.focusMinutes || 0,
    sleepHours: metrics?.sleepHours || 0,
    steps: metrics?.steps || 0,
    tasksDone,
    photos,
    load,
  };
}

/** `YYYY-MM` → weeks of date keys (Monday first), with `null` for days outside the month. */
export function monthGrid(year: number, month1: number): Array<Array<string | null>> {
  const first = new Date(year, month1 - 1, 1, 12);
  const lead = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month1, 0, 12).getDate();
  const cells: Array<string | null> = [];
  for (let i = 0; i < lead; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(`${year}-${String(month1).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: Array<Array<string | null>> = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

export interface GymDaySummary {
  exercises: Array<{ name: string; sets: number; amount: number; unit: 'reps' | 'sec'; volume: number }>;
  volume: number;
  sets: number;
  minutes: number;
  photos: ProofPhoto[];
  /** True when anything gym-related was logged that day. */
  active: boolean;
}

/** "Smart gym today": the day's training as one readable block, fed by the set logs, the minutes and the gym photos. */
export function gymDay(data: CoreData, date: string): GymDaySummary {
  const a = dayActivity(data, date);
  const byExercise = new Map<string, { name: string; sets: number; amount: number; unit: 'reps' | 'sec'; volume: number }>();
  for (const w of a.workouts) {
    const cur = byExercise.get(w.exerciseId) || { name: w.exerciseName, sets: 0, amount: 0, unit: w.unit, volume: 0 };
    cur.sets += Math.max(1, w.sets);
    cur.amount += Math.max(0, w.amount);
    cur.volume += Math.max(0, w.amount) * Math.max(1, w.sets);
    byExercise.set(w.exerciseId, cur);
  }
  const photos = a.photos.filter((p) => p.category === 'Workout' || p.category === 'Body Progress' || /gym|workout|push|pull|squat|plank/i.test(p.note || ''));
  return {
    exercises: [...byExercise.values()].sort((x, y) => y.volume - x.volume),
    volume: a.volume,
    sets: a.workouts.reduce((s, w) => s + Math.max(1, w.sets), 0),
    minutes: a.workoutMinutes,
    photos,
    active: a.workouts.length > 0 || a.workoutMinutes > 0 || photos.length > 0,
  };
}

/** A one-line summary the coach / journey card can say. */
export function gymDayLine(g: GymDaySummary): string {
  if (!g.active) return 'No training logged today.';
  const parts: string[] = [];
  if (g.exercises.length) parts.push(`${g.exercises.length} exercise${g.exercises.length === 1 ? '' : 's'}`);
  if (g.sets) parts.push(`${g.sets} sets`);
  if (g.volume) parts.push(`${g.volume.toLocaleString()} total reps`);
  if (g.minutes) parts.push(`${g.minutes} min`);
  if (g.photos.length) parts.push(`${g.photos.length} photo${g.photos.length === 1 ? '' : 's'}`);
  return parts.join(' · ');
}
