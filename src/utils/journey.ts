/**
 * v5.6 Journey — one day at a time, everything that was kept of it: photos, the evening review,
 * the notes and felt ratings on habits, the challenge days held, the journal. Pure logic only.
 */
import type { Challenge, CoreData, DayReview, HabitCompletionDetail, JournalEntry, ProofPhoto } from '../types/core';
import { ratingLabel } from './dayReview';

export interface JourneyHabitNote {
  habitId: string;
  title: string;
  detail: HabitCompletionDetail;
}

export interface JourneyChallengeDay {
  id: string;
  title: string;
  status: 'done' | 'rest';
}

export interface JourneyDay {
  date: string;
  /** Newest first. */
  photos: ProofPhoto[];
  review?: DayReview;
  habitNotes: JourneyHabitNote[];
  challengeDays: JourneyChallengeDay[];
  journals: JournalEntry[];
}

/** How many days back the Journey shows by default (the rest stays in backups). */
export const JOURNEY_MAX_DAYS = 120;

const byNewest = (a: ProofPhoto, b: ProofPhoto) => (b.createdAt || '').localeCompare(a.createdAt || '');

/** Every day that keeps something, newest first. Days with nothing saved are skipped. */
export function journeyDays(data: CoreData, limit = JOURNEY_MAX_DAYS): JourneyDay[] {
  const days = new Map<string, JourneyDay>();
  const day = (date: string): JourneyDay => {
    let d = days.get(date);
    if (!d) {
      d = { date, photos: [], habitNotes: [], challengeDays: [], journals: [] };
      days.set(date, d);
    }
    return d;
  };
  for (const p of data.proofs || []) if (p.date) day(p.date).photos.push(p);
  for (const d of days.values()) d.photos.sort(byNewest);
  for (const [date, review] of Object.entries(data.dayReviews || {})) if (review && (review.rating || review.photoId)) day(date).review = review;
  const habitTitle = new Map((data.habits || []).map((h) => [h.id, h.title] as const));
  for (const [key, detail] of Object.entries(data.habitDetails || {})) {
    if (!detail || (!detail.note && !detail.rating && !detail.photoId)) continue;
    const sep = key.lastIndexOf(':');
    const date = key.slice(0, sep);
    const habitId = key.slice(sep + 1);
    if (!date || !habitId) continue;
    day(date).habitNotes.push({ habitId, title: habitTitle.get(habitId) || 'a habit', detail });
  }
  for (const ch of (data.challenges || []) as Challenge[]) {
    for (const [date, status] of Object.entries(ch.log || {})) {
      if (status !== 'done' && status !== 'rest') continue;
      day(date).challengeDays.push({ id: ch.id, title: ch.title, status });
    }
  }
  for (const j of data.journal || []) if (j.date && (j.note || j.win || j.lesson || j.gratitude)) day(j.date).journals.push(j);
  for (const d of days.values()) d.journals.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  return [...days.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, Math.max(1, limit));
}

export interface JourneyStats {
  days: number;
  photos: number;
  /** Consecutive days with at least one photo, counting back from today (or yesterday if today is empty). */
  photoStreak: number;
}

export function journeyStats(days: JourneyDay[], today: string): JourneyStats {
  let photos = 0;
  let streak = 0;
  let cursor = today;
  for (const d of days) photos += d.photos.length;
  const withPhotos = new Set(days.filter((d) => d.photos.length).map((d) => d.date));
  if (!withPhotos.has(cursor)) cursor = addOneDay(cursor, -1);
  while (withPhotos.has(cursor)) {
    streak++;
    cursor = addOneDay(cursor, -1);
  }
  return { days: days.length, photos, photoStreak: streak };
}

function addOneDay(dateKey: string, delta: number): string {
  const d = new Date(`${dateKey}T12:00:00`);
  d.setDate(d.getDate() + delta);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const SMALL = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

/** "three moments" / "one photo" — spoken numbers for the coach. */
function spokenCount(n: number, noun: string, plural = `${noun}s`): string {
  const word = n < SMALL.length ? SMALL[n] : String(n);
  return `${word} ${n === 1 ? noun : plural}`;
}

/** First letter uppercase — each spoken part starts a sentence. */
function capitalize(text: string): string {
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}

function listPhrase(items: string[]): string {
  const uniq = [...new Set(items)];
  if (uniq.length === 0) return '';
  if (uniq.length === 1) return uniq[0];
  return `${uniq.slice(0, -1).join(', ')} and ${uniq[uniq.length - 1]}`;
}

/** Label of what a photo is, for a spoken sentence ("a reading", "a challenge day", "a meal"). */
const PHOTO_WORDS: Record<string, string> = {
  Memory: 'a memory',
  Challenge: 'a challenge day',
  Habit: 'a habit',
  Meal: 'a meal',
  Workout: 'a workout',
  'Body Progress': 'a progress photo',
  Focus: 'a focus block',
  'Book Reading': 'a reading',
  Journal: 'a journal page',
  Meditation: 'a meditation',
  'Cold Shower': 'a cold finish',
  Skill: 'a skill',
  'Wake Up': 'a wake-up',
  'Make Bed': 'a made bed',
};

/** Short labels of distinct things in a day, used as "a reading, a challenge day and a memory". */
export function photoWords(photos: ProofPhoto[]): string[] {
  const seen = new Set<string>();
  for (const p of photos) {
    const w = PHOTO_WORDS[p.category] || 'a moment';
    if (!seen.has(w)) seen.add(w);
  }
  return [...seen];
}

/**
 * The spoken summary of a day — "January 1st. Three moments: a reading, a challenge day and a memory.
 * You rated it 7 of 10 — solid. Your win: started a challenge."
 */
export function daySpeech(day: JourneyDay, dateLabel: string): string {
  const parts: string[] = [];
  if (day.photos.length) {
    const words = photoWords(day.photos);
    parts.push(`${spokenCount(day.photos.length, 'moment')}: ${words.length ? listPhrase(words) : 'kept on camera'}.`);
  }
  if (day.review?.rating) {
    const line = `You rated it ${day.review.rating} of 10 — ${(ratingLabel(day.review.rating) || '').toLowerCase() || 'a day'}.`;
    parts.push(day.review.win ? `${line} Your win: ${day.review.win.trim().replace(/[.!?]+$/, '')}.` : line);
  }
  if (day.challengeDays.length) {
    const done = day.challengeDays.filter((c) => c.status === 'done');
    const rest = day.challengeDays.length - done.length;
    parts.push(`${spokenCount(done.length, 'challenge day') || 'no challenge day'} ${done.length === 1 ? 'was' : 'were'} held${rest ? ` and ${spokenCount(rest, 'rest day')} ${rest === 1 ? 'was' : 'were'} taken on purpose` : ''}${done.length ? ` — ${listPhrase(done.map((c) => c.title))}` : ''}.`);
  }
  if (day.habitNotes.length) parts.push(`Notes on ${listPhrase(day.habitNotes.map((h) => h.title))}.`);
  if (day.journals.length) parts.push(`${day.journals.length === 1 ? 'A journal entry' : `${day.journals.length} journal entries`} written.`);
  return `${dateLabel}. ${parts.map(capitalize).join(' ')}`.trim();
}

/** What the coach says about one photo: its AI description and comment, else the user's note. */
export function photoSpeech(p: ProofPhoto): string {
  const bits = [p.caption?.trim(), p.aiFeedback?.trim()].filter((x): x is string => Boolean(x));
  const spoken = bits.join(' ');
  if (spoken) return spoken;
  return p.note?.trim() || `${PHOTO_WORDS[p.category] || 'A moment'} from ${p.category}.`;
}
