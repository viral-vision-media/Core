/**
 * v8: the routine clock, the smart schedule, skincare and counter statistics.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { CoreData, Counter, Routine, ScheduleEvent, UserSettings } from '../src/types/core';
import {
  activeRoutineStep,
  anchorMinutes,
  formatRange,
  nextRoutineStep,
  routineDueOn,
  routineTimelineLine,
  stepNudgeLine,
  stepTimes,
  stepStatus,
  toHm,
} from '../src/utils/routineTimeline';
import { stepIconFor, SCHEDULE_VISUALS, CATEGORY_DEFAULT_MINUTES } from '../src/utils/routineIcons';
import {
  buildDayTimeline,
  describeAbsence,
  eventEnd,
  eventsForDay,
  findConflicts,
  findSlot,
  freeSlots,
  planTasksIntoDay,
  replanAroundAbsence,
} from '../src/utils/schedule';
import { morningRoutineEnd, seedSkincare, skincareStreak, skincareTimes, stepsForPeriod, skincareDoneCount, skincareWeek } from '../src/utils/skincare';
import { bestValue, counterIconFor, dailyTotals, pushHistory, sparkline, todayDelta } from '../src/utils/counterStats';
import { emptyDailyMetrics } from '../src/utils/date';

const settings = { wakeTime: '06:00', bedTime: '22:30' } as UserSettings;

function routine(steps: Array<[string, number, number?]>, extra: Partial<Routine> = {}): Routine {
  return {
    id: 'r1',
    title: 'Morning',
    period: 'Morning',
    lastResetDate: '',
    steps: steps.map(([title, minutes, offsetMinutes], i) => ({ id: `s${i}`, title, minutes, done: false, ...(offsetMinutes !== undefined ? { offsetMinutes } : {}) })),
    ...extra,
  };
}

const at = (h: number, m: number, weekday = 1) => {
  const d = new Date(2027, 0, 4 + ((weekday + 6) % 7), h, m, 0, 0); // 2027-01-04 is a Monday
  d.setDate(4 + ((weekday + 6) % 7));
  return d;
};

// ---- routine clock ---------------------------------------------------------------------

test('v8 routine clock: the user\'s example — wake 6:00, Make Bed 2m, Brush Teeth 3m, Hydrate 2m', () => {
  const r = routine([['Make Bed', 2], ['Brush Teeth', 3], ['Hydrate', 2]]);
  const times = stepTimes(r, settings);
  assert.deepEqual(times.map((t) => [toHm(t.start), toHm(t.end)]), [['06:05', '06:07'], ['06:07', '06:10'], ['06:10', '06:12']]);
  assert.equal(formatRange(times[0].start, times[0].end), '6:05 – 6:07 AM');
  assert.equal(routineTimelineLine(r, settings), 'Make Bed 6:05 – 6:07 AM, Brush Teeth 6:07 – 6:10 AM, Hydrate 6:10 – 6:12 AM');
});

test('v8 routine clock: moving the wake-up time moves every step', () => {
  const r = routine([['Make Bed', 2], ['Brush Teeth', 3]]);
  const late = stepTimes(r, { wakeTime: '07:30', bedTime: '22:30' });
  assert.equal(toHm(late[0].start), '07:35');
  assert.equal(toHm(late[1].end), '07:40');
});

test('v8 routine clock: a step with an explicit offset leaves a gap', () => {
  const r = routine([['Make Bed', 2], ['Exercise', 10, 30]]);
  const times = stepTimes(r, settings);
  // The anchor is 06:05 (wake + 5), so offset 30 means 06:35 — 28 minutes after the bed is made.
  assert.equal(times[1].gapBefore, 28);
  assert.equal(toHm(times[1].start), '06:35');
});

test('v8 routine clock: evening routines end at bedtime', () => {
  const r = routine([['Journal', 5], ['Brush teeth', 3]], { period: 'Evening' });
  const times = stepTimes(r, settings);
  assert.equal(toHm(times[times.length - 1].end), '22:30');
  assert.equal(toHm(times[0].start), '22:22');
  assert.equal(anchorMinutes({ ...r, anchor: 'custom', startTime: '21:00' }, settings), 21 * 60);
});

test('v8 routine clock: step status by time of day', () => {
  const r = routine([['Make Bed', 2]]);
  const t = stepTimes(r, settings)[0];
  assert.equal(stepStatus(t, 6 * 60, false), 'upcoming');
  assert.equal(stepStatus(t, 6 * 60 + 5, false), 'now');
  assert.equal(stepStatus(t, 6 * 60 + 7, false), 'overdue');
  assert.equal(stepStatus(t, 6 * 60 + 5, true), 'done');
  assert.equal(stepStatus(t, 9 * 60, false), 'skipped');
});

test('v8 routine clock: the coach picks the step that is due now and the next one', () => {
  const data = { routines: [routine([['Make Bed', 2], ['Brush Teeth', 3]])], settings };
  const active = activeRoutineStep(data, at(6, 6));
  assert.equal(active?.step.title, 'Make Bed');
  assert.equal(active?.minutesLate, 1);
  const overdue = activeRoutineStep(data, at(6, 12));
  // Both steps are past their window: the coach picks the one that started latest (Brush Teeth).
  assert.equal(overdue?.status, 'overdue');
  assert.equal(overdue?.step.title, 'Brush Teeth');
  assert.equal(overdue?.minutesLate, 5);
  assert.equal(activeRoutineStep(data, at(8, 0)), null);
  const next = nextRoutineStep(data, at(6, 6));
  assert.equal(next?.step.title, 'Brush Teeth');
  assert.equal(next?.inMinutes, 1);
  assert.match(stepNudgeLine(next!.step, next!.time, 0, 'Rafi'), /Brush Teeth\. 6:07 – 6:10 AM\. Start now/);
});

test('v8 routine clock: weekday rules and plain checklists', () => {
  const r = routine([['Make Bed', 2]], { repeatDays: [1, 3, 5] });
  assert.equal(routineDueOn(r, 1), true);
  assert.equal(routineDueOn(r, 2), false);
  const plain = routine([['Make Bed', 2]], { timed: false });
  assert.equal(activeRoutineStep({ routines: [plain], settings }, at(6, 6)), null);
});

test('v8 pictures: step titles map to pictures', () => {
  assert.equal(stepIconFor('Make Bed'), 'bed');
  assert.equal(stepIconFor('Brush Teeth'), 'brush');
  assert.equal(stepIconFor('Hydrate'), 'water');
  assert.equal(stepIconFor('Face wash'), 'skincare');
  assert.equal(stepIconFor('Study math'), 'study');
  assert.equal(stepIconFor('Something else'), 'generic');
  assert.ok(Object.keys(SCHEDULE_VISUALS).length === 13);
  assert.ok(CATEGORY_DEFAULT_MINUTES.Meeting >= 30);
});

// ---- smart schedule --------------------------------------------------------------------

const TODAY_REAL = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}`;
const baseData = (): CoreData => ({
  version: 5,
  settings: { ...settings, name: 'Rafi', theme: 'dark', waterGoalMl: 3000, sleepGoalHours: 8, focusGoalMinutes: 120, workoutGoalMinutes: 30, alarmEnabled: true, alarmLabel: 'Rise', autoSpeak: true, soundAlerts: true, strictCheckIn: true, batteryAlerts: true, nightGuard: true, stoicAutoVoice: true, hourlyChime: false, modules: { water: true, sleep: true, mood: true, workout: true, counters: true, routines: true, focus: true, journal: true } } as UserSettings,
  habits: [],
  habitLogs: {},
  dailyLogs: {},
  counters: [],
  tasks: [{ id: 't1', title: 'Buy milk', priority: 'Low', category: 'Errand', dueDate: TODAY_REAL, completed: false }],
  goals: [],
  routines: [routine([['Make Bed', 2]])],
  reminders: [{ id: 'rem1', title: 'Drink water', category: 'Water', time: '08:00', intervalMinutes: 0, enabled: true }],
  focusSessions: [],
  journal: [],
  meals: [],
  schedule: [
    { id: 'e1', title: 'Team meeting', start: '16:00', end: '16:45', date: '2027-01-04', category: 'Meeting', place: 'office', flexible: false, createdAt: '' },
    { id: 'e2', title: 'Clean room', start: '14:30', end: '15:00', date: '2027-01-04', category: 'Routine', place: 'home', createdAt: '' },
    { id: 'e3', title: 'Read 20 pages', start: '15:00', end: '15:30', date: '2027-01-04', category: 'Study', place: 'anywhere', createdAt: '' },
  ],
});

test('v8 schedule: one timeline merges wake, routine, events and reminders', () => {
  const items = buildDayTimeline(baseData(), '2027-01-04', at(9, 0));
  assert.deepEqual(items.map((i) => `${toHm(i.start)} ${i.title}`), ['06:00 Rise', '06:05 Make Bed', '08:00 Drink water', '14:30 Clean room', '15:00 Read 20 pages', '16:00 Team meeting']);
  assert.equal(items[0].source, 'wake');
  assert.equal(items[1].source, 'routine');
  assert.equal(items[5].event?.id, 'e1');
  assert.equal(eventEnd({ category: 'Meeting', start: '16:00' }), 16 * 60 + 45);
});

test('v8 schedule: events repeat by weekday and span dates', () => {
  const events: ScheduleEvent[] = [
    { id: 'a', title: 'Gym', start: '07:00', date: '2027-01-01', endDate: '2027-01-31', repeatDays: [1, 3, 5], category: 'Training', place: 'gym', createdAt: '' },
    { id: 'b', title: 'Once', start: '09:00', date: '2027-01-04', category: 'Other', place: 'anywhere', createdAt: '' },
  ];
  assert.deepEqual(eventsForDay(events, '2027-01-04', 1).map((e) => e.id), ['a', 'b']); // Monday
  assert.deepEqual(eventsForDay(events, '2027-01-05', 2).map((e) => e.id), []); // Tuesday
  assert.deepEqual(eventsForDay(events, '2027-01-06', 3).map((e) => e.id), ['a']); // Wednesday
});

test('v8 schedule: conflicts and free slots', () => {
  const items = buildDayTimeline(baseData(), '2027-01-04', at(9, 0));
  const clash = findConflicts([...items, { id: 'x', title: 'Call', start: 14 * 60 + 45, end: 15 * 60 + 15, category: 'Other', place: 'anywhere', source: 'event' }]);
  // The 14:45–15:15 call runs into both "Clean room" (…15:00) and "Read 20 pages" (15:00…).
  assert.equal(clash.length, 2);
  assert.equal(clash.find((c) => c.b.title === 'Clean room' || c.a.title === 'Clean room')?.minutes, 15);
  assert.equal(clash.find((c) => c.b.title === 'Read 20 pages' || c.a.title === 'Read 20 pages')?.minutes, 15);
  const slots = freeSlots(items.slice(2), 13 * 60, 17 * 60, 30);
  // 16:45–17:00 is only 15 minutes, below the minimum, so it is not offered.
  assert.deepEqual(slots, [{ start: 13 * 60, end: 14 * 60 + 30 }, { start: 15 * 60 + 30, end: 16 * 60 }]);
  assert.deepEqual(freeSlots(items.slice(2), 16 * 60 + 40, 17 * 60, 15), [{ start: 16 * 60 + 45, end: 17 * 60 }]);
  assert.deepEqual(findSlot(items.slice(2), 16 * 60 + 50, 20), { start: 16 * 60 + 50, end: 17 * 60 + 10 });
  assert.equal(findSlot(items.slice(2), 16 * 60 + 50, 20, 17 * 60), null);
});

test('v8 schedule: "I\'m going outside 2–6" moves home tasks, keeps portable ones and flags the fixed meeting', () => {
  const data = baseData();
  const day = buildDayTimeline(data, '2027-01-04', at(9, 0));
  const result = replanAroundAbsence(data.schedule!, day, { from: 14 * 60, to: 18 * 60, place: 'anywhere', reason: 'outside' });
  assert.equal(result.moves.length, 1);
  assert.equal(result.moves[0].event.id, 'e2');
  assert.equal(result.moves[0].from, '14:30');
  assert.ok(parseHmLocal(result.moves[0].to) >= 18 * 60, 'the home task moves to after the absence');
  assert.deepEqual(result.kept.map((e) => e.id), ['e3']);
  assert.deepEqual(result.conflicts.map((e) => e.id), ['e1']);
  assert.match(describeAbsence(result), /moved Clean room to \d\d:\d\d; could not move Team meeting; 1 can be done where you are/);
});

test('v8 schedule: going to the office keeps office events', () => {
  const data = baseData();
  const day = buildDayTimeline(data, '2027-01-04', at(9, 0));
  const result = replanAroundAbsence(data.schedule!, day, { from: 15 * 60 + 30, to: 18 * 60, place: 'office', reason: 'at the office' });
  assert.ok(result.kept.some((e) => e.id === 'e1'));
  assert.equal(result.conflicts.length, 0);
});

test('v8 schedule: open tasks are planned into the free gaps of the day', () => {
  const day = buildDayTimeline(baseData(), '2027-01-04', at(9, 0));
  const plan = planTasksIntoDay(day, [{ id: 't1', title: 'Buy milk' }, { id: 't2', title: 'Call bank' }, { id: 't3', title: 'Write essay' }], { wake: 6 * 60, bed: 22 * 60 + 30, blockMinutes: 30 });
  assert.equal(plan.length, 3);
  assert.equal(plan[0].start, '07:00');
  // 07:40 would run into the 08:00 reminder, so the second block starts after it.
  assert.equal(plan[1].start, '08:10');
  assert.ok(plan.every((p) => p.end > p.start));
});

function parseHmLocal(v: string): number {
  const [h, m] = v.split(':').map(Number);
  return h * 60 + m;
}

// ---- skincare --------------------------------------------------------------------------

test('v8 skincare: the default routine has ordered AM and PM steps with pictures', () => {
  const state = seedSkincare();
  assert.ok(stepsForPeriod(state, 'AM').length >= 5);
  assert.ok(stepsForPeriod(state, 'PM').length >= 4);
  assert.ok(state.steps.every((s) => s.icon && s.hint));
  assert.equal(skinseedFirst(state), 'Cleanser');
});

function skinseedFirst(state: ReturnType<typeof seedSkincare>): string {
  return stepsForPeriod(state, 'AM')[0].title;
}

test('v8 skincare: times follow the wake-up and bedtime, streaks count complete days', () => {
  const state = seedSkincare();
  // Step lengths are seconds: the 60 s cleanser is one minute, not sixty.
  const am = skincareTimes(stepsForPeriod(state, 'AM'), 'AM', '06:00', '22:30', 6 * 60 + 30);
  assert.equal(toHm(am[0].start), '06:32');
  assert.equal(toHm(am[0].end), '06:33');
  assert.ok(am[am.length - 1].end - am[0].start < 20, 'the whole AM routine takes under 20 minutes');
  const noRoutine = skincareTimes(stepsForPeriod(state, 'AM'), 'AM', '06:00', '22:30');
  assert.equal(toHm(noRoutine[0].start), '06:07');
  const pm = skincareTimes(stepsForPeriod(state, 'PM'), 'PM', '06:00', '22:30', 0);
  assert.equal(toHm(pm[pm.length - 1].end), '22:25');
  assert.equal(morningRoutineEnd([{ period: 'Morning', steps: [{ minutes: 2 }, { minutes: 3 }] }], '06:00'), 6 * 60 + 10);
  assert.equal(morningRoutineEnd([], '06:00'), 6 * 60 + 5);
  const today = '2027-01-04';
  const logs = { ...state.logs, [today]: Object.fromEntries(state.steps.map((s) => [s.id, '2027-01-04T10:00:00.000Z'])) };
  const logged = { ...state, logs };
  assert.equal(skinseedFirst(logged), 'Cleanser');
  assert.equal(skincareDoneCount(logged, today, 'AM').done, stepsForPeriod(logged, 'AM').length);
  assert.equal(skincareStreak(logged, today), 1);
  assert.equal(skincareStreak(state, today), 0);
  assert.equal(skincareWeek(logged, today)[6].ratio, 1);
  assert.equal(skincareWeek(state, today)[6].ratio, 0);
});

// ---- counters --------------------------------------------------------------------------

test('v8 counters: history drives today\'s delta, sparkline, best and daily totals', () => {
  const today = new Date();
  const iso = (hoursAgo: number) => new Date(today.getTime() - hoursAgo * 3600_000).toISOString();
  let c: Counter = { id: 'c', title: 'Push-ups', unit: 'reps', step: 5, value: 0, goal: 50, kind: 'count', startedAt: iso(48), updatedAt: iso(48) };
  // The store seeds the history with the value BEFORE the first change, so the first +5 counts too.
  c = { ...c, history: pushHistory(undefined, 0, iso(27)) };
  for (const v of [5, 10, 15, 25, 30]) c = { ...c, value: v, history: pushHistory(c.history, v, iso(26)) };
  c = { ...c, history: pushHistory(pushHistory(c.history, 35, iso(3)), 45, iso(1)) };
  assert.equal(todayDelta(c), 15);
  assert.deepEqual(sparkline(c, 3), [30, 35, 45]);
  assert.equal(bestValue(c), 45);
  const totals = dailyTotals(c, 14);
  assert.equal(totals.length, 14);
  assert.equal(totals[13].total, 15);
  assert.equal(totals[12].total, 30);
  assert.equal(counterIconFor('Push-ups'), 'pushup');
  assert.equal(counterIconFor('Savings jar'), 'money');
  assert.equal(counterIconFor('Mystery'), 'generic');
});

test('v8 counters: an empty history never throws', () => {
  const c: Counter = { id: 'c', title: 'Water', unit: 'ml', step: 250, value: 250, kind: 'count', startedAt: '', updatedAt: '' };
  assert.equal(todayDelta(c), 0);
  assert.deepEqual(sparkline(c), [250, 250]);
  assert.equal(bestValue(c), 250);
  assert.ok(dailyTotals(c).every((d) => d.total === 0));
  assert.deepEqual(pushHistory(undefined, 1, 'now'), [{ at: 'now', value: 1 }]);
});

test('v8 counters: history stays bounded', () => {
  let h = pushHistory(undefined, 0, 'now');
  for (let i = 1; i <= 500; i++) h = pushHistory(h, i, `t${i}`);
  assert.equal(h.length, 120);
  assert.equal(h[h.length - 1].value, 500);
});

test('v8 schedule: an empty day produces only the wake alarm and never throws', () => {
  const data = baseData();
  data.routines = [];
  data.schedule = [];
  data.reminders = [];
  data.tasks = [];
  data.dailyLogs = { '2027-01-04': emptyDailyMetrics() };
  const items = buildDayTimeline(data, '2027-01-04', at(9, 0));
  assert.deepEqual(items.map((i) => i.source), ['wake']);
  assert.equal(findConflicts(items).length, 0);
});

// ---- v8 coach tools ------------------------------------------------------------------

import { executeAgentActionsDetailed } from '../src/services/agentExecutor';
import { createEmptyData } from '../src/data/seed';
import type { StoreApi } from '../src/services/agentExecutor';

function fakeStore(initial: CoreData): StoreApi & { data: CoreData } {
  // The executor works with the real calendar; the fixture's events move to the real today.
  const shifted: CoreData = { ...initial, schedule: (initial.schedule || []).map((e) => ({ ...e, date: TODAY_REAL })) };
  const s: Partial<StoreApi> & { data: CoreData } = { data: shifted };
  const set = (fn: (prev: CoreData) => CoreData) => {
    const prev: CoreData = s.data;
    s.data = fn(prev);
  };
  s.addScheduleEvent = (event) => {
    const item = { ...event, id: event.id || `evt_${Math.random().toString(36).slice(2, 7)}`, createdAt: '' };
    set((p) => ({ ...p, schedule: [item, ...(p.schedule || [])] }));
    return item.id;
  };
  s.updateScheduleEvent = (id, patch) => set((p) => ({ ...p, schedule: (p.schedule || []).map((e) => (e.id === id ? { ...e, ...patch, id } : e)) }));
  s.deleteScheduleEvent = (id) => set((p) => ({ ...p, schedule: (p.schedule || []).filter((e) => e.id !== id) }));
  s.applyScheduleMoves = (moves) =>
    set((p) => ({
      ...p,
      schedule: (p.schedule || []).map((e) => {
        const m = moves.find((x) => x.id === e.id);
        return m ? { ...e, start: m.start, end: m.end ?? e.end, movedFrom: { start: e.start, date: e.date } } : e;
      }),
    }));
  s.updateSettings = (patch) => set((p) => ({ ...p, settings: { ...p.settings, ...patch } }));
  s.updateRoutine = (id, patch) => set((p) => ({ ...p, routines: p.routines.map((r) => (r.id === id ? { ...r, ...patch, id } : r)) }));
  s.updateRoutineStep = (rid, sid, patch) => set((p) => ({ ...p, routines: p.routines.map((r) => (r.id === rid ? { ...r, steps: r.steps.map((x) => (x.id === sid ? { ...x, ...patch, id: sid } : x)) } : r)) }));
  s.toggleSkincareStep = (stepId, dateKey = 'today') => {
    set((p) => {
      const state = p.skincare!;
      const day = { ...(state.logs[dateKey] || {}) };
      if (day[stepId]) delete day[stepId];
      else day[stepId] = 'now';
      return { ...p, skincare: { ...state, logs: { ...state.logs, [dateKey]: day } } };
    });
  };
  return s as StoreApi & { data: CoreData };
}

test('v8 tools: add_schedule_event guesses the type and place, and 4 pm is 16:00', () => {
  const store = fakeStore(baseData());
  const [r] = executeAgentActionsDetailed([{ name: 'add_schedule_event', args: { title: 'Dentist', start: '4 pm' } }], store.data, store);
  assert.equal(r.ok, true, r.error);
  const ev = store.data.schedule![0];
  assert.equal(ev.title, 'Dentist');
  assert.equal(ev.start, '16:00');
  assert.equal(ev.end, '16:45');
  assert.equal(ev.category, 'Meeting');
  assert.equal(ev.place, 'anywhere');
  const [r2] = executeAgentActionsDetailed([{ name: 'add_schedule_event', args: { title: 'Team stand-up', start: '09:00', endTime: '09:15', place: 'office', fixed: true } }], store.data, store);
  assert.equal(r2.ok, true);
  assert.equal(store.data.schedule![0].place, 'office');
  assert.equal(store.data.schedule![0].flexible, false);
  assert.equal(store.data.schedule![0].end, '09:15');
  const [bad] = executeAgentActionsDetailed([{ name: 'add_schedule_event', args: { title: 'x', start: 'banana' } }], store.data, store);
  assert.equal(bad.ok, false);
  assert.equal(bad.error, 'invalid');
});

test('v8 tools: im_away moves the home task, keeps the portable one and updates the place mode', () => {
  const store = fakeStore(baseData());
  const [r] = executeAgentActionsDetailed([{ name: 'im_away', args: { from: '14:00', to: '18:00', place: 'anywhere', reason: 'outside' } }], store.data, store);
  assert.equal(r.ok, true, r.error);
  const clean = store.data.schedule!.find((e) => e.id === 'e2')!;
  const read = store.data.schedule!.find((e) => e.id === 'e3')!;
  const meeting = store.data.schedule!.find((e) => e.id === 'e1')!;
  assert.ok(clean.start >= '18:00', `clean room moved to ${clean.start}`);
  assert.deepEqual(clean.movedFrom, { start: '14:30', date: TODAY_REAL });
  assert.equal(read.start, '15:00');
  assert.equal(meeting.start, '16:00');
  assert.equal(store.data.settings.placeMode, 'Outside');
  assert.match(r.label, /moved Clean room to \d\d:\d\d/i);
  // undo puts it back
  const [undo] = executeAgentActionsDetailed([{ name: 'undo_last_action', args: {} }], store.data, store);
  assert.equal(undo.ok, true);
  assert.equal(store.data.schedule!.find((e) => e.id === 'e2')!.start, '14:30');
});

test('v8 tools: list_schedule reports the merged day, gaps and overlaps', () => {
  const store = fakeStore(baseData());
  const [r] = executeAgentActionsDetailed([{ name: 'list_schedule', args: {} }], store.data, store);
  assert.equal(r.ok, true);
  assert.match(r.output!, /06:05–06:07 Make Bed/);
  assert.match(r.output!, /16:00–16:45 Team meeting \[Meeting, office, fixed\]/);
  assert.match(r.output!, /Free gaps/);
  assert.match(r.output!, /Open tasks without a time: Buy milk/);
});

test('v8 tools: plan_my_day places open tasks after the wake-up without colliding', () => {
  const store = fakeStore(baseData());
  const [r] = executeAgentActionsDetailed([{ name: 'plan_my_day', args: {} }], store.data, store);
  assert.equal(r.ok, true, r.error);
  const planned = store.data.schedule!.filter((e) => e.notes === 'planned by the coach');
  assert.equal(planned.length, 1);
  assert.equal(planned[0].title, 'Buy milk');
  assert.ok(planned[0].start >= '07:00');
});

test('v8 tools: set_routine_clock anchors the morning routine and update_routine_step edits a step', () => {
  const store = fakeStore(baseData());
  const [r] = executeAgentActionsDetailed([{ name: 'set_routine_clock', args: { anchor: 'custom', startTime: '07:00' } }], store.data, store);
  assert.equal(r.ok, true, r.error);
  assert.equal(store.data.routines[0].anchor, 'custom');
  assert.equal(store.data.routines[0].startTime, '07:00');
  const [r2] = executeAgentActionsDetailed([{ name: 'update_routine_step', args: { stepMatch: 'Make Bed', minutes: 4, offsetMinutes: 10 } }], store.data, store);
  assert.equal(r2.ok, true, r2.error);
  assert.equal(store.data.routines[0].steps[0].minutes, 4);
  assert.equal(store.data.routines[0].steps[0].offsetMinutes, 10);
  const [r3] = executeAgentActionsDetailed([{ name: 'update_routine_step', args: { stepMatch: 'nothing here' } }], store.data, store);
  assert.equal(r3.ok, false);
  assert.equal(r3.error, 'not_found');
});

test('v8 tools: log_skincare logs a whole period, named steps, and refuses nothing silently', () => {
  const store = fakeStore({ ...baseData(), skincare: seedSkincare() });
  const today = toDateKeyOf(new Date());
  const [r] = executeAgentActionsDetailed([{ name: 'log_skincare', args: { skinPeriod: 'AM' } }], store.data, store);
  assert.equal(r.ok, true, r.error);
  const am = stepsForPeriod(store.data.skincare, 'AM');
  assert.ok(am.every((s) => store.data.skincare!.logs[today]?.[s.id]));
  const [r2] = executeAgentActionsDetailed([{ name: 'log_skincare', args: { stepIds: ['Cleanser'], skinPeriod: 'PM' } }], store.data, store);
  assert.equal(r2.ok, true);
  assert.ok(store.data.skincare!.logs[today]['sk_cleanse_pm']);
  const [r3] = executeAgentActionsDetailed([{ name: 'list_skincare', args: { skinPeriod: 'AM' } }], store.data, store);
  assert.match(r3.output!, /AM .*Cleanser ✓/);
  const [bad] = executeAgentActionsDetailed([{ name: 'log_skincare', args: {} }], store.data, store);
  assert.equal(bad.ok, false);
});

test('v8 snapshot: the coach sees the routine clock, schedule, battery and skincare', async () => {
  const { buildCoachSnapshot } = await import('../src/coach/snapshot');
  const weather = { tempC: 28, tempF: 82, condition: 'Sunny', humidity: 40, loading: false, error: null, description: '', icon: 'sun', city: '', highC: 30, lowC: 20, windKmh: 5, forecast: [] } as never;
  const shifted = { ...baseData(), skincare: seedSkincare() };
  shifted.schedule = shifted.schedule!.map((e) => ({ ...e, date: TODAY_REAL }));
  const text = buildCoachSnapshot(shifted, weather, { level: 18, charging: false });
  assert.match(text, /ROUTINE CLOCK .*Morning \(Morning\): Make Bed 6:05 – 6:07 AM/);
  assert.match(text, /TODAY SCHEDULE EVENTS: 14:30–15:00 Clean room \[Routine, home\]/);
  assert.match(text, /Phone battery: 18%, LOW — suggest plugging in/);
  assert.match(text, /Skincare today: AM 0\/\d+, PM 0\/\d+/);
  assert.match(text, /Open tasks: \[Buy milk \(due today\)\]/);
  const empty = buildCoachSnapshot(createEmptyData('Ari'), weather);
  assert.doesNotThrow(() => buildCoachSnapshot(createEmptyData('Ari'), weather));
  assert.match(empty, /Open tasks: \[\]/);
});

function toDateKeyOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
