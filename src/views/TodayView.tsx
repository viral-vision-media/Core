import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { RoutineTimeline } from '../components/v8/RoutineTimeline';
import {
  AlarmClock,
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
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
  Repeat,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Timer,
  Utensils,
  Volume2,
  Wind,
  MapPin,
  Camera,
  NotebookPen,
  Info,
} from 'lucide-react';
import { calculateDisciplineScore } from '../utils/discipline';
import { BarChart, MiniRing } from '../components/Charts';
import { LifeWidgets } from '../components/LifeWidgets';
import { getDailyStoicQuote, getRandomStoicQuote } from '../data/stoic';
import { BatteryState } from '../hooks/useBattery';
import { WeatherState } from '../hooks/useWeather';
import { CaptureLink, CoreData, DailyChecklist, DailyMetrics, Habit, HabitCompletionDetail, NavTab, ProofCategory, Routine, RoutineStep } from '../types/core';
import { HomeInsightsGrid } from '../components/v5/HomeInsightsGrid';
import { HabitDetailSheet } from '../components/HabitDetailSheet';
import { identityVotes, intentionSentence } from '../utils/habitIntent';
import { habitCueLine, requestCoachCue } from '../utils/coachCue';
import { proofById } from '../utils/captures';
import { speakCoachSpeech, stopActiveSpeech } from '../utils/audio';
import { playSfx } from '../utils/sfx';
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
import { aiRequest } from '../services/ai';
import { useNow } from '../hooks/useAgentExecutor';
import { HomeV2Widgets } from '../components/HomeV2Widgets';
import { ShowerAdvisorCard } from '../components/v9/ShowerAdvisorCard';
import { emitWhenReady } from '../utils/appBus';
import { CoachInitiativeCard } from '../components/v9/CoachInitiativeCard';
import { LifeCommandCard } from '../components/v9/LifeCommandCard';
import { AvatarHomeCard } from '../components/avatar/AvatarHomeCard';
import { emit } from '../utils/appBus';
import { ROOM_CARE_FIELDS } from '../utils/discipline';
import { realNowMs, zoneLabel } from '../utils/clock';
import { LiveStatsStrip } from '../components/v5/LiveStatsStrip';
const TodayPlanCard = lazy(() => import('../components/v3/TodayPlanCard').then((m) => ({ default: m.TodayPlanCard })));

interface NewsItem {
  title: string;
  category: string;
}

const NEWS_CACHE_KEY = 'core_top_news_v1';
const NEWS_TTL_MS = 60 * 60 * 1000;

interface TodayViewProps {
  data: CoreData;
  selectedDate: string;
  /** Optional external clock. v2: Home keeps its own clocks so the app shell no longer re-renders every second. */
  now?: Date;
  /** v2: open the "What are you doing right now?" check-in card. */
  onOpenCheckIn?: (prompt?: string) => void;
  battery: BatteryState;
  weather: WeatherState;
  speakingStoic: boolean;
  onSelectDate: (key: string) => void;
  onToggleHabit: (dateKey: string, habit: Habit) => void;
  onSetHabitValue: (dateKey: string, habitId: string, value: number) => void;
  onAddWater: (dateKey: string, amountMl: number) => void;
  onUpdateDaily: (dateKey: string, patch: Partial<DailyMetrics>) => void;
  onToggleTask: (id: string) => void;
  onToggleRoutineStep: (routineId: string, stepId: string) => void;
  /** v8: the routine clock — edit steps / the anchor in place and run a routine with timers. */
  onUpdateRoutineStep?: (routineId: string, stepId: string, patch: Partial<RoutineStep>) => void;
  onDeleteRoutineStep?: (routineId: string, stepId: string) => void;
  onAddRoutineStep?: (routineId: string, title: string, minutes: number) => void;
  onUpdateRoutine?: (routineId: string, patch: Partial<Routine>) => void;
  onRunRoutine?: (routineId: string) => void;
  onQuickAddTask: (title: string) => void;
  onAddJournalNote: (note: string) => void;
  onNavigate: (tab: NavTab) => void;
  /** v5: mark a missed reminder as done from the Home catch-up list. */
  onLogReminderOutcome: (id: string, status: 'done' | 'missed' | 'skipped', via?: 'checkin' | 'toast' | 'auto' | 'manual', dateKey?: string) => void;
  onSpeakBriefing: (customText?: string) => void;
  onStopSpeaking: () => void;
  onRequestStoicAI: () => Promise<string | null>;
  onTestCheckIn: () => void;
  onOpenPanic?: () => void;
  onToggleBooster?: (dateKey: string, boosterId: string) => void;
  onToggleCare?: (dateKey: string, field: keyof DailyChecklist) => void;
  /** v9: undo something the coach did on its own. */
  onUndoCoachInitiative?: (logId: string) => void;
  onSetBedStatus?: (inBedNow: boolean) => void;
  onOpenBedEscape?: () => void;
  /** v2: log a medicine dose straight from the Home widget. */
  onLogDose?: (dateKey: string, medicineId: string, time: string, status: 'taken' | 'skipped') => void;
  /** v3: AI day planner (Today's plan card). */
  onPlanDay?: () => void;
  onClearDayPlan?: () => void;
  /** v5.5: open the universal Capture sheet (category + link pre-selected). */
  onOpenCapture?: (category?: ProofCategory, link?: CaptureLink) => void;
  /** v5.5: check in / rest a challenge day from the Home challenge widget. */
  onCheckInChallenge?: (id: string, dateKey: string) => void;
  onRestChallenge?: (id: string, dateKey: string) => void;
  /** v5.5: evening day review (1-10 + the win of the day). */
  onSaveDayReview?: (dateKey: string, review: { rating: number; win: string; photoId?: string }) => void;
  /** v5.5: per-day habit details (felt rating, note, photo). */
  onSetHabitDetail?: (dateKey: string, habitId: string, detail: Partial<HabitCompletionDetail> | null) => void;
  onAddProof: (dateKey: string, category: ProofCategory, dataUrl: string, note: string) => string;
}

export const TodayView: React.FC<TodayViewProps> = ({
  onLogReminderOutcome,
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
  onToggleRoutineStep,
  onUpdateRoutineStep,
  onDeleteRoutineStep,
  onAddRoutineStep,
  onUpdateRoutine,
  onRunRoutine,
  onQuickAddTask,
  onAddJournalNote,
  onNavigate,
  onSpeakBriefing,
  onStopSpeaking,
  onRequestStoicAI,
  onTestCheckIn,
  onOpenPanic,
  onToggleBooster,
  onToggleCare,
  onUndoCoachInitiative,
  onSetBedStatus,
  onOpenBedEscape,
  now: nowProp,
  onOpenCheckIn,
  onPlanDay,
  onClearDayPlan,
  onLogDose,
  onOpenCapture,
  onCheckInChallenge,
  onRestChallenge,
  onSaveDayReview,
  onSetHabitDetail,
  onAddProof,
}) => {
  // v2 perf: this large tree only re-renders every 15 s; the hero clock ticks on its own.
  const liveNow = useNow(1000);
  const slowNow = useNow(15000);
  const now = nowProp ?? slowNow;
  const [quickTask, setQuickTask] = useState('');
  const [quickIdea, setQuickIdea] = useState('');
  const [ideaSaved, setIdeaSaved] = useState(false);
  const [execTab, setExecTab] = useState<'habits' | 'tasks' | 'routines' | 'goals'>('habits');
  /** v5.5: habit whose details sheet is open (per-day note / felt rating / photo). */
  const [detailHabit, setDetailHabit] = useState<Habit | null>(null);
  const [quote, setQuote] = useState(() => getDailyStoicQuote());
  const [loadingAIQuote, setLoadingAIQuote] = useState(false);
  const [news, setNews] = useState<NewsItem[]>(() => {
    try {
      const raw = localStorage.getItem(NEWS_CACHE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as { items?: NewsItem[]; savedAt?: number };
      if (parsed.savedAt && realNowMs() - parsed.savedAt < NEWS_TTL_MS && Array.isArray(parsed.items)) {
        return parsed.items;
      }
      return [];
    } catch {
      return [];
    }
  });
  const [loadingNews, setLoadingNews] = useState(false);
  const [newsError, setNewsError] = useState<string | null>(null);
  const [autopilot, setAutopilot] = useState<{
    headline: string;
    decision: string;
    spokenBrief: string;
    nextBestAction: string;
    urgency: 'push' | 'steady' | 'recover';
  } | null>(null);
  const [loadingAutopilot, setLoadingAutopilot] = useState(false);
  const [autopilotError, setAutopilotError] = useState<string | null>(null);

  const loadNews = async () => {
    setLoadingNews(true);
    setNewsError(null);
    try {
      const json = await aiRequest<{ items?: NewsItem[] }>('/api/news', {});
      const items = Array.isArray(json.items) ? json.items : [];
      setNews(items);
      localStorage.setItem(NEWS_CACHE_KEY, JSON.stringify({ items, savedAt: realNowMs() }));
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
    // Zero water is a miss too — only a day with no log at all is skipped.
    const waterShort = Boolean(data.dailyLogs[yesterdayKey]) && yWater < data.settings.waterGoalMl;
    return { missedHabits, missedTasks, yWater, waterShort };
  }, [data.dailyLogs, data.habitLogs, data.habits, data.settings.waterGoalMl, data.tasks, yesterdayKey]);

  const clock = splitTime12h(liveNow);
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

  const nextTrainingSlot = useMemo(() => {
    const slots = (data.settings.trainingSchedule || []).filter((s) => s.enabled);
    if (slots.length === 0) return null;
    return slots
      .map((s) => ({ s, diff: minutesUntilHHMM(now, s.time) }))
      .sort((a, b) => a.diff - b.diff)[0];
  }, [data.settings.trainingSchedule, now]);

  const metrics = data.dailyLogs[selectedDate] || emptyDailyMetrics();
  const dayHabitLog = data.habitLogs[selectedDate] || {};
  const habitsCompleted = data.habits.filter((h) => isHabitComplete(h, dayHabitLog[h.id])).length;
  const tasksForToday = data.tasks.filter(
    (t) => t.dueDate === selectedDate || (!t.completed && t.dueDate <= selectedDate)
  );
  const tasksCompleted = tasksForToday.filter((t) => t.completed).length;

  const disciplineResult = useMemo(
    () => calculateDisciplineScore(data, selectedDate),
    [data, selectedDate]
  );
  const disciplineScore = disciplineResult.score;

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

  const waterPct = Math.min(100, Math.round((metrics.waterMl / Math.max(1, data.settings.waterGoalMl)) * 100));
  const workoutPct = Math.min(
    100,
    Math.round((metrics.workoutMinutes / Math.max(1, data.settings.workoutGoalMinutes)) * 100)
  );
  const todayDayMeals = (data.meals || []).filter((m) => m.date === selectedDate);
  const mealsCount = todayDayMeals.length;
  const totalCalories = todayDayMeals.reduce((sum, m) => sum + (m.calories || 0), 0);
  const totalProtein = todayDayMeals.reduce((sum, m) => sum + (m.proteinGrams || 0), 0);
  const careCheck = metrics.dailyChecklist || {};
  // Same 12 checks as Discipline HQ so "n / 12" never disagrees between screens.
  const careDone = ROOM_CARE_FIELDS.filter((f) => careCheck[f]).length;

  const runAutopilot = async (speakAfter = false) => {
    setLoadingAutopilot(true);
    try {
      const logs = data.workoutLogs || [];
      const tenAgoKey = addDays(todayKey, -10);
      const isPush = (id: string, nm: string) =>
        id === 'pushups' ||
        id === 'incline_pushups' ||
        id === 'decline_pushups' ||
        nm.toLowerCase().includes('push');
      const pushToday = logs
        .filter((w) => w.date === todayKey && isPush(w.exerciseId, w.exerciseName))
        .reduce((s, w) => s + w.amount, 0);
      const push10Ago = logs
        .filter((w) => w.date === tenAgoKey && isPush(w.exerciseId, w.exerciseName))
        .reduce((s, w) => s + w.amount, 0);

      const shampoo = data.shampoo || { washDates: [], targetEveryDays: 3 };
      const lastWash = shampoo.washDates[0] || '';
      const nextWash = lastWash ? addDays(lastWash, shampoo.targetEveryDays) : todayKey;

      const weatherSummary =
        weather.tempC !== null
          ? `${weather.tempC}°C ${weather.condition}, Humidity ${weather.humidity}%`
          : 'Weather pending';
      const journeySummary = [
        `Discipline score: ${disciplineScore}/100 (Rank ${disciplineResult.rank})`,
        `Push-Ups today: ${pushToday} vs 10 days ago: ${push10Ago}`,
        `Brush AM/Eve/Night: ${careCheck.brushAm ? 'Y' : 'N'}/${careCheck.brushEve ? 'Y' : 'N'}/${careCheck.brushNight ? 'Y' : 'N'}`,
        `Face Wash AM/Eve/Night: ${careCheck.faceWashAm ? 'Y' : 'N'}/${careCheck.faceWashEve ? 'Y' : 'N'}/${careCheck.faceWashNight ? 'Y' : 'N'}`,
        `Shampoo next due: ${nextWash <= todayKey ? 'TODAY' : nextWash}`,
        `Pages read today: ${metrics.pagesRead || 0}`,
        `Proof photos saved: ${(data.proofs || []).length}`,
        `Water: ${metrics.waterMl}/${data.settings.waterGoalMl}ml, Sleep: ${metrics.sleepHours}h, Protein: ${totalProtein}g`,
      ].join('\n');

      const json = await aiRequest<{
        headline: string;
        decision: string;
        spokenBrief: string;
        nextBestAction: string;
        urgency: 'push' | 'steady' | 'recover';
      }>('/api/coach/autopilot', {
        name: data.settings.name,
        timeText: `${clock.time} ${clock.period}`,
        weatherSummary,
        journeySummary,
      });
      setAutopilot(json);
      if (speakAfter && json.spokenBrief) {
        onSpeakBriefing(json.spokenBrief);
      }
    } catch (err) {
      setAutopilotError(err instanceof Error ? err.message : 'AI decision unavailable right now.');
    } finally {
      setLoadingAutopilot(false);
    }
  };
  const screenTimeHrs = metrics.screenTimeHours || 0;
  const screenLimitHrs = data.settings.screenTimeLimitHours ?? 3;
  const routineStepsDone = data.routines.reduce((sum, r) => sum + r.steps.filter((s) => s.done).length, 0);
  const routineStepsTotal = data.routines.reduce((sum, r) => sum + r.steps.length, 0);

  const toolLinks: Array<{
    id: NavTab;
    label: string;
    stat: string;
    icon: typeof Droplets;
    accent: string;
  }> = [
    { id: 'discipline', label: 'Discipline HQ', stat: disciplineResult.tracked ? `${disciplineScore} · Rank ${disciplineResult.rank}` : 'Not started', icon: Shield, accent: 'text-rose-500' },
    { id: 'habits', label: 'Habits', stat: `${habitsCompleted}/${data.habits.length} done`, icon: Flame, accent: 'text-orange-500' },
    { id: 'tasks', label: 'To-Do Tasks', stat: `${Math.max(0, tasksForToday.length - tasksCompleted)} open`, icon: CheckSquare, accent: 'text-slate-700 dark:text-slate-200' },
    { id: 'routines', label: 'Routines', stat: `${routineStepsDone}/${routineStepsTotal} steps`, icon: Repeat, accent: 'text-emerald-500' },
    { id: 'goals', label: 'Life Goals', stat: `${data.goals.length} targets`, icon: Flag, accent: 'text-rose-500' },
    { id: 'counters', label: 'Counters', stat: `${data.counters.length} trackers`, icon: Hash, accent: 'text-cyan-500' },
    { id: 'meals', label: 'Fuel, Photo & Room', stat: `${totalCalories}kcal · ${totalProtein}g P`, icon: Utensils, accent: 'text-amber-500' },
    { id: 'sleep', label: 'Sleep & Alarm', stat: formatHHMM12h(data.settings.wakeTime), icon: Moon, accent: 'text-indigo-500' },
    { id: 'timers', label: 'Timers & HIIT', stat: 'Intervals', icon: Timer, accent: 'text-amber-500' },
    { id: 'focus', label: 'Focus Timer', stat: `${metrics.focusMinutes}m today`, icon: Timer, accent: 'text-teal-500' },
    { id: 'reminders', label: 'Reminders', stat: `${data.reminders.filter((r) => r.enabled).length} active`, icon: Bell, accent: 'text-violet-500' },
    { id: 'journal', label: 'Journal', stat: `${data.journal.length} notes`, icon: BookOpen, accent: 'text-sky-600 dark:text-sky-400' },
    { id: 'charts', label: 'Analytics', stat: 'Trends & Maps', icon: BarChart3, accent: 'text-teal-600 dark:text-teal-400' },
  ];

  const yesterdayClean =
    yesterdayMissed.missedHabits.length === 0 &&
    yesterdayMissed.missedTasks.length === 0 &&
    !yesterdayMissed.waterShort;

  return (
    <div className="space-y-6 sm:space-y-8">
      {/* 1. HERO COCKPIT SPLIT (Clock + AI Command | Discipline Ring + Body Pulse) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <section className="lg:col-span-8 relative overflow-hidden rounded-3xl bg-[#0B111A] text-white p-6 sm:p-8 border border-slate-800/90 shadow-xl flex flex-col justify-between gap-6">
          {/* Subtle Architectural Ambient Glow */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 -right-24 h-72 w-72 rounded-full bg-teal-500/15 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-28 -left-16 h-64 w-64 rounded-full bg-emerald-500/10 blur-3xl"
          />

          <div className="relative space-y-5">
            {/* Clean Unboxed Status Strip */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono text-slate-300">
              <span className="text-white font-semibold">
                {getGreeting()}, {data.settings.name}
              </span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span>{formatFullDate(selectedDate)}</span>
              {weather.tempC !== null && (
                <>
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <button
                    type="button"
                    onClick={weather.refresh}
                    className="inline-flex items-center gap-1 text-sky-300 hover:text-sky-200 transition-colors"
                    title="Refresh live weather"
                  >
                    <CloudSun className="w-3.5 h-3.5" />
                    <span className="tabular-nums">{weather.tempC}°C</span>
                    <span>{weather.condition}</span>
                  </button>
                </>
              )}
              {battery.supported && battery.level !== null && (
                <>
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span
                    className={`inline-flex items-center gap-1 tabular-nums ${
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

            {/* Hero 12-Hour Clock + Schedule Row */}
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-5">
              <div>
                <div className="flex items-baseline gap-2.5 font-mono tabular-nums">
                  <span className="text-5xl sm:text-6xl lg:text-[4.25rem] font-bold tracking-tight text-white leading-none">
                    {clock.time}
                  </span>
                  <div className="flex flex-col leading-tight">
                    <span className="text-lg sm:text-xl font-bold text-teal-400">{clock.period}</span>
                    <span className="text-xs text-slate-400">:{clock.seconds}</span>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-300">
                  <span className="inline-flex items-center gap-1.5">
                    <AlarmClock className="w-3.5 h-3.5 text-amber-400" />
                    {data.settings.alarmEnabled
                      ? `Alarm ${formatHHMM12h(data.settings.wakeTime)} (${formatDurationHm(minsToWake)})`
                      : 'Alarm off'}
                  </span>
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span className="inline-flex items-center gap-1.5">
                    <Moon className="w-3.5 h-3.5 text-indigo-300" />
                    {inSleep
                      ? 'Sleep window active'
                      : `Bedtime ${formatHHMM12h(data.settings.bedTime)} (${formatDurationHm(minsToBed)})`}
                  </span>
                  {nextTrainingSlot && (
                    <>
                      <span aria-hidden="true" className="text-slate-600">·</span>
                      <button
                        type="button"
                        onClick={() => onNavigate('gym')}
                        className="inline-flex items-center gap-1.5 text-emerald-300 hover:text-emerald-200"
                      >
                        <Dumbbell className="w-3.5 h-3.5" />
                        {nextTrainingSlot.s.label} {nextTrainingSlot.s.discipline} at{' '}
                        {formatHHMM12h(nextTrainingSlot.s.time)}
                      </button>
                    </>
                  )}
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span className="inline-flex items-center gap-1.5 text-teal-300/90" title={zoneLabel()}>
                    <MapPin className="w-3.5 h-3.5" />
                    {zoneLabel()}
                  </span>
                </div>
              </div>

              {/* Single Dominant Primary CTA + Clean Secondary Triggers */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    // v9: really start the voice coach (native bubble on Android) and open its page.
                    emitWhenReady('voiceStart', {});
                    onNavigate('ai');
                  }}
                  className="h-12 px-5 rounded-2xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-xs sm:text-sm inline-flex items-center gap-2 active:scale-95 transition whitespace-nowrap shrink-0"
                >
                  <Mic className="w-4 h-4" />
                  Talk to AI Coach
                </button>
                <button
                  type="button"
                  onClick={() => (speakingStoic ? onStopSpeaking() : onSpeakBriefing())}
                  className={`h-12 px-4 rounded-2xl border font-medium text-xs inline-flex items-center gap-1.5 active:scale-95 transition whitespace-nowrap shrink-0 ${
                    speakingStoic
                      ? 'bg-rose-500/20 hover:bg-rose-500/30 border-rose-400/50 text-rose-200'
                      : 'bg-white/[0.07] hover:bg-white/[0.12] border-white/10 text-white'
                  }`}
                >
                  {speakingStoic ? (
                    <>
                      <Square className="w-3.5 h-3.5 fill-current" />
                      Stop Voice
                    </>
                  ) : (
                    <>
                      <Volume2 className="w-4 h-4 text-teal-300" />
                      Briefing
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={onTestCheckIn}
                  className="h-12 px-4 rounded-2xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/10 text-white font-medium text-xs inline-flex items-center gap-1.5 active:scale-95 transition whitespace-nowrap shrink-0"
                >
                  <ShieldCheck className="w-4 h-4 text-amber-300" />
                  Check-In
                </button>
                {onOpenPanic && (
                  <button
                    type="button"
                    onClick={onOpenPanic}
                    className="h-12 px-4 rounded-2xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs inline-flex items-center gap-1.5 active:scale-95 transition whitespace-nowrap shrink-0"
                  >
                    <ShieldAlert className="w-4 h-4" />
                    Panic Reset
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Week Selector + Next Reminder */}
          <div className="relative pt-4 border-t border-white/10 flex items-center justify-between gap-3 flex-wrap">
            {/* 7 equal columns so "Today" is never clipped on narrow phones */}
            <div className="grid grid-cols-7 gap-1 w-full">
              {weekDays.map((key) => {
                const active = key === selectedDate;
                const isToday = key === todayKey;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => onSelectDate(key)}
                    className={`px-1 py-1.5 rounded-xl text-[11px] sm:text-xs font-mono transition-colors whitespace-nowrap text-center ${
                      active
                        ? 'bg-teal-500 text-slate-950 font-bold'
                        : 'text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    <span className="font-bn">{formatWeekdayShort(key)}</span>
                  </button>
                );
              })}
            </div>

            {nextReminder && (
              <button
                type="button"
                onClick={() => onNavigate('reminders')}
                className="w-full text-xs font-mono text-slate-300 hover:text-teal-300 inline-flex items-center gap-1.5 truncate max-w-full"
              >
                <Bell className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                <span className="truncate">
                  Next {formatHHMM12h(nextReminder.r.time)} · {nextReminder.r.title}
                </span>
              </button>
            )}
          </div>
        </section>

        {/* Right 4 cols: Discipline Ring + Clean Hairline Telemetry Breakdown */}
        <section className="lg:col-span-4 rounded-3xl bg-white dark:bg-[#101722] border border-slate-200 dark:border-slate-800 p-6 flex flex-col justify-between gap-5">
          <div className="flex items-center gap-5">
            <div className="relative shrink-0">
              <MiniRing
                value={disciplineScore}
                max={100}
                size={96}
                strokeWidth={9}
                colorClass="stroke-teal-600 dark:stroke-teal-400"
              />
              <div className="absolute inset-0 flex flex-col items-center justify-center font-mono tabular-nums">
                <span className="text-2xl font-bold text-slate-900 dark:text-white leading-none">
                  {disciplineResult.tracked ? disciplineScore : '—'}
                </span>
                <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">{disciplineResult.tracked ? 'Score' : 'Not started'}</span>
              </div>
            </div>

            <div className="min-w-0">
              <p className="text-xs font-mono text-teal-600 dark:text-teal-400">
                Daily Discipline{disciplineResult.tracked ? ` · Rank ${disciplineResult.rank}` : ''}
              </p>
              <h2 className="mt-0.5 text-xl font-bold text-slate-900 dark:text-white truncate">
                {disciplineResult.tracked ? disciplineResult.label : 'Start your day'}
              </h2>
              {!disciplineResult.tracked && (
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Your score appears after the first thing you log — no numbers for days that did not happen.</p>
              )}
              <button
                type="button"
                onClick={() => onNavigate('discipline')}
                className="mt-1 text-xs font-semibold text-teal-600 dark:text-teal-400 hover:underline inline-flex items-center gap-1"
              >
                Open Discipline HQ →
              </button>
            </div>
          </div>

          <dl className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
            <div className="py-2 flex items-center justify-between">
              <dt className="text-slate-500 dark:text-slate-400">Habits</dt>
              <dd className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                {habitsCompleted} / {data.habits.length}
              </dd>
            </div>
            <div className="py-2 flex items-center justify-between">
              <dt className="text-slate-500 dark:text-slate-400">Fuel & Protein</dt>
              <dd className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                {totalCalories} kcal · {totalProtein}g P
              </dd>
            </div>
            <div className="py-2 flex items-center justify-between">
              <dt className="text-slate-500 dark:text-slate-400">Room & Hygiene</dt>
              <dd className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                {careDone} / 12 checked
              </dd>
            </div>
            <div className="pt-2 flex items-center justify-between">
              <dt className="text-slate-500 dark:text-slate-400">Screen Time</dt>
              <dd
                className={`font-mono font-semibold tabular-nums ${
                  screenTimeHrs >= screenLimitHrs
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-slate-900 dark:text-white'
                }`}
              >
                {screenTimeHrs}h / {screenLimitHrs}h
              </dd>
            </div>
          </dl>
        </section>
      </div>

      {/* v5: Core Index candles + live today stats + catch-up for missed items */}
      <LiveStatsStrip data={data} todayKey={selectedDate} onLogOutcome={onLogReminderOutcome} onNavigate={onNavigate} />

      {/* v10: the avatar — the body your discipline builds */}
      <AvatarHomeCard data={data} onOpen={() => onNavigate('avatar')} />

      {/* v9: the Life Command Center — six areas, one lever */}
      <LifeCommandCard data={data} onNavigate={(tab) => onNavigate(tab as NavTab)} onAskStrategist={(text) => emit('coachAsk', { text })} onSpeak={(text) => void onSpeakBriefing(text)} />

      {/* v9: weather-aware shower advisor + the coach's own activity */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
        <ShowerAdvisorCard data={data} weather={weather} onLogBath={() => { if (!careCheck.bath) onToggleCare?.(todayKey, 'bath'); }} onAskCoach={(text) => void onSpeakBriefing(text)} />
        <CoachInitiativeCard data={data} onUndo={onUndoCoachInitiative} onNavigate={onNavigate} onOpenSettings={() => onNavigate('settings')} />
      </div>

      {/* Autonomous Smart AI Decision Bar (Time + Weather + 10-Day Progression) */}
      <section className="rounded-3xl bg-white dark:bg-[#101722] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <p className="text-[11px] font-mono uppercase tracking-widest text-teal-600 dark:text-teal-400 inline-flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5" />
            AI Autopilot · Time + Weather + 10-Day Pattern Judge
          </p>
          <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
            {autopilot
              ? autopilot.headline
              : `Live ${clock.time} ${clock.period}${weather.tempC !== null ? ` · ${weather.tempC}°C ${weather.condition}` : ''} — Ready to analyze your day`}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            {autopilot
              ? autopilot.decision
              : 'Tap Run AI Decision to compare today vs 10 days ago (push-ups, hygiene, shampoo, books, weather & sleep) and hear spoken male mentor guidance.'}
          </p>
          {autopilotError && !autopilot && (
            <p className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">{autopilotError}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={loadingAutopilot}
            onClick={() => runAutopilot(true)}
            className="h-11 px-4 rounded-2xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 active:scale-95 transition disabled:opacity-60"
          >
            <Volume2 className="w-4 h-4" />
            {loadingAutopilot ? 'Analyzing…' : autopilot ? 'Refresh & Speak' : 'Run AI Decision'}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('discipline')}
            className="h-11 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-xs font-semibold hover:border-teal-500/60 whitespace-nowrap shrink-0"
          >
            Snap Proof Vault
          </button>
          {onOpenCapture && (
            <button
              type="button"
              onClick={() => onOpenCapture()}
              aria-label="Capture a photo"
              className="h-11 px-4 rounded-2xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-bold hover:opacity-90 whitespace-nowrap shrink-0 inline-flex items-center gap-2 active:scale-95 transition"
            >
              <Camera className="w-4 h-4" />
              Capture
            </button>
          )}
        </div>
      </section>

      {/* v2: Now timeline · Coach radar · Time ledger · Medicines */}
      <HomeV2Widgets data={data} onNavigate={onNavigate} onOpenCheckIn={(prompt) => onOpenCheckIn?.(prompt)} onSpeakLine={(line) => void onSpeakBriefing(line)} onLogDose={onLogDose} />

      {/* v3: Today's plan (AI day planner) */}
      {onPlanDay && onClearDayPlan && (
        <Suspense fallback={null}>
          <TodayPlanCard data={data} onPlan={onPlanDay} onClear={onClearDayPlan} />
        </Suspense>
      )}

      {/* Creative Life-Change Widgets: Bed-Loop Breaker, Quit Clocks, Garlic/Ginger Boosters, Hygiene, Push-Ups, 6L Cap */}
      <LifeWidgets
        data={data}
        selectedDate={selectedDate}
        onNavigate={onNavigate}
        onToggleBooster={onToggleBooster}
        onToggleCare={onToggleCare}
        onSetBedStatus={onSetBedStatus}
        onOpenBedEscape={onOpenBedEscape}
        onOpenPanic={onOpenPanic}
      />

      {/* 2. THE THREE DAILY CORE PILLARS — Training, Hydration, Breathing */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch">
        {/* Pillar 1: Training & Flows */}
        <div className="rounded-3xl bg-white dark:bg-[#101722] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 flex flex-col justify-between gap-4 hover:border-emerald-500/50 transition-colors">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-mono text-emerald-600 dark:text-emerald-400">
                  Training · Home & Bed
                </p>
                <h2 className="mt-0.5 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {metrics.workoutMinutes} / {data.settings.workoutGoalMinutes} min
                </h2>
              </div>
              <span className="h-10 w-10 rounded-2xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <Dumbbell className="w-5 h-5" />
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                style={{ width: `${workoutPct}%` }}
              />
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Incline/Decline, Wall Sit, Bed Workout, Yoga · Live Gemini trainer.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              emitWhenReady('gymLaunch', { exerciseId: null, autoStart: true });
              onNavigate('gym');
            }}
            className="h-11 rounded-2xl bg-slate-900 dark:bg-emerald-500 text-white dark:text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-2 hover:opacity-90 active:scale-95 transition whitespace-nowrap"
          >
            Start Workout Coach <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Pillar 2: Interactive Hydration */}
        <div className="rounded-3xl bg-white dark:bg-[#101722] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 flex flex-col justify-between gap-4 hover:border-sky-500/50 transition-colors">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-mono text-sky-600 dark:text-sky-400">
                  Hydration · {waterPct}%
                </p>
                <h2 className="mt-0.5 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {(metrics.waterMl / 1000).toFixed(2)} / {(data.settings.waterGoalMl / 1000).toFixed(1)} L
                </h2>
              </div>
              <span className="h-10 w-10 rounded-2xl bg-sky-500/12 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                <Droplets className="w-5 h-5" />
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-sky-500 transition-all duration-500"
                style={{ width: `${waterPct}%` }}
              />
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {Math.max(0, data.settings.waterGoalMl - metrics.waterMl) === 0
                ? 'Daily hydration goal reached.'
                : `${Math.max(0, data.settings.waterGoalMl - metrics.waterMl)} ml left today.`}
            </p>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => onAddWater(selectedDate, 250)}
              className="h-11 rounded-2xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-mono font-bold active:scale-95 transition whitespace-nowrap"
            >
              +250ml
            </button>
            <button
              type="button"
              onClick={() => onAddWater(selectedDate, 500)}
              className="h-11 rounded-2xl bg-sky-500/15 hover:bg-sky-500/25 text-sky-700 dark:text-sky-300 text-xs font-mono font-bold active:scale-95 transition whitespace-nowrap"
            >
              +500ml
            </button>
            <button
              type="button"
              onClick={() => onNavigate('water')}
              className="h-11 rounded-2xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:border-sky-500/60 whitespace-nowrap"
            >
              Vessel
            </button>
          </div>
        </div>

        {/* Pillar 3: Guided Breathing & Meals Quick Bar */}
        <div className="rounded-3xl bg-white dark:bg-[#101722] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 flex flex-col justify-between gap-4 hover:border-teal-500/50 transition-colors">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-mono text-teal-600 dark:text-teal-400">
                  Mind & Recovery
                </p>
                <h2 className="mt-0.5 text-xl font-bold text-slate-900 dark:text-white">
                  Guided Breathing
                </h2>
              </div>
              <span className="h-10 w-10 rounded-2xl bg-teal-500/12 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
                <Wind className="w-5 h-5" />
              </span>
            </div>
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-100 dark:border-slate-800">
              <span>60fps Orb + AI Voice</span>
              <button
                type="button"
                onClick={() => onNavigate('meals')}
                className="font-mono text-amber-600 dark:text-amber-400 hover:underline whitespace-nowrap"
              >
                Meals: {totalCalories} kcal · {totalProtein}g protein →
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              emitWhenReady('breathingLaunch', { patternIdx: 0, cycles: 8, autoStart: true });
              onNavigate('breathing');
            }}
            className="h-11 rounded-2xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold inline-flex items-center justify-center gap-2 active:scale-95 transition whitespace-nowrap"
          >
            Start 2m Breath <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </section>

      {/* 3. EXECUTION WORKSPACE (Unified Tabbed Studio + Quick Idea / Mood / Catch-Up) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left 7 cols: Segmented Daily Execution (Habits | Priority Tasks | Active Goals) */}
        <section className="lg:col-span-7 rounded-3xl bg-white dark:bg-[#101722] border border-slate-200 dark:border-slate-800 p-6 flex flex-col justify-between gap-5">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex flex-wrap p-1 rounded-xl bg-slate-100 dark:bg-slate-800/90">
                {(
                  [
                    { id: 'habits', label: `Habits (${habitsCompleted}/${data.habits.length})` },
                    { id: 'tasks', label: `Tasks (${Math.max(0, tasksForToday.length - tasksCompleted)})` },
                    { id: 'routines', label: `Routines (${routineStepsDone}/${routineStepsTotal})` },
                    { id: 'goals', label: `Goals (${data.goals.length})` },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setExecTab(t.id)}
                    className={`px-3 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      execTab === t.id
                        ? 'bg-white dark:bg-[#101722] text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => onNavigate(execTab)}
                className="text-xs font-semibold text-teal-600 dark:text-teal-400 inline-flex items-center gap-1 hover:underline whitespace-nowrap shrink-0"
              >
                Open Full View <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {execTab === 'habits' && (
              <>
                {data.habits.length === 0 ? (
                  <div className="py-10 text-center space-y-2">
                    <p className="text-sm text-slate-500 dark:text-slate-400">
                      No daily habits set yet.
                    </p>
                    <button
                      type="button"
                      onClick={() => onNavigate('habits')}
                      className="text-xs font-semibold text-teal-600 dark:text-teal-400 hover:underline"
                    >
                      Add your first habit →
                    </button>
                  </div>
                ) : (
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {data.habits.map((habit) => {
                      const value = dayHabitLog[habit.id] || 0;
                      const done = isHabitComplete(habit, value);
                      const streak = getHabitStreak(habit, data.habitLogs, todayKey);
                      return (
                        <li key={habit.id} className="flex items-center justify-between gap-3 py-2.5">
                          <button
                            type="button"
                            onClick={() => {
                              onToggleHabit(selectedDate, habit);
                              // v5.6: the coach marks a streak milestone or the comeback after a missed day (today only)
                              if (!done && selectedDate === todayKey) {
                                const target = habit.type === 'boolean' ? 1 : Math.max(1, habit.target);
                                const nextLogs = { ...data.habitLogs, [todayKey]: { ...(data.habitLogs[todayKey] || {}), [habit.id]: target } };
                                const yesterdayKey = addDays(todayKey, -1);
                                const yesterdayMissed = (habit.frequency || 'daily') === 'daily' && Boolean(habit.createdAt) && habit.createdAt <= yesterdayKey && (data.habitLogs[yesterdayKey]?.[habit.id] || 0) < target;
                                requestCoachCue(habitCueLine({ title: habit.title, streak: getHabitStreak(habit, nextLogs, todayKey).current, yesterdayMissed, total: identityVotes(habit, nextLogs) }));
                              }
                            }}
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
                              {(habit.cue || habit.why) && !done && (
                                <p className="text-[10px] text-teal-700 dark:text-teal-300/80 truncate" title={intentionSentence(habit) || undefined}>
                                  {habit.cue ? intentionSentence(habit) : `Why: ${habit.why}`}
                                </p>
                              )}
                              {(() => {
                                const saved = data.habitDetails?.[`${selectedDate}:${habit.id}`];
                                if (!saved?.note) return null;
                                return (
                                  <p className="text-[10px] text-slate-400 dark:text-slate-500 truncate inline-flex items-center gap-1" title={saved.note}>
                                    <NotebookPen className="w-2.5 h-2.5 shrink-0" />
                                    {saved.rating ? `${'★'.repeat(saved.rating)} ` : ''}{saved.note}
                                  </p>
                                );
                              })()}
                            </div>
                          </button>
                          {onSetHabitDetail && (
                            <button
                              type="button"
                              onClick={() => { playSfx('tap'); setDetailHabit(habit); }}
                              aria-label={`Details for ${habit.title}`}
                              title={identityVotes(habit, data.habitLogs) > 0 ? `${identityVotes(habit, data.habitLogs)} identity votes — add a note, felt rating or photo` : 'Add a note, felt rating or photo'}
                              className="shrink-0 h-8 w-8 rounded-xl text-slate-400 hover:text-teal-600 inline-flex items-center justify-center"
                            >
                              <Info className="w-3.5 h-3.5" />
                            </button>
                          )}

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
                              className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-mono font-medium hover:border-teal-500/60 shrink-0"
                            >
                              +{Math.max(1, Math.round(habit.target / 4))}
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </>
            )}

            {execTab === 'tasks' && (
              <div className="space-y-4">
                <form onSubmit={handleQuickAdd} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={quickTask}
                    onChange={(e) => setQuickTask(e.target.value)}
                    placeholder="Add a priority task for today..."
                    className="flex-1 min-w-0 h-11 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1018] text-sm"
                  />
                  <button
                    type="submit"
                    aria-label="Add task"
                    className="h-11 px-4 rounded-2xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
                  >
                    <Plus className="w-4 h-4" />
                    Add
                  </button>
                </form>

                {tasksForToday.length === 0 ? (
                  <p className="py-8 text-sm text-center text-slate-500 dark:text-slate-400">
                    No tasks scheduled for today.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {tasksForToday.map((task) => (
                      <li key={task.id}>
                        <button
                          type="button"
                          onClick={() => onToggleTask(task.id)}
                          className="w-full py-2.5 flex items-center justify-between gap-3 text-left min-h-[44px]"
                        >
                          <div className="flex items-center gap-3 min-w-0">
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
                              className={`text-sm truncate ${
                                task.completed
                                  ? 'line-through text-slate-400'
                                  : 'text-slate-800 dark:text-slate-200'
                              }`}
                            >
                              {task.title}
                            </span>
                          </div>
                          <span className="text-[11px] font-mono text-slate-400 shrink-0">
                            {task.priority}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {execTab === 'routines' && (
              <div className="space-y-4">
                {data.routines.length === 0 ? (
                  <p className="py-8 text-sm text-center text-slate-500 dark:text-slate-400">
                    No routines created yet.
                  </p>
                ) : (
                  data.routines.map((rtn) => (
                    <RoutineTimeline
                      key={rtn.id}
                      routine={rtn}
                      settings={data.settings}
                      now={now}
                      onToggleStep={(stepId) => onToggleRoutineStep(rtn.id, stepId)}
                      onUpdateStep={onUpdateRoutineStep ? (stepId, patch) => onUpdateRoutineStep(rtn.id, stepId, patch) : undefined}
                      onDeleteStep={onDeleteRoutineStep ? (stepId) => onDeleteRoutineStep(rtn.id, stepId) : undefined}
                      onAddStep={onAddRoutineStep ? (title, minutes) => onAddRoutineStep(rtn.id, title, minutes) : undefined}
                      onUpdateRoutine={onUpdateRoutine ? (patch) => onUpdateRoutine(rtn.id, patch) : undefined}
                      onRun={onRunRoutine ? () => onRunRoutine(rtn.id) : undefined}
                    />
                  ))
                )}
                <p className="text-[11px] text-slate-400 text-center px-4">
                  Times follow your {formatHHMM12h(data.settings.wakeTime)} wake-up and {formatHHMM12h(data.settings.bedTime)} bedtime. At each step's time the coach opens a check-in and tells you to start.
                </p>
              </div>
            )}

            {execTab === 'goals' && (
              <div className="space-y-4">
                {data.goals.length === 0 ? (
                  <p className="py-8 text-sm text-center text-slate-500 dark:text-slate-400">
                    No active goals yet.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {data.goals.map((g) => {
                      const pct = Math.min(100, Math.round((g.current / Math.max(1, g.target)) * 100));
                      return (
                        <div key={g.id} className="py-3.5 space-y-2">
                          <div className="flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                                {g.title}
                              </p>
                              <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                                {g.category} · {g.current} / {g.target} {g.unit}
                              </p>
                            </div>
                            <span className="font-mono font-bold text-sm tabular-nums text-teal-600 dark:text-teal-400 shrink-0">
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
              </div>
            )}
          </div>
        </section>

        {/* Right 5 cols: Quick Journal Note + Mood/Energy + Yesterday Review */}
        <div className="lg:col-span-5 flex flex-col gap-5">
          {/* Quick Journal / Idea Capture */}
          <section className="rounded-3xl bg-white dark:bg-[#101722] border border-slate-200 dark:border-slate-800 p-6 space-y-3.5">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 dark:text-white inline-flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-sky-500" />
                Quick Journal & Ideas
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('journal')}
                className="text-xs font-medium text-teal-600 dark:text-teal-400 hover:underline"
              >
                {data.journal.length} entries →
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
                placeholder="Capture a thought, idea, or lesson..."
                className="flex-1 min-w-0 h-11 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1018] text-sm"
              />
              <button
                type="submit"
                className="h-11 px-4 rounded-2xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shrink-0"
              >
                {ideaSaved ? 'Saved' : 'Save'}
              </button>
            </form>
          </section>

          {/* Mood & Energy Pulse */}
          <section className="rounded-3xl bg-white dark:bg-[#101722] border border-slate-200 dark:border-slate-800 p-6 space-y-3.5">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">Mood & Energy</h2>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                {getMoodLabel(metrics.mood)} · {metrics.energy}/5 Energy
              </span>
            </div>
            <div className="space-y-2.5">
              <div className="grid grid-cols-5 gap-1.5">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={`m-${n}`}
                    type="button"
                    onClick={() => onUpdateDaily(selectedDate, { mood: n })}
                    className={`h-10 rounded-xl text-sm font-mono font-semibold transition-colors ${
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
                    className={`h-10 rounded-xl text-sm font-mono font-semibold transition-colors ${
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

          {/* Yesterday Accountability */}
          <section className="flex-1 rounded-3xl bg-white dark:bg-[#101722] border border-slate-200 dark:border-slate-800 p-6 flex items-center justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              <AlertCircle
                className={`w-5 h-5 mt-0.5 shrink-0 ${
                  yesterdayClean ? 'text-emerald-500' : 'text-amber-500'
                }`}
              />
              <div className="min-w-0">
                <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  Yesterday Accountability
                </p>
                {yesterdayClean ? (
                  <p className="mt-0.5 text-sm font-medium text-slate-800 dark:text-slate-200">
                    Clean sheet yesterday — keep the streak ruthless.
                  </p>
                ) : (
                  <p className="mt-0.5 text-sm text-slate-700 dark:text-slate-200 leading-snug">
                    Missed:{' '}
                    <strong className="font-semibold">
                      {[
                        yesterdayMissed.missedHabits.length > 0
                          ? `${yesterdayMissed.missedHabits.length} habit${yesterdayMissed.missedHabits.length > 1 ? 's' : ''}`
                          : null,
                        yesterdayMissed.missedTasks.length > 0
                          ? `${yesterdayMissed.missedTasks.length} task${yesterdayMissed.missedTasks.length > 1 ? 's' : ''}`
                          : null,
                        yesterdayMissed.waterShort
                          ? `water (${yesterdayMissed.yWater}ml)`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </strong>
                    .
                  </p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('ai')}
              className="shrink-0 h-10 px-4 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-bold whitespace-nowrap"
            >
              Review
            </button>
          </section>
        </div>
      </div>

      {/* 3.5 v5.5 INSIGHTS GRID — heatmap, challenges, journey, identity votes, day review, focus sounds */}
      <HomeInsightsGrid
        data={data}
        onNavigate={onNavigate}
        onOpenCapture={(category, link) => (onOpenCapture ? onOpenCapture(category, link) : onNavigate('discipline'))}
        onCheckInChallenge={(id, dateKey) => (onCheckInChallenge ? onCheckInChallenge(id, dateKey) : onNavigate('discipline'))}
        onSaveDayReview={(dateKey, review) => onSaveDayReview?.(dateKey, review)}
        onSpeak={(line) => { stopActiveSpeech(); void speakCoachSpeech(line, data.settings, undefined, { isCue: true }).catch(() => undefined); }}
      />

      {/* 4. STOIC MENTOR + IMPORTANT NEWS + 7-DAY MOMENTUM */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <div className="lg:col-span-5 flex flex-col gap-5">
          {/* Stoic Mentor Card */}
          <section className="rounded-3xl bg-white dark:bg-[#101722] border border-slate-200 dark:border-slate-800 p-6 flex flex-col justify-between gap-4">
            <div>
              <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                Stoic Philosophy · {quote.theme}
              </p>
              <blockquote className="mt-2.5 text-base font-medium text-slate-900 dark:text-white leading-snug">
                “{quote.text}”
              </blockquote>
              <p className="mt-1.5 text-xs font-mono text-teal-600 dark:text-teal-400">
                — {quote.author}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() =>
                  speakingStoic ? onStopSpeaking() : onSpeakBriefing(`${quote.text} — ${quote.author}.`)
                }
                className={`h-9 px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 ${
                  speakingStoic
                    ? 'bg-rose-600 text-white hover:bg-rose-700'
                    : 'bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950'
                }`}
              >
                {speakingStoic ? (
                  <>
                    <Square className="w-3 h-3 fill-current" />
                    Stop Voice
                  </>
                ) : (
                  <>
                    <Volume2 className="w-3.5 h-3.5" />
                    Hear Voice
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={loadingAIQuote}
                onClick={handleAIQuote}
                className="h-9 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 hover:border-teal-500/50 disabled:opacity-60"
              >
                <Sparkles className="w-3.5 h-3.5 text-teal-500" />
                {loadingAIQuote ? 'Thinking…' : 'AI Drop'}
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

          {/* Top 3 Important News */}
          <section className="flex-1 rounded-3xl bg-white dark:bg-[#101722] border border-slate-200 dark:border-slate-800 p-6 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Newspaper className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Top 3 Global Headlines
                </h2>
              </div>
              <button
                type="button"
                onClick={loadNews}
                disabled={loadingNews}
                className="text-xs font-semibold text-teal-600 dark:text-teal-400 hover:underline inline-flex items-center gap-1 disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${loadingNews ? 'animate-spin' : ''}`} />
                {news.length === 0 ? 'Load' : 'Refresh'}
              </button>
            </div>
            {newsError ? (
              <p className="text-xs text-rose-500">{newsError}</p>
            ) : news.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Tap Load to fetch today’s 3 most important headlines with zero social noise.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {news.map((item, idx) => (
                  <li key={idx} className="py-2 text-xs text-slate-700 dark:text-slate-200 leading-snug">
                    <span className="font-mono font-semibold text-teal-600 dark:text-teal-400 mr-2">
                      {item.category}
                    </span>
                    <span>{item.title}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {/* 7-Day Momentum Chart */}
        <section className="lg:col-span-7 rounded-3xl bg-white dark:bg-[#101722] border border-slate-200 dark:border-slate-800 p-6 flex flex-col justify-between">
          <div className="flex items-baseline justify-between mb-4">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">7-Day Momentum</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Daily habit completion percentage
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('charts')}
              className="text-xs font-semibold text-teal-600 dark:text-teal-400 hover:underline inline-flex items-center gap-1"
            >
              Full Analytics <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <BarChart points={momentumPoints} goal={80} unit="%" height={220} />
        </section>
      </div>

      {/* 5. REFINED TOOL DIRECTORY STRIP (Clean Hairline Index) */}
      <section className="rounded-3xl bg-white dark:bg-[#101722] border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">Workspace Directory</h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">All trackers & modules</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-px bg-slate-100 dark:bg-slate-800">
          {toolLinks.map((tool) => {
            const Icon = tool.icon;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => onNavigate(tool.id)}
                className="p-4 text-left bg-white dark:bg-[#101722] hover:bg-slate-50 dark:hover:bg-[#151E2C] transition-colors flex items-center gap-3 min-h-[64px]"
              >
                <Icon className={`w-4 h-4 shrink-0 ${tool.accent}`} />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                    {tool.label}
                  </p>
                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                    {tool.stat}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>
      {detailHabit && onSetHabitDetail && (
        <HabitDetailSheet
          habit={detailHabit}
          dateKey={selectedDate}
          detail={data.habitDetails?.[`${selectedDate}:${detailHabit.id}`]}
          photoUrl={(() => {
            const pid = data.habitDetails?.[`${selectedDate}:${detailHabit.id}`]?.photoId;
            return pid ? (proofById(data.proofs, pid)?.dataUrl || undefined) : undefined;
          })()}
          onClose={() => setDetailHabit(null)}
          onSave={onSetHabitDetail}
          onAddProof={onAddProof}
        />
      )}
    </div>
  );
};
