import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AiProfile, CoreData, Medicine, Reminder } from '../src/types/core';
import { createEmptyData } from '../src/data/seed';
import { BANGLA_WEEKDAYS_SHORT, formatWeekdayShort, parseSpokenTime, toDateKey } from '../src/utils/date';
import { cooldownMsFor, isRotatable, rankProfiles, readRouterSettings } from '../src/services/aiProfiles';
import { adherence, dosesForDate, dosesToday, dueWindow, foodRuleLabel, isMedicineActiveOn, medicineStreak, stockDaysLeft } from '../src/utils/medicines';
import { buildNextUp, evaluateMoment, shouldAskCheckIn } from '../src/utils/coachEngine';
import { parseQuickLocalCommand } from '../src/utils/quickCommand';
import { parseActions, stripActions } from '../src/services/agentTools';
import { normalizeCoreData } from '../src/store/useCoreStore';
import { summarizeActivity } from '../src/utils/activity';
import { tracksForScope } from '../src/utils/music';
import { dueMilestones, riskHours } from '../src/utils/quitEngine';
import { chunkSpeech } from '../src/utils/audio';

function profile(id: string, overrides: Partial<AiProfile> = {}): AiProfile {
  return {
    id,
    label: id.toUpperCase(),
    provider: 'openai',
    baseUrl: 'https://example.test/v1',
    apiKey: 'k-' + id,
    model: 'm',
    caps: ['chat'],
    enabled: true,
    priority: 5,
    tier: 'free',
    ...overrides,
  };
}

describe('AI router', () => {
  it('orders profiles by priority and skips disabled / keyless / wrong-capability ones', () => {
    const ranked = rankProfiles(
      [
        profile('late', { priority: 9 }),
        profile('off', { enabled: false }),
        profile('nokey', { apiKey: '' }),
        profile('tts', { caps: ['tts'] }),
        profile('first', { priority: 1 }),
      ],
      {},
      'chat'
    );
    assert.deepEqual(ranked.map((p) => p.id), ['first', 'late']);
  });

  it('skips profiles in cooldown and respects the day roll-over', () => {
    const now = Date.now();
    const ranked = rankProfiles(
      [profile('cooling'), profile('fine')],
      { cooling: { requests: 1, errors: 1, inputTokens: 0, outputTokens: 0, cooldownUntil: now + 60_000 } },
      'chat',
      { now }
    );
    assert.deepEqual(ranked.map((p) => p.id), ['fine']);
    const later = rankProfiles(
      [profile('cooling'), profile('fine')],
      { cooling: { requests: 1, errors: 1, inputTokens: 0, outputTokens: 0, cooldownUntil: now + 60_000 } },
      'chat',
      { now: now + 120_000 }
    );
    assert.equal(later[0].id, 'cooling');
  });

  it('prefers free tiers for background coaching and paid ones only as a last resort', () => {
    const ranked = rankProfiles(
      [profile('paid', { tier: 'paid', priority: 1 }), profile('free', { priority: 9 })],
      {},
      'chat',
      { background: true }
    );
    assert.deepEqual(ranked.map((p) => p.id), ['free', 'paid']);
    const interactive = rankProfiles(
      [profile('paid', { tier: 'paid', priority: 1 }), profile('free', { priority: 9 })],
      {},
      'chat'
    );
    assert.deepEqual(interactive.map((p) => p.id), ['paid', 'free']);
  });

  it('honours a per-profile daily token cap', () => {
    const today = toDateKey();
    const ranked = rankProfiles(
      [profile('capped', { maxTokensPerDay: 1000 }), profile('other')],
      { capped: { requests: 9, errors: 0, inputTokens: 900, outputTokens: 200, day: today, todayTokens: 1100 } },
      'chat'
    );
    assert.deepEqual(ranked.map((p) => p.id), ['other']);
  });

  it('maps error kinds to cooldown lengths and rotatable codes', () => {
    assert.equal(cooldownMsFor('rate-limit', 429), 90_000, 'v9: a per-minute window is not a ten-minute bench');
    assert.equal(cooldownMsFor('bad-key', 401), 60 * 60 * 1000);
    assert.ok(cooldownMsFor('server', 503) > 0);
    assert.equal(cooldownMsFor('parse'), 0);
    assert.equal(isRotatable('rate-limit'), true);
    assert.equal(isRotatable('cors'), true);
    assert.equal(isRotatable('no-key'), false);
    assert.equal(isRotatable('unsupported'), false);
  });

  it('reads router settings with safe defaults', () => {
    assert.deepEqual(readRouterSettings(undefined), { aiAutoRotate: true, aiDailyTokenBudget: 150_000, aiSmartTokens: true });
    assert.deepEqual(readRouterSettings({ aiAutoRotate: false, aiDailyTokenBudget: 5000, aiSmartTokens: false }), { aiAutoRotate: false, aiDailyTokenBudget: 10_000, aiSmartTokens: false });
  });
});

describe('agent action protocol', () => {
  it('parses the <<ACTIONS>> block, coerces numeric strings and drops unknown tools', () => {
    const actions = parseActions('Nice! Logging it now.\n<<ACTIONS>>[{"name":"log_water","args":{"amountMl":"500"}},{"name":"delete_everything","args":{}}]');
    assert.deepEqual(actions, [{ name: 'log_water', args: { amountMl: 500 } }]);
    assert.equal(stripActions('Nice! Logging it now.\n<<ACTIONS>>[{"name":"log_water","args":{"amountMl":500}}]'), 'Nice! Logging it now.');
  });

  it('falls back to a trailing JSON array and tolerates trailing commas', () => {
    const actions = parseActions('Set. [{"name":"set_bedtime","args":{"time":"22:30"}},]');
    assert.deepEqual(actions, [{ name: 'set_bedtime', args: { time: '22:30' } }]);
    assert.deepEqual(parseActions('no actions here'), []);
  });
});

describe('spoken time + quick commands', () => {
  it('parses many spoken clock formats', () => {
    assert.equal(parseSpokenTime('22:30'), '22:30');
    assert.equal(parseSpokenTime('10:30 pm'), '22:30');
    assert.equal(parseSpokenTime('11pm'), '23:00');
    assert.equal(parseSpokenTime('12am'), '00:00');
    assert.equal(parseSpokenTime('7'), '07:00');
    assert.equal(parseSpokenTime('25:00'), '');
    assert.equal(parseSpokenTime('now'), '');
  });

  it('recognises zero-token bedtime / wake / music commands', () => {
    assert.deepEqual(parseQuickLocalCommand('set my bedtime to 11pm'), { kind: 'bedtime', time: '23:00', reply: 'Bedtime set to 23:00. The sleep window and night guard follow it.' });
    assert.equal(parseQuickLocalCommand('wake me up at 6')?.kind, 'wake');
    assert.equal(parseQuickLocalCommand('play calm music')?.kind, 'music');
    assert.equal(parseQuickLocalCommand('stop music')?.kind, 'music');
    assert.equal(parseQuickLocalCommand('drink 500ml water')?.kind, 'water');
  });
});

describe('medicines', () => {
  const med: Medicine = { id: 'm1', name: 'Vitamin D', dose: '1 tablet', times: ['08:00', '20:00'], foodTiming: 'after', foodOffsetMinutes: 30, startDate: '2026-01-01', enabled: true, createdAt: '2026-01-01' };
  const night: Medicine = { ...med, id: 'm2', name: 'Magnesium', times: ['21:30'], foodTiming: 'with', weekdays: [1, 3, 5] };

  it('labels the food rule', () => {
    assert.equal(foodRuleLabel(med), '30 min after food');
    assert.equal(foodRuleLabel({ foodTiming: 'before', foodOffsetMinutes: 60 }), '60 min before food');
    assert.equal(foodRuleLabel({ foodTiming: 'any', foodOffsetMinutes: 0 }), 'any time');
  });

  it('lists doses per date and respects weekday rules', () => {
    const monday = '2026-01-05'; // Monday
    assert.deepEqual(dosesForDate([med, night], {}, monday).map((d) => d.key), ['m1@08:00', 'm1@20:00', 'm2@21:30']);
    const tuesday = '2026-01-06';
    assert.deepEqual(dosesForDate([med, night], {}, tuesday).map((d) => d.key), ['m1@08:00', 'm1@20:00']);
    assert.equal(isMedicineActiveOn({ ...med, endDate: '2026-01-01' }, tuesday), false);
  });

  it('computes due / overdue / next relative to now', () => {
    const now = new Date(2026, 0, 5, 8, 5);
    const doses = dosesToday([med], {}, now, '2026-01-05');
    const w = dueWindow(doses, 15);
    assert.deepEqual(w.dueNow.map((d) => d.key), ['m1@08:00']);
    assert.equal(w.next?.key, 'm1@20:00');
    assert.deepEqual(w.overdue, []);
    const later = new Date(2026, 0, 5, 12, 0);
    const w2 = dueWindow(dosesToday([med], {}, later, '2026-01-05'), 15);
    assert.deepEqual(w2.overdue.map((d) => d.key), ['m1@08:00']);
  });

  it('computes adherence and streaks from logs', () => {
    const logs = { '2026-01-05': { 'm1@08:00': 'taken' as const, 'm1@20:00': 'skipped' as const } };
    const res = adherence([med], logs, '2026-01-05', 1, new Date(2026, 0, 5, 21, 0));
    assert.deepEqual([res.taken, res.skipped, res.missed, res.percent], [1, 1, 0, 50]);
    assert.equal(medicineStreak(med, { '2026-01-05': { 'm1@08:00': 'taken' as const, 'm1@20:00': 'taken' as const } }, '2026-01-05'), 1);
    assert.equal(stockDaysLeft({ ...med, stock: 10 }), 5);
    assert.equal(stockDaysLeft(med), null);
  });
});

describe('coach engine', () => {
  function data(overrides: Partial<CoreData> = {}): CoreData {
    const base = createEmptyData('Tester');
    // v5 ships an empty training schedule, so the coach-rule fixtures add the evening slot they test.
    const withSlot = { ...base, settings: { ...base.settings, trainingSchedule: [{ id: 'ts_morning', label: 'Morning' as const, time: '06:30', discipline: 'Calisthenics' as const, enabled: true }] } };
    return { ...withSlot, ...overrides, settings: { ...withSlot.settings, ...overrides.settings } };
  }
  const night = data({ settings: { bedTime: '22:30', wakeTime: '06:00' } as CoreData['settings'] });

  it('flags being in bed during the day as urgent', () => {
    const d = data({ bedEscape: { ...createEmptyData().bedEscape!, inBedNow: true } });
    const rules = evaluateMoment({ now: new Date(2026, 0, 5, 10, 0), data: d, metrics: { ...emptyMetrics() }, habitsDone: 0, habitsTotal: 0 });
    assert.equal(rules[0]?.id, 'bed_day');
  });

  it('flags medicine due now and hydration lagging', () => {
    const med: Medicine = { id: 'm1', name: 'Iron', dose: '1', times: ['11:00'], foodTiming: 'any', foodOffsetMinutes: 0, startDate: '2026-01-01', enabled: true, createdAt: '' };
    const rules = evaluateMoment({ now: new Date(2026, 0, 5, 11, 3), data: { ...night, medicines: [med] }, metrics: { ...emptyMetrics(), waterMl: 100 }, habitsDone: 0, habitsTotal: 0 });
    const ids = rules.map((r) => r.id);
    assert.ok(ids.includes('med_due_m1@11:00'));
    assert.ok(ids.includes('water_lag'));
  });

  it('keeps quiet when everything is on track (trained, hydrated, no due dose)', () => {
    const rules = evaluateMoment({ now: new Date(2026, 0, 5, 11, 0), data: night, metrics: { ...emptyMetrics(), waterMl: 1500, workoutMinutes: 20 }, habitsDone: 2, habitsTotal: 2 });
    assert.equal(rules.length, 0);
  });

  it('opens the training window inside 3 hours of the slot when nothing is logged', () => {
    const rules = evaluateMoment({ now: new Date(2026, 0, 5, 8, 0), data: night, metrics: { ...emptyMetrics(), waterMl: 1500 }, habitsDone: 2, habitsTotal: 2 });
    assert.ok(rules.some((r) => r.id === 'workout_window'));
  });

  it('builds a sorted next-up timeline with scopes', () => {
    const rem: Reminder = { id: 'r1', title: 'Water', category: 'Water', time: '10:00', intervalMinutes: 0, enabled: true };
    const items = buildNextUp({ now: new Date(2026, 0, 5, 9, 30), data: { ...night, reminders: [rem] }, metrics: { ...emptyMetrics() }, habitsDone: 0, habitsTotal: 0 });
    assert.equal(items[0]?.title, 'Water');
    assert.equal(items[0]?.minutesUntil, 30);
    assert.ok(items.some((i) => i.kind === 'bed'));
  });

  it('asks for a check-in on the interval, never inside the sleep window, never right after opening', () => {
    const day = new Date(2026, 0, 5, 14, 0);
    assert.deepEqual(shouldAskCheckIn(night.settings, 120, day, 30), { ask: true, reason: 'interval' });
    assert.equal(shouldAskCheckIn(night.settings, 10, day, 30).ask, false);
    assert.equal(shouldAskCheckIn(night.settings, 500, day, 2).ask, false);
    assert.equal(shouldAskCheckIn(night.settings, 500, new Date(2026, 0, 5, 23, 0), 60).ask, false);
    assert.equal(shouldAskCheckIn({ ...night.settings, activityCheckinMinutes: 0 }, 500, day, 60).ask, false);
  });
});

describe('misc v2', () => {
  it('uses Bengali weekday names only', () => {
    assert.equal(formatWeekdayShort('2026-01-05'), 'সোম');
    assert.equal(formatWeekdayShort('2026-01-04'), 'রবি');
    assert.equal(BANGLA_WEEKDAYS_SHORT.length, 7);
  });

  it('summarises the activity ledger', () => {
    const today = '2026-01-05';
    const samples = [
      { id: '1', at: '', date: today, hour: 9, activity: 'Scrolling reels', verdict: 'bad' as const, source: 'user' as const },
      { id: '2', at: '', date: today, hour: 10, activity: 'Studying', verdict: 'good' as const, source: 'user' as const },
      { id: '3', at: '', date: today, hour: 11, activity: 'Studying', verdict: 'good' as const, source: 'user' as const },
    ];
    const s = summarizeActivity(samples, today);
    assert.equal(s.total, 3);
    assert.equal(s.goodPct, 67);
    assert.equal(s.topBad[0]?.activity, 'Scrolling reels');
    assert.equal(s.byHour[9]?.bad, 1);
  });

  it('filters music by scope (own scope + general)', () => {
    const tracks = [
      { id: 'a', name: 'a', scope: 'workout' as const, mediaId: 'x', mimeType: '', sizeBytes: 0, addedAt: '' },
      { id: 'b', name: 'b', scope: 'meditation' as const, mediaId: 'x', mimeType: '', sizeBytes: 0, addedAt: '' },
      { id: 'c', name: 'c', scope: 'general' as const, mediaId: 'x', mimeType: '', sizeBytes: 0, addedAt: '' },
    ];
    assert.deepEqual(tracksForScope(tracks, 'workout').map((t) => t.id), ['a', 'c']);
    assert.deepEqual(tracksForScope(tracks, 'meditation').map((t) => t.id), ['b', 'c']);
  });

  it('finds quit milestones and risk hours', () => {
    const twoDaysAgo = new Date(Date.now() - 2 * 86400000).toISOString();
    const quit = { id: 'q1', title: 'No scrolling', category: 'Other' as const, dailyCost: 0, dailyMinutesWasted: 30, cravingsDefeated: 0, resets: 0, why: 'Focus', replacement: 'Breathe', startedAt: twoDaysAgo };
    assert.deepEqual(dueMilestones(quit), [1]);
    assert.deepEqual(riskHours([{ id: '1', timestamp: '', hour: 23, reason: 'Late Night', note: '', kind: 'urge' }, { id: '2', timestamp: '', hour: 23, reason: 'Bored', note: '', kind: 'urge' }, { id: '3', timestamp: '', hour: 9, reason: 'Stressed', note: '', kind: 'relapse' }]), [23, 9]);
  });

  it('chunks long narration into sentence-sized pieces', () => {
    const text = Array.from({ length: 20 }, (_, i) => `Sentence number ${i} is here to make the text long.`).join(' ');
    const chunks = chunkSpeech(text);
    assert.ok(chunks.length >= 3);
    assert.ok(chunks.every((c) => c.length <= 190));
    assert.equal(chunks.join(' '), text);
  });

  it('normalises v1 backups and v2 data without crashing', () => {
    const v1 = { settings: { name: 'Old' }, habits: [] };
    const n1 = normalizeCoreData(v1);
    assert.equal(n1?.settings.aiAutoRotate, true);
    assert.equal(n1?.medicines?.length, 0);
    const v2 = normalizeCoreData({ ...createEmptyData('New'), medicines: [{ id: 'x' }] });
    assert.equal(v2?.medicines?.length, 0); // malformed medicine dropped
  });
});

function emptyMetrics() {
  return { waterMl: 0, sleepHours: 0, sleepQuality: 0, mood: 0, energy: 0, workoutMinutes: 0, workoutType: '', focusMinutes: 0, screenTimeHours: 0, gratitude: '' };
}
