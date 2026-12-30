import React, { useEffect, useMemo, useState } from 'react';
import {
  AlarmClock,
  AlertCircle,
  ArrowRight,
  BarChart3,
  BatteryCharging,
  BatteryLow,
  Bell,
  BookOpen,
  Check,
  CheckSquare,
  CloudSun,
  Droplets,
  Dumbbell,
  Flag,
  Flame,
  Hash,
  Mic,
  Moon,
  Newspaper,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Timer,
  Utensils,
  Volume2,
  Wind,
} from 'lucide-react';
import { BarChart, MiniRing } from '../components/Charts';
import { getDailyStoicQuote, getRandomStoicQuote } from '../data/stoic';
import { BatteryState } from '../hooks/useBattery';
import { WeatherState } from '../hooks/useWeather';
import { CoreData, DailyMetrics, Habit, NavTab } from '../types/core';
import {
  addDays,
  emptyDailyMetrics,
  formatDurationHm,
  formatFullDate,
  formatHHMM12h,
  formatWeekdayShort,
  getGreeting,
  getHabitStreak,
  getLastNDays,
  getMoodLabel,
  isHabitComplete,
  isWithinSleepWindow,
  minutesUntilHHMM,
  splitTime12h,
  toDateKey,
} from '../utils/date';

interface NewsItem {
  title: string;
  category: string;
}

const NEWS_CACHE_KEY = 'core_top_news_v1';
const NEWS_TTL_MS = 60 * 60 * 1000;

interface TodayViewProps {
  data: CoreData;
  selectedDate: string;
  battery: BatteryState;
  weather: WeatherState;
  speakingStoic: boolean;
  onSelectDate: (key: string) => void;
  onToggleHabit: (dateKey: string, habit: Habit) => void;
  onSetHabitValue: (dateKey: string, habitId: string, value: number) => void;
  onAddWater: (dateKey: string, amountMl: number) => void;
  onUpdateDaily: (dateKey: string, patch: Partial<DailyMetrics>) => void;
  onToggleTask: (id: string) => void;
  onQuickAddTask: (title: string) => void;
  onAddJournalNote: (note: string) => void;
  onNavigate: (tab: NavTab) => void;
  onSpeakBriefing: (customText?: string) => void;
  onRequestStoicAI: () => Promise<string | null>;
  onTestCheckIn: () => void;
}

export const TodayView: React.FC<TodayViewProps> = ({
  data,
  selectedDate,
  battery,
  weather,
  speakingStoic,
  onSelectDate,
  onToggleHabit,
  onSetHabitValue,
  onAddWater,
  onUpdateDaily,
  onToggleTask,
  onQuickAddTask,
  onAddJournalNote,
  onNavigate,
  onSpeakBriefing,
  onRequestStoicAI,
  onTestCheckIn,
}) => {
  const [quickTask, setQuickTask] = useState('');
  const [quickIdea, setQuickIdea] = useState('');
  const [ideaSaved, setIdeaSaved] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [quote, setQuote] = useState(() => getDailyStoicQuote());
  const [loadingAIQuote, setLoadingAIQuote] = useState(false);
  const [news, setNews] = useState<NewsItem[]>(() => {
    try {
      const raw = localStorage.getItem(NEWS_CACHE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as { items?: NewsItem[]; savedAt?: number };
      if (parsed.savedAt && Date.now() - parsed.savedAt < NEWS_TTL_MS && Array.isArray(parsed.items)) {
        return parsed.items;
      }
      return [];
    } catch {
      return [];
    }
  });
  const [loadingNews, setLoadingNews] = useState(false);
  const [newsError, setNewsError] = useState<string | null>(null);

  const loadNews = async () => {
    setLoadingNews(true);
    setNewsError(null);
    try {
      const res = await fetch('/api/news', { method: 'POST' });
      const json = (await res.json()) as { items?: NewsItem[]; error?: string };
      if (!res.ok) throw new Error(json.error || 'Could not load headlines.');
      const items = Array.isArray(json.items) ? json.items : [];
      setNews(items);
      localStorage.setItem(NEWS_CACHE_KEY, JSON.stringify({ items, savedAt: Date.now() }));
    } catch (err) {
      setNewsError(err instanceof Error ? err.message : 'Headlines unavailable right now.');
    } finally {
      setLoadingNews(false);
    }
  };

  const todayKey = toDateKey();
  const yesterdayKey = addDays(todayKey, -1);
  const weekDays = useMemo(() => getLastNDays(todayKey, 7), [todayKey]);

  const yesterdayMissed = useMemo(() => {
    const yLog = data.habitLogs[yesterdayKey] || {};
    const missedHabits = data.habits.filter((h) => !isHabitComplete(h, yLog[h.id]));
    const missedTasks = data.tasks.filter((t) => !t.completed && t.dueDate === yesterdayKey);
    const yWater = data.dailyLogs[yesterdayKey]?.waterMl || 0;
    const waterShort = yWater > 0 && yWater < data.settings.waterGoalMl;
    return { missedHabits, missedTasks, yWater, waterShort };
  }, [data.dailyLogs, data.habitLogs, data.habits, data.settings.waterGoalMl, data.tasks, yesterdayKey]);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const clock = splitTime12h(now);
  const inSleep = isWithinSleepWindow(now, data.settings.bedTime, data.settings.wakeTime);
  const minsToBed = minutesUntilHHMM(now, data.settings.bedTime);
  const minsToWake = minutesUntilHHMM(now, data.settings.wakeTime);

  const nextReminder = useMemo(() => {
    const active = data.reminders.filter((r) => r.enabled);
    if (active.length === 0) return null;
    const sorted = active
      .map((r) => ({ r, diff: minutesUntilHHMM(now, r.time) }))
      .sort((a, b) => a.diff - b.diff);
    return sorted[0];
  }, [data.reminders, now]);

  const metrics = data.dailyLogs[selectedDate] || emptyDailyMetrics();
  const dayHabitLog = data.habitLogs[selectedDate] || {};
  const habitsCompleted = data.habits.filter((h) => isHabitComplete(h, dayHabitLog[h.id])).length;
  const tasksForToday = data.tasks.filter(
    (t) => t.dueDate === selectedDate || (!t.completed && t.dueDate <= selectedDate)
  );
  const tasksCompleted = tasksForToday.filter((t) => t.completed).length;

  // Overall Discipline Score (0–100)
  const disciplineScore = useMemo(() => {
    const habitRatio = data.habits.length > 0 ? habitsCompleted / data.habits.length : 0.5;
    const waterRatio = Math.min(1, metrics.waterMl / Math.max(1, data.settings.waterGoalMl));
    const focusRatio = Math.min(1, metrics.focusMinutes / Math.max(1, data.settings.focusGoalMinutes));
    const workoutRatio = Math.min(1, metrics.workoutMinutes / Math.max(1, data.settings.workoutGoalMinutes));
    const taskRatio = tasksForToday.length > 0 ? tasksCompleted / tasksForToday.length : 0.5;
    const sleepRatio = Math.min(1, metrics.sleepHours / Math.max(1, data.settings.sleepGoalHours));
    return Math.round(
      (habitRatio * 0.28 +
        waterRatio * 0.16 +
        workoutRatio * 0.16 +
        focusRatio * 0.16 +
        taskRatio * 0.14 +
        sleepRatio * 0.1) *
        100
    );
  }, [data.habits.length, data.settings.focusGoalMinutes, data.settings.sleepGoalHours, data.settings.waterGoalMl, data.settings.workoutGoalMinutes, habitsCompleted, metrics.focusMinutes, metrics.sleepHours, metrics.waterMl, metrics.workoutMinutes, tasksCompleted, tasksForToday.length]);

  const momentumPoints = useMemo(() => {
    return weekDays.map((key) => {
      const log = data.habitLogs[key] || {};
      const done = data.habits.filter((h) => isHabitComplete(h, log[h.id])).length;
      const pct = data.habits.length > 0 ? Math.round((done / data.habits.length) * 100) : 0;
      return { label: formatWeekdayShort(key), dateKey: key, value: pct };
    });
  }, [weekDays, data.habits, data.habitLogs]);

  const handleQuickAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = quickTask.trim();
    if (!trimmed) return;
    onQuickAddTask(trimmed);
    setQuickTask('');
  };

  const handleAIQuote = async () => {
    setLoadingAIQuote(true);
    try {
      const aiText = await onRequestStoicAI();
      if (aiText) {
        setQuote({ text: aiText, author: 'Core AI Mentor', theme: 'Discipline' });
      } else {
        setQuote(getRandomStoicQuote(quote.text));
      }
    } finally {
      setLoadingAIQuote(false);
    }
  };

  const moduleTiles: Array<{
    id: NavTab;
    label: string;
    stat: string;
    icon: typeof Droplets;
    accent: string;
  }> = [
    {
      id: 'water',
      label: 'Water',
      stat: `${(metrics.waterMl / 1000).toFixed(1)} / ${(data.settings.waterGoalMl / 1000).toFixed(1)} L`,
      icon: Droplets,
      accent: 'text-sky-500',
    },
    {
      id: 'breathing',
      label: 'Breathing',
      stat: '4 calm paces',
      icon: Wind,
      accent: 'text-teal-500',
    },
    {
      id: 'meals',
      label: 'Meals & Care',
      stat: `${(data.meals || []).filter((m) => m.date === selectedDate).length} logged · care`,
      icon: Utensils,
      accent: 'text-amber-500',
    },
    {
      id: 'gym',
      label: 'Train & Flows',
      stat: `${metrics.workoutMinutes}m · 19 guides`,
      icon: Dumbbell,
      accent: 'text-emerald-500',
    },
    {
      id: 'sleep',
      label: 'Sleep & Alarm',
      stat: formatHHMM12h(data.settings.wakeTime),
      icon: Moon,
      accent: 'text-indigo-500',
    },
    {
      id: 'reminders',
      label: 'Reminders',
      stat: `${data.reminders.filter((r) => r.enabled).length} active`,
      icon: Bell,
      accent: 'text-violet-500',
    },
    {
      id: 'timers',
      label: 'Timers & HIIT',
      stat: 'Intervals · Laps',
      icon: Timer,
      accent: 'text-amber-500',
    },
    {
      id: 'habits',
      label: 'Habits',
      stat: `${habitsCompleted}/${data.habits.length} done`,
      icon: Flame,
      accent: 'text-orange-500',
    },
    {
      id: 'counters',
      label: 'Counters',
      stat: `${data.counters.length} trackers`,
      icon: Hash,
      accent: 'text-cyan-500',
    },
    {
      id: 'tasks',
      label: 'To-Do Tasks',
      stat: `${tasksForToday.length - tasksCompleted} open`,
      icon: CheckSquare,
      accent: 'text-slate-700 dark:text-slate-200',
    },
    {
      id: 'goals',
      label: 'Life Goals',
      stat: `${data.goals.length} targets`,
      icon: Flag,
      accent: 'text-rose-500',
    },
    {
      id: 'journal',
      label: 'Journal',
      stat: `${data.journal.length} entries`,
      icon: BookOpen,
      accent: 'text-sky-600 dark:text-sky-400',
    },
    {
      id: 'charts',
      label: 'Charts',
      stat: 'Trends & Maps',
      icon: BarChart3,
      accent: 'text-teal-600 dark:text-teal-400',
    },
  ];

  return (
    <div className="space-y-8">
      {/* 1. HERO COMMAND DECK — 12-Hour Clock, Status & Primary Controls */}
      <section className="rounded-[2rem] bg-gradient-to-br from-slate-900 via-[#111927] to-[#0D1A21] dark:from-[#0F1724] dark:via-[#0D1420] dark:to-[#0A191B] text-white p-6 sm:p-8 lg:p-9 shadow-xl border border-slate-800/80 space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono text-slate-300">
              <span>{getGreeting()}, {data.settings.name}</span>
              <span>·</span>
              <span>{formatFullDate(selectedDate)}</span>
              {weather.tempC !== null && (
                <>
                  <span>·</span>
                  <button
                    type="button"
                    onClick={weather.refresh}
                    className="inline-flex items-center gap-1 text-sky-300 hover:text-sky-200"
                    title="Refresh live weather"
                  >
                    <CloudSun className="w-3.5 h-3.5" />
                    {weather.tempC}°C · {weather.condition}
                  </button>
                </>
              )}
              {battery.supported && battery.level !== null && (
                <>
                  <span>·</span>
                  <span
                    className={`inline-flex items-center gap-1 ${
                      battery.low ? 'text-rose-400 font-semibold' : 'text-emerald-300'
                    }`}
                  >
                    {battery.charging ? (
                      <BatteryCharging className="w-3.5 h-3.5" />
                    ) : battery.low ? (
                      <BatteryLow className="w-3.5 h-3.5" />
                    ) : null}
                    {battery.level}%
                  </span>
                </>
              )}
            </div>

            <div className="flex items-baseline gap-2 font-mono tabular-nums">
              <span className="text-5xl sm:text-6xl font-bold tracking-tight text-white leading-none">
                {clock.time}
              </span>
              <span className="text-xl sm:text-2xl font-semibold text-teal-400">{clock.period}</span>
              <span className="text-sm text-slate-400 ml-0.5">:{clock.seconds}</span>
            </div>

            <p className="text-xs sm:text-sm text-slate-300/90 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1.5">
                <AlarmClock className="w-3.5 h-3.5 text-amber-400" />
                {data.settings.alarmEnabled
                  ? `Alarm ${formatHHMM12h(data.settings.wakeTime)} (${formatDurationHm(minsToWake)})`
                  : 'Alarm off'}
              </span>
              <span>·</span>
              <span className="inline-flex items-center gap-1.5">
                <Moon className="w-3.5 h-3.5 text-indigo-300" />
                {inSleep
                  ? 'Sleep window active'
                  : `Bedtime ${formatHHMM12h(data.settings.bedTime)} (${formatDurationHm(minsToBed)})`}
              </span>
            </p>
          </div>

          {/* Primary One-Tap Command Buttons */}
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2.5 lg:justify-end">
            <button
              type="button"
              onClick={() => onNavigate('ai')}
              className="h-12 px-5 rounded-2xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-semibold text-xs sm:text-sm inline-flex items-center justify-center gap-2 active:scale-95 transition whitespace-nowrap"
            >
              <Mic className="w-4 h-4" />
              Talk to AI
            </button>
            <button
              type="button"
              disabled={speakingStoic}
              onClick={() => onSpeakBriefing()}
              className="h-12 px-4 rounded-2xl bg-white/10 hover:bg-white/15 border border-white/15 text-white font-medium text-xs sm:text-sm inline-flex items-center justify-center gap-2 active:scale-95 transition whitespace-nowrap disabled:opacity-60"
            >
              <Volume2 className="w-4 h-4 text-teal-300" />
              {speakingStoic ? 'Speaking…' : 'Speak Time'}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('sleep')}
              className="h-12 px-4 rounded-2xl bg-white/10 hover:bg-white/15 border border-white/15 text-white font-medium text-xs sm:text-sm inline-flex items-center justify-center gap-2 active:scale-95 transition whitespace-nowrap"
            >
              <Moon className="w-4 h-4 text-indigo-300" />
              Sleep & Alarm
            </button>
            <button
              type="button"
              onClick={onTestCheckIn}
              className="h-12 px-4 rounded-2xl bg-white/10 hover:bg-white/15 border border-white/15 text-white font-medium text-xs sm:text-sm inline-flex items-center justify-center gap-2 active:scale-95 transition whitespace-nowrap"
            >
              <ShieldCheck className="w-4 h-4 text-amber-300" />
              Check-In
            </button>
          </div>
        </div>

        {/* Bottom 7-Day Selector inside Command Deck */}
        <div className="pt-4 border-t border-white/10 flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {weekDays.map((key) => {
              const active = key === selectedDate;
              const isToday = key === todayKey;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onSelectDate(key)}
                  className={`px-3 py-2 rounded-xl text-xs font-mono transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-teal-500 text-slate-950 font-bold'
                      : 'bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  {isToday ? 'Today' : formatWeekdayShort(key)}
                </button>
              );
            })}
          </div>

          {nextReminder && (
            <button
              type="button"
              onClick={() => onNavigate('reminders')}
              className="text-xs font-mono text-slate-300 hover:text-teal-300 inline-flex items-center gap-1.5"
            >
              <Bell className="w-3.5 h-3.5 text-teal-400" />
              Next: {formatHHMM12h(nextReminder.r.time)} · {nextReminder.r.title}
            </button>
          )}
        </div>
      </section>

      {/* 1A. FUTURISTIC 3 CORE PILLARS (Exercise, Water, Breathing) */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {/* Pillar 1: Training */}
        <div className="rounded-3xl bg-white dark:bg-[#0F1722] border border-emerald-200/80 dark:border-emerald-500/25 p-5 shadow-sm flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[10px] font-mono uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                Pillar 1 · Move
              </p>
              <h2 className="mt-0.5 text-lg font-bold text-slate-900 dark:text-white">
                {metrics.workoutMinutes} / {data.settings.workoutGoalMinutes} min
              </h2>
            </div>
            <span className="h-10 w-10 rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <Dumbbell className="w-5 h-5" />
            </span>
          </div>
          <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400 transition-all duration-500"
              style={{
                width: `${Math.min(100, Math.round((metrics.workoutMinutes / Math.max(1, data.settings.workoutGoalMinutes)) * 100))}%`,
              }}
            />
          </div>
          <button
            type="button"
            onClick={() => onNavigate('gym')}
            className="h-10 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 active:scale-95 transition"
          >
            Start Voice Coach <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Pillar 2: Hydration */}
        <div className="rounded-3xl bg-white dark:bg-[#0F1722] border border-sky-200/80 dark:border-sky-500/25 p-5 shadow-sm flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[10px] font-mono uppercase tracking-wider text-sky-600 dark:text-sky-400">
                Pillar 2 · Hydrate
              </p>
              <h2 className="mt-0.5 text-lg font-bold text-slate-900 dark:text-white">
                {(metrics.waterMl / 1000).toFixed(2)} / {(data.settings.waterGoalMl / 1000).toFixed(1)} L
              </h2>
            </div>
            <span className="h-10 w-10 rounded-2xl bg-sky-500/15 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
              <Droplets className="w-5 h-5" />
            </span>
          </div>
          <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-sky-500 to-cyan-400 transition-all duration-500"
              style={{
                width: `${Math.min(100, Math.round((metrics.waterMl / Math.max(1, data.settings.waterGoalMl)) * 100))}%`,
              }}
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onAddWater(selectedDate, 250)}
              className="h-10 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-mono font-bold active:scale-95 transition"
            >
              +250 ml
            </button>
            <button
              type="button"
              onClick={() => onNavigate('water')}
              className="h-10 rounded-xl border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 text-xs font-semibold hover:bg-sky-50 dark:hover:bg-sky-950/30"
            >
              Open Vessel
            </button>
          </div>
        </div>

        {/* Pillar 3: Guided Breathing */}
        <div className="rounded-3xl bg-white dark:bg-[#0F1722] border border-cyan-200/80 dark:border-cyan-500/25 p-5 shadow-sm flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[10px] font-mono uppercase tracking-wider text-teal-600 dark:text-teal-400">
                Pillar 3 · Calm
              </p>
              <h2 className="mt-0.5 text-lg font-bold text-slate-900 dark:text-white">
                Guided Breathing
              </h2>
            </div>
            <span className="h-10 w-10 rounded-2xl bg-teal-500/15 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
              <Wind className="w-5 h-5" />
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-snug">
            Box 4-4-4-4, 4-7-8 sleep breath, or calm reset in 2 minutes.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('breathing')}
            className="h-10 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 active:scale-95 transition"
          >
            Start Breathing <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </section>

      {/* 1B. YESTERDAY CATCH-UP + LIVE IMPORTANT HEADLINES */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <section className="lg:col-span-7 rounded-3xl bg-amber-50/80 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-800/50 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
            <div className="space-y-1">
              <p className="text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                Yesterday Catch-Up
              </p>
              {yesterdayMissed.missedHabits.length === 0 &&
              yesterdayMissed.missedTasks.length === 0 &&
              !yesterdayMissed.waterShort ? (
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  Clean sheet yesterday — keep the streak ruthless today.
                </p>
              ) : (
                <p className="text-sm text-slate-700 dark:text-slate-200 leading-snug">
                  Missed yesterday:{' '}
                  <strong className="font-semibold">
                    {[
                      yesterdayMissed.missedHabits.length > 0
                        ? `${yesterdayMissed.missedHabits.length} habit${yesterdayMissed.missedHabits.length > 1 ? 's' : ''}`
                        : null,
                      yesterdayMissed.missedTasks.length > 0
                        ? `${yesterdayMissed.missedTasks.length} task${yesterdayMissed.missedTasks.length > 1 ? 's' : ''}`
                        : null,
                      yesterdayMissed.waterShort
                        ? `water (${yesterdayMissed.yWater}/${data.settings.waterGoalMl}ml)`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </strong>
                  . Make today stronger.
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('ai')}
            className="shrink-0 h-10 px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <Mic className="w-3.5 h-3.5" />
            Coach Me
          </button>
        </section>

        <section className="lg:col-span-5 rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Newspaper className="w-4 h-4 text-teal-600 dark:text-teal-400" />
              <span className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                Top 3 Important News
              </span>
            </div>
            <button
              type="button"
              onClick={loadNews}
              disabled={loadingNews}
              className="text-[11px] font-semibold text-teal-600 dark:text-teal-400 hover:underline inline-flex items-center gap-1 disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${loadingNews ? 'animate-spin' : ''}`} />
              {news.length === 0 ? 'Load' : 'Refresh'}
            </button>
          </div>
          {newsError ? (
            <p className="text-xs text-rose-500">{newsError}</p>
          ) : news.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Tap <strong>Load</strong> to fetch today’s 3 most important global headlines only (zero noise).
            </p>
          ) : (
            <ul className="space-y-1.5">
              {news.map((item, idx) => (
                <li key={idx} className="text-xs text-slate-700 dark:text-slate-200 flex gap-2 leading-snug">
                  <span className="font-mono text-[10px] font-bold uppercase text-teal-600 dark:text-teal-400 shrink-0 mt-0.5">
                    {item.category}
                  </span>
                  <span>{item.title}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* 2. DISCIPLINE SCORE + STOIC PHILOSOPHY VOICE CARD */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-5 bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 flex items-center gap-6">
          <div className="relative shrink-0">
            <MiniRing
              value={disciplineScore}
              max={100}
              size={112}
              strokeWidth={10}
              colorClass="stroke-teal-600 dark:stroke-teal-400"
            />
            <div className="absolute inset-0 flex flex-col items-center justify-center font-mono">
              <span className="text-3xl font-bold text-slate-900 dark:text-white leading-none">
                {disciplineScore}
              </span>
              <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-1">/ 100</span>
            </div>
          </div>

          <div className="space-y-2 min-w-0">
            <p className="text-xs font-mono text-teal-600 dark:text-teal-400">Daily Discipline</p>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">
              {disciplineScore >= 80
                ? 'Locked In'
                : disciplineScore >= 55
                ? 'Building Momentum'
                : 'Reset & Execute'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Combines habits ({habitsCompleted}/{data.habits.length}), water, training, focus, tasks, and sleep.
            </p>
          </div>
        </section>

        <section className="lg:col-span-7 bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                Stoic Philosophy · {quote.theme}
              </p>
              <blockquote className="mt-2 text-base sm:text-lg font-medium text-slate-900 dark:text-white leading-snug">
                “{quote.text}”
              </blockquote>
              <p className="mt-1.5 text-xs font-mono text-teal-700 dark:text-teal-300">
                — {quote.author}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              disabled={speakingStoic}
              onClick={() => onSpeakBriefing(`${quote.text} — ${quote.author}.`)}
              className="h-9 px-4 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 active:scale-95 transition disabled:opacity-60"
            >
              <Volume2 className="w-3.5 h-3.5" />
              {speakingStoic ? 'Speaking…' : 'Hear Voice'}
            </button>
            <button
              type="button"
              disabled={loadingAIQuote}
              onClick={handleAIQuote}
              className="h-9 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 hover:border-teal-500/50 disabled:opacity-60"
            >
              <Sparkles className="w-3.5 h-3.5 text-teal-500" />
              {loadingAIQuote ? 'Generating…' : 'AI Discipline Drop'}
            </button>
            <button
              type="button"
              onClick={() => setQuote(getRandomStoicQuote(quote.text))}
              className="h-9 px-3 rounded-xl text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-1"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Next
            </button>
          </div>
        </section>
      </div>

      {/* 3. FULL MODULAR QUICK-ACCESS GRID (12 Spacious Tiles) */}
      <section className="space-y-4">
        <div className="flex items-baseline justify-between">
          <h2 className="text-xl font-bold text-slate-900 dark:text-white">Quick Access</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Jump straight into any tool
          </p>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
          {moduleTiles.map((tile) => {
            const Icon = tile.icon;
            return (
              <button
                key={tile.id}
                type="button"
                onClick={() => onNavigate(tile.id)}
                className="text-left p-4 sm:p-5 rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 hover:border-teal-500/60 hover:-translate-y-0.5 active:scale-[0.98] transition-all flex items-center gap-3.5"
              >
                <div className="h-11 w-11 rounded-2xl bg-slate-100 dark:bg-slate-800/80 flex items-center justify-center shrink-0">
                  <Icon className={`w-5 h-5 ${tile.accent}`} />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {tile.label}
                  </p>
                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {tile.stat}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 4. DAILY EXECUTION SPLIT */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Non-Negotiable Habits + Quick Water Bar */}
        <section className="lg:col-span-7 bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Daily Non-Negotiables
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                {habitsCompleted}/{data.habits.length} completed today
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('habits')}
              className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline"
            >
              All Habits <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-2 flex-wrap p-3 rounded-2xl bg-sky-50/70 dark:bg-sky-950/25 border border-sky-200/70 dark:border-sky-800/40">
            <Droplets className="w-4 h-4 text-sky-500 shrink-0 ml-1" />
            <span className="text-xs font-mono font-semibold text-sky-800 dark:text-sky-200 mr-auto">
              {metrics.waterMl} / {data.settings.waterGoalMl} ml
            </span>
            {[250, 500].map((amt) => (
              <button
                key={amt}
                type="button"
                onClick={() => onAddWater(selectedDate, amt)}
                className="px-3 h-8 rounded-xl bg-sky-600 text-white text-xs font-mono font-semibold hover:bg-sky-700 active:scale-95 transition"
              >
                +{amt}ml
              </button>
            ))}
          </div>

          {data.habits.length === 0 ? (
            <p className="py-6 text-sm text-center text-slate-500 dark:text-slate-400">
              No habits yet. Add your first daily promise from the Habits page.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {data.habits.map((habit) => {
                const value = dayHabitLog[habit.id] || 0;
                const done = isHabitComplete(habit, value);
                const streak = getHabitStreak(habit, data.habitLogs, todayKey);
                return (
                  <li key={habit.id} className="flex items-center justify-between gap-3 py-3">
                    <button
                      type="button"
                      onClick={() => onToggleHabit(selectedDate, habit)}
                      className="flex items-center gap-3.5 flex-1 min-w-0 text-left min-h-[44px]"
                    >
                      <span
                        className={`h-6 w-6 rounded-lg border flex items-center justify-center shrink-0 transition-colors ${
                          done
                            ? 'bg-teal-600 border-teal-600 text-white dark:bg-teal-500 dark:border-teal-500 dark:text-slate-950'
                            : 'border-slate-300 dark:border-slate-600'
                        }`}
                      >
                        {done && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
                      </span>
                      <div className="min-w-0">
                        <p
                          className={`text-sm font-medium truncate ${
                            done
                              ? 'text-slate-400 dark:text-slate-500 line-through'
                              : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {habit.title}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          {habit.category} · {streak.current}d streak
                          {habit.type === 'target' ? ` · ${value}/${habit.target} ${habit.unit}` : ''}
                        </p>
                      </div>
                    </button>

                    {habit.type === 'target' && (
                      <button
                        type="button"
                        onClick={() =>
                          onSetHabitValue(
                            selectedDate,
                            habit.id,
                            value + Math.max(1, Math.round(habit.target / 4))
                          )
                        }
                        className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-mono font-medium hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
                      >
                        +{Math.max(1, Math.round(habit.target / 4))}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Right: Quick Tasks + Upcoming Reminders + Mood Pulse */}
        <div className="lg:col-span-5 space-y-6">
          <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">Priority Tasks</h2>
              <button
                type="button"
                onClick={() => onNavigate('tasks')}
                className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline"
              >
                All tasks
              </button>
            </div>

            <form onSubmit={handleQuickAdd} className="flex items-center gap-2">
              <input
                type="text"
                value={quickTask}
                onChange={(e) => setQuickTask(e.target.value)}
                placeholder="Add a priority task..."
                className="flex-1 min-w-0 h-11 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131B] text-sm"
              />
              <button
                type="submit"
                aria-label="Add task"
                className="h-11 w-11 rounded-2xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 flex items-center justify-center shrink-0"
              >
                <Plus className="w-4 h-4" />
              </button>
            </form>

            <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {tasksForToday.slice(0, 4).map((task) => (
                <li key={task.id}>
                  <button
                    type="button"
                    onClick={() => onToggleTask(task.id)}
                    className="w-full py-2.5 flex items-center gap-3 text-left min-h-[42px]"
                  >
                    <span
                      className={`h-5 w-5 rounded-full border flex items-center justify-center shrink-0 ${
                        task.completed
                          ? 'bg-slate-900 border-slate-900 text-white dark:bg-teal-500 dark:border-teal-500 dark:text-slate-950'
                          : 'border-slate-300 dark:border-slate-600'
                      }`}
                    >
                      {task.completed && <Check className="w-3 h-3 stroke-[2.5]" />}
                    </span>
                    <span
                      className={`text-sm flex-1 min-w-0 truncate ${
                        task.completed ? 'line-through text-slate-400' : 'text-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {task.title}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>

          {/* Quick Journal Note / Idea Saver */}
          <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 dark:text-white inline-flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-sky-500" />
                Quick Journal / Idea
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('journal')}
                className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline"
              >
                All notes
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const trimmed = quickIdea.trim();
                if (!trimmed) return;
                onAddJournalNote(trimmed);
                setQuickIdea('');
                setIdeaSaved(true);
                window.setTimeout(() => setIdeaSaved(false), 2000);
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={quickIdea}
                onChange={(e) => setQuickIdea(e.target.value)}
                placeholder="Write a quick note, idea, or lesson..."
                className="flex-1 min-w-0 h-11 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131B] text-sm"
              />
              <button
                type="submit"
                aria-label="Save note"
                className="h-11 px-4 rounded-2xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shrink-0"
              >
                {ideaSaved ? 'Saved' : 'Save'}
              </button>
            </form>
          </section>

          {/* Daily Goals Snapshot */}
          <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 dark:text-white inline-flex items-center gap-2">
                <Flag className="w-4 h-4 text-rose-500" />
                Active Goals
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('goals')}
                className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline"
              >
                Manage
              </button>
            </div>
            {data.goals.length === 0 ? (
              <p className="text-xs text-slate-500">Add your first life goal to track progress here.</p>
            ) : (
              <div className="space-y-3">
                {data.goals.slice(0, 3).map((g) => {
                  const pct = Math.min(100, Math.round((g.current / Math.max(1, g.target)) * 100));
                  return (
                    <div key={g.id} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                          {g.title}
                        </span>
                        <span className="font-mono text-teal-600 dark:text-teal-400 shrink-0">
                          {pct}%
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-teal-500 to-emerald-400"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">Mood & Energy</h2>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {getMoodLabel(metrics.mood)}
              </span>
            </div>
            <div className="space-y-3">
              <div className="grid grid-cols-5 gap-1.5">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={`m-${n}`}
                    type="button"
                    onClick={() => onUpdateDaily(selectedDate, { mood: n })}
                    className={`h-10 rounded-xl text-sm font-mono font-semibold ${
                      metrics.mood === n
                        ? 'bg-teal-600 text-white dark:bg-teal-500 dark:text-slate-950'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={`e-${n}`}
                    type="button"
                    onClick={() => onUpdateDaily(selectedDate, { energy: n })}
                    className={`h-10 rounded-xl text-sm font-mono font-semibold ${
                      metrics.energy === n
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* 5. 7-DAY MOMENTUM CHART */}
      <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-6">
        <div className="flex items-baseline justify-between mb-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">7-Day Momentum</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Daily habit completion percentage
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('charts')}
            className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline"
          >
            Full analytics
          </button>
        </div>
        <BarChart points={momentumPoints} goal={80} unit="%" height={160} />
      </section>
    </div>
  );
};
