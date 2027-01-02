/**
 * v10: the avatar engine — the body follows training and food slowly, the face follows the day.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { CoreData, DailyMetrics, WorkoutLogEntry } from '../src/types/core';
import { AVATAR_PRESETS, calorieBalance, computeAvatarState, muscleGroupsFor, morphsForBodyProfile, parseBodyProfile, trainingSummary } from '../src/utils/avatar/engine';
import { selectMorphTracks } from '../src/utils/avatar/renderer';
import { emptyDailyMetrics, toDateKey } from '../src/utils/date';

const dayKey = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const today = toDateKey(new Date());

function base(extra: Partial<CoreData> = {}): CoreData {
  return { settings: { name: 'Ari', wakeTime: '06:00', bedTime: '22:30', waterGoalMl: 3000, calorieGoal: 2200, proteinGoalGrams: 140, sleepGoalHours: 8, screenTimeLimitHours: 3 }, dailyLogs: {}, habitLogs: {}, habits: [], reminders: [], tasks: [], workoutLogs: [], meals: [], ...extra } as unknown as CoreData;
}
const log = (date: string, exerciseId: string, amount: number, sets: number, hoursAgo = 5): WorkoutLogEntry => ({ id: `${exerciseId}-${date}`, date, exerciseId, exerciseName: exerciseId.replace(/_/g, ' '), category: 'Upper', amount, unit: 'reps', sets, calories: 10, timestamp: new Date(Date.now() - hoursAgo * 3600_000).toISOString() });
const noon = 12 * 60;

test('v10 avatar: exercises map to the muscles they train', () => {
  assert.deepEqual(new Set(muscleGroupsFor({ exerciseId: 'pushups', exerciseName: 'Push-Ups' })), new Set(['chest', 'arms']));
  assert.ok(muscleGroupsFor({ exerciseId: 'chinups', exerciseName: 'Chin-Ups' }).includes('back'));
  assert.ok(muscleGroupsFor({ exerciseId: 'squats', exerciseName: 'Squats' }).includes('thighs'));
  assert.ok(muscleGroupsFor({ exerciseId: 'plank', exerciseName: 'Plank' }).includes('abs'));
  assert.ok(muscleGroupsFor({ exerciseId: 'bridges', exerciseName: 'Bridges' }).includes('glutes'));
  assert.ok(muscleGroupsFor({ exerciseId: 'jumping_jacks', exerciseName: 'Jumping Jacks' }).includes('calves'));
  assert.deepEqual(new Set(muscleGroupsFor({ exerciseId: 'dips', exerciseName: 'Dips' })), new Set(['chest', 'arms']));
  assert.ok(muscleGroupsFor({ exerciseId: 'pike_pushups', exerciseName: 'Pike Push-Ups' }).includes('shoulders'));
});

test('v10 avatar: training is counted per muscle over a 30-day window and over all time', () => {
  const logs = [log(dayKey(-3), 'pushups', 20, 5), log(dayKey(-2), 'pushups', 20, 5), log(dayKey(-40), 'squats', 30, 4), log(dayKey(-200), 'pullups', 10, 3)];
  const t = trainingSummary(base({ workoutLogs: logs, dailyLogs: { [dayKey(-1)]: { ...emptyDailyMetrics(), workoutMinutes: 30 } } }), today);
  assert.equal(t.daysInWindow, 3, 'two push-up days + a minutes-only day');
  assert.equal(t.daysAllTime, 5, 'four set-log days plus the minutes-only day');
  assert.equal(t.volume.chest, 200);
  assert.equal(t.volume.thighs, 0, 'the squats are outside the window');
  assert.equal(t.minutes, 30);
  assert.equal(t.lastTrained, dayKey(-1));
});

test('v10 avatar: muscle grows slowly and only where you train', () => {
  // 30 sessions of push-ups in the last 30 days: consistent, but a beginner's bulk.
  const pushOnly = Array.from({ length: 30 }, (_, i) => log(dayKey(-i), i % 2 ? 'pushups' : 'incline_pushups', 20, 5, 6));
  const a = computeAvatarState(base({ workoutLogs: pushOnly }), { today, nowMin: noon, wakeMin: 360, bedMin: 1350 }, null);
  assert.ok(a.morphs.muscle_bulk > 0.3 && a.morphs.muscle_bulk < 0.7, `bulk ${a.morphs.muscle_bulk} after one month`);
  assert.ok((a.morphs.muscle_chest || 0) > 0.5, `chest ${a.morphs.muscle_chest}`);
  assert.equal(a.morphs.muscle_thighs ?? 0, 0, 'legs stay as they are');
  assert.equal(a.morphs.muscle_lower ?? 0, 0);
  assert.ok(a.reasons.some((r) => /Training · 30 sessions/.test(r.label)));
  // A year of training (360 sessions) pushes bulk past 1.
  const year = Array.from({ length: 360 }, (_, i) => log(dayKey(-i), ['pushups', 'squats', 'chinups', 'plank'][i % 4] as string, 20, 5, 6));
  const b = computeAvatarState(base({ workoutLogs: year }), { today, nowMin: noon, wakeMin: 360, bedMin: 1350 }, null);
  assert.ok(b.morphs.muscle_bulk > 1.2, `bulk ${b.morphs.muscle_bulk} after a year`);
  assert.ok(b.morphs.muscle_bulk <= 2);
  assert.ok((b.morphs.muscle_abs || 0) > 0.3);
});

test('v10 avatar: the calorie balance moves fat slowly; weeks without training eat muscle', () => {
  const over = Array.from({ length: 14 }, (_, i) => ({ id: `m${i}`, date: dayKey(-i), type: 'Dinner' as const, description: 'big', calories: 3100, proteinGrams: 90, time: '19:00' }));
  const c = calorieBalance(base({ meals: over }), today);
  assert.equal(c.loggedDays, 14);
  assert.equal(Math.round(c.surplusPerDay), 900);
  const fatState = computeAvatarState(base({ meals: over, workoutLogs: [log(dayKey(-45), 'pushups', 20, 5)] }), { today, nowMin: noon, wakeMin: 360, bedMin: 1350 }, null);
  assert.ok(fatState.fatLevel > 0.4, `fat ${fatState.fatLevel}`);
  assert.ok((fatState.morphs.belly_fat || 0) > 0.4);
  assert.ok(fatState.reasons.some((r) => /over target/.test(r.label)));
  assert.ok((fatState.morphs.muscle_loss || 0) > 0.8, `muscle loss ${fatState.morphs.muscle_loss} after 45 days off`);
  assert.ok(fatState.reasons.some((r) => /No training for 45 days/.test(r.label)));
  const lean = computeAvatarState(base({ meals: over.map((m) => ({ ...m, calories: 1700 })) }), { today, nowMin: noon, wakeMin: 360, bedMin: 1350 }, null);
  assert.ok(lean.fatLevel < fatState.fatLevel - 0.05);
});

test('v10 avatar: the face answers the day — sleep, water, screen, mood, habits', () => {
  const bad = computeAvatarState(
    base({
      dailyLogs: { [today]: { ...emptyDailyMetrics(), sleepHours: 4.5, waterMl: 400, screenTimeHours: 6, mood: 2 } },
      habits: [{ id: 'h', title: 'Read', frequency: 'daily', target: 1 } as never],
      habitLogs: { [today]: {} },
    }),
    { today, nowMin: 20 * 60, wakeMin: 360, bedMin: 1350 },
    null
  );
  assert.ok((bad.morphs.condition_exhausted || 0) > 0.8);
  assert.ok((bad.morphs.eye_bags || 0) > 0.5);
  assert.ok((bad.morphs.condition_dehydrated || 0) > 0.4);
  assert.ok((bad.morphs.posture_slouch || 0) > 0.3);
  assert.ok((bad.morphs.posture_forward_head || 0) > 0.3);
  assert.ok((bad.morphs.emo_sad || 0) > 0.4);
  assert.equal(bad.morphs.emo_happy, undefined, 'never happy and sad at once');
  assert.equal(bad.morphs.posture_confident, undefined);
  assert.equal(bad.skin, 'Tired');
  assert.ok(bad.score < 40, `score ${bad.score}`);

  const good = computeAvatarState(
    base({
      dailyLogs: { [today]: { ...emptyDailyMetrics(), sleepHours: 8, waterMl: 2400, workoutMinutes: 40, dailyChecklist: { makeBed: true, openWindows: true }, mood: 5 } },
      habits: [{ id: 'h', title: 'Read', frequency: 'daily', target: 1 } as never],
      habitLogs: { [today]: { h: 1 } },
      workoutLogs: [log(today, 'pushups', 20, 5, 4)],
    }),
    { today, nowMin: 20 * 60, wakeMin: 360, bedMin: 1350 },
    null
  );
  assert.equal(good.morphs.condition_exhausted, undefined);
  assert.ok((good.morphs.posture_confident || 0) > 0.3);
  assert.ok((good.morphs.emo_happy || 0) > 0.3);
  assert.equal(good.mood, 'happy');
  assert.ok(good.score > 55, `score ${good.score}`);
  // A session in the last 90 minutes reads as effort.
  const training = computeAvatarState(base({ workoutLogs: [log(today, 'squats', 20, 5, 0.5)] }), { today, nowMin: noon, wakeMin: 360, bedMin: 1350 }, null);
  assert.equal(training.mood, 'determined');
  assert.ok((training.morphs.emo_effort || 0) > 0.3);
});

test('v10 avatar: a body profile anchors the body; the photo parser is tolerant', () => {
  const p = parseBodyProfile({ bodyFatPct: 28, muscle: 'high', build: 'broad', belly: 0.7, posture: 'slouched', notes: 'Carries weight in the middle.' }, '2027-01-02T00:00:00.000Z');
  assert.ok(p);
  const m = morphsForBodyProfile(p!);
  assert.ok(m.belly_fat > 0.7 && m.belly_fat <= 1);
  assert.equal(m.shoulders_wider, 0.6);
  assert.equal(m.posture_slouch, 0.6);
  assert.ok(m.muscle_bulk > 0.8);
  assert.equal(parseBodyProfile({}, 'x'), null);
  assert.equal(parseBodyProfile({ bodyFatPct: 'abc', belly: 2 }, 'x')?.belly, 1, 'clamped');
  const withProfile = computeAvatarState(base({}), { today, nowMin: noon, wakeMin: 360, bedMin: 1350 }, p);
  assert.ok((withProfile.morphs.belly_fat || 0) > 0.6);
  assert.ok(withProfile.morphs.muscle_bulk >= 0.7, `bulk from a muscular profile ${withProfile.morphs.muscle_bulk}`);
  const without = computeAvatarState(base({}), { today, nowMin: noon, wakeMin: 360, bedMin: 1350 }, null);
  assert.ok(withProfile.morphs.muscle_bulk > (without.morphs.muscle_bulk ?? 0));
});

test('v10 avatar: presets and weights stay inside the catalog ranges', () => {
  for (const [id, p] of Object.entries(AVATAR_PRESETS)) {
    assert.ok(p.label.length > 0, id);
    for (const [k, v] of Object.entries(p.morphs)) {
      assert.ok(v >= 0 && v <= (k === 'muscle_bulk' ? 2 : 1), `${id}.${k}=${v}`);
    }
  }
  const s = computeAvatarState(base({}), { today, nowMin: 3 * 60, wakeMin: 360, bedMin: 1350 }, null);
  for (const [k, v] of Object.entries(s.morphs)) assert.ok(v >= 0 && v <= (k === 'muscle_bulk' ? 2 : 1) && Number.isFinite(v), `${k}=${v}`);
  assert.equal(s.morphs.condition_dehydrated, undefined, 'no hydration judgement in the middle of the night');
});

test('v10 avatar: per-part muscle from the photo keeps each part at its own level', () => {
  const p = parseBodyProfile({ bodyFatPct: 18, belly: 0.3, muscle: 'average', muscleByPart: { chest: 'very_high', arms: 'high', legs: 'low', belly: 'high' }, confidence: 0.8, build: 'average', posture: 'neutral' }, '2027-01-02T00:00:00.000Z');
  assert.ok(p);
  assert.deepEqual(p.muscleByPart, { chest: 'very_high', arms: 'high', legs: 'low' }, 'unknown parts are dropped');
  assert.equal(p.confidence, 0.8);
  const m = morphsForBodyProfile(p);
  assert.ok(m.muscle_chest > 1, 'the trained chest stays trained on an average body');
  assert.ok(m.muscle_arms > m.muscle_back, 'arms judged high beat the unjudged back');
  assert.ok(m.muscle_thighs < 0.2, 'legs judged low stay low');
  assert.equal(parseBodyProfile({ error: 'not_full_body' }, 'x'), null);
});

test('v10 avatar: the blink clip only keeps tracks that drive the blink morph', () => {
  // three.js hands a glTF weights animation over as one track per morph index.
  const tracks = [
    { name: 'Body.morphTargetInfluences[27]' },
    { name: 'Body.morphTargetInfluences[0]' },
    { name: 'Body.morphTargetInfluences[45]' },
    { name: 'Body.quaternion' },
    { name: 'Body.morphTargetInfluences' },
  ];
  const names: Record<number, string> = { 0: 'muscle_bulk', 27: 'exp_blink', 45: 'emo_happy' };
  const keep = (list: Array<{ name: string }>) => selectMorphTracks(list, (_node, i) => names[i] ?? null, /exp_blink|blink/i);
  const kept = keep(tracks);
  assert.deepEqual(kept.map((t) => t.name), ['Body.morphTargetInfluences[27]'], 'only the blink morph');
  // A morph that cannot be resolved is never kept (a blink must not zero the coach's morphs).
  assert.deepEqual(keep([{ name: 'Body.morphTargetInfluences[99]' }]), []);
  // A combined weights track is skipped — it cannot be proven safe.
  assert.deepEqual(keep([{ name: 'Body.morphTargetInfluences' }]), []);
  // A bone track that happens to carry a matching name is kept as before.
  assert.deepEqual(keep([{ name: 'blink_control.rotation' }]).map((t) => t.name), ['blink_control.rotation']);
});
