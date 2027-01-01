/**
 * v4 unit tests — rank/badges, run mode, insights, urge-risk forecast, encrypted backups,
 * journal prompts and accents. Pure logic only (no network, no AI keys). Run: npm test
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { CoreData, Habit, RoutineStep, TriggerLog } from '../src/types/core';
import { createEmptyData } from '../src/data/seed';
import { addDays } from '../src/utils/date';
import { BADGES, levelFloor, levelForXp, newBadgeIds, rankLine, rankState, rankStats, rankTitle, xpBreakdown } from '../src/utils/xp';
import { completeLine, formatCountdown, nextStepIndex, runModeTotalMinutes, stepLine, stepSeconds, timeUpLine } from '../src/utils/runMode';
import { buildInsights, dayStats, heatmap12w } from '../src/utils/insights';
import { formatMinutesAway, shieldDue, shieldKey, shieldLine, shieldReminderTime, topRiskWindow } from '../src/utils/urgeRisk';
import { DecryptError, decryptText, encryptText, isEncryptedBackup, passphraseProblem } from '../src/utils/secureBackup';
import { promptsFor } from '../src/utils/journalPrompts';
import { ACCENTS, accentMetaColor, isAccent } from '../src/utils/accents';
import { cleanDays } from '../src/utils/quitEngine';

const habit = (id: string, title: string, target = 1, type: 'boolean' | 'target' = 'boolean'): Habit => ({ id, title, category: 'Health', type, target, unit: type === 'boolean' ? '' : 'x', createdAt: '' });
const T = '2026-12-31T12:00:00.000Z';

function rankedFixture(): CoreData {
  const d = createEmptyData('Ada');
  d.habits = [habit('h1', 'Read'), habit('h2', 'Train'), habit('h3', 'Water')];
  // 8 perfect days ending today, then a gap
  for (let i = 0; i < 8; i++) d.habitLogs[addDays('2026-12-31', -i)] = { h1: 1, h2: 1, h3: 1 };
  d.habitLogs['2026-12-10'] = { h1: 1 };
  d.dailyLogs['2026-12-30'] = { ...d.dailyLogs['2026-12-30'], waterMl: 3000, focusMinutes: 30, pagesRead: 40, mood: 4, gratitude: 'family', sleepHours: 7.5 };
  d.dailyLogs['2026-12-29'] = { ...d.dailyLogs['2026-12-29'], waterMl: 3100, workoutMinutes: 20, focusMinutes: 60, mood: 2, sleepHours: 5 };
  d.workoutLogs = [{ id: 'w1', date: '2026-12-29', exerciseId: 'pushups', exerciseName: 'Push-Ups', category: 'Upper', amount: 30, unit: 'reps', sets: 3, calories: 20, timestamp: T }];
  d.goals = [{ id: 'g1', title: 'Read 10 books', category: 'Learning', targetDate: '2027-01-01', current: 10, target: 10, unit: 'books', milestones: [] }];
  d.quitHabits = [{ id: 'q1', title: 'No scrolling', category: 'Bad Scroll', startedAt: '2026-12-24T08:00:00.000Z', dailyCost: 0, dailyMinutesWasted: 60, cravingsDefeated: 4, resets: 0, why: 'I want my evenings back', replacement: 'Read' }];
  return d;
}

describe('v4 rank & badges', () => {
  it('maps XP to levels with growing floors and caps', () => {
    assert.equal(levelFloor(1), 0);
    assert.equal(levelFloor(2), 100);
    assert.equal(levelFloor(5), 1000);
    assert.equal(levelForXp(0), 1);
    assert.equal(levelForXp(99), 1);
    assert.equal(levelForXp(100), 2);
    assert.equal(levelForXp(4499), 9);
    assert.equal(levelForXp(4500), 10);
    assert.equal(levelForXp(10_000_000), 50);
    assert.equal(rankTitle(1), 'Drifter');
    assert.equal(rankTitle(10), 'Unbreakable');
    assert.equal(rankTitle(99), 'Unbreakable');
  });

  it('counts stats from the history', () => {
    const s = rankStats(rankedFixture());
    assert.equal(s.habitDone, 25); // 8 × 3 + 1
    assert.equal(s.longestStreak, 8);
    assert.equal(s.perfectDays, 8);
    assert.equal(s.workoutDays, 1);
    assert.equal(s.sets, 3);
    assert.equal(s.waterDays, 2);
    assert.equal(s.pagesRead, 40);
    assert.equal(s.goalsDone, 1);
    // clock-dependent: the quit habit started 24 Dec 08:00Z, so the count grows every day after that
    assert.equal(s.cleanDays, cleanDays('2026-12-24T08:00:00.000Z'));
    assert.equal(s.cravings, 4);
  });

  it('awards XP per source and reports locked / unlocked badges', () => {
    const d = rankedFixture();
    const xp = xpBreakdown(d);
    assert.equal(xp.habits, 250);
    assert.equal(xp.workouts, 6);
    assert.equal(xp.focus, 18); // 90 focus minutes → 18
    assert.equal(xp.water, 10);
    assert.equal(xp.perfect, 200);
    assert.equal(xp.goals, 20);
    const state = rankState(d);
    assert.equal(state.level, 3); // 250 + 6 + 18 + 10 + 200 + quit (4×5 + 7×2 = 34) + 20 = 538 → floors 300 = L3, 600 = L4
    const byId = Object.fromEntries(state.badges.map((b) => [b.id, b.unlocked]));
    assert.equal(byId['first-step'], true);
    assert.equal(byId['seven-straight'], true);
    assert.equal(byId['thirty-club'], false);
    assert.equal(byId['iron-week'], true);
    assert.equal(byId['first-reps'], true);
    assert.equal(byId['hydration-hero'], false);
    assert.equal(byId['goal-getter'], true);
    assert.equal(byId['clean-seven'], true);
    assert.equal(state.unlocked, state.badges.filter((b) => b.unlocked).length);
    assert.equal(state.badges.length, BADGES.length);
    assert.equal(state.xp, Object.values(xp).reduce((n, v) => n + v, 0));
    assert.match(rankLine(state), /^Rank: level \d+ \w+ · \d+ XP · \d+\/\d+ badges$/);
  });

  it('lists only unseen unlocked badges and tolerates a missing log', () => {
    const state = rankState(rankedFixture());
    const fresh = newBadgeIds(state, undefined);
    assert.ok(fresh.length >= 5);
    assert.deepEqual(newBadgeIds(state, state.badges.filter((b) => b.unlocked).map((b) => ({ id: b.id }))), []);
    const seenOne = state.badges.filter((b) => b.unlocked && b.id !== 'first-step').map((b) => ({ id: b.id }));
    assert.deepEqual(newBadgeIds(state, seenOne), ['first-step']);
  });

  it('gives an empty profile level 1 with no badges and no XP', () => {
    const state = rankState(createEmptyData('Ada'));
    assert.equal(state.xp, 0);
    assert.equal(state.level, 1);
    assert.equal(state.unlocked, 0);
    assert.equal(state.nextLevel, 2);
    assert.equal(state.progress, 0);
  });
});

describe('v4 run mode', () => {
  const steps: RoutineStep[] = [
    { id: 'a', title: 'Cold shower', minutes: 3, done: false },
    { id: 'b', title: 'Read 10 pages', minutes: 0, done: true },
    { id: 'c', title: 'Stretch', minutes: 5, done: false },
  ];
  it('finds the next open step and totals the plan', () => {
    assert.equal(nextStepIndex(steps, 0), 0);
    assert.equal(nextStepIndex(steps, 1), 2);
    assert.equal(nextStepIndex(steps, 2), 2);
    assert.equal(nextStepIndex(steps, 3), -1);
    assert.equal(runModeTotalMinutes(steps), 8);
  });
  it('gives each step a countdown and spoken lines', () => {
    assert.equal(stepSeconds(steps, 0), 180);
    assert.equal(stepSeconds(steps, 1), Math.max(20, Math.round((8 * 60) / 3))); // no duration → average
    assert.equal(stepSeconds([{ id: 'x', title: 'Free', minutes: 0, done: false }], 0), 45);
    assert.equal(stepLine('x', 0, 3, steps), 'Step 1 of 3: Cold shower. 3 minutes.');
    assert.equal(stepLine('x', 1, 3, steps), 'Step 2 of 3: Read 10 pages. go at your pace.');
    assert.equal(timeUpLine('Stretch'), 'Time. Next: Stretch.');
    assert.equal(timeUpLine(null), 'Time. Finish strong.');
    assert.equal(completeLine('Morning', steps), 'Morning complete — 8 minutes, all steps done. Locked in.');
    assert.equal(formatCountdown(65), '1:05');
    assert.equal(formatCountdown(-3), '0:00');
  });
});

describe('v4 insights', () => {
  const now = new Date('2026-12-31T10:00:00.000Z');
  it('stays silent until there is enough data', () => {
    assert.deepEqual(buildInsights(createEmptyData('Ada'), now), []);
    const d = createEmptyData('Ada');
    d.habits = [habit('h1', 'Read')];
    for (let i = 0; i < 4; i++) d.habitLogs[addDays('2026-12-31', -i)] = { h1: 1 };
    assert.deepEqual(buildInsights(d, now), []);
  });

  it('builds a 12-week strip with -1 for untracked days and 1 for perfect days', () => {
    const cells = heatmap12w(rankedFixture(), '2026-12-31');
    assert.equal(cells.length, 84);
    assert.equal(cells[83], 1); // today: 3/3
    assert.equal(cells[0], -1); // 12 weeks ago: nothing
    assert.equal(cells.filter((c) => c === 1).length, 8);
  });

  it('reports consistency, a streak and sleep / water facts', () => {
    const d = rankedFixture();
    // a second month with low completion and short sleep so the trend compares
    for (let i = 30; i < 58; i++) d.habitLogs[addDays('2026-12-31', -i)] = { h1: 1 };
    const cards = buildInsights(d, now);
    const ids = cards.map((c) => c.id);
    assert.ok(ids.includes('trend') || ids.includes('weekday-best'));
    assert.ok(ids.includes('streak'));
    assert.ok(cards.length <= 6);
    for (const c of cards) assert.ok(c.title && c.detail && ['good', 'bad', 'info'].includes(c.tone));
    const streak = cards.find((c) => c.id === 'streak')!;
    assert.match(streak.title, /^8-day streak: /);
  });

  it('dayStats tracks mood, gratitude and training flags per day', () => {
    const stats = dayStats(rankedFixture(), '2026-12-31', 3);
    const day = stats.get('2026-12-30')!;
    assert.equal(day.gratitude, true);
    assert.equal(day.mood, 4);
    assert.equal(day.waterGoal, true);
    assert.equal(stats.get('2026-12-29')?.trained, true);
    assert.equal(stats.size, 3);
  });
});

describe('v4 urge-risk forecast', () => {
  const trig = (dayIso: string, hour: number, kind: 'urge' | 'relapse' | 'defeated'): TriggerLog => ({ id: dayIso + hour, timestamp: dayIso, hour, reason: 'Bored' as never, note: '', kind });
  it('needs at least three urge or relapse logs', () => {
    assert.equal(topRiskWindow(undefined), null);
    assert.equal(topRiskWindow([trig(T, 21, 'urge'), trig(T, 22, 'relapse')]), null);
    assert.equal(topRiskWindow([trig(T, 21, 'defeated'), trig(T, 21, 'defeated'), trig(T, 21, 'defeated')]), null);
  });
  it('finds the top hour and when it next opens', () => {
    const at = (y: number, mo: number, d: number, h: number, mi = 0) => new Date(y, mo, d, h, mi).toISOString(); // local time, like the app
    const now = new Date(2026, 11, 31, 10, 0, 0); // Thursday 10:00
    const events = [trig(at(2026, 11, 30, 21, 5), 21, 'urge'), trig(at(2026, 11, 29, 21, 15), 21, 'relapse'), trig(at(2026, 11, 28, 9, 5), 9, 'urge')];
    const w = topRiskWindow(events, now);
    assert.ok(w);
    assert.equal(w.hour, 21);
    assert.equal(w.count, 2);
    assert.equal(w.weekday, null); // the three logs fall on different weekdays
    assert.equal(w.minutesUntil, 11 * 60);
    assert.equal(formatMinutesAway(w.minutesUntil ?? 0), 'in 11 h');
    assert.equal(formatMinutesAway(75), 'in 1 h 15 min');
    assert.equal(formatMinutesAway(0), 'now');
    // already past the hour today → tomorrow
    const late = topRiskWindow(events, new Date(2026, 11, 31, 22, 0, 0));
    assert.ok(late && late.nextAt);
    assert.equal(late.nextAt.getDate(), 1);
    assert.equal(shieldDue(late), false);
    assert.equal(shieldDue(topRiskWindow(events, new Date(2026, 11, 31, 20, 50, 0))), true); // 10 min before
    assert.equal(shieldDue(topRiskWindow(events, new Date(2026, 11, 31, 20, 44, 0))), false); // 16 min before
    assert.equal(shieldDue(null), false);
    assert.equal(shieldReminderTime(21), '20:45');
    assert.equal(shieldReminderTime(0), '23:45');
    assert.equal(shieldKey(w).length, 13);
    assert.match(shieldLine(w, 'my evenings'), /opens in 15 minutes.*Your why: my evenings$/);
  });
  it('uses the weekday when one day dominates the hour', () => {
    const at = (d: number, h: number, mi = 0) => new Date(2026, 11, d, h, mi).toISOString();
    // four Fridays at 21:00 + one stray Thursday at 21:00 (2026-12-25, 18, 11, 4 are Fridays; 24 is a Thursday)
    const ev = [trig(at(25, 21, 5), 21, 'urge'), trig(at(18, 21, 10), 21, 'relapse'), trig(at(11, 21, 2), 21, 'urge'), trig(at(4, 21, 30), 21, 'urge'), trig(at(24, 21, 30), 21, 'relapse')];
    const w = topRiskWindow(ev, new Date(2026, 11, 31, 10, 0, 0));
    assert.ok(w);
    assert.equal(w.weekday, 5); // Friday × 21 holds 4 of 5 → dominates
    assert.equal(w.count, 4);
    assert.match(w.label, /Fridays around 21:00/);
    assert.ok(w.nextAt && w.nextAt.getDay() === 5);
    assert.equal(w.nextAt.getDate(), 1); // the next Friday is 1 January
  });
});

describe('v4 encrypted backup', () => {
  it('round-trips a payload and rejects a wrong passphrase', async () => {
    const plain = JSON.stringify({ hello: 'Core', rows: Array.from({ length: 5000 }, (_, i) => i) });
    const bundle = await encryptText(plain, 'correct horse battery', 2000);
    assert.equal(isEncryptedBackup(bundle), true);
    assert.doesNotMatch(bundle.data, /Core/);
    assert.equal(await decryptText(bundle, 'correct horse battery'), plain);
    await assert.rejects(() => decryptText(bundle, 'wrong horse battery'), DecryptError);
  });
  it('validates the passphrase and the file shape', () => {
    assert.match(passphraseProblem('abc') || '', /at least 6/);
    assert.match(passphraseProblem('password') || '', /too easy/);
    assert.equal(passphraseProblem('river-stone-42'), null);
    assert.equal(isEncryptedBackup({ format: 'core-backup' }), false);
    assert.equal(isEncryptedBackup(null), false);
    assert.equal(isEncryptedBackup({ format: 'core-enc', data: 'x' }), true);
  });
});

describe('v4 journal prompts & accents', () => {
  it('offers one prompt per field and rotates them daily', () => {
    const a = promptsFor(new Date('2026-06-01T09:00:00.000Z'));
    assert.deepEqual(Object.keys(a).sort(), ['gratitude', 'lesson', 'note', 'win']);
    for (const v of Object.values(a)) assert.ok(v.length > 10 && v.endsWith('…'), v);
    const b = promptsFor(new Date('2026-06-02T09:00:00.000Z'));
    assert.notDeepEqual(a, b);
  });
  it('lists four accents and maps the theme colour', () => {
    assert.deepEqual(ACCENTS.map((a) => a.id), ['teal', 'ocean', 'violet', 'emerald']);
    assert.equal(isAccent('ocean'), true);
    assert.equal(isAccent('pink'), false);
    assert.equal(accentMetaColor('violet'), '#7C3AED');
    assert.equal(accentMetaColor(undefined), '#0D9488');
  });
});
