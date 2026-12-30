import { useCallback, useEffect, useState } from 'react';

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
}

function loadCached(): CachedWeather | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedWeather;
    if (Date.now() - parsed.savedAt > CACHE_TTL_MS) return null;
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
      const res = await fetch(`/api/weather?lat=${coords.lat}&lon=${coords.lon}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Could not load weather');

      const entry: CachedWeather = {
        tempC: Math.round(data.tempC),
        tempF: Math.round((data.tempC * 9) / 5 + 32),
        condition: String(data.condition || 'Clear'),
        code: Number(data.code ?? 0),
        humidity: Math.round(Number(data.humidity ?? 0)),
        windKmh: Math.round(Number(data.windKmh ?? 0)),
        locationLabel: coords.label,
        updatedAt: new Date().toISOString(),
        savedAt: Date.now(),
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
  };
}
