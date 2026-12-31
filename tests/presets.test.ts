/**
 * Preset library unit tests — structure of the reminder / habit presets and the preset → data mappers.
 * Pure data only (no storage, no network, no AI keys). Run: npm test
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Habit, HabitCategory, HabitFrequency, Reminder, ReminderCategory, ReminderFrequency } from '../src/types/core';
import type { PresetGroup, ReminderPreset } from '../src/utils/reminderPresets';
import { HABIT_PRESETS, PRESET_GROUPS, REMINDER_PRESETS, presetToHabit, presetToReminder, presetsInGroup, reminderMatchesPreset } from '../src/utils/reminderPresets';

// Allowed values, listed here independently of the source so a typo in the data fails at runtime, not only in the types.
const CATEGORIES: ReminderCategory[] = ['Water', 'Breathing', 'Gym', 'Focus', 'Sleep', 'Stoic', 'Meal', 'Care', 'Room', 'Wake', 'Posture', 'Medicine', 'Activity', 'General'];
const FREQUENCIES: ReminderFrequency[] = ['daily', 'weekly', 'monthly', 'once'];
const GROUPS: PresetGroup[] = ['Morning', 'Health', 'Focus & Work', 'Meals', 'Evening', 'Sleep', 'Weekly', 'Monthly', 'Money', 'Mind'];
const HABIT_CATEGORIES: HabitCategory[] = ['Health', 'Mind', 'Work', 'Growth'];
const HABIT_FREQUENCIES: HabitFrequency[] = ['daily', 'weekly', 'monthly'];

/** Presets each group must offer at least (product spec). */
const GROUP_MINIMUMS: Record<PresetGroup, number> = { Morning: 8, Health: 8, 'Focus & Work': 8, Meals: 6, Evening: 6, Sleep: 6, Weekly: 6, Monthly: 6, Money: 4, Mind: 6 };

/** Inclusive hour window (24h) inside which a group's reminders make sense for their titles. */
const GROUP_HOURS: Record<PresetGroup, [number, number]> = { Morning: [5, 12], Health: [8, 23], 'Focus & Work': [8, 18], Meals: [7, 21], Evening: [17, 23], Sleep: [13, 23], Weekly: [7, 21], Monthly: [8, 21], Money: [8, 23], Mind: [7, 22] };

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const REMINDER_ID = /^rp-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HABIT_ID = /^hp-[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Fields of `Reminder` that a preset never sets — the library-only ones plus everything owned by the store. */
const NOT_FROM_PRESET = ['id', 'group', 'emoji', 'oneOffDate', 'createdAt', 'lastTriggeredAt', 'snoozedUntil', 'medicineId', 'createdByAi'];

const hourOf = (time: string) => Number(time.slice(0, 2));
const byId = (id: string): ReminderPreset => {
  const p = REMINDER_PRESETS.find((x) => x.id === id);
  assert.ok(p, `missing reminder preset ${id}`);
  return p;
};
/** Reads a value as untyped data so union members are really checked at runtime. */
const raw = (value: unknown): Record<string, unknown> => value as Record<string, unknown>;

describe('preset library: reminder presets', () => {
  it('lists the ten groups in display order and uses unique kebab-case ids', () => {
    assert.deepEqual(PRESET_GROUPS, GROUPS);
    assert.equal(new Set(PRESET_GROUPS).size, GROUPS.length);
    const ids = REMINDER_PRESETS.map((p) => p.id);
    assert.equal(new Set(ids).size, ids.length, 'reminder preset ids must be unique');
    for (const id of ids) assert.match(id, REMINDER_ID, id);
  });

  it('ships at least 64 presets and fills every group to its minimum', () => {
    assert.ok(REMINDER_PRESETS.length >= 64, `only ${REMINDER_PRESETS.length} presets`);
    for (const g of GROUPS) {
      const n = presetsInGroup(g).length;
      assert.ok(n >= GROUP_MINIMUMS[g], `${g}: ${n} presets, want at least ${GROUP_MINIMUMS[g]}`);
    }
    // every preset sits in a listed group, so nothing is unreachable in the picker
    assert.equal(GROUPS.reduce((n, g) => n + presetsInGroup(g).length, 0), REMINDER_PRESETS.length);
  });

  it('uses titles that are unique, trimmed and non-empty', () => {
    const titles = REMINDER_PRESETS.map((p) => p.title.trim().toLowerCase());
    assert.equal(new Set(titles).size, titles.length, 'titles must be unique: reminders are matched to presets by title');
    for (const p of REMINDER_PRESETS) {
      assert.ok(p.title.length > 0 && p.title === p.title.trim(), `${p.id}: empty or padded title`);
      assert.doesNotMatch(p.title, /\s{2,}/, `${p.id}: doubled whitespace in title`);
    }
  });

  it('only uses known categories, frequencies and groups', () => {
    for (const p of REMINDER_PRESETS) {
      const r = raw(p);
      assert.ok(CATEGORIES.includes(r.category as ReminderCategory), `${p.id}: unknown category ${String(r.category)}`);
      assert.ok(FREQUENCIES.includes(r.frequency as ReminderFrequency), `${p.id}: unknown frequency ${String(r.frequency)}`);
      assert.ok(GROUPS.includes(r.group as PresetGroup), `${p.id}: unknown group ${String(r.group)}`);
      assert.equal(typeof r.strict, 'boolean', `${p.id}: strict must be a boolean`);
      assert.equal(typeof r.speakAI, 'boolean', `${p.id}: speakAI must be a boolean`);
    }
    for (const f of ['daily', 'weekly', 'monthly'] as const) assert.ok(REMINDER_PRESETS.some((p) => p.frequency === f), `no ${f} presets`);
  });

  it('stores every time as a 24-hour HH:MM string', () => {
    for (const p of REMINDER_PRESETS) assert.match(p.time, TIME, `${p.id}: "${p.time}" is not HH:MM`);
  });

  it('keeps the weekly, monthly and daily recurrence fields apart', () => {
    for (const p of REMINDER_PRESETS) {
      if (p.frequency === 'weekly') {
        const days = p.repeatDays;
        assert.ok(days, `${p.id}: weekly preset without repeatDays`);
        assert.ok(days.length >= 1 && days.length <= 6, `${p.id}: weekly preset needs 1..6 repeatDays`);
        assert.equal(new Set(days).size, days.length, `${p.id}: repeated weekday`);
        for (const d of days) assert.ok(Number.isInteger(d) && d >= 0 && d <= 6, `${p.id}: weekday ${d} is not 0..6`);
        assert.equal(p.dayOfMonth, undefined, `${p.id}: weekly preset must not carry dayOfMonth`);
      } else if (p.frequency === 'monthly') {
        const day = p.dayOfMonth;
        assert.ok(day !== undefined && Number.isInteger(day) && day >= 1 && day <= 28, `${p.id}: monthly preset needs dayOfMonth 1..28`);
        assert.equal(p.repeatDays, undefined, `${p.id}: monthly preset must not carry repeatDays`);
      } else {
        assert.equal(p.repeatDays, undefined, `${p.id}: ${p.frequency} preset must not carry repeatDays`);
        assert.equal(p.dayOfMonth, undefined, `${p.id}: ${p.frequency} preset must not carry dayOfMonth`);
      }
    }
  });

  it('keeps coach lines within 120 characters and gives every spoken preset one', () => {
    for (const p of REMINDER_PRESETS) {
      if (p.aiNote !== undefined) {
        assert.ok(p.aiNote.length > 0 && p.aiNote === p.aiNote.trim(), `${p.id}: empty or padded aiNote`);
        assert.ok(p.aiNote.length <= 120, `${p.id}: aiNote is ${p.aiNote.length} characters`);
      }
      if (p.speakAI) assert.ok(p.aiNote, `${p.id}: speaks but has no aiNote to say`);
    }
  });

  it('schedules the repeating nudges as daily presets with the agreed intervals', () => {
    const intervals: Record<string, number> = { 'rp-posture-reset': 60, 'rp-hydration-check': 90, 'rp-stand-and-walk': 120, 'rp-pomodoro': 30, 'rp-20-20-20': 20, 'rp-box-breathing': 180 };
    for (const [id, minutes] of Object.entries(intervals)) {
      const p = byId(id);
      assert.equal(p.frequency, 'daily', id);
      assert.equal(p.intervalMinutes, minutes, id);
    }
    for (const p of REMINDER_PRESETS) {
      assert.ok(Number.isInteger(p.intervalMinutes) && p.intervalMinutes >= 0, `${p.id}: bad intervalMinutes`);
      if (p.intervalMinutes > 0) assert.equal(p.frequency, 'daily', `${p.id}: an interval repeats within one day`);
      // a strict modal or a voice every few minutes would be unbearable
      if (p.intervalMinutes > 0 && p.intervalMinutes <= 30) {
        assert.equal(p.strict, false, `${p.id}: frequent nudges must stay soft`);
        assert.equal(p.speakAI, false, `${p.id}: frequent nudges must stay silent`);
      }
    }
  });

  it('pins the weekly and monthly presets the spec names', () => {
    const weekly: Array<[id: string, time: string, days: number[]]> = [
      ['rp-weekly-review', '17:00', [6]], // Saturday
      ['rp-weigh-in', '07:30', [1]], // Monday
      ['rp-clean-room', '10:00', [0]], // Sunday
      ['rp-call-family', '18:00', [0]],
      ['rp-meal-prep', '16:00', [0]],
      ['rp-plan-the-week', '20:30', [0]],
      ['rp-weekly-budget-check', '20:00', [5]], // Friday
      ['rp-groceries-list', '18:30', [5]],
    ];
    for (const [id, time, days] of weekly) {
      const p = byId(id);
      assert.equal(p.frequency, 'weekly', id);
      assert.equal(p.time, time, id);
      assert.deepEqual(p.repeatDays, days, id);
    }
    const monthly: Array<[id: string, time: string, day: number]> = [
      ['rp-pay-bills', '09:00', 1],
      ['rp-savings-transfer', '10:00', 1],
      ['rp-change-toothbrush', '08:00', 1],
      ['rp-deep-clean', '10:00', 7],
      ['rp-haircut-check', '12:00', 14],
      ['rp-backup-photos', '19:00', 15],
      ['rp-review-monthly-goals', '20:00', 28],
    ];
    for (const [id, time, day] of monthly) {
      const p = byId(id);
      assert.equal(p.frequency, 'monthly', id);
      assert.equal(p.time, time, id);
      assert.equal(p.dayOfMonth, day, id);
    }
  });

  it('schedules each group inside the hours its titles imply', () => {
    for (const p of REMINDER_PRESETS) {
      const [from, to] = GROUP_HOURS[p.group];
      const h = hourOf(p.time);
      assert.ok(h >= from && h <= to, `${p.id} (${p.group}) is at ${p.time}, outside ${from}:00-${to}:59`);
    }
  });

  it('makes the wake and sleep anchors strict while nudges stay soft', () => {
    for (const p of REMINDER_PRESETS) if (/lights out|in bed|out of bed/i.test(p.title)) assert.equal(p.strict, true, `${p.id} is an anchor`);
    for (const id of ['rp-wake-up', 'rp-make-bed', 'rp-evening-medicine']) assert.equal(byId(id).strict, true, id);
    assert.ok(REMINDER_PRESETS.filter((p) => p.strict).length >= 8, 'too few strict anchors');
    assert.ok(REMINDER_PRESETS.filter((p) => !p.strict).length >= 8, 'too few soft nudges');
    assert.ok(REMINDER_PRESETS.some((p) => p.speakAI) && REMINDER_PRESETS.some((p) => !p.speakAI));
  });

  it('gives every preset a real emoji', () => {
    for (const p of REMINDER_PRESETS) {
      assert.ok(p.emoji.length > 0, `${p.id}: no emoji`);
      assert.doesNotMatch(p.emoji, /[A-Za-z0-9]/, `${p.id}: "${p.emoji}" is not an emoji`);
    }
  });
});

describe('preset library: habit presets', () => {
  it('uses unique kebab-case ids and unique titles', () => {
    const ids = HABIT_PRESETS.map((h) => h.id);
    assert.equal(new Set(ids).size, ids.length, 'habit preset ids must be unique');
    for (const id of ids) assert.match(id, HABIT_ID, id);
    const titles = HABIT_PRESETS.map((h) => h.title.trim().toLowerCase());
    assert.equal(new Set(titles).size, titles.length, 'habit titles must be unique');
    for (const h of HABIT_PRESETS) assert.ok(h.title.length > 0 && h.title === h.title.trim(), `${h.id}: empty or padded title`);
    // no preset collides with a reminder preset either
    assert.equal(new Set([...ids, ...REMINDER_PRESETS.map((p) => p.id)]).size, ids.length + REMINDER_PRESETS.length);
  });

  it('ships at least 36 habits with at least 8 weekly and 6 monthly ones', () => {
    assert.ok(HABIT_PRESETS.length >= 36, `only ${HABIT_PRESETS.length} habits`);
    const count = (f: HabitFrequency) => HABIT_PRESETS.filter((h) => h.frequency === f).length;
    assert.ok(count('daily') >= 1, 'no daily habits');
    assert.ok(count('weekly') >= 8, `only ${count('weekly')} weekly habits`);
    assert.ok(count('monthly') >= 6, `only ${count('monthly')} monthly habits`);
  });

  it('only uses known categories, types and frequencies', () => {
    for (const h of HABIT_PRESETS) {
      const r = raw(h);
      assert.ok(HABIT_CATEGORIES.includes(r.category as HabitCategory), `${h.id}: unknown category ${String(r.category)}`);
      assert.ok(HABIT_FREQUENCIES.includes(r.frequency as HabitFrequency), `${h.id}: unknown frequency ${String(r.frequency)}`);
      assert.ok(r.type === 'boolean' || r.type === 'target', `${h.id}: unknown type ${String(r.type)}`);
      assert.equal(typeof r.title, 'string', h.id);
      assert.equal(typeof r.why, 'string', h.id);
    }
  });

  it('pairs the target with the habit type', () => {
    for (const h of HABIT_PRESETS) {
      if (h.type === 'boolean') {
        assert.equal(h.target, 1, `${h.id}: a boolean habit is done once`);
      } else {
        assert.ok(Number.isInteger(h.target) && h.target >= 2, `${h.id}: a target habit needs a goal of 2 or more`);
        assert.ok(h.unit.length > 0, `${h.id}: a target habit needs a unit`);
      }
    }
  });

  it('explains the benefit in 80 characters or fewer and carries an emoji', () => {
    for (const h of HABIT_PRESETS) {
      assert.ok(h.why.length > 0 && h.why === h.why.trim(), `${h.id}: empty or padded why`);
      assert.ok(h.why.length <= 80, `${h.id}: why is ${h.why.length} characters`);
      assert.ok(h.emoji.length > 0, `${h.id}: no emoji`);
      assert.doesNotMatch(h.emoji, /[A-Za-z0-9]/, `${h.id}: "${h.emoji}" is not an emoji`);
    }
  });
});

describe('preset library: mappers', () => {
  it('presetsInGroup returns only that group, and nothing for an unknown group', () => {
    for (const g of GROUPS) {
      const list = presetsInGroup(g);
      assert.ok(list.length > 0, `${g}: empty`);
      for (const p of list) assert.equal(p.group, g, p.id);
      assert.deepEqual(list, REMINDER_PRESETS.filter((p) => p.group === g), g);
    }
    assert.deepEqual(presetsInGroup('Nope' as PresetGroup), []);
    assert.notEqual(presetsInGroup('Morning'), presetsInGroup('Morning'), 'must hand out a fresh list');
  });

  it('presetToReminder maps every preset onto an enabled reminder without library fields', () => {
    for (const p of REMINDER_PRESETS) {
      const r = presetToReminder(p);
      assert.equal(r.enabled, true, p.id);
      assert.equal(r.title, p.title, p.id);
      assert.equal(r.category, p.category, p.id);
      assert.equal(r.time, p.time, p.id);
      assert.equal(r.frequency, p.frequency, p.id);
      assert.equal(r.intervalMinutes, p.intervalMinutes, p.id);
      assert.equal(r.strict, p.strict, p.id);
      assert.equal(r.speakAI, p.speakAI, p.id);
      assert.equal(r.aiNote, p.aiNote, p.id);
      assert.equal(r.dayOfMonth, p.dayOfMonth, p.id);
      if (p.repeatDays) assert.deepEqual(r.repeatDays, p.repeatDays, p.id);
      else assert.equal(r.repeatDays, undefined, p.id);
      for (const key of NOT_FROM_PRESET) assert.equal(key in r, false, `${p.id}: "${key}" must not come from a preset`);
    }
  });

  it('presetToReminder produces exactly the reminder shape for each cadence', () => {
    const pick = (test: (p: ReminderPreset) => boolean, what: string): ReminderPreset => {
      const p = REMINDER_PRESETS.find(test);
      assert.ok(p, `the library has no ${what} preset`);
      return p;
    };
    const base = (p: ReminderPreset) => ({ title: p.title, category: p.category, time: p.time, frequency: p.frequency, intervalMinutes: p.intervalMinutes, enabled: true, strict: p.strict, speakAI: p.speakAI });

    const daily = pick((p) => p.frequency === 'daily' && !p.intervalMinutes && !!p.aiNote && !p.strict && !p.speakAI, 'plain daily');
    assert.deepEqual(presetToReminder(daily), { ...base(daily), aiNote: daily.aiNote });

    const interval = pick((p) => p.intervalMinutes > 0 && !!p.aiNote, 'interval');
    assert.deepEqual(presetToReminder(interval), { ...base(interval), aiNote: interval.aiNote });

    const weekly = pick((p) => p.frequency === 'weekly' && !!p.aiNote, 'weekly');
    assert.deepEqual(presetToReminder(weekly), { ...base(weekly), aiNote: weekly.aiNote, repeatDays: weekly.repeatDays });

    const monthly = pick((p) => p.frequency === 'monthly' && !!p.aiNote, 'monthly');
    assert.deepEqual(presetToReminder(monthly), { ...base(monthly), aiNote: monthly.aiNote, dayOfMonth: monthly.dayOfMonth });

    // a one-off (the library ships none) becomes a plain reminder whose date the caller sets later
    const once: ReminderPreset = { id: 'rp-once-example', title: 'Book a dentist appointment', category: 'General', time: '09:00', frequency: 'once', intervalMinutes: 0, strict: false, speakAI: false, group: 'Health', emoji: '🦷' };
    assert.deepEqual(presetToReminder(once), { title: 'Book a dentist appointment', category: 'General', time: '09:00', frequency: 'once', intervalMinutes: 0, enabled: true, strict: false, speakAI: false });
  });

  it('copies repeatDays so the library cannot be edited through a reminder', () => {
    const p = byId('rp-deep-work');
    const r = presetToReminder(p);
    assert.deepEqual(r.repeatDays, [1, 2, 3, 4, 5]);
    assert.ok(r.repeatDays);
    assert.notEqual(r.repeatDays, p.repeatDays);
    r.repeatDays.push(0);
    assert.deepEqual(p.repeatDays, [1, 2, 3, 4, 5], 'editing the reminder changed the preset');
  });

  it('presetToHabit maps every preset and leaves id and createdAt to the caller', () => {
    for (const p of HABIT_PRESETS) {
      const h = presetToHabit(p);
      assert.deepEqual(h, { title: p.title, category: p.category, type: p.type, target: p.target, unit: p.unit, frequency: p.frequency }, p.id);
      assert.equal('id' in h, false, p.id);
      assert.equal('createdAt' in h, false, p.id);
    }
    const first = HABIT_PRESETS[0];
    assert.ok(first);
    const habit: Habit = { id: 'hab_1', createdAt: '2027-01-01T00:00:00.000Z', ...presetToHabit(first) };
    assert.equal(habit.title, first.title);
  });

  it('reminderMatchesPreset compares titles case-insensitively after trimming', () => {
    const p = byId('rp-drink-water');
    assert.equal(reminderMatchesPreset({ title: p.title }, p), true);
    assert.equal(reminderMatchesPreset({ title: '  DRINK A GLASS OF WATER\t' }, p), true);
    assert.equal(reminderMatchesPreset({ title: 'drink a glass of water\n' }, p), true);
    assert.equal(reminderMatchesPreset({ title: p.title }, { ...p, title: `  ${p.title.toUpperCase()}  ` }), true);
    assert.equal(reminderMatchesPreset({ title: 'Drink two glasses of water' }, p), false);
    assert.equal(reminderMatchesPreset({ title: 'Water' }, p), false);
    assert.equal(reminderMatchesPreset({ title: '' }, p), false);
    // works on real reminders, fresh from the mapper or loaded from storage
    const stored: Reminder = { id: 'rem_1', ...presetToReminder(p) };
    assert.equal(reminderMatchesPreset(stored, p), true);
    assert.equal(reminderMatchesPreset({ ...stored, title: ' drink a glass of water ' }, p), true);
    assert.equal(reminderMatchesPreset({ ...stored, title: 'Drink a glass of milk' }, p), false);
    // library titles never collide with each other
    for (const a of REMINDER_PRESETS) for (const b of REMINDER_PRESETS) assert.equal(reminderMatchesPreset(a, b), a === b, `${a.id} matches ${b.id}`);
  });
});
