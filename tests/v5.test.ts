import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { CoreData, Habit, Reminder } from '../src/types/core';
import { createEmptyData } from '../src/data/seed';
import { zoneForCoordinates, zoneOffsetMs, parseHttpDate, deviceZone } from '../src/utils/clock';
import { addDays, weekStartKey, monthDays, formatAge, daysInMonth, emptyDailyMetrics } from '../src/utils/date';
import {
  habitMissedPeriods,
  habitProgress,
  habitStreak,
  isReminderDueOn,
  missedReminders,
  ordinalSuffix,
  outcomeStats,
  reminderDayOfMonth,
  reminderDueLabel,
  reminderFrequency,
} from '../src/utils/recurrence';
import { createSchedulerState, runSchedulerTick, type SchedulerCallbacks } from '../src/utils/scheduler';
import { pickProactiveNudge } from '../src/utils/proactiveCoach';
import { earliestEvidenceDate, formatSinceLong, formatSinceShort, sinceParts } from '../src/utils/timeSince';
import { looksLikeEcho } from '../src/utils/speech';

// ---------------------------------------------------------------------------
// Clock — location zone
// ---------------------------------------------------------------------------

describe('v5 clock — location time zone', () => {
  it('maps coordinates to the right IANA zone (offline)', () => {
    assert.equal(zoneForCoordinates(23.8, 90.4), 'Asia/Dhaka');
    assert.equal(zoneForCoordinates(40.7, -74), 'America/New_York');
    assert.equal(zoneForCoordinates(51.5, -0.12), 'Europe/London');
    // Longitude wrap-around must not throw
    assert.equal(zoneForCoordinates(0, 190), zoneForCoordinates(0, -170));
  });

  it('computes the zone offset including daylight saving', () => {
    const jan = new Date('2026-01-15T12:00:00Z');
    const jul = new Date('2026-07-15T12:00:00Z');
    assert.equal(zoneOffsetMs('Asia/Dhaka', jan), 6 * 3600_000);
    assert.equal(zoneOffsetMs('Asia/Dhaka', jul), 6 * 3600_000); // no DST in Bangladesh
    assert.equal(zoneOffsetMs('America/New_York', jan), -5 * 3600_000);
    assert.equal(zoneOffsetMs('America/New_York', jul), -4 * 3600_000); // EDT
    assert.equal(zoneOffsetMs('Europe/London', jan), 0);
    assert.equal(zoneOffsetMs('Europe/London', jul), 3600_000); // BST
    assert.equal(zoneOffsetMs('Asia/Kolkata', jan), 5.5 * 3600_000); // half-hour zone
    assert.equal(zoneOffsetMs('Asia/Kathmandu', jan), 5.75 * 3600_000); // 45-minute zone
  });

  it('agrees with Intl on the wall-clock hour of the zone', () => {
    const instant = new Date('2026-03-20T18:30:00Z');
    for (const zone of ['Asia/Dhaka', 'America/New_York', 'Europe/London', 'Australia/Sydney', 'Pacific/Auckland']) {
      const expectedHour = Number(new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', hour12: false }).format(instant)) % 24;
      const wallMs = instant.getTime() + zoneOffsetMs(zone, instant);
      assert.equal(Math.floor((wallMs / 3600_000) % 24), expectedHour, zone);
    }
  });

  it('falls back to the device offset for an unknown zone', () => {
    const d = new Date('2026-01-15T12:00:00Z');
    assert.equal(zoneOffsetMs('Not/A_Zone', d), -d.getTimezoneOffset() * 60000);
  });

  it('parses HTTP Date headers and rejects garbage', () => {
    assert.equal(parseHttpDate('Wed, 21 Oct 2015 07:28:00 GMT'), Date.parse('2015-10-21T07:28:00Z'));
    assert.equal(parseHttpDate('not a date'), null);
    assert.equal(parseHttpDate(null), null);
  });

  it('exposes a device zone string', () => {
    assert.ok(deviceZone().length > 0);
  });
});

// ---------------------------------------------------------------------------
// Date helpers
// ---------------------------------------------------------------------------

describe('v5 date helpers', () => {
  it('finds the Monday of an ISO week', () => {
    assert.equal(weekStartKey('2026-01-01'), '2025-12-29'); // Thursday → Monday before
    assert.equal(weekStartKey('2026-01-05'), '2026-01-05'); // Monday itself
    assert.equal(weekStartKey('2026-01-11'), '2026-01-05'); // Sunday
  });
  it('lists month days with the right length', () => {
    assert.equal(monthDays('2026-02-10').length, 28);
    assert.equal(daysInMonth('2028-02-10'), 29);
    assert.equal(monthDays('2026-01-10')[0], '2026-01-01');
    assert.equal(monthDays('2026-12-10').at(-1), '2026-12-31');
  });
  it('formats ages', () => {
    const today = '2026-01-31';
    assert.equal(formatAge('2026-01-31', today), 'today');
    assert.equal(formatAge('2026-01-30', today), '1 day');
    assert.equal(formatAge('2026-01-20', today), '11 days');
    assert.equal(formatAge('2026-01-03', today), '4 weeks');
    assert.equal(formatAge('2025-11-01', today), '3 months');
    assert.equal(formatAge('2024-01-01', today), '2 years');
    assert.equal(formatAge('', today), '');
    assert.equal(formatAge(undefined, today), '');
    assert.equal(formatAge('2027-01-01', today), ''); // future → blank
  });
  it('adds days across month and year boundaries', () => {
    assert.equal(addDays('2026-01-31', 1), '2026-02-01');
    assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  });
});

// ---------------------------------------------------------------------------
// Recurrence — reminders
// ---------------------------------------------------------------------------

function rem(partial: Partial<Reminder>): Reminder {
  return { id: 'r', title: 'Test', category: 'General', time: '09:00', intervalMinutes: 0, enabled: true, ...partial };
}

describe('v5 recurrence — reminders', () => {
  it('normalises legacy reminders to a frequency', () => {
    assert.equal(reminderFrequency(rem({})), 'daily');
    assert.equal(reminderFrequency(rem({ repeatDays: [1, 3] })), 'weekly');
    assert.equal(reminderFrequency(rem({ oneOffDate: '2026-01-05' })), 'once');
    assert.equal(reminderFrequency(rem({ frequency: 'monthly' })), 'monthly');
    assert.equal(reminderFrequency(rem({ repeatDays: [0, 1, 2, 3, 4, 5, 6] })), 'daily'); // all days = daily
  });

  it('daily reminders are due every day, weekly only on their weekdays', () => {
    assert.equal(isReminderDueOn(rem({}), '2026-01-04'), true);
    const weekly = rem({ frequency: 'weekly', repeatDays: [1, 3, 5] });
    assert.equal(isReminderDueOn(weekly, '2026-01-05'), true); // Monday
    assert.equal(isReminderDueOn(weekly, '2026-01-06'), false); // Tuesday
    assert.equal(isReminderDueOn(weekly, '2026-01-07'), true); // Wednesday
    assert.equal(isReminderDueOn(weekly, '2026-01-10'), false); // Saturday
  });

  it('monthly reminders fire on their day, clamped in short months', () => {
    const monthly = rem({ frequency: 'monthly', dayOfMonth: 31 });
    assert.equal(reminderDayOfMonth(monthly), 1, 'out-of-range day falls back to the 1st');
    const on28 = rem({ frequency: 'monthly', dayOfMonth: 28 });
    assert.equal(isReminderDueOn(on28, '2026-02-28'), true);
    assert.equal(isReminderDueOn(on28, '2026-02-27'), false);
    assert.equal(isReminderDueOn(on28, '2026-03-28'), true);
    const on15 = rem({ frequency: 'monthly', dayOfMonth: 15 });
    assert.equal(isReminderDueOn(on15, '2026-01-15'), true);
    assert.equal(isReminderDueOn(on15, '2026-01-16'), false);
  });

  it('a monthly reminder without a day uses its creation day', () => {
    const legacy = rem({ frequency: 'monthly', createdAt: '2026-01-09T10:00:00.000Z' });
    assert.equal(reminderDayOfMonth(legacy), 9);
  });

  it('once reminders are due only on their date', () => {
    const once = rem({ frequency: 'once', oneOffDate: '2026-02-14' });
    assert.equal(isReminderDueOn(once, '2026-02-14'), true);
    assert.equal(isReminderDueOn(once, '2026-02-13'), false);
    assert.equal(isReminderDueOn(once, '2026-02-15'), false);
  });

  it('labels the recurrence', () => {
    assert.equal(reminderDueLabel(rem({})), 'Daily');
    assert.equal(reminderDueLabel(rem({ frequency: 'weekly', repeatDays: [1, 3, 5] })), 'Weekly · Mon Wed Fri');
    assert.equal(reminderDueLabel(rem({ frequency: 'monthly', dayOfMonth: 1 })), 'Monthly · day 1st');
    assert.equal(reminderDueLabel(rem({ frequency: 'once', oneOffDate: '2026-02-14' })), 'Once · 2026-02-14');
    assert.equal(reminderDueLabel(rem({ intervalMinutes: 60 })), 'Every 60 min');
    assert.equal(ordinalSuffix(1), 'st');
    assert.equal(ordinalSuffix(2), 'nd');
    assert.equal(ordinalSuffix(11), 'th');
    assert.equal(ordinalSuffix(22), 'nd');
  });

  it('lists reminders as missed only after the grace period and only when un-done', () => {
    const data = {
      reminders: [
        rem({ id: 'a', time: '08:00' }),
        rem({ id: 'b', time: '08:00' }),
        rem({ id: 'c', time: '09:30' }),
        rem({ id: 'd', time: '08:00', enabled: false }),
        rem({ id: 'e', time: '08:00', intervalMinutes: 60 }),
        rem({ id: 'f', time: '08:00', frequency: 'weekly', repeatDays: [0] }), // Sunday only
      ],
      reminderLogs: { '2026-01-05': { b: { status: 'done' as const, at: '' } } },
    };
    // Monday 2026-01-05, 08:10 → inside grace (15) → nothing missed yet
    assert.deepEqual(missedReminders(data, '2026-01-05', 8 * 60 + 10, 15).map((r) => r.id), []);
    // 08:16 → a is missed; b was done; c not yet due; d disabled; e interval; f not due today
    assert.deepEqual(missedReminders(data, '2026-01-05', 8 * 60 + 16, 15).map((r) => r.id), ['a']);
    // 09:46 → c too
    assert.deepEqual(missedReminders(data, '2026-01-05', 9 * 60 + 46, 15).map((r) => r.id), ['a', 'c']);
  });

  it('aggregates outcomes over a date range', () => {
    const logs = {
      '2026-01-05': { a: { status: 'done' as const, at: '' }, b: { status: 'missed' as const, at: '' } },
      '2026-01-06': { a: { status: 'missed' as const, at: '' }, c: { status: 'skipped' as const, at: '' } },
      '2026-01-09': { a: { status: 'done' as const, at: '' } }, // outside the range below
    };
    const s = outcomeStats(logs, '2026-01-05', '2026-01-06');
    assert.equal(s.done, 1);
    assert.equal(s.missed, 2);
    assert.equal(s.skipped, 1);
    assert.equal(s.adherence, 1 / 4);
    assert.equal(s.keptRate, 1 / 3);
    assert.equal(outcomeStats(logs, '2026-01-01', '2026-01-02').adherence, null, 'nothing due → null');
    const onlyA = outcomeStats(logs, '2026-01-05', '2026-01-06', ['a']);
    assert.deepEqual([onlyA.done, onlyA.missed], [1, 1]);
  });
});

// ---------------------------------------------------------------------------
// Recurrence — habits
// ---------------------------------------------------------------------------

function habit(partial: Partial<Habit>): Habit {
  return { id: 'h', title: 'Read', category: 'Growth', type: 'boolean', target: 1, unit: 'done', createdAt: '2026-01-01', ...partial };
}

describe('v5 recurrence — habits', () => {
  it('daily habits read the day value', () => {
    const h = habit({});
    const logs = { '2026-01-05': { h: 1 } };
    assert.equal(habitProgress(h, logs, '2026-01-05').done, true);
    assert.equal(habitProgress(h, logs, '2026-01-06').done, false);
    assert.equal(habitProgress(h, logs, '2026-01-05').period.key, '2026-01-05');
  });

  it('weekly habits add up across the week', () => {
    const h = habit({ type: 'target', target: 3, unit: 'times', frequency: 'weekly' });
    const logs: CoreData['habitLogs'] = { '2026-01-05': { h: 1 }, '2026-01-07': { h: 1 } }; // Mon + Wed
    const p = habitProgress(h, logs, '2026-01-08');
    assert.equal(p.current, 2);
    assert.equal(p.target, 3);
    assert.equal(p.done, false);
    assert.equal(p.ratio, 2 / 3);
    assert.equal(p.period.startKey, '2026-01-05');
    assert.equal(p.period.endKey, '2026-01-11');
    assert.equal(p.daysLeft, 3);
    logs['2026-01-09'] = { h: 1 };
    assert.equal(habitProgress(h, logs, '2026-01-06').done, true, 'any day of the same week sees the completed total');
  });

  it('monthly habits add up across the month', () => {
    const h = habit({ type: 'target', target: 10, unit: 'pages', frequency: 'monthly' });
    const logs = { '2026-01-02': { h: 4 }, '2026-01-20': { h: 6 } };
    const p = habitProgress(h, logs, '2026-01-25');
    assert.equal(p.current, 10);
    assert.equal(p.done, true);
    assert.equal(p.period.key, 'M2026-01');
  });

  it('counts missed periods only after the habit existed', () => {
    const h = habit({ createdAt: '2026-01-05' }); // daily from Mon 5 Jan
    const logs = { '2026-01-05': { h: 1 }, '2026-01-06': { h: 1 } };
    const missed = habitMissedPeriods(h, logs, '2026-01-09'); // 7th and 8th missed
    assert.deepEqual(missed.map((p) => p.key), ['2026-01-08', '2026-01-07']);
    const weekly = habit({ type: 'target', target: 2, unit: 'times', frequency: 'weekly', createdAt: '2025-12-01' });
    const wMissed = habitMissedPeriods(weekly, {}, '2026-01-09', 60);
    assert.equal(wMissed.length, 5, 'five finished weeks (Dec 1 … Dec 29) since the habit was created');
  });

  it('keeps streaks per period for weekly habits', () => {
    const h = habit({ type: 'target', target: 2, unit: 'times', frequency: 'weekly', createdAt: '2025-12-01' });
    const logs = { '2025-12-15': { h: 1 }, '2025-12-17': { h: 1 }, '2025-12-22': { h: 2 }, '2025-12-29': { h: 1 }, '2025-12-31': { h: 1 } };
    // Week of 2025-12-29 completed; week of 2025-12-22 completed; week of 2025-12-15 completed; current week (Jan 5) not yet
    const s = habitStreak(h, logs, '2026-01-06');
    assert.equal(s.current, 3);
    assert.ok(s.best >= 3);
  });

  it('daily streaks match the legacy calculation', () => {
    const h = habit({});
    const logs = { '2026-01-03': { h: 1 }, '2026-01-04': { h: 1 }, '2026-01-05': { h: 1 } };
    assert.deepEqual(habitStreak(h, logs, '2026-01-06'), { current: 3, best: 3 });
    assert.deepEqual(habitStreak(h, logs, '2026-01-05'), { current: 3, best: 3 }, 'today done counts');
  });
});

// ---------------------------------------------------------------------------
// Scheduler — v5 behaviour
// ---------------------------------------------------------------------------

function callbacks(overrides: Partial<SchedulerCallbacks> = {}): SchedulerCallbacks & { fired: string[]; missed: string[][] } {
  const fired: string[] = [];
  const missed: string[][] = [];
  return {
    fired,
    missed,
    markTriggered: () => undefined,
    fireReminder: (r) => fired.push(r.id),
    triggerAlarm: () => undefined,
    playHourlyChime: () => undefined,
    speak: () => undefined,
    openBriefing: () => undefined,
    openNightAuditPrompt: () => undefined,
    markMissed: (ids) => missed.push(ids),
    ...overrides,
  };
}

describe('v5 scheduler', () => {
  const base = (): CoreData => ({ ...createEmptyData('T'), settings: { ...createEmptyData('T').settings, stoicAutoVoice: false, alarmEnabled: false, bedTime: '23:00', wakeTime: '07:00' } });

  it('does not fire a weekly reminder on the wrong weekday', () => {
    const d = base();
    d.reminders = [rem({ id: 'w', time: '09:00', frequency: 'weekly', repeatDays: [1] })];
    const cb = callbacks();
    // Tuesday 2026-01-06 09:00
    runSchedulerTick(new Date(2026, 0, 6, 9, 0), d, createSchedulerState(), cb);
    assert.deepEqual(cb.fired, []);
    // Monday 2026-01-05 09:00
    runSchedulerTick(new Date(2026, 0, 5, 9, 0), d, createSchedulerState(), cb);
    assert.deepEqual(cb.fired, ['w']);
  });

  it('fires a monthly reminder on its day and not the day after', () => {
    const d = base();
    d.reminders = [rem({ id: 'm', time: '10:00', frequency: 'monthly', dayOfMonth: 15 })];
    const cb = callbacks();
    runSchedulerTick(new Date(2026, 0, 14, 10, 0), d, createSchedulerState(), cb);
    assert.deepEqual(cb.fired, []);
    runSchedulerTick(new Date(2026, 0, 15, 10, 0), d, createSchedulerState(), cb);
    assert.deepEqual(cb.fired, ['m']);
  });

  it('runs the missed sweep once a minute and only when something is newly missed', () => {
    const d = base();
    d.reminders = [rem({ id: 'a', time: '08:00' })];
    const cb = callbacks();
    const state = createSchedulerState();
    const at = (m: number) => new Date(2026, 0, 5, 8, m);
    runSchedulerTick(at(5), d, state, cb);
    assert.equal(cb.missed.length, 0, 'inside the grace period');
    runSchedulerTick(at(15), d, state, cb);
    runSchedulerTick(at(15), d, state, cb);
    assert.deepEqual(cb.missed, [['a']], 'reported once for this minute (same-minute ticks are de-duplicated)');
    // The scheduler is pure: the store writes the outcome it reports. Once that outcome is in the
    // data, the sweep has nothing new to say.
    d.reminderLogs = { '2026-01-05': { a: { status: 'missed', at: '' } } };
    runSchedulerTick(at(16), d, state, cb);
    runSchedulerTick(at(17), d, state, cb);
    assert.equal(cb.missed.length, 1, 'nothing more is reported once an outcome exists');
  });

  it('skips interval reminders inside the sleep window', () => {
    const d = base();
    d.reminders = [rem({ id: 'i', time: '23:30', intervalMinutes: 60 })];
    const cb = callbacks();
    runSchedulerTick(new Date(2026, 0, 5, 23, 30), d, createSchedulerState(), cb);
    assert.deepEqual(cb.fired, [], '23:30 is inside the 23:00–07:00 sleep window');
    d.reminders = [rem({ id: 'i2', time: '12:00', intervalMinutes: 60 })];
    runSchedulerTick(new Date(2026, 0, 5, 12, 0), d, createSchedulerState(), cb);
    assert.deepEqual(cb.fired, ['i2'], 'midday fires normally');
  });

  it('honours weekday rules on custom alarms', () => {
    const d = base();
    d.customAlarms = [{ id: 'al', label: 'Gym alarm', time: '06:30', enabled: true, repeatDays: [1, 3, 5] }];
    const fired: Array<string | undefined> = [];
    const cb = callbacks({ triggerAlarm: (a) => fired.push(a?.id) });
    runSchedulerTick(new Date(2026, 0, 6, 6, 30), d, createSchedulerState(), cb); // Tuesday
    assert.deepEqual(fired, []);
    runSchedulerTick(new Date(2026, 0, 5, 6, 30), d, createSchedulerState(), cb); // Monday
    assert.deepEqual(fired, ['al']);
  });
});

// ---------------------------------------------------------------------------
// v5.1 — proactive coach + storage compaction
// ---------------------------------------------------------------------------

describe('v5.1 proactive coach', () => {
  const base = (): CoreData => ({ ...createEmptyData('Nia'), settings: { ...createEmptyData('Nia').settings } });
  const at = (h: number, m = 0) => h * 60 + m;
  const input = (over: Partial<Parameters<typeof pickProactiveNudge>[1]> = {}) => ({ wallMinutes: at(10), todayKey: '2026-01-06', justMissed: [], firedToday: new Set<string>(), quiet: false, ...over });

  it('stays quiet during quiet hours or right after a nudge', () => {
    const d = base();
    assert.equal(pickProactiveNudge(d, input({ quiet: true, justMissed: [{ id: 'a', title: 'Water', time: '08:00' }] })), null);
    assert.equal(pickProactiveNudge(d, input({ wallMinutes: at(10), justMissed: [{ id: 'a', title: 'Water', time: '08:00' }] }), at(9, 30)), null);
  });

  it('speaks about a just-missed reminder, once', () => {
    const d = base();
    const just = [{ id: 'a', title: 'Morning stretch', time: '07:00' }, { id: 'b', title: 'Vitamins', time: '07:30' }];
    const n = pickProactiveNudge(d, input({ justMissed: just }));
    assert.ok(n);
    assert.equal(n.reason, 'missed');
    assert.equal(n.key, 'missed:a');
    assert.match(n.detail, /Morning stretch/);
    assert.match(n.detail, /1 more reminder/);
    const fired = new Set([n.key]);
    assert.equal(pickProactiveNudge(d, input({ justMissed: just, firedToday: fired })), null, 'already fired → quiet');
  });

  it('nudges about pending habits after 16:00 once a day', () => {
    const d = base();
    d.habits = [habit({ id: 'h1', title: 'Read' }), habit({ id: 'h2', title: 'Push-ups' })];
    d.habitLogs = { '2026-01-06': { h1: 1 } };
    assert.equal(pickProactiveNudge(d, input({ wallMinutes: at(15, 59) })), null, 'too early');
    const n = pickProactiveNudge(d, input({ wallMinutes: at(16, 5) }));
    assert.ok(n);
    assert.equal(n.reason, 'pending_habits');
    assert.match(n.detail, /1 of 2 habits/);
    assert.match(n.detail, /Push-ups/);
  });

  it('nudges a quiet afternoon and the evening wrap', () => {
    const d = base();
    const quiet = pickProactiveNudge(d, input({ wallMinutes: at(13, 30) }));
    assert.ok(quiet);
    assert.equal(quiet.reason, 'quiet_day');
    d.dailyLogs = { '2026-01-06': { ...emptyDailyMetrics(), waterMl: 500 } };
    assert.equal(pickProactiveNudge(d, input({ wallMinutes: at(13, 30) })), null, 'something was logged');
    const wrap = pickProactiveNudge(d, input({ wallMinutes: at(21, 2) }));
    assert.ok(wrap);
    assert.equal(wrap.reason, 'evening_wrap');
  });
});

describe('v5.1 storage compaction', () => {
  it('drops rebuildable fields but keeps every log', async () => {
    const { compactForStorage } = await import('../src/utils/storageMirror');
    const d = createEmptyData('Ada');
    d.proofs = [{ id: 'p1', date: '2026-01-01', category: 'Meal', note: '', createdAt: '', mediaId: 'm1', dataUrl: 'data:image/png;base64,' + 'A'.repeat(5000) }];
    d.aiLines = { days: { '2026-01-01': { 'a:b': 'line' } } };
    d.habitLogs = { '2026-01-01': { h: 1 } };
    const compact = JSON.parse(compactForStorage(d)) as CoreData;
    assert.equal(compact.proofs?.[0]?.dataUrl, undefined);
    assert.equal(compact.proofs?.[0]?.mediaId, 'm1', 'the IndexedDB reference is kept');
    assert.deepEqual(compact.aiLines, { days: {} });
    assert.deepEqual(compact.habitLogs, { '2026-01-01': { h: 1 } });
  });
});

// ---------------------------------------------------------------------------
// v5.3 — time-since + echo rejection
// ---------------------------------------------------------------------------

describe('v5.3 time since', () => {
  const iso = (s: string) => new Date(s).toISOString();
  it('formats short since strings', () => {
    const start = iso('2026-01-01T10:00:00');
    assert.equal(formatSinceShort(new Date('2026-01-01T10:45:00').getTime() - new Date(start).getTime(), start), '45m');
    assert.equal(formatSinceShort(new Date('2026-01-01T12:25:00').getTime() - new Date(start).getTime(), start), '2h 25m');
    assert.equal(formatSinceShort(new Date('2026-01-21T12:25:00').getTime() - new Date(start).getTime(), start), '20d 2h 25m');
    assert.equal(formatSinceShort(new Date('2027-01-21T12:25:00').getTime() - new Date(start).getTime(), start), '1y 20d 2h 25m');
  });
  it('formats the long spoken form with correct plurals', () => {
    const start = iso('2026-01-01T10:00:00');
    assert.equal(formatSinceLong(new Date('2026-01-01T10:01:00').getTime() - new Date(start).getTime(), start), '1 minute');
    assert.equal(formatSinceLong(new Date('2026-01-02T11:02:00').getTime() - new Date(start).getTime(), start), '1 day, 1 hour, 2 minutes');
  });
  it('never goes negative', () => {
    const start = iso('2026-01-05T00:00:00');
    const p = sinceParts(-1000, start);
    assert.equal(p.totalDays, 0);
  });
  it('borrows month lengths correctly', () => {
    const start = iso('2026-01-31T00:00:00');
    const p = sinceParts(new Date('2026-03-01T00:00:00').getTime() - new Date(start).getTime(), start);
    assert.equal(p.months, 1);
    assert.equal(p.days, 1);
  });
  it('finds the earliest evidence date', () => {
    assert.equal(earliestEvidenceDate({ habitLogs: { '2026-01-03': {}, '2026-01-02': {} } }), iso('2026-01-02'));
    assert.equal(earliestEvidenceDate({}), null);
    const withJournal = earliestEvidenceDate({ journal: [{ createdAt: iso('2025-12-29T08:00:00') }], habitLogs: { '2026-01-02': {} } });
    assert.equal(withJournal, iso('2025-12-29T08:00:00'));
  });
});

describe('v5.3 echo rejection', () => {
  const ended = Date.now() - 300; // the coach's voice ended 300 ms ago
  it('rejects our own voice right after playback', () => {
    assert.equal(looksLikeEcho('keep going you are doing great work today', 'Keep going, you are doing great work today!', ended), true);
  });
  it('accepts genuinely different speech', () => {
    assert.equal(looksLikeEcho('hey coach what should I do next for my workout', 'Keep going, you are doing great work today!', ended), false);
  });
  it('outside the echo window only word-overlap matters', () => {
    const longAgo = Date.now() - 60_000;
    assert.equal(looksLikeEcho('keep going you are doing great work today', 'Keep going, you are doing great work today!', longAgo), true, 'an exact repeat is still an echo');
    assert.equal(looksLikeEcho('what is my water count today', 'Keep going, you are doing great work today!', longAgo), false);
  });
  it('empty inputs never count', () => {
    assert.equal(looksLikeEcho('', 'anything', ended), false);
    assert.equal(looksLikeEcho('something', '', ended), false);
  });
});
