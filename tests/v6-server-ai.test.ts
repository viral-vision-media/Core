/**
 * v6 server-AI tests — model-id migration, retry, Live tool declarations, the shared agent
 * instruction, WAV/MP3 detection, the server status cache, the route cache, and the speech
 * fallback orchestration. No keys, no network: fetch / the browser recogniser are stubbed.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AiProfile } from '../src/types/core';
import { createEmptyData } from '../src/data/seed';
import { AI_MODELS, ALLOWED_VOICES, isAllowedVoice, isStaleModelId, migrateModelId, STALE_MODEL_IDS } from '../src/services/aiModels';
import { AI_PRESETS, createProfileFromPreset, ensureProfileModelsMigrated, getAiProfiles, migrateProfileModels, setAiProfiles, type AiProfileStore } from '../src/services/aiProfiles';
import { AGENT_TOOLS } from '../src/services/agentTools';
import { AGENT_TRUTH_RULES, buildAgentSystemInstruction, buildAgentSystemPrompt, buildToolResultsTurn, toLiveFunctionDeclarations } from '../src/services/agentPrompt';
import { CHECKIN_SPEC, JSON_ENDPOINTS, PLAN_DAY_SPEC, isJsonEndpoint, schemaFor } from '../src/services/jsonEndpoints';
import { backoffDelayMs, isTransientError, withRetry } from '../src/utils/retry';
import { detectAudioContainer, ensurePlayableAudio, mimeForContainer, pcmBase64ToWavBase64, sampleRateFromMime, base64ToBytes, bytesToBase64 } from '../src/utils/audioFormat';
import { normalizeCoreData } from '../src/store/useCoreStore';
import { AiError, hasAnyChatAvailable, hasGeminiLive, parseServerAiStatus, recheckServerRoute, refreshServerAiStatus, resolveAiRoute, serverAiAvailable, aiRequest } from '../src/services/ai';
import { RECORD_DEFAULTS, canRecord, listen, listenWithFallback, recordUntil, RECO_NOT_AVAILABLE_CODES, describeRecoError } from '../src/utils/speech';
import { duckMusic as duckFromAudio } from '../src/utils/audio';
import { duckMusic, getMusicState, setMusicVolume } from '../src/utils/music';

// ---------------------------------------------------------------------------
// Environment: a localStorage shim, `window` (the shared fetch helper uses window.setTimeout), a fetch router.
// ---------------------------------------------------------------------------
const mem = new Map<string, string>();
const realFetch = globalThis.fetch;
const realWindow = (globalThis as { window?: unknown }).window;
const realNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const realMediaRecorder = (globalThis as { MediaRecorder?: unknown }).MediaRecorder;
const realRAF = (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame;
const realCAF = (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame;
const realAudioContext = (globalThis as { AudioContext?: unknown }).AudioContext;

type Handler = () => Response;
let routes: Array<{ match: string; handler: Handler }> = [];
let fetched: string[] = [];

function reply(status: number, body: unknown, contentType = 'application/json'): Response {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(text, { status, headers: { 'content-type': contentType } });
}

before(() => {
  (globalThis as { window?: unknown }).window = globalThis;
  (globalThis as { localStorage: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, String(v)),
    removeItem: (k: string) => void mem.delete(k),
  };
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : String(input);
    fetched.push(url);
    const route = routes.find((r) => url.includes(r.match));
    return route ? route.handler() : reply(404, { error: 'not found' });
  }) as typeof fetch;
});

after(() => {
  globalThis.fetch = realFetch;
  (globalThis as { window?: unknown }).window = realWindow;
  if (realNavigator) Object.defineProperty(globalThis, 'navigator', realNavigator);
  else delete (globalThis as { navigator?: unknown }).navigator;
  (globalThis as { MediaRecorder?: unknown }).MediaRecorder = realMediaRecorder;
  (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = realRAF;
  (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame = realCAF;
  (globalThis as { AudioContext?: unknown }).AudioContext = realAudioContext;
});

function gemini(overrides: Partial<AiProfile> = {}): AiProfile {
  const base = createProfileFromPreset('gemini', 'test-key');
  return { ...base, ...overrides, id: overrides.id ?? base.id };
}

// ---------------------------------------------------------------------------
// A. Model defaults + migration
// ---------------------------------------------------------------------------
describe('v6 model defaults and migration', () => {
  it('uses the verified model ids and keeps the coach voices', () => {
    assert.deepEqual(AI_MODELS, {
      text: 'gemini-helium',
      tts: 'gemini-3.8-flash-lite-tts',
      ttsFallback: 'gemini-3.8-flash-tts',
      transcribe: 'gemini-3.5-transcribe',
      live: 'gemini-4-live',
    });
    assert.deepEqual([...ALLOWED_VOICES], ['Charon', 'Fenrir', 'Puck']);
    assert.ok(isAllowedVoice('Fenrir') && !isAllowedVoice('rob') && !isAllowedVoice(undefined));
    // the Gemini preset is created with the current ids
    const preset = AI_PRESETS.find((p) => p.key === 'gemini')!;
    assert.equal(preset.profile.model, AI_MODELS.text);
    assert.equal(preset.profile.ttsModel, AI_MODELS.tts);
    assert.equal(preset.profile.sttModel, AI_MODELS.transcribe);
  });

  it('maps every stale id to its current replacement and leaves current ids alone', () => {
    assert.deepEqual(STALE_MODEL_IDS, {
      'gemini-flash-latest': 'text',
      'gemini-2.0-flash': 'text',
      'gemini-1.5-flash': 'text',
      'gemini-live-2.5-flash-preview': 'live',
    });
    assert.equal(migrateModelId('gemini-flash-latest'), 'gemini-helium');
    assert.equal(migrateModelId('gemini-2.0-flash'), AI_MODELS.text);
    assert.equal(migrateModelId('gemini-1.5-flash'), AI_MODELS.text);
    assert.equal(migrateModelId('gemini-live-2.5-flash-preview'), 'gemini-4-live');
    assert.equal(migrateModelId('gemini-helium'), 'gemini-helium');
    assert.equal(migrateModelId('some-custom-model'), 'some-custom-model');
    assert.equal(migrateModelId(''), '');
    // the TTS fallback is still a current id — never rewritten
    assert.ok(!isStaleModelId('gemini-3.8-flash-tts'));
    assert.equal(migrateModelId('gemini-3.8-flash-tts'), 'gemini-3.8-flash-tts');
    assert.equal(migrateModelId('gemini-3.8-flash-lite-tts'), 'gemini-3.8-flash-lite-tts');
  });

  it('rewrites stale model ids of Gemini profiles per field and leaves other providers untouched', () => {
    const stale: AiProfileStore = {
      migrated: true,
      usage: {},
      profiles: [
        gemini({ id: 'g1', model: 'gemini-flash-latest', sttModel: 'gemini-flash-latest', ttsModel: 'gemini-3.8-flash-tts' }),
        gemini({ id: 'g2', model: 'my-own-model', sttModel: undefined }),
        { ...createProfileFromPreset('openai', 'k'), id: 'o1', model: 'gemini-flash-latest' },
        gemini({ id: 'g3', model: 'gemini-live-2.5-flash-preview', ttsModel: 'gemini-2.0-flash' }),
      ],
    };
    const next = migrateProfileModels(stale);
    assert.notEqual(next, stale, 'a change returns a new store');
    assert.equal(next.profiles[0].model, AI_MODELS.text);
    assert.equal(next.profiles[0].sttModel, AI_MODELS.transcribe, 'the speech model follows its own default, not the chat default');
    assert.equal(next.profiles[0].ttsModel, 'gemini-3.8-flash-tts', 'the current TTS fallback stays the primary it was');
    assert.equal(next.profiles[1].model, 'my-own-model', 'a customised model is never touched');
    assert.equal(next.profiles[1].sttModel, undefined);
    assert.equal(next.profiles[2].model, 'gemini-flash-latest', 'other providers are not Gemini ids');
    assert.equal(next.profiles[3].model, AI_MODELS.text);
    assert.equal(next.profiles[3].ttsModel, AI_MODELS.tts);
    // idempotent: the migrated store is returned as-is
    assert.equal(migrateProfileModels(next), next);
    // the input is never mutated
    assert.equal(stale.profiles[0].model, 'gemini-flash-latest');
  });

  it('migrates on load and persists the result once per stale id', () => {
    mem.set(
      'core_ai_profiles_v2',
      JSON.stringify({
        migrated: true,
        usage: {},
        profiles: [gemini({ id: 'legacy', model: 'gemini-flash-latest', sttModel: 'gemini-flash-latest' })],
      })
    );
    const loaded = getAiProfiles();
    assert.equal(loaded[0].model, 'gemini-helium');
    assert.equal(loaded[0].sttModel, 'gemini-3.5-transcribe');
    const stored = JSON.parse(mem.get('core_ai_profiles_v2')!) as AiProfileStore;
    assert.equal(stored.profiles[0].model, 'gemini-helium', 'the rewrite is persisted immediately');
    assert.equal(ensureProfileModelsMigrated(), false, 'nothing left to migrate');
    assert.equal(ensureProfileModelsMigrated(), false, 'and it stays that way');
  });

  it('applies the current TTS engine default to an existing install unless the user chose one', () => {
    const base = createEmptyData('Ada');
    const untouched = normalizeCoreData({ ...base, settings: { ...base.settings, ttsEngine: 'local', ttsEngineChosen: false, voicePicked: false, voice54Migrated: true, voiceName: 'Fenrir' } })!;
    assert.equal(untouched.settings.ttsEngine, 'gemini', 'the default engine follows the release when the user never chose');
    assert.equal(untouched.settings.voiceName, 'Fenrir', 'a voice that is not the old default is kept');
    const chosen = normalizeCoreData({ ...base, settings: { ...base.settings, ttsEngine: 'local', ttsEngineChosen: true } })!;
    assert.equal(chosen.settings.ttsEngine, 'local', 'an explicit choice survives every release');
  });
});

// ---------------------------------------------------------------------------
// F. withRetry
// ---------------------------------------------------------------------------
describe('v6 withRetry', () => {
  it('retries a transient failure and resolves with the next success', async () => {
    let calls = 0;
    const out = await withRetry(
      async () => {
        calls++;
        if (calls === 1) throw Object.assign(new Error('fetch failed'), { code: 'network' });
        if (calls === 2) throw Object.assign(new Error('server'), { status: 503 });
        return 'ok';
      },
      { retries: 2, baseMs: 1, shouldRetry: isTransientError }
    );
    assert.equal(out, 'ok');
    assert.equal(calls, 3);
  });

  it('gives up after `retries` extra attempts and rejects with the last error', async () => {
    let calls = 0;
    await assert.rejects(
      withRetry(
        async () => {
          calls++;
          throw Object.assign(new Error(`boom ${calls}`), { status: 500 });
        },
        { retries: 2, baseMs: 1, shouldRetry: isTransientError }
      ),
      /boom 3/
    );
    assert.equal(calls, 3);
    calls = 0;
    await assert.rejects(withRetry(async () => { calls++; throw new Error('x'); }, { retries: 0, baseMs: 1 }), /x/);
    assert.equal(calls, 1, 'retries: 0 means a single attempt');
  });

  it('never retries a final error (bad key, missing key, offline, deliberate abort, client timeout)', async () => {
    const finals: unknown[] = [
      Object.assign(new Error('bad key'), { code: 'bad-key', status: 401 }),
      Object.assign(new Error('no key'), { code: 'no-key', status: 503 }),
      new AiError('offline', 'offline'),
      Object.assign(new Error('too long'), { code: 'timeout', status: 504 }),
      new DOMException('aborted', 'AbortError'),
      Object.assign(new Error('not found'), { status: 404 }),
      Object.assign(new Error('bad request'), { status: 400 }),
    ];
    for (const err of finals) assert.equal(isTransientError(err), false, String((err as Error).message));
    let calls = 0;
    await assert.rejects(
      withRetry(
        async () => {
          calls++;
          throw new AiError('No AI provider is connected yet.', 'no-key', 503);
        },
        { retries: 2, baseMs: 1, shouldRetry: isTransientError }
      ),
      /No AI provider/
    );
    assert.equal(calls, 1);
  });

  it('recognises network drops and 408/429/5xx as transient, with or without an HTTP status', () => {
    assert.equal(isTransientError(Object.assign(new Error('x'), { status: 429 })), true);
    assert.equal(isTransientError(Object.assign(new Error('x'), { status: 502 })), true);
    assert.equal(isTransientError(Object.assign(new Error('x'), { statusCode: 503 })), true);
    assert.equal(isTransientError(Object.assign(new Error('x'), { code: 'ECONNRESET' })), true);
    assert.equal(isTransientError(new Error('fetch failed')), true);
    assert.equal(isTransientError(new TypeError('und_err_connect_timeout')), true);
    assert.equal(isTransientError(null), false);
    assert.equal(isTransientError('nope'), false);
  });

  it('backs off exponentially with jitter bounded to half a step', () => {
    assert.equal(backoffDelayMs(0, 400, () => 0), 200);
    assert.equal(backoffDelayMs(0, 400, () => 1), 400);
    assert.equal(backoffDelayMs(1, 400, () => 0.5), 600);
    assert.equal(backoffDelayMs(2, 400, () => 0.5), 1200);
    assert.equal(backoffDelayMs(0, 0, () => 1), 0);
    assert.equal(backoffDelayMs(-3, 100, () => 1), 100, 'a negative attempt is treated as the first');
  });
});

// ---------------------------------------------------------------------------
// E3/E6. Agent instruction + Live tool declarations
// ---------------------------------------------------------------------------
describe('v6 agent prompt', () => {
  it('declares every tool for the Live API without the custom required boolean and with uppercase types', () => {
    const decls = toLiveFunctionDeclarations();
    assert.equal(decls.length, AGENT_TOOLS.length);
    assert.deepEqual(decls.map((d) => d.name), AGENT_TOOLS.map((t) => t.name), 'every tool, in order');
    for (const d of decls) {
      assert.match(d.name, /^[a-z0-9_]+$/);
      assert.ok(d.description && d.description.length > 0, `${d.name} description`);
      assert.equal(d.parameters.type, 'OBJECT');
      for (const [key, p] of Object.entries(d.parameters.properties)) {
        assert.match(p.type, /^(STRING|NUMBER|INTEGER|BOOLEAN|ARRAY|OBJECT)$/, `${d.name}.${key} type`);
        assert.ok(!('required' in p), `${d.name}.${key} must not carry a required boolean`);
        for (const k of Object.keys(p)) assert.ok(['type', 'description', 'enum', 'items'].includes(k), `${d.name}.${key} keeps only type/description/enum/items, got ${k}`);
      }
    }
    const logWater = decls.find((d) => d.name === 'log_water')!;
    assert.deepEqual(logWater.parameters.required, ['amountMl']);
    assert.equal(logWater.parameters.properties.amountMl.type, 'NUMBER');
    assert.equal(logWater.parameters.properties.amountMl.description, 'number ml');
    const addHabit = decls.find((d) => d.name === 'add_habit')!;
    assert.deepEqual(addHabit.parameters.properties.frequency.enum, ['daily', 'weekly', 'monthly']);
    const todo = decls.find((d) => d.name === 'make_todo_list')!;
    assert.equal(todo.parameters.properties.items.type, 'ARRAY');
    assert.deepEqual(AGENT_TOOLS.find((t) => t.name === 'log_water')!.parameters.required, ['amountMl'], 'the source definitions are untouched');
  });

  it('builds the shared system instruction with the persona, the context and the truth rules — and no text action block', () => {
    const text = buildAgentSystemInstruction({ name: 'Ada', talkative: true, timeText: '10:00', contextSummary: 'Water 500ml', strictness: 'hard', memory: '- [Goal] Read 30 books', place: 'Gym' });
    assert.match(text, /Core Coach/);
    assert.match(text, /Water 500ml/);
    assert.match(text, /Read 30 books/);
    assert.match(text, /Gym/);
    assert.match(text, /^Tone: /m, 'the strictness tone line is included');
    assert.doesNotMatch(text, /<<ACTIONS>>/, 'native tools are handed to the model, so the text action protocol is not repeated');
    for (const rule of AGENT_TRUTH_RULES) assert.ok(text.includes(rule), `missing rule: ${rule}`);
    // the truth rules the product owner asked for, verbatim in spirit
    assert.match(text, /tool for EVERY state change/i);
    assert.match(text, /list_\* tools or get_today_summary/);
    assert.match(text, /Never claim success before you have the real result/);
    assert.match(text, /matches several existing items/);
    assert.match(text, /Before deleting two or more items/);
    // the direct-transport prompt keeps its text action protocol
    assert.match(buildAgentSystemPrompt({ name: 'Ada', talkative: true, compact: true, timeText: '10:00', snapshot: '' }), /<<ACTIONS>>/);
  });

  it('writes the tool-results turn the same way for the server and the direct transport', () => {
    const turn = buildToolResultsTurn([
      { name: 'log_water', ok: true, label: 'Logged 250 ml' },
      { name: 'toggle_habit', ok: false, error: 'several match', candidates: ['Read', 'Read 10 pages'] },
    ]);
    assert.match(turn, /^The app executed your tool calls\. Real results:\n/);
    assert.match(turn, /"name":"log_water"/);
    assert.match(turn, /"candidates":\["Read","Read 10 pages"\]/);
    assert.match(turn, /Never claim something was done when ok is false/);
    assert.match(turn, /"output" field, answer using it/);
    assert.match(buildToolResultsTurn(null), /Real results:\n\[\]/, 'a missing array is an empty result list');
  });
});

// ---------------------------------------------------------------------------
// E4. The shared JSON endpoint specs
// ---------------------------------------------------------------------------
describe('v6 shared JSON endpoint specs', () => {
  it('covers exactly the fourteen device-only paths and each has a prompt, a system line and a parser', () => {
    const paths = ['/api/coach/checkin', '/api/medicine/analyze', '/api/script/generate', '/api/coach/plan-day', '/api/coach/quit-review', '/api/coach/phone-review', '/api/coach/lines-batch', '/api/coach/initiative', '/api/coach/weekly-review', '/api/workout/plan', '/api/goal/breakdown', '/api/books/guide', '/api/books/ask', '/api/coach/autopilot'];
    for (const p of paths) {
      assert.ok(isJsonEndpoint(p), p);
      const spec = JSON_ENDPOINTS[p];
      assert.equal(spec.path, p);
      assert.ok(spec.system.length > 0 && spec.maxTokens > 0);
      assert.ok(typeof spec.buildPrompt === 'function' && typeof spec.parse === 'function');
      assert.ok(schemaFor(spec, { keys: ['a'] }) === null || typeof schemaFor(spec, { keys: ['a'] }) === 'object', `${p} schema`);
    }
    assert.equal(Object.keys(JSON_ENDPOINTS).length, 14);
    assert.equal(isJsonEndpoint('/api/agent'), false);
  });

  it('parses the check-in and refuses unusable answers with a 502', () => {
    const parsed = CHECKIN_SPEC.parse({ verdict: 'dance', category: 'training', reply: 'Good.', nudge: 'Go.' }, {});
    assert.deepEqual(parsed, { verdict: 'unclear', category: 'training', reply: 'Good.', nudge: 'Go.' });
    assert.equal(CHECKIN_SPEC.parse({ verdict: 'good', category: 'x', reply: 'r', nudge: null }, {}).nudge, null);
    assert.throws(() => CHECKIN_SPEC.parse(null, {}), (e: unknown) => e instanceof AiError && e.status === 502);
    assert.throws(() => CHECKIN_SPEC.buildPrompt({}), /Activity text is required/);
    assert.match(CHECKIN_SPEC.buildPrompt({ activity: 'Training', name: 'Ada' }), /answered: "Training"/);
  });

  it('keeps the plan-day sleep-window guard and the lines-batch key filter', () => {
    const plan = PLAN_DAY_SPEC.parse({ items: [{ time: '23:30', title: 'Night run', category: 'Gym' }, { time: '10:00', title: 'Read', category: 'Stoic' }, { time: '08:00', title: 'Past', category: 'Focus' }] }, { nowMinutes: 9 * 60, bedTime: '23:00', wakeTime: '06:00' });
    assert.deepEqual(plan.items.map((i) => i.title), ['Read']);
    const lines = JSON_ENDPOINTS['/api/coach/lines-batch'].parse({ 'a|1': 'Line one.', 'b|2': '{"not":"a line"}', extra: 'ignored' }, { keys: ['a|1', 'b|2'] });
    assert.deepEqual(lines, { lines: { 'a|1': 'Line one.' } });
  });
});

// ---------------------------------------------------------------------------
// D/E5. WAV / MP3 detection — wrap only raw PCM
// ---------------------------------------------------------------------------
describe('v6 audio container detection', () => {
  const wav = bytesToBase64(new Uint8Array([...new TextEncoder().encode('RIFF'), 0x24, 0x08, 0, 0, ...new TextEncoder().encode('WAVEfmt '), 0, 0, 0, 0]));
  const id3 = bytesToBase64(new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00]));
  const mpeg = bytesToBase64(new Uint8Array([0xff, 0xfb, 0x90, 0x64, 0x00, 0x00]));
  const pcm = bytesToBase64(new Uint8Array(64).fill(0x01));

  it('tells containers from raw PCM by their header', () => {
    assert.equal(detectAudioContainer(base64ToBytes(wav)), 'wav');
    assert.equal(detectAudioContainer(base64ToBytes(id3)), 'mp3');
    assert.equal(detectAudioContainer(base64ToBytes(mpeg)), 'mp3');
    assert.equal(detectAudioContainer(base64ToBytes(pcm)), 'pcm');
    assert.equal(detectAudioContainer(new Uint8Array(0)), 'pcm');
    assert.equal(detectAudioContainer(new Uint8Array([0xff, 0x08, 0x00])), 'pcm', '0xFF followed by a reserved layer is not a frame sync');
    assert.equal(mimeForContainer('mp3'), 'audio/mpeg');
    assert.equal(sampleRateFromMime('audio/L16;codec=pcm;rate=24000'), 24000);
    assert.equal(sampleRateFromMime('audio/pcm', 24000), 24000);
  });

  it('wraps raw PCM in a WAV header exactly once and passes containers through untouched', () => {
    const wrapped = ensurePlayableAudio(pcm, 'audio/L16;codec=pcm;rate=24000');
    assert.equal(wrapped.wrapped, true);
    assert.equal(wrapped.mimeType, 'audio/wav');
    const bytes = base64ToBytes(wrapped.audioBase64);
    assert.equal(bytes.length, 44 + 64);
    assert.equal(new TextDecoder().decode(bytes.subarray(0, 4)), 'RIFF');
    assert.equal(new TextDecoder().decode(bytes.subarray(8, 12)), 'WAVE');
    assert.equal(new DataView(bytes.buffer).getUint32(24, true), 24000, 'the rate from the mime is written into the header');
    assert.equal(new DataView(bytes.buffer).getUint32(40, true), 64);

    for (const [container, b64, mime] of [
      ['wav', wav, 'audio/wav'],
      ['mp3', id3, 'audio/mpeg'],
      ['mp3', mpeg, 'audio/mpeg'],
    ] as const) {
      const out = ensurePlayableAudio(b64, mime);
      assert.equal(out.wrapped, false, container);
      assert.equal(out.audioBase64, b64, `${container} bytes are returned as-is — never a WAV inside a WAV`);
      assert.equal(out.mimeType, mime);
      assert.equal(out.container, container);
    }
    // a WAV announced as audio/wav is left alone; PCM announced by the mime is wrapped even if its bytes look odd
    assert.equal(ensurePlayableAudio(wav, 'audio/wav').wrapped, false);
    assert.equal(ensurePlayableAudio(wav, 'audio/L16;rate=16000').wrapped, true);
    assert.equal(new DataView(base64ToBytes(ensurePlayableAudio(wav, 'audio/L16;rate=16000').audioBase64).buffer).getUint32(24, true), 16000);
    assert.equal(pcmBase64ToWavBase64(pcm, 16000), ensurePlayableAudio(pcm, 'audio/pcm;rate=16000').audioBase64);
  });
});

// ---------------------------------------------------------------------------
// C. Server AI status + route cache
// ---------------------------------------------------------------------------
describe('v6 server AI status', () => {
  it('normalises a health body and defaults the capability flags for older servers', () => {
    assert.deepEqual(parseServerAiStatus({ aiConfigured: true, speechifyConfigured: false, ttsAvailable: true, sttAvailable: true, liveAvailable: true }), {
      checked: true,
      aiConfigured: true,
      speechifyConfigured: false,
      ttsAvailable: true,
      sttAvailable: true,
      liveAvailable: true,
    });
    assert.deepEqual(parseServerAiStatus({ aiConfigured: true }), { checked: true, aiConfigured: true, speechifyConfigured: false, ttsAvailable: true, sttAvailable: true, liveAvailable: true }, 'pre-v6 servers: everything follows aiConfigured');
    const speechifyOnly = parseServerAiStatus({ aiConfigured: false, speechifyConfigured: true });
    assert.deepEqual(speechifyOnly, { checked: true, aiConfigured: false, speechifyConfigured: true, ttsAvailable: true, sttAvailable: false, liveAvailable: false });
    assert.equal(parseServerAiStatus(null).checked, true);
    assert.equal(parseServerAiStatus({ aiConfigured: 'yes' }).aiConfigured, false, 'only real booleans count');
  });

  it('treats a static host (HTML page) as "checked, no server" and shares one answer between callers', async () => {
    routes = [{ match: '/api/health', handler: () => reply(200, '<!doctype html><html>Core</html>', 'text/html') }];
    fetched = [];
    const before = serverAiAvailable();
    assert.equal(before.checked, false, 'nothing is known before the first probe');
    const [a, b] = await Promise.all([refreshServerAiStatus({ force: true }), refreshServerAiStatus({ force: true })]);
    assert.equal(fetched.filter((u) => u.includes('/api/health')).length, 1, 'concurrent callers share one request');
    assert.deepEqual(a, { checked: true, aiConfigured: false, speechifyConfigured: false, ttsAvailable: false, sttAvailable: false, liveAvailable: false });
    assert.deepEqual(b, a);
    assert.deepEqual(serverAiAvailable(), a, 'the cache holds the answer for synchronous readers');
  });

  it('reads the server flags from /api/health and reuses them within the TTL', async () => {
    routes = [{ match: '/api/health', handler: () => reply(200, { ok: true, aiConfigured: true, speechifyConfigured: true, ttsAvailable: true, sttAvailable: true, liveAvailable: true, tools: 11, version: '5.6.0' }) }];
    fetched = [];
    const status = await refreshServerAiStatus({ force: true });
    assert.deepEqual(status, { checked: true, aiConfigured: true, speechifyConfigured: true, ttsAvailable: true, sttAvailable: true, liveAvailable: true });
    await refreshServerAiStatus();
    assert.equal(fetched.length, 1, 'a fresh answer is not fetched again');
    assert.equal(hasGeminiLive(), true, 'the server relay offers Live voice without a local Gemini key');
    setAiProfiles([]);
    assert.equal(hasAnyChatAvailable(), true, 'a server with a key can chat without any local profile');
    await refreshServerAiStatus({ force: true });
    assert.equal(fetched.length, 2, 'force bypasses the TTL');
  });

  it('hasAnyChatAvailable is true for an enabled chat profile with a key, false for disabled / keyless / voice-only', async () => {
    routes = [{ match: '/api/health', handler: () => reply(404, 'not found', 'text/plain') }];
    await refreshServerAiStatus({ force: true });
    setAiProfiles([]);
    assert.equal(hasAnyChatAvailable(), false);
    setAiProfiles([gemini({ id: 'g', enabled: false })]);
    assert.equal(hasAnyChatAvailable(), false, 'disabled');
    setAiProfiles([gemini({ id: 'g', apiKey: '' })]);
    assert.equal(hasAnyChatAvailable(), false, 'no key');
    setAiProfiles([{ ...createProfileFromPreset('speechify', 'sk'), id: 's', caps: ['tts'] }]);
    assert.equal(hasAnyChatAvailable(), false, 'a voice-only profile cannot chat');
    setAiProfiles([gemini({ id: 'g' })]);
    assert.equal(hasAnyChatAvailable(), true);
    assert.equal(hasGeminiLive(), true, 'a local Gemini key offers Live voice');
  });

  it('does not cache "direct" forever: it expires after ten minutes and a manual re-check clears it at once', () => {
    routes = [{ match: '/api/health', handler: () => reply(404, 'x', 'text/plain') }];
    const KEY = 'core_ai_route_v2';
    mem.set(KEY, JSON.stringify({ route: 'direct', at: Date.now() - 11 * 60 * 1000 }));
    assert.equal(resolveAiRoute(), 'server', 'an expired "no server" answer probes again');
    mem.set(KEY, JSON.stringify({ route: 'direct', at: Date.now() - 5 * 60 * 1000 }));
    assert.equal(resolveAiRoute(), 'direct', 'a fresh one is trusted');
    recheckServerRoute();
    assert.equal(mem.has(KEY), false);
    assert.equal(resolveAiRoute(), 'server');
    mem.set('core_ai_route_v1', 'direct');
    assert.equal(resolveAiRoute(), 'server', 'the legacy bare cache is ignored');
    mem.set(KEY, JSON.stringify({ route: 'server', at: 0 }));
    assert.equal(resolveAiRoute(), 'server', 'a cached server never expires');
  });

  it('routes the v2/v3 JSON paths through the server first (no device-only list any more)', async () => {
    recheckServerRoute();
    setAiProfiles([]);
    fetched = [];
    routes = [{ match: '/api/coach/checkin', handler: () => reply(404, { error: 'not found' }) }];
    await assert.rejects(aiRequest('/api/coach/checkin', { activity: 'Training' }), (e: unknown) => e instanceof AiError && e.code === 'no-key', 'falls back to direct mode, which has no profile');
    assert.equal(fetched[0].includes('/api/coach/checkin'), true, 'the server was probed first');
    const cached = JSON.parse(mem.get('core_ai_route_v2')!) as { route: string; at: number };
    assert.equal(cached.route, 'direct');
    assert.ok(Date.now() - cached.at < 5000, 'and remembered with a timestamp');
    // the next call goes straight to the devices — until the ten minutes are over
    fetched = [];
    await assert.rejects(aiRequest('/api/coach/checkin', { activity: 'Training' }));
    assert.equal(fetched.length, 0);
  });

  it('retries a transient server failure once and never a 503', async () => {
    recheckServerRoute();
    setAiProfiles([gemini({ id: 'g' })]);
    let hits = 0;
    routes = [{ match: '/api/voice/stoic', handler: () => { hits++; return hits === 1 ? reply(502, { error: 'bad gateway' }) : reply(200, { text: 'Steady.' }); } }];
    const res = await aiRequest<{ text: string }>('/api/voice/stoic', { occasion: 'test' });
    assert.equal(res.text, 'Steady.');
    assert.equal(hits, 2, 'one retry after a 502');
    // A 503 is the server's definite "no key here": no retry, direct mode takes over at once.
    recheckServerRoute();
    setAiProfiles([]);
    hits = 0;
    fetched = [];
    routes = [{ match: '/api/voice/speak', handler: () => { hits++; return reply(503, { error: 'not configured' }); } }];
    await assert.rejects(aiRequest('/api/voice/speak', { text: 'x' }, 45_000), (e: unknown) => e instanceof AiError && e.code === 'no-key');
    assert.equal(hits, 1, 'the 503 was not retried');
    assert.equal(JSON.parse(mem.get('core_ai_route_v2')!).route, 'direct', 'and the host is remembered as serverless (with a timestamp)');
  });
});

// ---------------------------------------------------------------------------
// G. Speech: listen() fires onEnd once; recordUntil has no mid-sentence cut-off; listenWithFallback
// ---------------------------------------------------------------------------
interface FakeReco {
  lang: string;
  onstart: (() => void) | null;
  onresult: ((e: unknown) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
  started: number;
}
let recos: FakeReco[] = [];
let abortFiresEnd = false;

function installReco(opts: { failStart?: boolean } = {}): void {
  recos = [];
  class Reco implements FakeReco {
    lang = '';
    onstart: (() => void) | null = null;
    onresult: ((e: unknown) => void) | null = null;
    onerror: ((e: { error?: string }) => void) | null = null;
    onend: (() => void) | null = null;
    started = 0;
    constructor() {
      recos.push(this);
    }
    start() {
      this.started++;
      if (opts.failStart) throw new Error('cannot start');
      setTimeout(() => this.onstart?.(), 0);
    }
    stop() {
      setTimeout(() => this.onend?.(), 0);
    }
    abort() {
      // Real browsers do not reliably fire `onend` after abort().
      if (abortFiresEnd) setTimeout(() => this.onend?.(), 0);
    }
  }
  (globalThis as { window?: unknown }).window = globalThis;
  (globalThis as unknown as { SpeechRecognition?: unknown }).SpeechRecognition = Reco;
}

function removeReco(): void {
  delete (globalThis as unknown as { SpeechRecognition?: unknown }).SpeechRecognition;
}

describe('v6 speech', () => {
  it('listen() fires onEnd exactly once — through abort(), through the recognizer, or both', async () => {
    installReco();
    const events: string[] = [];
    const session = listen('en-US', {
      onFinal: (t) => events.push(`final:${t}`),
      onError: (m) => events.push(`error:${m}`),
      onEnd: () => events.push('end'),
      onStart: () => events.push('start'),
    })!;
    assert.ok(session);
    const reco = recos[0];
    await new Promise((r) => setTimeout(r, 5));
    reco.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'Training' }], { isFinal: true })] });
    assert.deepEqual(events, ['start', 'final:Training']);
    session.abort();
    session.abort();
    reco.onend?.();
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(events.filter((e) => e === 'end').length, 1, `exactly one end: ${events.join(',')}`);
    // a real end after stop() also fires once
    recos = [];
    const second = listen('en-US', { onFinal: () => undefined, onError: () => undefined, onEnd: () => events.push('end2') })!;
    second.stop();
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(events.filter((e) => e === 'end2').length, 1);
    // the raw error code reaches the wrapper
    recos = [];
    const codes: string[] = [];
    listen('en-US', { onFinal: () => undefined, onError: () => undefined, onEnd: () => undefined, onErrorCode: (c) => codes.push(c) });
    recos[0].onerror?.({ error: 'not-allowed' });
    assert.deepEqual(codes, ['not-allowed']);
    assert.equal(describeRecoError('not-allowed'), 'Microphone blocked — allow the microphone for Core and try again.');
    assert.equal(describeRecoError('no-speech'), null);
    assert.ok(RECO_NOT_AVAILABLE_CODES.has('not-allowed') && !RECO_NOT_AVAILABLE_CODES.has('no-speech'));
    removeReco();
    assert.equal(listen('en-US', { onFinal: () => undefined, onError: () => undefined, onEnd: () => undefined }), null, 'no recognizer → null');
    installReco({ failStart: true });
    assert.equal(listen('en-US', { onFinal: () => undefined, onError: () => undefined, onEnd: () => undefined }), null, 'a recognizer that cannot start → null');
    removeReco();
  });

  it('recordUntil: loud speech longer than 1.5 s is not cut off, timing uses the clock, a suspended AudioContext is resumed', async () => {
    let resumed = false;
    class FakeCtx {
      state = 'suspended';
      currentTime = 0;
      createMediaStreamSource() {
        return { connect: () => undefined };
      }
      createAnalyser() {
        return { fftSize: 256, frequencyBinCount: 128, getByteTimeDomainData(buf: Uint8Array) {
          for (let i = 0; i < buf.length; i++) buf[i] = 200; // constant loud speech
        } };
      }
      resume() {
        resumed = true;
        this.state = 'running';
        return Promise.resolve();
      }
      close() {
        return Promise.resolve();
      }
    }
    (globalThis as { AudioContext?: unknown }).AudioContext = FakeCtx;
    (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = (cb: (t: number) => void) => setTimeout(() => cb(performance.now()), 16) as unknown as number;
    (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame = (id: number) => clearTimeout(id);
    installRecorder({ autoChunks: 20 });
    assert.equal(canRecord(), true);
    assert.equal(RECORD_DEFAULTS.speechLevel, 0.06);
    assert.equal(RECORD_DEFAULTS.minSpeechMs, 450);
    const levels: number[] = [];
    const t0 = Date.now();
    const rec = await recordUntil(() => false, 2200, { onLevel: (l) => levels.push(l), silenceMs: 1400 });
    const elapsed = Date.now() - t0;
    assert.ok(rec && !('tooShort' in rec), 'a long loud answer is a real recording');
    assert.ok(elapsed >= 2000, `the recording ran to maxMs (${elapsed} ms) — the old 1.5 s shortcut would have stopped it`);
    assert.ok(resumed, 'a suspended AudioContext is resumed before the meter runs');
    assert.ok(levels.length > 10 && levels.every((l) => l > 0.9), 'the meter reports loud input');
  });

  it('recordUntil: guards shouldStop() before and after the microphone opens, and a thrown shouldStop is not fatal', async () => {
    installRecorder({ autoChunks: 3 });
    assert.equal(await recordUntil(() => true, 5000), null, 'stopped before the mic opens → nothing is recorded');
    let opened = 0;
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    (navigator.mediaDevices as { getUserMedia: unknown }).getUserMedia = async (...a: unknown[]) => {
      opened++;
      return original(...(a as []));
    };
    const rec = await recordUntil(() => {
      throw new Error('bug in the caller');
    }, 300);
    assert.equal(opened, 1);
    assert.ok(rec, 'a throwing shouldStop is treated as "keep going" until maxMs');
    (navigator.mediaDevices as { getUserMedia: unknown }).getUserMedia = original;
    Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices: { getUserMedia: async () => { throw new Error('denied'); } } }, configurable: true });
    assert.equal(await recordUntil(() => false, 300), null, 'a denied microphone → null, never a throw');
    installRecorder({});
  });

  it('listenWithFallback: without a browser recognizer the provider engine records, transcribes and ends exactly once', async () => {
    removeReco();
    installRecorder({ autoChunks: 3 });
    recheckServerRoute();
    routes = [
      { match: '/api/health', handler: () => reply(200, { aiConfigured: true, sttAvailable: true }) },
      { match: '/api/voice/transcribe', handler: () => reply(200, { text: '  Working out  ', provider: 'gemini' }) },
    ];
    fetched = [];
    const events: string[] = [];
    const session = listenWithFallback(
      'en-US',
      {
        onFinal: (t) => events.push(`final:${t}`),
        onError: (m) => events.push(`error:${m}`),
        onEnd: () => events.push('end'),
        onStart: () => events.push('start'),
      },
      { silenceMs: 0, maxMs: 5000 }
    );
    assert.ok(session, 'the provider engine takes over');
    await new Promise((r) => setTimeout(r, 60));
    session.stop();
    await new Promise((r) => setTimeout(r, 200));
    assert.deepEqual(events, ['start', 'final:Working out', 'end'], `exactly one final and one end: ${events.join(',')}`);
    const transcribe = fetched.find((u) => u.includes('/api/voice/transcribe'));
    assert.ok(transcribe, 'the recording was sent for transcription');
  });

  it('listenWithFallback: a web engine that fails as "not available" hands over to the provider engine', async () => {
    installReco();
    installRecorder({ autoChunks: 3 });
    routes = [
      { match: '/api/health', handler: () => reply(200, { aiConfigured: true }) },
      { match: '/api/voice/transcribe', handler: () => reply(200, { text: 'Scrolling' }) },
    ];
    const events: string[] = [];
    const errors: string[] = [];
    const session = listenWithFallback('en-US', {
      onFinal: (t) => events.push(`final:${t}`),
      onError: (m) => errors.push(m),
      onEnd: () => events.push('end'),
    }, { silenceMs: 0, maxMs: 5000 })!;
    await new Promise((r) => setTimeout(r, 10));
    recos[0].onerror?.({ error: 'not-allowed' });
    await new Promise((r) => setTimeout(r, 30));
    session.stop();
    await new Promise((r) => setTimeout(r, 200));
    assert.deepEqual(events, ['final:Scrolling', 'end'], `the provider engine finished the session: ${events.join(',')}`);
    assert.deepEqual(errors, ['Microphone blocked — allow the microphone for Core and try again.'], 'the user still learns why the web engine gave up');
  });

  it('listenWithFallback: with a working web engine the provider engine is never started; without either it returns null', async () => {
    installReco();
    const events: string[] = [];
    const session = listenWithFallback('en-US', { onFinal: (t) => events.push(`final:${t}`), onError: () => events.push('error'), onEnd: () => events.push('end') })!;
    recos[0].onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'Reading' }], { isFinal: true })] });
    recos[0].onend?.();
    assert.deepEqual(events, ['final:Reading', 'end']);
    removeReco();
    (globalThis as { MediaRecorder?: unknown }).MediaRecorder = undefined;
    assert.equal(listenWithFallback('en-US', { onFinal: () => undefined, onError: () => undefined, onEnd: () => undefined }), null, 'no recognizer and no MediaRecorder → null');
    installRecorder({});
  });
});

// ---- a tiny MediaRecorder stand-in: emits `autoChunks` data chunks after start() and resolves onstop ----
function installRecorder(opts: { autoChunks?: number }): void {
  class FakeRecorder {
    ondataavailable: ((e: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    state = 'inactive';
    mimeType: string;
    constructor(_stream: MediaStream, init?: { mimeType?: string }) {
      this.mimeType = init?.mimeType || '';
    }
    static isTypeSupported(m: string) {
      return m === 'audio/webm;codecs=opus';
    }
    start() {
      this.state = 'recording';
      for (let i = 0; i < (opts.autoChunks ?? 0); i++) setTimeout(() => this.ondataavailable?.({ data: new Blob([`chunk${i}`]) }), 5 + i * 5);
    }
    stop() {
      this.state = 'inactive';
      setTimeout(() => this.onstop?.(), 0);
    }
  }
  (globalThis as { MediaRecorder?: unknown }).MediaRecorder = FakeRecorder;
  Object.defineProperty(globalThis, 'navigator', {
    value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => undefined }] }) }, onLine: true, userAgent: 'node' },
    configurable: true,
  });
}

// ---------------------------------------------------------------------------
// H. duckMusic
// ---------------------------------------------------------------------------
describe('v6 duckMusic', () => {
  it('is exported from the voice module, idempotent, and restores the exact previous volume', () => {
    assert.equal(duckFromAudio, duckMusic, 'audio.ts re-exports music.ts duckMusic');
    setMusicVolume(0.55);
    assert.equal(getMusicState().volume, 0.55);
    duckMusic(true);
    const afterFirst = getMusicState();
    duckMusic(true);
    assert.equal(getMusicState(), afterFirst, 'a second duck is a no-op (same state object)');
    assert.equal(getMusicState().ducked, true);
    assert.equal(getMusicState().volume, 0.55, 'ducking never touches the volume itself — the gain is derived from it');
    duckMusic(false);
    assert.equal(getMusicState().ducked, false);
    assert.equal(getMusicState().volume, 0.55, 'the exact previous volume is what plays again');
    const settled = getMusicState();
    duckMusic(false);
    assert.equal(getMusicState(), settled, 'an unneeded restore is a no-op too');
  });
});
