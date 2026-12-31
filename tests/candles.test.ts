/**
 * v5 candlestick aggregation tests — pure logic only (no DOM, no network).
 * Run: node --import tsx --test tests/candles.test.ts
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { CoreData, Habit, ScoreSample } from '../src/types/core';
import { createEmptyData } from '../src/data/seed';
import { calculateDisciplineScore } from '../src/utils/discipline';
import { emptyDailyMetrics } from '../src/utils/date';
import {
  RANGE_DAYS,
  SERIES_META,
  aggregateCandles,
  buildCandles,
  buildDailyCandles,
  dayHasData,
  defaultResolutionFor,
  formatSeriesValue,
  movingAverage,
  periodChange,
  periodHighLow,
  seriesValue,
  suggestedResolution,
  toDisplayValue,
} from '../src/utils/candles';
import type { Candle, CandleRange, CandleSeries } from '../src/utils/candles';

const T = '2026-12-31T12:00:00.000Z';
const habit = (id: string, title: string, target = 1, type: 'boolean' | 'target' = 'boolean'): Habit => ({ id, title, category: 'Health', type, target, unit: type === 'boolean' ? '' : 'x', createdAt: '' });
const sample = (m: number, s: number, extra: Partial<ScoreSample> = {}): ScoreSample => ({ m, s, water: 0, focus: 0, workout: 0, habits: 0, reminders: 1, ...extra });
const candle = (key: string, open: number, high: number, low: number, close: number, volume = 1, sampled = false): Candle => ({ key, label: key, startKey: key, endKey: key, open, high, low, close, volume, sampled });

/**
 * Mon 2026-01-05 is sampled (three intraday snapshots), Tue 01-06 is a classic log-only day,
 * Wed 01-07 only has a meal, Thu 01-08 only has a reminder log (so it is NOT a trading day).
 */
function fixture(): CoreData {
  const d = createEmptyData('Ada');
  d.habits = [habit('h1', 'Read'), habit('h2', 'Train'), habit('h3', 'Pages', 20, 'target')];
  d.scoreSamples = {
    '2026-01-05': [
      sample(8 * 60, 50, { water: 500, focus: 0, workout: 0, habits: 0, reminders: 1 }),
      sample(13 * 60, 70, { water: 1500, focus: 45, workout: 20, habits: 2 / 3, reminders: 0.5 }),
      sample(21 * 60, 60, { water: 2500, focus: 90, workout: 30, habits: 1, reminders: 0.75 }),
    ],
  };
  d.habitLogs['2026-01-05'] = { h1: 1, h2: 1 };
  d.habitLogs['2026-01-06'] = { h1: 1 };
  d.dailyLogs['2026-01-06'] = { ...emptyDailyMetrics(), waterMl: 2000, focusMinutes: 60, workoutMinutes: 15 };
  d.meals = [{ id: 'm1', date: '2026-01-07', type: 'Breakfast', description: 'Eggs', proteinGrams: 30, time: '08:00' }];
  d.reminderLogs = { '2026-01-05': { r1: { status: 'done', at: T }, r2: { status: 'missed', at: T } }, '2026-01-08': { r1: { status: 'done', at: T } } };
  d.focusSessions = [{ id: 'f1', date: '2026-01-06', minutes: 25, mode: 'Focus', taskTitle: '', completedAt: T }];
  d.workoutLogs = [{ id: 'w1', date: '2026-01-05', exerciseId: 'pushups', exerciseName: 'Push-Ups', category: 'Upper', amount: 30, unit: 'reps', sets: 3, calories: 20, timestamp: T }];
  d.journal = [{ id: 'j1', date: '2026-01-06', mood: 4, win: '', lesson: '', gratitude: '', note: '', createdAt: T }];
  return d;
}

describe('v5 candles: sampled days', () => {
  it('builds OHLC from the intraday samples of the day', () => {
    const [c] = buildDailyCandles(fixture(), 'score', '2026-01-10', 7).filter((x) => x.key === '2026-01-05');
    assert.equal(c.open, 50); // first sample of the day
    assert.equal(c.close, 60); // last sample of the day
    assert.equal(c.high, 70);
    assert.equal(c.low, 50);
    assert.equal(c.sampled, true);
    assert.equal(c.startKey, '2026-01-05');
    assert.equal(c.endKey, '2026-01-05');
    assert.equal(c.label, 'Jan 5');
  });

  it('reads the field of the chosen series and keeps raw units', () => {
    const d = fixture();
    const [w] = buildDailyCandles(d, 'water', '2026-01-05', 1);
    assert.deepEqual([w.open, w.high, w.low, w.close], [500, 2500, 500, 2500]); // ml, not litres
    const [f] = buildDailyCandles(d, 'focus', '2026-01-05', 1);
    assert.deepEqual([f.open, f.high, f.low, f.close], [0, 90, 0, 90]);
    const [h] = buildDailyCandles(d, 'habits', '2026-01-05', 1);
    assert.deepEqual([h.open, h.close], [0, 1]); // 0..1 share, like the samples
  });

  it('counts volume from every source dated that day', () => {
    const byKey = Object.fromEntries(buildDailyCandles(fixture(), 'score', '2026-01-10', 7).map((c) => [c.key, c.volume]));
    assert.deepEqual(byKey, {
      '2026-01-05': 4, // 2 habits + 1 workout log + 1 reminder done
      '2026-01-06': 3, // 1 habit + 1 focus session + 1 journal entry
      '2026-01-07': 1, // 1 meal
    });
  });
});

describe('v5 candles: legacy days and trading days', () => {
  it('falls back to the end-of-day value and opens at the previous close', () => {
    const d = fixture();
    const candles = buildDailyCandles(d, 'score', '2026-01-10', 7);
    assert.deepEqual(candles.map((c) => c.key), ['2026-01-05', '2026-01-06', '2026-01-07']); // 04, 08, 09, 10 skipped
    const [, tue, wed] = candles;
    assert.equal(tue.sampled, false);
    assert.equal(tue.close, calculateDisciplineScore(d, '2026-01-06').score);
    assert.ok(tue.close > 0);
    assert.equal(tue.open, 60); // Monday closed at 60
    assert.equal(tue.high, Math.max(tue.open, tue.close));
    assert.equal(tue.low, Math.min(tue.open, tue.close));
    assert.equal(wed.open, tue.close);
    assert.equal(wed.close, calculateDisciplineScore(d, '2026-01-07').score);
    assert.equal(wed.sampled, false);
  });

  it('opens the very first candle at its own close when no sample came before it', () => {
    const d = fixture();
    delete d.scoreSamples; // every day is legacy now
    const [first] = buildDailyCandles(d, 'water', '2026-01-10', 7);
    assert.equal(first.key, '2026-01-05');
    assert.deepEqual([first.open, first.high, first.low, first.close], [0, 0, 0, 0]);
    const [, second] = buildDailyCandles(d, 'water', '2026-01-10', 7);
    assert.deepEqual([second.open, second.close], [0, 2000]); // waterMl of the daily log
  });

  it('derives legacy habits and reminders as 0..1 shares', () => {
    const d = fixture();
    delete d.scoreSamples;
    const habits = buildDailyCandles(d, 'habits', '2026-01-10', 7);
    assert.equal(habits[0].close, 2 / 3); // h1 + h2 of 3 on Monday
    assert.equal(habits[1].close, 1 / 3); // h1 only on Tuesday
    assert.equal(habits[2].close, 0);
    const alerts = buildDailyCandles(d, 'reminders', '2026-01-10', 7);
    assert.equal(alerts[0].close, 0.5); // 1 done / (1 done + 1 missed)
    assert.equal(alerts[1].close, 1); // nothing due → nothing missed
    d.habits = [];
    assert.equal(buildDailyCandles(d, 'habits', '2026-01-10', 7)[0].close, 0); // no habits → 0
  });

  it('only the requested window ending at endKey is read, oldest first', () => {
    const d = fixture();
    assert.deepEqual(buildDailyCandles(d, 'score', '2026-01-05', 1).map((c) => c.key), ['2026-01-05']);
    assert.deepEqual(buildDailyCandles(d, 'score', '2026-01-06', 2).map((c) => c.key), ['2026-01-05', '2026-01-06']);
    assert.deepEqual(buildDailyCandles(d, 'score', '2026-01-04', 30), []); // before any data
    assert.deepEqual(buildDailyCandles(d, 'score', '2026-01-10', 0), []);
  });

  it('never throws on data with missing collections', () => {
    const bare = {} as CoreData;
    assert.deepEqual(buildDailyCandles(bare, 'score', '2026-01-10', 30), []);
    assert.equal(dayHasData(bare, '2026-01-10'), false);
    assert.equal(dayHasData({ scoreSamples: {} } as CoreData, '2026-01-10'), false);
    const one: CoreData = { ...createEmptyData('Ada'), scoreSamples: { '2026-01-10': [sample(60, 33)] } };
    assert.equal(dayHasData(one, '2026-01-10'), true);
    const [c] = buildDailyCandles(one, 'score', '2026-01-10', 30);
    assert.deepEqual([c.open, c.close, c.volume, c.sampled], [33, 33, 0, true]);
  });
});

describe('v5 candles: aggregation', () => {
  // Sun 04 → ISO week of Mon Dec 29; Mon 05, Tue 06 and Sun 11 share the week of Mon Jan 05; Mon 12 starts the next one.
  const daily: Candle[] = [
    candle('2026-01-04', 10, 12, 9, 11, 1),
    candle('2026-01-05', 11, 15, 10, 14, 2, true),
    candle('2026-01-06', 14, 16, 13, 13, 3),
    candle('2026-01-11', 13, 20, 12, 18, 4),
    candle('2026-01-12', 18, 19, 8, 9, 5),
  ];

  it('folds daily candles into ISO weeks starting Monday', () => {
    const weekly = aggregateCandles(daily, 'W');
    assert.deepEqual(weekly.map((w) => w.key), ['2025-12-29', '2026-01-05', '2026-01-12']);
    const w = weekly[1];
    assert.equal(w.open, 11); // first open
    assert.equal(w.close, 18); // last close
    assert.equal(w.high, 20); // max high
    assert.equal(w.low, 10); // min low
    assert.equal(w.volume, 9); // 2 + 3 + 4
    assert.equal(w.sampled, true); // one sampled day is enough
    assert.equal(w.label, 'Jan 5');
    assert.equal(w.startKey, '2026-01-05');
    assert.equal(w.endKey, '2026-01-11');
    assert.equal(weekly[0].label, 'Dec 29');
    assert.equal(weekly[2].sampled, false);
    assert.deepEqual(aggregateCandles([...daily].reverse(), 'W'), weekly); // order of the input does not matter
  });

  it('folds daily candles into calendar months with a year once the span crosses years', () => {
    const months = aggregateCandles(daily, 'M');
    assert.deepEqual(months.map((m) => [m.key, m.label]), [['2026-01-01', 'Jan']]);
    assert.equal(months[0].open, 10);
    assert.equal(months[0].close, 9);
    assert.equal(months[0].high, 20);
    assert.equal(months[0].low, 8);
    assert.equal(months[0].volume, 15);
    assert.equal(months[0].startKey, '2026-01-04');
    assert.equal(months[0].endKey, '2026-01-12');
    const crossYear = aggregateCandles([...daily, candle('2027-03-03', 5, 6, 4, 5)], 'M');
    assert.deepEqual(crossYear.map((m) => [m.key, m.label, m.open, m.close, m.volume]), [
      ['2026-01-01', "Jan '26", 10, 9, 15],
      ['2027-03-01', "Mar '27", 5, 5, 1],
    ]);
  });

  it('returns daily candles untouched for D and nothing for an empty list', () => {
    assert.deepEqual(aggregateCandles(daily, 'D'), daily);
    assert.deepEqual(aggregateCandles([], 'W'), []);
    assert.deepEqual(aggregateCandles([], 'M'), []);
  });

  it('builds candles for a range end to end', () => {
    const d = fixture();
    const day = buildCandles(d, 'score', 'D', '1M', '2026-01-10');
    assert.equal(day.length, 3);
    const [week] = buildCandles(d, 'score', 'W', '3M', '2026-01-10');
    // v5.1: the legacy day scores only what was logged (2), not the 12 free points empty days used to get.
    assert.deepEqual([week.key, week.label, week.startKey, week.endKey, week.open, week.high, week.low, week.close, week.volume, week.sampled], ['2026-01-05', 'Jan 5', '2026-01-05', '2026-01-07', 50, 70, 2, 2, 8, true]);
    const [month] = buildCandles(d, 'score', 'M', 'ALL', '2026-01-10');
    assert.deepEqual([month.key, month.label, month.open, month.close, month.volume], ['2026-01-01', 'Jan', 50, 2, 8]);
    assert.deepEqual(buildCandles(d, 'score', 'D', '1M', '2025-06-01'), []); // range ends before the data starts
  });

  it('maps every range to its look-back window', () => {
    assert.deepEqual(RANGE_DAYS, { '1M': 30, '3M': 90, '6M': 180, '1Y': 365, ALL: 3650 });
  });
});

describe('v5 candles: period stats', () => {
  it('reports the change of the last candle against the previous one', () => {
    assert.equal(periodChange([]), null);
    assert.equal(periodChange([candle('a', 1, 1, 1, 40)]), null);
    assert.deepEqual(periodChange([candle('a', 0, 0, 0, 40), candle('b', 40, 55, 35, 50)]), { abs: 10, pct: 25, up: true });
    assert.deepEqual(periodChange([candle('a', 0, 0, 0, 50), candle('b', 50, 50, 30, 40)]), { abs: -10, pct: -20, up: false });
    assert.deepEqual(periodChange([candle('a', 0, 0, 0, 40), candle('b', 40, 40, 40, 40)]), { abs: 0, pct: 0, up: true });
  });

  it('guards the percentage against a zero baseline', () => {
    const ch = periodChange([candle('a', 0, 0, 0, 0), candle('b', 0, 30, 0, 30)]);
    assert.ok(ch);
    assert.equal(ch.abs, 30);
    assert.equal(ch.pct, 0); // not NaN, not Infinity
    assert.ok(Number.isFinite(ch.pct));
  });

  it('finds the highest high and the lowest low', () => {
    assert.equal(periodHighLow([]), null);
    assert.deepEqual(periodHighLow([candle('a', 10, 12, 9, 11), candle('b', 11, 30, 5, 28)]), { high: 30, low: 5 });
  });

  it('averages the last `period` values and leaves the warm-up null', () => {
    assert.deepEqual(movingAverage([], 3), []);
    assert.deepEqual(movingAverage([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
    assert.deepEqual(movingAverage([1, 2, 3], 1), [1, 2, 3]);
    assert.deepEqual(movingAverage([1, 2, 3, 4, 5], 5), [null, null, null, null, 3]);
    assert.deepEqual(movingAverage([1, 2, 3], 10), [null, null, null]);
  });

  it('breaks the average where a value is not a number', () => {
    assert.deepEqual(movingAverage([1, NaN, 3], 2), [null, null, null]);
    assert.deepEqual(movingAverage([1, 2, NaN, 4, 5], 2), [null, 1.5, null, null, 4.5]);
  });
});

describe('v5 candles: series meta & resolution', () => {
  it('suggests a resolution per range (and the default alias agrees)', () => {
    const expected: Record<CandleRange, string> = { '1M': 'D', '3M': 'D', '6M': 'W', '1Y': 'W', ALL: 'M' };
    for (const range of Object.keys(expected) as CandleRange[]) {
      assert.equal(suggestedResolution(range), expected[range], range);
      assert.equal(defaultResolutionFor(range), expected[range], range);
    }
  });

  it('converts raw values into display units per series', () => {
    assert.equal(SERIES_META.water.unit, 'L');
    assert.equal(SERIES_META.water.divisor, 1000);
    assert.equal(toDisplayValue(2500, 'water'), 2.5);
    assert.equal(formatSeriesValue(2500, 'water'), '2.5');
    assert.equal(SERIES_META.habits.max, 100);
    assert.equal(formatSeriesValue(0.75, 'habits'), '75');
    assert.equal(formatSeriesValue(72, 'score'), '72');
    assert.equal(formatSeriesValue(45, 'focus'), '45');
    assert.equal(seriesValue(sample(60, 33, { water: 800, focus: 20, workout: 5, habits: 0.5, reminders: 0 }), 'water'), 800);
    assert.equal(seriesValue(sample(60, 33, { water: 800, focus: 20, workout: 5, habits: 0.5, reminders: 0 }), 'workout'), 5);
    assert.equal(seriesValue(sample(60, 33, { water: 800, focus: 20, workout: 5, habits: 0.5, reminders: 0 }), 'reminders'), 0);
    assert.equal(seriesValue({} as ScoreSample, 'score'), 0); // missing fields read as 0
  });

  it('lists all six series with the expected labels', () => {
    const labels = (Object.keys(SERIES_META) as CandleSeries[]).map((s) => SERIES_META[s].label);
    assert.deepEqual(labels.sort(), ['Core Score', 'Deep Focus', 'Habits Done', 'Reminder Adherence', 'Water', 'Workout']);
  });
});

describe('v5 candles: dayHasData', () => {
  const k = '2026-02-10';
  const sources: Array<[string, (d: CoreData) => void]> = [
    ['scoreSamples', (d) => { d.scoreSamples = { [k]: [sample(60, 50)] }; }],
    ['dailyLogs', (d) => { d.dailyLogs[k] = emptyDailyMetrics(); }],
    ['habitLogs', (d) => { d.habitLogs[k] = {}; }],
    ['meals', (d) => { d.meals = [{ id: 'm', date: k, type: 'Lunch', description: '', time: '12:00' }]; }],
    ['focusSessions', (d) => { d.focusSessions = [{ id: 'f', date: k, minutes: 10, mode: 'Focus', taskTitle: '', completedAt: T }]; }],
    ['workoutLogs', (d) => { d.workoutLogs = [{ id: 'w', date: k, exerciseId: 'e', exerciseName: 'E', category: 'Upper', amount: 1, unit: 'reps', sets: 1, calories: 1, timestamp: T }]; }],
    ['journal', (d) => { d.journal = [{ id: 'j', date: k, mood: 3, win: '', lesson: '', gratitude: '', note: '', createdAt: T }]; }],
  ];

  it('is false on an empty profile and for a day with nothing but an empty sample list', () => {
    assert.equal(dayHasData(createEmptyData('Ada'), k), false);
    assert.equal(dayHasData({ ...createEmptyData('Ada'), scoreSamples: { [k]: [] } }, k), false);
  });

  it('is true when any single source has an entry for the day', () => {
    for (const [name, apply] of sources) {
      const d = createEmptyData('Ada');
      assert.equal(dayHasData(d, k), false, `${name}: clean profile`);
      apply(d);
      assert.equal(dayHasData(d, k), true, name);
      assert.equal(dayHasData(d, '2026-02-11'), false, `${name}: next day`);
    }
  });

  it('does not count reminder logs alone', () => {
    const d = createEmptyData('Ada');
    d.reminderLogs = { [k]: { r1: { status: 'done', at: T } } };
    assert.equal(dayHasData(d, k), false);
  });

  it('agrees with the days that become candles', () => {
    const d = fixture();
    const traded = new Set(buildDailyCandles(d, 'score', '2026-01-10', 10).map((c) => c.key));
    for (let i = 1; i <= 10; i++) {
      const key = `2026-01-${String(i).padStart(2, '0')}`;
      assert.equal(dayHasData(d, key), traded.has(key), key);
    }
  });
});
