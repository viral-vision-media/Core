/**
 * v3 rewards — pure progress rules for self-defined rewards.
 * A reward unlocks when a live number (streak, clean days, today's score, check-in days) reaches its target.
 * Unit-tested in tests/v3.test.ts.
 */
import type { CoreData, Reward } from '../types/core';
import { getHabitStreak, toDateKey } from './date';
import { now as clockNow, wallOf } from './clock';
import { calculateDisciplineScore } from './discipline';
import { cleanDays } from './quitEngine';

export interface RewardProgress {
  current: number;
  target: number;
  ratio: number;
  unlocked: boolean;
  label: string;
}

function matches(subject: string | undefined, title: string): boolean {
  if (!subject) return true;
  return title.toLowerCase().includes(subject.trim().toLowerCase());
}

/** `now` is a REAL instant; "today" and the 30-day cutoff are read from the location wall clock (`wallOf`). */
export function rewardProgress(reward: Reward, data: CoreData, now: Date = clockNow()): RewardProgress {
  const wallNow = wallOf(now);
  const todayKey = toDateKey(wallNow);
  const target = Math.max(1, reward.requirementValue);
  let current = 0;
  let label = '';
  switch (reward.requirementType) {
    case 'streak': {
      const habits = (data.habits || []).filter((h) => matches(reward.subject, h.title));
      current = habits.reduce((max, h) => Math.max(max, getHabitStreak(h, data.habitLogs, todayKey).current), 0);
      label = 'day habit streak';
      break;
    }
    case 'cleanDays': {
      const quit = (data.quitHabits || []).filter((q) => matches(reward.subject, q.title));
      current = quit.reduce((max, q) => Math.max(max, cleanDays(q.startedAt, now)), 0);
      label = 'clean days';
      break;
    }
    case 'score':
      current = Math.round(calculateDisciplineScore(data, todayKey).score);
      label = "today's score";
      break;
    case 'checkins': {
      const cutoff = new Date(wallNow);
      cutoff.setDate(cutoff.getDate() - 30);
      const cutoffKey = toDateKey(cutoff);
      const days = new Set<string>();
      for (const s of data.activitySamples || []) if (s.date >= cutoffKey && s.date <= todayKey) days.add(s.date);
      current = days.size;
      label = 'check-in days (30 d)';
      break;
    }
  }
  return { current, target, ratio: Math.min(1, current / target), unlocked: current >= target, label };
}

export function rewardsToText(rewards: Reward[] | undefined, data: CoreData): string {
  const list = rewards || [];
  if (list.length === 0) return 'Rewards: none defined.';
  return `Rewards: ${list
    .map((r) => {
      const p = rewardProgress(r, data);
      return `${r.claimed ? '[claimed] ' : p.unlocked ? '[UNLOCKED] ' : ''}"${r.title}" ${p.current}/${p.target} ${p.label}`;
    })
    .join('; ')}`;
}
