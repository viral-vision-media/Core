import React, { useMemo } from 'react';
import { Bell, CheckSquare, ChevronRight, Dumbbell, Mic, Moon, Pill, Radar, Sparkles, Sun, TimerReset } from 'lucide-react';
import type { CoreData, NavTab } from '../types/core';
import { toDateKey } from '../utils/date';
import { buildNextUp, evaluateMoment, formatMinutesUntil } from '../utils/coachEngine';
import { buildInput } from '../utils/aiBackground';
import { adherence, adherenceLabel, dosesToday, dueWindow } from '../utils/medicines';
import { summarizeActivity } from '../utils/activity';
import { useNow } from '../hooks/useAgentExecutor';

interface HomeV2WidgetsProps {
  data: CoreData;
  onNavigate: (tab: NavTab) => void;
  onOpenCheckIn: (prompt?: string) => void;
  onSpeakLine: (line: string) => void;
  /** v3: log a dose straight from the widget. */
  onLogDose?: (dateKey: string, medicineId: string, time: string, status: 'taken' | 'skipped') => void;
}

const VERDICT_DOT: Record<string, string> = { good: 'bg-emerald-500', neutral: 'bg-amber-400', bad: 'bg-rose-500', unclear: 'bg-slate-400' };

const KIND_ICON: Record<string, typeof TimerReset> = { reminder: Bell, medicine: Pill, training: Dumbbell, task: CheckSquare, bed: Moon, wake: Sun };

const Card: React.FC<{ title: string; icon: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; className?: string }> = ({ title, icon, action, children, className }) => (
  <section className={`rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3 ${className || ''}`}>
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-sm font-bold text-slate-900 dark:text-white inline-flex items-center gap-2">{icon}{title}</h2>
      {action}
    </div>
    {children}
  </section>
);

/** v2 Home widgets: Now timeline · Coach radar · Activity ledger · Medicines today. */
export const HomeV2Widgets: React.FC<HomeV2WidgetsProps> = ({ data, onNavigate, onOpenCheckIn, onSpeakLine, onLogDose }) => {
  const now = useNow(30000);
  const today = toDateKey(now);
  const metrics = data.dailyLogs[today] || { waterMl: 0, sleepHours: 0, sleepQuality: 0, mood: 0, energy: 0, workoutMinutes: 0, workoutType: '', focusMinutes: 0, screenTimeHours: 0, gratitude: '' };
  const log = data.habitLogs[today] || {};
  const habitsDone = data.habits.filter((h) => (log[h.id] || 0) >= (h.type === 'boolean' ? 1 : h.target)).length;

  const nextUp = useMemo(() => buildNextUp(buildInput(data, now, 0, 0), 5), [data, now]);
  const rules = useMemo(() => evaluateMoment(buildInput(data, now, 0, 0)).slice(0, 3), [data, now]);
  const activity = useMemo(() => summarizeActivity(data.activitySamples, today), [data.activitySamples, today]);
  const todaySamples = (data.activitySamples || []).filter((s) => s.date === today).slice(0, 4);
  const doses = dosesToday(data.medicines || [], data.medicationLogs, now, today);
  const taken = doses.filter((d) => d.status === 'taken').length;
  const { next } = dueWindow(doses, 0);
  const adh = adherence(data.medicines || [], data.medicationLogs, today, 7, now);

  const hasMeds = (data.medicines || []).length > 0;
  const allClear = rules.length === 0 || rules.every((r) => r.severity === 'info');

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Now timeline */}
      <Card
        title="What's next"
        icon={<TimerReset className="w-4 h-4 text-teal-500" />}
        className="lg:col-span-4"
        action={<button type="button" onClick={() => onNavigate('reminders')} className="text-[11px] text-teal-600 dark:text-teal-300 inline-flex items-center gap-1">Schedule <ChevronRight className="w-3 h-3" /></button>}
      >
        {nextUp.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">Nothing scheduled — add reminders or training slots.</p>
        ) : (
          <ul className="space-y-2">
            {nextUp.map((item, i) => {
              const Icon = KIND_ICON[item.kind] || Bell;
              return (
                <li key={`${item.kind}-${item.title}-${i}`}>
                  <button type="button" onClick={() => item.action && onNavigate(item.action)} className="w-full flex items-center gap-3 text-left group">
                    <span className={`h-8 w-8 rounded-xl flex items-center justify-center shrink-0 ${i === 0 ? 'bg-teal-500 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-300'}`}><Icon className="w-3.5 h-3.5" /></span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-xs font-semibold text-slate-900 dark:text-white truncate">{item.title}</span>
                      <span className="block text-[10px] text-slate-500 dark:text-slate-400 truncate">{item.subtitle}</span>
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">{formatMinutesUntil(item.minutesUntil)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {/* Coach radar */}
      <Card
        title="Coach radar"
        icon={<Radar className="w-4 h-4 text-rose-500" />}
        className="lg:col-span-4"
        action={<button type="button" onClick={() => onOpenCheckIn(undefined)} className="text-[11px] text-teal-600 dark:text-teal-300 inline-flex items-center gap-1"><Mic className="w-3 h-3" /> Check in</button>}
      >
        {allClear ? (
          <div className="rounded-2xl bg-emerald-50 dark:bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300">All clear right now — keep the standard.</div>
        ) : (
          <ul className="space-y-2">
            {rules.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => { onSpeakLine(r.line); if (r.action) onNavigate(r.action); }} className="w-full text-left flex items-start gap-2.5 group">
                  <span className={`mt-1.5 h-2 w-2 rounded-full shrink-0 ${r.severity === 'urgent' ? 'bg-rose-500 animate-pulse' : 'bg-amber-400'}`} />
                  <span className="min-w-0">
                    <span className="block text-xs font-semibold text-slate-900 dark:text-white">{r.title}</span>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">{r.line}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* Activity + medicines */}
      <div className="lg:col-span-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-5">
        <Card
          title="Time ledger"
          icon={<Sparkles className="w-4 h-4 text-sky-500" />}
          action={<button type="button" onClick={() => onNavigate('ai')} className="text-[11px] text-teal-600 dark:text-teal-300">Coach</button>}
        >
          <div className="flex items-center gap-3">
            <div className="relative h-14 w-14 shrink-0">
              <svg viewBox="0 0 36 36" className="h-14 w-14 -rotate-90">
                <circle cx="18" cy="18" r="15.5" fill="none" className="stroke-slate-200 dark:stroke-slate-800" strokeWidth="3.5" />
                <circle cx="18" cy="18" r="15.5" fill="none" className="stroke-teal-500" strokeWidth="3.5" strokeDasharray={`${(activity.qualityScore / 100) * 97.4} 97.4`} strokeLinecap="round" />
              </svg>
              <span className="absolute inset-0 flex items-center justify-center text-sm font-bold tabular-nums text-slate-900 dark:text-white">{activity.qualityScore}%</span>
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-900 dark:text-white">{activity.today} check-in{activity.today === 1 ? '' : 's'} today</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">{activity.total ? `${activity.goodPct}% on track · ${activity.streak}d streak` : 'The coach asks what you\'re doing — honest answers build the ledger.'}</p>
            </div>
          </div>
          {todaySamples.length > 0 && (
            <ul className="space-y-1">
              {todaySamples.map((s) => (
                <li key={s.id} className="flex items-center gap-2 text-[11px]">
                  <span className={`h-1.5 w-1.5 rounded-full ${VERDICT_DOT[s.verdict] || VERDICT_DOT.unclear}`} />
                  <span className="truncate text-slate-600 dark:text-slate-300">{s.activity}</span>
                  <span className="ml-auto font-mono text-slate-400">{String(s.hour).padStart(2, '0')}:00</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card
          title="Medicines"
          icon={<Pill className="w-4 h-4 text-teal-500" />}
          action={<button type="button" onClick={() => onNavigate('medicines')} className="text-[11px] text-teal-600 dark:text-teal-300 inline-flex items-center gap-1">Open <ChevronRight className="w-3 h-3" /></button>}
        >
          {!hasMeds ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">Add a medicine and Core reminds you at every dose — with the food rule.</p>
          ) : (
            <>
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-900 dark:text-white">{taken}/{doses.length} taken today</span>
                <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">7d {adherenceLabel(adh)}</span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div className="h-full bg-teal-500 transition-all" style={{ width: `${doses.length ? (taken / doses.length) * 100 : 0}%` }} />
              </div>
              {next && (
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 min-w-0">Next: {next.medicine.name} {next.medicine.dose} at {next.time} · {next.foodLabel}</p>
                  {onLogDose && (
                    <button type="button" onClick={() => onLogDose(today, next.medicine.id, next.time, 'taken')} className="px-2.5 h-7 rounded-lg bg-teal-600 text-white text-[10px] font-semibold shrink-0 active:scale-95">Taken</button>
                  )}
                </div>
              )}
              {doses.length > 0 && taken === doses.length && <p className="text-[11px] text-emerald-600 dark:text-emerald-300">All doses done for today.</p>}
            </>
          )}
        </Card>
      </div>
    </div>
  );
};

