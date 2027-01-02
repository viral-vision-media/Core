import React, { useMemo, useState } from 'react';
import { Bell, Clock3, Droplets, Minus, RotateCcw, ShieldCheck, Sparkles, X } from 'lucide-react';
import { BarChart } from '../components/Charts';
import { CoreData, MAX_WATER_ML, Reminder } from '../types/core';
import { playWaterPourSfx, unlockAudio } from '../utils/audio';
import { emptyDailyMetrics, formatHHMM12h, formatWeekdayShort, getLastNDays, toDateKey } from '../utils/date';
import { drinksOn, hydrationInsight, hydrationPattern, minutesOf } from '../utils/hydration';
import { instantAtWall, wallMinutes } from '../utils/clock';
import { formatMinutes12h } from '../utils/routineTimeline';

interface WaterPageProps {
  data: CoreData;
  onAddWater: (dateKey: string, amountMl: number, atIso?: string) => void;
  onResetWater: (dateKey: string) => void;
  /** v9: remove one drink from the timeline. */
  onRemoveDrink?: (dateKey: string, at: string) => void;
  /** v9: jump to the reminders page. */
  onOpenReminders?: () => void;
  onToggleReminder: (id: string) => void;
  onAddWaterReminder: () => void;
}

export const WaterPage: React.FC<WaterPageProps> = ({
  data,
  onAddWater,
  onResetWater,
  onRemoveDrink,
  onOpenReminders,
  onToggleReminder,
  onAddWaterReminder,
}) => {

  const [pourKey, setPourKey] = useState(0);
  const [lockNotice, setLockNotice] = useState('');
  const todayKey = toDateKey();
  // v9: the drink timeline + the pattern the coach learns from it
  const liveMin = wallMinutes();
  const drinks = drinksOn(data.waterLog, todayKey);
  const pattern = useMemo(() => hydrationPattern(data.waterLog, todayKey, liveMin), [data.waterLog, todayKey, liveMin]);
  const [backfill, setBackfill] = useState('12:00');
  const [backfillMl, setBackfillMl] = useState(250);
  const metrics = data.dailyLogs[todayKey] || emptyDailyMetrics();
  const goal = Math.min(MAX_WATER_ML, Math.max(500, data.settings.waterGoalMl));
  const currentMl = Math.min(MAX_WATER_ML, metrics.waterMl);
  const atSafetyCap = currentMl >= MAX_WATER_ML;
  const pct = Math.min(100, Math.round((currentMl / goal) * 100));
  const capPct = Math.min(100, Math.round((currentMl / MAX_WATER_ML) * 100));
  const waveTopPx = 228 - Math.round((pct / 100) * 212);

  const waterReminder: Reminder | undefined = data.reminders.find((r) => r.category === 'Water');

  const weekPoints = useMemo(() => {
    return getLastNDays(todayKey, 7).map((k) => ({
      label: formatWeekdayShort(k),
      value: Math.round((Math.min(MAX_WATER_ML, data.dailyLogs[k]?.waterMl || 0) / 1000) * 10) / 10,
    }));
  }, [data.dailyLogs, todayKey]);

  const glassCount = Math.min(24, Math.max(8, Math.ceil(goal / 250)));
  const remaining = Math.max(0, goal - currentMl);

  const log = (amt: number) => {
    unlockAudio();
    if (amt > 0 && currentMl >= MAX_WATER_ML) {
      setLockNotice('Locked at 6.0 L daily max for safety. Over-hydration can be harmful.');
      return;
    }
    const clampedAmt = amt > 0 ? Math.min(amt, MAX_WATER_ML - currentMl) : amt;
    if (amt > 0 && currentMl + amt >= MAX_WATER_ML) {
      setLockNotice('Reached the 6.0 L safety lock for today.');
    } else {
      setLockNotice('');
    }
    onAddWater(todayKey, clampedAmt);
    if (clampedAmt > 0) {
      setPourKey((k) => k + 1);
      if (data.settings.soundAlerts) playWaterPourSfx(clampedAmt);
      if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate([12, 24, 16]);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono text-sky-600 dark:text-sky-400">Hydration Studio · 6.0 L Safety Lock</p>
          <h1 className="mt-1 text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
            Water Intake
          </h1>
          <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400 max-w-xl">
            Stay steady through the day. Daily intake and goals are hard-locked at 6.0 L (6,000 ml) max for your safety.
          </p>
        </div>

        <button
          type="button"
          onClick={() => (waterReminder ? onToggleReminder(waterReminder.id) : onAddWaterReminder())}
          className={`inline-flex items-center gap-2 px-4 h-11 rounded-2xl text-xs font-medium border transition-colors self-start whitespace-nowrap shrink-0 ${
            waterReminder?.enabled
              ? 'bg-sky-50 dark:bg-sky-950/40 border-sky-400/60 text-sky-800 dark:text-sky-300'
              : 'bg-white dark:bg-[#121820] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
          }`}
        >
          <Bell className="w-4 h-4" />
          {waterReminder?.enabled
            ? `Reminder ON (${formatHHMM12h(waterReminder.time)})`
            : 'Turn on water reminder'}
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Centerpiece Fluid Animated Wave Vessel */}
        <section className="lg:col-span-5 bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-8 flex flex-col items-center justify-between gap-7">
          <div
            className={`relative w-60 h-60 rounded-full border-4 overflow-hidden bg-gradient-to-b from-slate-50 to-sky-50/70 dark:from-[#0A131F] dark:to-[#07101A] shadow-inner flex items-center justify-center transition-all ${
              atSafetyCap
                ? 'border-amber-400'
                : pct >= 100
                ? 'border-cyan-400 animate-goal-glow'
                : 'border-sky-200/90 dark:border-sky-900/80'
            }`}
          >
            {/* Glass Specular Reflection Arcs */}
            <div className="pointer-events-none absolute top-3 left-6 w-14 h-28 rounded-full bg-white/35 dark:bg-white/10 blur-[2px] -rotate-24 z-20" />
            <div className="pointer-events-none absolute bottom-4 right-6 w-8 h-16 rounded-full bg-cyan-200/20 blur-[3px] -rotate-20 z-20" />

            {/* Falling Pour Droplets & Splash Crown Ring */}
            {pourKey > 0 && (
              <>
                <div
                  key={`pour-${pourKey}`}
                  className="pointer-events-none absolute inset-x-0 top-0 z-20 flex justify-center gap-4"
                >
                  <span className="h-3.5 w-2.5 rounded-full bg-gradient-to-b from-cyan-100 to-sky-500 animate-droplet-1" />
                  <span className="h-5 w-3 rounded-full bg-gradient-to-b from-white to-sky-400 animate-droplet-2" />
                  <span className="h-3 w-2.5 rounded-full bg-gradient-to-b from-cyan-100 to-sky-500 animate-droplet-3" />
                </div>
                <div
                  key={`splash-${pourKey}`}
                  className="pointer-events-none absolute left-1/2 -translate-x-1/2 w-24 h-7 rounded-full border-2 border-cyan-200/80 z-20 animate-splash-ring"
                  style={{ top: `${Math.max(24, waveTopPx - 8)}px` }}
                />
              </>
            )}

            {/* Rising Wave Liquid */}
            <div
              className="absolute left-0 right-0 bottom-0 transition-all duration-700 ease-out"
              style={{ top: `${waveTopPx}px` }}
            >
              {/* Luminous Meniscus Edge */}
              <div className="absolute -top-0.5 inset-x-0 h-1.5 bg-gradient-to-r from-cyan-200/60 via-white/80 to-cyan-200/60 blur-[1.5px] z-10" />
              <svg
                className="absolute -top-5 left-0 w-[200%] h-7 text-cyan-300/75 dark:text-sky-300/55 animate-wave-slow"
                viewBox="0 0 1200 120"
                preserveAspectRatio="none"
              >
                <path fill="currentColor" d="M0,60 C150,120 350,0 600,60 C850,120 1050,0 1200,60 L1200,120 L0,120 Z" />
              </svg>
              <svg
                className="absolute -top-3.5 left-0 w-[200%] h-7 text-sky-500 dark:text-sky-400 animate-wave-fast"
                viewBox="0 0 1200 120"
                preserveAspectRatio="none"
              >
                <path fill="currentColor" d="M0,60 C200,0 400,120 600,60 C800,0 1000,120 1200,60 L1200,120 L0,120 Z" />
              </svg>
              <div className="relative w-full h-full bg-gradient-to-b from-sky-500 via-cyan-600 to-blue-700 dark:from-sky-400 dark:via-cyan-500 dark:to-blue-800 overflow-hidden">
                {/* Underwater Caustic Shimmer */}
                <div className="pointer-events-none absolute inset-x-0 top-2 h-16 bg-gradient-to-r from-transparent via-cyan-200/35 to-transparent blur-md animate-caustic" />
                {/* Rising Micro-Bubbles */}
                <span className="absolute bottom-2 left-[18%] h-2.5 w-2.5 rounded-full bg-white/45 animate-bubble-1" />
                <span className="absolute bottom-1 left-[45%] h-3.5 w-3.5 rounded-full bg-cyan-100/40 animate-bubble-2" />
                <span className="absolute bottom-3 left-[72%] h-2 w-2 rounded-full bg-white/50 animate-bubble-3" />
                <span className="absolute bottom-4 left-[85%] h-1.5 w-1.5 rounded-full bg-cyan-100/55 animate-bubble-1" />
              </div>
            </div>

            <div className="relative z-10 text-center">
              {atSafetyCap ? (
                <p className="text-[11px] font-mono font-bold text-amber-700 dark:text-amber-300 mb-1 inline-flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5" /> 6.0 L Lock Hit
                </p>
              ) : pct >= 100 ? (
                <p className="text-[11px] font-mono font-bold text-white mb-1 inline-flex items-center gap-1">
                  <Sparkles className="w-3 h-3" /> Goal Hit
                </p>
              ) : null}
              <p className="text-5xl font-bold font-mono tabular-nums text-slate-900 dark:text-white drop-shadow-sm">
                {pct}%
              </p>
              <p className="mt-1 text-xs font-mono font-semibold text-slate-800 dark:text-slate-100 tabular-nums">
                {(currentMl / 1000).toFixed(2)} / {(goal / 1000).toFixed(1)} L
              </p>
            </div>
          </div>

          {/* Hard 6L Safety Meter */}
          <div className="w-full space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className={`w-3.5 h-3.5 ${atSafetyCap ? 'text-amber-500' : 'text-emerald-500'}`} />
                Safety cap: {(currentMl / 1000).toFixed(2)} / 6.00 L
              </span>
              <span>{capPct}%</span>
            </div>
            <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  atSafetyCap
                    ? 'bg-amber-500'
                    : capPct >= 80
                    ? 'bg-sky-500'
                    : 'bg-cyan-500'
                }`}
                style={{ width: `${capPct}%` }}
              />
            </div>
            {(lockNotice || atSafetyCap) && (
              <p className="text-[11px] text-amber-700 dark:text-amber-400 font-medium">
                {lockNotice || 'Locked at 6.0 L daily max for safety. Over-hydration can be harmful.'}
              </p>
            )}
          </div>

          <div className="w-full grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-2.5">
            {[150, 250, 500, 750].map((amt) => (
              <button
                key={amt}
                type="button"
                disabled={atSafetyCap}
                onClick={() => log(amt)}
                className={`h-12 rounded-2xl text-sm font-mono font-semibold active:scale-95 transition inline-flex items-center justify-center gap-1 ${
                  atSafetyCap
                    ? 'bg-slate-200 dark:bg-slate-800 text-slate-400 dark:text-slate-500 cursor-not-allowed'
                    : 'bg-sky-600 hover:bg-sky-700 text-white shadow-sm shadow-sky-600/20'
                }`}
              >
                <Droplets className="w-3.5 h-3.5 opacity-85" /> +{amt} ml
              </button>
            ))}
          </div>

          <div className="w-full flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800/80">
            <button
              type="button"
              onClick={() => log(-250)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300"
            >
              <Minus className="w-3.5 h-3.5" /> 250 ml
            </button>
            <button
              type="button"
              onClick={() => {
                setLockNotice('');
                onResetWater(todayKey);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset
            </button>
          </div>
        </section>

        {/* Right: Glasses & 7-Day Chart */}
        <div className="lg:col-span-7 flex flex-col gap-6">
          <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-7 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-white inline-flex items-center gap-2">
                  <Clock3 className="w-4 h-4 text-sky-500" /> Drink timeline
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{hydrationInsight(pattern, goal, currentMl)}</p>
              </div>
              <span className={`${pattern.sinceLastDrink !== null && pattern.sinceLastDrink >= 120 ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300' : 'bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300'} rounded-full px-2.5 py-1 text-[11px] font-bold whitespace-nowrap`}>
                {pattern.sinceLastDrink === null ? 'nothing yet today' : `${Math.floor(pattern.sinceLastDrink / 60)} h ${pattern.sinceLastDrink % 60} m since last`}
              </span>
            </div>
            <div className="relative pl-4">
              <div className="absolute left-[7px] top-1 bottom-1 w-px bg-slate-200 dark:bg-slate-700" />
              <div className="space-y-2">
                {drinks.length === 0 && <p className="text-xs text-slate-400 pl-4">Tap a cup above — each drink is saved with its time and the coach learns your rhythm.</p>}
                {drinks.map((d) => {
                  const m = minutesOf(d.at, todayKey);
                  if (m === null) return null;
                  return (
                    <div key={d.at} className="relative flex items-center justify-between gap-2 rounded-xl bg-slate-50 dark:bg-[#0D131B] border border-slate-100 dark:border-slate-800 py-1.5 pl-5 pr-2">
                      <span className="absolute -left-4 top-1/2 -translate-y-1/2 w-[15px] h-[15px] rounded-full bg-sky-500 ring-4 ring-white dark:ring-[#121820]" />
                      <span className="text-sm font-mono font-semibold text-slate-800 dark:text-slate-100">{formatMinutes12h(m)}</span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">{d.ml} ml</span>
                      {onRemoveDrink && (
                        <button type="button" onClick={() => onRemoveDrink(todayKey, d.at)} className="text-slate-400 hover:text-rose-500 p-1" aria-label="Remove drink">
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="grid gap-2 grid-cols-[1fr_1fr_auto] items-end pt-2 border-t border-slate-100 dark:border-slate-800">
              <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                Drank earlier at
                <input type="time" value={backfill} onChange={(e) => setBackfill(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F151D] px-3 py-2 text-sm text-slate-900 dark:text-white" />
              </label>
              <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                Amount
                <select value={backfillMl} onChange={(e) => setBackfillMl(Number(e.target.value))} className="mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F151D] px-3 py-2 text-sm text-slate-900 dark:text-white">
                  {[150, 250, 500, 750].map((m) => <option key={m} value={m}>{m} ml</option>)}
                </select>
              </label>
              <button type="button" onClick={() => { const [h, mi] = backfill.split(':').map(Number); if (Number.isNaN(h)) return; onAddWater(todayKey, backfillMl, instantAtWall(todayKey, h * 60 + mi).toISOString()); }} className="h-[38px] rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold px-3">Add</button>
            </div>
            {pattern.usualBuckets.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mr-1">Usual windows</span>
                {pattern.usualBuckets.slice(0, 4).map((b) => (
                  <span key={b.label} className="rounded-full bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 px-2 py-0.5 text-[11px] font-semibold">{b.label} · {b.count}×</span>
                ))}
              </div>
            )}
            <p className="text-[11px] text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
              <Sparkles className="w-3 h-3 text-sky-500" />
              {data.settings.coachAutopilot === false
                ? 'Coach autopilot is off — turn it on in Settings and it will remind you in your real gaps.'
                : pattern.nextUsualWindow
                ? `The coach will schedule water into your ${pattern.nextUsualWindow.label} window when the gap gets too long.`
                : 'The coach watches this timeline and schedules water into your longest gaps.'}
              {onOpenReminders && <button type="button" onClick={onOpenReminders} className="underline underline-offset-2 text-sky-600 dark:text-sky-400">Reminders</button>}
            </p>
          </section>
          <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-7 space-y-5">
            <div className="flex items-baseline justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                  Daily Glasses
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  250 ml each · {remaining === 0 ? (atSafetyCap ? '6.0 L safety limit reached' : 'Goal reached!') : `${remaining} ml remaining`}
                </p>
              </div>
              <span className="font-mono text-sm font-semibold text-sky-600 dark:text-sky-400 tabular-nums">
                {Math.floor(currentMl / 250)} / {glassCount}
              </span>
            </div>

            <div className="grid grid-cols-4 sm:grid-cols-5 gap-3">
              {Array.from({ length: glassCount }).map((_, i) => {
                const filled = currentMl >= (i + 1) * 250;
                const disabled = !filled && atSafetyCap;
                return (
                  <button
                    key={i}
                    type="button"
                    disabled={disabled}
                    onClick={() => log(filled ? -250 : 250)}
                    className={`h-16 rounded-2xl border flex flex-col items-center justify-center gap-1 transition-all active:scale-95 ${
                      filled
                        ? 'bg-sky-500/15 border-sky-500 text-sky-700 dark:text-sky-300'
                        : disabled
                        ? 'bg-slate-50/50 dark:bg-[#0D131B]/50 border-slate-200/50 dark:border-slate-800/50 text-slate-300 dark:text-slate-600 cursor-not-allowed'
                        : 'bg-slate-50 dark:bg-[#0D131B] border-slate-200 dark:border-slate-800 text-slate-400 hover:border-sky-400/50'
                    }`}
                  >
                    <Droplets className={`w-5 h-5 ${filled ? 'fill-sky-500 text-sky-500' : ''}`} />
                    <span className="text-[11px] font-mono tabular-nums">Cup {i + 1}</span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="flex-1 bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-7">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
              7-Day Hydration
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
              Daily liters vs. your {(goal / 1000).toFixed(1)} L target (capped at 6.0 L)
            </p>
            <BarChart
              points={weekPoints}
              goal={goal / 1000}
              unit="L"
              colorClass="fill-sky-500 dark:fill-sky-400"
              height={165}
            />
          </section>
        </div>
      </div>
    </div>
  );
};
