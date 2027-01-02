import React from 'react';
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
  Grid2x2,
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
  ShieldAlert,
  Sparkles,
  Timer,
  Utensils,
  Wind,
  Zap,
} from 'lucide-react';
import { NavTab } from '../types/core';
import { DOCK_ORDER, NAV_ITEMS } from '../utils/navMap';

interface BottomDockProps {
  activeTab: NavTab;
  onSelect: (tab: NavTab) => void;
  onOpenAllPages: () => void;
  onOpenPanic?: () => void;
}

/** Literal Tailwind classes per colour (Tailwind only generates class names it can see). */
const DOCK_COLORS: Record<string, { activeClass: string; barClass: string }> = {
  teal: { activeClass: 'text-teal-600 dark:text-teal-400', barClass: 'bg-teal-500' },
  emerald: { activeClass: 'text-emerald-600 dark:text-emerald-400', barClass: 'bg-emerald-500' },
  sky: { activeClass: 'text-sky-600 dark:text-sky-400', barClass: 'bg-sky-500' },
  indigo: { activeClass: 'text-indigo-600 dark:text-indigo-400', barClass: 'bg-indigo-500' },
  rose: { activeClass: 'text-rose-600 dark:text-rose-400', barClass: 'bg-rose-500' },
  amber: { activeClass: 'text-amber-600 dark:text-amber-400', barClass: 'bg-amber-500' },
  violet: { activeClass: 'text-violet-600 dark:text-violet-400', barClass: 'bg-violet-500' },
  fuchsia: { activeClass: 'text-fuchsia-600 dark:text-fuchsia-400', barClass: 'bg-fuchsia-500' },
  slate: { activeClass: 'text-slate-900 dark:text-white', barClass: 'bg-slate-900 dark:bg-teal-400' },
};
const DOCK_COLOR_OF: Record<NavTab, keyof typeof DOCK_COLORS> = {
  today: 'teal', avatar: 'teal', ai: 'teal', schedule: 'teal', reminders: 'indigo', tasks: 'slate', habits: 'teal', routines: 'emerald', goals: 'amber', counters: 'indigo', books: 'violet', focus: 'amber',
  water: 'sky', gym: 'emerald', meals: 'amber', skincare: 'rose', sleep: 'indigo', medicines: 'rose', breathing: 'teal', journal: 'sky', scripts: 'teal', music: 'fuchsia', timers: 'amber',
  journey: 'teal', charts: 'teal', discipline: 'rose', quit: 'rose', settings: 'slate',
};

/** Label + icon per module — the dock shows the open module in its context slot (v9: from the shared nav map). */
const MODULES: Array<{ id: NavTab; label: string; icon: Icon; activeClass: string; barClass: string }> = DOCK_ORDER.map((id) => {
  const item = NAV_ITEMS[id];
  return { id, label: item?.short || id, icon: item?.icon || Home, ...DOCK_COLORS[DOCK_COLOR_OF[id]] };
});

type Icon = typeof Dumbbell;


/**
 * v4 phone dock: five fixed slots that always fit a 390 px screen —
 * Home · Panic · (the open module, or Discipline) · Coach · All. No scrolling rail, no clipped labels.
 */
export const BottomDock: React.FC<BottomDockProps> = ({ activeTab, onSelect, onOpenAllPages, onOpenPanic }) => {
  const contextId: NavTab = activeTab !== 'today' && activeTab !== 'ai' ? activeTab : 'discipline';
  const context = MODULES.find((m) => m.id === contextId) || MODULES[0];

  const slot = 'flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 rounded-2xl transition-all active:scale-95';

  return (
    <div className="md:hidden fixed bottom-0 left-0 right-0 z-40 pointer-events-none px-2.5 pb-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      <nav
        aria-label="Primary mobile navigation"
        className="pointer-events-auto relative mx-auto max-w-lg h-[64px] rounded-[1.4rem] bg-white/95 dark:bg-[#0B121C]/95 backdrop-blur-2xl border border-slate-200/90 dark:border-teal-500/20 shadow-[0_14px_40px_-10px_rgba(15,23,42,0.32)] dark:shadow-[0_16px_48px_-8px_rgba(0,0,0,0.82)] flex items-stretch px-1.5"
      >
        <button
          type="button"
          onClick={() => onSelect('today')}
          aria-label="Home"
          className={`${slot} ${activeTab === 'today' ? 'bg-teal-50 dark:bg-teal-500/15 text-teal-600 dark:text-teal-400' : 'text-slate-500 dark:text-slate-400'}`}
        >
          {activeTab === 'today' && <span className="absolute-none w-5 h-0.5 rounded-full bg-teal-500 mb-0.5" />}
          <Home className={`w-[19px] h-[19px] ${activeTab === 'today' ? 'stroke-[2.5]' : ''}`} />
          <span className="text-[10px] font-semibold tracking-tight">Home</span>
        </button>

        {onOpenPanic ? (
          <button
            type="button"
            onClick={onOpenPanic}
            aria-label="Open Panic Reset"
            className={`${slot} bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400`}
          >
            <ShieldAlert className="w-[18px] h-[18px]" />
            <span className="text-[10px] font-bold tracking-tight">Panic</span>
          </button>
        ) : (
          <div className="flex-1 min-w-0" aria-hidden="true" />
        )}

        <button
          type="button"
          onClick={() => onSelect(context.id)}
          aria-label={context.label}
          className={`${slot} ${activeTab === context.id ? `bg-slate-100/90 dark:bg-slate-800/80 ${context.activeClass}` : 'text-slate-500 dark:text-slate-400'}`}
        >
          {activeTab === context.id && <span className={`w-5 h-0.5 rounded-full ${context.barClass} mb-0.5`} />}
          <context.icon className={`w-[18px] h-[18px] ${activeTab === context.id ? 'stroke-[2.4]' : ''}`} />
          <span className="text-[10px] font-semibold tracking-tight truncate max-w-full">{context.label}</span>
        </button>

        <button
          type="button"
          onClick={() => onSelect('ai')}
          aria-label="Open Core AI Voice Coach"
          className={`${slot} mx-0.5 ${
            activeTab === 'ai'
              ? 'bg-gradient-to-br from-teal-400 via-emerald-500 to-cyan-500 text-white shadow-md shadow-teal-500/40'
              : 'bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 shadow-sm'
          }`}
        >
          <Mic className="w-[18px] h-[18px]" />
          <span className="text-[10px] font-bold tracking-tight">Coach</span>
        </button>

        <button
          type="button"
          onClick={onOpenAllPages}
          aria-label="Open All Modules Grid"
          className={`${slot} text-slate-600 dark:text-slate-300`}
        >
          <Grid2x2 className="w-[18px] h-[18px]" />
          <span className="text-[10px] font-semibold tracking-tight">All</span>
        </button>
      </nav>
    </div>
  );
};
