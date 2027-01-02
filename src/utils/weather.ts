/**
 * v9: weather intelligence — pure functions over an Open-Meteo forecast.
 *
 * Core used to know only "28°C, Sunny" right now. The forecast brings the questions the user
 * actually asks: when is it going to rain, when is the sun out, and — for the shower — should the
 * water be warm, hot or cold today.
 */
import { wall } from './clock';

export interface HourPoint {
  /** Minutes since midnight in the user's zone. */
  min: number;
  tempC: number;
  /** 0..100 chance of precipitation. */
  rainPct: number;
  /** WMO weather code (0 clear, 1-2 partly cloudy, 3 overcast, 45-48 fog, 51-67 rain, 71-77 snow, 80-82 showers, 95+ thunder). */
  code: number;
  /** 0..1 how sunny (clear sky = 1, overcast / rain = 0). */
  sun: number;
}

export interface DayForecast {
  /** YYYY-MM-DD */
  date: string;
  minC: number;
  maxC: number;
  rainPct: number;
  code: number;
  sunriseMin: number;
  sunsetMin: number;
  uvMax: number;
}

export interface ForecastData {
  hourly: HourPoint[];
  daily: DayForecast[];
}

export function describeCode(code: number): string {
  if (code === 0) return 'Clear';
  if (code <= 2) return 'Partly cloudy';
  if (code === 3) return 'Overcast';
  if (code >= 45 && code <= 48) return 'Fog';
  if (code >= 51 && code <= 57) return 'Drizzle';
  if (code >= 61 && code <= 67) return 'Rain';
  if (code >= 71 && code <= 77) return 'Snow';
  if (code >= 80 && code <= 82) return 'Showers';
  if (code >= 95) return 'Thunderstorm';
  return 'Fair';
}

export function sunFor(code: number): number {
  if (code === 0) return 1;
  if (code === 1) return 0.8;
  if (code === 2) return 0.55;
  if (code === 3) return 0.2;
  return 0;
}

/** The hour around "now" (the forecast point whose minute is closest). */
export function hourAt(hourly: HourPoint[], nowMin: number): HourPoint | null {
  let best: HourPoint | null = null;
  for (const h of hourly) if (!best || Math.abs(h.min - nowMin) < Math.abs(best.min - nowMin)) best = h;
  return best;
}

/** "Rain at 2 PM, full sun 10 AM–12 PM" — the two facts worth knowing for the rest of the day. */
export function dayHighlights(hourly: HourPoint[], nowMin: number): { rain: string | null; sun: string | null; nextRainInMin: number | null } {
  const later = hourly.filter((h) => h.min >= nowMin - 30);
  const rain = later.filter((h) => h.rainPct >= 45 || (h.code >= 51 && h.code <= 67) || (h.code >= 80 && h.code <= 82) || h.code >= 95);
  const sunny = later.filter((h) => h.sun >= 0.8);
  const fmt = (min: number) => {
    const h24 = Math.floor((min % 1440) / 60);
    const m = min % 60;
    const suffix = h24 >= 12 ? 'PM' : 'AM';
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return m ? `${h12}:${String(m).padStart(2, '0')} ${suffix}` : `${h12} ${suffix}`;
  };
  const nextRain = rain[0] || null;
  return {
    rain: nextRain ? (rain.length > 3 ? `rain from ${fmt(nextRain.min)}` : `${describeCode(nextRain.code).toLowerCase()} at ${fmt(nextRain.min)}`) : null,
    sun: sunny.length ? (sunny.length > 2 ? `full sun ${fmt(sunny[0].min)}–${fmt(sunny[sunny.length - 1].min + 60)}` : `sun at ${fmt(sunny[0].min)}`) : null,
    nextRainInMin: nextRain ? Math.max(0, nextRain.min - nowMin) : null,
  };
}

export type ShowerWater = 'cold' | 'cool' | 'warm' | 'hot';

export interface ShowerAdvice {
  water: ShowerWater;
  /** One line the coach says: "Warm shower today — 19°C and rain from 2 PM, so shower before 1." */
  line: string;
  /** Best minute of the day to shower (sun / before rain / after training), null = any time. */
  bestMin: number | null;
  /** Why this water temperature. */
  why: string;
  /** Season label. */
  season: 'winter' | 'spring' | 'summer' | 'autumn' | 'rainy';
}

/** Season by month (northern hemisphere) and temperature. */
export function seasonFor(month: number, tempC: number, rainy: boolean): ShowerAdvice['season'] {
  if (rainy) return 'rainy';
  if (tempC >= 28) return 'summer';
  if (tempC <= 12) return 'winter';
  if (month >= 3 && month <= 5) return 'spring';
  if (month >= 9 && month <= 11) return 'autumn';
  return tempC >= 20 ? 'summer' : 'winter';
}

export function showerAdvice(hourly: HourPoint[], daily: DayForecast[], nowMin: number, opts: { workoutDoneToday?: boolean; coldShowerHabit?: boolean; nowTempC?: number } = {}): ShowerAdvice {
  const nowH = hourAt(hourly, nowMin);
  const today = daily[0];
  // The live reading beats the nearest forecast hour ("19°C now" must match the advice).
  const temp = opts.nowTempC ?? nowH?.tempC ?? today?.minC ?? 24;
  const highlights = dayHighlights(hourly, nowMin);
  const month = today ? Number(today.date.slice(5, 7)) : wall().getMonth() + 1;
  const rainy = Boolean(highlights.rain) && (highlights.nextRainInMin ?? 999) < 180;
  const season = seasonFor(month, temp, rainy);
  let water: ShowerWater = 'warm';
  let why = `${Math.round(temp)}°C outside`;
  if (temp <= 12) {
    water = 'hot';
    why = `${Math.round(temp)}°C outside — hot water keeps you from getting chilled`;
  } else if (temp <= 20) {
    water = 'warm';
    why = `${Math.round(temp)}°C outside — warm, not hot`;
  } else if (temp >= 30) {
    water = opts.coldShowerHabit ? 'cold' : 'cool';
    why = `${Math.round(temp)}°C outside — a cool shower lowers your body temperature`;
  } else if (opts.coldShowerHabit) {
    water = 'cool';
    why = 'your cold-shower habit — cool now, cold when you are used to it';
  }
  let bestMin: number | null = null;
  let timing = 'any time today';
  if (highlights.nextRainInMin !== null && highlights.nextRainInMin > 20 && highlights.nextRainInMin < 240) {
    bestMin = nowMin + Math.max(10, highlights.nextRainInMin - 30);
    timing = `before the rain at ${highlights.rain?.replace(/^.*at /, '')}`;
  } else if (!opts.workoutDoneToday && today && nowMin < today.sunsetMin - 120) {
    bestMin = Math.max(nowMin + 15, 18 * 60);
    timing = 'after your workout this evening';
  } else if (highlights.sun && nowMin < 11 * 60) {
    bestMin = Math.max(nowMin + 5, 10 * 60 + 30);
    timing = 'while the sun is out — ten minutes of daylight afterwards wakes the body up';
  }
  const waterWord = water === 'hot' ? 'Hot' : water === 'cold' ? 'Cold' : water === 'cool' ? 'Cool' : 'Warm';
  const seasonWord = season === 'rainy' ? 'rainy day' : season;
  return {
    water,
    why,
    bestMin,
    season,
    line: `${waterWord} shower today — ${why}. ${highlights.rain ? `Rain is coming (${highlights.rain}); shower ${timing}.` : highlights.sun ? `Best ${timing}.` : `Shower ${timing}.`} It is a ${seasonWord}.`,
  };
}

/** "Hourly: 10 AM 24° sunny · 12 PM 27° sunny · 2 PM 22° rain 70% · ..." — compact line for the coach. */
export function hourlyLine(hourly: HourPoint[], nowMin: number): string {
  const pick = hourly.filter((h) => h.min >= nowMin - 30 && h.min % 120 === 0).slice(0, 7);
  return pick.map((h) => {
    const h24 = Math.floor(h.min / 60);
    const suffix = h24 >= 12 ? 'PM' : 'AM';
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return `${h12} ${suffix} ${Math.round(h.tempC)}° ${h.rainPct >= 45 ? `rain ${Math.round(h.rainPct)}%` : describeCode(h.code).toLowerCase()}`;
  }).join(' · ');
}

/** Maps an Open-Meteo response (hourly + daily arrays) to the app's forecast shape. */
export function parseOpenMeteoForecast(raw: unknown, dateKey: string, tzOffsetMin: number): ForecastData {
  const r = raw as { hourly?: Record<string, unknown>; daily?: Record<string, unknown> } | null;
  const h = r?.hourly || {};
  const times = Array.isArray(h.time) ? (h.time as string[]) : [];
  const temps = Array.isArray(h.temperature_2m) ? (h.temperature_2m as number[]) : [];
  const rain = Array.isArray(h.precipitation_probability) ? (h.precipitation_probability as number[]) : Array.isArray(h.precipitation) ? (h.precipitation as number[]).map((p) => Math.min(100, (p || 0) * 100)) : [];
  const codes = Array.isArray(h.weather_code) ? (h.weather_code as number[]) : [];
  const hourly: HourPoint[] = [];
  times.forEach((t, i) => {
    // Open-Meteo returns local time "2027-01-02T14:00" in the requested zone.
    const [d, hm] = t.split('T');
    if (d !== dateKey || !hm) return;
    const [hh, mm] = hm.split(':').map(Number);
    const code = Number(codes[i] ?? 0);
    hourly.push({ min: hh * 60 + mm, tempC: Number(temps[i] ?? 0), rainPct: Math.round(Number(rain[i] ?? 0)), code, sun: sunFor(code) });
  });
  void tzOffsetMin;
  const d = r?.daily || {};
  const dtimes = Array.isArray(d.time) ? (d.time as string[]) : [];
  const daily: DayForecast[] = dtimes.slice(0, 7).map((date, i) => ({
    date,
    minC: Number((d.temperature_2m_min as number[] | undefined)?.[i] ?? 0),
    maxC: Number((d.temperature_2m_max as number[] | undefined)?.[i] ?? 0),
    rainPct: Math.round(Number((d.precipitation_probability_max as number[] | undefined)?.[i] ?? 0)),
    code: Number((d.weather_code as number[] | undefined)?.[i] ?? 0),
    sunriseMin: hmToMin((d.sunrise as string[] | undefined)?.[i]),
    sunsetMin: hmToMin((d.sunset as string[] | undefined)?.[i]),
    uvMax: Number((d.uv_index_max as number[] | undefined)?.[i] ?? 0),
  }));
  return { hourly, daily };
}

function hmToMin(iso: string | undefined): number {
  if (!iso) return 0;
  const hm = iso.split('T')[1];
  if (!hm) return 0;
  const [h, m] = hm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}
