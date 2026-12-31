/**
 * v4 Rank & badges — every point is recomputed from the user's own history, so a rank
 * survives backup/restore and can never drift from the data. No network, no tokens.
 */
import type { CoreData } from '../types/core';
import { addDays, isHabitComplete } from './date';
import { cleanDays } from './quitEngine';

export const LEVEL_CAP = 50;
export const RANKS = ['Drifter', 'Starter', 'Builder', 'Operator', 'Enforcer', 'Professional', 'Veteran', 'Sentinel', 'Elite', 'Unbreakable'] as const;

export interface BadgeDef {
  id: string;
  title: string;
  description: string;
  /** lucide icon name — mapped in RankCard */
  icon: string;
  kind: string;
  value: number;
}
export interface BadgeState extends BadgeDef {
  unlocked: boolean;
}
export interface RankState {
  xp: number;
  level: number;
  rank: string;
  /** XP earned inside the current level. */
  intoLevel: number;
  /** XP the current level needs in total (0 at the cap). */
  needForNext: number;
  /** 0..1 */
  progress: number;
  nextLevel: number | null;
  badges: BadgeState[];
  unlocked: number;
}

/** Total XP needed to reach a level: 0, 100, 300, 600, 1000, 1500 … (50 · (L−1) · L). */
export function levelFloor(level: number): number {
  const l = Math.max(1, Math.min(LEVEL_CAP, Math.floor(level)));
  return 50 * (l - 1) * l;
}

export function levelForXp(xp: number): number {
  let lvl = 1;
  while (lvl < LEVEL_CAP && xp >= levelFloor(lvl + 1)) lvl++;
  return lvl;
}

export function rankTitle(level: number): string {
  return RANKS[Math.min(RANKS.length - 1, Math.max(0, level - 1))];
}

export const BADGES: BadgeDef[] = [
  { id: 'first-step', title: 'First Step', description: 'Complete any habit once.', icon: 'footprints', kind: 'habitDone', value: 1 },
  { id: 'seven-straight', title: 'Seven Straight', description: 'Keep one habit alive for 7 days in a row.', icon: 'flame', kind: 'longestStreak', value: 7 },
  { id: 'thirty-club', title: 'Thirty Club', description: '30-day streak on one habit.', icon: 'medal', kind: 'longestStreak', value: 30 },
  { id: 'hundred-club', title: 'Hundred Club', description: '100-day streak on one habit.', icon: 'crown', kind: 'longestStreak', value: 100 },
  { id: 'iron-week', title: 'Iron Week', description: 'Every habit complete on 7 days.', icon: 'shield', kind: 'perfectDays', value: 7 },
  { id: 'first-reps', title: 'First Reps', description: 'Log your first set.', icon: 'dumbbell', kind: 'workoutDays', value: 1 },
  { id: 'ten-sessions', title: 'Ten Sessions', description: 'Train on 10 different days.', icon: 'dumbbell', kind: 'workoutDays', value: 10 },
  { id: 'hundred-sets', title: 'Hundred Sets', description: 'Log 100 sets in total.', icon: 'layers', kind: 'sets', value: 100 },
  { id: 'deep-diver', title: 'Deep Worker', description: '10 hours of focus logged.', icon: 'brain', kind: 'focusMinutes', value: 600 },
  { id: 'focus-century', title: 'Focus Century', description: '100 hours of focus logged.', icon: 'hourglass', kind: 'focusMinutes', value: 6000 },
  { id: 'hydration-hero', title: 'Hydration Hero', description: 'Hit your water goal on 7 days.', icon: 'droplets', kind: 'waterDays', value: 7 },
  { id: 'bookworm', title: 'Bookworm', description: 'Read 100 pages.', icon: 'book-open', kind: 'pagesRead', value: 100 },
  { id: 'seven-entries', title: 'Seven Entries', description: 'Write 7 journal entries.', icon: 'notebook-pen', kind: 'journalCount', value: 7 },
  { id: 'clean-seven', title: 'Seven Clean Days', description: 'A full week free of a quit habit.', icon: 'ban', kind: 'cleanDays', value: 7 },
  { id: 'clean-thirty', title: 'Thirty Clean Days', description: 'A full month free of a quit habit.', icon: 'badge-check', kind: 'cleanDays', value: 30 },
  { id: 'urge-breaker', title: 'Urge Breaker', description: 'Beat 25 urges.', icon: 'swords', kind: 'cravings', value: 25 },
  { id: 'night-auditor', title: 'Night Auditor', description: 'Close 7 nights with an audit.', icon: 'moon', kind: 'audits', value: 7 },
  { id: 'goal-getter', title: 'Goal Getter', description: 'Reach a goal.', icon: 'flag', kind: 'goalsDone', value: 1 },
  { id: 'goal-machine', title: 'Goal Machine', description: 'Reach 3 goals.', icon: 'trophy', kind: 'goalsDone', value: 3 },
  { id: 'locked-in', title: 'Locked In', description: 'Show up on 30 different days.', icon: 'calendar-check', kind: 'trackedDays', value: 30 },
  { id: 'marathon', title: '90 Days In', description: 'Show up on 90 different days.', icon: 'calendar-days', kind: 'trackedDays', value: 90 },
  { id: 'unbreakable', title: 'Unbreakable', description: 'Reach level 10.', icon: 'sparkles', kind: 'level', value: 10 },
];

export interface RankStats {
  habitDone: number;
  longestStreak: number;
  perfectDays: number;
  workoutDays: number;
  sets: number;
  focusMinutes: number;
  waterDays: number;
  pagesRead: number;
  journalCount: number;
  cleanDays: number;
  cravings: number;
  audits: number;
  goalsDone: number;
  trackedDays: number;
}

export function rankStats(data: CoreData): RankStats {
  const s: RankStats = { habitDone: 0, longestStreak: 0, perfectDays: 0, workoutDays: 0, sets: 0, focusMinutes: 0, waterDays: 0, pagesRead: 0, journalCount: 0, cleanDays: 0, cravings: 0, audits: 0, goalsDone: 0, trackedDays: 0 };
  const habitLogs = data.habitLogs || {};
  const days = new Set<string>();
  for (const [date, log] of Object.entries(habitLogs)) {
    let done = 0;
    for (const h of data.habits) if (isHabitComplete(h, log[h.id])) done++;
    s.habitDone += done;
    if (done) days.add(date);
    if (data.habits.length >= 3 && done === data.habits.length) s.perfectDays++;
  }
  for (const h of data.habits) {
    // longest run of consecutive calendar days — scans once from the first log
    let best = 0;
    let run = 0;
    let prev = '';
    for (const k of Object.keys(habitLogs).sort()) {
      if (!isHabitComplete(h, habitLogs[k]?.[h.id])) {
        run = 0;
        prev = k;
        continue;
      }
      run = prev && addDays(prev, 1) === k ? run + 1 : 1;
      prev = k;
      if (run > best) best = run;
    }
    if (best > s.longestStreak) s.longestStreak = best;
  }
  const waterGoal = data.settings.waterGoalMl || 2500;
  for (const [date, m] of Object.entries(data.dailyLogs || {})) {
    days.add(date);
    if (m.waterMl >= waterGoal) s.waterDays++;
    s.focusMinutes += m.focusMinutes || 0;
    s.pagesRead += m.pagesRead || 0;
  }
  const workoutDays = new Set<string>();
  for (const w of data.workoutLogs || []) {
    s.sets += w.sets || 0;
    workoutDays.add(w.date);
    days.add(w.date);
  }
  s.workoutDays = workoutDays.size;
  for (const b of data.books || []) s.pagesRead += b.logs?.reduce((n, l) => n + (l.pages || 0), 0) || 0;
  s.journalCount = (data.journal || []).length;
  for (const j of data.journal || []) days.add(j.date);
  for (const q of data.quitHabits || []) {
    s.cleanDays = Math.max(s.cleanDays, cleanDays(q.startedAt));
    s.cravings += q.cravingsDefeated || 0;
  }
  s.audits = (data.nightAudits || []).length;
  for (const a of data.nightAudits || []) days.add(a.date);
  s.goalsDone = (data.goals || []).filter((g) => g.target > 0 && g.current >= g.target).length;
  for (const f of data.focusSessions || []) if (f.mode === 'Focus' || f.mode === 'Deep') days.add(f.date);
  for (const date of Object.keys(habitLogs)) days.add(date);
  s.trackedDays = days.size;
  return s;
}

export function xpBreakdown(data: CoreData, stats = rankStats(data)): Record<string, number> {
  let perfectBonus = 0;
  for (const log of Object.values(data.habitLogs || {})) {
    if (data.habits.length >= 3 && data.habits.every((h) => isHabitComplete(h, log[h.id]))) perfectBonus += 25;
  }
  return {
    habits: stats.habitDone * 10,
    workouts: Math.min(400, stats.sets * 2),
    focus: Math.min(3000, Math.floor(stats.focusMinutes / 5)),
    water: stats.waterDays * 5,
    perfect: perfectBonus,
    journal: Math.min(300, stats.journalCount * 5),
    audits: Math.min(300, (data.nightAudits || []).filter((a) => a.score >= 80).length * 10),
    quit: Math.min(1500, (data.quitHabits || []).reduce((n, q) => n + Math.min(100, q.cravingsDefeated || 0) * 5 + Math.min(100, cleanDays(q.startedAt)) * 2, 0)),
    goals: stats.goalsDone * 20,
    proofs: Math.min(100, (data.proofs || []).length * 5),
  };
}

export function totalXp(data: CoreData, stats = rankStats(data)): number {
  return Object.values(xpBreakdown(data, stats)).reduce((n, v) => n + v, 0);
}

export function rankState(data: CoreData, stats = rankStats(data)): RankState {
  const xp = totalXp(data, stats);
  const level = levelForXp(xp);
  const floor = levelFloor(level);
  const nextLevel = level >= LEVEL_CAP ? null : level + 1;
  const needForNext = nextLevel ? levelFloor(nextLevel) - floor : 0;
  const intoLevel = xp - floor;
  const badges = BADGES.map((b) => ({ ...b, unlocked: (stats as unknown as Record<string, number>)[b.kind] >= b.value }));
  return {
    xp,
    level,
    rank: rankTitle(level),
    intoLevel,
    needForNext,
    progress: needForNext ? Math.min(1, intoLevel / needForNext) : 1,
    nextLevel,
    badges,
    unlocked: badges.filter((b) => b.unlocked).length,
  };
}

/** Badge ids that are unlocked now but not in the log yet. */
export function newBadgeIds(state: RankState, log: Array<{ id: string }> | undefined): string[] {
  const seen = new Set((log || []).map((l) => l.id));
  return state.badges.filter((b) => b.unlocked && !seen.has(b.id)).map((b) => b.id);
}

/** Compact line for the AI context. */
export function rankLine(state: RankState): string {
  return `Rank: level ${state.level} ${state.rank} · ${state.xp} XP · ${state.unlocked}/${state.badges.length} badges`;
}
