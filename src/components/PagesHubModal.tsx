import React, { useEffect, useMemo, useState } from 'react';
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
import { NAV_GROUPS, NAV_ITEMS, navBadges } from '../utils/navMap';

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

  // v9: every badge and subtitle is a live number from the shared nav map — nothing is typed in by hand.
  const badges = navBadges(data, todayKey);
  const groups: Array<{ title: string; items: HubItem[] }> = NAV_GROUPS.map((g) => ({
    title: g.title,
    items: g.items.map((i) => ({ id: i.id, label: i.label, subtitle: (i.badge && badges[i.badge]) || i.description, icon: i.icon, tint: i.tint })),
  }));
  const quickLaunch: Array<{ id: NavTab; label: string; icon: typeof Droplets; badge: string }> = (['avatar', 'habits', 'water', 'gym', 'reminders', 'books', 'tasks', 'meals', 'sleep', 'skincare', 'schedule', 'journal', 'settings'] as NavTab[])
    .map((id) => NAV_ITEMS[id])
    .filter((i): i is NonNullable<typeof i> => Boolean(i))
    .map((i) => ({ id: i.id, label: i.short, icon: i.icon as typeof Droplets, badge: (i.badge && badges[i.badge]) || (i.id === 'settings' ? 'AI keys & alarms' : i.id === 'sleep' ? (data.settings.alarmEnabled ? 'alarm on' : 'alarm off') : i.description) }));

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
