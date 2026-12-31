/**
 * Candlestick aggregation for the Core "trading chart" (v5).
 *
 * Pure and framework-free; unit-tested in tests/candles.test.ts. Every day that carries any data is a
 * "trading day" — days with nothing logged are skipped entirely so the chart never shows flat gaps.
 *
 * Candle values are stored RAW (pre-divisor): score 0-100, minutes, water in ml, habits / reminders as a
 * 0..1 share. `SERIES_META[series].divisor` turns a raw value into the display unit
 * (ml / 1000 → litres, share / 0.01 → percent) — see `toDisplayValue` / `formatSeriesValue`.
 *
 * Nothing here throws on missing fields: every collection is read through `?.` / `|| []`, so partial or
 * legacy backups simply produce fewer candles.
 */
import type { CoreData, ScoreSample } from '../types/core';
import { addDays, fromDateKey, getLastNDays, isHabitComplete } from './date';
import { calculateDisciplineScore } from './discipline';

export type CandleSeries = 'score' | 'focus' | 'water' | 'workout' | 'habits' | 'reminders';
export type CandleResolution = 'D' | 'W' | 'M';
export type CandleRange = '1M' | '3M' | '6M' | '1Y' | 'ALL';

export interface Candle {
  /** Bucket key: the date (D), the Monday (W) or `YYYY-MM-01` (M). Unique inside one series. */
  key: string;
  /** Display label: "Jan 5" for days and weeks, "Jan" / "Jan '25" for months. */
  label: string;
  /** First and last day of real data inside the bucket (a bucket may be only partly filled). */
  startKey: string;
  endKey: string;
  open: number;
  high: number;
  low: number;
  close: number;
  /** "Activity volume" of the bucket — see `dayVolume` for what counts. */
  volume: number;
  /** True when the values come from intraday `scoreSamples` (at least one day of the bucket did). */
  sampled: boolean;
}

export interface SeriesMeta {
  label: string;
  /** Short uppercase name used on the series chips. */
  short: string;
  unit: string;
  /** Raw value ÷ divisor = display value (ml → L, 0..1 share → %). */
  divisor: number;
  decimals: number;
  /** Display-space ceiling of the series (percent series never exceed 100). */
  max?: number;
}

export const SERIES_META: Record<CandleSeries, SeriesMeta> = {
  score: { label: 'Core Score', short: 'SCORE', unit: 'pts', divisor: 1, decimals: 0 },
  focus: { label: 'Deep Focus', short: 'FOCUS', unit: 'min', divisor: 1, decimals: 0 },
  water: { label: 'Water', short: 'WATER', unit: 'L', divisor: 1000, decimals: 1 },
  workout: { label: 'Workout', short: 'WORKOUT', unit: 'min', divisor: 1, decimals: 0 },
  habits: { label: 'Habits Done', short: 'HABITS', unit: '%', divisor: 0.01, decimals: 0, max: 100 },
  reminders: { label: 'Reminder Adherence', short: 'ALERTS', unit: '%', divisor: 0.01, decimals: 0, max: 100 },
};

export const SERIES_ORDER: CandleSeries[] = ['score', 'focus', 'water', 'workout', 'habits', 'reminders'];

/** How many calendar days each range looks back from `endKey`. ALL covers ten years. */
export const RANGE_DAYS: Record<CandleRange, number> = { '1M': 30, '3M': 90, '6M': 180, '1Y': 365, ALL: 3650 };

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const SAMPLE_FIELD: Record<CandleSeries, keyof ScoreSample> = {
  score: 's',
  focus: 'focus',
  water: 'water',
  workout: 'workout',
  habits: 'habits',
  reminders: 'reminders',
};

/** Resolution that reads best for a range: days up to 3 months, weeks up to a year, months for everything. */
export function suggestedResolution(range: CandleRange): CandleResolution {
  switch (range) {
    case '1M':
    case '3M':
      return 'D';
    case '6M':
    case '1Y':
      return 'W';
    case 'ALL':
      return 'M';
    default:
      return 'D';
  }
}

/** Alias of `suggestedResolution`. */
export function defaultResolutionFor(range: CandleRange): CandleResolution {
  return suggestedResolution(range);
}

/** Raw (pre-divisor) value of one intraday sample for a series. Missing / non-numeric fields read as 0. */
export function seriesValue(sample: ScoreSample, series: CandleSeries): number {
  const v = sample?.[SAMPLE_FIELD[series]];
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/** Raw → display units (2500 ml → 2.5, 0.75 → 75). */
export function toDisplayValue(raw: number, series: CandleSeries): number {
  return raw / SERIES_META[series].divisor;
}

/** Display value with the series precision, without the unit ("72", "2.5", "75"). */
export function formatSeriesValue(raw: number, series: CandleSeries): string {
  const meta = SERIES_META[series];
  return toDisplayValue(Number.isFinite(raw) ? raw : 0, series).toFixed(meta.decimals);
}

// ---- date helpers (locale-independent so labels are identical in tests and on every phone) ----

function isValidKey(key: string): boolean {
  return typeof key === 'string' && !Number.isNaN(fromDateKey(key).getTime());
}

/** "Jan 5" — month and day, no year. */
function monthDay(key: string): string {
  if (!isValidKey(key)) return key;
  const d = fromDateKey(key);
  return `${MONTHS_SHORT[d.getMonth()]} ${d.getDate()}`;
}

/** "Jan", or "Jan '25" once the series spans more than one calendar year. */
function monthLabel(monthKey: string, withYear: boolean): string {
  const [y, m] = String(monthKey).split('-');
  const name = MONTHS_SHORT[Number(m) - 1] ?? monthKey;
  return withYear ? `${name} '${String(y).slice(2)}` : name;
}

/** Monday of the ISO week that contains `key` (weeks start on Monday). */
function weekStartKey(key: string): string {
  if (!isValidKey(key)) return key;
  const dow = fromDateKey(key).getDay();
  return addDays(key, -((dow + 6) % 7));
}

// ---- per-day facts ----

function countByDate<T>(items: T[] | undefined, getDate: (item: T) => string | undefined): Map<string, number> {
  const map = new Map<string, number>();
  if (!Array.isArray(items)) return map;
  for (const item of items) {
    if (!item) continue;
    const date = getDate(item);
    if (!date) continue;
    map.set(date, (map.get(date) ?? 0) + 1);
  }
  return map;
}

/** Entries of a collection dated `dateKey` (cheap guard used by the public `dayHasData`). */
function hasEntryOn<T>(items: T[] | undefined, dateKey: string, getDate: (item: T) => string | undefined): boolean {
  return Array.isArray(items) && items.some((item) => item && getDate(item) === dateKey);
}

/**
 * Per-day counts built once per `buildDailyCandles` call so the 3650-day ALL range stays O(days + entries)
 * instead of rescanning every meal / session / journal entry for every day.
 */
interface DayIndex {
  meals: Map<string, number>;
  focus: Map<string, number>;
  workouts: Map<string, number>;
  journal: Map<string, number>;
  reminderDone: Map<string, number>;
}

function buildDayIndex(data: CoreData): DayIndex {
  const reminderDone = new Map<string, number>();
  if (data?.reminderLogs && typeof data.reminderLogs === 'object') {
    for (const [day, logs] of Object.entries(data.reminderLogs)) {
      let done = 0;
      for (const outcome of Object.values(logs ?? {})) if (outcome?.status === 'done') done++;
      if (done > 0) reminderDone.set(day, done);
    }
  }
  return {
    meals: countByDate(data?.meals, (m) => m?.date),
    focus: countByDate(data?.focusSessions, (s) => s?.date),
    workouts: countByDate(data?.workoutLogs, (w) => w?.date),
    journal: countByDate(data?.journal, (j) => j?.date),
    reminderDone,
  };
}

/** True when anything at all was logged on `dateKey` — the day becomes a "trading day". */
export function dayHasData(data: CoreData, dateKey: string): boolean {
  if (!data || !dateKey) return false;
  if ((data.scoreSamples?.[dateKey]?.length ?? 0) > 0) return true;
  if (data.dailyLogs?.[dateKey]) return true;
  if (data.habitLogs?.[dateKey]) return true;
  if (hasEntryOn(data.meals, dateKey, (m) => m?.date)) return true;
  if (hasEntryOn(data.focusSessions, dateKey, (s) => s?.date)) return true;
  if (hasEntryOn(data.workoutLogs, dateKey, (w) => w?.date)) return true;
  if (hasEntryOn(data.journal, dateKey, (j) => j?.date)) return true;
  return false;
}

function indexedHasData(data: CoreData, index: DayIndex, dateKey: string): boolean {
  return (
    (data.scoreSamples?.[dateKey]?.length ?? 0) > 0 ||
    Boolean(data.dailyLogs?.[dateKey]) ||
    Boolean(data.habitLogs?.[dateKey]) ||
    (index.meals.get(dateKey) ?? 0) > 0 ||
    (index.focus.get(dateKey) ?? 0) > 0 ||
    (index.workouts.get(dateKey) ?? 0) > 0 ||
    (index.journal.get(dateKey) ?? 0) > 0
  );
}

/** Habits completed + workout log entries + meals + focus sessions + journal entries + reminders done. */
function dayVolume(data: CoreData, index: DayIndex, dateKey: string): number {
  let habits = 0;
  const logs = data.habitLogs?.[dateKey];
  if (logs && Array.isArray(data.habits)) {
    for (const habit of data.habits) if (habit && isHabitComplete(habit, logs[habit.id])) habits++;
  }
  return (
    habits +
    (index.workouts.get(dateKey) ?? 0) +
    (index.meals.get(dateKey) ?? 0) +
    (index.focus.get(dateKey) ?? 0) +
    (index.journal.get(dateKey) ?? 0) +
    (index.reminderDone.get(dateKey) ?? 0)
  );
}

/**
 * End-of-day value for a day without intraday samples, rebuilt from the classic logs.
 * Habits and reminders come back as a 0..1 share — the same scale the samples use — so legacy days and
 * sampled days are comparable after the divisor turns both into percent.
 */
function legacyValue(data: CoreData, series: CandleSeries, dateKey: string): number {
  const day = data.dailyLogs?.[dateKey];
  switch (series) {
    case 'score': {
      try {
        return calculateDisciplineScore(data, dateKey)?.score ?? 0;
      } catch {
        return 0; // a backup without dailyLogs / habitLogs / settings has no score for that day
      }
    }
    case 'focus':
      return day?.focusMinutes || 0;
    case 'water':
      return day?.waterMl || 0;
    case 'workout':
      return day?.workoutMinutes || 0;
    case 'habits': {
      const habits = Array.isArray(data.habits) ? data.habits.filter(Boolean) : [];
      if (habits.length === 0) return 0;
      const logs = data.habitLogs?.[dateKey] ?? {};
      let done = 0;
      for (const habit of habits) if (isHabitComplete(habit, logs[habit.id])) done++;
      return done / habits.length;
    }
    case 'reminders': {
      const logs = data.reminderLogs?.[dateKey];
      if (!logs) return 1; // nothing was due → nothing was missed
      let done = 0;
      let missed = 0;
      for (const outcome of Object.values(logs)) {
        if (outcome?.status === 'done') done++;
        else if (outcome?.status === 'missed') missed++;
      }
      return done + missed === 0 ? 1 : done / (done + missed);
    }
    default:
      return 0;
  }
}

/**
 * One candle per day that has data, oldest → newest, covering the `days` calendar days ending at `endKey`.
 * Days with intraday samples use them (open = first sample, close = last, high / low = extremes). Days
 * without samples fall back to the end-of-day value and open at the previous candle's close.
 */
export function buildDailyCandles(data: CoreData, series: CandleSeries, endKey: string, days: number): Candle[] {
  const out: Candle[] = [];
  if (!data || !endKey || !Number.isFinite(days) || days <= 0) return out;
  const index = buildDayIndex(data);
  let prevClose: number | null = null;

  for (const key of getLastNDays(endKey, Math.floor(days))) {
    const samples = data.scoreSamples?.[key];
    const volume = dayVolume(data, index, key);
    let candle: Candle;

    if (Array.isArray(samples) && samples.length > 0) {
      const values = samples.map((sample) => seriesValue(sample, series));
      let high = -Infinity;
      let low = Infinity;
      for (const v of values) {
        if (v > high) high = v;
        if (v < low) low = v;
      }
      const open = values[0];
      const close = values[values.length - 1];
      candle = { key, label: monthDay(key), startKey: key, endKey: key, open, high, low, close, volume, sampled: true };
    } else if (indexedHasData(data, index, key)) {
      const close = legacyValue(data, series, key);
      const open = prevClose ?? close;
      candle = {
        key,
        label: monthDay(key),
        startKey: key,
        endKey: key,
        open,
        high: Math.max(open, close),
        low: Math.min(open, close),
        close,
        volume,
        sampled: false,
      };
    } else {
      continue; // not a trading day
    }

    out.push(candle);
    prevClose = candle.close;
  }
  return out;
}

/**
 * Folds daily candles into weeks (ISO, starting Monday) or calendar months.
 * open = first open, close = last close, high = max high, low = min low, volume = sum.
 */
export function aggregateCandles(daily: Candle[], resolution: CandleResolution): Candle[] {
  if (!Array.isArray(daily)) return [];
  const sorted = daily.filter(Boolean).sort((a, b) => String(a.startKey).localeCompare(String(b.startKey)));
  if (resolution === 'D') return sorted;

  const buckets = new Map<string, Candle[]>();
  const years = new Set<string>();
  for (const candle of sorted) {
    years.add(String(candle.startKey).slice(0, 4));
    const bucketKey = resolution === 'W' ? weekStartKey(candle.startKey) : String(candle.startKey).slice(0, 7);
    const list = buckets.get(bucketKey);
    if (list) list.push(candle);
    else buckets.set(bucketKey, [candle]);
  }
  const withYear = years.size > 1;

  return [...buckets.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([bucketKey, list]) => {
      const first = list[0];
      const last = list[list.length - 1];
      let high = -Infinity;
      let low = Infinity;
      let volume = 0;
      let sampled = false;
      for (const c of list) {
        if (Number.isFinite(c.high) && c.high > high) high = c.high;
        if (Number.isFinite(c.low) && c.low < low) low = c.low;
        volume += Number.isFinite(c.volume) ? c.volume : 0;
        if (c.sampled) sampled = true;
      }
      return {
        key: resolution === 'W' ? bucketKey : `${bucketKey}-01`,
        label: resolution === 'W' ? monthDay(bucketKey) : monthLabel(bucketKey, withYear),
        startKey: first.startKey,
        endKey: last.endKey,
        open: first.open,
        close: last.close,
        high: Math.max(high, first.open, last.close),
        low: Math.min(low, first.open, last.close),
        volume,
        sampled,
      };
    });
}

/** Daily candles for the range ending at `endKey`, folded to the requested resolution. */
export function buildCandles(
  data: CoreData,
  series: CandleSeries,
  resolution: CandleResolution,
  range: CandleRange,
  endKey: string
): Candle[] {
  const days = RANGE_DAYS[range] ?? RANGE_DAYS['3M'];
  return aggregateCandles(buildDailyCandles(data, series, endKey, days), resolution);
}

/** Change of the last candle against the one before it (raw units). `null` with fewer than two candles. */
export function periodChange(candles: Candle[]): { abs: number; pct: number; up: boolean } | null {
  if (!Array.isArray(candles) || candles.length < 2) return null;
  const prev = candles[candles.length - 2]?.close;
  const last = candles[candles.length - 1]?.close;
  if (!Number.isFinite(prev) || !Number.isFinite(last)) return null;
  const abs = last - prev;
  const base = Math.abs(prev);
  const pct = base === 0 ? 0 : (abs / base) * 100;
  return { abs, pct, up: abs >= 0 };
}

/** Highest high and lowest low across the candles (raw units). `null` when there is nothing to read. */
export function periodHighLow(candles: Candle[]): { high: number; low: number } | null {
  if (!Array.isArray(candles) || candles.length === 0) return null;
  let high = -Infinity;
  let low = Infinity;
  for (const c of candles) {
    if (!c) continue;
    if (Number.isFinite(c.high) && c.high > high) high = c.high;
    if (Number.isFinite(c.low) && c.low < low) low = c.low;
  }
  if (!Number.isFinite(high) || !Number.isFinite(low)) return null;
  return { high, low };
}

/**
 * Simple moving average of `period` values. The first `period - 1` slots are `null`; a slot whose window
 * holds a non-finite value is `null` too, so callers can break the line there.
 */
export function movingAverage(values: number[], period: number): Array<number | null> {
  if (!Array.isArray(values)) return [];
  const p = Math.max(1, Math.floor(Number.isFinite(period) ? period : 1));
  const out: Array<number | null> = [];
  let sum = 0;
  let valid = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (Number.isFinite(v)) {
      sum += v;
      valid++;
    }
    if (i >= p) {
      const old = values[i - p];
      if (Number.isFinite(old)) {
        sum -= old;
        valid--;
      }
    }
    out.push(i >= p - 1 && valid === p ? sum / p : null);
  }
  return out;
}
