/**
 * v10: every AI call site answers with something built on this phone when no key can answer
 * (busy, offline, no key). These tests check the LOCAL answers — the shape each screen already
 * consumes, built from the day's own facts. No keys, no network: fetch / localStorage / window are
 * stubbed like in v10-ai.test.ts, and every builder takes its clock as an argument.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { CoreData, QuitHabit, TriggerLog } from '../src/types/core';
import { createEmptyData } from '../src/data/seed';
import { EXERCISES } from '../src/data/exercises';
import { localCoachReply } from '../src/services/aiResilient';
import { toDateKey } from '../src/utils/date';
import { validateWorkoutPlan, type WorkoutGoal, type WorkoutLevel } from '../src/utils/workoutPlan';
import type { WeeklyAssessment } from '../src/utils/weekly';
import { localScript } from '../src/views/ScriptsPage';
import { localDayPlan } from '../src/components/v3/DayPlannerModal';
import { localCheckIn } from '../src/components/CoachCheckInModal';
import { localCapture } from '../src/components/CaptureSheet';
import { localChallengePhoto } from '../src/components/challenges/ChallengeHub';
import { localMealScan } from '../src/views/MealsPage';
import { localWeeklyReview } from '../src/components/v3/WeeklyReviewCard';
import { localQuitReview } from '../src/components/QuitPlanCard';
import { localWorkoutPlan } from '../src/components/v3/WorkoutPlanCard';

// ---------------------------------------------------------------------------
// Environment: the modules read `localStorage` (the AI profile store) and `window` at load.
// ---------------------------------------------------------------------------
const mem = new Map<string, string>();
const realFetch = globalThis.fetch;
const realWindow = (globalThis as { window?: unknown }).window;

before(() => {
  (globalThis as { window?: unknown }).window = globalThis;
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, String(v)),
    removeItem: (k: string) => void mem.delete(k),
  };
  // No test here may touch the network.
  globalThis.fetch = (() => Promise.reject(new Error('network is not allowed in this test'))) as typeof fetch;
});

after(() => {
  globalThis.fetch = realFetch;
  delete (globalThis as { window?: unknown }).window;
});

/** Saturday 2 January 2027, 9:00 AM — the app's default bedtime is 22:30. */
const SAT_9AM = new Date(2027, 0, 2, 9, 0);
const TODAY = toDateKey(SAT_9AM);
/** The pattern the day planner's "Apply" step accepts (App.tsx `applyPlan`). */
const PLAN_TIME = /^([01]?\d|2[0-3]):[0-5]\d$/;
const PLAN_CATEGORIES = ['Water', 'Breathing', 'Gym', 'Focus', 'Sleep', 'Stoic', 'Meal', 'Care', 'Room', 'Wake', 'Posture', 'Activity', 'Medicine', 'General'];

const CHAT_SNAPSHOT = [
  'Time now: 9:00 AM | Date: 2027-01-02 | User: Ari | Place: Home',
  'Alarms: Primary ON at 6:00 AM | Extra alarms: 0 active | Bedtime: 10:30 PM',
  'Today habits: 1/2 [Read 10 pages, Push-ups]',
  'Today body: Water 500/2500ml (HARD 6.0L SAFETY CAP), Sleep 7h, Mood 4/5, Energy 4/5, Workout 0m',
  'Open tasks: [Write the report]',
].join('\n');

// ---------------------------------------------------------------------------
// The chat: the local answer is the same thing the UI reads — a reply string
// ---------------------------------------------------------------------------

describe('v10 fallback sites — the chat reply', () => {
  it('is a plain, deterministic reply the message list can show and speak as it is', () => {
    const data = createEmptyData('Ari') as CoreData;
    const first = localCoachReply({ prompt: 'what should I do next?', snapshot: CHAT_SNAPSHOT, kind: 'chat', name: 'Ari', now: SAT_9AM, data });
    assert.equal(typeof first, 'string');
    assert.ok(first.trim().length > 20, 'a real answer, not a token');
    assert.match(first, /^Ari, it is 9:00 AM on a Saturday morning\./);
    assert.doesNotMatch(first, /<<ACTIONS>>|undefined|NaN|\[object Object\]/);
    assert.equal(localCoachReply({ prompt: 'what should I do next?', snapshot: CHAT_SNAPSHOT, kind: 'chat', name: 'Ari', now: SAT_9AM, data }), first, 'same input, same answer');
    // A photo the coach could not read is said to be just that, and the day still answers.
    assert.match(`The photo could not be read this time — send it again in a moment. ${first}`, /^The photo could not be read this time/);
    // Without any snapshot or data the answer is still complete.
    const bare = localCoachReply({ prompt: 'hey', now: SAT_9AM });
    assert.match(bare, /^Champion, it is 9:00 AM on a Saturday morning\./);
  });
});

// ---------------------------------------------------------------------------
// Scripts
// ---------------------------------------------------------------------------

describe('v10 fallback sites — script library', () => {
  it('writes a script in the shape the library and the player already read', () => {
    const data = createEmptyData('Ari') as CoreData;
    const script = localScript('motivation', 'A 5-minute morning fire-up for a day I want to skip', data, 'Ari', SAT_9AM);
    assert.equal(script.kind, 'motivation');
    assert.equal(script.source, 'ai');
    assert.equal(script.title, 'A 5-minute morning fire-up for a day I want to skip');
    assert.ok(script.text.length > 40);
    assert.ok(Array.isArray(script.sections) && script.sections.length >= 4, 'one spoken part per line');
    assert.deepEqual(script.sections!.map((s) => s.text), script.text.split('\n').map((l) => l.trim()).filter(Boolean));
    assert.ok(script.sections!.every((s) => s.text && s.pauseAfterSec === 1.5));
    assert.equal(script.durationMin, Math.max(1, Math.round(script.text.split(/\s+/).length / 140)));
    assert.doesNotMatch(script.text, /undefined|NaN/);
  });

  it('keeps a long brief readable as a title and never returns an empty part', () => {
    const data = createEmptyData('Ari') as CoreData;
    const script = localScript('night', 'x'.repeat(200), data, 'Ari', SAT_9AM);
    assert.equal(script.title.length, 60);
    assert.ok(script.sections!.every((s) => s.text.trim().length > 0));
  });
});

// ---------------------------------------------------------------------------
// Day planner
// ---------------------------------------------------------------------------

describe('v10 fallback sites — day planner', () => {
  const habit = { id: 'h1', title: 'Read 10 pages', type: 'count', target: 10, frequency: 'daily' };
  const task = { id: 't1', title: 'Write the report', completed: false, priority: 'High', category: 'Goal' };

  it('proposes schedule items the Apply step accepts, between now and bedtime, sorted, with unique times', () => {
    const items = localDayPlan(createEmptyData('Ari') as CoreData, SAT_9AM);
    assert.ok(items.length >= 4, `expected a plan, got ${items.length}`);
    for (const item of items) {
      assert.match(item.time, PLAN_TIME, `${item.time} is an HH:MM the planner applies`);
      assert.ok(item.title.trim().length > 0);
      assert.ok(PLAN_CATEGORIES.includes(item.category), `${item.category} is a planner category`);
      const minutes = Number(item.time.slice(0, 2)) * 60 + Number(item.time.slice(3));
      assert.ok(minutes >= 9 * 60 + 5, `${item.time} is not in the past`);
      assert.ok(minutes < 22 * 60 + 30 - 15, `${item.time} is not inside the wind-down`);
    }
    assert.deepEqual(items.map((i) => i.time), [...items.map((i) => i.time)].sort(), 'sorted by time');
    assert.equal(new Set(items.map((i) => i.time)).size, items.length, 'no two items at the same minute');
    assert.ok(items.some((i) => i.category === 'Water'), 'water checkpoints for the remaining goal');
    assert.ok(items.some((i) => i.category === 'Sleep'), 'the wind-down before bedtime');
    assert.ok(items.some((i) => i.category === 'Activity'), 'a movement break when nothing was trained');
    // A cold morning: the 9:00 checkpoint is already past, the rest of the day is covered.
    assert.deepEqual(items.map((i) => i.time), ['11:30', '14:00', '16:00', '16:30', '19:00', '21:30']);
  });

  it('puts the first open habit and the first open task on the schedule', () => {
    const data = createEmptyData('Ari') as CoreData;
    data.habits = [habit] as never;
    data.tasks = [task] as never;
    const items = localDayPlan(data, SAT_9AM);
    assert.deepEqual(items.find((i) => i.category === 'General'), { time: '09:15', title: 'Read 10 pages', category: 'General', aiNote: 'The smallest open habit first — two minutes, then tick it.' });
    const focus = items.find((i) => i.category === 'Focus');
    assert.equal(focus?.title, 'Focus block: Write the report');
    assert.equal(focus?.time, '09:45');
    // The habit done for today is not scheduled again.
    data.habitLogs = { [TODAY]: { h1: 10 } };
    assert.equal(localDayPlan(data, SAT_9AM).some((i) => i.title === 'Read 10 pages'), false);
    // Neither is a task that is already completed.
    data.tasks = [{ ...task, completed: true }] as never;
    assert.equal(localDayPlan(data, SAT_9AM).some((i) => i.category === 'Focus'), false);
  });

  it('stops nagging about water once the goal is met and never repeats an existing reminder', () => {
    const data = createEmptyData('Ari') as CoreData;
    data.dailyLogs = { [TODAY]: { ...data.dailyLogs[TODAY], waterMl: 2500 } };
    assert.equal(localDayPlan(data, SAT_9AM).some((i) => i.category === 'Water'), false);
    data.dailyLogs = {};
    data.reminders = [{ id: 'r1', title: 'Drink a glass of water', time: '11:00', category: 'Water', enabled: true, intervalMinutes: 0 }] as never;
    assert.equal(localDayPlan(data, SAT_9AM).some((i) => i.title === 'Drink a glass of water'), false);
  });

  it('has nothing to schedule late at night — the honest answer, not a plan in the sleep window', () => {
    assert.deepEqual(localDayPlan(createEmptyData('Ari') as CoreData, new Date(2027, 0, 2, 22, 0)), []);
    assert.deepEqual(localDayPlan(createEmptyData('Ari') as CoreData, new Date(2027, 0, 2, 23, 30)), []);
  });
});

// ---------------------------------------------------------------------------
// Check-in
// ---------------------------------------------------------------------------

describe('v10 fallback sites — check-in', () => {
  it('answers in the four fields the card reads, with the verdict the ledger expects', () => {
    const bad = localCheckIn('Scrolling');
    assert.deepEqual(bad, { verdict: 'bad', category: 'other', reply: 'Noted. Close it now and give the next 10 minutes to something real.', nudge: 'Pick one task and start it now.' });
    const neutral = localCheckIn('Working / studying');
    assert.equal(neutral.verdict, 'neutral');
    assert.equal(neutral.nudge, null);
    assert.ok(neutral.reply.length > 0);
  });
});

// ---------------------------------------------------------------------------
// Photo captures (Capture sheet, challenge day photo) and the meal photo
// ---------------------------------------------------------------------------

describe('v10 fallback sites — photo answers', () => {
  it('keeps the user\'s note as the description and claims nothing about a photo nobody judged', () => {
    const kept = localCapture('  First morning run in weeks  ');
    assert.equal(kept.caption, 'First morning run in weeks');
    assert.equal(localCapture('').caption, '');
    for (const key of ['verified', 'score', 'verdict', 'coachComment']) assert.equal(key in kept, false, `${key} stays unset`);
    assert.deepEqual(localChallengePhoto(3, 'No sugar'), { caption: 'Day 3 photo — No sugar' });
  });

  it('parses a meal note tolerantly and invents no numbers', () => {
    const read = localMealScan('2 scoops whey in milk, 320 kcal, 40g protein, 12g carbs, 8g fat', 'Snack');
    assert.equal(read.dishName, '2 scoops whey in milk, 320 kcal, 40g protein, 12g carbs, 8g fat');
    assert.deepEqual([read.calories, read.proteinGrams, read.carbsGrams, read.fatGrams], [320, 40, 12, 8]);
    assert.match(read.summary, /Read from your note/);
    const blank = localMealScan('', 'Lunch');
    assert.deepEqual([blank.calories, blank.proteinGrams, blank.carbsGrams, blank.fatGrams], [0, 0, 0, 0]);
    assert.equal(blank.dishName, 'Lunch — add the macros');
    assert.match(blank.summary, /could not be analysed/);
    assert.equal(localMealScan('double chicken', 'Lunch').calories, 0);
  });
});

// ---------------------------------------------------------------------------
// Weekly review
// ---------------------------------------------------------------------------

describe('v10 fallback sites — weekly review', () => {
  const emptyWeek: WeeklyAssessment = {
    weekKey: '2027-W53', days: [], loggedDays: 0, avgScore: 0, bestScore: 0, scoreByDay: [], habitChecks: 0, habitDone: 0, habitCompletion: 0, habits: [],
    checkinDays: 0, waterAvgMl: 0, workoutMinutes: 0, focusMinutes: 0, pagesRead: 0, sleepAvgHours: 0, stakesKept: 0, stakesBroke: 0, auditsDone: 0, focusHours: [], fastingAdherence: 0,
  };

  it('writes the review the journal saves — never an empty summary', () => {
    const review = localWeeklyReview(emptyWeek, 'Ari');
    assert.equal(review.title, 'Weekly review');
    assert.match(review.summary!, /^Ari, 0 of 7 days logged, habits at 0%, average score 0\. Nothing was logged this week/);
    assert.deepEqual(review.wins, ['The week was reviewed — that is where every streak starts']);
    assert.deepEqual(review.misses, ['7 days not logged']);
    assert.equal(review.plan!.length, 3);
    assert.equal(localWeeklyReview(emptyWeek, '').summary!.startsWith('Champion,'), true, 'a name is always spoken');
  });

  it('reads the week\'s own numbers into wins, misses and a plan', () => {
    const week: WeeklyAssessment = {
      ...emptyWeek,
      loggedDays: 5, avgScore: 71.5, bestScore: 88, habitCompletion: 0.75, habitChecks: 14, habitDone: 10.5,
      habits: [{ id: 'a', title: 'Read 10 pages', done: 7, total: 7, ratio: 1 }, { id: 'b', title: 'Push-ups', done: 3, total: 7, ratio: 3 / 7 }],
      workoutMinutes: 120, focusMinutes: 300, waterAvgMl: 1200, stakesKept: 2, stakesBroke: 1, sleepAvgHours: 6.2,
    };
    const review = localWeeklyReview(week, 'Ari', 2500);
    assert.match(review.summary!, /habits at 75%/);
    assert.ok(review.wins!.includes('"Read 10 pages" kept 7/7 days'));
    assert.ok(review.wins!.includes('2 stakes kept'));
    assert.ok(review.misses!.includes('"Push-ups" missed 4 of 7 days'));
    assert.ok(review.misses!.includes('2 days not logged'));
    assert.ok(review.misses!.includes('1 stake broke'));
    assert.ok(review.misses!.includes('water averaged only 1,200 ml a day'));
    assert.ok(review.misses!.includes('sleep averaged 6.2h a night'));
    assert.equal(review.plan![0], 'Do "Push-ups" first every day this week — it is the habit holding the rest back.');
    // A week with nothing to fix says so instead of inventing a miss.
    const clean = localWeeklyReview({ ...week, loggedDays: 7, waterAvgMl: 2600, sleepAvgHours: 7.5, stakesBroke: 0, habits: week.habits.map((h) => ({ ...h, done: 7, ratio: 1 })) }, 'Ari', 2500);
    assert.deepEqual(clean.misses, []);
    assert.match(clean.summary!, /Nothing slipped that the logs can see/);
  });
});

// ---------------------------------------------------------------------------
// Quit plan review
// ---------------------------------------------------------------------------

describe('v10 fallback sites — quit plan review', () => {
  const habit: QuitHabit = {
    id: 'q1', title: 'Vaping', category: 'Other', startedAt: '2026-12-23T08:00:00.000Z', dailyCost: 3, dailyMinutesWasted: 40,
    cravingsDefeated: 7, resets: 1, why: 'I want my lungs back.', replacement: 'Chew gum',
  } as QuitHabit;
  const at = new Date('2027-01-02T08:00:00.000Z');

  it('answers in the five fields the card reads, from the quit clock and the logged triggers', () => {
    const data = createEmptyData('Ari') as CoreData;
    data.triggers = [
      { id: 'g1', timestamp: '', hour: 23, reason: 'Late Night', note: '', kind: 'urge' },
      { id: 'g2', timestamp: '', hour: 9, reason: 'Stressed', note: '', kind: 'urge' },
    ] as TriggerLog[];
    const review = localQuitReview(habit, data, at);
    assert.match(review.summary, /^10 days clean, 7 urges beaten, 1 restart\. Your logged urges cluster around 23:00, 09:00/);
    assert.deepEqual(review.riskTimes, ['23:00–00:00', '09:00–10:00']);
    assert.equal(review.advice.length, 3);
    assert.match(review.advice[0], /Plan the 23:00 hour in advance/);
    assert.equal(review.protocol.length, 5);
    assert.equal(review.protocol[4], 'Start the replacement: Chew gum');
    assert.equal(review.commitment, 'I stay free of Vaping today because I want my lungs back.');
    // The plan the user already wrote is kept as it is.
    assert.deepEqual(localQuitReview({ ...habit, protocol: ['Step one', 'Step two'], commitment: 'My own line' }, data, at).protocol, ['Step one', 'Step two']);
    assert.equal(localQuitReview({ ...habit, protocol: ['Step one'], commitment: 'My own line' }, data, at).commitment, 'My own line');
  });

  it('is honest when no urge was ever logged', () => {
    const review = localQuitReview({ ...habit, resets: 0, why: '', replacement: '' }, createEmptyData('Ari') as CoreData, at);
    assert.deepEqual(review.riskTimes, []);
    assert.match(review.summary, /No urge pattern yet/);
    assert.match(review.commitment, /because I want the life I am building\.$/);
    assert.ok(review.protocol.every((step) => step.length > 0));
  });
});

// ---------------------------------------------------------------------------
// Workout plan
// ---------------------------------------------------------------------------

describe('v10 fallback sites — workout plan', () => {
  const ids = EXERCISES.map((e) => e.id);
  const goals: WorkoutGoal[] = ['strength', 'fatloss', 'flexibility', 'endurance'];
  const levels: WorkoutLevel[] = ['beginner', 'intermediate', 'advanced'];
  const trainingDays = { beginner: 3, intermediate: 4, advanced: 5 } as const;

  it('builds a plan the existing validator accepts, for every goal and level', () => {
    for (const goal of goals) {
      for (const level of levels) {
        const raw = localWorkoutPlan(goal, level);
        const plan = validateWorkoutPlan(raw, ids, goal, level);
        assert.ok(plan, `${goal}/${level}: a valid plan`);
        const days = Object.values(plan!.days).filter(Boolean);
        assert.equal(days.length, trainingDays[level], `${goal}/${level}: ${trainingDays[level]} training days`);
        assert.equal(Object.keys(plan!.days).length, 7);
        assert.equal(plan!.goal, goal);
        assert.equal(plan!.level, level);
        assert.ok(plan!.notes && plan!.notes.length > 0);
        for (const day of days) {
          assert.ok(day!.exerciseIds.length >= 1);
          assert.ok(day!.exerciseIds.every((id) => ids.includes(id as never)), `${goal}/${level}: only exercises this app can run`);
          const units = new Set(day!.exerciseIds.map((id) => EXERCISES.find((e) => e.id === id)!.unit));
          assert.equal(units.size, 1, `${goal}/${level}: one kind of unit per day, so one reps number is honest`);
          assert.ok(day!.sets >= 1 && day!.reps >= 1);
        }
      }
    }
  });

  it('never hands a beginner an intermediate exercise, and gives an advanced level more work', () => {
    const beginner = localWorkoutPlan('strength', 'beginner');
    for (const day of Object.values(beginner.days).filter(Boolean)) {
      for (const id of day!.exerciseIds) assert.notEqual(EXERCISES.find((e) => e.id === id)!.difficulty, 'Intermediate');
    }
    const advanced = localWorkoutPlan('strength', 'advanced');
    assert.ok(advanced.days['2'] && advanced.days['6'], 'a fifth day for the advanced level');
    assert.ok((advanced.days['1']!.reps as number) > (beginner.days['1']!.reps as number));
    assert.ok((advanced.days['1']!.sets as number) > (beginner.days['1']!.sets as number));
  });
});
