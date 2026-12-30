import React, { useMemo, useState } from 'react';
import {
  ActivityHeatmap,
  AreaLineChart,
  BarChart,
  DualLineChart,
  HorizontalBars,
  RadarChart,
} from '../components/Charts';
import { CoreData, HabitCategory } from '../types/core';
import { formatShortDate, getLastNDays, isHabitComplete, toDateKey } from '../utils/date';

interface ChartsViewProps {
  data: CoreData;
}

export const ChartsView: React.FC<ChartsViewProps> = ({ data }) => {
  const [range, setRange] = useState<7 | 14 | 30 | 84>(30);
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

    return {
      avgConsistency,
      avgMood,
      avgSleep,
      totalFocusHrs: (totalFocusMins / 60).toFixed(1),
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

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Charts & Growth
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Visual trends across habits, mood, sleep, and deep focus
          </p>
        </div>

        <div className="inline-flex p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/80 self-start">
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

      {/* Summary metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {[
          { label: 'Consistency', value: `${stats.avgConsistency}%`, sub: `Last ${range} days` },
          { label: 'Avg Mood', value: `${stats.avgMood}`, sub: 'Out of 5.0' },
          { label: 'Avg Sleep', value: `${stats.avgSleep}h`, sub: `Goal ${data.settings.sleepGoalHours}h` },
          { label: 'Focus Time', value: `${stats.totalFocusHrs}h`, sub: `Total in ${range}d` },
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
