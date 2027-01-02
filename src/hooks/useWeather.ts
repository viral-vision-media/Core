import { useCallback, useEffect, useState } from 'react';
import { fetchWeather as requestWeather } from '../services/ai';
import { dayHighlights, parseOpenMeteoForecast, type DayForecast, type HourPoint } from '../utils/weather';
import { wallMinutes, realNowMs, now as clockNow } from '../utils/clock';
import { setForecast } from '../utils/forecastStore';

export interface WeatherState {
  tempC: number | null;
  tempF: number | null;
  condition: string;
  code: number | null;
  humidity: number | null;
  windKmh: number | null;
  locationLabel: string;
  updatedAt: string | null;
  loading: boolean;
  error: string | null;
  refresh: () => void;
  /** v9: today's remaining hours (location-local) — rain timing, sun windows, the shower advisor. */
  hourly: HourPoint[];
  daily: DayForecast[];
  /** "rain at 2 PM" / "full sun 10 AM–12 PM" for the rest of today. */
  highlights: { rain: string | null; sun: string | null; nextRainInMin: number | null };
}

const CACHE_KEY = 'core_weather_cache_v1';
const CACHE_TTL_MS = 30 * 60 * 1000;

interface CachedWeather {
  tempC: number;
  tempF: number;
  condition: string;
  code: number;
  humidity: number;
  windKmh: number;
  locationLabel: string;
  updatedAt: string;
  savedAt: number;
  hourly?: HourPoint[];
  daily?: DayForecast[];
}

function loadCached(): CachedWeather | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedWeather;
    if (realNowMs() - parsed.savedAt > CACHE_TTL_MS) return null;
    if (!parsed.hourly || !parsed.daily) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function useWeather(): WeatherState {
  const [cached, setCached] = useState<CachedWeather | null>(() => loadCached());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchWeather = useCallback(async (force = false) => {
    if (!force) {
      const fresh = loadCached();
      if (fresh) {
        setCached(fresh);
        return;
      }
    }

    setLoading(true);
    setError(null);

    const requestCoords = (): Promise<{ lat: number; lon: number; label: string }> =>
      new Promise((resolve) => {
        if (!navigator.geolocation) {
          resolve({ lat: 28.6139, lon: 77.209, label: 'Local (approx)' });
          return;
        }
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            resolve({
              lat: Number(pos.coords.latitude.toFixed(3)),
              lon: Number(pos.coords.longitude.toFixed(3)),
              label: 'Local',
            });
          },
          () => {
            resolve({ lat: 28.6139, lon: 77.209, label: 'Default' });
          },
          { timeout: 5000, maximumAge: 600000 }
        );
      });

    try {
      const coords = await requestCoords();
      const data = await requestWeather(coords.lat, coords.lon);
      let hourly: HourPoint[] = [];
      let daily: DayForecast[] = [];
      if (data.hourly && data.daily) {
        const dates = Array.isArray((data.daily as { time?: unknown }).time) ? ((data.daily as { time: string[] }).time) : [];
        const todayLocal = dates[0] || '';
        const parsed = parseOpenMeteoForecast({ hourly: data.hourly, daily: data.daily }, todayLocal, 0);
        hourly = parsed.hourly;
        daily = parsed.daily;
        setForecast(hourly, daily);
      }

      const entry: CachedWeather = {
        tempC: Math.round(data.tempC),
        tempF: Math.round((data.tempC * 9) / 5 + 32),
        condition: String(data.condition || 'Clear'),
        code: Number(data.code ?? 0),
        humidity: Math.round(Number(data.humidity ?? 0)),
        windKmh: Math.round(Number(data.windKmh ?? 0)),
        locationLabel: coords.label,
        updatedAt: clockNow().toISOString(),
        savedAt: realNowMs(),
        hourly,
        daily,
      };
      localStorage.setItem(CACHE_KEY, JSON.stringify(entry));
      setCached(entry);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Weather unavailable');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchWeather(false);
    const id = window.setInterval(() => void fetchWeather(true), CACHE_TTL_MS);
    return () => window.clearInterval(id);
  }, [fetchWeather]);

  return {
    tempC: cached?.tempC ?? null,
    tempF: cached?.tempF ?? null,
    condition: cached?.condition ?? '—',
    code: cached?.code ?? null,
    humidity: cached?.humidity ?? null,
    windKmh: cached?.windKmh ?? null,
    locationLabel: cached?.locationLabel ?? 'Local',
    updatedAt: cached?.updatedAt ?? null,
    loading,
    error,
    refresh: () => void fetchWeather(true),
    hourly: cached?.hourly || [],
    daily: cached?.daily || [],
    highlights: dayHighlights(cached?.hourly || [], wallMinutes()),
  };
}
