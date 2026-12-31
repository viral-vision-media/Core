import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { CoreData, Reminder } from '../src/types/core';
import { createEmptyData } from '../src/data/seed';
import { isWithinSleepWindow, parseHHMMToMinutes, minutesUntilHHMM } from '../src/utils/date';
import { createSchedulerState, minutesSince, runSchedulerTick, type SchedulerStorage } from '../src/utils/scheduler';
import { looksLikeCoreBackup, normalizeCoreData } from '../src/store/useCoreStore';

function dataWith(overrides: Partial<CoreData> = {}): CoreData {
  const base = createEmptyData('Tester');
  return {
    ...base,
    ...overrides,
    settings: { ...base.settings, stoicAutoVoice: false, ...(overrides.settings || {}) },
  };
}

function at(h: number, m: number, s = 0): Date {
  return new Date(2026, 0, 15, h, m, s);
}

/** Callback recorder with its own storage; `markTriggered` stamps the simulated `now` like the real store. */
function harness(data?: CoreData, now?: Date) {
  const fired: string[] = [];
  const map = new Map<string, string>();
  const storage: SchedulerStorage = {
    get: (k) => map.get(k) ?? null,
    set: (k, v) => void map.set(k, v),
  };
  const cb = {
    storage,
    markTriggered: (id: string) => {
      fired.push(`mark:${id}`);
      const rem = data?.reminders.find((r) => r.id === id);
      if (rem) rem.lastTriggeredAt = (now || new Date()).toISOString();
    },
    fireReminder: (r: Reminder) => fired.push(`rem:${r.id}`),
    triggerAlarm: (alm?: { id?: string }) => fired.push(`alarm:${alm?.id ?? 'wake'}`),
    playHourlyChime: () => fired.push('chime'),
    speak: (t: string) => fired.push(`speak:${t.slice(0, 12)}`),
    openBriefing: (slot: string) => fired.push(`brief:${slot}`),
    openNightAuditPrompt: () => fired.push('audit'),
  };
  const opts = (extra: { resume?: boolean } = {}) => ({ storage, ...extra });
  return { cb, fired, opts };
}

describe('date utils', () => {
  it('treats 23:00 bedtime as 23:00 (not 23:30)', () => {
    assert.equal(isWithinSleepWindow(at(23, 10), '23:00', '06:00'), true);
    assert.equal(isWithinSleepWindow(at(22, 50), '23:00', '06:00'), false);
  });

  it('treats 00:15 bedtime as midnight-ish (not 22:15)', () => {
    assert.equal(isWithinSleepWindow(at(0, 30), '00:15', '06:00'), true);
    assert.equal(isWithinSleepWindow(at(23, 30), '00:15', '06:00'), false);
  });

  it('parses HH:MM with zero parts and falls back on garbage', () => {
    assert.equal(parseHHMMToMinutes('00:00', 99), 0);
    assert.equal(parseHHMMToMinutes('6:05', 99), 365);
    assert.equal(parseHHMMToMinutes('', 99), 99);
    assert.equal(parseHHMMToMinutes('ab:cd', 99), 99);
  });

  it('minutesUntilHHMM wraps to tomorrow', () => {
    assert.equal(minutesUntilHHMM(at(23, 0), '06:00'), 7 * 60);
    assert.equal(minutesUntilHHMM(at(6, 0), '06:00'), 0);
  });
});

describe('scheduler', () => {
  const settings = (extra: Partial<CoreData['settings']> = {}) => ({ alarmEnabled: false, ...extra }) as CoreData['settings'];

  it('fires the morning alarm once at wake time and never again that day', () => {
    const data = dataWith({ settings: settings({ wakeTime: '06:00', alarmEnabled: true }) });
    const state = createSchedulerState();
    const h = harness();
    runSchedulerTick(at(6, 0, 5), data, state, h.cb, h.opts());
    runSchedulerTick(at(6, 0, 40), data, state, h.cb, h.opts());
    runSchedulerTick(at(6, 1, 0), data, state, h.cb, h.opts());
    assert.deepEqual(h.fired, ['alarm:wake']);
  });

  it('catches up a missed alarm on resume within 45 minutes, not after', () => {
    const data = dataWith({ settings: settings({ wakeTime: '06:00', alarmEnabled: true }) });
    const h = harness();
    runSchedulerTick(at(6, 20), data, createSchedulerState(), h.cb, h.opts({ resume: true }));
    assert.deepEqual(h.fired, ['alarm:wake']);
    const late = harness();
    runSchedulerTick(at(7, 30), data, createSchedulerState(), late.cb, late.opts({ resume: true }));
    assert.deepEqual(late.fired, []);
  });

  it('fires a daily reminder once, then stays quiet for the rest of the day', () => {
    const reminder: Reminder = {
      id: 'r1', title: 'Water', category: 'Water', time: '09:00', intervalMinutes: 0, enabled: true,
    };
    const data = dataWith({ reminders: [reminder], settings: settings() });
    const state = createSchedulerState();
    const h = harness(data, at(9, 0, 0));
    runSchedulerTick(at(9, 0, 0), data, state, h.cb, h.opts());
    assert.deepEqual(h.fired, ['mark:r1', 'rem:r1']);
    // Later in the same minute + a resume 20 minutes later: already handled today → nothing.
    const again = harness(data, at(9, 20, 0));
    runSchedulerTick(at(9, 0, 30), data, state, again.cb, again.opts());
    runSchedulerTick(at(9, 20, 0), data, createSchedulerState(), again.cb, again.opts({ resume: true }));
    assert.deepEqual(again.fired, []);
  });

  it('catches up a reminder that was missed while the app was closed (within 30 min)', () => {
    const reminder: Reminder = {
      id: 'r1', title: 'Water', category: 'Water', time: '09:00', intervalMinutes: 0, enabled: true,
    };
    const data = dataWith({ reminders: [reminder], settings: settings() });
    const h = harness(data, at(9, 12, 0));
    runSchedulerTick(at(9, 12, 0), data, createSchedulerState(), h.cb, h.opts({ resume: true }));
    assert.deepEqual(h.fired, ['mark:r1', 'rem:r1']);
    const late = harness(data, at(10, 30, 0));
    runSchedulerTick(at(10, 30, 0), data, createSchedulerState(), late.cb, late.opts({ resume: true }));
    assert.deepEqual(late.fired, []);
  });

  it('snoozed reminders fire when the snooze expires', () => {
    const now = at(10, 0, 0);
    const reminder: Reminder = {
      id: 'r2', title: 'Stretch', category: 'Posture', time: '09:00', intervalMinutes: 0, enabled: true,
      snoozedUntil: new Date(now.getTime() - 1000).toISOString(),
    };
    const data = dataWith({ reminders: [reminder], settings: settings() });
    const h = harness(data, now);
    runSchedulerTick(now, data, createSchedulerState(), h.cb, h.opts());
    assert.deepEqual(h.fired, ['mark:r2', 'rem:r2']);
  });

  it('fires custom alarms once per day per alarm', () => {
    const data = dataWith({
      customAlarms: [{ id: 'a1', label: 'Gym', time: '17:30', enabled: true }],
      settings: settings(),
    });
    const state = createSchedulerState();
    const h = harness();
    runSchedulerTick(at(17, 30, 10), data, state, h.cb, h.opts());
    runSchedulerTick(at(17, 30, 50), data, state, h.cb, h.opts());
    assert.deepEqual(h.fired, ['alarm:a1']);
  });

  it('does not double-ring a custom alarm that mirrors the primary wake alarm', () => {
    const data = dataWith({
      customAlarms: [
        { id: 'alm_wake', label: 'Rise', time: '06:00', enabled: true },
        { id: 'a2', label: 'Pill', time: '06:00', enabled: true, hardUnlock: false },
      ],
      settings: settings({ wakeTime: '06:00', alarmEnabled: true }),
    });
    const h = harness();
    runSchedulerTick(at(6, 0, 0), data, createSchedulerState(), h.cb, h.opts());
    assert.deepEqual(h.fired, ['alarm:wake']);
  });

  it('fires interval reminders once the interval has elapsed', () => {
    const reminder: Reminder = {
      id: 'r3', title: 'Sip', category: 'Water', time: '09:00', intervalMinutes: 60, enabled: true,
      lastTriggeredAt: at(9, 0, 0).toISOString(),
    };
    const data = dataWith({ reminders: [reminder], settings: settings() });
    const h = harness(data, at(10, 1, 0));
    runSchedulerTick(at(10, 1, 0), data, createSchedulerState(), h.cb, h.opts());
    assert.deepEqual(h.fired, ['mark:r3', 'rem:r3']);
    const early = harness(data, at(9, 30, 0));
    runSchedulerTick(at(9, 30, 0), data, createSchedulerState(), early.cb, early.opts());
    assert.deepEqual(early.fired, []);
  });

  it('minutesSince is negative before and positive after the time', () => {
    assert.equal(minutesSince('08:00', at(7, 0)), -60);
    assert.equal(minutesSince('08:00', at(9, 30)), 90);
  });
});

describe('backup normalisation', () => {
  it('rejects data that is not a Core backup', () => {
    assert.equal(normalizeCoreData(null), null);
    assert.equal(normalizeCoreData({}), null);
    assert.equal(looksLikeCoreBackup({ settings: {}, habits: [] }), false); // no owner name → not ours
    assert.equal(looksLikeCoreBackup({ settings: { name: 'Sam' }, habits: [] }), true);
    assert.equal(looksLikeCoreBackup('hello'), false);
  });

  it('fills every collection for a partial but genuine backup', () => {
    const result = normalizeCoreData({ settings: { name: 'Sam' }, habits: [], dailyLogs: {} });
    assert.ok(result);
    assert.equal(result.settings.name, 'Sam');
    assert.equal(Array.isArray(result.focusSessions), true);
    assert.ok(result.settings.modules);
    assert.ok(result.settings.waterGoalMl >= 500);
  });

  it('v5: keeps lists empty instead of re-injecting prebuilt reminders, quit clocks, boosters and alarms', () => {
    const result = normalizeCoreData({ settings: { name: 'Sam' }, habits: [], dailyLogs: {}, reminders: [], quitHabits: [], healthBoosters: [], customAlarms: [] });
    assert.ok(result);
    assert.deepEqual(result.reminders, []);
    assert.deepEqual(result.quitHabits, []);
    assert.deepEqual(result.healthBoosters, []);
    assert.deepEqual(result.customAlarms, []);
    assert.deepEqual(result.reminderLogs, {});
    assert.deepEqual(result.scoreSamples, {});
    assert.equal(result.settings.clockMode, 'auto');
    assert.equal(result.settings.missedTracking, true);
  });

  it('v5: a fresh install starts completely empty', () => {
    const fresh = createEmptyData('New');
    assert.deepEqual(fresh.habits, []);
    assert.deepEqual(fresh.reminders, []);
    assert.deepEqual(fresh.quitHabits, []);
    assert.deepEqual(fresh.healthBoosters, []);
    assert.deepEqual(fresh.customAlarms, []);
    assert.deepEqual(fresh.settings.trainingSchedule, []);
    assert.equal(fresh.settings.schemaVersion, 5);
    assert.equal(fresh.settings.onboarded, false);
  });

  it('clamps an out-of-range water goal', () => {
    const result = normalizeCoreData({ settings: { name: 'Sam', waterGoalMl: 99999 }, habits: [] });
    assert.ok(result);
    assert.equal(result.settings.waterGoalMl, 6000);
  });
});
