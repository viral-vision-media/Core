import React, { useMemo, useState } from 'react';
import { Check, Droplets, Minus, Moon, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { ANCHOR_SUGGESTIONS, OBSTACLE_SUGGESTIONS, intentionSentence, planSentence } from '../utils/habitIntent';
import { MiniRing } from '../components/Charts';
import { CoreData, Counter, DailyMetrics, Habit, HabitCategory, HabitFrequency } from '../types/core';
import { habitMissedPeriods, habitProgress, habitStreak, habitFrequency } from '../utils/recurrence';
import { formatAge } from '../utils/date';
import { HABIT_PRESETS, presetToHabit } from '../utils/reminderPresets';
import { LayoutGrid } from 'lucide-react';
import {
  daysBetween,
  emptyDailyMetrics,
  getHabitStreak,
  getLastNDays,
  getMoodLabel,
  isHabitComplete,
  toDateKey,
} from '../utils/date';

interface TrackersViewProps {
  data: CoreData;
  selectedDate: string;
  onAddHabit: (habit: Omit<Habit, 'id' | 'createdAt'>) => void;
  /** v5.5: edit a habit's plan (cue / why / backup). */
  onUpdateHabit?: (id: string, patch: Partial<Habit>) => void;
  onDeleteHabit: (id: string) => void;
  onToggleHabit: (dateKey: string, habit: Habit) => void;
  onSetHabitValue: (dateKey: string, habitId: string, value: number) => void;
  onAddCounter: (counter: Omit<Counter, 'id' | 'updatedAt' | 'startedAt'>) => void;
  onStepCounter: (id: string, delta: number) => void;
  onResetCounter: (id: string) => void;
  onDeleteCounter: (id: string) => void;
  onAddWater: (dateKey: string, amountMl: number) => void;
  onUpdateDaily: (dateKey: string, patch: Partial<DailyMetrics>) => void;
  forcedSection?: 'habits' | 'counters' | 'body';
}

const CATEGORIES: Array<'All' | HabitCategory> = ['All', 'Health', 'Mind', 'Work', 'Growth'];

export const TrackersView: React.FC<TrackersViewProps> = ({
  data,
  selectedDate,
  onAddHabit,
  onDeleteHabit,
  onUpdateHabit,
  onToggleHabit,
  onSetHabitValue,
  onAddCounter,
  onStepCounter,
  onResetCounter,
  onDeleteCounter,
  onAddWater,
  onUpdateDaily,
  forcedSection,
}) => {
  const [localSection, setLocalSection] = useState<'habits' | 'counters' | 'body'>('habits');
  const section = forcedSection || localSection;
  const [catFilter, setCatFilter] = useState<'All' | HabitCategory>('All');
  const [showNewHabit, setShowNewHabit] = useState(false);
  const [showNewCounter, setShowNewCounter] = useState(false);

  // New habit form state
  const [hTitle, setHTitle] = useState('');
  const [hCat, setHCat] = useState<HabitCategory>('Health');
  const [hType, setHType] = useState<'boolean' | 'target'>('boolean');
  const [hTarget, setHTarget] = useState(20);
  const [hUnit, setHUnit] = useState('min');
  // v5: daily (default) / weekly / monthly — "target times per period".
  const [hFreq, setHFreq] = useState<HabitFrequency>('daily');
  // v5.5 implementation intention: when (cue), why, and a backup plan for bad days.
  const [hCue, setHCue] = useState('');
  const [hWhy, setHWhy] = useState('');
  const [hBackup, setHBackup] = useState('');
  const [editingHabit, setEditingHabit] = useState<Habit | null>(null);
  const showTemplatesInit = useState(false);
  const setShowTemplates = showTemplatesInit[1];
  const showTemplates = showTemplatesInit[0];
  const [showTemplatesOld, setShowTemplatesOld] = useState(false);

  // New counter form state
  const [cTitle, setCTitle] = useState('');
  const [cUnit, setCUnit] = useState('times');
  const [cStep, setCStep] = useState(1);
  const [cGoal, setCGoal] = useState('');
  const [cKind, setCKind] = useState<'count' | 'streak'>('count');
  const [pendingResetId, setPendingResetId] = useState<string | null>(null);
  const [resetCountdown, setResetCountdown] = useState(0);
  const delaySec = Math.max(5, Math.min(60, data.settings.frictionDelaySeconds ?? 30));

  React.useEffect(() => {
    if (!pendingResetId || resetCountdown <= 0) return;
    const id = window.setInterval(() => {
      setResetCountdown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [pendingResetId, resetCountdown]);

  const todayKey = toDateKey();
  const last14 = useMemo(() => getLastNDays(todayKey, 14), [todayKey]);
  const dayLog = data.habitLogs[selectedDate] || {};
  const metrics = data.dailyLogs[selectedDate] || emptyDailyMetrics();

  const filteredHabits =
    catFilter === 'All' ? data.habits : data.habits.filter((h) => h.category === catFilter);

  const handleCreateHabit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!hTitle.trim()) return;
    onAddHabit({
      title: hTitle.trim(),
      category: hCat,
      type: hType,
      target: hType === 'boolean' ? 1 : Math.max(1, Number(hTarget) || 1),
      unit: hType === 'boolean' ? 'done' : hUnit.trim() || 'units',
      frequency: hFreq,
      ...(hCue.trim() || hWhy.trim() || hBackup.trim()
        ? { cue: hCue.trim() || undefined, why: hWhy.trim() || undefined, backup: hBackup.trim() || undefined }
        : {}),
    });
    setHTitle('');
    setShowNewHabit(false);
    setHFreq('daily');
    setHCue('');
    setHWhy('');
    setHBackup('');
  };

  /** v5.5: open the same form to edit an existing habit's plan. */
  const startEditHabit = (habit: Habit) => {
    setEditingHabit(habit);
    setHTitle(habit.title);
    setHCat(habit.category);
    setHType(habit.type);
    setHTarget(habit.target || 1);
    setHUnit(habit.unit);
    setHFreq(habit.frequency || 'daily');
    setHCue(habit.cue || '');
    setHWhy(habit.why || '');
    setHBackup(habit.backup || '');
    setShowNewHabit(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleEditHabit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingHabit || !hTitle.trim()) return;
    onUpdateHabit?.(editingHabit.id, {
      title: hTitle.trim(),
      category: hCat,
      type: hType,
      target: hType === 'boolean' ? 1 : Math.max(1, Number(hTarget) || 1),
      unit: hType === 'boolean' ? 'done' : hUnit.trim() || 'units',
      frequency: hFreq,
      cue: hCue.trim() || undefined,
      why: hWhy.trim() || undefined,
      backup: hBackup.trim() || undefined,
    });
    setEditingHabit(null);
    setHTitle('');
    setShowNewHabit(false);
    setHFreq('daily');
    setHCue('');
    setHWhy('');
    setHBackup('');
  };

  const handleCreateCounter = (e: React.FormEvent) => {
    e.preventDefault();
    if (!cTitle.trim()) return;
    onAddCounter({
      title: cTitle.trim(),
      unit: cKind === 'streak' ? 'days' : cUnit.trim() || 'count',
      step: Math.max(1, Number(cStep) || 1),
      value: 0,
      goal: cGoal ? Math.max(1, Number(cGoal)) : undefined,
      kind: cKind,
    });
    setCTitle('');
    setCGoal('');
    setShowNewCounter(false);
  };

  const pageMeta =
    section === 'habits'
      ? {
          eyebrow: 'Daily Growth',
          title: 'Habits',
          subtitle: 'Build steady daily rituals with streaks and 14-day consistency matrices.',
        }
      : section === 'counters'
      ? {
          eyebrow: 'Daily Growth',
          title: 'Counters & Streaks',
          subtitle: 'Track reps, pages, cups, and clean streaks with tactile one-tap controls.',
        }
      : {
          eyebrow: 'Trackers',
          title: 'Body & Mind',
          subtitle: 'Habits, custom counters, and daily body & mind logs.',
        };

  return (
    <div className="space-y-7">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono text-teal-600 dark:text-teal-400">{pageMeta.eyebrow}</p>
          <h1 className="mt-1 text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
            {pageMeta.title}
          </h1>
          <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400 max-w-xl">
            {pageMeta.subtitle}
          </p>
        </div>

        {!forcedSection && (
          <div className="inline-flex p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/80 self-start">
            {(
              [
                { id: 'habits', label: 'Habits' },
                { id: 'counters', label: 'Counters' },
                { id: 'body', label: 'Body & Mind' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setLocalSection(tab.id)}
                className={`px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  section === tab.id
                    ? 'bg-white dark:bg-[#121820] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* HABITS */}
      {section === 'habits' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCatFilter(cat)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    catFilter === cat
                      ? 'bg-slate-900 text-white dark:bg-teal-500 dark:text-slate-950'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowTemplates((v) => !v)}
                aria-pressed={showTemplates}
                className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-xl transition-colors whitespace-nowrap shrink-0 border ${showTemplates ? 'bg-slate-900 text-white dark:bg-teal-500 dark:text-slate-950 border-transparent' : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'}`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                Templates
              </button>
              <button
                type="button"
                onClick={() => { setShowNewHabit((v) => !v); setShowTemplates(false); }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-xl bg-teal-600 text-white hover:bg-teal-700 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                New Habit
              </button>
            </div>
          </div>

          {/* v5: one-tap habit templates (never auto-loaded) */}
          {showTemplates && (
            <div className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-slate-500 dark:text-slate-400">{HABIT_PRESETS.length} common habits — tap to add. Daily, weekly and monthly ones included.</p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {HABIT_PRESETS.map((p) => {
                  const added = data.habits.some((h) => h.title.toLowerCase() === p.title.toLowerCase());
                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={added}
                      onClick={() => onAddHabit(presetToHabit(p))}
                      className={`flex items-center gap-2.5 text-left p-2.5 rounded-xl border transition ${added ? 'border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/60 dark:bg-emerald-500/10' : 'border-slate-200 dark:border-slate-700 hover:border-teal-500/60 active:scale-[0.99]'}`}
                    >
                      <span className="text-lg shrink-0">{p.emoji}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs font-semibold text-slate-900 dark:text-white truncate">{p.title}</span>
                        <span className="block text-[10px] text-slate-500 dark:text-slate-400 truncate">{p.category} · {p.frequency}{p.type === 'target' ? ` · ${p.target} ${p.unit}` : ''}</span>
                      </span>
                      <span className={`shrink-0 h-6 w-6 rounded-full flex items-center justify-center ${added ? 'bg-emerald-500 text-white' : 'bg-teal-600 text-white'}`}>{added ? <Check className="w-3 h-3" /> : <Plus className="w-3 h-3" />}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {showNewHabit && (
            <form
              onSubmit={editingHabit ? handleEditHabit : handleCreateHabit}
              className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  value={hTitle}
                  onChange={(e) => setHTitle(e.target.value)}
                  placeholder="Habit name (e.g., Read 20 pages)"
                  className="h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/40"
                />
                <select
                  value={hCat}
                  onChange={(e) => setHCat(e.target.value as HabitCategory)}
                  className="h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/40"
                >
                  <option value="Health">Health</option>
                  <option value="Mind">Mind</option>
                  <option value="Work">Work</option>
                  <option value="Growth">Growth</option>
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <select
                  value={hType}
                  onChange={(e) => setHType(e.target.value as 'boolean' | 'target')}
                  className="h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm"
                >
                  <option value="boolean">Yes / No check-in</option>
                  <option value="target">Measurable target</option>
                </select>
                {hType === 'target' && (
                  <>
                    <input
                      type="number"
                      min={1}
                      value={hTarget}
                      onChange={(e) => setHTarget(Number(e.target.value))}
                      className="h-10 w-24 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm font-mono"
                    />
                    <input
                      type="text"
                      value={hUnit}
                      onChange={(e) => setHUnit(e.target.value)}
                      placeholder="Unit (min, pages)"
                      className="h-10 w-32 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm"
                    />
                  </>
                )}
                <select
                  value={hFreq}
                  onChange={(e) => setHFreq(e.target.value as HabitFrequency)}
                  aria-label="How often"
                  className="h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm"
                >
                  <option value="daily">Every day</option>
                  <option value="weekly">Every week</option>
                  <option value="monthly">Every month</option>
                </select>
                <div className="w-full rounded-xl border border-teal-200 dark:border-teal-500/20 bg-teal-50/60 dark:bg-teal-500/5 p-3 space-y-2">
                  <p className="text-[11px] font-semibold text-teal-700 dark:text-teal-300">
                    Make it automatic — a plan for when, why, and the bad days <span className="font-normal opacity-70">(optional, but this is what makes habits stick)</span>
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <label className="block">
                      <span className="text-[10px] text-slate-500 dark:text-slate-400">After I … (the cue)</span>
                      <input list="core-cue-list" value={hCue} onChange={(e) => setHCue(e.target.value)} maxLength={80} placeholder="my morning coffee" className="mt-0.5 w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/60 text-xs" />
                      <datalist id="core-cue-list">{ANCHOR_SUGGESTIONS.map((a) => <option key={a} value={a} />)}</datalist>
                    </label>
                    <label className="block">
                      <span className="text-[10px] text-slate-500 dark:text-slate-400">Because … (your why)</span>
                      <input value={hWhy} onChange={(e) => setHWhy(e.target.value)} maxLength={120} placeholder="I want a sharper mind" className="mt-0.5 w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/60 text-xs" />
                    </label>
                    <label className="block">
                      <span className="text-[10px] text-slate-500 dark:text-slate-400">If I can't, then …</span>
                      <input list="core-obstacle-list" value={hBackup} onChange={(e) => setHBackup(e.target.value)} maxLength={120} placeholder="I run out of time → 2 pages instead" className="mt-0.5 w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/60 text-xs" />
                      <datalist id="core-obstacle-list">{OBSTACLE_SUGGESTIONS.map((a) => <option key={a} value={a} />)}</datalist>
                    </label>
                  </div>
                  {planSentence(hTitle.trim() || '…', hCue, hBackup) && (
                    <p className="text-[11px] text-teal-800 dark:text-teal-200 font-medium">“{planSentence(hTitle.trim() || '…', hCue, hBackup)}”</p>
                  )}
                </div>                {hFreq !== 'daily' && hType === 'boolean' && (
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">Counts as done each time you tick it — tick it on any day of the {hFreq === 'weekly' ? 'week' : 'month'}.</span>
                )}
                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    onClick={() => { setShowNewHabit(false); setEditingHabit(null); }}
                    className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-medium rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950"
                  >
                    {editingHabit ? 'Save changes' : 'Save Habit'}
                  </button>
                </div>
              </div>
            </form>
          )}

          {filteredHabits.length === 0 ? (
            <div className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">{data.habits.length === 0 ? 'Start your first habit' : 'No habits in this category yet.'}</p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Build it with “New Habit”, or add a ready one from {HABIT_PRESETS.length} templates — daily, weekly or monthly.</p>
              <div className="mt-4 flex justify-center gap-2 flex-wrap">
                <button type="button" onClick={() => setShowTemplates(true)} className="h-10 px-4 rounded-xl bg-teal-600 text-white text-xs font-semibold inline-flex items-center gap-1.5"><LayoutGrid className="w-3.5 h-3.5" />Browse templates</button>
                <button type="button" onClick={() => setShowNewHabit(true)} className="h-10 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5"><Plus className="w-3.5 h-3.5" />New Habit</button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {filteredHabits.map((habit) => {
                const value = dayLog[habit.id] || 0;
                const freq = habitFrequency(habit);
                const progress = habitProgress(habit, data.habitLogs, selectedDate);
                const done = freq === 'daily' ? isHabitComplete(habit, value) : progress.done;
                const streak = habitStreak(habit, data.habitLogs, todayKey);
                const missed = habitMissedPeriods(habit, data.habitLogs, todayKey, 30).length;
                const last14Done = last14.filter((d) => isHabitComplete(habit, data.habitLogs[d]?.[habit.id])).length;
                const periodLabel = freq === 'weekly' ? 'this week' : freq === 'monthly' ? 'this month' : '';

                return (
                  <div
                    key={habit.id}
                    className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col gap-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => onToggleHabit(selectedDate, habit)}
                        className="flex items-start gap-3 text-left flex-1 min-w-0"
                      >
                        <span
                          className={`mt-0.5 h-6 w-6 rounded-lg border flex items-center justify-center shrink-0 transition-colors ${
                            done
                              ? 'bg-teal-600 border-teal-600 text-white dark:bg-teal-500 dark:border-teal-500 dark:text-slate-950'
                              : 'border-slate-300 dark:border-slate-600'
                          }`}
                        >
                          {done && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
                        </span>
                        <div className="min-w-0">
                          <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {habit.title}
                          </h3>
                          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                            {habit.category} · {freq === 'daily' ? 'daily' : freq} · {streak.current}{freq === 'daily' ? 'd' : freq === 'weekly' ? 'wk' : 'mo'} streak · Best {streak.best}
                            {missed > 0 ? <span className="text-rose-500"> · {missed} missed</span> : null}
                          </p>
                          {freq !== 'daily' && (
                            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                              {progress.current}/{progress.target} {periodLabel} · {progress.daysLeft} day{progress.daysLeft === 1 ? '' : 's'} left
                              {habit.createdAt ? ` · since ${formatAge(habit.createdAt, todayKey)} ago` : ''}
                            </p>
                          )}
                          {(habit.cue || habit.why) && (
                            <p className="mt-0.5 text-[11px] text-teal-700 dark:text-teal-300/80 truncate" title={intentionSentence(habit) || habit.why}>
                              {habit.cue ? `After ${habit.cue}, I will ${habit.title.toLowerCase()}` : `Why: ${habit.why}`}
                              {habit.backup ? ` · if not: ${habit.backup}` : ''}
                            </p>
                          )}
                          {freq === 'daily' && habit.createdAt && (
                            <p className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500 font-mono tabular-nums">since {formatAge(habit.createdAt, todayKey)} ago · {last14Done}/14d</p>
                          )}
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => startEditHabit(habit)}
                        aria-label={`Edit ${habit.title}`}
                        className="p-2 rounded-lg text-slate-400 hover:text-teal-600 hover:bg-teal-50 dark:hover:bg-teal-950/30 transition-colors"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteHabit(habit.id)}
                        aria-label={`Delete ${habit.title}`}
                        className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    {habit.type === 'target' && (
                      <div className="flex items-center gap-3">
                        <div className="flex-1 h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-teal-600 dark:bg-teal-400 transition-all"
                            style={{ width: `${Math.min(100, (value / habit.target) * 100)}%` }}
                          />
                        </div>
                        <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {value}/{habit.target} {habit.unit}
                        </span>
                        <button
                          type="button"
                          onClick={() => onSetHabitValue(selectedDate, habit.id, value + Math.max(1, Math.round(habit.target / 4)))}
                          className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-mono hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          +{Math.max(1, Math.round(habit.target / 4))}
                        </button>
                      </div>
                    )}

                    {freq !== 'daily' && (
                      <div className="flex items-center gap-3">
                        <div className="flex-1 h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div className={`h-full rounded-full transition-all ${done ? 'bg-emerald-500' : 'bg-indigo-500 dark:bg-indigo-400'}`} style={{ width: `${Math.round(progress.ratio * 100)}%` }} />
                        </div>
                        <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">{Math.round(progress.ratio * 100)}%</span>
                      </div>
                    )}

                    {/* 14-day mini consistency matrix */}
                    <div className="flex items-center gap-1.5">
                      {last14.map((d) => {
                        const completed = isHabitComplete(habit, data.habitLogs[d]?.[habit.id]);
                        const partial = !completed && (data.habitLogs[d]?.[habit.id] || 0) > 0;
                        return (
                          <button
                            key={d}
                            type="button"
                            onClick={() => onToggleHabit(d, habit)}
                            title={d}
                            className={`h-5 flex-1 rounded-[4px] transition-colors ${
                              completed
                                ? 'bg-teal-600 dark:bg-teal-400'
                                : partial
                                ? 'bg-teal-200 dark:bg-teal-900'
                                : 'bg-slate-100 dark:bg-slate-800'
                            }`}
                          />
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* COUNTERS */}
      {section === 'counters' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Tap counters for reps, pages, cups, or days clean.
            </p>
            <button
              type="button"
              onClick={() => setShowNewCounter((v) => !v)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-xl bg-teal-600 text-white hover:bg-teal-700 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              New Counter
            </button>
          </div>

          {showNewCounter && (
            <form
              onSubmit={handleCreateCounter}
              className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  value={cTitle}
                  onChange={(e) => setCTitle(e.target.value)}
                  placeholder="Counter name (e.g., Pushups, Days sober)"
                  className="h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm"
                />
                <select
                  value={cKind}
                  onChange={(e) => setCKind(e.target.value as 'count' | 'streak')}
                  className="h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm"
                >
                  <option value="count">Manual tap counter (+ / −)</option>
                  <option value="streak">Quit / clean streak (auto days)</option>
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {cKind === 'count' && (
                  <>
                    <input
                      type="text"
                      value={cUnit}
                      onChange={(e) => setCUnit(e.target.value)}
                      placeholder="Unit"
                      className="h-10 w-28 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm"
                    />
                    <input
                      type="number"
                      min={1}
                      value={cStep}
                      onChange={(e) => setCStep(Number(e.target.value))}
                      placeholder="Step"
                      className="h-10 w-20 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm font-mono"
                    />
                  </>
                )}
                <input
                  type="number"
                  min={1}
                  value={cGoal}
                  onChange={(e) => setCGoal(e.target.value)}
                  placeholder="Optional goal"
                  className="h-10 w-32 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm font-mono"
                />
                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    onClick={() => setShowNewCounter(false)}
                    className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-medium rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950"
                  >
                    Save Counter
                  </button>
                </div>
              </div>
            </form>
          )}

          {data.counters.length === 0 ? (
            <div className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                No counters yet. Create one to track reps, cups, pages, or clean streaks.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {data.counters.map((cnt) => {
                const displayVal = cnt.kind === 'streak' ? daysBetween(cnt.startedAt) : cnt.value;
                const progress = cnt.goal ? Math.min(100, (displayVal / cnt.goal) * 100) : 0;

                return (
                  <div
                    key={cnt.id}
                    className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col justify-between gap-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {cnt.kind === 'streak' ? 'Clean streak' : 'Counter'}
                        </p>
                        <h3 className="mt-0.5 text-base font-semibold text-slate-900 dark:text-white">
                          {cnt.title}
                        </h3>
                      </div>
                      <button
                        type="button"
                        onClick={() => onDeleteCounter(cnt.id)}
                        aria-label={`Delete ${cnt.title}`}
                        className="p-2 rounded-lg text-slate-400 hover:text-rose-600 transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div>
                      <div className="flex items-baseline gap-1.5 font-mono tabular-nums">
                        <span className="text-4xl font-bold text-slate-900 dark:text-white">
                          {displayVal}
                        </span>
                        <span className="text-sm text-slate-500 dark:text-slate-400">
                          {cnt.unit}
                          {cnt.goal ? ` / ${cnt.goal}` : ''}
                        </span>
                      </div>
                      {cnt.goal && (
                        <div className="mt-2.5 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-teal-600 dark:bg-teal-400 transition-all"
                            style={{ width: `${progress}%` }}
                          />
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {cnt.kind === 'count' ? (
                        <>
                          <button
                            type="button"
                            onClick={() => onStepCounter(cnt.id, -cnt.step)}
                            className="h-11 w-11 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 active:scale-95 transition"
                            aria-label="Decrease"
                          >
                            <Minus className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onStepCounter(cnt.id, cnt.step)}
                            className="flex-1 h-11 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 font-mono text-sm font-semibold hover:opacity-90 active:scale-95 transition"
                          >
                            +{cnt.step}
                          </button>
                        </>
                      ) : (
                        <p className="flex-1 text-xs text-slate-500 dark:text-slate-400">
                          Auto-counted since {new Date(cnt.startedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                        </p>
                      )}
                      {cnt.kind === 'streak' && pendingResetId === cnt.id ? (
                        <div className="flex items-center gap-1.5">
                          {resetCountdown > 0 ? (
                            <span className="text-[11px] font-mono font-bold text-amber-600 dark:text-amber-400 whitespace-nowrap">
                              Wait {resetCountdown}s
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                onResetCounter(cnt.id);
                                setPendingResetId(null);
                              }}
                              className="h-9 px-2.5 rounded-lg bg-rose-600 text-white text-[11px] font-bold whitespace-nowrap"
                            >
                              Reset Now
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setPendingResetId(null);
                              setResetCountdown(0);
                            }}
                            className="h-9 px-2 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px]"
                          >
                            Keep
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            if (cnt.kind === 'streak') {
                              setPendingResetId(cnt.id);
                              setResetCountdown(delaySec);
                            } else {
                              onResetCounter(cnt.id);
                            }
                          }}
                          aria-label="Reset counter"
                          className="h-11 w-11 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-white active:scale-95 transition shrink-0"
                        >
                          <RotateCcw className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* BODY & MIND */}
      {section === 'body' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Water */}
          {data.settings.modules.water && (
            <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <Droplets className="w-4 h-4 text-sky-500" />
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                    Water Intake
                  </h3>
                </div>
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Goal {data.settings.waterGoalMl} ml
                </span>
              </div>

              <div className="flex items-center gap-5">
                <MiniRing
                  value={metrics.waterMl}
                  max={data.settings.waterGoalMl}
                  size={74}
                  strokeWidth={6}
                  colorClass="stroke-sky-500"
                />
                <div>
                  <p className="text-3xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {metrics.waterMl} <span className="text-sm font-normal text-slate-400">ml</span>
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {Math.round(metrics.waterMl / 250)} glasses · {Math.round((metrics.waterMl / Math.max(1, data.settings.waterGoalMl)) * 100)}% of goal
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => onAddWater(selectedDate, 250)}
                  className="h-11 rounded-xl bg-sky-600 text-white text-xs font-mono font-semibold hover:bg-sky-700 active:scale-95 transition"
                >
                  +250ml
                </button>
                <button
                  type="button"
                  onClick={() => onAddWater(selectedDate, 500)}
                  className="h-11 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-mono font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 active:scale-95 transition"
                >
                  +500ml
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateDaily(selectedDate, { waterMl: 0 })}
                  className="h-11 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Reset
                </button>
              </div>
            </section>
          )}

          {/* Sleep */}
          {data.settings.modules.sleep && (
            <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <Moon className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                    Sleep
                  </h3>
                </div>
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Goal {data.settings.sleepGoalHours}h
                </span>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-3xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {metrics.sleepHours.toFixed(1)}h
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onUpdateDaily(selectedDate, { sleepHours: Math.max(0, metrics.sleepHours - 0.5) })}
                    className="h-10 w-10 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center"
                    aria-label="Subtract 30 min sleep"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateDaily(selectedDate, { sleepHours: Math.min(16, metrics.sleepHours + 0.5) })}
                    className="h-10 w-10 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 flex items-center justify-center"
                    aria-label="Add 30 min sleep"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mb-1.5">Sleep Quality (1–5)</p>
                <div className="grid grid-cols-5 gap-1.5">
                  {[1, 2, 3, 4, 5].map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => onUpdateDaily(selectedDate, { sleepQuality: q })}
                      className={`h-10 rounded-lg font-mono text-sm font-medium ${
                        metrics.sleepQuality === q
                          ? 'bg-teal-600 text-white dark:bg-teal-500 dark:text-slate-950'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            </section>
          )}

          {/* Workout */}
          {data.settings.modules.workout && (
            <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Movement & Workout
                </h3>
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Goal {data.settings.workoutGoalMinutes} min
                </span>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-3xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {metrics.workoutMinutes} <span className="text-sm font-normal text-slate-400">min</span>
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => onUpdateDaily(selectedDate, { workoutMinutes: metrics.workoutMinutes + 15 })}
                    className="h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-mono font-semibold"
                  >
                    +15m
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateDaily(selectedDate, { workoutMinutes: metrics.workoutMinutes + 30 })}
                    className="h-10 px-3 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-mono font-semibold"
                  >
                    +30m
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {['Walking', 'Strength', 'Running', 'Bodyweight', 'Yoga'].map((type) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => onUpdateDaily(selectedDate, { workoutType: type })}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
                      metrics.workoutType === type
                        ? 'bg-teal-600 text-white dark:bg-teal-500 dark:text-slate-950'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {type}
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Mood, Energy & Screen Time */}
          {data.settings.modules.mood && (
            <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Mood, Energy & Screen Time
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {getMoodLabel(metrics.mood)}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-500 dark:text-slate-400 block mb-1">Mood (1–5)</label>
                  <select
                    value={metrics.mood}
                    onChange={(e) => onUpdateDaily(selectedDate, { mood: Number(e.target.value) })}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm"
                  >
                    <option value={0}>Unlogged</option>
                    <option value={1}>1 — Rough</option>
                    <option value={2}>2 — Low</option>
                    <option value={3}>3 — Okay</option>
                    <option value={4}>4 — Good</option>
                    <option value={5}>5 — Great</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs text-slate-500 dark:text-slate-400 block mb-1">Energy (1–5)</label>
                  <select
                    value={metrics.energy}
                    onChange={(e) => onUpdateDaily(selectedDate, { energy: Number(e.target.value) })}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm"
                  >
                    <option value={0}>Unlogged</option>
                    <option value={1}>1 — Drained</option>
                    <option value={2}>2 — Low</option>
                    <option value={3}>3 — Steady</option>
                    <option value={4}>4 — High</option>
                    <option value={5}>5 — Peak</option>
                  </select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-1">
                  <span>Screen time</span>
                  <span className="font-mono tabular-nums">{metrics.screenTimeHours.toFixed(1)} hrs</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={12}
                  step={0.5}
                  value={metrics.screenTimeHours}
                  onChange={(e) => onUpdateDaily(selectedDate, { screenTimeHours: Number(e.target.value) })}
                  className="w-full accent-teal-600"
                />
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
};
