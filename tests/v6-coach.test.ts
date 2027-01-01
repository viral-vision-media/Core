/**
 * v6 — the always-on coach: Live system prompt, screen context cues, voice-state labels and the
 * shared snapshot builder. Pure modules only (no React, no browser).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyData } from '../src/data/seed';
import type { CoreData } from '../src/types/core';
import { VALID_TABS } from '../src/services/agentExecutor';
import { buildLiveSystemInstruction, buildOpeningCue, buildScreenCue, pageItems } from '../src/coach/livePrompt';
import { PAGE_LABELS } from '../src/coach/bridge';
import { buildCoachSnapshot } from '../src/coach/snapshot';
import { describeVoiceState } from '../src/coach/voiceState';

const weather = { tempC: 21, tempF: 70, condition: 'Clear', humidity: 40, loading: false, error: '' } as never;

test('v6 coach: the Live instruction carries the tool-truth rules and the snapshot', () => {
  const text = buildLiveSystemInstruction({ name: 'Ari', talkative: true, activeTask: false, currentPage: 'Tasks', focus: { id: 'coach' }, snapshot: 'SNAPSHOT_LINE_XYZ' });
  assert.match(text, /Core Coach/);
  assert.match(text, /never say something is done before the tool result says ok/i);
  assert.match(text, /candidates/);
  assert.match(text, /get_today_summary/);
  assert.match(text, /undo_last_action/);
  assert.match(text, /navigate_to/);
  assert.match(text, /deleting two or more items/i);
  assert.match(text, /SNAPSHOT_LINE_XYZ/);
  assert.match(text, /"Tasks" screen/);
  // Rich talk (user preference) → the longer voice rule
  assert.match(text, /2 to 5 natural sentences/);
});

test('v6 coach: concise voice while the user is mid-task or prefers short replies', () => {
  const midWorkout = buildLiveSystemInstruction({ name: 'Ari', talkative: true, activeTask: true, currentPage: 'Gym / Workout', focus: { id: 'workout', instruction: 'Mid-set on push-ups.' }, snapshot: 's' });
  assert.match(midWorkout, /1 to 3 sentences/);
  assert.match(midWorkout, /RIGHT NOW: Mid-set on push-ups\./);
  const concisePref = buildLiveSystemInstruction({ name: 'Ari', talkative: false, activeTask: false, currentPage: 'Today (home)', focus: { id: 'coach' }, snapshot: 's' });
  assert.match(concisePref, /1 to 3 sentences/);
  assert.doesNotMatch(concisePref, /RIGHT NOW:/);
});

test('v6 coach: opening cue differs for the gym trainer', () => {
  assert.match(buildOpeningCue('Sam', { id: 'workout' }), /ready to start the set/i);
  assert.match(buildOpeningCue('Sam', { id: 'coach' }), /what they want to lock in first/i);
});

test('v6 coach: screen cues list what is on the page so "mark this one" resolves', () => {
  const data = createEmptyData('Ari');
  data.tasks.push({ id: 't1', title: 'Buy milk', priority: 'High', category: 'Personal', dueDate: '2027-01-01', completed: false } as CoreData['tasks'][number]);
  data.tasks.push({ id: 't2', title: 'Stretch', priority: 'Low', category: 'Health', dueDate: '2027-01-01', completed: true } as CoreData['tasks'][number]);
  const items = pageItems('tasks', data);
  assert.ok(items.some((x) => x.startsWith('Buy milk')));
  assert.ok(!items.some((x) => x.startsWith('Stretch')), 'completed tasks are not offered');
  const cue = buildScreenCue(PAGE_LABELS.tasks, items);
  assert.match(cue, /\[screen\] The user is now looking at the Tasks page\./);
  assert.match(cue, /Buy milk/);
  assert.deepEqual(pageItems('settings', data), []);
});

test('v6 coach: every navigation tab has a human page label', () => {
  for (const tab of VALID_TABS) assert.ok(PAGE_LABELS[tab], `missing PAGE_LABELS.${tab}`);
});

test('v6 coach: the shared snapshot renders on an empty install without throwing', () => {
  const text = buildCoachSnapshot(createEmptyData('Ari'), weather);
  assert.match(text, /User: Ari/);
  assert.match(text, /Today habits: 0\/0/);
  assert.match(text, /Open tasks:/);
});

test('v6 coach: every voice state reads differently', () => {
  const base = { liveStatus: 'off' as const, isLive: false, liveBusy: false, liveMicMuted: false, reconnectAttempt: 0, voiceTalk: false, heardText: '', textThinking: false, speakingId: null };
  assert.deepEqual(describeVoiceState(base), { label: 'Voice off', tone: 'idle' });
  assert.equal(describeVoiceState({ ...base, liveStatus: 'connecting' }).label, 'Connecting…');
  assert.equal(describeVoiceState({ ...base, liveStatus: 'reconnecting', reconnectAttempt: 3 }).label, 'Reconnecting (try 3)…');
  assert.equal(describeVoiceState({ ...base, isLive: true, liveStatus: 'listening', liveBusy: true }).tone, 'busy');
  assert.equal(describeVoiceState({ ...base, isLive: true, liveStatus: 'speaking' }).label, 'Speaking — talk to interrupt');
  assert.equal(describeVoiceState({ ...base, isLive: true, liveStatus: 'listening', liveMicMuted: true }).label, 'Muted — mic paused');
  assert.equal(describeVoiceState({ ...base, isLive: true, liveStatus: 'listening' }).label, 'Listening');
  assert.equal(describeVoiceState({ ...base, voiceTalk: true, heardText: 'hello there' }).label, 'Heard: hello there');
  assert.equal(describeVoiceState({ ...base, textThinking: true }).label, 'Thinking…');
  assert.equal(describeVoiceState({ ...base, speakingId: 'a1' }).label, 'Speaking');
});
