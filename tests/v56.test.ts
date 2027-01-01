/**
 * v5.6 unit tests — the voice pool (monthly characters per key, least-used-first routing, the long
 * bench for an exhausted key), spoken coach cues and the Journey timeline. Pure logic only.
 * Run: npm test
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AiProfile, AiProfileUsage, Challenge, CoreData, Habit, JournalEntry, ProofPhoto } from '../src/types/core';
import { createEmptyData } from '../src/data/seed';
import { SPEECHIFY_FREE_MONTH_CHARS } from '../src/types/core';
import { cooldownMsFor, monthKey, rankProfiles, SPEECHIFY_MONTH_COOLDOWN_MS, voiceCharsThisMonth, voicePool } from '../src/services/aiProfiles';
import { habitCueLine, onCoachCue, requestCoachCue, STREAK_MILESTONES } from '../src/utils/coachCue';
import { daySpeech, journeyDays, journeyStats, photoSpeech } from '../src/utils/journey';
import { v56ContextLines } from '../src/utils/aiSnapshot';

const NOW = new Date(2027, 0, 15, 9, 0, 0);
const LAST_MONTH = '2026-12';

function voice(id: string, overrides: Partial<AiProfile> = {}): AiProfile {
  return {
    id,
    label: id.toUpperCase(),
    provider: 'speechify',
    baseUrl: 'https://api.speechify.ai',
    apiKey: 'sk-' + id,
    model: '',
    caps: ['tts'],
    enabled: true,
    priority: 0,
    tier: 'free',
    ...overrides,
  };
}

function used(chars: number, month = '2027-01'): AiProfileUsage {
  return { requests: 1, errors: 0, inputTokens: chars, outputTokens: 0, voiceMonth: month, voiceChars: chars };
}

describe('v5.6 voice pool', () => {
  it('knows the free monthly characters of one built-in key', () => {
    assert.equal(SPEECHIFY_FREE_MONTH_CHARS, 500_000);
    assert.equal(monthKey(NOW), '2027-01');
    assert.equal(monthKey(new Date(2026, 11, 31, 23, 59)), '2026-12');
  });

  it('starts from the voice key that billed fewer characters this month', () => {
    const ranked = rankProfiles([voice('a'), voice('b')], { a: used(120_000), b: used(30_000) }, 'tts', { now: NOW.getTime() });
    assert.deepEqual(ranked.map((p) => p.id), ['b', 'a']);
  });

  it('falls back to the profile order when both pools are equally used', () => {
    const ranked = rankProfiles([voice('a'), voice('b')], {}, 'tts', { now: NOW.getTime() });
    assert.deepEqual(ranked.map((p) => p.id), ['a', 'b']);
    const tied = rankProfiles([voice('a'), voice('b')], { a: used(500), b: used(500) }, 'tts', { now: NOW.getTime() });
    assert.deepEqual(tied.map((p) => p.id), ['a', 'b']);
  });

  it("keeps a user's priority order above usage", () => {
    const ranked = rankProfiles([voice('a'), voice('b', { priority: 2 })], { a: used(400_000), b: used(100) }, 'tts', { now: NOW.getTime() });
    assert.deepEqual(ranked.map((p) => p.id), ['a', 'b']);
  });

  it('does not count what a key billed last month', () => {
    assert.equal(voiceCharsThisMonth(used(450_000, LAST_MONTH), NOW), 0);
    assert.equal(voiceCharsThisMonth(used(450_000), NOW), 450_000);
    assert.equal(voiceCharsThisMonth(undefined, NOW), 0);
    const ranked = rankProfiles([voice('a'), voice('b')], { a: used(450_000, LAST_MONTH), b: used(20) }, 'tts', { now: NOW.getTime() });
    assert.deepEqual(ranked.map((p) => p.id), ['a', 'b']);
  });

  it('leaves chat routing untouched by voice counters', () => {
    const chat = (id: string) => voice(id, { provider: 'gemini', caps: ['chat'] });
    const ranked = rankProfiles([chat('a'), chat('b')], { a: used(10), b: used(0) }, 'chat', { now: NOW.getTime() });
    assert.deepEqual(ranked.map((p) => p.id), ['a', 'b']);
  });

  it('benches a voice key whose monthly characters are used up for hours, not half an hour', () => {
    assert.equal(cooldownMsFor('quota', 402, 'speechify'), SPEECHIFY_MONTH_COOLDOWN_MS);
    assert.equal(SPEECHIFY_MONTH_COOLDOWN_MS, 6 * 60 * 60 * 1000);
    assert.equal(cooldownMsFor('quota', 402), 30 * 60 * 1000, 'other providers keep the short cooldown');
    assert.equal(cooldownMsFor('rate-limit', 429, 'speechify'), 10 * 60 * 1000, 'a per-second rate limit is still short');
    assert.equal(cooldownMsFor('bad-key', 401, 'speechify'), 60 * 60 * 1000);
  });
});

describe('v5.6 voice pool meter', () => {
  it('lists the voice keys with what each billed this month (the Settings meter)', () => {
    const mem = new Map<string, string>();
    (globalThis as unknown as { localStorage: unknown }).localStorage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
    };
    mem.set(
      'core_ai_profiles_v2',
      JSON.stringify({
        profiles: [
          voice('mine'),
          voice('other', { apiKey: 'sk-own-key', label: 'My own key' }),
          voice('empty', { apiKey: '' }),
          voice('chat', { provider: 'gemini', caps: ['chat'] }),
        ],
        usage: { mine: used(60_000), other: { ...used(9_000, LAST_MONTH), cooldownUntil: NOW.getTime() + 60_000 } },
        migrated: true,
      })
    );
    const pool = voicePool(NOW);
    assert.deepEqual(pool, [
      { id: 'mine', label: 'MINE', chars: 60_000, freeChars: undefined, cooling: false, builtIn: false },
      { id: 'other', label: 'My own key', chars: 0, freeChars: undefined, cooling: true, builtIn: false },
    ]);
  });

});

describe('v5.6 spoken coach cues', () => {
  it('delivers a cue to every listener and ignores empty lines', () => {
    const got: string[] = [];
    const off = onCoachCue((line) => got.push('one:' + line));
    onCoachCue((line) => got.push('two:' + line));
    requestCoachCue(' Day one is in the books. ');
    requestCoachCue('   ');
    requestCoachCue(null);
    assert.deepEqual(got, ['one:Day one is in the books.', 'two:Day one is in the books.']);
    off();
    got.length = 0;
    requestCoachCue('after unsubscribe');
    assert.deepEqual(got, ['two:after unsubscribe']);
  });

  it('keeps delivering when one listener throws', () => {
    const got: string[] = [];
    onCoachCue(() => {
      throw new Error('broken listener');
    });
    onCoachCue((line) => got.push(line));
    assert.doesNotThrow(() => requestCoachCue('still delivered'));
    assert.deepEqual(got, ['still delivered']);
  });

  it('speaks at streak milestones, on a comeback, every 25 votes — and stays quiet otherwise', () => {
    assert.ok(STREAK_MILESTONES.includes(66));
    assert.match(habitCueLine({ title: 'Read 10 pages', streak: 7, yesterdayMissed: false }) || '', /^7 days of read 10 pages in a row\./);
    assert.match(habitCueLine({ title: 'Read 10 pages', streak: 66, yesterdayMissed: false }) || '', /it runs itself/);
    const comeback = habitCueLine({ title: 'Read 10 pages', streak: 1, yesterdayMissed: true });
    assert.match(comeback || '', /Yesterday slipped on read 10 pages\. Today you came back/);
    assert.match(comeback || '', /Never miss twice\./);
    assert.equal(habitCueLine({ title: 'Read 10 pages', streak: 2, yesterdayMissed: false }), null);
    assert.equal(habitCueLine({ title: 'Read 10 pages', streak: 3, yesterdayMissed: false, total: 50 }), '3 days of read 10 pages in a row. That is who you are becoming.', 'the milestone wins over the vote count');
    assert.match(habitCueLine({ title: 'Read 10 pages', streak: 4, yesterdayMissed: false, total: 50 }) || '', /50 votes/);
    assert.equal(habitCueLine({ title: 'Read 10 pages', streak: 4, yesterdayMissed: false, total: 51 }), null);
  });
});

function proof(id: string, date: string, category: ProofPhoto['category'], createdAt: string, extra: Partial<ProofPhoto> = {}): ProofPhoto {
  return { id, date, category, note: '', createdAt, ...extra };
}

function journeyFixture(): CoreData {
  const d = createEmptyData('Ada');
  d.habits = [{ id: 'h1', title: 'Read 10 pages', category: 'Health', type: 'boolean', target: 1, unit: '', createdAt: '' } as Habit];
  d.proofs = [
    proof('p1', '2027-01-15', 'Memory', '2027-01-15T18:40:00.000Z', { caption: 'A sunset over the rooftops.', aiFeedback: 'Well framed.' }),
    proof('p2', '2027-01-15', 'Book Reading', '2027-01-15T08:21:00.000Z', { note: 'Page 34' }),
    proof('p3', '2027-01-13', 'Workout', '2027-01-13T07:00:00.000Z'),
  ];
  d.dayReviews = {
    '2027-01-15': { date: '2027-01-15', rating: 7, win: 'Started a challenge and kept day 1', createdAt: '2027-01-15T21:00:00.000Z' },
    '2027-01-14': { date: '2027-01-14', rating: 0, win: '', createdAt: '2027-01-14T21:00:00.000Z' }, // never really rated → not content
  };
  d.habitDetails = {
    '2027-01-15:h1': { note: 'Read after coffee', rating: 4, at: '2027-01-15T08:30:00.000Z' },
    '2027-01-12:h1': { note: '', at: '2027-01-12T08:30:00.000Z' }, // empty → not content
    '2027-01-11:h9': { note: 'Old habit, deleted since', at: '2027-01-11T08:30:00.000Z' },
  };
  d.challenges = [
    {
      id: 'c1', title: '7-Day Morning Protocol', days: 7, category: 'discipline', mode: 'flexible', startDate: '2027-01-09', startedAt: '2027-01-09T06:00:00.000Z',
      rules: [], log: { '2027-01-15': 'done', '2027-01-13': 'rest', '2027-01-14': 'free' }, resets: 0, bestRun: 0, status: 'active', createdAt: '2027-01-09T06:00:00.000Z',
    } as Challenge,
  ];
  d.journal = [
    { id: 'j1', date: '2027-01-13', mood: 4, win: 'Woke early', lesson: '', gratitude: '', note: '', createdAt: '2027-01-13T20:00:00.000Z' } as JournalEntry,
    { id: 'j2', date: '2027-01-10', mood: 0, win: '', lesson: '', gratitude: '', note: '', createdAt: '2027-01-10T20:00:00.000Z' } as JournalEntry, // blank entry
  ];
  return d;
}

describe('v5.6 coach memory of recent days', () => {
  it('gives the coach the last days it can be asked about by voice (before today)', () => {
    const lines = v56ContextLines(journeyFixture(), '2027-01-16');
    assert.equal(lines.length, 1);
    const text = lines[0];
    assert.match(text, /^Recent days kept \(oldest first\):\n/);
    assert.ok(text.indexOf('2027-01-11') < text.indexOf('2027-01-13') && text.indexOf('2027-01-13') < text.indexOf('2027-01-15'), 'oldest first');
    assert.match(text, /Monday 2027-01-11: a habit: Old habit, deleted since/);
    assert.match(text, /Wednesday 2027-01-13: 1 photo \(Workout\) · 7-Day Morning Protocol: rest day · journal win: Woke early/);
    assert.match(text, /Friday 2027-01-15: 2 photos \(Memory: A sunset over the rooftops\.; Book Reading: Page 34\) · rated 7\/10, win: Started a challenge and kept day 1 · 7-Day Morning Protocol: kept · Read 10 pages felt 4\/5: Read after coffee/);
    // nothing from today or later reaches the context, and a fresh user adds no line at all
    assert.equal(v56ContextLines(journeyFixture(), '2027-01-01').length, 0);
    assert.equal(v56ContextLines(createEmptyData('Ada'), '2027-01-16').length, 0);
  });
});

describe('v5.6 Journey', () => {
  it('shows every day that keeps something, newest first, and nothing else', () => {
    const days = journeyDays(journeyFixture());
    assert.deepEqual(days.map((x) => x.date), ['2027-01-15', '2027-01-13', '2027-01-11']);
    const today = days[0];
    assert.deepEqual(today.photos.map((p) => p.id), ['p1', 'p2'], 'photos newest first');
    assert.equal(today.review?.rating, 7);
    assert.deepEqual(today.habitNotes.map((h) => h.title), ['Read 10 pages']);
    assert.deepEqual(today.challengeDays.map((c) => [c.id, c.status]), [['c1', 'done']]);
    // 13 Jan: a photo, a rest day and a journal entry — no review, no notes
    assert.deepEqual(days[1].challengeDays.map((c) => c.status), ['rest']);
    assert.equal(days[1].journals.length, 1);
    assert.equal(days[1].review, undefined);
    assert.equal(days[1].habitNotes.length, 0);
    // 11 Jan: a note on a habit that no longer exists is still the user's memory
    assert.equal(days[2].habitNotes[0].title, 'a habit');
  });

  it('counts photos and the photo streak that reaches today', () => {
    const d = journeyFixture();
    d.proofs = d.proofs || [];
    d.proofs.push(proof('p4', '2027-01-16', 'Memory', '2027-01-16T09:00:00.000Z'), proof('p5', '2027-01-17', 'Memory', '2027-01-17T09:00:00.000Z'));
    const days = journeyDays(d);
    const stats = journeyStats(days, '2027-01-17');
    assert.equal(stats.photos, 5);
    assert.equal(stats.photoStreak, 3, '17, 16 and 15 January in a row');
    assert.equal(journeyStats(days, '2027-01-18').photoStreak, 3, 'today without a photo yet still shows yesterday\'s streak');
    assert.equal(journeyStats(journeyDays(createEmptyData('Ada')), '2027-01-17').photos, 0);
  });

  it('respects the day limit', () => {
    const d = createEmptyData('Ada');
    d.proofs = d.proofs || [];
    for (let i = 1; i <= 200; i++) d.proofs.push(proof('p' + i, `2026-${String(Math.floor((i - 1) / 28) + 1).padStart(2, '0')}-${String(((i - 1) % 28) + 1).padStart(2, '0')}`, 'Memory', ''));
    assert.equal(journeyDays(d).length, 120);
    assert.equal(journeyDays(d, 10).length, 10);
  });

  it('speaks a day as one summary and a photo as its description', () => {
    const days = journeyDays(journeyFixture());
    const line = daySpeech(days[0], 'January 15th');
    assert.equal(line, 'January 15th. Two moments: a memory and a reading. You rated it 7 of 10 — solid. Your win: Started a challenge and kept day 1. One challenge day was held — 7-Day Morning Protocol. Notes on Read 10 pages.');
    const rest = daySpeech(days[1], 'January 13th');
    assert.equal(rest, 'January 13th. One moment: a workout. No challenge days were held and one rest day was taken on purpose. A journal entry written.');
    assert.equal(photoSpeech(days[0].photos[0]), 'A sunset over the rooftops. Well framed.');
    assert.equal(photoSpeech(days[0].photos[1]), 'Page 34');
    assert.equal(photoSpeech(days[1].photos[0]), 'a workout from Workout.');
  });
});
