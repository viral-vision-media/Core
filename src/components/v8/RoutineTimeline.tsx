import React, { useMemo, useState } from 'react';
import { AlarmClock, Check, Clock3, Moon, Pencil, Play, Plus, Sun, Trash2, X } from 'lucide-react';
import type { Routine, RoutineAnchor, RoutineStep, UserSettings } from '../../types/core';
import { formatMinutes12h, formatRange, nowMinutes, parseHm, routineProgress, stepTimes, type StepStatus } from '../../utils/routineTimeline';
import { STEP_ICON_TONES, stepIconFor } from '../../utils/routineIcons';
import { StepTile, TONE_CLASSES } from './StepIcon';

export interface RoutineTimelineProps {
  routine: Routine;
  settings: Pick<UserSettings, 'wakeTime' | 'bedTime'>;
  /** Live clock; the parent may pass a ticking Date so the "now" marker moves. */
  now: Date;
  onToggleStep: (stepId: string) => void;
  onUpdateStep?: (stepId: string, patch: Partial<RoutineStep>) => void;
  onDeleteStep?: (stepId: string) => void;
  onAddStep?: (title: string, minutes: number, offsetMinutes?: number) => void;
  onUpdateRoutine?: (patch: Partial<Routine>) => void;
  /** Opens the step-by-step runner with its timers. */
  onRun?: () => void;
  compact?: boolean;
}

const STATUS_LABEL: Record<StepStatus, string> = { done: 'Done', now: 'Now', overdue: 'Overdue', upcoming: 'Upcoming', skipped: 'Missed' };

/**
 * v8: the routine as a clock. Every step has a real start and end time ("Make Bed 6:05 – 6:07 AM")
 * anchored to the wake-up (morning) or bedtime (evening). The live step glows, the rail fills as
 * the routine's window passes, and each step has a picture. Steps can be edited in place.
 */
export const RoutineTimeline: React.FC<RoutineTimelineProps> = ({ routine, settings, now, onToggleStep, onUpdateStep, onDeleteStep, onAddStep, onUpdateRoutine, onRun, compact }) => {
  const times = useMemo(() => stepTimes(routine, settings), [routine, settings.wakeTime, settings.bedTime]);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [newMinutes, setNewMinutes] = useState('5');
  const [open, setOpen] = useState(!compact);

  const nowMin = nowMinutes(now);
  const anchor = routine.anchor || (routine.period === 'Evening' ? 'bed' : 'wake');
  const anchorLabel =
    anchor === 'custom'
      ? `Starts at ${formatMinutes12h(times[0]?.start ?? 0)}`
      : anchor === 'bed'
        ? `Ends at your ${formatMinutes12h(parseHm(settings.bedTime, 22 * 60 + 30))} bedtime`
        : `After your ${formatMinutes12h(parseHm(settings.wakeTime, 6 * 60))} wake-up`;
  const doneCount = routine.steps.filter((s) => s.done).length;
  const progress = routineProgress(routine, settings, now);
  const first = times[0];
  const last = times[times.length - 1];
  const totalMin = routine.steps.reduce((s, x) => s + Math.max(1, x.minutes), 0);
  const current = times.find((t) => !t.step.done && nowMin >= t.start && nowMin < t.end);
  const PeriodIcon = routine.period === 'Evening' ? Moon : Sun;

  const submitNew = () => {
    const title = newTitle.trim();
    if (!title || !onAddStep) return;
    onAddStep(title, Math.max(1, Math.round(Number(newMinutes) || 5)));
    setNewTitle('');
    setNewMinutes('5');
    setEditing(null);
  };

  return (
    <section className={`rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden ${compact ? '' : 'page-in'}`}>
      {/* Header: the routine's clock in one line */}
      <header className="px-4 sm:px-5 pt-4 pb-3">
        <div className="flex items-start gap-3">
          <span className="h-11 w-11 rounded-2xl bg-gradient-to-br from-teal-500 to-emerald-600 text-white flex items-center justify-center shadow-lg shadow-teal-500/20 shrink-0">
            <PeriodIcon className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">{routine.title}</h3>
              <span className="text-[10px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">{routine.period}</span>
              {routine.timed === false && <span className="text-[10px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-600 dark:text-amber-300">no clock</span>}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-1.5 flex-wrap">
              <AlarmClock className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
              {first && last ? (
                <span className="font-mono tabular-nums font-medium text-slate-700 dark:text-slate-200">{formatRange(first.start, last.end)}</span>
              ) : (
                <span>No steps yet</span>
              )}
              {anchor !== 'custom' && <span>· {anchorLabel}</span>}
            </p>
          </div>
          <div className="text-right shrink-0">
            <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">{doneCount}/{routine.steps.length}</p>
            <p className="text-[11px] text-slate-400">{totalMin} min</p>
          </div>
        </div>

        {/* Clock rail */}
        {times.length > 0 && (
          <div className="mt-3">
            <div className="flex justify-between text-[10px] font-mono text-slate-400 dark:text-slate-500 mb-1">
              <span>{formatMinutes12h(first.start)}</span>
              {current && <span className="text-teal-600 dark:text-teal-300 font-semibold animate-pulse">● now · {formatMinutes12h(nowMin)}</span>}
              <span>{formatMinutes12h(last.end)}</span>
            </div>
            <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div className="h-full rounded-full bg-gradient-to-r from-teal-500 to-emerald-400 transition-[width] duration-1000" style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
            <div className="relative h-2 -mt-[2px] pointer-events-none">
              {times.map((t, i) => (
                t.step.done ? (
                  <span key={t.step.id} className="absolute h-2 w-2 rounded-full bg-emerald-500 -translate-x-1/2 -translate-y-1" style={{ left: `${((t.start - first.start) / Math.max(1, last.end - first.start)) * 100}%` }} />
                ) : (
                  <span key={t.step.id} className="absolute h-1.5 w-1.5 rounded-full bg-slate-300 dark:bg-slate-600 -translate-x-1/2 -translate-y-[5px]" style={{ left: `${((t.start - first.start) / Math.max(1, last.end - first.start)) * 100}%` }} />
                )
              ))}
            </div>
          </div>
        )}
      </header>

      {/* Steps on a vertical rail */}
      <div className="px-2 sm:px-3 pb-3">
        {times.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">Add your first step — it gets a clock time automatically.</p>
        ) : (
          <ol className="relative">
            {/* the rail */}
            <span className="absolute left-[68px] sm:left-[76px] top-3 bottom-3 w-px bg-slate-200 dark:bg-slate-800" aria-hidden="true" />
            {times.map((t, i) => {
              const status: StepStatus = t.step.done ? 'done' : nowMin >= t.start && nowMin < t.end ? 'now' : nowMin >= t.end && nowMin < t.end + 20 ? 'overdue' : nowMin < t.start ? 'upcoming' : 'skipped';
              const icon = t.step.icon || stepIconFor(t.step.title);
              const tone = TONE_CLASSES[STEP_ICON_TONES[icon]];
              const live = status === 'now';
              const isEditing = editing === t.step.id;
              return (
                <li key={t.step.id} className={`relative flex gap-3 sm:gap-4 py-1.5 ${live ? 'v2-fade-up' : ''}`}>
                  {/* time column */}
                  <div className={`w-[60px] sm:w-[68px] shrink-0 text-right pt-2 font-mono tabular-nums ${live ? 'text-teal-700 dark:text-teal-200' : 'text-slate-500 dark:text-slate-400'}`}>
                    <div className={`text-[13px] font-semibold ${t.step.done ? 'line-through text-slate-400 dark:text-slate-500' : ''}`}>{formatMinutes12h(t.start)}</div>
                    <div className="text-[10px] opacity-70">{formatMinutes12h(t.end)}</div>
                  </div>
                  {/* rail node */}
                  <div className="relative shrink-0 flex flex-col items-center w-6">
                    <span className={`mt-2 h-4 w-4 rounded-full border-2 z-10 flex items-center justify-center ${t.step.done ? 'bg-emerald-500 border-emerald-500 text-white' : live ? `bg-white dark:bg-[#121820] ${tone.ring} ring-4 animate-ripple` : status === 'overdue' ? 'bg-rose-500 border-rose-500' : 'bg-white dark:bg-[#121820] border-slate-300 dark:border-slate-600'}`}>
                      {t.step.done && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                    </span>
                    {t.gapBefore > 0 && <span className="mt-1 text-[9px] font-mono text-amber-500 rotate-0">{t.gapBefore}′</span>}
                  </div>
                  {/* card */}
                  <div className={`flex-1 min-w-0 mb-1 rounded-2xl border transition-all ${live ? `${tone.soft} border-transparent shadow-md ring-1 ${tone.ring}` : t.step.done ? 'bg-slate-50 dark:bg-slate-900/40 border-slate-100 dark:border-slate-800/60 opacity-80' : 'bg-slate-50/60 dark:bg-slate-900/30 border-slate-100 dark:border-slate-800/60'}`}>
                    <div className="flex items-center gap-3 px-3 py-2.5">
                      <button type="button" onClick={() => onToggleStep(t.step.id)} className="flex items-center gap-3 min-w-0 flex-1 text-left" aria-label={`${t.step.done ? 'Undo' : 'Mark done'}: ${t.step.title}`}>
                        <StepTile icon={icon} size="sm" live={live} />
                        <div className="min-w-0 flex-1">
                          <p className={`text-sm font-semibold truncate ${t.step.done ? 'line-through text-slate-400 dark:text-slate-500' : 'text-slate-900 dark:text-white'}`}>{t.step.title}</p>
                          <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                            <span className="text-[10px] font-mono text-slate-400">{Math.max(1, t.step.minutes)} min</span>
                            {live && <span className="text-[10px] font-bold px-1.5 py-px rounded-md bg-teal-600 text-white animate-pulse">NOW · {Math.max(0, Math.ceil(t.end - nowMin))} min left</span>}
                            {status === 'overdue' && <span className="text-[10px] font-bold px-1.5 py-px rounded-md bg-rose-500 text-white">Do it now · {STATUS_LABEL.overdue}</span>}
                            {status === 'upcoming' && <span className="text-[10px] text-slate-400">in {Math.max(0, t.start - nowMin)} min</span>}
                            {t.step.done && <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold">✓ done</span>}
                          </div>
                        </div>
                      </button>
                      {onUpdateStep && (
                        <button type="button" onClick={() => setEditing(isEditing ? null : t.step.id)} className={`h-8 w-8 rounded-lg flex items-center justify-center shrink-0 ${isEditing ? 'bg-slate-200 dark:bg-slate-700 text-slate-900 dark:text-white' : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'}`} aria-label={`Edit ${t.step.title}`} title="Edit time">
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    {isEditing && onUpdateStep && (
                      <StepEditor
                        step={t.step}
                        defaultOffset={t.start - (times[0]?.start ?? t.start)}
                        onSave={(patch) => {
                          onUpdateStep(t.step.id, patch);
                          setEditing(null);
                        }}
                        onCancel={() => setEditing(null)}
                        onDelete={onDeleteStep ? () => { onDeleteStep(t.step.id); setEditing(null); } : undefined}
                      />
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}

        {/* add step / run */}
        <div className="flex items-center gap-2 mt-2 px-1">
          {onAddStep && (editing === 'new' ? (
            <div className="flex-1 flex items-center gap-2 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 p-2 v2-fade-up">
              <input value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="Step name (e.g. Stretch)" className="flex-1 min-w-0 h-9 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs" autoFocus />
              <input value={newMinutes} onChange={(e) => setNewMinutes(e.target.value)} inputMode="numeric" placeholder="min" className="w-14 h-9 px-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-center" />
              <button type="button" onClick={submitNew} className="h-9 px-3 rounded-xl bg-teal-600 text-white text-xs font-semibold">Add</button>
              <button type="button" onClick={() => setEditing(null)} className="h-9 w-9 rounded-xl text-slate-500" aria-label="Cancel"><X className="h-4 w-4" /></button>
            </div>
          ) : (
            <button type="button" onClick={() => setEditing('new')} className="h-9 px-3 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 hover:border-teal-400 hover:text-teal-600 transition">
              <Plus className="h-4 w-4" /> Add step
            </button>
          ))}
          <span className="flex-1" />
          {onUpdateRoutine && (
            <button type="button" onClick={() => onUpdateRoutine({ anchor: anchor === 'custom' ? (routine.period === 'Evening' ? 'bed' : 'wake') : 'custom' })} className="h-9 px-2.5 rounded-xl text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-slate-800" title={anchor === 'custom' ? 'Anchor to wake-up / bedtime' : 'Set a fixed start time'}>
              <Clock3 className="h-4 w-4" /> {anchor === 'custom' ? 'Auto' : 'Fixed'}
            </button>
          )}
          {onRun && times.length > 0 && (
            <button type="button" onClick={onRun} className="h-9 px-3 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-bold flex items-center gap-1.5 active:scale-95 transition">
              <Play className="h-3.5 w-3.5 fill-current" /> Run
            </button>
          )}
        </div>
      </div>
    </section>
  );
};

/** Compact one-line variant for the Today page's "Now" strip. */
export const RoutineNowLine: React.FC<{ routine: Routine; settings: Pick<UserSettings, 'wakeTime' | 'bedTime'>; now: Date; onOpen: () => void }> = ({ routine, settings, now, onOpen }) => {
  const times = useMemo(() => stepTimes(routine, settings), [routine, settings]);
  const nowMin = nowMinutes(now);
  const current = times.find((t) => !t.step.done && nowMin >= t.start && nowMin < t.end) || times.find((t) => !t.step.done);
  if (!current) return null;
  const live = nowMin >= current.start && nowMin < current.end;
  return (
    <button type="button" onClick={onOpen} className="w-full flex items-center gap-3 px-3 py-2 rounded-2xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 text-left active:scale-[0.99] transition">
      <StepTile icon={current.step.icon || stepIconFor(current.step.title)} size="sm" live={live} />
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">{current.step.title}</p>
        <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">{routine.title} · {formatRange(current.start, current.end)}{live ? ' · now' : ` · in ${Math.max(0, current.start - nowMin)} min`}</p>
      </div>
      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${live ? 'bg-teal-600 text-white animate-pulse' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'}`}>{live ? 'NOW' : 'NEXT'}</span>
    </button>
  );
};

const StepEditor: React.FC<{ step: RoutineStep; defaultOffset: number; onSave: (patch: Partial<RoutineStep>) => void; onCancel: () => void; onDelete?: () => void }> = ({ step, defaultOffset, onSave, onCancel, onDelete }) => {
  const [title, setTitle] = useState(step.title);
  const [minutes, setMinutes] = useState(String(step.minutes));
  const [offset, setOffset] = useState(String(step.offsetMinutes ?? defaultOffset));
  return (
    <div className="px-3 pb-3 pt-1 border-t border-slate-100 dark:border-slate-800/60 v2-fade-up">
      <div className="grid grid-cols-[1fr_72px_84px] gap-2 mt-2">
        <label className="text-[10px] text-slate-500 flex flex-col gap-1">Title
          <input value={title} onChange={(e) => setTitle(e.target.value)} className="h-9 px-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs" />
        </label>
        <label className="text-[10px] text-slate-500 flex flex-col gap-1">Minutes
          <input value={minutes} onChange={(e) => setMinutes(e.target.value)} inputMode="numeric" className="h-9 px-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-center" />
        </label>
        <label className="text-[10px] text-slate-500 flex flex-col gap-1">Starts +min
          <input value={offset} onChange={(e) => setOffset(e.target.value)} inputMode="numeric" className="h-9 px-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-center" />
        </label>
      </div>
      <p className="text-[10px] text-slate-400 mt-1.5">"Starts +min" is the minutes after {defaultOffset >= 0 ? 'the routine anchor' : 'the previous step'}; leave it to follow the previous step.</p>
      <div className="flex items-center gap-2 mt-2">
        <button type="button" onClick={() => onSave({ title: title.trim() || step.title, minutes: Math.max(1, Math.round(Number(minutes) || step.minutes)), ...(offset.trim() === '' ? { offsetMinutes: undefined } : { offsetMinutes: Math.max(0, Math.round(Number(offset) || 0)) }) })} className="h-8 px-3 rounded-lg bg-teal-600 text-white text-[11px] font-semibold">Save</button>
        <button type="button" onClick={onCancel} className="h-8 px-3 rounded-lg text-[11px] text-slate-500">Cancel</button>
        {onDelete && <button type="button" onClick={onDelete} className="h-8 px-3 rounded-lg text-[11px] text-rose-600 flex items-center gap-1 ml-auto"><Trash2 className="h-3.5 w-3.5" /> Remove</button>}
      </div>
    </div>
  );
};

export const RoutineAnchorControl: React.FC<{ value: RoutineAnchor; startTime?: string; onChange: (anchor: RoutineAnchor, startTime?: string) => void }> = ({ value, startTime, onChange }) => {
  const [open, setOpen] = useState(false);
  return (
    <div className="inline-flex items-center gap-1">
      {(['wake', 'bed', 'custom'] as RoutineAnchor[]).map((a) => (
        <button key={a} type="button" onClick={() => { onChange(a, a === 'custom' ? startTime || '07:00' : undefined); setOpen(a === 'custom'); }} className={`h-7 px-2 rounded-lg text-[10px] font-semibold ${value === a ? 'bg-teal-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'}`}>
          {a === 'wake' ? 'Wake' : a === 'bed' ? 'Bed' : 'Fixed'}
        </button>
      ))}
      {open && value === 'custom' && (
        <input type="time" value={startTime || '07:00'} onChange={(e) => onChange('custom', e.target.value)} className="h-7 px-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px]" />
      )}
    </div>
  );
};

export const routineAnchorLabel = (routine: Routine): string => (routine.anchor || (routine.period === 'Evening' ? 'bed' : 'wake')) === 'custom' ? 'Fixed start' : routine.period === 'Evening' ? 'Ends at bedtime' : 'After wake-up';
