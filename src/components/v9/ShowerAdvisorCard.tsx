import React, { useMemo } from 'react';
import { CloudRain, Droplets, ShowerHead, Sun } from 'lucide-react';
import type { CoreData } from '../../types/core';
import type { WeatherState } from '../../hooks/useWeather';
import { dayHighlights, describeCode, showerAdvice, type ShowerWater } from '../../utils/weather';
import { formatMinutes12h } from '../../utils/routineTimeline';
import { todayKey as clockTodayKey, wallMinutes } from '../../utils/clock';
import { getLastNDays } from '../../utils/date';

const WATER_STYLE: Record<ShowerWater, { label: string; classes: string; drop: string }> = {
  cold: { label: 'Cold', classes: 'from-cyan-500 to-sky-600', drop: 'text-cyan-100' },
  cool: { label: 'Cool', classes: 'from-sky-500 to-blue-600', drop: 'text-sky-100' },
  warm: { label: 'Warm', classes: 'from-teal-500 to-emerald-600', drop: 'text-teal-100' },
  hot: { label: 'Hot', classes: 'from-orange-500 to-rose-600', drop: 'text-orange-100' },
};

/**
 * v9: "should the water be warm, hot or cold today?" — answered from the live hourly forecast
 * (temperature now, rain timing, the season) and the user's own cold-shower habit.
 */
export const ShowerAdvisorCard: React.FC<{ data: CoreData; weather: WeatherState; onLogBath?: () => void; onAskCoach?: (text: string) => void }> = ({ data, weather, onLogBath, onAskCoach }) => {
  const todayKey = clockTodayKey();
  const workedOut = (data.dailyLogs[todayKey]?.workoutMinutes || 0) > 0;
  const nowMin = wallMinutes();
  const advice = useMemo(() => (weather.hourly.length ? showerAdvice(weather.hourly, weather.daily, nowMin, { workoutDoneToday: workedOut, coldShowerHabit: coldDays(data) >= 5, nowTempC: weather.tempC ?? undefined }) : null), [weather.hourly, weather.daily, nowMin, data, workedOut]);
  const hi = useMemo(() => dayHighlights(weather.hourly, nowMin), [weather.hourly, nowMin]);
  if (!advice) return null;
  const style = WATER_STYLE[advice.water];
  const seasonLabel = advice.season === 'rainy' ? 'Rainy day' : advice.season.charAt(0).toUpperCase() + advice.season.slice(1);
  return (
    <section className={`relative overflow-hidden rounded-3xl bg-gradient-to-br ${style.classes} text-white p-5 shadow-lg shadow-black/10`}>
      <ShowerHead className={`absolute -right-3 -bottom-3 w-32 h-32 opacity-[0.12] rotate-12`} />
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-mono uppercase tracking-widest text-white/75 inline-flex items-center gap-1.5">
            <ShowerHead className="w-3.5 h-3.5" /> Shower today · {seasonLabel}
          </p>
          <h2 className="mt-1 text-3xl font-black tracking-tight">{style.label} water</h2>
          <p className="mt-1 text-sm text-white/90 max-w-md">{advice.why}.</p>
        </div>
        <Droplets className={`w-10 h-10 shrink-0 ${style.drop}`} />
      </div>
      <div className="mt-3 flex flex-wrap gap-2 text-xs font-semibold">
        {weather.tempC !== null && <span className="rounded-full bg-white/15 px-2.5 py-1">Now {Math.round(weather.tempC)}°C · {describeCode(weather.code ?? 0)}</span>}
        {advice.bestMin !== null && <span className="rounded-full bg-white/15 px-2.5 py-1">Best at {formatMinutes12h(advice.bestMin)}</span>}
        {hi.rain && <span className="rounded-full bg-white/15 px-2.5 py-1 inline-flex items-center gap-1"><CloudRain className="w-3 h-3" /> {hi.rain}</span>}
        {hi.sun && <span className="rounded-full bg-white/15 px-2.5 py-1 inline-flex items-center gap-1"><Sun className="w-3 h-3" /> {hi.sun}</span>}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {onLogBath && (
          <button type="button" onClick={onLogBath} className="rounded-2xl bg-white text-slate-900 px-4 py-2 text-xs font-bold active:scale-95 transition">
            I showered
          </button>
        )}
        {onAskCoach && (
          <button type="button" onClick={() => onAskCoach(advice.line)} className="rounded-2xl bg-white/15 hover:bg-white/25 px-4 py-2 text-xs font-bold transition">
            Hear it from the coach
          </button>
        )}
      </div>
    </section>
  );
};

/** Cold showers ticked on ≥ 5 of the last 14 days = a habit the advisor respects. */
export function coldDays(data: CoreData): number {
  return getLastNDays(clockTodayKey(), 14).filter((k) => data.dailyLogs[k]?.dailyChecklist?.coldShower).length;
}
