/**
 * v5.5 day review — one honest rating, one win and a photo at the end of the day.
 * Reviews are the cheapest reflection habit there is (journaling without the writing block).
 */
import type { DayReview } from '../types/core';
import { addDays, toDateKey } from './date';

export function ratingLabel(rating: number): string {
  if (rating >= 9) return 'Excellent';
  if (rating >= 7) return 'Solid';
  if (rating >= 5) return 'Okay';
  if (rating >= 3) return 'Tough';
  return 'Rough';
}

export const RATING_HINTS: Record<number, string> = {
  1: 'Survived it. That counts.',
  2: 'Hard day — note why.',
  3: 'Slipped more than once.',
  4: 'Below your standard.',
  5: 'Neutral. Nothing lost.',
  6: 'Mostly on track.',
  7: 'A good, disciplined day.',
  8: 'Strong. Standards held.',
  9: 'Nearly perfect.',
  10: 'One of the great ones.',
};

/** Consecutive days with a review, ending today or yesterday. */
export function reviewStreak(reviews: Record<string, DayReview> | undefined, today = toDateKey()): number {
  if (!reviews) return 0;
  let n = 0;
  let d = reviews[today] ? today : addDays(today, -1);
  while (reviews[d]) {
    n++;
    d = addDays(d, -1);
  }
  return n;
}

export const REVIEW_PROMPTS = [
  'What did you do today that your future self will thank you for?',
  'What was the hardest thing you still did today?',
  'Where did you choose the harder right over the easier wrong?',
  'What is the one thing to do differently tomorrow?',
];

export function tonightLine(review: DayReview | undefined, name: string): string {
  if (!review) return `Close the day honestly, ${name}. One rating, one win, one photo — tomorrow starts sharper.`;
  return `${ratingLabel(review.rating)} day, ${name}. ${review.win ? `You said it yourself: ${review.win}` : 'Your win is still waiting to be written.'}`;
}
