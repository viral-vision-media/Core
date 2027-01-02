/**
 * v5.5 captures — "a photo for everything, with every detail kept".
 *
 * v5.4 and before only took proof photos for ten fixed tasks. Captures now belong to anything
 * (a memory, an active challenge day, a habit, a focus session…) and keep the moment, the note,
 * the link to what they belong to and an AI description.
 */
import type { CoreData, DayReview, ProofCategory, ProofPhoto } from '../types/core';
import { wallOf } from './clock';

/** The original ten AI-judged proof categories (a photo either passes or fails the task). */
export const JUDGED_CATEGORIES: ProofCategory[] = ['Body Progress', 'Wake Up', 'Make Bed', 'Workout', 'Meal', 'Brush Teeth', 'Face Wash', 'Book Reading', 'Clean Room', 'Shampoo'];

export const ALL_CAPTURE_CATEGORIES: ProofCategory[] = [...JUDGED_CATEGORIES, 'Memory', 'Challenge', 'Habit', 'Focus', 'Journal', 'Skill', 'Cold Shower', 'Meditation'];

export interface CaptureOption {
  category: ProofCategory;
  label: string;
  hint: string;
}

/** The quick picker in the capture sheet — the everyday things worth a photo, in order of use. */
export const CAPTURE_OPTIONS: CaptureOption[] = [
  { category: 'Memory', label: 'Memory', hint: 'A moment to keep' },
  { category: 'Challenge', label: 'Challenge day', hint: 'Proof of today' },
  { category: 'Habit', label: 'Habit', hint: 'Attach to a habit' },
  { category: 'Meal', label: 'Meal', hint: 'AI reads the calories' },
  { category: 'Workout', label: 'Workout', hint: 'The set you just did' },
  { category: 'Body Progress', label: 'Progress', hint: 'Mirror, week by week' },
  { category: 'Focus', label: 'Focus block', hint: 'Desk, page, screen' },
  { category: 'Book Reading', label: 'Reading', hint: 'The page you reached' },
  { category: 'Journal', label: 'Journal', hint: 'A page of your notes' },
  { category: 'Meditation', label: 'Meditation', hint: 'Where you sat' },
  { category: 'Cold Shower', label: 'Cold finish', hint: 'Proof of the cold' },
  { category: 'Skill', label: 'Skill', hint: 'What you practised' },
  { category: 'Wake Up', label: 'Wake up', hint: 'Out of bed, lights on' },
  { category: 'Make Bed', label: 'Bed made', hint: 'AI checks it' },
  // v7: the daily hygiene proofs the coach asks for (log_care / the Home checklist open the sheet here)
  { category: 'Brush Teeth', label: 'Brush teeth', hint: 'AI checks it' },
  { category: 'Face Wash', label: 'Face wash', hint: 'AI checks it' },
  { category: 'Clean Room', label: 'Clean room', hint: 'AI checks it' },
  { category: 'Shampoo', label: 'Shampoo', hint: 'AI checks it' },
];

/** True when the AI should judge the photo against a task; false → describe it. */
export function isJudgedCategory(category: ProofCategory): boolean {
  return JUDGED_CATEGORIES.includes(category);
}

/** HH:MM (user's wall clock) of the moment a capture was taken. */
export function captureClock(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const w = wallOf(d);
  return `${String(w.getHours()).padStart(2, '0')}:${String(w.getMinutes()).padStart(2, '0')}`;
}

export interface CaptureGroup {
  date: string;
  items: ProofPhoto[];
}

/** Newest first, grouped by day (the Journey gallery). */
export function groupCapturesByDate(proofs: ProofPhoto[] | undefined, limitDays = 60): CaptureGroup[] {
  const byDate = new Map<string, ProofPhoto[]>();
  for (const p of [...(proofs || [])].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))) {
    const list = byDate.get(p.date) || [];
    list.push(p);
    byDate.set(p.date, list);
  }
  return [...byDate.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, limitDays).map(([date, items]) => ({ date, items }));
}

/** Human label for a capture in the gallery: "Meal · 08:12" plus what it belongs to. */
export function captureLabel(p: ProofPhoto, data?: CoreData): string {
  const time = p.timeOfDay || captureClock(p.createdAt);
  let link = '';
  if (p.link?.label) link = ` · ${p.link.label}`;
  else if (p.link?.kind === 'challenge' && data?.challenges) {
    const ch = data.challenges.find((c) => c.id === p.link?.id);
    if (ch) link = ` · ${ch.title}`;
  } else if (p.link?.kind === 'habit' && data?.habits) {
    const h = data.habits.find((x) => x.id === p.link?.id);
    if (h) link = ` · ${h.title}`;
  }
  return `${p.category}${time ? ` · ${time}` : ''}${link}`;
}

export function latestCaptures(proofs: ProofPhoto[] | undefined, n = 6): ProofPhoto[] {
  return [...(proofs || [])].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')).slice(0, n);
}

export function proofById(proofs: ProofPhoto[] | undefined, id: string | undefined): ProofPhoto | null {
  return (proofs || []).find((p) => p.id === id) || null;
}

/** The evening review of a day, if it has a photo: that photo is the "photo of the day". */
export function photoOfDay(review: DayReview | undefined): string | undefined {
  return review?.photoId;
}
