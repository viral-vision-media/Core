/**
 * v3 unit tests — pure logic only (no network, no AI keys).
 * Run: npm test
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type {
  ActivitySample,
  CoreData,
  FocusSession,
  Habit,
  Reward,
  Stake,
} from '../src/types/core';
import { createEmptyData, createSeedData } from '../src/data/seed';
import { emptyDailyMetrics, getLastNDays, toDateKey } from '../src/utils/date';
import { normalizeCoreData } from '../src/store/useCoreStore';
import {
  STRICTNESS_ORDER,
  alarmGainFor,
  alarmHardUnlock,
  auditsPerDay,
  effectiveCheckinMinutes,
  effectiveFrictionSeconds,
  strictnessProfile,
  toneInstruction,
  windDownMinutes,
} from '../src/utils/strictness';
import { NAP_PRESETS, formatDebt, recommendedNap, sleepDebt } from '../src/utils/sleepDebt';
import { fastAdherence, fastingStatus } from '../src/utils/fasting';
import { rewardProgress } from '../src/utils/rewards';
import { bucketKind, buildDayTimeline, focusHourStats, kindForActivity, timelineToText } from '../src/utils/timeline';
import { AUDIT_TOPICS, auditSlots, auditTopic, auditsToText, dueAuditIndex } from '../src/utils/audits';
import { memoryToPrompt, memoryToText, sortMemory } from '../src/utils/agentMemory';
import { buildDataExport, csvEscape, toCsv } from '../src/utils/csv';
import { validateWorkoutPlan, todaySession } from '../src/utils/workoutPlan';
import { HEAT_EXTRA_ML, proteinGoalFor, waterGoalFor } from '../src/utils/smartTargets';
import { STARTER_PACKS, getStarterPack, mergeStarterPack } from '../src/utils/starterPacks';
import { buildSearchIndex, searchItems } from '../src/utils/searchIndex';
import { assessmentToText, isoWeekKey, weeklyAssessment } from '../src/utils/weekly';
import { SNAPSHOT_KEEP, pruneKeys } from '../src/utils/snapshots';
import { daysOfMonth, monthKeyOf, monthReport, previousMonthKey } from '../src/utils/reportData';
import { derivePin, isValidPinFormat } from '../src/utils/appLock';

function at(hhmm: string, day = 15): Date {
  const [h, m] = hhmm.split(':').map(Number);
  // 2026-12-15 is a Tuesday — outside every sleep window used below.
  return new Date(2026, 11, day, h, m, 0, 0);
}

function habit(overrides: Partial<Habit> = {}): Habit {
  return { id: 'h1', title: 'Read', category: 'Growth', type: 'boolean', target: 1, unit: 'time', createdAt: '2026-12-01T00:00:00.000Z', ...overrides };
}

// ---------------------------------------------------------------------------
// strictness
// ---------------------------------------------------------------------------
describe('v3 strictness levels', () => {
  it('orders the four levels from Relaxed to Extreme', () => {
    assert.deepEqual(STRICTNESS_ORDER, ['relaxed', 'normal', 'hard', 'extreme']);
    assert.equal(strictnessProfile(undefined).level, 'normal');
    assert.equal(strictnessProfile('extreme' as never).frictionSeconds, 90);
  });

  it('harder levels mean more friction, fewer snoozes, more audits', () => {
    const friction = STRICTNESS_ORDER.map((l) => strictnessProfile(l).frictionSeconds);
    const audits = STRICTNESS_ORDER.map((l) => strictnessProfile(l).auditsPerDay);
    const checkins = STRICTNESS_ORDER.map((l) => strictnessProfile(l).checkinMinutes);
    assert.deepEqual(friction, [0, 15, 45, 90]);
    assert.deepEqual(audits, [0, 0, 2, 3]);
    assert.deepEqual(checkins, [180, 90, 45, 30]);
    assert.equal(strictnessProfile('hard').snoozeAllowed, false);
    assert.equal(strictnessProfile('normal').snoozeAllowed, true);
  });

  it('keeps the own friction setting on Relaxed and never goes below the level otherwise', () => {
    assert.equal(effectiveFrictionSeconds({ strictness: 'relaxed', frictionDelaySeconds: 30 }), 30);
    assert.equal(effectiveFrictionSeconds({ strictness: 'hard', frictionDelaySeconds: 10 }), 45);
    assert.equal(effectiveFrictionSeconds({ strictness: 'hard', frictionDelaySeconds: 120 }), 120);
  });

  it("uses the level's check-in cadence until the user changes the default", () => {
    assert.equal(effectiveCheckinMinutes({ strictness: 'extreme', activityCheckinMinutes: 90 }), 30);
    assert.equal(effectiveCheckinMinutes({ strictness: 'extreme', activityCheckinMinutes: 120 }), 120);
    assert.equal(effectiveCheckinMinutes({ strictness: 'relaxed' }), 180);
  });

  it('audits follow the toggle, then default on for Hard / Extreme', () => {
    assert.equal(auditsPerDay({ strictness: 'hard' }), 2);
    assert.equal(auditsPerDay({ strictness: 'hard', surpriseAudits: false }), 0);
    assert.equal(auditsPerDay({ strictness: 'normal' }), 0);
    assert.equal(auditsPerDay({ strictness: 'normal', surpriseAudits: true }), 0);
    assert.equal(auditsPerDay({ strictness: 'extreme' }), 3);
  });

  it('alarm gain is multiplied and clamped to the audio engine range', () => {
    assert.equal(alarmGainFor({ strictness: 'normal' }, 2.4), 2.4);
    assert.equal(alarmGainFor({ strictness: 'extreme' }, 2.4), 2.8);
    assert.ok(alarmGainFor({ strictness: 'relaxed' }, 2.4) < 2.4);
    assert.equal(alarmHardUnlock({ strictness: 'hard' }, { hardUnlock: false }), true);
    assert.equal(alarmHardUnlock({ strictness: 'normal' }, { hardUnlock: false }), false);
    assert.ok(windDownMinutes({ strictness: 'extreme' }) > windDownMinutes({ strictness: 'relaxed' }));
    assert.match(toneInstruction('extreme'), /drill/i);
    assert.match(toneInstruction('relaxed'), /gentle/i);
  });
});

// ---------------------------------------------------------------------------
// sleep debt + naps
// ---------------------------------------------------------------------------
describe('v3 sleep debt and naps', () => {
  it('sums the deficit over logged days only', () => {
    const today = '2026-12-15';
    const logs: CoreData['dailyLogs'] = {};
    // three nights of 6h against an 8h goal → 2h deficit each
    for (const key of getLastNDays(today, 14).slice(0, 3)) logs[key] = { ...emptyDailyMetrics(),sleepHours: 6 };
    const debt = sleepDebt(logs, 8, today, 14);
    assert.equal(debt.loggedDays, 3);
    assert.equal(debt.goalMinutes, 480);
    assert.equal(debt.avgMinutes, 360);
    assert.equal(debt.debtMinutes, -360);
    assert.equal(debt.days.length, 14);
  });

  it('reports zero debt when nothing is logged', () => {
    const debt = sleepDebt({}, 8, '2026-12-15');
    assert.equal(debt.loggedDays, 0);
    assert.equal(debt.debtMinutes, 0);
  });

  it('formats debt in hours and minutes', () => {
    assert.equal(formatDebt(-200), '3h 20m behind');
    assert.equal(formatDebt(60), '1h ahead');
    assert.equal(formatDebt(0), 'Even with the goal');
  });

  it('recommends a full cycle only with a long stretch before bed', () => {
    assert.equal(NAP_PRESETS.map((n) => n.minutes).join(','), '20,90');
    assert.equal(recommendedNap(at('13:00'), '22:00').minutes, 90); // 9h until bed
    assert.equal(recommendedNap(at('20:00'), '22:00').minutes, 20); // 2h until bed
  });
});

// ---------------------------------------------------------------------------
// fasting
// ---------------------------------------------------------------------------
describe('v3 fasting window', () => {
  const state = { enabled: true, windowStart: '12:00', windowEnd: '20:00', targetHours: 16 };

  it('is fasting before the eating window opens', () => {
    const s = fastingStatus(state, at('10:00'));
    assert.equal(s.phase, 'fasting');
    assert.equal(s.minutesLeft, 120);
    assert.equal(s.minutesInPhase, 14 * 60);
    assert.equal(s.fastHours, 16);
  });

  it('is eating inside the window and counts down to its end', () => {
    const s = fastingStatus(state, at('15:30'));
    assert.equal(s.phase, 'eating');
    assert.equal(s.minutesLeft, 270);
    assert.equal(s.minutesInPhase, 210);
  });

  it('handles an overnight eating window (20:00 → 12:00)', () => {
    const overnight = { ...state, windowStart: '20:00', windowEnd: '12:00' };
    assert.equal(fastingStatus(overnight, at('23:00')).phase, 'eating');
    assert.equal(fastingStatus(overnight, at('05:00')).phase, 'eating');
    assert.equal(fastingStatus(overnight, at('13:00')).phase, 'fasting');
    assert.equal(fastingStatus(overnight, at('13:00')).minutesLeft, 7 * 60);
    assert.equal(fastingStatus(overnight, at('13:00')).fastHours, 8);
  });

  it('treats a disabled tracker as a full-day fast window', () => {
    const s = fastingStatus({ ...state, enabled: false }, at('10:00'));
    assert.equal(s.phase, 'fasting');
    assert.equal(s.fastHours, 16);
  });

  it('counts days that met the target', () => {
    const today = '2026-12-15';
    const logs = { '2026-12-14': { hours: 16, endedAt: '' }, '2026-12-13': { hours: 12, endedAt: '' }, '2026-12-12': { hours: 18, endedAt: '' } };
    const share = fastAdherence(logs, 16, today, 7);
    assert.ok(Math.abs(share - 2 / 7) < 1e-9);
  });
});

// ---------------------------------------------------------------------------
// rewards
// ---------------------------------------------------------------------------
describe('v3 rewards', () => {
  const today = '2026-12-15';
  const base = createEmptyData('Tester');
  const data: CoreData = {
    ...base,
    habits: [habit()],
    habitLogs: { '2026-12-15': { h1: 1 }, '2026-12-14': { h1: 1 }, '2026-12-13': { h1: 1 }, '2026-12-11': { h1: 1 } },
    activitySamples: [
      { id: 'a', at: '2026-12-15T09:00:00.000Z', date: '2026-12-15', hour: 9, activity: 'Studying', verdict: 'good', source: 'user' },
      { id: 'b', at: '2026-12-14T09:00:00.000Z', date: '2026-12-14', hour: 9, activity: 'Phone', verdict: 'bad', source: 'user' },
    ] as ActivitySample[],
  };
  const now = at('12:00');

  it('unlocks a streak reward at the target streak', () => {
    const r: Reward = { id: 'r1', title: 'Cinema', requirementType: 'streak', requirementValue: 3, claimed: false, createdAt: '' };
    const p = rewardProgress(r, data, now);
    assert.equal(p.current, 3);
    assert.equal(p.unlocked, true);
    assert.equal(rewardProgress({ ...r, requirementValue: 7 }, data, now).unlocked, false);
  });

  it('scores by today\'s discipline score and check-ins by distinct days', () => {
    const score: Reward = { id: 'r2', title: 'x', requirementType: 'score', requirementValue: 1000, claimed: false, createdAt: '' };
    assert.ok(rewardProgress(score, data, now).current > 0);
    const checkins: Reward = { id: 'r3', title: 'x', requirementType: 'checkins', requirementValue: 2, claimed: false, createdAt: '' };
    assert.equal(rewardProgress(checkins, data, now).current, 2);
    assert.equal(rewardProgress(checkins, data, now).unlocked, true);
  });
});

// ---------------------------------------------------------------------------
// 24 h timeline + focus hours
// ---------------------------------------------------------------------------
describe('v3 24 h time-use timeline', () => {
  it('classifies activity labels', () => {
    assert.equal(kindForActivity('Scrolling reels'), 'phone');
    assert.equal(kindForActivity('Deep study'), 'study');
    assert.equal(kindForActivity('Napping'), 'sleep');
    assert.equal(kindForActivity('Lunch'), 'meal');
    assert.equal(kindForActivity('Push-ups'), 'workout');
    assert.equal(kindForActivity('Nothing in particular'), 'other');
  });

  it('fills hourly buckets from check-ins, focus sessions and sleep', () => {
    const samples: ActivitySample[] = [
      { id: '1', at: new Date(2026, 11, 15, 9, 0).toISOString(), date: '2026-12-15', hour: 9, activity: 'Studying', verdict: 'good', source: 'user' },
      { id: '2', at: new Date(2026, 11, 15, 9, 20).toISOString(), date: '2026-12-15', hour: 9, activity: 'Scrolling', verdict: 'bad', source: 'user' },
    ];
    const focus: FocusSession[] = [{ id: 'f', date: '2026-12-15', minutes: 40, mode: 'Focus', taskTitle: 'Math', completedAt: new Date(2026, 11, 15, 11, 30).toISOString() }];
    const buckets = buildDayTimeline({ samples, focusSessions: focus, sleepHours: 7, wakeTime: '06:00', now: at('12:00') });
    const h9 = buckets[9];
    assert.equal(h9.minutes.study, 20);
    assert.equal(h9.minutes.phone, 40); // last check-in covers its 45 min tail → 9:20–10:05
    assert.equal(bucketKind(h9), 'phone');
    // 10:50 → 11:30 focus spans hours 10 and 11
    assert.equal(buckets[10].minutes.focus, 10);
    assert.equal(buckets[11].minutes.focus, 30);
    // 7h of sleep ending at 06:00 covers 23:00–06:00 → 6 of the 7 hours land on today's strip
    assert.equal(buckets[5].minutes.sleep, 60);
    assert.equal(buckets[0].minutes.sleep, 60);
    assert.equal(buckets[8].total, 0);
  });

  it('renders compact runs for the AI', () => {
    const text = timelineToText(buildDayTimeline({ sleepHours: 8, wakeTime: '07:00', now: at('12:00') }), {});
    assert.match(text, /00:00–07:00 sleep/);
    assert.equal(timelineToText([], {}), 'Time use today: nothing recorded yet.');
    assert.match(timelineToText([], { 'com.x': 80 }), /80 min/);
  });

  it('finds the hours with the most focused minutes', () => {
    const sessions: FocusSession[] = [
      { id: '1', date: '2026-12-15', minutes: 25, mode: 'Focus', taskTitle: '', completedAt: new Date(2026, 11, 15, 21, 30).toISOString() },
      { id: '2', date: '2026-12-15', minutes: 50, mode: 'Deep', taskTitle: '', completedAt: new Date(2026, 11, 15, 9, 10).toISOString() },
      { id: '3', date: '2026-12-15', minutes: 30, mode: 'Short Break', taskTitle: '', completedAt: new Date(2026, 11, 15, 10, 10).toISOString() },
    ];
    const stats = focusHourStats(sessions, '2026-12-15', 30);
    assert.deepEqual(stats.map((s) => s.hour), [9, 21]);
    assert.equal(stats[0].minutes, 50);
  });
});

// ---------------------------------------------------------------------------
// surprise audits
// ---------------------------------------------------------------------------
describe('v3 surprise audits', () => {
  it('derives the same slots for a date, sorted and inside 09:00–21:00', () => {
    const a = auditSlots('2026-12-15', 3);
    assert.deepEqual(a, auditSlots('2026-12-15', 3));
    assert.equal(a.length, 3);
    assert.deepEqual([...a].sort((x, y) => x - y), a);
    for (const m of a) assert.ok(m >= 9 * 60 && m < 21 * 60 + 70);
    assert.notDeepEqual(a, auditSlots('2026-12-16', 3));
    assert.deepEqual(auditSlots('2026-12-15', 0), []);
  });

  it('reports the audit currently due and stops after all are done', () => {
    const slots = [10 * 60, 15 * 60];
    assert.equal(dueAuditIndex(at('09:30'), slots, 0), -1);
    assert.equal(dueAuditIndex(at('10:05'), slots, 0), 0);
    assert.equal(dueAuditIndex(at('16:00'), slots, 1), 1);
    assert.equal(dueAuditIndex(at('16:00'), slots, 2), -1);
  });

  it('picks a stable topic and describes the day', () => {
    assert.equal(auditTopic('2026-12-15', 1).title, auditTopic('2026-12-15', 1).title);
    assert.ok(AUDIT_TOPICS.includes(auditTopic('2026-12-15', 2)));
    assert.match(auditsToText(at('10:00'), 2, 0), /2 of 2 left/);
    assert.equal(auditsToText(at('10:00'), 0, 0), 'Surprise audits: off.');
  });
});

// ---------------------------------------------------------------------------
// agent memory
// ---------------------------------------------------------------------------
describe('v3 agent memory', () => {
  const entries = [
    { id: '1', fact: 'Lifts at 6am', category: 'routine' as const, createdAt: '2026-12-10T00:00:00.000Z', source: 'ai' as const, importance: 80 },
    { id: '2', fact: 'Wants to read 30 books', category: 'goal' as const, createdAt: '2026-12-12T00:00:00.000Z', source: 'user' as const, importance: 40 },
    { id: '3', fact: 'Low importance note', category: 'other' as const, createdAt: '2026-12-13T00:00:00.000Z', source: 'ai' as const, importance: 10 },
  ];

  it('sorts by importance then recency', () => {
    assert.deepEqual(sortMemory(entries).map((e) => e.id), ['1', '2', '3']);
  });

  it('formats a bounded prompt block', () => {
    const text = memoryToText(entries, 2);
    assert.match(text, /- \[Routine\] Lifts at 6am/);
    assert.match(text, /- \[Goal\] Wants to read 30 books/);
    assert.doesNotMatch(text, /Low importance/);
    assert.match(memoryToPrompt(entries), /What you know about the user/);
    assert.equal(memoryToPrompt([]), '');
    assert.equal(memoryToPrompt(undefined), '');
  });
});

// ---------------------------------------------------------------------------
// csv export
// ---------------------------------------------------------------------------
describe('v3 csv export', () => {
  it('escapes separators, quotes and new lines', () => {
    assert.equal(csvEscape('plain'), 'plain');
    assert.equal(csvEscape('a,b'), '"a,b"');
    assert.equal(csvEscape('say "hi"'), '"say ""hi"""');
    assert.equal(csvEscape('line\nbreak'), '"line\nbreak"');
    assert.equal(csvEscape(null), '');
    assert.equal(toCsv([['a', 'b'], [1, 'x,y']]), 'a,b\r\n1,"x,y"');
  });

  it('exports the main datasets in long format', () => {
    const data = createEmptyData('Tester');
    data.dailyLogs['2026-12-15'] = { ...emptyDailyMetrics(), waterMl: 1500, sleepHours: 7, pagesRead: 12 };
    data.fastLogs = { '2026-12-15': { hours: 16, endedAt: '' } };
    const csv = buildDataExport(data, '2026-12-15');
    const first = csv.split('\r\n')[0];
    assert.equal(first, 'dataset,date,key,value');
    assert.match(csv, /water_ml,2026-12-15,water,1500/);
    assert.match(csv, /sleep_hours,2026-12-15,sleep,7/);
    assert.match(csv, /pages_read,2026-12-15,pages,12/);
    assert.match(csv, /fast_hours,2026-12-15,fast,16/);
  });
});

// ---------------------------------------------------------------------------
// workout plan validation
// ---------------------------------------------------------------------------
describe('v3 AI workout plan validation', () => {
  const known = ['pushups', 'squats', 'plank'];

  it('accepts a sane plan, drops unknown exercises and clamps numbers', () => {
    const plan = validateWorkoutPlan(
      {
        days: {
          1: { title: 'Push', exerciseIds: ['pushups', ' made-up'], sets: 99, reps: 0.4 },
          3: { title: '', exerciseIds: ['squats', 'plank'], sets: 3, reps: 12 },
          5: { title: 'Nothing', exerciseIds: ['ghost'] },
        },
      },
      known,
      'strength',
      'beginner'
    );
    assert.ok(plan);
    assert.equal(Object.keys(plan!.days).length, 7);
    assert.deepEqual(plan!.days['1'], { title: 'Push', exerciseIds: ['pushups'], sets: 10, reps: 1 });
    assert.equal(plan!.days['3']!.title, 'Day 4');
    assert.equal(plan!.days['5'], null);
    assert.equal(plan!.days['0'], null);
  });

  it('rejects plans with fewer than two training days', () => {
    assert.equal(validateWorkoutPlan({ days: { 1: { exerciseIds: ['pushups'] } } }, known, 'strength', 'beginner'), null);
    assert.equal(validateWorkoutPlan(null, known, 'strength', 'beginner'), null);
    assert.equal(validateWorkoutPlan({ days: [] }, known, 'strength', 'beginner'), null);
  });

  it('returns the session for the current weekday', () => {
    const plan = validateWorkoutPlan({ days: { 2: { exerciseIds: ['pushups'] }, 4: { exerciseIds: ['squats'] } } }, known, 'fatloss', 'advanced');
    assert.equal(todaySession(plan, new Date(2026, 11, 15))!.title, 'Day 3'); // Tuesday
    assert.equal(todaySession(plan, new Date(2026, 11, 16)), null);
    assert.equal(todaySession(null, new Date()), null);
  });
});

// ---------------------------------------------------------------------------
// smart targets
// ---------------------------------------------------------------------------
describe('v3 smart targets', () => {
  it('derives the protein goal from the latest fresh body weight', () => {
    const data = createEmptyData('Tester');
    data.measurements = [
      { id: 'a', date: '2026-12-01', weightKg: 60 },
      { id: 'b', date: '2026-12-10', weightKg: 74.5 },
      { id: 'c', date: '2026-01-05', weightKg: 95 },
    ];
    assert.equal(proteinGoalFor(data, { proteinGoalGrams: 130, proteinByWeight: true }, '2026-12-15'), 130); // 74.5 × 1.8 ≈ 134 → 130
    assert.equal(proteinGoalFor(data, { proteinGoalGrams: 130, proteinByWeight: false }, '2026-12-15'), 130);
    assert.equal(proteinGoalFor(createEmptyData(), { proteinGoalGrams: 130, proteinByWeight: true }, '2026-12-15'), 130);
    data.measurements = [{ id: 'b', date: '2026-12-10', weightKg: 82 }];
    assert.equal(proteinGoalFor(data, { proteinGoalGrams: 130, proteinByWeight: true }, '2026-12-15'), 150); // 82 × 1.8 = 147.6
  });

  it('adds water on hot days only when enabled', () => {
    assert.equal(waterGoalFor({ waterGoalMl: 2500, waterByHeat: true }, 34), 2500 + HEAT_EXTRA_ML);
    assert.equal(waterGoalFor({ waterGoalMl: 2500, waterByHeat: true }, 29.4), 2500);
    assert.equal(waterGoalFor({ waterGoalMl: 2500, waterByHeat: false }, 34), 2500);
    assert.equal(waterGoalFor({ waterGoalMl: 2500 }, null), 2500);
  });
});

// ---------------------------------------------------------------------------
// starter packs
// ---------------------------------------------------------------------------
describe('v3 starter packs', () => {
  it('ships five packs with valid ids', () => {
    assert.equal(STARTER_PACKS.length, 5);
    for (const p of STARTER_PACKS) {
      assert.ok(p.habits.length >= 4, p.key);
      assert.ok(p.reminders.length >= 3, p.key);
      assert.equal(getStarterPack(p.key)?.key, p.key);
      assert.match(p.settings!.wakeTime!, /^\d{2}:\d{2}$/);
    }
  });

  it('merges without duplicates and without removing anything', () => {
    const data = createEmptyData('Tester');
    data.habits = [habit({ title: 'Make the Bed' })];
    const remindersBefore = data.reminders.length;
    const pack = getStarterPack('morning')!;
    const merged = mergeStarterPack(data, pack, at('08:00'));
    assert.equal(merged.habits.length, 1 + pack.habits.length - 1); // 'Make the Bed' already existed
    assert.equal(merged.reminders.length, remindersBefore + pack.reminders.length);
    assert.equal(merged.routines.length, pack.routines.length);
    assert.equal(merged.settings.wakeTime, '05:30');
    assert.equal(merged.settings.trainingSchedule?.length, 1);
    assert.equal(merged.habits[0].id, 'h1');
    // source untouched
    assert.equal(data.habits.length, 1);
    assert.equal(data.settings.wakeTime, createEmptyData('Tester').settings.wakeTime);
    // idempotent
    const again = mergeStarterPack(merged, pack, at('08:00'));
    assert.equal(again.habits.length, merged.habits.length);
    assert.equal(again.reminders.length, merged.reminders.length);
  });

  it('adds the quit habit only for the Quit Phone pack and only once', () => {
    const base = createEmptyData('Tester');
    const quitBefore = base.quitHabits!.length;
    const merged = mergeStarterPack(base, getStarterPack('quitphone')!, at('08:00'));
    assert.equal(merged.quitHabits!.length, quitBefore + 1);
    assert.equal(merged.settings.screenTimeLimitHours, 2);
    assert.equal(mergeStarterPack(merged, getStarterPack('quitphone')!, at('08:00')).quitHabits!.length, quitBefore + 1);
    assert.equal(mergeStarterPack(base, getStarterPack('student')!, at('08:00')).quitHabits!.length, quitBefore);
  });
});

// ---------------------------------------------------------------------------
// command palette index
// ---------------------------------------------------------------------------
describe('v3 command palette index', () => {
  it('indexes pages, actions and user content', () => {
    const data = createEmptyData('Tester');
    data.habits = [habit()];
    data.stakes = [{ id: 's1', rule: 'No sugar', penalty: '10 push-ups', category: 'Health', active: true, misses: 0, createdAt: '' } satisfies Stake];
    const items = buildSearchIndex(data);
    assert.ok(items.some((i) => i.kind === 'page' && i.tab === 'sleep'));
    assert.ok(items.some((i) => i.kind === 'action' && i.action === 'checkin'));
    assert.ok(items.some((i) => i.kind === 'habit' && i.title === 'Read'));
    assert.ok(items.some((i) => i.kind === 'stake' && i.title === 'No sugar'));
  });

  it('requires every token to match and defaults to pages + actions', () => {
    const items = buildSearchIndex(createEmptyData('T'));
    assert.deepEqual(searchItems(items, ''), searchItems(items, '   '));
    assert.ok(searchItems(items, '').every((i) => i.kind === 'page' || i.kind === 'action'));
    assert.deepEqual(searchItems(items, 'sleep').map((i) => i.title), ['Sleep']);
    assert.deepEqual(searchItems(items, 'REview'), searchItems(items, 'review'));
    assert.equal(searchItems(items, 'zzzz-nothing').length, 0);
    assert.equal(searchItems(items, '', 5).length, 5);
  });
});

// ---------------------------------------------------------------------------
// weekly assessment
// ---------------------------------------------------------------------------
describe('v3 weekly assessment', () => {
  it('derives ISO week keys', () => {
    assert.equal(isoWeekKey(new Date(2026, 0, 1)), '2026-W01'); // Thursday
    assert.equal(isoWeekKey(new Date(2025, 11, 29)), '2026-W01'); // Monday of that week
    assert.equal(isoWeekKey(new Date(2026, 11, 31)), '2026-W53');
  });

  it('sums seven days of logs', () => {
    const data = createEmptyData('Tester');
    data.habits = [habit()];
    data.habitLogs = { '2026-12-15': { h1: 1 }, '2026-12-14': { h1: 1 } };
    data.dailyLogs = { '2026-12-15': { ...emptyDailyMetrics(), waterMl: 2000, workoutMinutes: 30 } };
    data.activitySamples = [{ id: 'a', at: '2026-12-15T09:00:00.000Z', date: '2026-12-15', hour: 9, activity: 'Work', verdict: 'good', source: 'user' } as ActivitySample];
    data.stakeLogs = { '2026-12-15': { s: 'kept' } };
    data.audits = { '2026-12-15': 2 };
    const a = weeklyAssessment(data, '2026-12-15');
    assert.equal(a.days.length, 7);
    assert.equal(a.loggedDays, 1);
    assert.equal(a.habitDone, 2);
    assert.equal(a.habitChecks, 7);
    assert.equal(a.waterAvgMl, 2000);
    assert.equal(a.workoutMinutes, 30);
    assert.equal(a.checkinDays, 1);
    assert.equal(a.stakesKept, 1);
    assert.equal(a.auditsDone, 2);
    assert.match(assessmentToText(a), /avg discipline score/);
  });
});

// ---------------------------------------------------------------------------
// snapshots, monthly report, PIN
// ---------------------------------------------------------------------------
describe('v3 snapshots, monthly report and PIN', () => {
  it('prunes only automatic snapshots beyond the keep limit', () => {
    const keys = (start: number) =>
      Array.from({ length: 20 }, (_, i) => ({ key: `2026-11-${String(start + i).padStart(2, '0')}`, date: `2026-11-${String(start + i).padStart(2, '0')}`, savedAt: '', bytes: 0, manual: false }));
    const list = [...keys(1), { key: 'm-1', date: '2026-11-01', savedAt: '', bytes: 0, manual: true }];
    const dropped = pruneKeys(list);
    assert.equal(dropped.length, 20 - SNAPSHOT_KEEP);
    assert.ok(dropped.every((k) => !k.startsWith('m-')));
    assert.ok(dropped.includes('2026-11-01'));
    assert.ok(!dropped.includes('2026-11-07')); // the 14 newest automatic ones survive
  });

  it('builds a calendar-aware monthly report', () => {
    assert.equal(monthKeyOf(new Date(2026, 11, 15)), '2026-12');
    assert.equal(previousMonthKey('2026-12'), '2026-11');
    assert.equal(previousMonthKey('2026-01'), '2025-12');
    assert.equal(daysOfMonth('2026-12', '2026-12-15').length, 15);
    assert.equal(daysOfMonth('2026-11', '2026-12-15').length, 30);
    const data = createEmptyData('Tester');
    data.habits = [habit()];
    data.habitLogs = { '2026-12-15': { h1: 1 } };
    data.dailyLogs = { '2026-12-15': { ...emptyDailyMetrics(), focusMinutes: 60 } };
    const r = monthReport(data, '2026-12', '2026-12-15');
    assert.equal(r.label, 'December 2026');
    assert.equal(r.focusTotalMin, 60);
    assert.equal(r.habitDone, 1);
    assert.equal(r.habits[0].pct, 7); // 1 of 15 days
  });

  it('validates PIN format and derives a salted, deterministic hash', async () => {
    assert.equal(isValidPinFormat('1234'), true);
    assert.equal(isValidPinFormat('12345678'), true);
    assert.equal(isValidPinFormat('12a4'), false);
    assert.equal(isValidPinFormat('123'), false);
    const a = await derivePin('1234', 'abcd', 20);
    assert.equal(a, await derivePin('1234', 'abcd', 20));
    assert.notEqual(a, await derivePin('1235', 'abcd', 20));
    assert.notEqual(a, await derivePin('1234', 'ff00', 20));
  });
});

// ---------------------------------------------------------------------------
// normalisation of v3 fields
// ---------------------------------------------------------------------------
describe('v3 data normalisation', () => {
  it('starts a fresh install un-onboarded at schema version 3', () => {
    const fresh = normalizeCoreData(createSeedData())!;
    assert.equal(fresh.settings.schemaVersion, 3);
    assert.equal(fresh.settings.onboarded, false);
    assert.equal(fresh.settings.strictness, 'normal');
    assert.equal(fresh.stakes!.length, 0);
    assert.equal(fastingOn(fresh).enabled, false);
    assert.equal(fresh.workoutPlan, null);
    assert.equal(fresh.shopping!.length, 0);
  });

  it('treats data saved before v3 as already onboarded', () => {
    const legacy = createEmptyData('Old') as Partial<CoreData> & { settings: Record<string, unknown> };
    delete (legacy.settings as { schemaVersion?: number }).schemaVersion;
    delete (legacy.settings as { onboarded?: boolean }).onboarded;
    delete (legacy.settings as { strictness?: string }).strictness;
    const n = normalizeCoreData(legacy)!;
    assert.equal(n.settings.onboarded, true);
    assert.equal(n.settings.schemaVersion, 3);
    assert.equal(n.settings.strictness, 'normal');
    assert.equal(n.settings.surpriseAudits, false);
  });

  it('turns surprise audits on for a legacy Hard / Extreme user and clamps junk', () => {
    const hard = { ...createEmptyData('H'), settings: { ...createEmptyData('H').settings, strictness: 'hard' } } as CoreData;
    assert.equal(normalizeCoreData(hard)!.settings.surpriseAudits, true);
    const junk = { ...createEmptyData('J'), stakes: 'nope', rewards: [{ title: 'ok' }, { nothing: true }], agentMemory: [{ fact: 'Wakes at 6' }, {}] } as unknown as CoreData;
    delete (junk.settings as { schemaVersion?: number }).schemaVersion;
    delete (junk.settings as { onboarded?: boolean }).onboarded;
    const n = normalizeCoreData(junk)!;
    assert.equal(n.stakes!.length, 0);
    assert.equal(n.rewards!.length, 1);
    assert.equal(n.agentMemory!.length, 1);
    assert.equal(n.settings.onboarded, true); // hand-built object has no schemaVersion → legacy
    assert.equal(toDateKey(new Date(2026, 11, 15)), '2026-12-15');
  });
});

function fastingOn(data: CoreData): { enabled: boolean } {
  return data.fasting as { enabled: boolean };
}
