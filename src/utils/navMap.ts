/**
 * v9: one source of truth for every page in Core — the order, the icon, the colour, the group it
 * belongs to and the live badge the sidebar / dock / pages hub show next to it. Before this the
 * three navigations each kept their own list (and the hub showed made-up badges like "6 modes").
 */
import type { LucideIcon } from 'lucide-react';
import {
  Ban,
  BarChart3,
  Bell,
  BookOpen,
  CalendarDays,
  CheckSquare,
  Droplets,
  Dumbbell,
  Flag,
  Flame,
  Hash,
  Home,
  Images,
  Mic,
  Moon,
  Music,
  Pill,
  Repeat,
  ScrollText,
  Settings,
  Shield,
  Sparkles,
  Timer,
  UserRound,
  Utensils,
  Wind,
  Zap,
} from 'lucide-react';
import type { CoreData, NavTab } from '../types/core';
import { isHabitComplete } from './date';

export interface NavItemDef {
  id: NavTab;
  label: string;
  /** Short label for the dock (fits a 390 px screen). */
  short: string;
  icon: LucideIcon;
  tint: string;
  /** What the page is for (hub subtitle when no live badge exists). */
  description: string;
  /** Live badge key; resolved by `navBadges`. */
  badge?: keyof ReturnType<typeof navBadges>;
}

export interface NavGroupDef {
  id: string;
  title: string;
  items: NavItemDef[];
  /** Start folded — the user opens it when they need it. */
  folded?: boolean;
}

const T = {
  teal: 'text-teal-600 dark:text-teal-400',
  emerald: 'text-emerald-600 dark:text-emerald-400',
  indigo: 'text-indigo-600 dark:text-indigo-400',
  sky: 'text-sky-600 dark:text-sky-400',
  rose: 'text-rose-600 dark:text-rose-400',
  amber: 'text-amber-600 dark:text-amber-400',
  violet: 'text-violet-600 dark:text-violet-400',
  slate: 'text-slate-700 dark:text-slate-200',
  fuchsia: 'text-fuchsia-600 dark:text-fuchsia-400',
};

export const NAV_GROUPS: NavGroupDef[] = [
  {
    id: 'today',
    title: 'Today',
    items: [
      { id: 'today', label: 'Home', short: 'Home', icon: Home, tint: T.teal, description: 'Your day on one screen' },
      { id: 'avatar', label: 'My Avatar', short: 'Avatar', icon: UserRound, tint: T.teal, description: 'The body your discipline builds', badge: 'avatar' },
      { id: 'ai', label: 'AI Voice Coach', short: 'Coach', icon: Mic, tint: T.teal, description: 'Talk, plan, control every page' },
      { id: 'schedule', label: 'Smart Schedule', short: 'Schedule', icon: CalendarDays, tint: T.teal, description: 'Your day on one line', badge: 'schedule' },
      { id: 'reminders', label: 'Reminders', short: 'Alerts', icon: Bell, tint: T.indigo, description: 'Nothing gets missed', badge: 'reminders' },
      { id: 'tasks', label: 'To-Do Tasks', short: 'Tasks', icon: CheckSquare, tint: T.slate, description: 'What has to get done', badge: 'tasks' },
    ],
  },
  {
    id: 'build',
    title: 'Build',
    folded: true,
    items: [
      { id: 'habits', label: 'Habits', short: 'Habits', icon: Flame, tint: T.teal, description: 'Daily streaks', badge: 'habits' },
      { id: 'routines', label: 'Routines', short: 'Routines', icon: Repeat, tint: T.emerald, description: 'Timed morning & evening steps', badge: 'routines' },
      { id: 'goals', label: 'Life Goals', short: 'Goals', icon: Flag, tint: T.amber, description: 'Targets the coach tracks', badge: 'goals' },
      { id: 'counters', label: 'Counters', short: 'Counters', icon: Hash, tint: T.indigo, description: 'Anything you count', badge: 'counters' },
      { id: 'books', label: 'Reading Studio', short: 'Read', icon: BookOpen, tint: T.violet, description: 'Pages, e-books, chapter guides', badge: 'books' },
      { id: 'focus', label: 'Focus Timer', short: 'Focus', icon: Zap, tint: T.amber, description: 'Deep work sessions', badge: 'focus' },
    ],
  },
  {
    id: 'body',
    title: 'Body',
    folded: true,
    items: [
      { id: 'water', label: 'Water', short: 'Water', icon: Droplets, tint: T.sky, description: 'Drink timeline & patterns', badge: 'water' },
      { id: 'gym', label: 'Workout & Yoga', short: 'Train', icon: Dumbbell, tint: T.emerald, description: 'Sets, PRs, achievements', badge: 'gym' },
      { id: 'meals', label: 'Meals', short: 'Fuel', icon: Utensils, tint: T.amber, description: 'Calories & macros', badge: 'meals' },
      { id: 'skincare', label: 'Skincare & Shower', short: 'Care', icon: Sparkles, tint: T.rose, description: 'AM / PM care + shower advice', badge: 'skincare' },
      { id: 'sleep', label: 'Sleep & Alarm', short: 'Sleep', icon: Moon, tint: T.indigo, description: 'Sleep, wake alarm', badge: 'sleep' },
      { id: 'medicines', label: 'Medicines', short: 'Meds', icon: Pill, tint: T.rose, description: 'Doses & stock', badge: 'medicines' },
      { id: 'breathing', label: 'Breathing', short: 'Breathe', icon: Wind, tint: T.teal, description: 'Guided breathing with AI voice', badge: 'breathing' },
    ],
  },
  {
    id: 'mind',
    title: 'Mind & Tools',
    folded: true,
    items: [
      { id: 'journal', label: 'Journal', short: 'Journal', icon: BookOpen, tint: T.sky, description: 'Wins, lessons, gratitude', badge: 'journal' },
      { id: 'scripts', label: 'AI Scripts', short: 'Scripts', icon: ScrollText, tint: T.teal, description: 'Voice-over library', badge: 'scripts' },
      { id: 'music', label: 'Music', short: 'Music', icon: Music, tint: T.fuchsia, description: 'Focus & gym stations', badge: 'music' },
      { id: 'timers', label: 'Timers & HIIT', short: 'Timers', icon: Timer, tint: T.amber, description: 'Stopwatch & intervals' },
    ],
  },
  {
    id: 'review',
    title: 'Review',
    folded: true,
    items: [
      { id: 'journey', label: 'Journey', short: 'Journey', icon: Images, tint: T.teal, description: 'Calendar of every day', badge: 'journey' },
      { id: 'charts', label: 'Charts & Growth', short: 'Charts', icon: BarChart3, tint: T.teal, description: 'Trends & heatmaps' },
      { id: 'discipline', label: 'Discipline HQ', short: 'Discipline', icon: Shield, tint: T.rose, description: 'Score · contracts · proof', badge: 'discipline' },
      { id: 'quit', label: 'Quit & Bed Escape', short: 'Quit', icon: Ban, tint: T.rose, description: 'Addiction clocks', badge: 'quit' },
    ],
  },
  {
    id: 'system',
    title: 'System',
    folded: true,
    items: [{ id: 'settings', label: 'Settings', short: 'Settings', icon: Settings, tint: T.slate, description: 'AI keys, alarms, install' }],
  },
];

export const NAV_ITEMS: Partial<Record<NavTab, NavItemDef>> = Object.fromEntries(NAV_GROUPS.flatMap((g) => g.items.map((i) => [i.id, i])));

export const DOCK_ORDER: NavTab[] = ['avatar', 'discipline', 'quit', 'gym', 'water', 'breathing', 'meals', 'habits', 'tasks', 'routines', 'sleep', 'medicines', 'music', 'scripts', 'timers', 'reminders', 'schedule', 'skincare', 'goals', 'counters', 'focus', 'charts', 'journal', 'journey', 'settings', 'books'];

/** Live numbers behind every navigation badge (one place, used by the sidebar, the dock and the hub). */
export function navBadges(data: CoreData, today: string) {
  const m = data.dailyLogs[today];
  const log = data.habitLogs[today] || {};
  const habits = data.habits || [];
  const habitsDone = habits.filter((h) => isHabitComplete(h, log[h.id])).length;
  const openTasks = (data.tasks || []).filter((t) => !t.completed).length;
  const dueToday = (data.reminders || []).filter((r) => r.enabled && (!r.repeatDays?.length || r.repeatDays.includes(new Date(`${today}T12:00:00`).getDay())) && (!r.oneOffDate || r.oneOffDate >= today)).length;
  const goal = data.settings.waterGoalMl || 2500;
  const waterPct = Math.min(999, Math.round(((m?.waterMl || 0) / goal) * 100));
  const pagesToday = (data.books || []).reduce((s, b) => s + b.logs.filter((l) => l.date === today).reduce((x, l) => x + l.pages, 0), 0);
  const readGoal = data.settings.readingGoalPages || 0;
  const routineOpen = (data.routines || []).reduce((n, r) => n + r.steps.filter((s) => !s.done).length, 0);
  const stepsTotal = (data.routines || []).reduce((n, r) => n + r.steps.length, 0);
  const meds = data.medicines || [];
  return {
    habits: habits.length ? `${habitsDone}/${habits.length}` : '',
    tasks: openTasks ? String(openTasks) : '',
    reminders: dueToday ? `${dueToday} today` : '',
    water: `${waterPct}%`,
    books: readGoal ? `${pagesToday}/${readGoal}` : pagesToday ? `${pagesToday}p` : '',
    gym: (() => {
      const todayLogs = (data.workoutLogs || []).some((w) => w.date === today) || (m?.workoutMinutes || 0) > 0;
      return todayLogs ? 'trained' : '';
    })(),
    meals: `${(data.meals || []).filter((x) => x.date === today).reduce((n, x) => n + (x.calories || 0), 0)} kcal`,
    focus: m?.focusMinutes ? `${m.focusMinutes}m` : '',
    routines: stepsTotal ? `${stepsTotal - routineOpen}/${stepsTotal}` : '',
    goals: String((data.goals || []).filter((g) => g.current < g.target).length || ''),
    counters: String((data.counters || []).length || ''),
    schedule: String((data.schedule || []).filter((e) => e.date <= today && (e.endDate || e.date) >= today && !e.doneDates?.[today]).length || ''),
    skincare: data.skincare ? `${(data.skincare.logs?.[today] ? Object.keys(data.skincare.logs[today]).length : 0)} today` : '',
    sleep: data.settings.alarmEnabled ? `${data.settings.wakeTime}` : 'off',
    medicines: meds.length ? `${meds.length}` : '',
    breathing: '',
    journal: String((data.journal || []).filter((j) => j.date === today).length || ''),
    scripts: String((data.scripts || []).length || ''),
    music: String((data.musicTracks || []).length || ''),
    journey: String((data.proofs || []).filter((p) => p.date === today).length || ''),
    discipline: '',
    quit: String((data.quitHabits || []).length || ''),
    avatar: (data.avatar?.profile ? 'synced' : ''),
  };
}
