import React from 'react';
import { Bell, CheckCircle2, ChevronRight, MessageSquareText, RefreshCw, Sparkles, Undo2, ZapOff } from 'lucide-react';
import type { CoreData, NavTab } from '../../types/core';
import { toDateKey } from '../../utils/date';
import { wallOf } from '../../utils/clock';
import { formatTime12h } from '../../utils/date';
import { emit } from '../../utils/appBus';
import { AiHealthChip } from './AiHealthChip';

/**
 * v9: what the coach did on its own today — reminders it scheduled into gaps, lines it said —
 * each one explainable and undoable, plus the live AI-key health.
 */
export const CoachInitiativeCard: React.FC<{ data: CoreData; onUndo?: (logId: string) => void; onNavigate?: (tab: NavTab) => void; onOpenSettings?: () => void }> = ({ data, onUndo, onNavigate, onOpenSettings }) => {
  const today = toDateKey();
  const entries = (data.coachLog || []).slice(0, 4);
  const todayCount = (data.coachLog || []).filter((e) => e.at.slice(0, 10) === today || toDateKey(wallOf(new Date(e.at))) === today).length;
  const off = data.settings.coachAutopilot === false;
  return (
    <section className="rounded-3xl bg-white dark:bg-[#101722] border border-slate-200 dark:border-slate-800 p-5 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-mono uppercase tracking-widest text-teal-600 dark:text-teal-400 inline-flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5" /> Coach on its own
          </p>
          <h2 className="mt-0.5 font-bold text-slate-900 dark:text-white">{off ? 'Autopilot is off' : todayCount ? `${todayCount} thing${todayCount === 1 ? '' : 's'} done for you today` : 'Watching your day'}</h2>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <AiHealthChip compact />
          {!off && (
            <button type="button" onClick={() => emit('coachAutopilotRun', {})} className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 dark:text-teal-300 hover:underline">
              <RefreshCw className="w-3 h-3" /> check now
            </button>
          )}
        </div>
      </div>
      {off ? (
        <p className="text-sm text-slate-500 dark:text-slate-400 inline-flex items-start gap-2">
          <ZapOff className="w-4 h-4 mt-0.5 shrink-0 text-slate-400" />
          Turn on “Coach autopilot” in Settings and the coach will fill gaps with reminders, speak up about long dry spells, overdue tasks and streaks at risk — without being asked.
          {onOpenSettings && <button type="button" onClick={onOpenSettings} className="underline underline-offset-2 text-teal-700 dark:text-teal-300">Open Settings</button>}
        </p>
      ) : entries.length === 0 ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">Nothing needed doing yet. The coach checks every 15 minutes while Core is open and whenever you come back.</p>
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {entries.map((e) => {
            const when = formatTime12h(wallOf(new Date(e.at)));
            const Icon = e.kind === 'reminder' ? Bell : e.kind === 'task' ? CheckCircle2 : MessageSquareText;
            return (
              <li key={e.id} className="py-2 flex items-start gap-3">
                <span className={`mt-0.5 w-7 h-7 rounded-xl flex items-center justify-center shrink-0 ${e.kind === 'reminder' ? 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/40 dark:text-indigo-300' : e.kind === 'task' ? 'bg-rose-50 text-rose-600 dark:bg-rose-950/40 dark:text-rose-300' : 'bg-teal-50 text-teal-600 dark:bg-teal-950/40 dark:text-teal-300'}`}>
                  <Icon className="w-3.5 h-3.5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-slate-800 dark:text-slate-100 leading-snug">{e.kind === 'reminder' && e.line ? `${e.line.split('.')[0]}.` : e.line}</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {when} · {e.kind === 'reminder' ? 'scheduled a reminder' : e.kind === 'task' ? 'flagged a task' : 'said'} · {e.why}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0">
                  {onUndo && e.kind === 'reminder' && (
                    <button type="button" onClick={() => onUndo(e.id)} className="text-[11px] font-semibold text-slate-500 hover:text-rose-500 inline-flex items-center gap-1" aria-label="Undo">
                      <Undo2 className="w-3 h-3" /> undo
                    </button>
                  )}
                  {onNavigate && e.kind === 'reminder' && (
                    <button type="button" onClick={() => onNavigate('reminders')} className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-300 inline-flex items-center gap-0.5">
                      see <ChevronRight className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
