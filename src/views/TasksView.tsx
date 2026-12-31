import React, { useMemo, useState } from 'react';
import { Check, Minus, Play, Plus, RotateCcw, Search, Trash2 } from 'lucide-react';
import { RunRoutineModal } from '../components/v4/RunRoutineModal';
import { CoreData, Goal, GoalCategory, Routine, Task, TaskPriority } from '../types/core';
import { addDays, formatShortDate, toDateKey } from '../utils/date';

interface TasksViewProps {
  data: CoreData;
  onAddTask: (task: Omit<Task, 'id' | 'completed'>) => void;
  onToggleTask: (id: string) => void;
  onDeleteTask: (id: string) => void;
  onAddGoal: (goal: Omit<Goal, 'id'>) => void;
  onUpdateGoalProgress: (id: string, current: number) => void;
  onToggleMilestone: (goalId: string, milestoneId: string) => void;
  onAddMilestone: (goalId: string, title: string) => void;
  onDeleteGoal: (id: string) => void;
  onToggleRoutineStep: (routineId: string, stepId: string) => void;
  onResetRoutine: (routineId: string) => void;
  onAddRoutineStep: (routineId: string, title: string, minutes: number) => void;
  onDeleteRoutineStep: (routineId: string, stepId: string) => void;
  onAddRoutine: (routine: Omit<Routine, 'id' | 'lastResetDate'>) => void;
  forcedSection?: 'tasks' | 'goals' | 'routines';
}

export const TasksView: React.FC<TasksViewProps> = ({
  data,
  onAddTask,
  onToggleTask,
  onDeleteTask,
  onAddGoal,
  onUpdateGoalProgress,
  onToggleMilestone,
  onAddMilestone,
  onDeleteGoal,
  onToggleRoutineStep,
  onResetRoutine,
  onAddRoutineStep,
  onDeleteRoutineStep,
  onAddRoutine,
  forcedSection,
}) => {
  const [localSection, setLocalSection] = useState<'tasks' | 'goals' | 'routines'>('tasks');
  const section = forcedSection || localSection;
  const [taskFilter, setTaskFilter] = useState<'all' | 'active' | 'done'>('active');
  const [search, setSearch] = useState('');

  // Task form
  const [tTitle, setTTitle] = useState('');
  const [tPriority, setTPriority] = useState<TaskPriority>('Medium');
  const [tCat, setTCat] = useState('Personal');
  const [tDue, setTDue] = useState(toDateKey());

  // Goal form
  const [showNewGoal, setShowNewGoal] = useState(false);
  const [gTitle, setGTitle] = useState('');
  const [gCat, setGCat] = useState<GoalCategory>('Personal');
  const [gTarget, setGTarget] = useState(10);
  const [gUnit, setGUnit] = useState('steps');
  const [gDate, setGDate] = useState(addDays(toDateKey(), 60));
  const [milestoneInputs, setMilestoneInputs] = useState<Record<string, string>>({});

  // Routine forms
  const [stepInputs, setStepInputs] = useState<Record<string, string>>({});
  const [stepMinutes, setStepMinutes] = useState<Record<string, number>>({});
  const [showNewRoutine, setShowNewRoutine] = useState(false);
  const [rTitle, setRTitle] = useState('');
  const [rPeriod, setRPeriod] = useState<'Morning' | 'Evening'>('Morning');

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.tasks.filter((t) => {
      if (taskFilter === 'active' && t.completed) return false;
      if (taskFilter === 'done' && !t.completed) return false;
      if (q && !t.title.toLowerCase().includes(q) && !t.category.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data.tasks, taskFilter, search]);

  const handleAddTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!tTitle.trim()) return;
    onAddTask({
      title: tTitle.trim(),
      priority: tPriority,
      category: tCat.trim() || 'Personal',
      dueDate: tDue || toDateKey(),
    });
    setTTitle('');
  };

  const handleAddGoal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!gTitle.trim()) return;
    onAddGoal({
      title: gTitle.trim(),
      category: gCat,
      targetDate: gDate,
      current: 0,
      target: Math.max(1, Number(gTarget) || 1),
      unit: gUnit.trim() || 'units',
      milestones: [],
    });
    setGTitle('');
    setShowNewGoal(false);
  };

  const priorityOrder = (p: TaskPriority) =>
    p === 'High' ? 'text-rose-600 dark:text-rose-400' : p === 'Medium' ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400';

  const pageMeta =
    section === 'tasks'
      ? {
          eyebrow: 'Daily Growth',
          title: 'To-Do Tasks',
          subtitle: 'Capture priorities, organize due dates, and clear your day cleanly.',
        }
      : section === 'goals'
      ? {
          eyebrow: 'Daily Growth',
          title: 'Life Goals',
          subtitle: 'Long-term outcomes broken down into measurable targets and milestones.',
        }
      : {
          eyebrow: 'Daily Growth',
          title: 'Routines',
          subtitle: 'Reusable morning and evening checklists that reset automatically.',
        };

  const [running, setRunning] = useState<Routine | null>(null);

  return (
    <div className="space-y-7">
      {running && (
        <RunRoutineModal routine={running} settings={data.settings} voice={data.settings.autoSpeak !== false} onToggleStep={onToggleRoutineStep} onClose={() => setRunning(null)} />
      )}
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
                { id: 'tasks', label: 'To-Do' },
                { id: 'goals', label: 'Goals' },
                { id: 'routines', label: 'Routines' },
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

      {/* TO-DO LIST */}
      {section === 'tasks' && (
        <div className="space-y-4">
          <form
            onSubmit={handleAddTask}
            className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3"
          >
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={tTitle}
                onChange={(e) => setTTitle(e.target.value)}
                placeholder="What needs to get done?"
                className="flex-1 min-w-0 h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/40"
              />
              <button
                type="submit"
                className="h-11 px-4 rounded-xl bg-teal-600 text-white text-sm font-medium hover:bg-teal-700 whitespace-nowrap shrink-0"
              >
                Add Task
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={tPriority}
                onChange={(e) => setTPriority(e.target.value as TaskPriority)}
                className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60"
              >
                <option value="High">High priority</option>
                <option value="Medium">Medium priority</option>
                <option value="Low">Low priority</option>
              </select>
              <input
                type="text"
                value={tCat}
                onChange={(e) => setTCat(e.target.value)}
                placeholder="Area"
                className="h-9 w-28 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60"
              />
              <input
                type="date"
                value={tDue}
                onChange={(e) => setTDue(e.target.value)}
                className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 font-mono"
              />
            </div>
          </form>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              {(['active', 'all', 'done'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setTaskFilter(f)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg capitalize ${
                    taskFilter === f
                      ? 'bg-slate-900 text-white dark:bg-teal-500 dark:text-slate-950'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search tasks..."
                className="h-10 pl-9 pr-3 w-full sm:w-56 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#121820] text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/40"
              />
            </div>
          </div>

          <div className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl divide-y divide-slate-100 dark:divide-slate-800/80">
            {filteredTasks.length === 0 ? (
              <p className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No matching tasks found.
              </p>
            ) : (
              filteredTasks.map((task) => (
                <div key={task.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <button
                    type="button"
                    onClick={() => onToggleTask(task.id)}
                    className="flex items-center gap-3.5 flex-1 min-w-0 text-left min-h-[44px]"
                  >
                    <span
                      className={`h-5 w-5 rounded-full border flex items-center justify-center shrink-0 ${
                        task.completed
                          ? 'bg-teal-600 border-teal-600 text-white dark:bg-teal-500 dark:border-teal-500 dark:text-slate-950'
                          : 'border-slate-300 dark:border-slate-600'
                      }`}
                    >
                      {task.completed && <Check className="w-3 h-3 stroke-[2.5]" />}
                    </span>
                    <div className="min-w-0">
                      <p
                        className={`text-sm font-medium truncate ${
                          task.completed ? 'line-through text-slate-400' : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {task.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        <span className={priorityOrder(task.priority)}>{task.priority}</span>
                        {' · '}
                        {task.category}
                        {' · '}
                        {formatShortDate(task.dueDate)}
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteTask(task.id)}
                    aria-label="Delete task"
                    className="p-2 rounded-lg text-slate-400 hover:text-rose-600 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* GOALS */}
      {section === 'goals' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Track bigger outcomes with measurable progress and milestones.
            </p>
            <button
              type="button"
              onClick={() => setShowNewGoal((v) => !v)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-xl bg-teal-600 text-white hover:bg-teal-700 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              New Goal
            </button>
          </div>

          {showNewGoal && (
            <form
              onSubmit={handleAddGoal}
              className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  value={gTitle}
                  onChange={(e) => setGTitle(e.target.value)}
                  placeholder="Goal title"
                  className="h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm"
                />
                <select
                  value={gCat}
                  onChange={(e) => setGCat(e.target.value as GoalCategory)}
                  className="h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm"
                >
                  <option value="Health">Health</option>
                  <option value="Career">Career</option>
                  <option value="Learning">Learning</option>
                  <option value="Finance">Finance</option>
                  <option value="Personal">Personal</option>
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="number"
                  min={1}
                  value={gTarget}
                  onChange={(e) => setGTarget(Number(e.target.value))}
                  className="h-10 w-24 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm font-mono"
                />
                <input
                  type="text"
                  value={gUnit}
                  onChange={(e) => setGUnit(e.target.value)}
                  placeholder="Unit"
                  className="h-10 w-28 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm"
                />
                <input
                  type="date"
                  value={gDate}
                  onChange={(e) => setGDate(e.target.value)}
                  className="h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm font-mono"
                />
                <button
                  type="submit"
                  className="ml-auto px-4 py-2 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-medium"
                >
                  Save Goal
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {data.goals.map((goal) => {
              const pct = Math.min(100, Math.round((goal.current / Math.max(1, goal.target)) * 100));
              const step = goal.target <= 10 ? 0.5 : Math.max(1, Math.round(goal.target * 0.05));
              return (
                <div
                  key={goal.id}
                  className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                        {goal.category} · Due {formatShortDate(goal.targetDate)}
                      </p>
                      <h3 className="mt-1 text-base font-semibold text-slate-900 dark:text-white">
                        {goal.title}
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDeleteGoal(goal.id)}
                      aria-label={`Delete ${goal.title}`}
                      className="p-2 text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs font-mono tabular-nums mb-1.5">
                      <span className="text-slate-700 dark:text-slate-200">
                        {goal.current} / {goal.target} {goal.unit}
                      </span>
                      <span className="font-semibold text-teal-700 dark:text-teal-300">{pct}%</span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-teal-600 dark:bg-teal-400 transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="mt-2.5 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onUpdateGoalProgress(goal.id, Math.round((goal.current - step) * 10) / 10)}
                        className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center"
                        aria-label="Decrease progress"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateGoalProgress(goal.id, Math.round((goal.current + step) * 10) / 10)}
                        className="h-8 px-3 rounded-lg bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-mono font-medium"
                      >
                        +{step} {goal.unit}
                      </button>
                    </div>
                  </div>

                  {/* Milestones */}
                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 space-y-2">
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Milestones</p>
                    {goal.milestones.map((ms) => (
                      <button
                        key={ms.id}
                        type="button"
                        onClick={() => onToggleMilestone(goal.id, ms.id)}
                        className="w-full flex items-center gap-2.5 text-left text-sm py-1"
                      >
                        <span
                          className={`h-4 w-4 rounded border flex items-center justify-center shrink-0 ${
                            ms.done
                              ? 'bg-teal-600 border-teal-600 text-white dark:bg-teal-500 dark:border-teal-500 dark:text-slate-950'
                              : 'border-slate-300 dark:border-slate-600'
                          }`}
                        >
                          {ms.done && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                        </span>
                        <span className={ms.done ? 'line-through text-slate-400' : 'text-slate-700 dark:text-slate-300'}>
                          {ms.title}
                        </span>
                      </button>
                    ))}
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const val = (milestoneInputs[goal.id] || '').trim();
                        if (!val) return;
                        onAddMilestone(goal.id, val);
                        setMilestoneInputs((prev) => ({ ...prev, [goal.id]: '' }));
                      }}
                      className="flex items-center gap-2 pt-1"
                    >
                      <input
                        type="text"
                        value={milestoneInputs[goal.id] || ''}
                        onChange={(e) =>
                          setMilestoneInputs((prev) => ({ ...prev, [goal.id]: e.target.value }))
                        }
                        placeholder="Add milestone..."
                        className="flex-1 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-xs"
                      />
                      <button
                        type="submit"
                        className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
                      >
                        Add
                      </button>
                    </form>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ROUTINES */}
      {section === 'routines' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Reusable checklists that automatically reset each morning.
            </p>
            <button
              type="button"
              onClick={() => setShowNewRoutine((v) => !v)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-xl bg-teal-600 text-white hover:bg-teal-700 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              New Routine
            </button>
          </div>

          {showNewRoutine && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!rTitle.trim()) return;
                onAddRoutine({
                  title: rTitle.trim(),
                  period: rPeriod,
                  steps: [],
                });
                setRTitle('');
                setShowNewRoutine(false);
              }}
              className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center gap-2.5"
            >
              <input
                type="text"
                required
                value={rTitle}
                onChange={(e) => setRTitle(e.target.value)}
                placeholder="Routine name (e.g. Afternoon Deep Reset)"
                className="flex-1 min-w-[200px] h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm"
              />
              <select
                value={rPeriod}
                onChange={(e) => setRPeriod(e.target.value as 'Morning' | 'Evening')}
                className="h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm"
              >
                <option value="Morning">Morning</option>
                <option value="Evening">Evening</option>
              </select>
              <button
                type="submit"
                className="h-11 px-4 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-semibold whitespace-nowrap shrink-0"
              >
                Create Routine
              </button>
            </form>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {data.routines.map((rtn) => {
              const totalMin = rtn.steps.reduce((acc, s) => acc + s.minutes, 0);
              const doneCount = rtn.steps.filter((s) => s.done).length;
              const pct = rtn.steps.length > 0 ? Math.round((doneCount / rtn.steps.length) * 100) : 0;
              return (
                <div
                  key={rtn.id}
                  className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          {rtn.period} · {totalMin} min · {doneCount}/{rtn.steps.length} done ({pct}%)
                        </p>
                        <h3 className="mt-0.5 text-base font-semibold text-slate-900 dark:text-white">
                          {rtn.title}
                        </h3>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {rtn.steps.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setRunning(rtn)}
                            aria-label={`Run ${rtn.title} step by step`}
                            title="Run mode — one step at a time with the coach voice"
                            className="p-2 rounded-lg text-teal-600 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-500/10"
                          >
                            <Play className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onResetRoutine(rtn.id)}
                          className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white"
                          aria-label="Reset routine"
                        >
                          <RotateCcw className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  {rtn.steps.length === 0 ? (
                    <p className="py-4 text-xs text-center text-slate-400">
                      No steps yet. Add your first step below.
                    </p>
                  ) : (
                    <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {rtn.steps.map((step) => (
                        <li key={step.id} className="flex items-center justify-between gap-2 py-2.5">
                          <button
                            type="button"
                            onClick={() => onToggleRoutineStep(rtn.id, step.id)}
                            className="flex items-center gap-3 flex-1 min-w-0 text-left min-h-[44px]"
                          >
                            <span
                              className={`h-5 w-5 rounded border flex items-center justify-center shrink-0 ${
                                step.done
                                  ? 'bg-teal-600 border-teal-600 text-white dark:bg-teal-500 dark:border-teal-500 dark:text-slate-950'
                                  : 'border-slate-300 dark:border-slate-600'
                              }`}
                            >
                              {step.done && <Check className="w-3 h-3 stroke-[2.5]" />}
                            </span>
                            <span
                              className={`text-sm truncate ${
                                step.done ? 'line-through text-slate-400' : 'text-slate-800 dark:text-slate-200'
                              }`}
                            >
                              {step.title}
                            </span>
                          </button>
                          <span className="text-xs font-mono tabular-nums text-slate-400 shrink-0">
                            {step.minutes}m
                          </span>
                          <button
                            type="button"
                            onClick={() => onDeleteRoutineStep(rtn.id, step.id)}
                            className="p-2 text-slate-400 hover:text-rose-600"
                            aria-label="Remove step"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const val = (stepInputs[rtn.id] || '').trim();
                      if (!val) return;
                      const mins = stepMinutes[rtn.id] || 5;
                      onAddRoutineStep(rtn.id, val, mins);
                      setStepInputs((prev) => ({ ...prev, [rtn.id]: '' }));
                    }}
                    className="flex items-center gap-2 pt-1"
                  >
                    <input
                      type="text"
                      value={stepInputs[rtn.id] || ''}
                      onChange={(e) => setStepInputs((prev) => ({ ...prev, [rtn.id]: e.target.value }))}
                      placeholder="Add routine step..."
                      className="flex-1 min-w-0 h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm"
                    />
                    <select
                      value={stepMinutes[rtn.id] || 5}
                      onChange={(e) =>
                        setStepMinutes((prev) => ({ ...prev, [rtn.id]: Number(e.target.value) }))
                      }
                      aria-label="Step duration"
                      className="h-10 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-xs font-mono"
                    >
                      <option value={2}>2m</option>
                      <option value={5}>5m</option>
                      <option value={10}>10m</option>
                      <option value={15}>15m</option>
                      <option value={20}>20m</option>
                      <option value={30}>30m</option>
                    </select>
                    <button
                      type="submit"
                      className="h-10 px-3.5 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-medium shrink-0"
                    >
                      Add
                    </button>
                  </form>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
