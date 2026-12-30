import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  Bell,
  BookOpen,
  CheckSquare,
  Droplets,
  Dumbbell,
  Flame,
  Flag,
  Hash,
  Home,
  Mic,
  Moon,
  Search,
  Settings,
  Timer,
  Utensils,
  Wind,
  X,
} from 'lucide-react';
import { CoreData, NavTab } from '../types/core';
import { emptyDailyMetrics, isHabitComplete, toDateKey } from '../utils/date';

interface PagesHubModalProps {
  open: boolean;
  activeTab: NavTab;
  data: CoreData;
  onSelect: (tab: NavTab) => void;
  onClose: () => void;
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
}) => {
  const [query, setQuery] = useState('');

  const todayKey = toDateKey();
  const metrics = data.dailyLogs[todayKey] || emptyDailyMetrics();
  const dayHabits = data.habitLogs[todayKey] || {};
  const habitsDone = data.habits.filter((h) => isHabitComplete(h, dayHabits[h.id])).length;
  const openTasks = data.tasks.filter((t) => !t.completed).length;
  const todayMealsCount = (data.meals || []).filter((m) => m.date === todayKey).length;

  const groups: Array<{ title: string; items: HubItem[] }> = [
    {
      title: 'Overview',
      items: [
        {
          id: 'today',
          label: 'Home',
          subtitle: 'Live dashboard',
          icon: Home,
          tint: 'text-teal-600 dark:text-teal-400',
        },
        {
          id: 'ai',
          label: 'AI Voice Coach',
          subtitle: 'Talk with barge-in',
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
          id: 'goals',
          label: 'Life Goals',
          subtitle: `${data.goals.length} active`,
          icon: Flag,
          tint: 'text-amber-500',
        },
      ],
    },
    {
      title: 'Body & Training',
      items: [
        {
          id: 'water',
          label: 'Water Intake',
          subtitle: `${(metrics.waterMl / 1000).toFixed(1)}L today`,
          icon: Droplets,
          tint: 'text-sky-500',
        },
        {
          id: 'breathing',
          label: 'Breathing',
          subtitle: '4 guided paces',
          icon: Wind,
          tint: 'text-teal-500',
        },
        {
          id: 'meals',
          label: 'Meals & Care',
          subtitle: `${todayMealsCount} meals · care`,
          icon: Utensils,
          tint: 'text-amber-500',
        },
        {
          id: 'gym',
          label: 'Workout & Yoga',
          subtitle: '15 male 3D demos',
          icon: Dumbbell,
          tint: 'text-emerald-500',
        },
        {
          id: 'sleep',
          label: 'Sleep & Alarm',
          subtitle: 'Sounds · 30m alarm',
          icon: Moon,
          tint: 'text-indigo-500',
        },
        {
          id: 'timers',
          label: 'Timers',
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
      ],
    },
    {
      title: 'Insights & Tools',
      items: [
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
          id: 'settings',
          label: 'Settings & Install',
          subtitle: 'Backup & modules',
          icon: Settings,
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
        className="max-h-[88vh] w-full rounded-t-[2rem] bg-[#F5F7FA] dark:bg-[#0F151D] border-t border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden animate-slide-up"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 space-y-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121820]">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">Command Hub</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                17 dedicated spaces across Core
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
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search pages (e.g. yoga, meals, sleep, alarm)…"
              className="w-full pl-10 pr-4 h-10 rounded-2xl bg-slate-100 dark:bg-slate-800/80 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>
        </div>

        <div className="overflow-y-auto px-4 py-5 space-y-6 pb-10">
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
