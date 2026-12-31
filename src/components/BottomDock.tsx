import React, { useEffect, useRef } from 'react';
import {
  Ban,
  BarChart3,
  Bell,
  BookOpen,
  CheckSquare,
  Droplets,
  Dumbbell,
  Flag,
  Flame,
  Grid2x2,
  Hash,
  Home,
  Mic,
  Moon,
  Music,
  Pill,
  Repeat,
  ScrollText,
  Settings,
  Shield,
  ShieldAlert,
  Timer,
  Utensils,
  Wind,
  Zap,
} from 'lucide-react';
import { NavTab } from '../types/core';

interface BottomDockProps {
  activeTab: NavTab;
  onSelect: (tab: NavTab) => void;
  onOpenAllPages: () => void;
  onOpenPanic?: () => void;
}

const ONE_CLICK_MODULES: Array<{
  id: NavTab;
  label: string;
  icon: typeof Dumbbell;
  activeClass: string;
  barClass: string;
}> = [
  { id: 'discipline', label: 'Discipline', icon: Shield, activeClass: 'text-rose-600 dark:text-rose-400', barClass: 'bg-rose-500' },
  { id: 'quit', label: 'Quit', icon: Ban, activeClass: 'text-rose-600 dark:text-rose-400', barClass: 'bg-rose-500' },
  { id: 'gym', label: 'Train', icon: Dumbbell, activeClass: 'text-emerald-600 dark:text-emerald-400', barClass: 'bg-emerald-500' },
  { id: 'water', label: 'Water', icon: Droplets, activeClass: 'text-sky-600 dark:text-sky-400', barClass: 'bg-sky-500' },
  { id: 'breathing', label: 'Breathe', icon: Wind, activeClass: 'text-teal-600 dark:text-teal-400', barClass: 'bg-teal-500' },
  { id: 'meals', label: 'Fuel', icon: Utensils, activeClass: 'text-amber-600 dark:text-amber-400', barClass: 'bg-amber-500' },
  { id: 'habits', label: 'Habits', icon: Flame, activeClass: 'text-teal-600 dark:text-teal-400', barClass: 'bg-teal-500' },
  { id: 'tasks', label: 'Tasks', icon: CheckSquare, activeClass: 'text-slate-900 dark:text-white', barClass: 'bg-slate-900 dark:bg-teal-400' },
  { id: 'routines', label: 'Routines', icon: Repeat, activeClass: 'text-emerald-600 dark:text-emerald-400', barClass: 'bg-emerald-500' },
  { id: 'sleep', label: 'Sleep', icon: Moon, activeClass: 'text-indigo-600 dark:text-indigo-400', barClass: 'bg-indigo-500' },
  { id: 'medicines', label: 'Meds', icon: Pill, activeClass: 'text-rose-600 dark:text-rose-400', barClass: 'bg-rose-500' },
  { id: 'music', label: 'Music', icon: Music, activeClass: 'text-fuchsia-600 dark:text-fuchsia-400', barClass: 'bg-fuchsia-500' },
  { id: 'scripts', label: 'Scripts', icon: ScrollText, activeClass: 'text-teal-600 dark:text-teal-400', barClass: 'bg-teal-500' },
  { id: 'timers', label: 'Timers', icon: Timer, activeClass: 'text-amber-600 dark:text-amber-400', barClass: 'bg-amber-500' },
  { id: 'reminders', label: 'Alerts', icon: Bell, activeClass: 'text-indigo-600 dark:text-indigo-400', barClass: 'bg-indigo-500' },
  { id: 'goals', label: 'Goals', icon: Flag, activeClass: 'text-amber-600 dark:text-amber-400', barClass: 'bg-amber-500' },
  { id: 'counters', label: 'Counters', icon: Hash, activeClass: 'text-indigo-600 dark:text-indigo-400', barClass: 'bg-indigo-500' },
  { id: 'focus', label: 'Focus', icon: Zap, activeClass: 'text-teal-600 dark:text-teal-400', barClass: 'bg-teal-500' },
  { id: 'charts', label: 'Charts', icon: BarChart3, activeClass: 'text-teal-600 dark:text-teal-400', barClass: 'bg-teal-500' },
  { id: 'journal', label: 'Journal', icon: BookOpen, activeClass: 'text-sky-600 dark:text-sky-400', barClass: 'bg-sky-500' },
  { id: 'settings', label: 'Settings', icon: Settings, activeClass: 'text-slate-900 dark:text-white', barClass: 'bg-slate-900 dark:bg-teal-400' },
];

export const BottomDock: React.FC<BottomDockProps> = ({
  activeTab,
  onSelect,
  onOpenAllPages,
  onOpenPanic,
}) => {
  const activeBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    activeBtnRef.current?.scrollIntoView({
      inline: 'center',
      block: 'nearest',
      behavior: 'smooth',
    });
  }, [activeTab]);

  return (
    <div className="md:hidden fixed bottom-0 left-0 right-0 z-40 pointer-events-none px-2.5 pb-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      <nav
        aria-label="Primary mobile navigation"
        className="pointer-events-auto relative mx-auto max-w-lg h-[66px] rounded-[1.5rem] bg-white/95 dark:bg-[#0B121C]/95 backdrop-blur-2xl border border-slate-200/90 dark:border-teal-500/20 shadow-[0_14px_40px_-10px_rgba(15,23,42,0.32)] dark:shadow-[0_16px_48px_-8px_rgba(0,0,0,0.82)] flex items-center px-1.5 gap-1"
      >
        {/* Pinned Left: Home */}
        <button
          type="button"
          onClick={() => onSelect('today')}
          className={`relative shrink-0 min-w-[48px] h-[52px] flex flex-col items-center justify-center gap-0.5 rounded-2xl transition-all active:scale-95 ${
            activeTab === 'today'
              ? 'bg-teal-50 dark:bg-teal-500/15 text-teal-600 dark:text-teal-400'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          {activeTab === 'today' && (
            <span className="w-5 h-0.5 rounded-full bg-teal-500 mb-0.5" />
          )}
          <Home className={`w-[19px] h-[19px] ${activeTab === 'today' ? 'stroke-[2.5]' : ''}`} />
          <span className="text-[10px] font-semibold tracking-tight whitespace-nowrap">Home</span>
        </button>

        {/* Divider */}
        <div className="w-px h-8 bg-slate-200/80 dark:bg-slate-800 shrink-0" aria-hidden="true" />

        {/* Scrollable 1-Click Direct Module Rail */}
        <div className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto no-scrollbar px-0.5 snap-x">
          {onOpenPanic && (
            <button
              type="button"
              onClick={onOpenPanic}
              className="relative shrink-0 snap-start min-w-[50px] h-[52px] px-1.5 flex flex-col items-center justify-center gap-0.5 rounded-2xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 active:scale-95 transition-all"
            >
              <ShieldAlert className="w-[18px] h-[18px]" />
              <span className="text-[10px] font-bold tracking-tight whitespace-nowrap">Panic</span>
            </button>
          )}
          {ONE_CLICK_MODULES.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                ref={active ? activeBtnRef : undefined}
                type="button"
                onClick={() => onSelect(item.id)}
                className={`relative shrink-0 snap-start min-w-[52px] h-[52px] px-1.5 flex flex-col items-center justify-center gap-0.5 rounded-2xl transition-all active:scale-95 ${
                  active
                    ? `bg-slate-100/90 dark:bg-slate-800/80 ${item.activeClass}`
                    : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100/60 dark:hover:bg-slate-800/50'
                }`}
              >
                {active && <span className={`w-5 h-0.5 rounded-full ${item.barClass} mb-0.5`} />}
                <Icon className={`w-[18px] h-[18px] ${active ? 'stroke-[2.4]' : ''}`} />
                <span className="text-[10px] font-semibold tracking-tight whitespace-nowrap">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>

        {/* Divider */}
        <div className="w-px h-8 bg-slate-200/80 dark:bg-slate-800 shrink-0" aria-hidden="true" />

        {/* Pinned Right: AI Voice Coach + All Hub */}
        <div className="shrink-0 flex items-center gap-1">
          <button
            type="button"
            onClick={() => onSelect('ai')}
            aria-label="Open Core AI Voice Coach"
            className={`min-w-[50px] h-[52px] rounded-2xl flex flex-col items-center justify-center gap-0.5 transition-all active:scale-95 ${
              activeTab === 'ai'
                ? 'bg-gradient-to-br from-teal-400 via-emerald-500 to-cyan-500 text-white shadow-md shadow-teal-500/40'
                : 'bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 shadow-sm'
            }`}
          >
            <Mic className="w-[18px] h-[18px]" />
            <span className="text-[10px] font-bold tracking-tight whitespace-nowrap">Coach</span>
          </button>

          <button
            type="button"
            onClick={onOpenAllPages}
            aria-label="Open All Modules Grid"
            className="min-w-[44px] h-[52px] rounded-2xl flex flex-col items-center justify-center gap-0.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-all active:scale-95"
          >
            <Grid2x2 className="w-[18px] h-[18px]" />
            <span className="text-[10px] font-semibold tracking-tight whitespace-nowrap">All</span>
          </button>
        </div>
      </nav>
    </div>
  );
};
