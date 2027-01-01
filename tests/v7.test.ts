/**
 * v7 — one voice at a time, time-aware coaching, smart reminders, scoped music.
 * Pure modules plus a browser stub for the voice arbiter (no React, no real audio).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyData } from '../src/data/seed';
import type { CoreData, Reminder } from '../src/types/core';
import { batchReminderLine, buildReminderTimeline, buildTimeContext, catchUpReminderFor, dayPart, expiredOneOffIds, reminderDelivery } from '../src/utils/timeAwareness';
import { CARE_PROOF_CATEGORY, newlyDoneWithoutPhoto } from '../src/utils/proofPrompts';
import { ALL_CAPTURE_CATEGORIES, CAPTURE_OPTIONS } from '../src/utils/captures';
import { toDateKey } from '../src/utils/date';
import { buildCoachSnapshot } from '../src/coach/snapshot';
import { buildAgentSystemInstruction } from '../src/services/agentPrompt';
import { buildLiveSystemInstruction } from '../src/coach/livePrompt';
import { AGENT_TOOL_NAMES, AGENT_TOOLS } from '../src/services/agentTools';
import { MUSIC_SCOPES, PROCEDURAL_META, searchMusic, stationForMood, scopeForContext, playSting, stingLabel } from '../src/utils/music';
import { speakCoachSpeech, speechPriorityOf, queuedAnnounceCount, stopAllSpeech, currentSpeechPriority, liveVoiceActive, setLiveVoiceGate } from '../src/utils/audio';

// ---------------------------------------------------------------------------
// Time awareness
// ---------------------------------------------------------------------------

test('v7 time: the part of the day follows the clock', () => {
  assert.equal(dayPart(3 * 60), 'night');
  assert.equal(dayPart(6 * 60), 'early_morning');
  assert.equal(dayPart(9 * 60), 'morning');
  assert.equal(dayPart(13 * 60), 'midday');
  assert.equal(dayPart(16 * 60), 'afternoon');
  assert.equal(dayPart(19 * 60), 'evening');
  assert.equal(dayPart(22 * 60 + 30), 'late_evening');
  assert.equal(dayPart(23 * 60 + 30), 'night');
});

test('v7 time: inside the sleep window the context says so and suggests nothing', () => {
  const ctx = buildTimeContext({ wallMinutes: 1 * 60, bedTime: '22:30', wakeTime: '06:00', todayKey: '2027-01-02', weekday: 'Sat' });
  assert.equal(ctx.inSleepWindow, true);
  assert.ok(ctx.lines.some((l) => /sleep window/i.test(l)));
  assert.ok(!ctx.lines.some((l) => /Good moment for/.test(l)));
});

test('v7 time: awake, the context counts down to bedtime and since wake-up', () => {
  const ctx = buildTimeContext({ wallMinutes: 20 * 60, bedTime: '22:30', wakeTime: '06:00', todayKey: '2027-01-02', weekday: 'Sat' });
  assert.equal(ctx.inSleepWindow, false);
  assert.equal(ctx.minutesToBed, 150);
  assert.equal(ctx.minutesSinceWake, 14 * 60);
  assert.ok(ctx.lines.some((l) => /Bedtime is in 2h 30m/.test(l)));
  assert.ok(ctx.lines.some((l) => /woke 14h ago/.test(l)));
});

test('v7 time: the reminder timeline shows done, missed, due now and upcoming', () => {
  const data = {
    reminders: [
      { id: 'a', title: 'Drink water', category: 'Water', time: '07:00', intervalMinutes: 0, enabled: true },
      { id: 'b', title: 'Stretch', category: 'Breathing', time: '07:30', intervalMinutes: 0, enabled: true },
      { id: 'c', title: 'Lunch', category: 'Meal', time: '12:00', intervalMinutes: 0, enabled: true },
      { id: 'd', title: 'Gym', category: 'Gym', time: '18:00', intervalMinutes: 0, enabled: true },
      { id: 'e', title: 'Posture', category: 'Posture', time: '09:00', intervalMinutes: 60, enabled: true },
    ] as Reminder[],
    reminderLogs: { '2027-01-02': { a: { status: 'done', at: 'x' } } },
  } as unknown as Pick<CoreData, 'reminders' | 'reminderLogs'>;
  const t = buildReminderTimeline(data, '2027-01-02', 12 * 60 + 5);
  const by = Object.fromEntries(t.items.map((i) => [i.id, i.status]));
  assert.deepEqual(by, { a: 'done', b: 'missed', c: 'due_now', d: 'upcoming', e: 'interval' });
  assert.deepEqual(t.attention.map((i) => i.id), ['b', 'c']);
  assert.equal(t.done, 1);
  assert.equal(t.next?.id, 'd');
  assert.equal(t.next?.inMinutes, 5 * 60 + 55);
  assert.ok(t.lines.join('\n').includes('12:00 PM Lunch [Meal] — DUE NOW'));
  assert.ok(t.lines.join('\n').includes('MISSED'));
});

test('v7 reminders: a burst becomes one sentence', () => {
  assert.equal(batchReminderLine([{ title: 'Stretch', time: '07:30' }]), "Stretch — it's 7:30 AM.");
  assert.equal(batchReminderLine([{ title: 'A', time: '07:00' }, { title: 'B', time: '07:00' }]), '2 reminders: A and B.');
  assert.equal(batchReminderLine([{ title: 'A', time: '07:00' }, { title: 'B', time: '07:00' }, { title: 'C', time: '07:00' }]), '3 reminders: A, B, and C.');
});

test('v7 reminders: quiet while focusing (unless strict), never for handled or sleep-window intervals', () => {
  assert.deepEqual(reminderDelivery({ strict: false, intervalMinutes: 0 }, { focusRunning: true, inSleepWindow: false, alreadyDone: false }), { notify: true, chime: false, speak: false, deferSpeech: true });
  assert.equal(reminderDelivery({ strict: true, intervalMinutes: 0 }, { focusRunning: true, inSleepWindow: false, alreadyDone: false }).speak, true);
  assert.equal(reminderDelivery({ strict: false, intervalMinutes: 0 }, { focusRunning: false, inSleepWindow: false, alreadyDone: true }).notify, false);
  assert.equal(reminderDelivery({ strict: false, intervalMinutes: 60 }, { focusRunning: false, inSleepWindow: true, alreadyDone: false }).notify, false);
  assert.equal(reminderDelivery({ strict: false, intervalMinutes: 0 }, { focusRunning: false, inSleepWindow: false, alreadyDone: false }).chime, true);
});

test('v7 snapshot: the coach sees the time block, the reminder timeline and missing photo proofs', () => {
  const data = createEmptyData() as CoreData;
  data.settings.name = 'Ari';
  data.settings.bedTime = '22:30';
  data.settings.wakeTime = '06:00';
  data.reminders = [{ id: 'r1', title: 'Read', category: 'Focus', time: '23:00', intervalMinutes: 0, enabled: true }] as Reminder[];
  data.dailyLogs = { ...(data.dailyLogs || {}) };
  const today = toDateKey();
  data.dailyLogs[today] = { ...(data.dailyLogs[today] || ({} as CoreData['dailyLogs'][string])), dailyChecklist: { makeBed: true, faceWashAm: true } };
  const text = buildCoachSnapshot(data, { tempC: 21, tempF: 70, condition: 'Clear', humidity: 40 } as never);
  assert.match(text, /TIME: it is/);
  assert.match(text, /REMINDERS TODAY/);
  assert.match(text, /Read \[Focus\]/);
  assert.match(text, /PHOTO PROOFS MISSING today for: Make Bed, Face Wash/);
  assert.match(text, /MakeBed=done, NO PHOTO/);
});

test('v7 prompts: time, reminder, photo and music rules reach both the text agent and the Live coach', () => {
  const system = buildAgentSystemInstruction({ name: 'Ari', talkative: true, timeText: '2:00 PM', contextSummary: 'SNAP', strictness: 'normal' });
  assert.match(system, /TIME AWARENESS/);
  assert.match(system, /REMINDERS YOU CAN MAKE/);
  assert.match(system, /PHOTO PROOFS/);
  assert.match(system, /next_music \/ stop_music \/ search_music/);
  assert.match(system, /the first sentence is the answer or the action/i);
  const live = buildLiveSystemInstruction({ name: 'Ari', talkative: true, activeTask: false, currentPage: 'Tasks', focus: { id: 'coach' }, snapshot: 'SNAP' });
  assert.match(live, /REMINDERS TODAY/);
  assert.match(live, /open_capture/);
  assert.match(live, /search_music/);
});

// ---------------------------------------------------------------------------
// Music
// ---------------------------------------------------------------------------

test('v7 music: gym, cardio and yoga are separate sections with their own stations', () => {
  const ids = MUSIC_SCOPES.map((s) => s.id);
  assert.ok(ids.includes('cardio') && ids.includes('yoga'));
  assert.equal(PROCEDURAL_META.cardio.scope, 'cardio');
  assert.equal(PROCEDURAL_META.hustle.scope, 'cardio');
  assert.equal(PROCEDURAL_META.yoga.scope, 'yoga');
  assert.equal(PROCEDURAL_META.motivation.scope, 'general');
  assert.equal(scopeForContext('gym'), 'workout');
  assert.equal(scopeForContext('Cardio / HIIT'), 'cardio');
  assert.equal(scopeForContext('Breathing & yoga'), 'yoga');
});

test('v7 music: stations and tracks are found from plain words', () => {
  assert.equal(stationForMood('something calm'), 'calm');
  assert.equal(stationForMood('cardio'), 'cardio');
  assert.equal(stationForMood('yoga music'), 'yoga');
  assert.equal(stationForMood('motivate me'), 'motivation');
  assert.equal(stationForMood('', 'workout'), 'epic');
  const tracks = [
    { id: '1', name: 'Legs Day Mix', scope: 'workout' as const, mediaId: 'm', mimeType: 'audio/mpeg', sizeBytes: 1, addedAt: '', tags: ['hype'] },
    { id: '2', name: 'Lofi Rain', scope: 'focus' as const, mediaId: 'm', mimeType: 'audio/mpeg', sizeBytes: 1, addedAt: '', tags: ['lofi'] },
  ];
  assert.deepEqual(searchMusic('legs', tracks), { opts: { scope: 'workout', trackName: 'Legs Day Mix' }, label: '"Legs Day Mix"' });
  assert.equal(searchMusic('lofi', tracks)?.opts.trackName, 'Lofi Rain');
  assert.equal(searchMusic('something for a run', tracks)?.opts.procedural, 'cardio');
  assert.equal(searchMusic('', tracks), null);
  assert.equal(stingLabel('failure'), 'Reset');
  assert.doesNotThrow(() => playSting('victory'));
});

test('v7 tools: next, previous and search music are real tools', () => {
  for (const n of ['next_music', 'previous_music', 'search_music']) {
    assert.ok(AGENT_TOOL_NAMES.has(n), n);
    assert.ok(AGENT_TOOLS.some((t) => t.name === n), n);
  }
  const search = AGENT_TOOLS.find((t) => t.name === 'search_music');
  assert.deepEqual(search?.parameters.required, ['query']);
});

// ---------------------------------------------------------------------------
// Voice arbiter (browser stubbed)
// ---------------------------------------------------------------------------

function installSpeechStub() {
  const spoken: string[] = [];
  let endCurrent: (() => void) | null = null;
  const synth = {
    getVoices: () => [{ name: 'Test Male', voiceURI: 'test-male', lang: 'en-US', localService: true }],
    speak: (u: { onend?: () => void; onstart?: () => void }) => {
      spoken.push('speak');
      u.onstart?.();
      endCurrent = () => u.onend?.();
    },
    cancel: () => {
      spoken.push('cancel');
      const e = endCurrent;
      endCurrent = null;
      e?.();
    },
    paused: false,
    resume: () => undefined,
  };
  (globalThis as unknown as { window: unknown }).window = { speechSynthesis: synth, setTimeout, clearTimeout, setInterval, clearInterval };
  (globalThis as unknown as { SpeechSynthesisUtterance: unknown }).SpeechSynthesisUtterance = class {
    text = '';
    lang = '';
    voice: unknown = null;
    rate = 1;
    pitch = 1;
    volume = 1;
    onstart: (() => void) | null = null;
    onend: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(text: string) {
      this.text = text;
    }
  };
  return { spoken, end: () => endCurrent?.() };
}

const localSettings = { ttsEngine: 'local' as const, localVoiceFallback: true, coachDucksMusic: false };

test('v7 voice: a cue is skipped while an announcement speaks; a reply takes over; announcements queue', async () => {
  const stub = installSpeechStub();
  stopAllSpeech();
  const settings = localSettings;
  // 1. an announcement starts and keeps speaking (the stub never ends it by itself)
  const announceOpts = { isCue: true, priority: 'announce' as const };
  const announce = speakCoachSpeech('Reminder one', settings, undefined, announceOpts);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(currentSpeechPriority(), 'announce');
  const speaksAfterAnnounce = stub.spoken.filter((s) => s === 'speak').length;

  // 2. a cue arrives → dropped at once, nothing is spoken, nothing is queued
  let cueEnded = false;
  await speakCoachSpeech('Inhale', settings, undefined, { isCue: true, onEnd: () => (cueEnded = true) });
  assert.equal(cueEnded, true);
  assert.equal(stub.spoken.filter((s) => s === 'speak').length, speaksAfterAnnounce);
  assert.equal(queuedAnnounceCount(), 0);

  // 3. a second announcement arrives → waits in line
  await speakCoachSpeech('Reminder two', settings, undefined, { isCue: true, priority: 'announce' });
  assert.equal(queuedAnnounceCount(), 1);

  // 4. a reply arrives → takes over, the queue is kept
  const reply = speakCoachSpeech('Here is your answer.', settings, undefined, { isCue: false });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(currentSpeechPriority(), 'reply');
  assert.equal(queuedAnnounceCount(), 1);

  // 5. the reply ends → the waiting announcement plays
  stub.end();
  await reply;
  await announce;
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(queuedAnnounceCount(), 0);
  assert.equal(currentSpeechPriority(), 'announce');
  stopAllSpeech();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(currentSpeechPriority(), null);
});

test('v7 voice: while a Live session owns the voice nothing is played — important lines are handed to the model', async () => {
  const stub = installSpeechStub();
  stopAllSpeech();
  const said: string[] = [];
  setLiveVoiceGate({ active: () => true, say: (t) => said.push(t) });
  assert.equal(liveVoiceActive(), true);
  const before = stub.spoken.length;
  await speakCoachSpeech('A cue', localSettings, undefined, { isCue: true });
  await speakCoachSpeech('A reminder', localSettings, undefined, { isCue: true, priority: 'announce' });
  await speakCoachSpeech('A reply', localSettings, undefined, { isCue: false });
  assert.equal(stub.spoken.length, before);
  assert.deepEqual(said, ['A reminder', 'A reply']);
  setLiveVoiceGate(null);
  assert.equal(liveVoiceActive(), false);
  assert.equal(speechPriorityOf({ isCue: true }), 'cue');
  assert.equal(speechPriorityOf({ isCue: false }), 'reply');
  assert.equal(speechPriorityOf({ isCue: true, priority: 'announce' }), 'announce');
});

// ---------------------------------------------------------------------------
// v7.0.1 follow-ups: catch-up reminders, one-off expiry, photo-proof watcher
// ---------------------------------------------------------------------------

test('v7 catch-up: a missed reminder comes back once, 30 minutes later, never during sleep', () => {
  const base = { title: 'Stretch', category: 'Breathing' as const, time: '07:30', intervalMinutes: 0 };
  const at = (h: number, m: number) => new Date(2027, 0, 2, h, m, 0, 0);
  const follow = catchUpReminderFor({ reminder: base, now: at(7, 45), bedTime: '22:30', wakeTime: '06:00', todayKey: '2027-01-02', existing: [] });
  assert.equal(follow?.title, 'Catch up: Stretch');
  assert.equal(follow?.time, '08:15');
  assert.equal(follow?.oneOffDate, '2027-01-02');
  assert.match(follow?.aiNote || '', /missed "Stretch" at 7:30 AM/);
  // already exists for that day → nothing
  assert.equal(catchUpReminderFor({ reminder: base, now: at(7, 45), bedTime: '22:30', wakeTime: '06:00', todayKey: '2027-01-02', existing: [{ title: 'Catch up: Stretch', oneOffDate: '2027-01-02' }] }), null);
  // interval reminders and catch-ups never get a catch-up
  assert.equal(catchUpReminderFor({ reminder: { ...base, intervalMinutes: 60 }, now: at(7, 45), bedTime: '22:30', wakeTime: '06:00', todayKey: '2027-01-02', existing: [] }), null);
  assert.equal(catchUpReminderFor({ reminder: { ...base, title: 'Catch up: Stretch' }, now: at(7, 45), bedTime: '22:30', wakeTime: '06:00', todayKey: '2027-01-02', existing: [] }), null);
  // missed right before bedtime → waits for 30 minutes after wake-up, tomorrow
  const late = catchUpReminderFor({ reminder: { ...base, time: '22:00' }, now: at(22, 20), bedTime: '22:30', wakeTime: '06:00', todayKey: '2027-01-02', existing: [] });
  assert.equal(late?.time, '06:30');
  assert.equal(late?.oneOffDate, '2027-01-03');
  // awake in the middle of the night → the catch-up is the same day, after wake-up
  const night = catchUpReminderFor({ reminder: { ...base, time: '01:30' }, now: at(2, 0), bedTime: '22:30', wakeTime: '06:00', todayKey: '2027-01-02', existing: [] });
  assert.equal(night?.time, '06:30');
  assert.equal(night?.oneOffDate, '2027-01-02');
});

test('v7 one-off reminders: expired ones are reported so they can be switched off', () => {
  const ids = expiredOneOffIds(
    [
      { id: 'a', enabled: true, oneOffDate: '2027-01-01' },
      { id: 'b', enabled: true, oneOffDate: '2027-01-02' },
      { id: 'c', enabled: true },
      { id: 'd', enabled: false, oneOffDate: '2027-01-01' },
    ],
    '2027-01-02'
  );
  assert.deepEqual(ids, ['a']);
});

test('v7 photo proofs: only newly ticked photo items without a photo are reported, once per category', () => {
  const proofs = [{ id: 'p', date: '2027-01-02', category: 'Make Bed' as const, note: '', createdAt: '' }];
  assert.deepEqual(newlyDoneWithoutPhoto(undefined, { makeBed: true }, proofs, '2027-01-02'), []);
  assert.deepEqual(
    newlyDoneWithoutPhoto({}, { makeBed: true, faceWashAm: true, brushAm: true, openWindows: true }, proofs, '2027-01-02').sort((a, b) => a.item.localeCompare(b.item)),
    [
      { item: 'brushAm', category: 'Brush Teeth' },
      { item: 'faceWashAm', category: 'Face Wash' },
    ]
  );
  // brushing again in the evening is a new tick → asks once more for that category
  assert.deepEqual(newlyDoneWithoutPhoto({ brushAm: true }, { brushAm: true, brushEve: true }, [], '2027-01-02'), [{ item: 'brushEve', category: 'Brush Teeth' }]);
  // two items of one category ticked in the same change ask once
  assert.deepEqual(newlyDoneWithoutPhoto({}, { brushAm: true, brushEve: true }, [], '2027-01-02'), [{ item: 'brushAm', category: 'Brush Teeth' }]);
  // switching an item off and on again the same day still asks once (no photo yet)
  assert.deepEqual(newlyDoneWithoutPhoto({ makeBed: true }, { makeBed: true }, [], '2027-01-02'), []);
  assert.deepEqual(newlyDoneWithoutPhoto({ makeBed: false }, { makeBed: true }, [], '2027-01-02'), [{ item: 'makeBed', category: 'Make Bed' }]);
});

test('v7 photo proofs: the capture sheet offers every proof the coach asks for', () => {
  const offered = new Set(CAPTURE_OPTIONS.map((o) => o.category));
  for (const category of Object.values(CARE_PROOF_CATEGORY)) assert.ok(offered.has(category), `missing tile for ${category}`);
  assert.ok(CAPTURE_OPTIONS.every((o) => ALL_CAPTURE_CATEGORIES.includes(o.category)));
});
