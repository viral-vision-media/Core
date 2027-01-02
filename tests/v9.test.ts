/**
 * v9: hourly weather + shower advisor, drink-time hydration pattern, the coach's own initiative.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { CoreData, DailyMetrics, Habit, Reminder, UserSettings } from '../src/types/core';
import { dayHighlights, describeCode, hourAt, hourlyLine, parseOpenMeteoForecast, seasonFor, showerAdvice, sunFor, type HourPoint } from '../src/utils/weather';
import { drinksOn, hydrationInsight, hydrationPattern, minutesOf, suggestedHydrationMinute, type WaterLog } from '../src/utils/hydration';
import { evaluateInitiatives, INITIATIVE_MAX_REMINDERS_PER_DAY } from '../src/utils/coachInitiative';
import { emptyDailyMetrics, toDateKey } from '../src/utils/date';
import { parseGeminiRetry, cooldownMsFor } from '../src/services/aiProfiles';

// ---------- weather ----------

const H = (min: number, tempC: number, rainPct: number, code: number): HourPoint => ({ min, tempC, rainPct, code, sun: sunFor(code) });

test('v9 weather: WMO codes describe themselves and the sun factor follows the cloud cover', () => {
  assert.equal(describeCode(0), 'Clear');
  assert.equal(describeCode(2), 'Partly cloudy');
  assert.equal(describeCode(61), 'Rain');
  assert.equal(describeCode(95), 'Thunderstorm');
  assert.equal(sunFor(0), 1);
  assert.equal(sunFor(3), 0.2);
  assert.equal(sunFor(80), 0);
});

test('v9 weather: dayHighlights says when it rains and when the sun is out (10 AM sun, 2 PM rain)', () => {
  const hourly = [H(8 * 60, 22, 5, 1), H(10 * 60, 26, 2, 0), H(11 * 60, 28, 2, 0), H(12 * 60, 29, 10, 1), H(14 * 60, 22, 70, 61), H(15 * 60, 21, 65, 61)];
  const hi = dayHighlights(hourly, 9 * 60);
  assert.equal(hi.nextRainInMin, 5 * 60); // 2 PM is five hours after 9 AM
  assert.match(hi.rain || '', /2 PM/);
  assert.match(hi.sun || '', /10 AM/);
  // Nothing left today once the rain has started.
  const later = dayHighlights(hourly, 14 * 60 + 5);
  assert.equal(later.sun, null);
  assert.equal(hourAt(hourly, 13 * 60 + 50)?.min, 14 * 60);
  assert.match(hourlyLine(hourly, 9 * 60), /10 AM 26° clear/);
  assert.match(hourlyLine(hourly, 9 * 60), /2 PM 22° rain 70%/);
});

test('v9 weather: season follows temperature and rain', () => {
  assert.equal(seasonFor(1, 8, false), 'winter');
  assert.equal(seasonFor(7, 34, false), 'summer');
  assert.equal(seasonFor(4, 20, false), 'spring');
  assert.equal(seasonFor(10, 18, false), 'autumn');
  assert.equal(seasonFor(7, 26, true), 'rainy');
});

test('v9 weather: shower advice — cold day is hot water, rain coming means shower before it', () => {
  const coldDay = [H(7 * 60, 8, 10, 3), H(9 * 60, 10, 10, 3), H(14 * 60, 18, 60, 61)];
  // 11 AM: the rain is three hours away → shower at 1:30 PM.
  const a = showerAdvice(coldDay, [], 11 * 60, {});
  assert.equal(a.water, 'hot');
  assert.equal(a.season, 'winter');
  assert.match(a.line, /Hot shower/);
  assert.match(a.line, /rain/i);
  assert.equal(a.bestMin, 13 * 60 + 30);
  // Rain more than four hours away: no special timing, the temperature still decides.
  assert.equal(showerAdvice(coldDay, [], 7 * 60, {}).bestMin, null);

  const hotDay = [H(9 * 60, 34, 0, 0), H(12 * 60, 37, 0, 0), H(16 * 60, 35, 0, 0)];
  const b = showerAdvice(hotDay, [], 9 * 60, {});
  assert.equal(b.water, 'cool');
  assert.equal(b.season, 'summer');

  const mild = [H(8 * 60, 24, 0, 1), H(12 * 60, 27, 0, 1)];
  assert.equal(showerAdvice(mild, [], 8 * 60, {}).water, 'warm');
  assert.equal(showerAdvice(hotDay, [], 9 * 60, { coldShowerHabit: true }).water, 'cold');
});

test('v9 weather: Open-Meteo hourly + daily response maps into the forecast shape for today', () => {
  const today = toDateKey(new Date());
  const raw = {
    hourly: {
      time: [`${today}T00:00`, `${today}T01:00`, '1999-01-01T05:00'],
      temperature_2m: [18, 17, 99],
      precipitation_probability: [0, 5, 0],
      weather_code: [1, 3, 0],
    },
    daily: { time: [today], temperature_2m_min: [16], temperature_2m_max: [31], precipitation_probability_max: [40], weather_code: [2], sunrise: [`${today}T06:12`], sunset: [`${today}T18:05`], uv_index_max: [7.5] },
  };
  const f = parseOpenMeteoForecast(raw, today, 0);
  assert.equal(f.hourly.length, 2);
  assert.deepEqual(f.hourly[0], { min: 0, tempC: 18, rainPct: 0, code: 1, sun: 0.8 });
  assert.equal(f.daily[0].sunriseMin, 6 * 60 + 12);
  assert.equal(f.daily[0].maxC, 31);
  // A response without the probability array falls back to precipitation millimetres.
  const f2 = parseOpenMeteoForecast({ hourly: { time: [`${today}T13:00`], temperature_2m: [20], precipitation: [0.4], weather_code: [61] } }, today, 0);
  assert.equal(f2.hourly[0].rainPct, 40);
  assert.deepEqual(parseOpenMeteoForecast(null, today, 0), { hourly: [], daily: [] });
});

// ---------- hydration ----------

const log = (day: string, times: Array<[number, number]>): WaterLog => ({ [day]: times.map(([min, ml]) => ({ at: at(day, min).toISOString(), ml })) });
function at(day: string, min: number): Date {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d, Math.floor(min / 60), min % 60);
}

test('v9 hydration: every drink keeps its own time and the pattern learns the usual windows', () => {
  const day = toDateKey(new Date());
  const pattern = hydrationPattern(log(day, [[7 * 60 + 10, 300], [9 * 60, 250], [13 * 60 + 30, 500]]), day, 14 * 60);
  assert.equal(pattern.sinceLastDrink, 30);
  assert.equal(pattern.longestGapToday?.minutes, 13 * 60 + 30 - 9 * 60);
  assert.equal(pattern.daysLogged, 1);
  assert.equal(pattern.avgDailyMl, 1050);
  // One drink per window: ties keep the day's order; the busiest window would come first.
  assert.deepEqual(pattern.usualBuckets.map((b) => b.label), ['06–08', '08–10', '12–14']);
  const busy = hydrationPattern(log(day, [[13 * 60, 250], [13 * 60 + 30, 250], [12 * 60 + 45, 250], [7 * 60, 300]]), day, 15 * 60);
  assert.equal(busy.usualBuckets[0].label, '12–14');
  assert.equal(busy.usualBuckets[0].count, 3);
  assert.match(hydrationInsight(pattern, 3000, 1050), /35% of the 3 L goal/);
  assert.equal(minutesOf(at(day, 11 * 60).toISOString(), day), 11 * 60);
  assert.equal(minutesOf(at(day, 11 * 60).toISOString(), '1999-01-01'), null);
  assert.equal(drinksOn(undefined, day).length, 0);
});

test('v9 hydration: the next usual window drives the automatic reminder minute', () => {
  const day = toDateKey(new Date());
  const yesterday = toDateKey(new Date(Date.now() - 86_400_000));
  const twoDays = { ...log(yesterday, [[7 * 60, 300], [11 * 60, 300], [16 * 60, 300]]), ...log(day, [[7 * 60, 300]]) };
  const p = hydrationPattern(twoDays, day, 9 * 60);
  assert.equal(p.sinceLastDrink, 2 * 60);
  assert.equal(p.nextUsualWindow?.startMin, 10 * 60);
  assert.equal(suggestedHydrationMinute(p, 9 * 60), 10 * 60 + 10);
  // No history: the gap rule (90 minutes) decides.
  const empty = hydrationPattern(undefined, day, 9 * 60);
  assert.equal(empty.sinceLastDrink, null);
  assert.equal(suggestedHydrationMinute(empty, 9 * 60), 9 * 60 + 5);
  const recent = hydrationPattern(log(day, [[9 * 60, 300]]), day, 9 * 60 + 20);
  assert.equal(suggestedHydrationMinute(recent, 9 * 60 + 20), 9 * 60 + 90);
});

// ---------- coach initiative ----------

function baseData(extra: Partial<CoreData> = {}): CoreData {
  return {
    settings: { name: 'Ari', wakeTime: '06:00', bedTime: '22:30', waterGoalMl: 3000, readingGoalPages: 10, sleepGoalHours: 8 } as UserSettings,
    dailyLogs: {},
    waterLog: {},
    reminders: [],
    tasks: [],
    habits: [],
    habitLogs: {},
    routines: [],
    skincare: undefined,
    ...extra,
  } as unknown as CoreData;
}

const ctx = (nowMin: number, overrides: Partial<Parameters<typeof evaluateInitiatives>[1]> = {}) => {
  const now = new Date();
  now.setHours(Math.floor(nowMin / 60), nowMin % 60, 0, 0);
  return { now, todayKey: toDateKey(now), nowMin, hourly: [], appliedToday: new Set<string>(), aiRemindersToday: 0, ...overrides };
};

test('v9 initiative: a dry morning with no water reminder makes the coach schedule one', () => {
  const data = baseData({ dailyLogs: { [toDateKey(new Date())]: emptyDailyMetrics() } });
  const [p, ...rest] = evaluateInitiatives(data, ctx(9 * 60));
  assert.equal(rest.length, 0, 'nothing else to do on a clean day');
  assert.equal(p.id, 'hydrate:gap');
  assert.equal(p.kind, 'reminder');
  assert.equal(p.category, 'Water');
  assert.match(p.why, /no water reminder/);
  assert.equal(p.time, '09:05');
  // Already proposed → silence.
  assert.equal(evaluateInitiatives(data, ctx(9 * 60, { appliedToday: new Set(['hydrate:gap']) })).length, 0);
  // Goal already met → silence.
  const full = baseData({ dailyLogs: { [toDateKey(new Date())]: { ...emptyDailyMetrics(), waterMl: 3000 } } });
  assert.equal(evaluateInitiatives(full, ctx(9 * 60)).length, 0);
  // A reminder the user already has → the coach does not duplicate it.
  const has = baseData({ reminders: [{ id: 'r', title: 'Water', category: 'Water', time: '10:00', enabled: true } as Reminder] });
  assert.equal(evaluateInitiatives(has, ctx(9 * 60)).length, 0);
});

test('v9 initiative: daily caps stop the coach from flooding the day', () => {
  const data = baseData({});
  assert.equal(evaluateInitiatives(data, ctx(9 * 60, { aiRemindersToday: 4 })).length, 0);
  assert.equal(INITIATIVE_MAX_REMINDERS_PER_DAY, 4);
  // Sleep window: nothing is spoken at night.
  const night = baseData({ tasks: [{ id: 't', title: 'Old', completed: false, dueDate: '2000-01-01' } as never] });
  assert.equal(evaluateInitiatives(night, ctx(23 * 60)).filter((p) => p.kind !== 'reminder').length, 0);
});

test('v9 initiative: rain coming + no shower yet → a reminder 30 minutes before the rain', () => {
  const hourly = [H(9 * 60, 22, 0, 1), H(14 * 60, 20, 70, 61)];
  // Noon: rain in two hours → shower at 1:30 PM.
  const byId = Object.fromEntries(evaluateInitiatives(baseData({}), ctx(12 * 60, { hourly })).map((p) => [p.id, p]));
  assert.equal(byId['shower:rain'].time, '13:30');
  // The hydration gap is still the surer proposal, so it comes first.
  assert.equal(evaluateInitiatives(baseData({}), ctx(12 * 60, { hourly }))[0].id, 'hydrate:gap');
  // Rain more than ~3 hours out is not a reason to move the shower.
  assert.equal(evaluateInitiatives(baseData({}), ctx(9 * 60, { hourly })).some((p) => p.id === 'shower:rain'), false);
  // Bath already logged → no nudge.
  const clean = baseData({ dailyLogs: { [toDateKey(new Date())]: { ...emptyDailyMetrics(), dailyChecklist: { bath: true } } as DailyMetrics } });
  assert.equal(evaluateInitiatives(clean, ctx(12 * 60, { hourly })).some((p) => p.id === 'shower:rain'), false);
});

test('v9 initiative: evening — reading gap, overdue task, streak at risk, wind-down', () => {
  const today = toDateKey(new Date());
  const habit = { id: 'h1', title: 'Reading', frequency: 'daily', target: 1, unit: 'pages' } as Habit;
  const streakLog: Record<string, Record<string, number>> = {};
  for (let i = 1; i <= 5; i++) streakLog[toDateKey(new Date(Date.now() - i * 86_400_000))] = { h1: 5 };
  const data = baseData({
    habits: [habit],
    habitLogs: streakLog,
    tasks: [{ id: 't1', title: ' Taxes', completed: false, dueDate: '2000-01-01' } as never, { id: 't2', title: 'Read', completed: false, dueDate: today } as never],
    routines: [{ id: 'r', title: 'Night', period: 'Evening', steps: [{ id: 's', title: 'Journal', done: false }] } as never],
  });
  const evening = evaluateInitiatives(data, ctx(20 * 60 + 30)).map((p) => p.id);
  assert.ok(evening.includes('read:evening'), evening.join(','));
  assert.ok(evening.includes('speak:overdue'), evening.join(','));
  // Streak at risk: today's log is empty, so the 5-day streak is open tonight.
  assert.ok(evening.includes('speak:streak'), evening.join(','));
  const doneToday = { ...data, habitLogs: { ...streakLog, [today]: { h1: 5 } } };
  assert.equal(evaluateInitiatives(doneToday, ctx(20 * 60 + 30)).some((p) => p.id === 'speak:streak'), false);
  // Wind-down an hour before bed.
  const wind = evaluateInitiatives(data, ctx(21 * 60 + 15)).map((p) => p.id);
  assert.ok(wind.includes('speak:winddown'), wind.join(','));
});

test('v9 initiative: short sleep last night protects tonight', () => {
  const yesterday = toDateKey(new Date(Date.now() - 86_400_000));
  const data = baseData({ dailyLogs: { [yesterday]: { ...emptyDailyMetrics(), sleepHours: 5 } } });
  const ids = evaluateInitiatives(data, ctx(19 * 60 + 5)).map((p) => p.id);
  assert.ok(ids.includes('sleep:protect'), ids.join(','));
});

// ---------- AI router: per-minute cooldowns ----------

test('v9 ai: Gemini retry hints are parsed and become short cooldowns', () => {
  assert.deepEqual(parseGeminiRetry('{"error":{"code":429,"details":[{"retryDelay":"32s"}]}}'), { retryMs: 32_000, daily: false });
  assert.deepEqual(parseGeminiRetry('Resource exhausted: retry in 2 minutes'), { retryMs: 120_000, daily: false });
  assert.deepEqual(parseGeminiRetry('quota exceeded, retry in 3600s'), { retryMs: 3600_000, daily: true });
  assert.deepEqual(parseGeminiRetry('You exceeded your current quota, please try again later.'), { retryMs: null, daily: true });
  assert.deepEqual(parseGeminiRetry('whatever'), { retryMs: null, daily: false });
  assert.equal(cooldownMsFor('rate-limit', 429, 'gemini', { retryMs: 32_000, daily: false }), 60_000);
  assert.equal(cooldownMsFor('rate-limit', 429, 'gemini', { retryMs: 125_000, daily: false }), 130_000);
  assert.equal(cooldownMsFor('rate-limit', 429, 'gemini', { retryMs: 50_000, daily: true }), 50_000);
  assert.equal(cooldownMsFor('rate-limit', 429, 'gemini', { retryMs: null, daily: true }), 30 * 60_000);
  assert.equal(cooldownMsFor('rate-limit', 429), 90_000);
  assert.equal(cooldownMsFor('network'), 60_000);
});

// ---------- e-book import ----------

import { deflateRawSync } from 'node:zlib';
import { htmlToText, parseEpub, parseHtmlBook, parseTextBook, sections, splitChapters } from '../src/utils/ebook';

/** Builds a minimal ZIP (one stored or deflated entry each) — the EPUB fixture for `parseEpub`. */
function zip(entries: Array<{ name: string; data: string; deflate?: boolean }>): Uint8Array {
  const local: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const enc = new TextEncoder();
  for (const e of entries) {
    const name = enc.encode(e.name);
    const raw = enc.encode(e.data);
    const data = e.deflate ? new Uint8Array(deflateRawSync(raw)) : raw;
    const method = e.deflate ? 8 : 0;
    const lh = new Uint8Array(30 + name.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(8, method, true);
    lv.setUint16(26, name.length, true);
    lh.set(name, 30);
    const ch = new Uint8Array(46 + name.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, method, true);
    cv.setUint32(20, data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    ch.set(name, 46);
    local.push(lh, data);
    central.push(ch);
    offset += lh.length + data.length;
  }
  const centralSize = central.reduce((n, c) => n + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const total = [...local, ...central, eocd];
  const out = new Uint8Array(total.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of total) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

test('v9 ebook: text with chapter headings splits into chapters; plain text becomes sections', () => {
  const text = 'Introduction\n\nWelcome to the book.\n\nChapter 1: The Start\n\n' + 'A story. '.repeat(40) + '\n\nCHAPTER 2\n\n' + 'More story. '.repeat(40) + '\n\n3. The End\n\n' + 'Final words. '.repeat(30);
  const book = parseTextBook(text, 'my_great_book.txt');
  assert.equal(book.title, 'my great book');
  // The short introduction folds into chapter one (only chapters with real text count).
  assert.deepEqual(book.chapters.map((c) => c.title), ['Chapter 1: The Start', 'CHAPTER 2', '3. The End']);
  assert.ok(book.chapters[0].text.startsWith('A story.'));
  const plain = parseTextBook(Array.from({ length: 40 }, () => 'lorem ipsum dolor sit amet '.repeat(8)).join('\n\n'), 'notes.md');
  assert.ok(plain.chapters.length > 1);
  assert.equal(plain.chapters[0].title, 'notes');
  assert.equal(plain.chapters[1].title, 'Section 2');
  assert.equal(sections('', 'Empty').length, 1);
  assert.equal(splitChapters('Chapter One\nshort', 'T')[0].text, 'short');
});

test('v9 ebook: HTML becomes text and an EPUB is read in spine order with its metadata', async () => {
  const html = '<html><head><title>My Page</title><style>p{}</style></head><body><h1>Part One</h1><p>Hello &amp; welcome&nbsp;to&nbsp;the <b>book</b>.</p><script>alert(1)</script></body></html>';
  assert.equal(htmlToText(html).replace(/\s+/g, ' ').trim(), 'My Page Part One Hello & welcome to the book.');
  const page = parseHtmlBook(html, 'page.html');
  assert.equal(page.title, 'My Page');
  assert.equal(page.source, 'html');

  const body = (h: string, p: string) => `<html><head><title>${h}</title></head><body><h2>${h}</h2><p>${p}</p></body></html>`;
  const epub = zip([
    { name: 'mimetype', data: 'application/epub+zip' },
    { name: 'META-INF/container.xml', data: '<?xml?><container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>', deflate: true },
    { name: 'OEBPS/content.opf', data: '<package><metadata><dc:title>The Long Walk</dc:title><dc:creator>A. Writer</dc:creator></metadata><manifest><item id="c1" href="c1.xhtml"/><item id="c2" href="chapters/c2.xhtml"/><item id="css" href="style.css"/></manifest><spine><itemref idref="c2"/><itemref idref="c1"/></spine></package>' },
    { name: 'OEBPS/c1.xhtml', data: body('First', 'First chapter text. '.repeat(30)) },
    { name: 'OEBPS/chapters/c2.xhtml', data: body('Second', 'Second chapter text. '.repeat(30)), deflate: true },
  ]);
  const book = await parseEpub(epub, 'long-walk.epub');
  assert.equal(book.title, 'The Long Walk');
  assert.equal(book.author, 'A. Writer');
  assert.equal(book.source, 'epub');
  assert.deepEqual(book.chapters.map((c) => c.title), ['Second', 'First']);
  await assert.rejects(() => parseEpub(new Uint8Array([1, 2, 3, 4])), /Not a ZIP/);
});

// ---------- v9 agent tools ----------

import { executeAgentActionsDetailed } from '../src/services/agentExecutor';
import { setForecast } from '../src/utils/forecastStore';
import { on } from '../src/utils/appBus';

class MiniStore {
  state: CoreData;
  calls: Array<[string, unknown[]]> = [];
  constructor(state: CoreData) {
    this.state = state;
  }
  get data() {
    return this.state;
  }
  addWater(dateKey: string, ml: number, atIso?: string) {
    this.calls.push(['addWater', [dateKey, ml, atIso]]);
    const day = this.state.dailyLogs[dateKey] || emptyDailyMetrics();
    const drinks = [...(this.state.waterLog?.[dateKey] || [])];
    if (atIso) drinks.push({ at: atIso, ml });
    this.state = { ...this.state, dailyLogs: { ...this.state.dailyLogs, [dateKey]: { ...day, waterMl: day.waterMl + ml, waterLog: drinks } }, waterLog: { ...(this.state.waterLog || {}), [dateKey]: drinks } };
  }
  addReminder(rem: { id?: string; title: string; category: string; time: string; enabled: boolean }) {
    this.calls.push(['addReminder', [rem]]);
    const next = { ...rem, id: rem.id || 'rem-x' };
    this.state = { ...this.state, reminders: [next as Reminder, ...this.state.reminders] };
    return next.id;
  }
}

test('v9 tools: get_forecast answers from the stored forecast, log_water back-fills a drink at its time', () => {
  setForecast([H(23 * 60, 22, 70, 61)], []);
  const store = new MiniStore(baseData({}));
  // An hour ago is in the past on every runner / zone (CI runs in UTC, the user may not).
  const nowD = new Date();
  const earlier = new Date(Date.now() - 60 * 60_000);
  // Right after midnight "an hour ago" is yesterday — then midnight itself is the safe past time.
  const earlierHm = earlier.getDate() === nowD.getDate() ? `${String(earlier.getHours()).padStart(2, '0')}:${String(earlier.getMinutes()).padStart(2, '0')}` : '00:00';
  const [forecast, water] = executeAgentActionsDetailed([{ name: 'get_forecast', args: {} }, { name: 'log_water', args: { amountMl: 500, at: earlierHm } }], store.state, store as never);
  assert.equal(forecast.ok, true, forecast.label);
  assert.match(forecast.label, /rain at 11 PM/i);
  assert.match(forecast.label, /shower advice/i);
  assert.equal(water.ok, true, water.label);
  const call = store.calls.find((c) => c[0] === 'addWater');
  assert.equal(call?.[1][1], 500);
  const at = new Date(String(call?.[1][2]));
  assert.equal(`${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`, earlierHm, 'the drink lands at the wall-clock time the user said');
  // A future time is refused (only checked when "two hours from now" is still today).
  const plusTwo = new Date(Date.now() + 2 * 3600_000);
  if (plusTwo.getDate() === nowD.getDate()) {
    const futureHm = `${String(plusTwo.getHours()).padStart(2, '0')}:00`;
    const [refused] = executeAgentActionsDetailed([{ name: 'log_water', args: { amountMl: 250, at: futureHm } }], store.state, store as never);
    assert.equal(refused.ok, false);
  }
});

test('v9 tools: book tools read photographed pages and hand commands to the Reading Studio', () => {
  const events: unknown[] = [];
  const off = on('bookCommand', (p) => events.push(p));
  const store = new MiniStore(
    baseData({
      books: [
        {
          id: 'b1', title: 'Deep Work', author: 'Cal Newport', currentPage: 12, totalPages: 280, completed: false, startedAt: '2027-01-01', logs: [],
          chapters: [{ id: 'c1', title: 'Rule #1', startPage: 1, endPage: 20 }],
          pages: [
            { id: 'p1', page: 5, text: 'Focus is the new IQ.', createdAt: '2027-01-01T00:00:00.000Z' },
            { id: 'p2', page: 9, text: 'Schedule the deep work block first.', createdAt: '2027-01-01T00:00:00.000Z' },
          ],
        },
      ],
    })
  );
  const [list, read, cmd] = executeAgentActionsDetailed(
    [{ name: 'list_books', args: {} }, { name: 'read_book_pages', args: { bookMatch: 'deep' } }, { name: 'book_command', args: { action: 'analyze', bookMatch: 'Deep Work', page: 9 } }],
    store.state,
    store as never
  );
  assert.equal(list.ok, true);
  assert.match(String((list as { output?: string }).output), /Deep Work/);
  assert.match(String((list as { output?: string }).output), /2 photographed pages \(2 with text\)/);
  assert.match(read.label, /\[page 5\] Focus is the new IQ\./);
  assert.match(read.label, /\[page 9\]/);
  assert.equal(cmd.ok, true);
  assert.deepEqual(events.at(-1), { action: 'analyze', bookId: 'b1', pageId: 'p2', chapterIdx: undefined });
  off();
  const [none] = executeAgentActionsDetailed([{ name: 'read_book_pages', args: { bookMatch: 'nothing here' } }], store.state, store as never);
  assert.equal(none.ok, false);
});

// ---------- journey calendar + gym achievements ----------

import { dayActivity, gymDay, gymDayLine, monthGrid } from '../src/utils/journeyCalendar';
import { evaluateAchievements, newlyUnlocked } from '../src/utils/achievements';

test('v9 calendar: a month grid starts on Monday and the day activity collects every kind of thing done', () => {
  const grid = monthGrid(2027, 1); // 1 Jan 2027 is a Friday
  assert.equal(grid[0].filter(Boolean).length, 3, 'Jan 1–3 fall in the first (Friday-start) week');
  assert.equal(grid[0][4], '2027-01-01');
  assert.equal(grid.flat().filter(Boolean).length, 31);
  const today = toDateKey(new Date());
  const data = baseData({
    dailyLogs: { [today]: { ...emptyDailyMetrics(), waterMl: 3000, workoutMinutes: 30, focusMinutes: 25 } },
    workoutLogs: [
      { id: 'w1', date: today, exerciseId: 'pushups', exerciseName: 'Push-Ups', category: 'Upper', amount: 20, unit: 'reps', sets: 3, calories: 30, timestamp: new Date().toISOString() },
      { id: 'w2', date: today, exerciseId: 'plank', exerciseName: 'Plank', category: 'Core', amount: 60, unit: 'sec', sets: 2, calories: 10, timestamp: new Date().toISOString() },
    ],
    proofs: [{ id: 'p', date: today, category: 'Workout', note: 'gym mirror', createdAt: new Date().toISOString() }],
    journal: [{ id: 'j', date: today, mood: 4, win: 'trained', lesson: '', gratitude: '', note: '', createdAt: new Date().toISOString() }],
    books: [{ id: 'b', title: 'B', author: 'A', currentPage: 15, totalPages: 100, completed: false, startedAt: today, logs: [{ date: today, pages: 15 }] }],
  });
  const a = dayActivity(data, today);
  assert.deepEqual(a.kinds, ['photo', 'workout', 'journal', 'reading', 'hydration', 'focus']);
  assert.equal(a.volume, 20 * 3 + 60 * 2);
  assert.equal(a.pages, 15);
  assert.equal(a.load, 4);
  const empty = dayActivity(baseData({}), addDaysKey(today, -1));
  assert.equal(empty.kinds.length, 0);
  const g = gymDay(data, today);
  assert.equal(g.active, true);
  assert.equal(g.exercises.length, 2);
  assert.equal(g.exercises[0].name, 'Plank', 'sorted by volume (60 s × 2 = 120 > 20 × 3)');
  assert.equal(g.photos.length, 1);
  assert.match(gymDayLine(g), /2 exercises · 5 sets · 180 total reps · 30 min · 1 photo/);
  assert.equal(gymDayLine(gymDay(baseData({}), today)), 'No training logged today.');
});

function addDaysKey(key: string, n: number): string {
  const d = new Date(`${key}T12:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test('v9 achievements: progress, unlock dates, PRs and limit breaking', () => {
  const start = addDaysKey(toDateKey(new Date()), -40);
  const logs: never[] = [];
  let best = 0;
  for (let day = 0; day < 12; day++) {
    const date = addDaysKey(start, day);
    // 10 training days in a row, then a pause, then two more days
    if (day === 10 || day === 11) continue;
    const reps = 10 + day; // a new personal best every day after the first
    best = Math.max(best, reps);
    logs.push({ id: `w${day}`, date, exerciseId: 'pushups', exerciseName: 'Push-Ups', category: 'Upper', amount: reps, sets: 10, unit: 'reps', calories: 10, timestamp: new Date(`${date}T06:30:00`).toISOString() } as never);
  }
  // A limit breaker: a day with 20% more volume than any day before it.
  logs.push({ id: 'big', date: addDaysKey(start, 30), exerciseId: 'squat', exerciseName: 'Squats', category: 'Lower', amount: 60, sets: 10, unit: 'reps', calories: 10, timestamp: `${addDaysKey(start, 30)}T07:30:00.000Z` } as never);
  const data = baseData({ workoutLogs: logs, dailyLogs: { [addDaysKey(start, 3)]: { ...emptyDailyMetrics(), workoutMinutes: 20 } } });
  const all = evaluateAchievements(data);
  const by = Object.fromEntries(all.map((a) => [a.id, a]));
  assert.equal(by['first-session'].unlocked, true);
  assert.equal(by['first-session'].unlockedOn, start);
  assert.equal(by['days-10'].unlocked, true);
  assert.equal(by['days-10'].unlockedOn, addDaysKey(start, 9));
  assert.equal(by['days-50'].unlocked, false);
  assert.equal(by['days-50'].value, 11);
  assert.equal(by['streak-7'].unlocked, true);
  assert.equal(by['streak-30'].unlocked, false);
  assert.equal(by['sets-100'].unlocked, true, `${by['sets-100'].value} sets`);
  assert.equal(by['pr-5'].unlocked, true, `${by['pr-5'].value} PRs`);
  assert.equal(by['pr-5'].unlockedOn, addDaysKey(start, 5));
  assert.equal(by['pr-15'].unlocked, false);
  assert.equal(by['limit-1'].unlocked, true);
  assert.equal(by['early-10'].unlocked, true);
  assert.equal(by['push-1000'].unlocked, true, `${by['push-1000'].value} push-ups`);
  assert.equal(by['push-5000'].unlocked, false);
  assert.ok(all.every((a) => a.value <= a.target && a.title.length > 0 && a.description.length > 0));
  const seen = newlyUnlocked(all, []);
  assert.equal(seen.fresh.length, all.filter((a) => a.unlocked).length);
  const again = newlyUnlocked(all, seen.seen);
  assert.equal(again.fresh.length, 0);
});

// ---------- life command center, zone-correct scheduling, script intervals ----------

import { lifeCommand } from '../src/utils/lifeAreas';
import { upcomingWallInstants, wallWeekday } from '../src/utils/clock';
import { dueIntervalScripts, markIntervalPlayed } from '../src/utils/scriptPlayer';
import type { Script } from '../src/types/core';

test('v9 life command: six areas are scored from the logs and the weakest open one becomes the lever', () => {
  const today = toDateKey(new Date());
  const empty = lifeCommand(baseData({}), today, 15 * 60, 22 * 60 + 30);
  assert.equal(empty.areas.length, 6);
  assert.ok(empty.priority, 'an empty day has a priority');
  assert.match(empty.line, /strongest lever right now is/);
  const full = lifeCommand(
    baseData({
      dailyLogs: { [today]: { ...emptyDailyMetrics(), waterMl: 3000, workoutMinutes: 45, focusMinutes: 120, sleepHours: 8, pagesRead: 12 } },
      meals: [{ id: 'm', date: today, type: 'Lunch', description: '', calories: 600, proteinGrams: 150, carbsGrams: 50, fatGrams: 20 } as never],
      journal: [{ id: 'j', date: today, mood: 5, win: 'w', lesson: '', gratitude: 'g', note: '', createdAt: new Date().toISOString() }],
      reminders: [{ id: 'br', title: 'Breathe', category: 'Breathing', time: '09:00', enabled: true } as Reminder],
      reminderLogs: { [today]: { br: { status: 'done', at: new Date().toISOString() } } },
    }),
    today,
    20 * 60,
    23 * 60
  );
  assert.equal(full.priority, null);
  assert.match(full.line, /every area is green/);
  assert.ok(full.areas.every((a) => a.score >= 80), JSON.stringify(full.areas.map((a) => [a.id, a.score])));
});

test('v9 clock: upcoming wall instants are today-first, skip the past and carry the zone weekday', () => {
  const nowMs = Date.now();
  const list = upcomingWallInstants('23:59', { days: 3, nowMs });
  assert.equal(list.length, 3);
  assert.equal(list[0].dateKey, toDateKey(new Date(nowMs)));
  assert.equal(list[1].dateKey, toDateKey(new Date(nowMs + 86_400_000)));
  for (const occ of list) {
    assert.ok(occ.at.getTime() > nowMs);
    assert.equal(new Date(`${occ.dateKey}T12:00:00`).getDay(), occ.weekday);
  }
  const past = upcomingWallInstants('00:00', { days: 1, nowMs });
  assert.equal(past.length, 0, 'midnight today is already over');
  assert.equal(typeof wallWeekday(), 'number');
});

test('v9 scripts: a repeat interval is due only after its minutes have passed', () => {
  const script: Script = { id: 's1', title: 'Calm', kind: 'custom', text: 'Breathe.', durationMin: 1, createdAt: '', source: 'user', repeatEveryMin: 30 };
  const mem = new Map<string, string>();
  const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
  const now = 1_000_000_000;
  assert.equal(dueIntervalScripts([script], now, [], storage).length, 1, 'never played → due');
  markIntervalPlayed('s1', now, storage);
  assert.equal(dueIntervalScripts([script], now + 10 * 60_000, [], storage).length, 0);
  assert.equal(dueIntervalScripts([script], now + 31 * 60_000, [], storage).length, 1);
  assert.equal(dueIntervalScripts([script], now + 31 * 60_000, ['s1'], storage).length, 0, 'already playing');
  assert.equal(dueIntervalScripts([{ ...script, repeatEveryMin: 0 }], now + 99 * 60_000, [], storage).length, 0, 'no interval');
});
