/**
 * v10: "Match my body" — /api/avatar/body. The prompt the model gets (one text shared by the direct
 * transport and the Express server), the direct request shape against a stubbed OpenAI-compatible
 * endpoint, and the parser that turns the answer into a body profile. No network, no keys, no clock.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { AiProfile } from '../src/types/core';
import { AiError } from '../src/services/aiCore';
import { AVATAR_BODY_SYSTEM, buildAvatarBodyPrompt, handleDirect } from '../src/services/aiTransport';
import { parseBodyProfile } from '../src/utils/avatar/engine';

/** One answer in exactly the shape the prompt asks for. */
const SAMPLE_ANSWER = {
  bodyFatPct: 22,
  muscle: 'high',
  muscleByPart: { chest: 'average', shoulders: 'high', arms: 'high', back: 'average', core: 'low', legs: 'average' },
  build: 'broad',
  belly: 0.4,
  posture: 'upright',
  confidence: 0.7,
  notes: 'Ari, this is a rough estimate from one photo: a broad, athletic build with a little belly fat. Not medical advice.',
};
const NOW_ISO = '2027-01-02T09:30:00.000Z';

const visionProfile: AiProfile = {
  id: 'mock',
  label: 'Mock Vision',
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

interface Captured {
  url: string;
  body: { model?: string; max_tokens?: number; messages?: Array<{ role: string; content: unknown }> };
}

const realFetch = globalThis.fetch;

/** Runs `fn` with the network replaced by an OpenAI-compatible endpoint that answers `reply()`. */
async function withFakeEndpoint<T>(reply: () => string, fn: (captured: () => Captured[]) => Promise<T>): Promise<T> {
  const captured: Captured[] = [];
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, 'window');
  // The shared fetch helper uses window.setTimeout for its timeout; give Node a window.
  (globalThis as { window?: unknown }).window = globalThis;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : String(input);
    captured.push({ url, body: JSON.parse(String(init?.body || '{}')) as Captured['body'] });
    return new Response(JSON.stringify({ choices: [{ message: { content: reply() } }], usage: { prompt_tokens: 100, completion_tokens: 20 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  try {
    return await fn(() => captured);
  } finally {
    globalThis.fetch = realFetch;
    if (!hadWindow) delete (globalThis as { window?: unknown }).window;
  }
}

test('v10 avatar body: the prompt asks for strict JSON in the exact shape the parser accepts', () => {
  const prompt = buildAvatarBodyPrompt('Ari');
  assert.match(prompt, /strict JSON only/i);
  assert.match(prompt, /full-body photo/i);
  // Every key of the sample answer is named in the prompt, so the two stay in step.
  for (const key of Object.keys(SAMPLE_ANSWER)) assert.ok(prompt.includes(`"${key}"`), `"${key}" missing from the prompt`);
  for (const [part, level] of Object.entries(SAMPLE_ANSWER.muscleByPart)) {
    assert.ok(prompt.includes(`"${part}"`), `"${part}" missing from the prompt`);
    assert.ok(prompt.includes(`"${level}"`), `"${level}" missing from the prompt`);
  }
  assert.match(prompt, /"low" \| "average" \| "high" \| "very_high"/);
  assert.match(prompt, /"slim" \| "average" \| "broad"/);
  assert.match(prompt, /"slouched" \| "neutral" \| "upright"/);
  assert.match(prompt, /body-fat percentage, 6 to 45/);
  assert.match(prompt, /0 = flat to 1 = very prominent/);
  assert.match(prompt, /"confidence": number \(0 to 1/);
  assert.match(prompt, /at most 200 characters/);
  assert.match(prompt, /no medical claims/);
  assert.match(prompt, /estimate from a photo/);
  assert.match(prompt, /\{"error": "not_full_body"\}/);
  assert.match(prompt, /and nothing else/);
  assert.match(prompt, /not medical advice/i);
  assert.match(prompt, /Ari/);
  // The system prompt sets the role, the no-assumption rule and the JSON-only rule.
  assert.match(AVATAR_BODY_SYSTEM, /fitness assessor/i);
  assert.match(AVATAR_BODY_SYSTEM, /STRICT JSON only/);
  assert.match(AVATAR_BODY_SYSTEM, /not medical advice/i);
  assert.match(AVATAR_BODY_SYSTEM, /estimate from a single photo/i);
  assert.match(AVATAR_BODY_SYSTEM, /[Nn]ever assume or comment on gender, ethnicity or skin colour/);
  // Deterministic; a missing name adds no name line, a padded name is trimmed.
  assert.equal(buildAvatarBodyPrompt('Ari'), prompt);
  assert.doesNotMatch(buildAvatarBodyPrompt(undefined), /name is/);
  assert.doesNotMatch(buildAvatarBodyPrompt(''), /name is/);
  assert.doesNotMatch(buildAvatarBodyPrompt(null), /name is/);
  assert.equal(buildAvatarBodyPrompt('  Ada  '), buildAvatarBodyPrompt('Ada'));
  assert.match(buildAvatarBodyPrompt('x'.repeat(200)), /name is x{60};/);
});

test('v10 avatar body: parseBodyProfile accepts the exact answer the prompt asks for', () => {
  const profile = parseBodyProfile(SAMPLE_ANSWER, NOW_ISO);
  assert.ok(profile);
  assert.equal(profile.bodyFatPct, 22);
  assert.equal(profile.muscle, 'high');
  assert.equal(profile.build, 'broad');
  assert.equal(profile.belly, 0.4);
  assert.equal(profile.posture, 'upright');
  assert.equal(profile.notes, SAMPLE_ANSWER.notes);
  assert.equal(profile.updatedAt, NOW_ISO);
  assert.equal(profile.source, 'photo');
  // The same answer after a real JSON round trip (what the transport hands over) parses the same.
  assert.deepEqual(parseBodyProfile(JSON.parse(JSON.stringify(SAMPLE_ANSWER)), NOW_ISO), profile);
  // A long note is kept up to the parser's limit.
  assert.equal(parseBodyProfile({ ...SAMPLE_ANSWER, notes: 'n'.repeat(400) }, NOW_ISO)?.notes?.length, 300);
});

test('v10 avatar body: the parser clamps what it can use and rejects the rest', () => {
  assert.equal(parseBodyProfile({ error: 'not_full_body' }, NOW_ISO), null, 'not a full-body photo → no profile');
  // The parser reads only the body data: an `error` key next to real numbers does not discard them
  // (the prompt tells the model to send the error "and nothing else", so the two never belong together).
  assert.equal(parseBodyProfile({ ...SAMPLE_ANSWER, error: 'not_full_body' }, NOW_ISO)?.bodyFatPct, 22);
  assert.equal(parseBodyProfile({}, NOW_ISO), null);
  assert.equal(parseBodyProfile(null, NOW_ISO), null);
  assert.equal(parseBodyProfile(undefined, NOW_ISO), null);
  assert.equal(parseBodyProfile('{"bodyFatPct": 20}', NOW_ISO), null, 'a JSON string is not parsed here');
  assert.equal(parseBodyProfile({ bodyFatPct: 'abc', belly: 'flat' }, NOW_ISO), null);
  assert.equal(parseBodyProfile({ bodyFatPct: 80, belly: 2 }, NOW_ISO)?.bodyFatPct, 60, 'clamped to the top');
  assert.equal(parseBodyProfile({ bodyFatPct: 80, belly: 2 }, NOW_ISO)?.belly, 1);
  assert.equal(parseBodyProfile({ bodyFatPct: 1, belly: -1 }, NOW_ISO)?.bodyFatPct, 5, 'clamped to the bottom');
  assert.equal(parseBodyProfile({ bodyFatPct: 1, belly: -1 }, NOW_ISO)?.belly, 0);
  const odd = parseBodyProfile({ bodyFatPct: 18, muscle: 'huge', build: 'wide', posture: 'leaning' }, NOW_ISO)!;
  assert.equal(odd.muscle, 'average');
  assert.equal(odd.build, 'average');
  assert.equal(odd.posture, 'neutral');
  assert.equal(odd.notes, undefined);
  // Either number alone is enough; without a belly value it follows the body fat.
  assert.equal(parseBodyProfile({ belly: 0.5 }, NOW_ISO)?.belly, 0.5);
  assert.equal(parseBodyProfile({ belly: 0.5 }, NOW_ISO)?.bodyFatPct, undefined);
  assert.equal(parseBodyProfile({ bodyFatPct: 20 }, NOW_ISO)?.belly, 0.5);
  assert.equal(parseBodyProfile({ bodyFatPct: 30 }, NOW_ISO)?.belly, 1);
  // Numbers may arrive as strings.
  assert.equal(parseBodyProfile({ bodyFatPct: '22', belly: '0.4' }, NOW_ISO)?.bodyFatPct, 22);
});

test('v10 avatar body: the direct transport sends the photo to the vision model and returns the raw answer', async () => {
  let reply = JSON.stringify(SAMPLE_ANSWER);
  await withFakeEndpoint(
    () => reply,
    async (captured) => {
      const res = (await handleDirect('/api/avatar/body', { imageBase64: 'QUJD', mimeType: 'image/png', name: 'Ari' }, visionProfile, true, {})) as Record<string, unknown>;
      const call = captured()[0];
      assert.equal(captured().length, 1);
      assert.equal(call.url, 'https://mock.test/v1/chat/completions');
      assert.equal(call.body.model, 'mock-vision', 'the vision model serves the photo');
      assert.equal(call.body.max_tokens, 400);
      assert.equal(call.body.messages?.[0]?.role, 'system');
      assert.equal(call.body.messages?.[0]?.content, AVATAR_BODY_SYSTEM);
      const parts = call.body.messages?.[1]?.content as Array<Record<string, unknown>>;
      assert.deepEqual(parts[0], { type: 'image_url', image_url: { url: 'data:image/png;base64,QUJD' } }, 'the photo is the first part, as a data URL');
      assert.equal(parts[1].type, 'text');
      assert.equal(parts[1].text, buildAvatarBodyPrompt('Ari'));
      // The answer is passed through untouched — clamping and defaults are the parser's job.
      assert.deepEqual(res, { ...SAMPLE_ANSWER, provider: 'Mock Vision' });
      assert.equal((res as { bodyFatPct: number }).bodyFatPct, 22);
      // A value outside the prompt's range is not corrected by the transport.
      reply = JSON.stringify({ ...SAMPLE_ANSWER, bodyFatPct: 80, belly: 2 });
      const raw = (await handleDirect('/api/avatar/body', { imageBase64: 'QUJD', mimeType: 'image/jpeg' }, visionProfile, true, {})) as { bodyFatPct: number; belly: number };
      assert.equal(raw.bodyFatPct, 80);
      assert.equal(raw.belly, 2);
      assert.equal(parseBodyProfile(raw, NOW_ISO)?.bodyFatPct, 60, 'the parser clamps it');
      // An answer wrapped in a code fence still arrives as JSON.
      reply = '```json\n{"error": "not_full_body"}\n```';
      const notBody = (await handleDirect('/api/avatar/body', { imageBase64: 'QUJD', mimeType: 'image/jpeg' }, visionProfile, true, {})) as Record<string, unknown>;
      assert.deepEqual(notBody, { error: 'not_full_body', provider: 'Mock Vision' });
      assert.equal(parseBodyProfile(notBody, NOW_ISO), null, 'the app turns the signal into "no profile"');
      // Without a mime type the photo is sent as JPEG.
      const last = captured()[captured().length - 1];
      assert.deepEqual((last.body.messages?.[1]?.content as Array<Record<string, unknown>>)[0], { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,QUJD' } });
    }
  );
});

test('v10 avatar body: the direct transport rejects a missing photo, a non-object answer and an unknown path', async () => {
  let reply = 'not json at all {{{';
  await withFakeEndpoint(
    () => reply,
    async (captured) => {
      await assert.rejects(
        () => handleDirect('/api/avatar/body', { mimeType: 'image/jpeg', name: 'Ari' }, visionProfile, true, {}),
        (err: unknown) => err instanceof AiError && err.code === 'server' && err.status === 400 && /Full-body photo is required/.test(err.message)
      );
      await assert.rejects(
        () => handleDirect('/api/avatar/body', { imageBase64: '   ', mimeType: 'image/jpeg' }, visionProfile, true, {}),
        (err: unknown) => err instanceof AiError && err.code === 'server' && err.status === 400
      );
      assert.equal(captured().length, 0, 'no request leaves the device without a photo');
      await assert.rejects(
        () => handleDirect('/api/avatar/body', { imageBase64: 'QUJD', mimeType: 'image/jpeg' }, visionProfile, true, {}),
        (err: unknown) => err instanceof AiError && err.code === 'parse' && err.status === 502 && /Could not read the body/.test(err.message)
      );
      // A JSON array is a well-formed answer to the transport, but not the object the endpoint promises.
      reply = '[{"bodyFatPct": 20}]';
      await assert.rejects(
        () => handleDirect('/api/avatar/body', { imageBase64: 'QUJD', mimeType: 'image/jpeg' }, visionProfile, true, {}),
        (err: unknown) => err instanceof AiError && err.code === 'parse' && err.status === 502
      );
      // Only the exact path is known; a look-alike is still refused.
      await assert.rejects(() => handleDirect('/api/avatar/body/x', { imageBase64: 'QUJD' }, visionProfile, true, {}), /Unknown AI request: \/api\/avatar\/body\/x/);
      await assert.rejects(() => handleDirect('/api/avatar', { imageBase64: 'QUJD' }, visionProfile, true, {}), /Unknown AI request: \/api\/avatar$/);
    }
  );
});
