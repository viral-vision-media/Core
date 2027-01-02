import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Ban,
  BedDouble,
  BookOpen,
  Camera,
  Check,
  DollarSign,
  Droplets,
  Dumbbell,
  Leaf,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Sun,
  Wind,
  Zap,
} from 'lucide-react';
import { CoreData, DailyChecklist, MAX_WATER_ML, NavTab } from '../types/core';
import { addDays, emptyDailyMetrics, toDateKey } from '../utils/date';
import { now as clockNow, realNowMs } from '../utils/clock';
import { playTone } from '../utils/audio';

interface LifeWidgetsProps {
  data: CoreData;
  /** Day the user is viewing; hygiene & booster taps write to this day. Defaults to today. */
  selectedDate?: string;
  onNavigate: (tab: NavTab) => void;
  onToggleBooster?: (dateKey: string, boosterId: string) => void;
  onToggleCare?: (dateKey: string, field: keyof DailyChecklist) => void;
  onSetBedStatus?: (inBedNow: boolean) => void;
  onOpenBedEscape?: () => void;
  onOpenPanic?: () => void;
}

function formatShortClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m ${String(totalSec % 60).padStart(2, '0')}s`;
}

export const LifeWidgets: React.FC<LifeWidgetsProps> = ({
  data,
  selectedDate,
  onNavigate,
  onToggleBooster,
  onToggleCare,
  onSetBedStatus,
  onOpenBedEscape,
  onOpenPanic,
}) => {
  const [nowMs, setNowMs] = useState(() => realNowMs());
  const todayKey = toDateKey();
  const dayKey = selectedDate || todayKey;
  const metrics = data.dailyLogs[dayKey] || emptyDailyMetrics();
  const waterMl = Math.min(MAX_WATER_ML, metrics.waterMl);
  const waterCapPct = Math.min(100, Math.round((waterMl / MAX_WATER_ML) * 100));

  const quitHabits = data.quitHabits || [];
  const boosters = data.healthBoosters || [];
  const todayBoosters = data.boosterLogs?.[dayKey] || {};
  const bed = data.bedEscape || {
    inBedNow: false,
    lastStatusAt: clockNow().toISOString(),
    escapesToday: {},
    minutesOutToday: {},
    phoneOutOfBedRule: true,
    noTvInBedRule: true,
    bedEscapeStreak: 0,
    lastEscapeDate: '',
    bedAlertIntervalMin: 45,
  };

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(realNowMs()), 5000);
    return () => window.clearInterval(id);
  }, []);

  const totals = useMemo(() => {
    return quitHabits.reduce(
      (acc, q) => {
        const cleanDays = Math.max(0, (nowMs - new Date(q.startedAt).getTime()) / 86400000);
        acc.moneySaved += cleanDays * (q.dailyCost || 0);
        acc.hoursReclaimed += (cleanDays * (q.dailyMinutesWasted || 0)) / 60;
        acc.cravings += q.cravingsDefeated || 0;
        return acc;
      },
      { moneySaved: 0, hoursReclaimed: 0, cravings: 0 }
    );
  }, [quitHabits, nowMs]);

  const escapesToday = bed.escapesToday?.[todayKey] || 0;
  const minsOutToday = bed.minutesOutToday?.[todayKey] || 0;
  const boostersDone = boosters.filter((b) => todayBoosters[b.id]).length;

  const care = metrics.dailyChecklist || {};
  const shampoo = data.shampoo || { washDates: [], targetEveryDays: 3 };
  const lastWash = shampoo.washDates[0] || '';
  const washesWeek = shampoo.washDates.filter((d) => d >= addDays(todayKey, -6)).length;
  const nextShampooDate = lastWash ? addDays(lastWash, shampoo.targetEveryDays) : todayKey;
  const shampooDueToday = nextShampooDate <= todayKey;

  const workoutSummary = useMemo(() => {
    const logs = data.workoutLogs || [];
    const tenAgo = addDays(todayKey, -10);
    const isPush = (id: string, nm: string) =>
      id === 'pushups' ||
      id === 'incline_pushups' ||
      id === 'decline_pushups' ||
      nm.toLowerCase().includes('push');
    const pushToday = logs
      .filter((w) => w.date === todayKey && isPush(w.exerciseId, w.exerciseName))
      .reduce((s, w) => s + w.amount, 0);
    const push10 = logs
      .filter((w) => w.date === tenAgo && isPush(w.exerciseId, w.exerciseName))
      .reduce((s, w) => s + w.amount, 0);
    return { pushToday, push10, delta: pushToday - push10 };
  }, [data.workoutLogs, todayKey]);

  const activeBook = (data.books || []).find((b) => !b.completed) || data.books?.[0];
  const proofCount = (data.proofs || []).length;

  return (
    <section className="space-y-4">
      {/* Row 1: Bed-Loop Breaker + Reclaimed Life Stats */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div
          className={`lg:col-span-7 rounded-3xl border p-5 sm:p-6 flex flex-col justify-between gap-4 transition-colors ${
            bed.inBedNow
              ? 'bg-rose-50/80 dark:bg-rose-950/25 border-rose-300 dark:border-rose-800/70'
              : 'bg-white dark:bg-[#121820] border-slate-200 dark:border-slate-800'
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className={`text-[11px] font-mono inline-flex items-center gap-1.5 ${
                bed.inBedNow ? 'text-rose-600 dark:text-rose-400 font-bold' : 'text-amber-600 dark:text-amber-400'
              }`}>
                <BedDouble className="w-3.5 h-3.5" />
                Bed-Loop Breaker · {bed.bedEscapeStreak}d streak
              </p>
              <h2 className="mt-1 text-xl font-bold text-slate-900 dark:text-white">
                {bed.inBedNow
                  ? 'You are marked IN bed — break the loop'
                  : 'Out of bed & owning the day'}
              </h2>
              <p className="mt-0.5 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {escapesToday} escapes today · {minsOutToday}m out of bed
                {bed.phoneOutOfBedRule ? ' · Phone out of bed ON' : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('quit')}
              className="text-xs font-semibold text-teal-600 dark:text-teal-400 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              Quit Hub <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {onOpenBedEscape && (
              <button
                type="button"
                onClick={onOpenBedEscape}
                className="h-11 px-4 rounded-2xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 active:scale-95 transition whitespace-nowrap shrink-0"
              >
                <BedDouble className="w-4 h-4" /> Escape Bed (60s)
              </button>
            )}
            {onSetBedStatus && (
              <button
                type="button"
                onClick={() => onSetBedStatus(!bed.inBedNow)}
                className={`h-11 px-4 rounded-2xl border text-xs font-semibold inline-flex items-center gap-1.5 transition whitespace-nowrap shrink-0 ${
                  bed.inBedNow
                    ? 'bg-emerald-600 border-emerald-600 text-white'
                    : 'bg-slate-50 dark:bg-[#0D131B] border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                }`}
              >
                <Sun className="w-3.5 h-3.5" />
                {bed.inBedNow ? 'Mark OUT of Bed' : 'Going to Sleep'}
              </button>
            )}
          </div>
        </div>

        {/* Reclaimed Life Stats + 6.0L Water Safety Meter */}
        <div className="lg:col-span-5 rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 flex flex-col justify-between gap-4">
          <div className="grid grid-cols-3 gap-2 text-center">
            <div>
              <p className="text-[10px] font-mono text-slate-500 inline-flex items-center gap-1">
                <DollarSign className="w-3 h-3 text-emerald-500" /> Saved
              </p>
              <p className="text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                ${totals.moneySaved.toFixed(0)}
              </p>
            </div>
            <div>
              <p className="text-[10px] font-mono text-slate-500">Reclaimed</p>
              <p className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {totals.hoursReclaimed.toFixed(1)}h
              </p>
            </div>
            <div>
              <p className="text-[10px] font-mono text-slate-500 inline-flex items-center gap-1">
                <ShieldCheck className="w-3 h-3 text-teal-500" /> Won
              </p>
              <p className="text-lg font-bold font-mono tabular-nums text-teal-600 dark:text-teal-400">
                {totals.cravings}
              </p>
            </div>
          </div>

          <div className="space-y-1.5 pt-3 border-t border-slate-100 dark:border-slate-800/80">
            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1">
                <Droplets className="w-3.5 h-3.5 text-sky-500" />
                Water 6.0L Lock
              </span>
              <span>
                {(waterMl / 1000).toFixed(2)} / 6.00 L
              </span>
            </div>
            <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  waterMl >= MAX_WATER_ML ? 'bg-amber-500' : 'bg-sky-500'
                }`}
                style={{ width: `${waterCapPct}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Row 2: Live Quit Clocks Strip */}
      {quitHabits.length > 0 && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {quitHabits.slice(0, 4).map((q) => (
            <button
              key={q.id}
              type="button"
              onClick={() => onNavigate('quit')}
              className="text-left rounded-2xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 hover:border-rose-400/60 p-4 transition active:scale-[0.99]"
            >
              <p className="text-[11px] font-mono text-rose-600 dark:text-rose-400 inline-flex items-center gap-1">
                <Ban className="w-3 h-3" /> {q.category}
              </p>
              <p className="mt-0.5 text-sm font-bold text-slate-900 dark:text-white truncate">
                {q.title}
              </p>
              <p className="mt-1.5 text-base font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                {formatShortClock(nowMs - new Date(q.startedAt).getTime())}
              </p>
            </button>
          ))}
        </div>
      )}

      {/* Row 3: Garlic/Ginger Daily Boosters + Bored-Swap Instant Bar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {boosters.length > 0 && (
          <div className="lg:col-span-7 rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-mono text-teal-600 dark:text-teal-400 inline-flex items-center gap-1.5">
                <Leaf className="w-3.5 h-3.5" /> Natural Boosters · {boostersDone}/{boosters.length} today
              </p>
              <button
                type="button"
                onClick={() => onNavigate('quit')}
                className="text-xs font-semibold text-slate-500 hover:text-teal-500 whitespace-nowrap shrink-0"
              >
                All Boosters →
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {boosters.slice(0, 4).map((b) => {
                const checked = Boolean(todayBoosters[b.id]);
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => {
                      onToggleBooster?.(dayKey, b.id);
                      if (!checked && data.settings.soundAlerts) playTone(523, 0.14, 0.04);
                    }}
                    className={`p-3 rounded-2xl border text-left transition active:scale-95 ${
                      checked
                        ? 'bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-500/60 text-emerald-800 dark:text-emerald-300'
                        : 'bg-slate-50 dark:bg-[#0D131B] border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[10px] font-mono opacity-75">{b.timing}</span>
                      <span className={`h-4 w-4 rounded flex items-center justify-center ${
                        checked ? 'bg-emerald-600 text-white' : 'border border-slate-300 dark:border-slate-700'
                      }`}>
                        {checked && <Check className="w-3 h-3" />}
                      </span>
                    </div>
                    <p className="mt-1 text-xs font-semibold truncate">{b.title}</p>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className={`${boosters.length > 0 ? 'lg:col-span-5' : 'lg:col-span-12'} rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 space-y-3`}>
          <p className="text-xs font-mono text-amber-600 dark:text-amber-400">
            Bored? Swap Doom-Scroll Now
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onNavigate('gym')}
              className="h-11 px-3 rounded-xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200/80 dark:border-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center justify-center gap-1.5"
            >
              <Dumbbell className="w-3.5 h-3.5 text-emerald-500" /> 10 Squats
            </button>
            <button
              type="button"
              onClick={() => onNavigate('breathing')}
              className="h-11 px-3 rounded-xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200/80 dark:border-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center justify-center gap-1.5"
            >
              <Wind className="w-3.5 h-3.5 text-teal-500" /> 90s Breathe
            </button>
            <button
              type="button"
              onClick={() => onNavigate('focus')}
              className="h-11 px-3 rounded-xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200/80 dark:border-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center justify-center gap-1.5"
            >
              <Zap className="w-3.5 h-3.5 text-amber-500" /> 10m Focus
            </button>
            <button
              type="button"
              onClick={() => (onOpenPanic ? onOpenPanic() : onNavigate('quit'))}
              className="h-11 px-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300/70 dark:border-rose-800 text-xs font-bold text-rose-700 dark:text-rose-300 inline-flex items-center justify-center gap-1.5"
            >
              <ShieldAlert className="w-3.5 h-3.5" /> Panic Reset
            </button>
          </div>
        </div>
      </div>

      {/* Row 4: Brush Teeth & Face Wash (AM/Eve/Night) + Shampoo + Push-Ups Today + Book */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-mono text-sky-600 dark:text-sky-400 inline-flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" /> Brush Teeth & Face Wash · Shampoo {washesWeek}/wk
            </p>
            <button
              type="button"
              onClick={() => onNavigate('meals')}
              className="text-xs font-semibold text-teal-600 dark:text-teal-400 hover:underline whitespace-nowrap shrink-0"
            >
              {shampooDueToday ? 'Shampoo Due Today →' : `Next Shampoo: ${nextShampooDate} →`}
            </button>
          </div>

          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
            {(
              [
                ['brushAm', 'Brush AM'],
                ['brushEve', 'Brush Eve'],
                ['brushNight', 'Brush Night'],
                ['faceWashAm', 'Face AM'],
                ['faceWashEve', 'Face Eve'],
                ['faceWashNight', 'Face Night'],
              ] as Array<[keyof DailyChecklist, string]>
            ).map(([field, label]) => {
              const checked = Boolean(care[field]);
              return (
                <button
                  key={field}
                  type="button"
                  onClick={() => {
                    onToggleCare?.(dayKey, field);
                    if (!checked && data.settings.soundAlerts) playTone(587, 0.12, 0.04);
                  }}
                  className={`min-h-[44px] px-2 rounded-xl border text-[11px] font-semibold flex items-center justify-center gap-1 transition active:scale-95 ${
                    checked
                      ? 'bg-emerald-600 border-emerald-600 text-white'
                      : 'bg-slate-50 dark:bg-[#0D131B] border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-sky-500/50'
                  }`}
                >
                  {checked && <Check className="w-3 h-3 shrink-0" />}
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-5 rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between gap-3">
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => onNavigate('gym')}
              className="text-left rounded-2xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200/70 dark:border-slate-800 p-2.5 hover:border-emerald-500/50 transition"
            >
              <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400">Push-Ups</p>
              <p className="mt-0.5 text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                {workoutSummary.pushToday}
              </p>
              <p className="text-[10px] font-mono text-slate-400 truncate">
                10d ago: {workoutSummary.push10} ({workoutSummary.delta >= 0 ? `+${workoutSummary.delta}` : workoutSummary.delta})
              </p>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('discipline')}
              className="text-left rounded-2xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200/70 dark:border-slate-800 p-2.5 hover:border-teal-500/50 transition"
            >
              <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                <BookOpen className="w-3 h-3 text-sky-500" /> Book
              </p>
              <p className="mt-0.5 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {metrics.pagesRead || 0}p
              </p>
              <p className="text-[10px] text-slate-400 truncate">
                {activeBook ? `${activeBook.currentPage}/${activeBook.totalPages}` : 'Add book'}
              </p>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('discipline')}
              className="text-left rounded-2xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200/70 dark:border-slate-800 p-2.5 hover:border-teal-500/50 transition"
            >
              <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                <Camera className="w-3 h-3 text-teal-500" /> Proofs
              </p>
              <p className="mt-0.5 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {proofCount}
              </p>
              <p className="text-[10px] text-slate-400 truncate">100+ day vault</p>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
