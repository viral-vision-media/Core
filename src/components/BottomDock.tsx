import React from 'react';
import { Droplets, Dumbbell, Grid2x2, Home, Mic, Wind } from 'lucide-react';
import { NavTab } from '../types/core';

interface BottomDockProps {
  activeTab: NavTab;
  onSelect: (tab: NavTab) => void;
  onOpenAllPages: () => void;
}

export const BottomDock: React.FC<BottomDockProps> = ({
  activeTab,
  onSelect,
  onOpenAllPages,
}) => {
  const navItems: Array<{
    id: NavTab | 'more';
    label: string;
    icon: typeof Home;
    accentText: string;
    accentBar: string;
  }> = [
    {
      id: 'today',
      label: 'Home',
      icon: Home,
      accentText: 'text-teal-600 dark:text-teal-400',
      accentBar: 'bg-teal-500',
    },
    {
      id: 'gym',
      label: 'Train',
      icon: Dumbbell,
      accentText: 'text-emerald-600 dark:text-emerald-400',
      accentBar: 'bg-emerald-500',
    },
    {
      id: 'water',
      label: 'Water',
      icon: Droplets,
      accentText: 'text-sky-600 dark:text-sky-400',
      accentBar: 'bg-sky-500',
    },
    {
      id: 'breathing',
      label: 'Breathe',
      icon: Wind,
      accentText: 'text-cyan-600 dark:text-cyan-400',
      accentBar: 'bg-cyan-500',
    },
    {
      id: 'more',
      label: 'More',
      icon: Grid2x2,
      accentText: 'text-slate-900 dark:text-white',
      accentBar: 'bg-slate-900 dark:bg-teal-400',
    },
  ];

  const isMoreActive = ![
    'today',
    'gym',
    'water',
    'breathing',
    'ai',
  ].includes(activeTab);

  return (
    <div className="md:hidden fixed bottom-0 left-0 right-0 z-40 pointer-events-none px-2.5 pb-2.5 pb-[max(0.65rem,env(safe-area-inset-bottom))]">
      <nav
        aria-label="Primary mobile navigation"
        className="pointer-events-auto relative mx-auto max-w-lg h-[70px] rounded-[1.85rem] bg-white/92 dark:bg-[#0B121C]/92 backdrop-blur-2xl border border-slate-200/85 dark:border-teal-500/20 shadow-[0_14px_40px_-10px_rgba(15,23,42,0.32)] dark:shadow-[0_16px_48px_-8px_rgba(0,0,0,0.8)] grid grid-cols-6 items-center px-1"
      >
        {/* Left 3: Home, Train, Water */}
        {navItems.slice(0, 3).map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect(item.id as NavTab)}
              className={`relative flex flex-col items-center justify-center gap-0.5 h-12 rounded-2xl transition-all active:scale-95 ${
                active ? item.accentText : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {active && (
                <span className={`absolute -top-0.5 w-6 h-0.5 rounded-full ${item.accentBar}`} />
              )}
              <Icon className={`w-[19px] h-[19px] ${active ? 'stroke-[2.5]' : ''}`} />
              <span className="text-[10px] font-semibold tracking-tight">{item.label}</span>
            </button>
          );
        })}

        {/* Elevated Center Voice Orb (slot 4 visually centered slightly) */}
        <div className="flex flex-col items-center justify-center -mt-7">
          <button
            type="button"
            onClick={() => onSelect('ai')}
            aria-label="Open Core AI Voice Coach"
            className={`h-[54px] w-[54px] rounded-full flex items-center justify-center shadow-[0_8px_28px_-4px_rgba(20,184,166,0.72)] ring-4 ring-white dark:ring-[#0B121C] transition-all active:scale-90 bg-gradient-to-br ${
              activeTab === 'ai'
                ? 'from-teal-300 via-emerald-400 to-cyan-400 scale-105'
                : 'from-teal-500 via-emerald-500 to-slate-900'
            }`}
          >
            <Mic className="w-[22px] h-[22px] text-white" />
          </button>
          <span className="text-[9px] font-bold tracking-wider uppercase text-teal-600 dark:text-teal-400 mt-0.5">
            Voice
          </span>
        </div>

        {/* Right 2: Breathe, More (Journal, Meals, Tasks, Goals, Sleep, Charts, Settings) */}
        {navItems.slice(3).map((item) => {
          const Icon = item.icon;
          const active = item.id === 'more' ? isMoreActive : activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                if (item.id === 'more') onOpenAllPages();
                else onSelect(item.id as NavTab);
              }}
              className={`relative flex flex-col items-center justify-center gap-0.5 h-12 rounded-2xl transition-all active:scale-95 ${
                active ? item.accentText : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {active && (
                <span className={`absolute -top-0.5 w-6 h-0.5 rounded-full ${item.accentBar}`} />
              )}
              <Icon className={`w-[19px] h-[19px] ${active ? 'stroke-[2.5]' : ''}`} />
              <span className="text-[10px] font-semibold tracking-tight">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
};
