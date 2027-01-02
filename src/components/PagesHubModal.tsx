import React, { useEffect, useMemo, useState } from 'react';
import { skincareStreak } from '../utils/skincare';
import {
  Ban,
  BarChart3,
  Music,
  Pill,
  ScrollText,
  Bell,
  CalendarDays,
  Sparkles,
  BookOpen,
  Images,
  CheckSquare,
  Droplets,
  Dumbbell,
  Flame,
  Flag,
  Hash,
  Home,
  Mic,
  Moon,
  Repeat,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  Smartphone,
  Timer,
  Utensils,
  Wind,
  X,
} from 'lucide-react';
import { CoreData, NavTab } from '../types/core';
import { emptyDailyMetrics, isHabitComplete, toDateKey } from '../utils/date';
import { EXERCISES } from '../data/exercises';

interface PagesHubModalProps {
  open: boolean;
  activeTab: NavTab;
  data: CoreData;
  onSelect: (tab: NavTab) => void;
  onClose: () => void;
  onOpenPanic?: () => void;
}

interface HubItem {
  id: NavTab;
  label: string;
  subtitle: string;
  icon: typeof Home;
  tint: string;
}

export const PagesHubModal: React.FC<PagesHubModalProps> = ({
  open,
  activeTab,
  data,
  onSelect,
  onClose,
  onOpenPanic,
}) => {
  const [query, setQuery] = useState('');

  const todayKey = toDateKey();
  const metrics = data.dailyLogs[todayKey] || emptyDailyMetrics();
  const dayHabits = data.habitLogs[todayKey] || {};
  const habitsDone = data.habits.filter((h) => isHabitComplete(h, dayHabits[h.id])).length;
  const openTasks = data.tasks.filter((t) => !t.completed).length;
  const routineStepsDone = data.routines.reduce((sum, r) => sum + r.steps.filter((s) => s.done).length, 0);
  const routineStepsTotal = data.routines.reduce((sum, r) => sum + r.steps.length, 0);
  const todayMeals = (data.meals || []).filter((m) => m.date === todayKey);
  const todayCalories = todayMeals.reduce((s, m) => s + (m.calories || 0), 0);
  const todayProtein = todayMeals.reduce((s, m) => s + (m.proteinGrams || 0), 0);

  const quickLaunch: Array<{ id: NavTab; label: string; icon: typeof Droplets; badge: string }> = [
    { id: 'discipline', label: 'Discipline', icon: Shield, badge: 'HQ' },
    { id: 'quit', label: 'Quit & Bed', icon: Ban, badge: `${(data.quitHabits || []).length} clocks` },
    { id: 'water', label: 'Water', icon: Droplets, badge: `${(metrics.waterMl / 1000).toFixed(1)}/6L` },
    { id: 'breathing', label: 'Breathe', icon: Wind, badge: '6 paces' },
    { id: 'meals', label: 'Macros', icon: Utensils, badge: `${todayProtein}g P` },
    { id: 'gym', label: 'Bed / Home', icon: Dumbbell, badge: '6 modes' },
    { id: 'sleep', label: 'Alarm', icon: Moon, badge: '30m lock' },
    { id: 'reminders', label: 'Alerts', icon: Bell, badge: `${data.reminders.filter((r) => r.enabled).length}` },
    { id: 'schedule', label: 'Smart schedule', icon: CalendarDays, badge: `${(data.schedule || []).length} events` },
    { id: 'skincare', label: 'Skincare', icon: Sparkles, badge: data.skincare ? `${skincareStreak(data.skincare)}d streak` : 'new' },
    { id: 'habits', label: 'Habits', icon: Flame, badge: `${habitsDone}/${data.habits.length}` },
    { id: 'charts', label: 'Charts', icon: BarChart3, badge: 'Trends' },
    { id: 'settings', label: 'Settings', icon: Settings, badge: 'Limits' },
  ];

  const groups: Array<{ title: string; items: HubItem[] }> = [
    {
      title: 'Overview',
      items: [
        {
          id: 'today',
          label: 'Home Cockpit',
          subtitle: 'Live dashboard',
          icon: Home,
          tint: 'text-teal-600 dark:text-teal-400',
        },
        {
          id: 'discipline',
          label: 'Discipline HQ',
          subtitle: 'Score · Contracts · Proof',
          icon: Shield,
          tint: 'text-rose-600 dark:text-rose-400',
        },
        {
          id: 'quit',
          label: 'Quit & Bed Escape',
          subtitle: 'Addictions · Garlic · Bed Escape',
          icon: Ban,
          tint: 'text-rose-600 dark:text-rose-400',
        },
        {
          id: 'ai',
          label: 'AI Voice Coach',
          subtitle: 'Real-time male coach',
          icon: Mic,
          tint: 'text-teal-600 dark:text-teal-400',
        },
      ],
    },
    {
      title: 'Daily Growth',
      items: [
        {
          id: 'habits',
          label: 'Habits',
          subtitle: `${habitsDone}/${data.habits.length} done`,
          icon: Flame,
          tint: 'text-teal-600 dark:text-teal-400',
        },
        {
          id: 'counters',
          label: 'Counters',
          subtitle: `${data.counters.length} trackers`,
          icon: Hash,
          tint: 'text-indigo-500',
        },
        {
          id: 'tasks',
          label: 'To-Do Tasks',
          subtitle: `${openTasks} open`,
          icon: CheckSquare,
          tint: 'text-slate-700 dark:text-slate-200',
        },
        {
          id: 'routines',
          label: 'Routines',
          subtitle: `${routineStepsDone}/${routineStepsTotal} steps`,
          icon: Repeat,
          tint: 'text-emerald-500',
        },
        {
          id: 'goals',
          label: 'Life Goals',
          subtitle: `${data.goals.length} active`,
          icon: Flag,
          tint: 'text-amber-500',
        },
      ],
    },
    {
      title: 'Body, Food & Training',
      items: [
        {
          id: 'meals',
          label: 'Meals & Care',
          subtitle: `${todayCalories} kcal · ${todayProtein}g P`,
          icon: Utensils,
          tint: 'text-amber-500',
        },
        {
          id: 'water',
          label: 'Water Intake',
          subtitle: `${(metrics.waterMl / 1000).toFixed(1)}L / ${(data.settings.waterGoalMl / 1000).toFixed(1)}L`,
          icon: Droplets,
          tint: 'text-sky-500',
        },
        {
          id: 'breathing',
          label: 'Breathing Studio',
          subtitle: '60fps + AI voice',
          icon: Wind,
          tint: 'text-teal-500',
        },
        {
          id: 'gym',
          label: 'Workout & Yoga',
          subtitle: `${EXERCISES.length} home & bed moves`,
          icon: Dumbbell,
          tint: 'text-emerald-500',
        },
        {
          id: 'sleep',
          label: 'Sleep & Alarm',
          subtitle: 'Sounds · 30m unlock',
          icon: Moon,
          tint: 'text-indigo-500',
        },
        {
          id: 'medicines',
          label: 'Medicines',
          subtitle: `${(data.medicines || []).length} scheduled · AI analysis`,
          icon: Pill,
          tint: 'text-rose-500',
        },
        {
          id: 'timers',
          label: 'Timers & HIIT',
          subtitle: 'HIIT · Stopwatch',
          icon: Timer,
          tint: 'text-amber-500',
        },
        {
          id: 'reminders',
          label: 'Reminders',
          subtitle: `${data.reminders.filter((r) => r.enabled).length} active`,
          icon: Bell,
          tint: 'text-indigo-500',
        },
        {
          id: 'schedule',
          label: 'Smart schedule',
          subtitle: 'Your day on one line — the coach moves it when plans change',
          icon: CalendarDays,
          tint: 'text-teal-500',
        },
        {
          id: 'skincare',
          label: 'Skincare & hygiene',
          subtitle: 'AM / PM routine with pictures, times and a streak',
          icon: Sparkles,
          tint: 'text-rose-500',
        },
      ],
    },
    {
      title: 'Insights & Controls',
      items: [
        {
          id: 'music',
          label: 'Music',
          subtitle: `${(data.musicTracks || []).length} tracks · procedural mixes`,
          icon: Music,
          tint: 'text-fuchsia-500',
        },
        {
          id: 'scripts',
          label: 'AI Scripts',
          subtitle: `${(data.scripts || []).length} to read aloud`,
          icon: ScrollText,
          tint: 'text-teal-600 dark:text-teal-400',
        },
        {
          id: 'charts',
          label: 'Charts & Growth',
          subtitle: 'Trends & heatmaps',
          icon: BarChart3,
          tint: 'text-teal-600 dark:text-teal-400',
        },
        {
          id: 'focus',
          label: 'Focus Timer',
          subtitle: `${metrics.focusMinutes}m today`,
          icon: Timer,
          tint: 'text-amber-500',
        },
        {
          id: 'journal',
          label: 'Journal',
          subtitle: `${data.journal.length} entries`,
          icon: BookOpen,
          tint: 'text-sky-500',
        },
        {
          id: 'journey',
          label: 'Journey',
          subtitle: `${(data.proofs || []).length} photos kept`,
          icon: Images,
          tint: 'text-teal-600 dark:text-teal-400',
        },
        {
          id: 'settings',
          label: 'Settings',
          subtitle: `${metrics.screenTimeHours || 0}/${data.settings.screenTimeLimitHours ?? 3}h screen`,
          icon: Smartphone,
          tint: 'text-slate-600 dark:text-slate-300',
        },
      ],
    },
  ];

  const q = query.trim().toLowerCase();
  const filteredGroups = useMemo(() => {
    if (!q) return groups;
    return groups
      .map((g) => ({
        ...g,
        items: g.items.filter(
          (item) =>
            item.label.toLowerCase().includes(q) || item.subtitle.toLowerCase().includes(q)
        ),
      }))
      .filter((g) => g.items.length > 0);
  }, [q, groups]);

  // Forget the search when the hub closes so it always reopens fresh.
  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 md:hidden flex flex-col justify-end bg-slate-950/60 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="All Core Pages"
    >
      <div
        className="max-h-[89vh] w-full rounded-t-[2rem] bg-[#F5F7FA] dark:bg-[#0F151D] border-t border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden animate-slide-up"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 space-y-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121820]">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">Command Hub</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                1 tap to jump anywhere without cluttering your bottom bar
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close pages menu"
              className="h-10 w-10 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* 1-Tap Horizontal Quick Strip for every key hidden module */}
          <div className="flex flex-wrap items-center gap-2 pb-0.5">
            {onOpenPanic && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenPanic();
                }}
                className="shrink-0 px-3 py-2 rounded-2xl border bg-rose-600 border-rose-600 text-white flex items-center gap-1.5"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                <span className="text-xs font-bold whitespace-nowrap">Panic Reset</span>
              </button>
            )}
            {quickLaunch.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelect(item.id);
                    onClose();
                  }}
                  className={`shrink-0 px-3 py-2 rounded-2xl border flex items-center gap-2 transition ${
                    active
                      ? 'bg-teal-600 border-teal-600 text-white'
                      : 'bg-slate-50 dark:bg-[#0D131B] border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span className="text-xs font-semibold whitespace-nowrap">{item.label}</span>
                  <span
                    className={`text-[10px] font-mono ${
                      active ? 'text-teal-100' : 'text-slate-400'
                    }`}
                  >
                    {item.badge}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search spaces (water, macros, bed, room, alarm)…"
              className="w-full pl-10 pr-4 h-10 rounded-2xl bg-slate-100 dark:bg-slate-800/80 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>
        </div>

        <div className="overflow-y-auto px-4 py-5 space-y-6 pb-10">
          {filteredGroups.length === 0 && (
            <p className="px-1 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No modules match “{query.trim()}”.
            </p>
          )}
          {filteredGroups.map((group) => (
            <section key={group.title} className="space-y-2.5">
              <h3 className="px-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {group.title}
              </h3>
              <div className="grid grid-cols-2 gap-2.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onSelect(item.id);
                        onClose();
                      }}
                      className={`text-left p-3.5 rounded-2xl border transition-colors flex items-start gap-3 ${
                        active
                          ? 'bg-teal-50 dark:bg-teal-500/15 border-teal-500/60'
                          : 'bg-white dark:bg-[#121820] border-slate-200 dark:border-slate-800 hover:border-teal-500/40'
                      }`}
                    >
                      <Icon className={`w-5 h-5 mt-0.5 shrink-0 ${item.tint}`} />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {item.label}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
                          {item.subtitle}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
};
