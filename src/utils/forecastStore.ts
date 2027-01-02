/**
 * v9: the last forecast the weather hook fetched, readable from plain TS (the agent executor's
 * `get_forecast` tool has no React access). Falls back to localStorage so a cold start still
 * answers "will it rain?" before the network comes back.
 */
import { dayHighlights, parseOpenMeteoForecast, showerAdvice, hourlyLine, type DayForecast, type HourPoint } from './weather';
import { realNowMs, wallMinutes } from './clock';

export interface ForecastSnapshot {
  hourly: HourPoint[];
  daily: DayForecast[];
  fetchedAt: number;
}

let current: ForecastSnapshot | null = null;

const CACHE_KEY = 'core_weather_cache_v1';

export function setForecast(hourly: HourPoint[], daily: DayForecast[]): void {
  current = { hourly, daily, fetchedAt: realNowMs() };
}

export function getForecast(): ForecastSnapshot | null {
  if (current && current.hourly.length) return current;
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(CACHE_KEY) : null;
    if (!raw) return current;
    const parsed = JSON.parse(raw) as { hourly?: HourPoint[]; daily?: DayForecast[]; savedAt?: number };
    if (Array.isArray(parsed.hourly) && Array.isArray(parsed.daily) && parsed.hourly.length) {
      current = { hourly: parsed.hourly, daily: parsed.daily, fetchedAt: parsed.savedAt || 0 };
      return current;
    }
  } catch {
    /* no cache */
  }
  return current;
}

/** Raw Open-Meteo arrays (server payload) → stored forecast, for code paths that fetch without the hook. */
export function storeRawForecast(hourly: Record<string, unknown> | undefined, daily: Record<string, unknown> | undefined): void {
  if (!hourly || !daily) return;
  const dates = Array.isArray((daily as { time?: unknown }).time) ? ((daily as { time: string[] }).time) : [];
  const parsed = parseOpenMeteoForecast({ hourly, daily }, dates[0] || '', 0);
  if (parsed.hourly.length) setForecast(parsed.hourly, parsed.daily);
}

export interface ForecastBrief {
  nowC: number | null;
  rain: string | null;
  sun: string | null;
  nextRainInMin: number | null;
  shower: ReturnType<typeof showerAdvice> | null;
  hourlyLine: string;
}

/** Everything the coach needs to answer "will it rain?", "when should I shower?" and the like. */
export function forecastBrief(opts: { workoutDoneToday?: boolean; coldShowerHabit?: boolean; nowMin?: number } = {}): ForecastBrief | null {
  const f = getForecast();
  if (!f) return null;
  const nowMin = opts.nowMin ?? wallMinutes();
  const hi = dayHighlights(f.hourly, nowMin);
  const nowH = f.hourly.reduce<HourPoint | null>((best, h) => (!best || Math.abs(h.min - nowMin) < Math.abs(best.min - nowMin) ? h : best), null);
  return {
    nowC: nowH?.tempC ?? f.daily[0]?.minC ?? null,
    rain: hi.rain,
    sun: hi.sun,
    nextRainInMin: hi.nextRainInMin,
    shower: showerAdvice(f.hourly, f.daily, nowMin, { ...opts, nowTempC: nowH?.tempC }),
    hourlyLine: hourlyLine(f.hourly, nowMin),
  };
}
