/**
 * v5.5 pure engines — challenges (start-timer, strict vs flexible runs, calendar), stream-to-speak
 * sentence cutting, habit intentions (consistency, identity votes), day reviews, capture grouping.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Challenge, DayReview, Habit } from '../src/types/core';
import {
  buildChallenge,
  challengeCalendar,
  challengeCoachLine,
  CHALLENGE_TEMPLATES,
  dayCellStatus,
  evaluateChallenge,
  FLEX_GRACE_DAYS,
  MAX_ACTIVE_CHALLENGES,
  MAX_CHALLENGE_DAYS,
  MIN_CHALLENGE_DAYS,
  milestonesHit,
  templatesByCategory,
} from '../src/utils/challengeEngine';
import { createSentenceFeed, nextSentenceEnd } from '../src/utils/streamText';
import { consistencyPct, identityVotes, intentionSentence, planSentence, strongestIdentity, totalIdentityVotes } from '../src/utils/habitIntent';
import { ratingLabel, reviewStreak } from '../src/utils/dayReview';
import { captureClock, captureLabel, CAPTURE_OPTIONS, groupCapturesByDate, isJudgedCategory, latestCaptures } from '../src/utils/captures';

const TODAY = '2026-12-20';
const START = '2026-12-10';

function challenge(over: Partial<Challenge> = {}): Challenge {
  return {
    id: 'c1', title: 'Test', days: 10, category: 'health', mode: 'flexible', startDate: START, startedAt: new Date(START).toISOString(),
    rules: ['Rule'], log: {}, resets: 0, bestRun: 0, status: 'active', createdAt: new Date(START).toISOString(), ...over,
  };
}

describe('v5.5 challenge templates and start', () => {
  it('ships well-formed templates across every category', () => {
    assert.ok(CHALLENGE_TEMPLATES.length >= 12);
    for (const t of CHALLENGE_TEMPLATES) {
      assert.ok(t.days >= MIN_CHALLENGE_DAYS && t.days <= MAX_CHALLENGE_DAYS, t.id);
      assert.ok(t.rules.length >= 3 && t.rules.length <= 6, t.id);
      assert.ok(t.tagline.length > 10 && t.hardness >= 1 && t.hardness <= 3, t.id);
      assert.ok(!/75\s*hard/i.test(t.title), 'no trademarked program names');
    }
    const groups = templatesByCategory();
    assert.equal(groups.length, 5);
    for (const g of groups) assert.ok(g.items.length >= 1, g.id);
    assert.equal(new Set(CHALLENGE_TEMPLATES.map((t) => t.id)).size, CHALLENGE_TEMPLATES.length);
    assert.ok(MAX_ACTIVE_CHALLENGES >= 1);
  });

  it('starts today with a live timer and clamps the length', () => {
    const ch = buildChallenge({ title: '  Cold Finish ', days: 500, rules: ['a', ' ', 'b'], mode: 'flexible', category: 'health' });
    assert.equal(ch.days, MAX_CHALLENGE_DAYS);
    assert.equal(ch.title, 'Cold Finish');
    assert.deepEqual(ch.rules, ['a', 'b']);
    assert.equal(ch.status, 'active');
    assert.ok(ch.startedAt && !Number.isNaN(new Date(ch.startedAt).getTime()));
    assert.equal(ch.log && typeof ch.log, 'object');
    assert.equal(buildChallenge({ title: '', days: 1, rules: [], mode: 'strict', category: 'custom' }).days, MIN_CHALLENGE_DAYS);
    assert.equal(buildChallenge({ title: '', days: 1, rules: [], mode: 'strict', category: 'custom' }).title, '3-Day Challenge');
    assert.equal(buildChallenge({ title: 'x', days: 1, rules: [], mode: 'strict', category: 'custom' }).title, 'x');
  });

  it('milestones accumulate 3, 7, 14, 21, 30 …', () => {
    assert.deepEqual(milestonesHit(2), []);
    assert.deepEqual(milestonesHit(7), [3, 7]);
    assert.deepEqual(milestonesHit(31), [3, 7, 14, 21, 30]);
  });
});

describe('v5.5 evaluating a run', () => {
  it('flexible counts every done day, gives grace for misses, extends the end', () => {
    const log: Challenge['log'] = {};
    for (const d of ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-14', '2026-12-15', '2026-12-18', '2026-12-19']) log[d] = 'done';
    const p = evaluateChallenge(challenge({ log }), TODAY);
    assert.equal(p.daysDone, 7);
    assert.equal(p.missed, 3);
    assert.equal(p.freeLeft, 0);
    assert.equal(p.freeUsed, FLEX_GRACE_DAYS);
    assert.equal(p.failed, false, 'exactly the grace allowance is still allowed');
    assert.equal(p.run, 2);
    assert.equal(p.daysUntilEnd, 3);
    assert.equal(p.projectedEnd, '2026-12-23');
    assert.equal(p.todayKept, false);
    assert.equal(p.canRest, true);
    assert.equal(p.calendarDay, 11);
    assert.equal(p.progressPct, 70);
    assert.deepEqual(p.milestones, [3, 7]);
  });

  it('a fourth missed day fails a flexible challenge', () => {
    const log: Challenge['log'] = {};
    for (const d of ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']) log[d] = 'done';
    // 14,15,16,17,18,19 → 6 missed
    const p = evaluateChallenge(challenge({ log }), TODAY);
    assert.equal(p.failed, true);
    assert.equal(p.status, 'failed');
    assert.equal(p.canRest, false);
  });

  it('strict mode restarts the run after a missed day and never offers rest', () => {
    const log: Challenge['log'] = {};
    for (const d of ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-15', '2026-12-16', '2026-12-18', '2026-12-19']) log[d] = 'done';
    const p = evaluateChallenge(challenge({ log, mode: 'strict' }), TODAY);
    // last miss was 17 → run counts 18 and 19
    assert.equal(p.daysDone, 2);
    assert.equal(p.run, 2);
    assert.equal(p.freeLeft, 0);
    assert.equal(p.canRest, false);
    assert.equal(p.runStartDate, '2026-12-18');
    assert.equal(p.failed, false);
    assert.equal(p.projectedEnd, '2026-12-28');
  });

  it('completes exactly when the run reaches the length — on the final check-in', () => {
    const log: Challenge['log'] = {};
    for (let i = 0; i < 9; i++) log[`2026-12-${String(11 + i).padStart(2, '0')}`] = 'done'; // 11 … 19
    const before = evaluateChallenge(challenge({ log, days: 10, mode: 'strict' }), TODAY);
    assert.equal(before.completed, false);
    assert.equal(before.daysUntilEnd, 1);
    log[TODAY] = 'done';
    const after = evaluateChallenge(challenge({ log, days: 10, mode: 'strict' }), TODAY);
    assert.equal(after.completed, true);
    assert.equal(after.daysDone, 10);
    assert.equal(after.progressPct, 100);
    assert.equal(after.todayKept, true);
    assert.equal(after.canRest, false);
  });

  it('rest days keep the run alive in flexible mode and never come two in a row', () => {
    const log: Challenge['log'] = { '2026-12-10': 'done', '2026-12-19': 'rest' };
    const p = evaluateChallenge(challenge({ log }), TODAY);
    assert.equal(p.canRest, false, 'yesterday was a rest');
    assert.equal(p.run, 1);
    const yesterdayRest: Challenge['log'] = { ...log, [TODAY]: 'done' };
    const q = evaluateChallenge(challenge({ log: yesterdayRest }), TODAY);
    assert.equal(q.todayKept, true);
    assert.equal(q.todayIsRest, false);
    assert.equal(q.daysDone, 2);
  });

  it('summarises finished challenges from finalDays', () => {
    const p = evaluateChallenge(challenge({ status: 'completed', finalDays: 30, days: 30, endedAt: '2026-12-15T10:00:00.000Z' }), TODAY);
    assert.equal(p.completed, true);
    assert.equal(p.progressPct, 100);
    assert.equal(p.canRest, false);
    assert.equal(p.projectedEnd, '2026-12-15');
    assert.equal(p.daysUntilEnd, 0);
  });

  it('builds a day grid from the start until the projected end', () => {
    const log: Challenge['log'] = {};
    for (const d of ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-14', '2026-12-15', '2026-12-18', '2026-12-19']) log[d] = 'done';
    const ch = challenge({ log });
    const p = evaluateChallenge(ch, TODAY);
    const cells = challengeCalendar(ch, p, TODAY);
    assert.equal(cells.length, 14); // 10 planned days + 3 missed + today
    assert.deepEqual(cells.slice(0, 5).map((c) => c.status), ['done', 'done', 'done', 'free', 'done']);
    assert.equal(cells[13].status, 'future');
    assert.equal(cells[10].status, 'today');
    assert.equal(cells[13].n, 14);
    // grace spent → further missed days show as missed
    assert.equal(dayCellStatus(challenge({ log }), '2026-12-20', '2026-12-21'), 'missed');
    assert.equal(dayCellStatus(challenge({ log }), '2026-12-13', '2026-12-21'), 'free');
    assert.equal(dayCellStatus(challenge({ mode: 'strict', log: {} }), START, TODAY), 'missed');
    assert.equal(dayCellStatus(challenge({ log: {} }), TODAY, TODAY), 'today');
  });

  it('speaks a line for every state', () => {
    assert.match(challengeCoachLine(evaluateChallenge(challenge({ log: { [TODAY]: 'done' as const }, startDate: TODAY }), TODAY), 'Cold Finish'), /banked/);
    assert.match(challengeCoachLine(evaluateChallenge(challenge({ status: 'completed', finalDays: 10, days: 10 }), TODAY), 'Cold Finish'), /done/);
    assert.match(challengeCoachLine(evaluateChallenge(challenge({ log: { [TODAY]: 'rest' as const }, startDate: TODAY }), TODAY), 'Cold Finish'), /Rest day/);
    assert.match(challengeCoachLine(evaluateChallenge(challenge({ log: {}, startDate: TODAY }), TODAY), 'Cold Finish'), /starts now/);
  });
});

describe('v5.5 stream-to-speak sentence feed', () => {
  it('hands out sentences as soon as they end', () => {
    const feed = createSentenceFeed();
    assert.deepEqual(feed.push('Discipline is choosing between'), []);
    const s1 = feed.push('Discipline is choosing between what you want now and what you want most. Lock');
    assert.deepEqual(s1, ['Discipline is choosing between what you want now and what you want most.']);
    const s2 = feed.push('Discipline is choosing between what you want now and what you want most. Lock in. Go hard');
    assert.deepEqual(s2, ['Lock in.']);
    assert.equal(feed.flush(), 'Go hard');
  });

  it('never cuts numbers or abbreviations', () => {
    // the very end of a partial may still grow ("3" → "3.5"), so a trailing terminator is not cut yet
    assert.equal(nextSentenceEnd('You drank 3.5 litres and trained for 45 minutes today.'), -1);
    assert.equal(nextSentenceEnd('You drank 3.5 litres and trained for 45 minutes today. Next'), 54);
    const feed = createSentenceFeed();
    assert.deepEqual(feed.push('Hey Mr. Smith, the gym is closed tonight at 6 p.m. and it opens'), []);
    assert.equal(feed.flush(), 'Hey Mr. Smith, the gym is closed tonight at 6 p.m. and it opens');
    const f2 = createSentenceFeed();
    assert.deepEqual(f2.push('I did 20 push-ups and read 15 pages. Then I drank 2'), ['I did 20 push-ups and read 15 pages.']);
    assert.deepEqual(f2.push('I did 20 push-ups and read 15 pages. Then I drank 2 litres. Good'), ['Then I drank 2 litres.']);
    const f3 = createSentenceFeed();
    assert.deepEqual(f3.push('Great work. Discipline is'), ['Great work.'], 'a short interjection is a sentence too');
    const f4 = createSentenceFeed();
    assert.deepEqual(f4.push('J. K. Rowling wrote it. Read page 5 of the book, No. 3 in the list. Done'), ['J. K. Rowling wrote it.', 'Read page 5 of the book, No. 3 in the list.']);
    const f5 = createSentenceFeed();
    assert.deepEqual(f5.push('Start now। It is 7.30 pm. Go'), ['Start now।']);
  });

  it('stops at the tool-call block and never speaks it', () => {
    const feed = createSentenceFeed();
    feed.push('Water logged. 500 ml added to your day.');
    const out = feed.push('Water logged. 500 ml added to your day.<<ACTIONS>>[{"name":"log_water"}]');
    assert.equal(feed.stopped, true);
    assert.equal(feed.flush(), '');
    assert.deepEqual(feed.push('more text after'), []);
  });

  it('cuts a very long sentence at a space so the voice is not kept waiting', () => {
    const feed = createSentenceFeed();
    const long = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ');
    const out = feed.push(long);
    assert.ok(out.length >= 1);
    for (const u of out) assert.ok(u.length <= 200 && u.length >= 100, String(u.length));
    assert.equal(feed.flush().length > 0, true);
  });

  it('restarts when the partial text shrinks (a regenerated reply)', () => {
    const feed = createSentenceFeed();
    feed.push('A complete sentence that is long enough. And some');
    const out = feed.push('New answer entirely');
    assert.equal(feed.consumed, 0);
    assert.equal(feed.flush(), 'New answer entirely');
    assert.equal(out.length, 0);
  });
});

describe('v5.5 habit intentions', () => {
  const habit: Habit = { id: 'h1', title: 'Read 10 pages', category: 'Mind', type: 'boolean', target: 1, unit: 'done', createdAt: '2026-11-01', cue: 'my morning coffee', backup: 'it rains' };
  const logs: Record<string, Record<string, number>> = {};
  for (let i = 0; i < 14; i++) logs[`2026-12-${String(i + 1).padStart(2, '0')}`] = { h1: 1 };

  it('measures forgiving consistency over the last 28 days', () => {
    assert.equal(consistencyPct(habit, logs, TODAY), 50);
    assert.equal(consistencyPct(habit, {}, TODAY), 0);
    const weekly: Habit = { ...habit, frequency: 'weekly', type: 'target', target: 3 };
    const wlogs: Record<string, Record<string, number>> = { '2026-12-14': { h1: 1 }, '2026-12-15': { h1: 1 }, '2026-12-16': { h1: 1 }, '2026-12-07': { h1: 1 }, '2026-12-08': { h1: 1 }, '2026-12-09': { h1: 1 } };
    assert.equal(consistencyPct(weekly, wlogs, TODAY), 50);
  });

  it('counts every completion as a vote and finds the strongest identity', () => {
    assert.equal(identityVotes(habit, logs), 14);
    assert.equal(totalIdentityVotes([habit], logs), 14);
    const other: Habit = { ...habit, id: 'h2', title: 'Push-ups' };
    const s = strongestIdentity([other, habit], logs, TODAY);
    assert.ok(s);
    assert.equal(s.habit.id, 'h1');
    assert.equal(s.votes, 14);
    assert.equal(strongestIdentity([habit], {}, TODAY), null);
  });

  it('writes the if-then sentence from the anchor and the backup plan', () => {
    assert.equal(intentionSentence(habit), 'After my morning coffee, I will read 10 pages. If it rains, I do the two-minute version.');
    assert.equal(intentionSentence({ ...habit, cue: undefined, backup: undefined }), null);
    // "obstacle → smaller version" becomes a real if-then sentence
    assert.equal(planSentence('Read 10 pages', 'my morning coffee', 'I run out of time → 2 pages instead'), 'After my morning coffee, I will read 10 pages. If I run out of time, I do 2 pages instead.');
    assert.equal(planSentence('Read 10 pages', undefined, 'it rains -> read indoors.'), 'If it rains, I do read indoors.');
    assert.equal(planSentence('Read 10 pages', ' '), null);
  });
});

describe('v5.5 day reviews and captures', () => {
  it('labels ratings and counts the review streak', () => {
    assert.equal(ratingLabel(10), 'Excellent');
    assert.equal(ratingLabel(1), 'Rough');
    const reviews: Record<string, DayReview> = {
      '2026-12-19': { date: '2026-12-19', rating: 7, win: 'Trained', createdAt: '' },
      '2026-12-18': { date: '2026-12-18', rating: 6, win: 'Read', createdAt: '' },
    };
    assert.equal(reviewStreak(reviews, TODAY), 2, 'streak continues from yesterday');
    assert.equal(reviewStreak({ ...reviews, '2026-12-17': { date: '2026-12-17', rating: 5, win: 'x', createdAt: '' } }, '2026-12-20'), 3);
    assert.equal(reviewStreak(undefined, TODAY), 0);
    assert.equal(reviewStreak({ '2026-12-10': { date: '2026-12-10', rating: 5, win: '', createdAt: '' } }, TODAY), 0);
  });

  it('groups captures by day, newest first, with labels', () => {
    const proofs = [
      { id: 'a', date: '2026-12-19', category: 'Meal', note: '', createdAt: '2026-12-19T08:15:00.000Z', timeOfDay: '08:15' },
      { id: 'b', date: '2026-12-19', category: 'Memory', note: '', createdAt: '2026-12-19T20:00:00.000Z', link: { kind: 'habit', id: 'h1', label: 'Read 10 pages' } },
      { id: 'c', date: '2026-12-18', category: 'Workout', note: '', createdAt: '2026-12-18T07:00:00.000Z' },
    ] as never[];
    const groups = groupCapturesByDate(proofs);
    assert.deepEqual(groups.map((g) => g.date), ['2026-12-19', '2026-12-18']);
    assert.equal(groups[0].items[0].id, 'b');
    assert.equal(latestCaptures(proofs, 2)[1].id, 'a');
    const labelled = captureLabel({ ...(proofs[1] as object), timeOfDay: '' } as never);
    assert.match(labelled, /^Memory · \d{2}:\d{2} · Read 10 pages$/);
    assert.equal(captureLabel(proofs[0] as never), 'Meal · 08:15');
    assert.equal(captureClock('2026-12-19T18:05:00'), '18:05');
    assert.equal(captureClock('bad'), '');
    assert.equal(isJudgedCategory('Meal'), true);
    assert.equal(isJudgedCategory('Memory'), false);
    assert.ok(CAPTURE_OPTIONS.length >= 10 && CAPTURE_OPTIONS.every((o) => o.label && o.hint));
  });
});
