/**
 * v10: the AI that never dead-ends — the retry queue for busy keys, the adaptive background
 * budget, the local fallback, and the built-in keys being present from the first store read.
 * No keys, no network: fetch / localStorage / window are stubbed like in v6-server-ai.test.ts.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AiProfile, CoreData } from '../src/types/core';
import { createEmptyData } from '../src/data/seed';
import { AiError, clockTime, isInputError, MINUTE_LIMIT_MS, planRetry, rateLimitMessage, RETRY_WAIT_CAP_MS, usableAt, type CoolingKey } from '../src/services/aiCore';
import { BACKGROUND_REQUESTS_PER_DAY, BACKGROUND_SHARE, FREE_REQUESTS_PER_KEY_PER_DAY, aiRequest, aiRequestBackground, backgroundBudget, backgroundBudgetNow, getAiHealth } from '../src/services/ai';
import { applyBuiltInPresets, applyGeminiPresets, clearAiCooldown, cooldownMsFor, hasKeyedProvider, recordAiFailure, recordAiSuccess, setAiProfiles, type AiProfileStore } from '../src/services/aiProfiles';
import { aiRequestOrLocal, localAnswerNote, localCoachReply, parseSnapshot } from '../src/services/aiResilient';
import { toDateKey } from '../src/utils/date';

// ---------------------------------------------------------------------------
// Environment: a localStorage shim, `window` (the fetch helper uses window.setTimeout), a fetch router.
// ---------------------------------------------------------------------------
const mem = new Map<string, string>();
const realFetch = globalThis.fetch;
const realWindow = (globalThis as { window?: unknown }).window;

function reply(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

before(() => {
  (globalThis as { window?: unknown }).window = globalThis;
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, String(v)),
    removeItem: (k: string) => void mem.delete(k),
  };
});

after(() => {
  globalThis.fetch = realFetch;
  delete (globalThis as { window?: unknown }).window;
});

const profile: AiProfile = {
  id: 'mock',
  label: 'Mock',
  provider: 'openai',
  baseUrl: 'https://mock.test/v1',
  apiKey: 'k',
  model: 'mock-chat',
  caps: ['chat'],
  enabled: true,
  priority: 1,
  tier: 'free',
};

// ---------------------------------------------------------------------------
// The retry queue (pure)
// ---------------------------------------------------------------------------

describe('v10 retry queue — planRetry', () => {
  it('retries at once when a key is usable, and waits for the earliest cooldown otherwise', () => {
    const now = 1_000_000;
    assert.equal(planRetry(now, []), null, 'no keys: nothing to wait for');
    assert.equal(planRetry(now, [{ until: 0 }]), 0, 'a key without a cooldown is usable now');
    assert.equal(planRetry(now, [{ until: now + 30_000 }, { until: 0 }]), 0, 'one free key is enough');
    assert.equal(planRetry(now, [{ until: now + 45_000 }, { until: now + 90_000 }]), 45_000, 'the earliest cooldown decides');
    assert.equal(planRetry(now, [{ until: now + 5_000 }]), 5_000);
  });

  it('counts a per-minute limit from the moment it started, like the v9 "relaxed" rule', () => {
    const now = 1_000_000;
    // A 90-second default cooldown started 50 seconds ago is over in 10 seconds, not 40.
    const key = { until: now + 40_000, since: now - 50_000 };
    assert.equal(usableAt(key), key.since! + MINUTE_LIMIT_MS);
    assert.equal(planRetry(now, [key]), 10_000);
    // A daily quota waits for its real end, never the minute rule.
    assert.equal(usableAt({ until: now + 3_600_000, since: now, daily: true }), now + 3_600_000);
    // Without a start time the cooldown end is all we know.
    assert.equal(usableAt({ until: now + 90_000 }), now + 90_000);
  });

  it('gives up (null) when the earliest key frees only after the wait cap', () => {
    const now = 1_000_000;
    assert.equal(planRetry(now, [{ until: now + 200_000 }]), null, 'a long rest is not waited for');
    assert.equal(planRetry(now, [{ until: now + 200_000 }, { until: now + 3_600_000, daily: true }]), null);
    // The cap shrinks as the request has already waited: 50 s left, key frees in 60 s → stop.
    assert.equal(planRetry(now + 20_000, [{ until: now + 80_000 }], RETRY_WAIT_CAP_MS - 20_000), null);
    assert.equal(planRetry(now + 20_000, [{ until: now + 60_000 }], RETRY_WAIT_CAP_MS - 20_000), 40_000);
    assert.equal(planRetry(now, [{ until: now + 200_000 }], 0), null, 'no budget left at all');
  });

  it('waits for a minute-limited key even when another key is out for the day', () => {
    const now = 1_000_000;
    const cooling: CoolingKey[] = [
      { until: now + 5 * 3_600_000, since: now, daily: true },
      { until: now + 90_000, since: now - 10_000 },
    ];
    assert.equal(planRetry(now, cooling), MINUTE_LIMIT_MS - 10_000);
  });

  it('explains a busy minute and a resting day calmly — never "finished"', () => {
    const now = new Date(2027, 0, 2, 15, 0).getTime();
    const busy = rateLimitMessage([{ until: now + 40_000, since: now }], now);
    assert.match(busy, /busy this minute/i);
    assert.match(busy, /answer in a moment/i);
    const resting = rateLimitMessage([{ until: new Date(2027, 0, 2, 18, 30).getTime(), since: now, daily: true }], now);
    assert.match(resting, /resting/i);
    assert.match(resting, /first retry around 6:30 PM/);
    for (const text of [busy, resting]) assert.doesNotMatch(text, /finished|cooling down|quota error/i, text);
    assert.equal(clockTime(new Date(2027, 0, 2, 0, 5).getTime()), '12:05 AM');
    assert.equal(clockTime(new Date(2027, 0, 2, 12, 0).getTime()), '12:00 PM');
  });
});

// ---------------------------------------------------------------------------
// The adaptive background budget (pure + live)
// ---------------------------------------------------------------------------

describe('v10 background budget', () => {
  it('keeps roughly half of every key\'s daily requests for the user', () => {
    const three = backgroundBudget({ keys: 3, requestsToday: 100, backgroundUsed: 10, dailyQuotaHit: false });
    assert.equal(three.allowed, true);
    assert.equal(three.ceiling, Math.round(3 * FREE_REQUESTS_PER_KEY_PER_DAY * BACKGROUND_SHARE));
    assert.equal(three.hardCap, BACKGROUND_REQUESTS_PER_DAY);
    assert.equal(FREE_REQUESTS_PER_KEY_PER_DAY, 250);
    // Fewer keys → a smaller pool → background stops sooner.
    assert.ok(backgroundBudget({ keys: 1, requestsToday: 0, backgroundUsed: 0, dailyQuotaHit: false }).ceiling < three.ceiling);
  });

  it('stops background use once the day\'s requests reach the share of the pool', () => {
    const one = backgroundBudget({ keys: 1, requestsToday: 0, backgroundUsed: 0, dailyQuotaHit: false }).ceiling;
    assert.equal(backgroundBudget({ keys: 1, requestsToday: one - 1, backgroundUsed: 0, dailyQuotaHit: false }).allowed, true);
    const spent = backgroundBudget({ keys: 1, requestsToday: one, backgroundUsed: 0, dailyQuotaHit: false });
    assert.equal(spent.allowed, false);
    assert.equal(spent.reason, 'share-used');
  });

  it('stops for the whole day as soon as any key hit its daily quota, and at the absolute cap', () => {
    const daily = backgroundBudget({ keys: 3, requestsToday: 5, backgroundUsed: 0, dailyQuotaHit: true });
    assert.equal(daily.allowed, false);
    assert.equal(daily.reason, 'daily-quota');
    const capped = backgroundBudget({ keys: 3, requestsToday: 5, backgroundUsed: BACKGROUND_REQUESTS_PER_DAY, dailyQuotaHit: false });
    assert.equal(capped.allowed, false);
    assert.equal(capped.reason, 'cap-used');
    assert.equal(backgroundBudget({ keys: 0, requestsToday: 0, backgroundUsed: 0, dailyQuotaHit: false }).reason, 'no-keys');
  });

  it('reads the live numbers and shows them through getAiHealth()', () => {
    setAiProfiles([profile]);
    mem.delete('core_ai_bg_requests_v1');
    mem.delete('core_ai_daily_quota_v1');
    const fresh = getAiHealth();
    assert.equal(fresh.keys, 1);
    assert.equal(fresh.requestsCeiling, Math.round(FREE_REQUESTS_PER_KEY_PER_DAY * BACKGROUND_SHARE));
    assert.equal(fresh.backgroundAllowed, true);
    assert.equal(fresh.dailyQuotaHit, false);
    assert.equal(fresh.label, 'AI ready');
    // A daily-quota answer today silences the background features until tomorrow.
    mem.set('core_ai_daily_quota_v1', JSON.stringify({ day: toDateKey() }));
    const hit = getAiHealth();
    assert.equal(hit.dailyQuotaHit, true);
    assert.equal(hit.backgroundAllowed, false);
    assert.equal(backgroundBudgetNow().reason, 'daily-quota');
    mem.set('core_ai_daily_quota_v1', JSON.stringify({ day: '2000-01-01' }));
    assert.equal(getAiHealth().backgroundAllowed, true, 'yesterday\'s hit does not count today');
    // The day's requests: the health chip counts what the keys made today.
    recordAiSuccess('mock', { input: 10, output: 5 });
    assert.equal(getAiHealth().requestsToday, 1);
  });
});

// ---------------------------------------------------------------------------
// The gateway: a user request waits, a background request never does
// ---------------------------------------------------------------------------

describe('v10 gateway — automatic retry', () => {
  it('waits for a busy key and answers once it is free', async () => {
    setAiProfiles([profile]);
    mem.set('core_ai_route_v2', JSON.stringify({ route: 'direct', at: Date.now() }));
    let hits = 0;
    const waits: number[] = [];
    globalThis.fetch = (async () => {
      hits += 1;
      if (hits === 1) return reply(429, { error: { message: 'rate limit exceeded, too many requests' } });
      return reply(200, { choices: [{ message: { content: JSON.stringify({ verdict: 'good', category: 'training', reply: 'Steady work.', nudge: null }) } }], usage: { prompt_tokens: 20, completion_tokens: 5 } });
    }) as typeof fetch;
    // The key frees up while the request waits (a cooldown lifted, a new minute) — the next poll sees it.
    const timer = setTimeout(() => clearAiCooldown('mock'), 200);
    try {
      const res = await aiRequest<{ reply?: string; provider?: string }>('/api/coach/checkin', { activity: 'Training', name: 'Ada' }, 45_000, { onWait: (s) => waits.push(s) });
      assert.equal(res.reply, 'Steady work.');
      assert.equal(hits, 2, 'one rate-limited attempt, then the answer');
      assert.ok(waits.length >= 1 && waits[0] >= 1, `onWait reported the wait: ${waits.join(',')}`);
    } finally {
      clearTimeout(timer);
    }
  });

  it('does not wait for a spent daily quota — it explains calmly and at once', async () => {
    setAiProfiles([profile]);
    mem.set('core_ai_route_v2', JSON.stringify({ route: 'direct', at: Date.now() }));
    recordAiFailure('mock', 'rate-limit', 'today\'s free quota is used up', 4 * 3_600_000, true);
    globalThis.fetch = (async () => reply(200, {})) as typeof fetch;
    const t0 = Date.now();
    await assert.rejects(
      aiRequest('/api/coach/checkin', { activity: 'Training' }),
      (e: unknown) => e instanceof AiError && e.code === 'rate-limit' && /resting/i.test(e.message) && !/finished|cooling down/i.test(e.message)
    );
    assert.ok(Date.now() - t0 < 1_000, 'no waiting for hours');
    // A background feature never waits either — and the caller sees a rate limit, not a hang.
    const t1 = Date.now();
    await assert.rejects(aiRequestBackground('/api/coach/checkin', { activity: 'Training' }), (e: unknown) => e instanceof AiError && e.code === 'rate-limit');
    assert.ok(Date.now() - t1 < 1_000);
  });

  it('skips a background request without touching the network once its budget is spent', async () => {
    // (The key is still in its daily rest from the previous test — a spent budget is a plain
    // "skip" for a background feature, never a "busy keys" error.)
    setAiProfiles([profile]);
    mem.set('core_ai_route_v2', JSON.stringify({ route: 'direct', at: Date.now() }));
    mem.set('core_ai_bg_requests_v1', JSON.stringify({ day: toDateKey(), count: BACKGROUND_REQUESTS_PER_DAY }));
    let hits = 0;
    globalThis.fetch = (async () => {
      hits += 1;
      return reply(200, {});
    }) as typeof fetch;
    assert.equal(await aiRequestBackground('/api/coach/checkin', { activity: 'Training' }), null);
    assert.equal(hits, 0, 'no request was made');
    // …and the user's own request is not subject to that budget: it reaches the key check.
    await assert.rejects(aiRequest('/api/coach/checkin', { activity: 'Training' }, 45_000, { noWait: true }), (e: unknown) => e instanceof AiError && e.code === 'rate-limit');
    clearAiCooldown('mock');
  });

  it('never benches a key because the model answered with malformed JSON', () => {
    assert.equal(cooldownMsFor('parse', 502), 0);
    assert.equal(cooldownMsFor('parse'), 0);
    assert.ok(cooldownMsFor('rate-limit', 429) >= MINUTE_LIMIT_MS, 'a rate limit still rests the key');
  });
});

// ---------------------------------------------------------------------------
// The built-in keys are present from the first store read
// ---------------------------------------------------------------------------

describe('v10 built-in keys', () => {
  const keyA = 'AIza-SYNTHETIC-KEY-000000000000001';
  const keyB = 'AIza-SYNTHETIC-KEY-000000000000002';
  const empty: AiProfileStore = { profiles: [], usage: {}, migrated: false };

  it('applies the key set once, remembers the signature, and respects a key removed by hand', () => {
    const once = applyGeminiPresets(empty, [keyA, keyB], '000001,000002');
    assert.equal(once.profiles.length, 2);
    assert.equal(once.profiles[0].label, 'Gemini (built-in key 1)');
    assert.equal(once.profiles[0].apiKey, keyA);
    assert.equal(once.geminiPresetSig, '000001,000002');
    assert.equal(once.presetApplied, true);
    assert.equal(applyGeminiPresets(once, [keyA, keyB], '000001,000002'), once, 'the same key set is never applied twice');
    // The user removed key 1 on purpose: a re-apply must not bring it back.
    const removed = { ...once, profiles: once.profiles.slice(1), geminiPresetRemoved: ['000001'], geminiPresetSig: '' };
    const again = applyGeminiPresets(removed, [keyA, keyB], '000001,000002');
    assert.deepEqual(again.profiles.map((p) => p.apiKey), [keyB]);
    // A rotated key set applies again.
    const rotated = applyGeminiPresets(once, [keyA, keyB, keyA + 'X'], '000001,000002,X');
    assert.equal(rotated.profiles.length, 3);
    // The user's own key stays first (priority 0), the built-in ones behind it.
    const own: AiProfileStore = { ...empty, profiles: [{ ...profile, id: 'own', label: 'My Gemini', provider: 'gemini', apiKey: 'own-key', priority: 0 }] };
    assert.ok(applyGeminiPresets(own, [keyA], '000001').profiles.find((p) => p.apiKey === keyA)!.priority > 0);
  });

  it('marks a keyless build as applied and counts keyed providers regardless of cooldowns', () => {
    const marked = applyBuiltInPresets(empty);
    assert.equal(marked.presetApplied, true);
    assert.equal(marked.geminiPresetSig, '');
    assert.equal(marked.ttsPresetSig, '');
    setAiProfiles([profile]);
    assert.equal(hasKeyedProvider('chat'), true);
    assert.equal(hasKeyedProvider('tts'), false);
    recordAiFailure('mock', 'rate-limit', 'busy', 90_000, false);
    assert.equal(hasKeyedProvider('chat'), true, 'a resting key still exists');
  });
});

// ---------------------------------------------------------------------------
// aiRequestOrLocal
// ---------------------------------------------------------------------------

const failing = (err: Error) => async () => {
  throw err;
};

describe('v10 aiRequestOrLocal', () => {
  it('returns the AI answer untouched when the request works', async () => {
    const res = await aiRequestOrLocal('/api/coach/checkin', { activity: 'Training' }, () => 'LOCAL', { request: (async () => ({ reply: 'From the AI' })) as never });
    assert.deepEqual(res, { value: { reply: 'From the AI' }, local: false });
  });

  it('falls back locally on a rate limit, the network, offline, a server error or a malformed answer', async () => {
    for (const err of [new AiError('busy', 'rate-limit', 429), new AiError('Could not reach Mock.', 'network'), new AiError('You are offline.', 'offline'), new AiError('Mock: 500', 'server', 500), new AiError('Could not parse.', 'parse', 502), new AiError('No AI provider is connected yet.', 'no-key', 503), new TypeError('fetch failed')]) {
      const res = await aiRequestOrLocal('/api/script/generate', {}, () => 'LOCAL', { request: failing(err) as never });
      assert.equal(res.value, 'LOCAL', err.message);
      assert.equal(res.local, true);
      assert.equal(res.code, err instanceof AiError ? err.code : undefined);
      assert.ok(res.note && !/finished/i.test(res.note), res.note);
    }
    assert.match(localAnswerNote(new AiError('busy', 'rate-limit', 429)), /busy this minute/);
    assert.match(localAnswerNote(new AiError('offline', 'offline')), /offline/);
  });

  it('does NOT fall back on a 4xx that blames the input', async () => {
    for (const err of [new AiError('Message is required.', 'server', 400), new AiError('Food image is required.', 'server', 400), new AiError('Unknown AI request: /api/nope', 'server', 404), new AiError('Mock: Request contains an invalid argument.', 'server', 400)]) {
      assert.equal(isInputError(err), true, err.message);
      await assert.rejects(aiRequestOrLocal('/api/agent', {}, () => 'LOCAL', { request: failing(err) as never }), (e: unknown) => e === err);
    }
    // Quota / key answers carry a 4xx status too but are not the input's fault.
    assert.equal(isInputError(new AiError('busy', 'rate-limit', 429)), false);
    assert.equal(isInputError(new AiError('bad key', 'bad-key', 401)), false);
    assert.equal(isInputError(new AiError('budget', 'budget', 402)), false);
    assert.equal(isInputError(new TypeError('x')), false);
  });

  it('passes the options through to the request function', async () => {
    const seen: unknown[][] = [];
    const request = (async (...args: unknown[]) => {
      seen.push(args);
      return { ok: true };
    }) as never;
    await aiRequestOrLocal('/api/agent', { message: 'hi' }, () => null, { request, timeoutMs: 12_345, background: true, onDelta: () => undefined });
    assert.equal(seen[0]?.[0], '/api/agent');
    assert.deepEqual(seen[0]?.[1], { message: 'hi' });
    assert.equal(seen[0]?.[2], 12_345);
    assert.equal((seen[0]?.[3] as { background?: boolean }).background, true);
  });
});

// ---------------------------------------------------------------------------
// localCoachReply
// ---------------------------------------------------------------------------

const SAT_9AM = new Date(2027, 0, 2, 9, 0);
const SAT_342PM = new Date(2027, 0, 2, 15, 42);

const CHAT_SNAPSHOT = [
  'Time now: 3:42 PM | Date: 2027-01-02 | User: Ari | Place: home',
  'TIME: it is 3:42 PM on Sat 2027-01-02 — afternoon.',
  'Bedtime is in 6h 48m (10:30 PM).',
  'Alarms: Primary ON at 6:00 AM | Extra alarms: 0 active | Bedtime: 10:30 PM',
  'Today habits: 2/5 [Reading ✓, Push-ups ✓, Meditation …, Journal …, Yoga …]',
  'Today body: Water 1200/3000ml (HARD 6.0L SAFETY CAP), Sleep 6h, Mood 4/5, Energy 3/5, Workout 20m',
  'Screen time today: 1.2h logged vs 3.5h limit (within target)',
  'Book & Reading: Deep Work (12/280 pages), Today read: 12p',
  'Open tasks: [Taxes (overdue 3d); Read 20 pages]',
  'NEXT ROUTINE STEP: Journal at 9:00 PM–9:15 PM (in 318 min)',
].join('\n');

const PLANNER_SNAPSHOT = [
  'Time: 3:42 PM (2027-01-02), wake 06:00, bedtime 22:30.',
  'Habits today (2/5): Reading✓, Push-ups✓, Meditation…, Journal…, Yoga…',
  'Water 1200/3000ml, workout 20m, focus 45m, screen 1.2h, sleep last night 7h, pages 12.',
  "Today's plan: 14:00 Read (Ten pages.); 16:00 Stretch (Mobility.)",
].join('\n');

describe('v10 localCoachReply', () => {
  it('reads the day out of both snapshot formats', () => {
    const chat = parseSnapshot(CHAT_SNAPSHOT, SAT_9AM);
    assert.equal(chat.name, 'Ari');
    assert.equal(chat.nowMin, 15 * 60 + 42);
    assert.equal(chat.bedMin, 22 * 60 + 30);
    assert.equal(chat.wakeMin, 6 * 60);
    assert.equal(chat.habitsDone, 2);
    assert.equal(chat.habitsTotal, 5);
    assert.equal(chat.waterMl, 1200);
    assert.equal(chat.waterGoal, 3000);
    assert.equal(chat.workoutMin, 20);
    assert.equal(chat.sleepH, 6);
    assert.equal(chat.pages, 12);
    assert.equal(chat.screenH, 1.2);
    assert.equal(chat.nextThing, 'Journal at 9:00 PM');
    assert.equal(chat.openTask, 'Taxes');
    const planner = parseSnapshot(PLANNER_SNAPSHOT, SAT_9AM);
    assert.equal(planner.nowMin, 15 * 60 + 42);
    assert.equal(planner.habitsDone, 2);
    assert.equal(planner.focusMin, 45);
    assert.equal(planner.nextThing, 'Read at 2:00 PM');
    // Nothing to read: the clock and safe defaults.
    const bare = parseSnapshot('', SAT_9AM);
    assert.equal(bare.nowMin, 9 * 60);
    assert.equal(bare.name, 'Champion');
    assert.equal(bare.logged, false);
    assert.equal(bare.nextThing, null);
  });

  it('answers an empty day with the time, an honest status and one concrete instruction', () => {
    const text = localCoachReply({ prompt: 'hey', now: SAT_9AM });
    assert.match(text, /^Champion, it is 9:00 AM on a Saturday morning\./);
    assert.match(text, /Nothing is logged yet today/);
    assert.match(text, /Drink a full glass of water now and log it\./);
    assert.doesNotMatch(text, /0 of 3,000|undefined|NaN/);
    assert.equal(localCoachReply({ prompt: 'hey', now: SAT_9AM }), text, 'deterministic');
  });

  it('grounds the answer in the day\'s numbers and the next scheduled thing', () => {
    const text = localCoachReply({ prompt: 'how is my water?', snapshot: CHAT_SNAPSHOT, now: SAT_342PM });
    assert.match(text, /^Ari, it is 3:42 PM on a Saturday afternoon\. So far today: 1,200 of 3,000 ml water, 2 of 5 habits done, 20 minutes of training, 12 pages read, 6 hours of sleep last night\./);
    assert.match(text, /Drink a full glass of water now and log it — 8 more to reach today's goal\./);
    assert.match(text, /Next on your schedule: Journal at 9:00 PM\./);
    assert.equal(localCoachReply({ prompt: 'how is my water?', snapshot: CHAT_SNAPSHOT, now: SAT_342PM }), text);
    // A full day is acknowledged, not nagged.
    const done = localCoachReply({ prompt: 'how is my water?', snapshot: CHAT_SNAPSHOT.replace('Water 1200/3000ml', 'Water 3000/3000ml').replace('Today habits: 2/5', 'Today habits: 5/5'), now: SAT_342PM });
    assert.match(done, /Today is in good shape/);
    assert.match(done, /Water goal met/);
  });

  it('answers the intent it was asked about', () => {
    const ask = (prompt: string, now = SAT_342PM) => localCoachReply({ prompt, snapshot: CHAT_SNAPSHOT, now });
    assert.match(ask('should I train?'), /Drop and do 10 push-ups|Move for another 10 minutes/);
    assert.match(ask('bedtime?'), /Bedtime is at 10:30 PM, 6h 48m from now/);
    assert.match(ask('read more'), /Read 5 pages now/);
    assert.match(ask('I keep procrastinating on my work'), /Start a 25-minute focus block on "Taxes" right now/);
    // Late night: sleep is the instruction.
    assert.match(localCoachReply({ prompt: 'what now?', snapshot: CHAT_SNAPSHOT, now: new Date(2027, 0, 2, 23, 30) }), /Put the phone down and sleep/);
  });

  it('uses the real coach rules and the day schedule when the store data is given', () => {
    const data = createEmptyData('Ari') as CoreData;
    data.dailyLogs = { [toDateKey(SAT_9AM)]: { ...data.dailyLogs[toDateKey(SAT_9AM)], waterMl: 0, workoutMinutes: 0, focusMinutes: 0, screenTimeHours: 0, sleepHours: 0, sleepQuality: 0, mood: 0, energy: 0, gratitude: '' } };
    data.habits = [
      { id: 'h1', title: 'Read 10 pages', type: 'count', target: 10, frequency: 'daily' } as never,
      { id: 'h2', title: 'Push-ups', type: 'count', target: 20, frequency: 'daily' } as never,
    ];
    data.habitLogs = { [toDateKey(SAT_9AM)]: { h1: 10 } };
    data.tasks = [{ id: 't1', title: 'Write the report', completed: false, priority: 'High', category: 'Goal' } as never];
    const evening = new Date(2027, 0, 2, 19, 0);
    const text = localCoachReply({ prompt: 'what should I do?', data, now: evening, name: 'Ari' });
    assert.match(text, /^Ari, it is 7:00 PM on a Saturday evening\. So far today: 0 of 2,500 ml water, 1 of 2 habits done\./);
    // 7 PM, no training logged → the coach engine's own rule speaks.
    assert.match(text, /zero workout minutes/);
    assert.match(text, /Open workout|workout/i);
    // The plan comes from the real schedule.
    const plan = localCoachReply({ prompt: 'plan my day', kind: 'plan', data, now: evening });
    assert.match(plan, /here is the plan from where you stand at 7:00 PM on a Saturday evening/);
    assert.match(plan, /After that, "Write the report" gets a 25-minute block\./);
    const script = localCoachReply({ prompt: 'motivate me', kind: 'script', data, now: evening });
    assert.ok(script.split('\n').length >= 5);
    assert.ok(script.endsWith('Now go.'));
    assert.equal(localCoachReply({ prompt: 'what should I do?', data, now: evening, name: 'Ari' }), text, 'deterministic');
  });
});
