import React, { useMemo } from 'react';
import {
  Ban,
  BadgeCheck,
  BookOpen,
  Brain,
  CalendarCheck,
  CalendarDays,
  Crown,
  Droplets,
  Dumbbell,
  Flame,
  Flag,
  Footprints,
  Hourglass,
  Layers,
  Medal,
  Moon,
  NotebookPen,
  Shield,
  Sparkles,
  Swords,
  Trophy,
} from 'lucide-react';
import type { CoreData } from '../../types/core';
import { rankState, rankTitle, xpBreakdown } from '../../utils/xp';

const ICONS: Record<string, typeof Flame> = {
  footprints: Footprints,
  flame: Flame,
  medal: Medal,
  crown: Crown,
  shield: Shield,
  dumbbell: Dumbbell,
  layers: Layers,
  brain: Brain,
  hourglass: Hourglass,
  droplets: Droplets,
  'book-open': BookOpen,
  'notebook-pen': NotebookPen,
  ban: Ban,
  'badge-check': BadgeCheck,
  swords: Swords,
  moon: Moon,
  flag: Flag,
  trophy: Trophy,
  'calendar-check': CalendarCheck,
  'calendar-days': CalendarDays,
  sparkles: Sparkles,
};

/** v4: level ring, rank title, XP sources and the 22 badges (unlocked = coloured). */
export function RankCard({ data }: { data: CoreData }) {
  const state = useMemo(() => rankState(data), [data]);
  const sources = useMemo(() => Object.entries(xpBreakdown(data)).sort((a, b) => b[1] - a[1]).slice(0, 3), [data]);
  const circumference = 2 * Math.PI * 42;
  return (
    <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4" aria-label="Rank and badges">
      <div className="flex items-center gap-4">
        <div className="relative h-20 w-20 shrink-0" aria-label={`Level ${state.level}`}>
          <svg viewBox="0 0 100 100" className="h-20 w-20 -rotate-90">
            <circle cx="50" cy="50" r="42" fill="none" strokeWidth="8" className="stroke-slate-100 dark:stroke-slate-800" />
            <circle
              cx="50"
              cy="50"
              r="42"
              fill="none"
              strokeWidth="8"
              strokeLinecap="round"
              className="stroke-teal-500 transition-[stroke-dashoffset] duration-700"
              strokeDasharray={circumference}
              strokeDashoffset={circumference * (1 - state.progress)}
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="text-xl font-bold text-slate-900 dark:text-white leading-none">{state.level}</span>
            <span className="text-[9px] font-semibold uppercase tracking-widest text-slate-400 mt-0.5">level</span>
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-mono uppercase tracking-wider text-teal-600 dark:text-teal-400">Rank</p>
          <h3 className="text-lg font-bold text-slate-900 dark:text-white leading-tight">{state.rank}</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {state.nextLevel ? `${Math.max(0, state.needForNext - state.intoLevel)} XP to ${rankTitle(state.nextLevel)}` : 'Top rank reached'}
          </p>
          <p className="text-xs font-medium text-slate-700 dark:text-slate-200 mt-0.5">
            {state.xp} XP · {state.unlocked}/{state.badges.length} badges
          </p>
        </div>
      </div>
      <p className="text-[11px] text-slate-400 dark:text-slate-500 -mt-2">
        Earned from {sources.map(([k, v]) => `${k} ${v}`).join(' · ')} — points come from your own logs, never bought.
      </p>
      <div className="grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-8 gap-2">
        {state.badges.map((b) => {
          const Icon = ICONS[b.icon] || Flame;
          return (
            <div
              key={b.id}
              title={b.unlocked ? `${b.title} — ${b.description}` : `Locked: ${b.description}`}
              className={`flex flex-col items-center gap-1 rounded-xl p-2 border text-center ${
                b.unlocked
                  ? 'border-teal-200 dark:border-teal-500/30 bg-teal-50/60 dark:bg-teal-500/10'
                  : 'border-slate-100 dark:border-slate-800/80'
              }`}
            >
              <Icon className={`w-5 h-5 ${b.unlocked ? 'text-teal-600 dark:text-teal-400' : 'text-slate-300 dark:text-slate-600'}`} />
              <span className={`text-[10px] font-semibold leading-tight ${b.unlocked ? 'text-slate-800 dark:text-slate-100' : 'text-slate-400 dark:text-slate-500'}`}>{b.title}</span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
