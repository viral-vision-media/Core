/**
 * v3 gateway tests — the direct transport's v3 endpoints against a stubbed OpenAI-compatible
 * endpoint (no network, no keys). Covers: coach initiative parsing, weekly review sanitising,
 * workout-plan / goal-breakdown shapes, tone + memory in the agent prompt, and photo → vision.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AiProfile } from '../src/types/core';
import { handleDirect, toHhmmText } from '../src/services/aiTransport';
import { AGENT_TOOL_NAMES, buildActionProtocol, parseActions } from '../src/services/agentTools';
import { buildAgentSystemPrompt } from '../src/services/agentPrompt';
import { v3ContextLines } from '../src/utils/aiSnapshot';
import { createEmptyData } from '../src/data/seed';

interface Captured {
  url: string;
  body: { model?: string; messages?: Array<{ role: string; content: unknown }> };
}

let captured: Captured[] = [];
let reply = '';
const realFetch = globalThis.fetch;

before(() => {
  // The shared fetch helper uses window.setTimeout for its timeout; give Node a window.
  (globalThis as { window?: unknown }).window = globalThis;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : String(input);
    const body = JSON.parse(String(init?.body || '{}')) as Captured['body'];
    captured.push({ url, body });
    return new Response(JSON.stringify({ choices: [{ message: { content: reply } }], usage: { prompt_tokens: 100, completion_tokens: 20 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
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
  visionModel: 'mock-vision',
  caps: ['chat', 'vision'],
  enabled: true,
  priority: 1,
  tier: 'free',
};

function last(): Captured {
  return captured[captured.length - 1];
}

describe('v3 transport — coach initiative', () => {
  it('returns a spoken nudge with sanitised text', async () => {
    captured = [];
    reply = JSON.stringify({ action: 'speak', text: 'Eyes on the work.', question: 'ignored', reminder: { title: 'x', time: '25:99', category: 'Nope' } });
    const res = (await handleDirect('/api/coach/initiative', { name: 'Ada', snapshot: 'Water 500ml', memory: '- [Goal] Read 30 books' }, profile, true, {})) as { action: string; text: string; reminder: unknown };
    assert.equal(res.action, 'speak');
    assert.equal(res.text, 'Eyes on the work.');
    assert.equal(res.reminder, null); // invalid time + category are dropped
    const prompt = String(last().body.messages?.[1]?.content);
    assert.match(prompt, /check-in time for Ada/);
    assert.match(prompt, /Water 500ml/);
    assert.match(prompt, /Read 30 books/);
    assert.match(String(last().body.messages?.[0]?.content), /Return only valid JSON/);
  });

  it('maps unknown actions to "none" and passes a valid reminder through', async () => {
    captured = [];
    reply = JSON.stringify({ action: 'dance', reminder: { title: 'Call the bank', time: '9:30', category: 'General' } });
    const none = (await handleDirect('/api/coach/initiative', { name: 'Ada' }, profile, true, {})) as { action: string; text: string };
    assert.equal(none.action, 'none');
    assert.equal(none.text, '');
    reply = JSON.stringify({ action: 'remind', reminder: { title: 'Call the bank', time: '9:30', category: 'General' } });
    const remind = (await handleDirect('/api/coach/initiative', { name: 'Ada' }, profile, true, {})) as { action: string; reminder: { title: string; time: string; category: string } };
    assert.equal(remind.action, 'remind');
    assert.deepEqual(remind.reminder, { title: 'Call the bank', time: '09:30', category: 'General' });
  });

  it('throws a parse error when the model returns nothing usable', async () => {
    captured = [];
    reply = 'not json at all {{{';
    await assert.rejects(() => handleDirect('/api/coach/initiative', { name: 'Ada' }, profile, true, {}), /nothing to say/i);
  });
});

describe('v3 transport — weekly review, workout plan, goal breakdown', () => {
  it('sanitises a weekly review and clamps its score', async () => {
    captured = [];
    reply = JSON.stringify({ title: 'Steady week', summary: 'You kept moving.', wins: ['Trained 3×', '', 42], misses: 'late nights', plan: ['Sleep by 22:30', 'Read 10 pages'], score: 180 });
    const res = (await handleDirect('/api/coach/weekly-review', { name: 'Ada', tone: 'hard', assessment: 'avg score 71', memory: '- [Health] Sore knee', context: 'Quit clocks: none' }, profile, true, {})) as Record<string, unknown>;
    assert.equal(res.title, 'Steady week');
    assert.equal(res.summary, 'You kept moving.');
    assert.deepEqual(res.wins, ['Trained 3×', '42']);
    assert.deepEqual(res.misses, []); // not an array → empty
    assert.deepEqual(res.plan, ['Sleep by 22:30', 'Read 10 pages']);
    assert.equal(res.score, 100);
    const prompt = String(last().body.messages?.[1]?.content);
    assert.match(prompt, /avg score 71/);
    assert.match(prompt, /Sore knee/);
    assert.match(prompt, /Quit clocks: none/);
    assert.match(String(last().body.messages?.[0]?.content), /weekly review/);
    assert.match(prompt + String(last().body.messages?.[0]?.content), /stern|direct|blunt|gentle/); // tone line present
  });

  it('rejects an empty weekly review', async () => {
    captured = [];
    reply = JSON.stringify({ title: 'x' });
    await assert.rejects(() => handleDirect('/api/coach/weekly-review', { name: 'Ada' }, profile, true, {}), /empty/i);
  });

  it('passes the proposed days to the validator and lists the catalogue ids', async () => {
    captured = [];
    reply = JSON.stringify({ days: { 1: { title: 'Push', exerciseIds: ['pushups'], sets: 3, reps: 12 }, bogus: true }, notes: 'Rest well.' });
    const res = (await handleDirect('/api/workout/plan', { goal: 'fatloss', level: 'expert', minutes: 40, catalog: 'pushups: Push-Ups (Upper); squats: Squats (Lower)' }, profile, true, {})) as { days: Record<string, unknown>; notes: string };
    assert.equal(typeof res.days['1'], 'object');
    assert.equal(res.notes, 'Rest well.');
    const prompt = String(last().body.messages?.[1]?.content);
    assert.match(prompt, /Goal: fatloss/);
    assert.match(prompt, /Level: beginner/); // invalid level falls back
    assert.match(prompt, /Minutes available per session: 40/);
    assert.match(prompt, /squats: Squats \(Lower\)/);
    reply = JSON.stringify({ notes: 'no days' });
    await assert.rejects(() => handleDirect('/api/workout/plan', {}, profile, true, {}), /No usable plan/i);
  });

  it('returns up to eight goal tasks', async () => {
    captured = [];
    reply = JSON.stringify({ tasks: ['Book lesson one', 'Learn 20 words', 7, '', ...Array.from({ length: 12 }, (_, i) => `Task ${i}`)] });
    const res = (await handleDirect('/api/goal/breakdown', { name: 'Ada', goalTitle: 'Learn Spanish', current: 10, target: 100, unit: 'lessons', deadline: '2027-06-01' }, profile, true, {})) as { tasks: string[] };
    assert.equal(res.tasks.length, 8);
    assert.equal(res.tasks[0], 'Book lesson one');
    assert.match(String(last().body.messages?.[1]?.content), /"Learn Spanish" — 10\/100 lessons, deadline 2027-06-01/);
    reply = JSON.stringify({ tasks: [] });
    await assert.rejects(() => handleDirect('/api/goal/breakdown', {}, profile, true, {}), /No tasks/i);
  });

  it('keeps plan-day items in the future and sorted', async () => {
    captured = [];
    reply = JSON.stringify({ items: [{ time: '18:00', title: 'Read', category: 'Stoic', aiNote: 'Ten pages.' }, { time: '09:00', title: 'Past', category: 'Focus' }, { time: '25:00', title: 'Bad time' }, { time: '17:15', title: 'Water', category: 'Nope' }] });
    const res = (await handleDirect('/api/coach/plan-day', { name: 'Ada', snapshot: 'x', existing: 'y', nowMinutes: 12 * 60 }, profile, true, {})) as { items: Array<{ time: string; title: string; category: string }> };
    assert.deepEqual(res.items.map((i) => i.title), ['Water', 'Read']);
    assert.equal(res.items[0].category, 'General');
  });
});

describe('v3 agent prompt & tools', () => {
  it('puts the tone, the memory and v3 context into the agent request', async () => {
    captured = [];
    reply = 'Done.';
    const data = createEmptyData('Ada');
    data.agentMemory = [{ id: '1', fact: 'Trains at dawn', category: 'routine', createdAt: '2026-12-01T00:00:00.000Z', source: 'ai', importance: 70 }];
    data.stakes = [{ id: 's1', rule: 'No sugar', penalty: '20 push-ups', category: 'Health', active: true, misses: 0, createdAt: '' }];
    await handleDirect('/api/agent', { message: 'How am I doing?', name: 'Ada', strictness: 'extreme', memory: '- [Routine] Trains at dawn', contextSummary: v3ContextLines(data).join('\n') }, profile, true, {});
    const system = String(last().body.messages?.[0]?.content);
    const user = String(last().body.messages?.[1]?.content);
    assert.match(system, /drill sergeant/i);
    assert.match(system, /Trains at dawn/);
    assert.match(system, /No sugar/); // v3 context lines reach the model
    assert.match(user, /How am I doing\?/);
    assert.match(system, /remember_fact/);
  });

  it('sends a photo to the vision model as an image part with a caption hint', async () => {
    captured = [];
    reply = 'PHOTO-OK';
    const res = (await handleDirect('/api/agent', { message: 'What is this?', imageBase64: 'QUJD', mimeType: 'image/jpeg' }, profile, true, {})) as { reply: string };
    assert.equal(res.reply, 'PHOTO-OK');
    assert.equal(last().body.model, 'mock-vision');
    const parts = last().body.messages?.[1]?.content as Array<Record<string, unknown>>;
    assert.equal(parts[0].type, 'image_url');
    assert.match(JSON.stringify(parts[0]), /data:image\/jpeg;base64,QUJD/);
    assert.equal(parts[1].type, 'text');
    assert.match(String(last().body.messages?.[0]?.content), /attached a photo/);
    // A photo with no caption is allowed; an empty turn without a photo is rejected.
    reply = 'Seen.';
    await handleDirect('/api/agent', { imageBase64: 'QUJD' }, profile, true, {});
    assert.match(String((last().body.messages?.[1]?.content as Array<Record<string, unknown>>)[1].text), /photo with no caption/);
    await assert.rejects(() => handleDirect('/api/agent', { message: '   ' }, profile, true, {}), /Message is required/i);
  });

  it('exposes every v3 tool in the prompt protocol and parses them back', () => {
    const protocol = buildActionProtocol(false);
    for (const name of ['remember_fact', 'forget_fact', 'add_stake', 'log_stake', 'add_reward', 'log_fast', 'set_fasting', 'set_strictness', 'plan_day', 'break_down_goal', 'build_workout_plan', 'start_nap', 'add_shopping', 'weekly_review']) {
      assert.ok(AGENT_TOOL_NAMES.has(name), name);
      assert.ok(protocol.includes(`${name}(`), `${name} missing from prompt`);
    }
    const actions = parseActions('Sure. <<ACTIONS>>[{"name":"remember_fact","args":{"fact":"Trains at dawn","category":"routine"}},{"name":"not_a_tool","args":{}},{"name":"log_fast","args":{"hours":"16"}}]');
    assert.deepEqual(actions, [
      { name: 'remember_fact', args: { fact: 'Trains at dawn', category: 'routine' } },
      { name: 'log_fast', args: { hours: 16 } },
    ]);
  });

  it('appends the tone and memory blocks to the system prompt only when given', () => {
    const base = { name: 'Ada', talkative: true, compact: true, timeText: '10:00', snapshot: 'none' };
    const plain = buildAgentSystemPrompt(base);
    assert.doesNotMatch(plain, /Tone:/);
    const toned = buildAgentSystemPrompt({ ...base, tone: 'Tone: drill sergeant.', memory: '- [Goal] x' });
    assert.match(toned, /Tone: drill sergeant\./);
    assert.match(toned, /- \[Goal\] x/);
  });

  it('parses HH:MM text defensively', () => {
    assert.equal(toHhmmText('9:5'), '09:05');
    assert.equal(toHhmmText('21:30'), '21:30');
    assert.equal(toHhmmText('25:00'), '');
    assert.equal(toHhmmText(undefined), '');
    assert.equal(toHhmmText('09:30'), '09:30');
  });
});
