/**
 * v3 surprise audits — pure scheduling.
 * Each day gets a deterministic set of "audit slots" (spread across 09:00–21:00, seeded by the
 * date so the user cannot predict them from yesterday). When the clock passes a slot and fewer
 * audits than that have been done today, an audit is due.
 * Unit-tested in tests/v3.test.ts.
 */
import type { ProofCategory } from '../types/core';
import { toDateKey } from './date';

export interface AuditTopic {
  title: string;
  prompt: string;
  category: ProofCategory;
  /** Shown as the fixed instruction on the audit card. */
  demand: string;
}

export const AUDIT_TOPICS: AuditTopic[] = [
  { title: 'Room check', prompt: 'Photo of your room / desk right now.', category: 'Clean Room', demand: 'Is it tidy and ready for work?' },
  { title: 'Study check', prompt: 'Photo of your open book or notes.', category: 'Book Reading', demand: 'Prove the reading is happening.' },
  { title: 'Workout check', prompt: 'Photo of your training — gear, mat, or you mid-set.', category: 'Workout', demand: 'Show the work.' },
  { title: 'Posture check', prompt: 'Photo of your workspace as you sit right now.', category: 'Make Bed', demand: 'Screen at eye level, back straight?' },
  { title: 'Fuel check', prompt: 'Photo of what you are eating or drinking.', category: 'Meal', demand: 'Does it serve the goal?' },
  { title: 'Hygiene check', prompt: 'Photo of your sink after washing.', category: 'Face Wash', demand: 'Fresh face, no excuses.' },
];

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

const DAY_START = 9 * 60;
const DAY_END = 21 * 60;

/** Minutes-of-day at which today's audits become due, sorted. */
export function auditSlots(dateKey: string, count: number): number[] {
  if (count <= 0) return [];
  const span = DAY_END - DAY_START;
  const slots: number[] = [];
  for (let i = 0; i < count; i++) {
    const jitter = hash(`core-audit-${dateKey}-${i}`) % 70;
    slots.push(DAY_START + Math.round((span / count) * i) + jitter);
  }
  return slots.sort((a, b) => a - b);
}

/** Index of the audit slot currently due, or -1. */
export function dueAuditIndex(now: Date, slots: number[], doneToday: number): number {
  const nowMin = now.getHours() * 60 + now.getMinutes();
  for (let i = 0; i < slots.length; i++) {
    if (nowMin >= slots[i] && doneToday <= i) return i;
  }
  return -1;
}

export function auditTopic(dateKey: string, index: number): AuditTopic {
  const seed = hash(`core-audit-topic-${dateKey}-${index}`);
  return AUDIT_TOPICS[seed % AUDIT_TOPICS.length];
}

/** Today's remaining audits as text for prompts ("2 left, next at 14:05"). */
export function auditsToText(now: Date, count: number, doneToday: number): string {
  if (count <= 0) return 'Surprise audits: off.';
  const slots = auditSlots(toDateKey(now), count);
  const left = slots.length - Math.min(doneToday, slots.length);
  return `Surprise audits: ${Math.max(0, left)} of ${slots.length} left today (slots ${slots.map((m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`).join(', ')}).`;
}
