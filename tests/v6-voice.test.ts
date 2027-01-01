/**
 * v5.4 voice engine tests — the coach voice catalog, sentence pipelining / caption timing (pure),
 * router ordering for the voice, and the Speechify transport against a stubbed endpoint (no keys).
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AiProfile } from '../src/types/core';
import { COACH_VOICES, DEFAULT_VOICE_ID, geminiVoiceFor, isCoachVoice, isSpeechifyVoice, speechifyVoiceFor, voiceById, voicesForProvider } from '../src/services/voices';
import { AI_PRESETS, createProfileFromPreset, rankProfiles } from '../src/services/aiProfiles';
import { handleDirect } from '../src/services/aiTransport';
import { cleanSpeechText, countWords, evenWordTimings, isEchoOf, pauseAfterUnit, splitSpeechUnits, wordIndexAt } from '../src/utils/voiceText';
import { clipCacheKey } from '../src/utils/ttsCache';

function speechify(overrides: Partial<AiProfile> = {}): AiProfile {
  const base = createProfileFromPreset('speechify', 'sk_test_key_1234567890');
  // id was generated randomly; tests may override it for stable ordering
  return { ...base, ...overrides, id: overrides.id ?? base.id };
}

describe('v5.4 voice catalog', () => {
  it('is measured deep male voices with rob as the default and Gemini as the backup set', () => {
    assert.equal(DEFAULT_VOICE_ID, 'rob');
    assert.ok(isSpeechifyVoice('rob') && isSpeechifyVoice('benjamin') && !isSpeechifyVoice('Charon'));
    assert.equal(COACH_VOICES.filter((v) => v.provider === 'speechify').length, 9);
    assert.equal(voicesForProvider('gemini').map((v) => v.id).join(','), 'Charon,Fenrir,Puck');
    // every speechify voice is labelled with its measured pitch, every default entry has a free preview
    for (const v of voicesForProvider('speechify')) {
      assert.ok(v.f0 >= 60 && v.f0 <= 140, `${v.id} f0`);
      assert.ok(v.preview && v.preview.startsWith('https://'), `${v.id} preview`);
    }
  });

  it('maps a requested voice to the closest voice of the provider that finally speaks', () => {
    assert.equal(speechifyVoiceFor('oliver'), 'oliver');
    assert.equal(speechifyVoiceFor('Charon'), 'rob'); // Gemini id on a Speechify profile → default deep voice
    assert.equal(speechifyVoiceFor(undefined), 'rob');
    assert.equal(geminiVoiceFor('rob'), 'Charon'); // Speechify id on the Gemini fallback → Charon
    assert.equal(geminiVoiceFor('Fenrir'), 'Fenrir');
    assert.equal(voiceById('nope').id, 'rob');
    assert.equal(voiceById('Fenrir').style, 'Strong, resonant, motivating, firm male coach voice');
    assert.ok(isCoachVoice('ken') && !isCoachVoice('sarah'));
  });
});

describe('v5.4 sentence pipelining', () => {
  it('keeps short text as one sentence-ending unit', () => {
    assert.deepEqual(splitSpeechUnits('Lock in. Go!'), [{ text: 'Lock in. Go!', sentenceEnd: true }]);
    assert.deepEqual(splitSpeechUnits('   '), []);
  });

  it('strips markdown and joins sentences up to the limit', () => {
    const units = splitSpeechUnits('**Deep** breath. _Hold_ it. Let it go. Stay tall.', 190);
    assert.equal(units.length, 1);
    assert.equal(units[0].text, 'Deep breath. Hold it. Let it go. Stay tall.');
    assert.equal(units[0].sentenceEnd, true);
  });

  it('hard-splits an over-long sentence at word boundaries without a sentence pause in between', () => {
    const words = Array.from({ length: 40 }, (_, i) => `word${i}`);
    const long = words.join(' ');
    const units = splitSpeechUnits(`${long}.`, 90);
    assert.ok(units.length >= 3);
    assert.equal(units.map((u) => u.text).join(' '), `${long}.`);
    assert.equal(units.slice(0, -1).some((u) => u.sentenceEnd), false);
    assert.equal(units[units.length - 1].sentenceEnd, true);
    for (const u of units) assert.ok(u.text.length <= 90);
  });

  it('pauses after sentences, barely after a hard split', () => {
    assert.equal(pauseAfterUnit({ text: 'Done.', sentenceEnd: true }), 180);
    assert.equal(pauseAfterUnit({ text: 'word1 word2', sentenceEnd: false }), 15);
    assert.equal(pauseAfterUnit({ text: 'Hold it,', sentenceEnd: false }), 90);
  });

  it('counts words over the cleaned text so caption indices stay aligned', () => {
    const text = 'Discipline is choosing between what you want now and what you want most. Lock in.';
    const units = splitSpeechUnits(text);
    const total = units.reduce((sum, u) => sum + countWords(u.text), 0);
    assert.equal(total, countWords(cleanSpeechText(text)));
    assert.equal(countWords(''), 0);
  });

  it('finds the word being spoken from the speech marks', () => {
    const marks = [
      { value: 'Discipline', start: 0, end: 547 },
      { value: 'is', start: 547, end: 803 },
      { value: 'choosing', start: 803, end: 1315 },
    ];
    assert.equal(wordIndexAt(marks, -1), -1);
    assert.equal(wordIndexAt(marks, 0), 0);
    assert.equal(wordIndexAt(marks, 600), 1);
    assert.equal(wordIndexAt(marks, 5000), 2);
    assert.equal(wordIndexAt([], 10), -1);
    // engines without marks get even timings that span the clip
    const even = evenWordTimings('one two three four', 4);
    assert.equal(even.length, 4);
    assert.ok(even[3].end > 3000 && even[0].start >= 0);
    assert.deepEqual(evenWordTimings('', 4), []);
  });
});

describe('v5.4 barge-in echo rejection', () => {
  const coach = 'Discipline is choosing between what you want now and what you want most. Lock in and execute the next set.';

  it('treats partial echoes of the coach as echo', () => {
    assert.equal(isEchoOf('want now and what you want most', coach), true);
    assert.equal(isEchoOf('Lock in and execute', coach), true);
    assert.equal(isEchoOf('choosing between what', coach), true);
  });

  it('never interrupts on a fragment (too short to trust)', () => {
    assert.equal(isEchoOf('the', coach), true);
    assert.equal(isEchoOf('what you', coach), true);
    assert.equal(isEchoOf('', coach), true);
  });

  it('accepts genuinely different speech', () => {
    assert.equal(isEchoOf('stop wait, what about my water intake today', coach), false);
    assert.equal(isEchoOf('hey coach, open the gym page for me', coach), false);
    assert.equal(isEchoOf('anything you say', ''), false);
  });
});

describe('v5.4 router — the voice comes first', () => {
  it('offers a Speechify preset that is voice-only and ahead of Gemini', () => {
    const preset = AI_PRESETS.find((p) => p.key === 'speechify');
    assert.ok(preset);
    assert.equal(preset.profile.provider, 'speechify');
    assert.deepEqual(preset.profile.caps, ['tts']);
    assert.equal(preset.profile.model, 'simba-3.5');
    assert.equal(preset.profile.priority, 0);
    const profile = speechify();
    assert.equal(profile.provider, 'speechify');
    assert.equal(profile.ttsFormat, 'mp3_24000_64');
  });

  it('ranks the built-in voice keys before Gemini for TTS and never for chat', () => {
    const v1 = speechify({ id: 's1', label: 'Speechify voice (built-in 1)', apiKey: 'k1' });
    const v2 = speechify({ id: 's2', label: 'Speechify voice (built-in 2)', apiKey: 'k2' });
    const gemini: AiProfile = { ...createProfileFromPreset('gemini', 'g1'), id: 'g1', caps: ['chat', 'vision', 'tts', 'stt'] };
    const ranked = rankProfiles([gemini, v2, v1], {}, 'tts');
    assert.deepEqual(ranked.map((p) => p.id), ['s1', 's2', 'g1']);
    assert.deepEqual(rankProfiles([gemini, v2, v1], {}, 'chat').map((p) => p.id), ['g1']);
    // a key in cooldown is skipped — the other built-in key takes the turn
    const cooled = { s1: { requests: 1, errors: 0, inputTokens: 0, outputTokens: 0, cooldownUntil: Date.now() + 60_000 } };
    assert.deepEqual(rankProfiles([gemini, v2, v1], cooled, 'tts').map((p) => p.id), ['s2', 'g1']);
  });

  it('keys cached clips by voice and text (style only matters for engines steered by text)', () => {
    assert.equal(clipCacheKey('rob', '', 'Lock in.'), 'rob||Lock in.');
    assert.notEqual(clipCacheKey('Charon', 'calm', 'Lock in.'), clipCacheKey('Charon', 'fierce', 'Lock in.'));
  });
});

describe('v5.4 Speechify transport (stubbed endpoint)', () => {
  let captured: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
  const realFetch = globalThis.fetch;
  let reply: { status: number; headers: Record<string, string>; body: unknown } | null = null;

  before(() => {
    (globalThis as { window?: unknown }).window = globalThis;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : String(input);
      captured.push({ url, headers: (init?.headers || {}) as Record<string, string>, body: JSON.parse(String(init?.body || '{}')) });
      const r = reply!;
      return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json', ...r.headers } });
    }) as typeof fetch;
  });
  after(() => {
    globalThis.fetch = realFetch;
  });

  const okBody = {
    audio_data: 'SUQzAAAA',
    audio_format: 'mp3',
    billable_characters_count: 15,
    speech_marks: {
      type: 'sentence',
      start_time: 0,
      end_time: 1200,
      chunks: [
        { type: 'word', value: 'Lock', start: 0, end: 4, start_time: 0, end_time: 400 },
        { type: 'word', value: 'in.', start: 5, end: 8, start_time: 400, end_time: 1200 },
      ],
    },
  };

  it('posts to /v1/audio/speech with the key, the mapped voice, the model and the small format', async () => {
    captured = [];
    reply = { status: 200, headers: {}, body: okBody };
    const out = (await handleDirect('/api/voice/speak', { text: 'Lock in.', voice: 'Charon', style: 'x' }, speechify(), true, {})) as { audioBase64: string; mimeType: string; words: unknown[]; chars: number; voice: string; tokens: { input: number } };
    assert.equal(captured.length, 1);
    assert.equal(captured[0].url, 'https://api.speechify.ai/v1/audio/speech');
    assert.equal(captured[0].headers.Authorization, 'Bearer sk_test_key_1234567890');
    assert.deepEqual(captured[0].body, { input: 'Lock in.', voice_id: 'rob', model: 'simba-3.5', output_format: 'mp3_24000_64' });
    assert.equal(out.audioBase64, 'SUQzAAAA');
    assert.equal(out.mimeType, 'audio/mpeg');
    assert.equal(out.voice, 'rob');
    assert.equal(out.chars, 15);
    assert.deepEqual(out.tokens, { input: 15, output: 0, voiceChars: 15 }); // v5.6: the monthly character count of the key // characters are what the plan bills
    assert.deepEqual(out.words, [
      { value: 'Lock', start: 0, end: 400 },
      { value: 'in.', start: 400, end: 1200 },
    ]);
  });

  it('honours a catalog voice and the profile model / format overrides', async () => {
    captured = [];
    reply = { status: 200, headers: {}, body: okBody };
    await handleDirect('/api/voice/speak', { text: 'Go.', voice: 'oliver' }, speechify({ ttsModel: 'simba-3.2', ttsFormat: 'mp3_24000_128' }), true, {});
    assert.equal(captured[0].body.voice_id, 'oliver');
    assert.equal(captured[0].body.model, 'simba-3.2');
    assert.equal(captured[0].body.output_format, 'mp3_24000_128');
  });

  it('maps a per-second 429 to rate-limit and waits it out once before giving up', async () => {
    captured = [];
    reply = { status: 429, headers: { 'ratelimit-reset': '0.6' }, body: { error: { code: 'rate_limited', message: 'slow down' } } };
    await assert.rejects(
      handleDirect('/api/voice/speak', { text: 'Go.' }, speechify(), true, {}),
      (err: unknown) => {
        const e = err as { code?: string; status?: number };
        return e.code === 'rate-limit' && e.status === 429;
      }
    );
    assert.equal(captured.length, 2, 'one retry after the reset');
    // recovers when the second attempt succeeds
    captured = [];
    reply = { status: 429, headers: { 'ratelimit-reset': '0.6' }, body: { error: { code: 'rate_limited', message: 'slow down' } } };
    const call = handleDirect('/api/voice/speak', { text: 'Go.' }, speechify(), true, {});
    await new Promise((r) => setTimeout(r, 50));
    reply = { status: 200, headers: {}, body: okBody };
    const out = (await call) as { audioBase64: string };
    assert.equal(out.audioBase64, 'SUQzAAAA');
    assert.equal(captured.length, 2);
  });

  it('maps auth, quota and validation failures to router codes', async () => {
    reply = { status: 401, headers: {}, body: { error: { code: 'unauthorized', message: 'bad key' } } };
    await assert.rejects(handleDirect('/api/voice/speak', { text: 'Go.' }, speechify(), true, {}), (e: { code?: string }) => e.code === 'bad-key');
    reply = { status: 402, headers: {}, body: { error: { code: 'quota_exceeded', message: 'monthly limit' } } };
    await assert.rejects(handleDirect('/api/voice/speak', { text: 'Go.' }, speechify(), true, {}), (e: { code?: string }) => e.code === 'quota');
    reply = { status: 400, headers: {}, body: { error: { code: 'validation_failed', message: 'voice_id unknown' } } };
    await assert.rejects(handleDirect('/api/voice/speak', { text: 'Go.' }, speechify(), true, {}), (e: { code?: string }) => e.code === 'model');
    reply = { status: 503, headers: {}, body: { error: { code: 'unavailable', message: 'down' } } };
    await assert.rejects(handleDirect('/api/voice/speak', { text: 'Go.' }, speechify(), true, {}), (e: { code?: string }) => e.code === 'server');
  });

  it('refuses to speak empty text', async () => {
    reply = { status: 200, headers: {}, body: okBody };
    await assert.rejects(handleDirect('/api/voice/speak', { text: '   ' }, speechify(), true, {}), (e: { code?: string }) => e.code === 'server');
  });
});
