import React, { useMemo } from 'react';
import { ArrowRight, Compass } from 'lucide-react';
import type { CoreData } from '../../types/core';
import { lifeCommand, type LifeArea } from '../../utils/lifeAreas';
import { parseHm } from '../../utils/routineTimeline';
import { wallMinutes } from '../../utils/clock';
import { toDateKey } from '../../utils/date';

const BAR: Record<LifeArea['id'], string> = {
  training: 'bg-emerald-500',
  nutrition: 'bg-amber-500',
  hydration: 'bg-sky-500',
  sleep: 'bg-indigo-500',
  focus: 'bg-rose-500',
  mind: 'bg-violet-500',
};

/**
 * v9: the Life Command Center — six life areas scored from today's logs, the one lever the coach
 * would pull first, and a one-tap hand-off to the strategist.
 */
export const LifeCommandCard: React.FC<{ data: CoreData; onNavigate?: (tab: string) => void; onAskStrategist?: (text: string) => void; onSpeak?: (text: string) => void }> = ({ data, onNavigate, onAskStrategist, onSpeak }) => {
  const cmd = useMemo(() => lifeCommand(data, toDateKey(), wallMinutes(), parseHm(data.settings.bedTime, 22 * 60 + 30)), [data]);
  const avg = Math.round(cmd.areas.reduce((s, a) => s + a.score, 0) / Math.max(1, cmd.areas.length));
  return (
    <section className="rounded-3xl bg-white dark:bg-[#101722] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-mono uppercase tracking-widest text-teal-600 dark:text-teal-400 inline-flex items-center gap-1.5">
            <Compass className="w-3.5 h-3.5" /> Life Command Center
          </p>
          <h2 className="mt-1 text-xl font-black tracking-tight text-slate-900 dark:text-white">{cmd.priority ? `Pull the ${cmd.priority.title.toLowerCase()} lever` : 'All six areas green'}</h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{cmd.line}</p>
        </div>
        <div className="flex flex-col items-center gap-1 shrink-0">
          <span className="relative w-16 h-16 rounded-full bg-[conic-gradient(teal_500_var(--p),rgba(148,163,184,0.25)_0)]" style={{ ['--p' as string]: `${avg * 3.6}deg` }}>
            <span className="absolute inset-1.5 rounded-full bg-white dark:bg-[#101722] flex items-center justify-center text-lg font-black text-slate-900 dark:text-white">{avg}</span>
          </span>
          <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">day score</span>
        </div>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {cmd.areas.map((a) => (
          <button key={a.id} type="button" onClick={() => onNavigate?.(areaTab(a.id))} className={`text-left rounded-2xl border p-3 transition active:scale-[0.98] ${cmd.priority?.id === a.id ? 'border-teal-400 dark:border-teal-500/60 bg-teal-50/60 dark:bg-teal-500/10' : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'}`} title={a.action}>
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-slate-800 dark:text-slate-100">{a.title}</p>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">{a.score}</span>
            </div>
            <div className="mt-1.5 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div className={`h-full ${BAR[a.id]}`} style={{ width: `${a.score}%` }} />
            </div>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 truncate">{a.detail}</p>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        {cmd.priority && (
          <button type="button" onClick={() => onNavigate?.(areaTab(cmd.priority!.id))} className="inline-flex items-center gap-1.5 rounded-2xl bg-teal-600 hover:bg-teal-700 text-white px-4 py-2 text-xs font-bold active:scale-95 transition">
            Open {cmd.priority.title} <ArrowRight className="w-3.5 h-3.5" />
          </button>
        )}
        <button type="button" onClick={() => onAskStrategist?.(`Plan the rest of my day around my weakest area: ${cmd.priority ? `${cmd.priority.title} (${cmd.priority.detail}). ${cmd.priority.action}` : 'everything is on track — what should I do with the remaining time?'}`)} className="inline-flex items-center gap-1.5 rounded-2xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:border-teal-500/60 transition">
          <Compass className="w-3.5 h-3.5 text-teal-600" /> Ask the strategist
        </button>
        {onSpeak && (
          <button type="button" onClick={() => onSpeak(cmd.line)} className="inline-flex items-center gap-1.5 rounded-2xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:border-teal-500/60 transition">
            Hear it
          </button>
        )}
      </div>
    </section>
  );
};

function areaTab(id: LifeArea['id']): string {
  switch (id) {
    case 'training':
      return 'gym';
    case 'nutrition':
      return 'meals';
    case 'hydration':
      return 'water';
    case 'sleep':
      return 'sleep';
    case 'focus':
      return 'focus';
    default:
      return 'books';
  }
}
