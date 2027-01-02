import React, { useMemo, useState } from 'react';
import { Check, Copy, Dumbbell } from 'lucide-react';
import {
  ActivityHeatmap,
  AreaLineChart,
  BarChart,
  DualLineChart,
  HorizontalBars,
  RadarChart,
} from '../components/Charts';
import { CoreData, HabitCategory } from '../types/core';
const CandleChart = React.lazy(() => import('../components/CandleChart').then((m) => ({ default: m.CandleChart })));
const InsightCards = React.lazy(() => import('../components/v4/InsightCards').then((m) => ({ default: m.InsightCards })));
const StreakStrip12w = React.lazy(() => import('../components/v4/InsightCards').then((m) => ({ default: m.StreakStrip12w })));
const TimeUseTimeline = React.lazy(() => import('../components/v3/TimeUseTimeline').then((m) => ({ default: m.TimeUseTimeline })));
import { addDays, formatShortDate, getLastNDays, isHabitComplete, toDateKey } from '../utils/date';
import { GrowthDashboard } from '../components/v8/GrowthDashboard';

interface ChartsViewProps {
  data: CoreData;
  /** v3: 24-hour time-use strip at the top. */
  showTimeline?: boolean;
}

export const ChartsView: React.FC<ChartsViewProps> = ({ data, showTimeline }) => {
  const [range, setRange] = useState<7 | 14 | 30 | 84>(30);
  const [copied, setCopied] = useState(false);
  const [logScope, setLogScope] = useState<'all' | 'pushups'>('all');
  const todayKey = toDateKey();

  const rangeDays = useMemo(() => getLastNDays(todayKey, range), [todayKey, range]);
  const heatmapDays = useMemo(() => getLastNDays(todayKey, 84), [todayKey]);

  const consistencyPoints = useMemo(() => {
    return rangeDays.map((key) => {
      const log = data.habitLogs[key] || {};
      const done = data.habits.filter((h) => isHabitComplete(h, log[h.id])).length;
      const pct = data.habits.length > 0 ? Math.round((done / data.habits.length) * 100) : 0;
      return {
        label: range <= 14 ? formatShortDate(key).replace(',', '') : formatShortDate(key),
        dateKey: key,
        value: pct,
      };
    });
  }, [rangeDays, range, data.habits, data.habitLogs]);

  const heatmapData = useMemo(() => {
    return heatmapDays.map((key) => {
      const log = data.habitLogs[key] || {};
      const total = data.habits.length;
      const completed = data.habits.filter((h) => isHabitComplete(h, log[h.id])).length;
      return {
        dateKey: key,
        completed,
        total,
        ratio: total > 0 ? completed / total : 0,
      };
    });
  }, [heatmapDays, data.habits, data.habitLogs]);

  const moodLabels = useMemo(
    () => rangeDays.map((k) => formatShortDate(k)),
    [rangeDays]
  );
  const moodValues = useMemo(
    () => rangeDays.map((k) => data.dailyLogs[k]?.mood || 0),
    [rangeDays, data.dailyLogs]
  );
  const energyValues = useMemo(
    () => rangeDays.map((k) => data.dailyLogs[k]?.energy || 0),
    [rangeDays, data.dailyLogs]
  );

  const focusPoints = useMemo(
    () =>
      rangeDays.slice(-14).map((k) => ({
        label: formatShortDate(k).split(' ')[1] || k.slice(-2),
        value: data.dailyLogs[k]?.focusMinutes || 0,
      })),
    [rangeDays, data.dailyLogs]
  );

  const sleepPoints = useMemo(
    () =>
      rangeDays.slice(-14).map((k) => ({
        label: formatShortDate(k).split(' ')[1] || k.slice(-2),
        value: data.dailyLogs[k]?.sleepHours || 0,
      })),
    [rangeDays, data.dailyLogs]
  );

  const isPushUp = (id: string, name: string) => {
    const lowId = id.toLowerCase();
    const lowNm = name.toLowerCase();
    return (
      lowId === 'pushups' ||
      lowId === 'incline_pushups' ||
      lowId === 'decline_pushups' ||
      lowNm.includes('push-up') ||
      lowNm.includes('pushup') ||
      lowNm.includes('push up')
    );
  };

  const pushUpJourney = useMemo(() => {
    const logs = data.workoutLogs || [];
    const last10Days = getLastNDays(todayKey, 10);
    const points = last10Days.map((k) => ({
      label: formatShortDate(k).split(' ')[1] || k.slice(-2),
      value: logs
        .filter((w) => w.date === k && isPushUp(w.exerciseId, w.exerciseName))
        .reduce((s, w) => s + w.amount, 0),
    }));
    const todayPushups = points[points.length - 1]?.value || 0;
    const tenDaysAgoKey = addDays(todayKey, -10);
    const tenDaysAgoPushups = logs
      .filter((w) => w.date === tenDaysAgoKey && isPushUp(w.exerciseId, w.exerciseName))
      .reduce((s, w) => s + w.amount, 0);
    const filteredLogs = logs.filter((w) =>
      logScope === 'pushups' ? isPushUp(w.exerciseId, w.exerciseName) : true
    );
    return {
      points,
      todayPushups,
      tenDaysAgoPushups,
      delta: todayPushups - tenDaysAgoPushups,
      filteredLogs: filteredLogs.slice(0, 30),
    };
  }, [data.workoutLogs, logScope, todayKey]);

  const stats = useMemo(() => {
    const avgConsistency =
      consistencyPoints.length > 0
        ? Math.round(consistencyPoints.reduce((a, b) => a + b.value, 0) / consistencyPoints.length)
        : 0;

    const loggedMoods = moodValues.filter((v) => v > 0);
    const avgMood =
      loggedMoods.length > 0
        ? (loggedMoods.reduce((a, b) => a + b, 0) / loggedMoods.length).toFixed(1)
        : '—';

    const loggedSleep = rangeDays.map((k) => data.dailyLogs[k]?.sleepHours || 0).filter((v) => v > 0);
    const avgSleep =
      loggedSleep.length > 0
        ? (loggedSleep.reduce((a, b) => a + b, 0) / loggedSleep.length).toFixed(1)
        : '—';

    const totalFocusMins = rangeDays.reduce(
      (acc, k) => acc + (data.dailyLogs[k]?.focusMinutes || 0),
      0
    );

    const totalWorkoutMins = rangeDays.reduce(
      (acc, k) => acc + (data.dailyLogs[k]?.workoutMinutes || 0),
      0
    );

    const avgWaterPct =
      rangeDays.length > 0
        ? Math.min(
            100,
            Math.round(
              (rangeDays.reduce((acc, k) => acc + (data.dailyLogs[k]?.waterMl || 0), 0) /
                (rangeDays.length * Math.max(1, data.settings.waterGoalMl))) *
                100
            )
          )
        : 0;

    const cleanDays = consistencyPoints.filter((p) => p.value === 100).length;

    return {
      avgConsistency,
      cleanDays,
      avgMood,
      avgSleep,
      totalFocusHrs: (totalFocusMins / 60).toFixed(1),
      totalWorkoutHrs: (totalWorkoutMins / 60).toFixed(1),
      avgFocusPct: Math.min(
        100,
        Math.round(
          (totalFocusMins / (Math.max(1, rangeDays.length) * Math.max(1, data.settings.focusGoalMinutes))) *
            100
        )
      ),
      avgSleepPct:
        loggedSleep.length > 0
          ? Math.min(
              100,
              Math.round(
                (Number(avgSleep) / Math.max(1, data.settings.sleepGoalHours)) * 100
              )
            )
          : 0,
      avgMoodPct: loggedMoods.length > 0 ? Math.round((Number(avgMood) / 5) * 100) : 0,
      avgWorkoutPct: Math.min(
        100,
        Math.round(
          (totalWorkoutMins / (Math.max(1, rangeDays.length) * Math.max(1, data.settings.workoutGoalMinutes))) *
            100
        )
      ),
      avgWaterPct,
    };
  }, [consistencyPoints, moodValues, rangeDays, data.dailyLogs, data.settings]);

  const categoryBreakdown = useMemo(() => {
    const cats: HabitCategory[] = ['Health', 'Mind', 'Work', 'Growth'];
    return cats
      .map((cat) => {
        const habits = data.habits.filter((h) => h.category === cat);
        if (habits.length === 0) return null;
        let done = 0;
        const possible = habits.length * rangeDays.length;
        for (const k of rangeDays) {
          for (const h of habits) {
            if (isHabitComplete(h, data.habitLogs[k]?.[h.id])) done++;
          }
        }
        return {
          label: cat,
          subtitle: `${habits.length} habit${habits.length > 1 ? 's' : ''}`,
          value: possible > 0 ? (done / possible) * 100 : 0,
        };
      })
      .filter((x): x is { label: HabitCategory; subtitle: string; value: number } => x !== null);
  }, [data.habits, data.habitLogs, rangeDays]);

  const radarMetrics = [
    { label: 'Habits', value: stats.avgConsistency },
    { label: 'Sleep', value: stats.avgSleepPct },
    { label: 'Focus', value: stats.avgFocusPct },
    { label: 'Water', value: stats.avgWaterPct },
    { label: 'Move', value: stats.avgWorkoutPct },
    { label: 'Mood', value: stats.avgMoodPct },
  ];

  const handleCopySummary = async () => {
    const summary = `Core ${range}-Day Report (${data.settings.name}): ${stats.avgConsistency}% habit consistency (${stats.cleanDays} 100% days), ${stats.avgSleep}h avg sleep, ${stats.totalFocusHrs}h focus, ${stats.totalWorkoutHrs}h training, avg mood ${stats.avgMood}/5.`;
    try {
      await navigator.clipboard.writeText(summary);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono text-teal-600 dark:text-teal-400">Insights & Tools</p>
          <h1 className="mt-1 text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
            Charts & Growth
          </h1>
          <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
            Visual trends across habits, mood, sleep, training, and deep focus.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start">
          <button
            type="button"
            onClick={handleCopySummary}
            className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#121820] text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 hover:border-teal-500/60"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy Summary'}
          </button>

          <div className="inline-flex p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/80">
            {([7, 14, 30, 84] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRange(r)}
                className={`px-3 py-1.5 text-xs font-mono font-medium rounded-lg transition-colors ${
                  range === r
                    ? 'bg-white dark:bg-[#121820] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {r === 84 ? '12W' : `${r}D`}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* v8: growth dashboard — trend, 12-week heatmap, records, streaks, goals */}
      <GrowthDashboard data={data} />

      {/* v5: Core Index — trading-style candlestick chart of your day / week / month */}
      <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-4 sm:p-5" aria-label="Core Index candlestick chart">
        <React.Suspense fallback={<div className="sk h-[380px] rounded-2xl" />}>
          <CandleChart data={data} todayKey={toDateKey()} />
        </React.Suspense>
        <p className="mt-3 text-[11px] text-slate-500 dark:text-slate-400">
          Each candle is one day (or week / month): <span className="text-emerald-600 dark:text-emerald-400 font-semibold">open</span> = where the day started,
          <span className="text-emerald-600 dark:text-emerald-400 font-semibold"> high</span> / <span className="text-rose-600 dark:text-rose-400 font-semibold">low</span> = the best and worst points,
          <span className="font-semibold text-slate-700 dark:text-slate-200"> close</span> = where it ended. Bars below are the number of things you logged.
          Candles come from the snapshots Core takes while the app is open; older days show their start-to-end move.
        </p>
      </section>

      {/* v3: 24-hour time-use timeline + focus hours insight */}
      {showTimeline && (
        <React.Suspense fallback={null}>
          <TimeUseTimeline data={data} />
        </React.Suspense>
      )}

      {/* v4: zero-token insight cards + 12-week habit heatmap */}
      <React.Suspense fallback={null}>
        <InsightCards data={data} />
      </React.Suspense>
      <React.Suspense fallback={null}>
        <StreakStrip12w data={data} />
      </React.Suspense>

      {/* Summary metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 sm:gap-4">
        {[
          { label: 'Consistency', value: `${stats.avgConsistency}%`, sub: `Last ${range} days` },
          { label: 'Clean Days', value: `${stats.cleanDays}`, sub: '100% habits' },
          { label: 'Avg Mood', value: `${stats.avgMood}`, sub: 'Out of 5.0' },
          { label: 'Avg Sleep', value: `${stats.avgSleep}h`, sub: `Goal ${data.settings.sleepGoalHours}h` },
          { label: 'Focus Time', value: `${stats.totalFocusHrs}h`, sub: `Total in ${range}d` },
          { label: 'Training', value: `${stats.totalWorkoutHrs}h`, sub: `Total in ${range}d` },
        ].map((item) => (
          <div
            key={item.label}
            className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-4"
          >
            <p className="text-xs text-slate-500 dark:text-slate-400">{item.label}</p>
            <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {item.value}
            </p>
            <p className="mt-0.5 text-xs text-slate-400 dark:text-slate-500">{item.sub}</p>
          </div>
        ))}
      </div>

      {/* Consistency Area Chart */}
      <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
        <div className="mb-3">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Habit Consistency
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Daily completion rate over the selected window
          </p>
        </div>
        <AreaLineChart points={consistencyPoints} max={100} unit="%" gradientId="consistencyGrad" />
      </section>

      {/* Activity Heatmap */}
      <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
        <div className="mb-4">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            12-Week Activity Heatmap
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Daily habit density — darker squares mean higher completion
          </p>
        </div>
        <ActivityHeatmap days={heatmapData} />
      </section>

      {/* 2-col: Mood/Energy + Life Balance Radar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-7 bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <div className="mb-3">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Mood & Energy Trend
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Compare how you feel against your daily energy levels
            </p>
          </div>
          <DualLineChart
            labels={moodLabels}
            seriesA={{ name: 'Mood', color: '#0D9488', values: moodValues }}
            seriesB={{ name: 'Energy', color: '#F59E0B', values: energyValues }}
          />
        </section>

        <section className="lg:col-span-5 bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Life Balance
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Calculated from your logged averages vs. personal goals
            </p>
          </div>
          <div className="my-2">
            <RadarChart metrics={radarMetrics} />
          </div>
        </section>
      </div>

      {/* 2-col: Focus Bars + Sleep Bars */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Focus Minutes
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-2">
            Recent 14 days vs. {data.settings.focusGoalMinutes} min goal
          </p>
          <BarChart
            points={focusPoints}
            goal={data.settings.focusGoalMinutes}
            unit="m"
            colorClass="fill-amber-500 dark:fill-amber-400"
          />
        </section>

        <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Sleep Duration
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-2">
            Recent 14 days vs. {data.settings.sleepGoalHours}h goal
          </p>
          <BarChart
            points={sleepPoints}
            goal={data.settings.sleepGoalHours}
            unit="h"
            colorClass="fill-sky-600 dark:fill-sky-400"
          />
        </section>
      </div>

      {/* 10-Day Push-Up Progression & 100-Day Workout Archive */}
      <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white inline-flex items-center gap-2">
              <Dumbbell className="w-4 h-4 text-teal-500" />
              Push-Ups & Exercise Journey (10–100 Days)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Today: <strong className="font-mono text-emerald-600 dark:text-emerald-400">{pushUpJourney.todayPushups}</strong> push-ups · 10 days ago:{' '}
              <strong className="font-mono text-slate-800 dark:text-slate-100">{pushUpJourney.tenDaysAgoPushups}</strong> ({pushUpJourney.delta >= 0 ? `+${pushUpJourney.delta}` : pushUpJourney.delta})
            </p>
          </div>
          <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
            {(['all', 'pushups'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setLogScope(m)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold ${
                  logScope === m
                    ? 'bg-white dark:bg-[#121820] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {m === 'all' ? 'All Moves' : 'Push-Ups'}
              </button>
            ))}
          </div>
        </div>

        <BarChart
          points={pushUpJourney.points}
          goal={Math.max(40, pushUpJourney.tenDaysAgoPushups || 40)}
          unit="r"
          colorClass="fill-emerald-500 dark:fill-emerald-400"
        />

        {pushUpJourney.filteredLogs.length > 0 && (
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 max-h-60 overflow-y-auto">
            {pushUpJourney.filteredLogs.map((w) => (
              <div key={w.id} className="py-2 flex items-center justify-between text-xs gap-2">
                <div className="min-w-0">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">{w.exerciseName}</span>
                  <span className="text-slate-400 font-mono"> · {w.date} · {w.category}</span>
                </div>
                <span className="font-mono font-bold tabular-nums text-teal-600 dark:text-teal-400 shrink-0">
                  {w.amount} {w.unit}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Category breakdown */}
      {categoryBreakdown.length > 0 && (
        <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <div className="mb-4">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Habit Completion by Category
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              See which life areas are strongest right now
            </p>
          </div>
          <HorizontalBars items={categoryBreakdown} />
        </section>
      )}
    </div>
  );
};
