/**
 * v6 agent tools — structured results, undo, bulk-delete confirmation, the new edit/read/navigation
 * tools and the Gemini Live declarations. Pure logic: an in-memory store stands in for useCoreStore.
 * Run: npm test
 */
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type {
  CoreData,
  Habit,
  JournalEntry,
  MealEntry,
  Medicine,
  Reminder,
  ReminderFrequency,
  ReminderOutcome,
  Task, ScheduleEvent, Routine, RoutineStep } from '../src/types/core';
import { createEmptyData } from '../src/data/seed';
import { addDays, createId, emptyDailyMetrics, toDateKey } from '../src/utils/date';
import { reminderFrequency } from '../src/utils/recurrence';
import { buildChallenge, type NewChallengeInput } from '../src/utils/challengeEngine';
import type { StoreApi } from '../src/services/agentExecutor';
import {
  HANDLED_TOOLS,
  clearUndoStack,
  executeAgentActions,
  executeAgentActionsDetailed,
  matchAll,
  needsConfirmation,
  patchData,
  peekUndo,
  resolveDueDate,
  undoLastAction,
  type AgentActionResult,
} from '../src/services/agentExecutor';
import { AGENT_TOOL_NAMES, AGENT_TOOLS, parseActions, toLiveFunctionDeclarations, type AgentAction } from '../src/services/agentTools';
import { on, type AppEvents } from '../src/utils/appBus';

// ---------------------------------------------------------------------------
// In-memory store — mirrors the real store's semantics for the actions the executor uses.
// `set` behaves like React's useState setter: a function is an updater that receives the latest
// state (the real `replaceData` forwards straight to that setter, which `patchData` relies on).
// ---------------------------------------------------------------------------

type Setter = CoreData | ((prev: CoreData) => CoreData);

class FakeStore {
  state: CoreData;
  constructor(state: CoreData) {
    this.state = state;
  }
  get data(): CoreData {
    return this.state;
  }
  private set(next: Setter): void {
    this.state = typeof next === 'function' ? next(this.state) : next;
  }
  private day(dateKey: string) {
    return this.state.dailyLogs[dateKey] || emptyDailyMetrics();
  }

  replaceData(next: Setter): void {
    this.set(next);
  }

  updateSettings(patch: Partial<CoreData['settings']>): void {
    this.set((p) => ({ ...p, settings: { ...p.settings, ...patch } }));
  }

  // habits
  addHabit(habit: Omit<Habit, 'id' | 'createdAt'>): void {
    const next: Habit = { ...habit, id: createId('hab'), createdAt: toDateKey() };
    this.set((p) => ({ ...p, habits: [...p.habits, next] }));
  }
  deleteHabit(id: string): void {
    this.set((p) => ({ ...p, habits: p.habits.filter((h) => h.id !== id) }));
  }
  updateHabit(id: string, patch: Partial<Habit>): void {
    this.set((p) => ({ ...p, habits: p.habits.map((h) => (h.id === id ? { ...h, ...patch, id } : h)) }));
  }
  setHabitValue(dateKey: string, habitId: string, value: number): void {
    this.set((p) => ({ ...p, habitLogs: { ...p.habitLogs, [dateKey]: { ...(p.habitLogs[dateKey] || {}), [habitId]: Math.max(0, value) } } }));
  }

  // metrics
  updateDailyMetrics(dateKey: string, patch: Partial<CoreData['dailyLogs'][string]>): void {
    this.set((p) => {
      const current = p.dailyLogs[dateKey] || emptyDailyMetrics();
      const safe = patch.waterMl !== undefined ? { ...patch, waterMl: Math.min(6000, Math.max(0, patch.waterMl)) } : patch;
      return { ...p, dailyLogs: { ...p.dailyLogs, [dateKey]: { ...current, ...safe } } };
    });
  }
  addWater(dateKey: string, amountMl: number): void {
    this.set((p) => {
      const current = p.dailyLogs[dateKey] || emptyDailyMetrics();
      return { ...p, dailyLogs: { ...p.dailyLogs, [dateKey]: { ...current, waterMl: Math.min(6000, Math.max(0, current.waterMl + amountMl)) } } };
    });
  }
  addWorkoutMinutes(dateKey: string, minutes: number, workoutType?: string): void {
    this.set((p) => {
      const current = p.dailyLogs[dateKey] || emptyDailyMetrics();
      return { ...p, dailyLogs: { ...p.dailyLogs, [dateKey]: { ...current, workoutMinutes: Math.max(0, current.workoutMinutes + minutes), workoutType: workoutType || current.workoutType || 'Strength' } } };
    });
  }
  toggleCareCheck(dateKey: string, field: keyof NonNullable<CoreData['dailyLogs'][string]['dailyChecklist']>, value?: boolean): void {
    this.set((p) => {
      const current = p.dailyLogs[dateKey] || emptyDailyMetrics();
      const checklist = current.dailyChecklist || {};
      const nextVal = value !== undefined ? value : !checklist[field];
      return { ...p, dailyLogs: { ...p.dailyLogs, [dateKey]: { ...current, dailyChecklist: { ...checklist, [field]: nextVal } } } };
    });
  }

  // counters
  addCounter(counter: Omit<CoreData['counters'][number], 'id' | 'updatedAt' | 'startedAt'>): void {
    const now = new Date().toISOString();
    const next = { ...counter, id: createId('cnt'), startedAt: now, updatedAt: now };
    this.set((p) => ({ ...p, counters: [next, ...p.counters] }));
  }
  stepCounter(id: string, delta: number): void {
    const now = new Date().toISOString();
    this.set((p) => ({ ...p, counters: p.counters.map((c) => (c.id === id ? { ...c, value: Math.max(0, c.value + delta), updatedAt: now } : c)) }));
  }
  deleteCounter(id: string): void {
    this.set((p) => ({ ...p, counters: p.counters.filter((c) => c.id !== id) }));
  }

  // tasks & goals
  addTask(task: Omit<Task, 'id' | 'completed'>): void {
    const next: Task = { ...task, id: createId('tsk'), completed: false };
    this.set((p) => ({ ...p, tasks: [next, ...p.tasks] }));
  }
  toggleTask(id: string): void {
    this.set((p) => ({ ...p, tasks: p.tasks.map((t) => (t.id === id ? { ...t, completed: !t.completed, completedAt: !t.completed ? new Date().toISOString() : undefined } : t)) }));
  }
  deleteTask(id: string): void {
    this.set((p) => ({ ...p, tasks: p.tasks.filter((t) => t.id !== id) }));
  }
  updateGoalProgress(id: string, current: number): void {
    this.set((p) => ({ ...p, goals: p.goals.map((g) => (g.id === id ? { ...g, current: Math.max(0, Math.min(g.target, current)) } : g)) }));
  }

  // reminders
  addReminder(rem: Omit<Reminder, 'id'> & { id?: string }): void {
    const frequency = reminderFrequency(rem);
    const next: Reminder = { ...rem, id: rem.id || createId('rem'), frequency, createdAt: rem.createdAt || new Date().toISOString(), ...(frequency === 'monthly' ? { dayOfMonth: rem.dayOfMonth || 15 } : {}) };
    this.set((p) => ({ ...p, reminders: [next, ...p.reminders] }));
  }
  updateReminder(id: string, patch: Partial<Reminder>): void {
    this.set((p) => ({ ...p, reminders: p.reminders.map((r) => {
      if (r.id !== id) return r;
      const merged: Reminder = { ...r, ...patch, id };
      return { ...merged, frequency: reminderFrequency(merged) };
    }) }));
  }
  deleteReminder(id: string): void {
    this.set((p) => ({ ...p, reminders: p.reminders.filter((r) => r.id !== id) }));
  }
  logReminderOutcome(id: string, status: ReminderOutcome['status'], via: ReminderOutcome['via'] = 'manual', dateKey: string = toDateKey()): void {
    this.set((p) => ({ ...p, reminderLogs: { ...(p.reminderLogs || {}), [dateKey]: { ...(p.reminderLogs?.[dateKey] || {}), [id]: { status, at: new Date().toISOString(), via } } } }));
  }

  // focus, journal, meals, expenses, measurements
  logFocusSession(session: Omit<CoreData['focusSessions'][number], 'id' | 'completedAt'>): void {
    const next = { ...session, id: createId('fc'), completedAt: new Date().toISOString() };
    this.set((p) => {
      const current = p.dailyLogs[session.date] || emptyDailyMetrics();
      return { ...p, focusSessions: [next, ...p.focusSessions], dailyLogs: { ...p.dailyLogs, [session.date]: { ...current, focusMinutes: current.focusMinutes + (session.mode === 'Focus' || session.mode === 'Deep' ? session.minutes : 0) } } };
    });
  }
  addJournalEntry(entry: Omit<JournalEntry, 'id' | 'createdAt'>): void {
    const next: JournalEntry = { ...entry, id: createId('jr'), createdAt: new Date().toISOString() };
    this.set((p) => ({ ...p, journal: [next, ...p.journal] }));
  }
  deleteJournalEntry(id: string): void {
    this.set((p) => ({ ...p, journal: p.journal.filter((j) => j.id !== id) }));
  }
  addMeal(meal: Omit<MealEntry, 'id'>): void {
    const next: MealEntry = { ...meal, id: createId('ml') };
    this.set((p) => ({ ...p, meals: [next, ...p.meals] }));
  }
  deleteMeal(id: string): void {
    this.set((p) => ({ ...p, meals: p.meals.filter((m) => m.id !== id) }));
  }
  addExpense(entry: Omit<NonNullable<CoreData['expenses']>[number], 'id' | 'createdAt'>): void {
    const next = { ...entry, id: createId('exp'), createdAt: new Date().toISOString() };
    this.set((p) => {
      const current = p.dailyLogs[entry.date] || emptyDailyMetrics();
      return { ...p, expenses: [next, ...(p.expenses || [])].slice(0, 200), dailyLogs: { ...p.dailyLogs, [entry.date]: { ...current, spentAmount: Math.round(((current.spentAmount || 0) + entry.amount) * 100) / 100, noSpend: false } } };
    });
  }
  deleteExpense(id: string): void {
    this.set((p) => {
      const target = (p.expenses || []).find((e) => e.id === id);
      if (!target) return p;
      const current = p.dailyLogs[target.date] || emptyDailyMetrics();
      return { ...p, expenses: (p.expenses || []).filter((e) => e.id !== id), dailyLogs: { ...p.dailyLogs, [target.date]: { ...current, spentAmount: Math.max(0, Math.round(((current.spentAmount || 0) - target.amount) * 100) / 100) } } };
    });
  }
  addMeasurement(entry: Omit<NonNullable<CoreData['measurements']>[number], 'id'>): void {
    const next = { ...entry, id: createId('bm') };
    this.set((p) => ({ ...p, measurements: [next, ...(p.measurements || [])].slice(0, 120) }));
  }
  deleteMeasurement(id: string): void {
    this.set((p) => ({ ...p, measurements: (p.measurements || []).filter((m) => m.id !== id) }));
  }

  // medicines
  addMedicine(med: Omit<Medicine, 'id' | 'createdAt'>): string {
    const next: Medicine = { ...med, id: createId('med'), createdAt: new Date().toISOString() };
    const reminders: Reminder[] = med.times.map((time) => ({ id: createId('rem'), title: `${med.name} — dose at ${time}`, category: 'Medicine', time, intervalMinutes: 0, enabled: true, strict: true, speakAI: true, medicineId: next.id }));
    this.set((p) => ({ ...p, medicines: [next, ...(p.medicines || [])], reminders: [...p.reminders, ...reminders] }));
    return next.id;
  }
  deleteMedicine(id: string): void {
    this.set((p) => ({ ...p, medicines: (p.medicines || []).filter((m) => m.id !== id), reminders: p.reminders.filter((r) => !(r.category === 'Medicine' && (r.medicineId ?? '') === id)) }));
  }
  updateMedicine(id: string, patch: Partial<Medicine>): void {
    this.set((p) => ({ ...p, medicines: (p.medicines || []).map((m) => (m.id === id ? { ...m, ...patch } : m)) }));
  }
  logDose(dateKey: string, medicineId: string, time: string, status: 'taken' | 'skipped'): void {
    this.set((p) => {
      const key = `${medicineId}@${time}`;
      const meds = p.medicines || [];
      const med = meds.find((m) => m.id === medicineId);
      return {
        ...p,
        medicationLogs: { ...(p.medicationLogs || {}), [dateKey]: { ...(p.medicationLogs?.[dateKey] || {}), [key]: status } },
        medicines: status === 'taken' && med && typeof med.stock === 'number' ? meds.map((m) => (m.id === medicineId ? { ...m, stock: Math.max(0, (m.stock || 0) - (m.stockPerDose || 1)) } : m)) : meds,
      };
    });
  }

  // misc
  toggleNoSpendDay(dateKey: string): void {
    this.set((p) => {
      const current = p.dailyLogs[dateKey] || emptyDailyMetrics();
      return { ...p, dailyLogs: { ...p.dailyLogs, [dateKey]: { ...current, noSpend: !current.noSpend } } };
    });
  }
  logShampooWash(dateKey: string): void {
    this.set((p) => ({ ...p, shampoo: { washDates: Array.from(new Set([dateKey, ...(p.shampoo?.washDates || [])])).sort((a, b) => b.localeCompare(a)), targetEveryDays: p.shampoo?.targetEveryDays ?? 3 } }));
  }
  removeShampooWash(dateKey: string): void {
    this.set((p) => ({ ...p, shampoo: { ...(p.shampoo || { washDates: [], targetEveryDays: 3 }), washDates: (p.shampoo?.washDates || []).filter((d) => d !== dateKey) } }));
  }
  rememberFact(fact: string, category: string): void {
    this.set((p) => ({ ...p, agentMemory: [{ id: createId('mem'), fact, category: category as never, createdAt: new Date().toISOString(), source: 'ai', importance: 60 }, ...(p.agentMemory || [])] }));
  }
  forgetFact(match: string): void {
    this.set((p) => ({ ...p, agentMemory: (p.agentMemory || []).filter((e) => !(e.id === match || e.fact.toLowerCase().includes(match.toLowerCase()))) }));
  }
  addShoppingItem(item: string): void {
    this.set((p) => (p.shopping?.some((x) => x.toLowerCase() === item.toLowerCase()) ? p : { ...p, shopping: [item, ...(p.shopping || [])].slice(0, 60) }));
  }
  removeShoppingItem(item: string): void {
    this.set((p) => ({ ...p, shopping: (p.shopping || []).filter((x) => x !== item) }));
  }
  addActivitySample(sample: Omit<NonNullable<CoreData['activitySamples']>[number], 'id'>): string {
    const next = { ...sample, id: createId('act') };
    this.set((p) => ({ ...p, activitySamples: [next, ...(p.activitySamples || [])] }));
    return next.id;
  }
  deleteActivitySample(id: string): void {
    this.set((p) => ({ ...p, activitySamples: (p.activitySamples || []).filter((s) => s.id !== id) }));
  }
  addStake(rule: string, penalty: string, category = 'Habit'): string {
    const item = { id: createId('stake'), rule, penalty, category, active: true, misses: 0, createdAt: new Date().toISOString() } as never;
    this.set((p) => ({ ...p, stakes: [item, ...(p.stakes || [])] }));
    return (item as { id: string }).id;
  }
  deleteStake(id: string): void {
    this.set((p) => ({ ...p, stakes: (p.stakes || []).filter((s) => s.id !== id) }));
  }
  startChallenge(input: NewChallengeInput): string {
    const next = buildChallenge(input);
    this.set((p) => ({ ...p, challenges: [...(p.challenges || []), next] }));
    return next.id;
  }
  deleteChallenge(id: string): void {
    this.set((p) => ({ ...p, challenges: (p.challenges || []).filter((c) => c.id !== id) }));
  }
  // ---- v8: the smart schedule, the routine clock and skincare ----
  addScheduleEvent(event: Omit<ScheduleEvent, 'id' | 'createdAt'> & { id?: string }): string {
    const item = { ...event, id: event.id || createId('evt'), createdAt: new Date().toISOString() } as ScheduleEvent;
    this.set((p) => ({ ...p, schedule: [item, ...(p.schedule || [])] }));
    return item.id;
  }
  updateScheduleEvent(id: string, patch: Partial<ScheduleEvent>): void {
    this.set((p) => ({ ...p, schedule: (p.schedule || []).map((e) => (e.id === id ? { ...e, ...patch, id } : e)) }));
  }
  deleteScheduleEvent(id: string): void {
    this.set((p) => ({ ...p, schedule: (p.schedule || []).filter((e) => e.id !== id) }));
  }
  toggleScheduleDone(id: string, dateKey: string): void {
    this.set((p) => ({ ...p, schedule: (p.schedule || []).map((e) => (e.id === id ? { ...e, doneDates: { ...(e.doneDates || {}), [dateKey]: new Date().toISOString() } } : e)) }));
  }
  applyScheduleMoves(moves: Array<{ id: string; start: string; end?: string; reason?: string }>): void {
    this.set((p) => ({ ...p, schedule: (p.schedule || []).map((e) => { const m = moves.find((x) => x.id === e.id); return m ? { ...e, start: m.start, end: m.end ?? e.end, movedFrom: { start: e.start, date: e.date } } : e; }) }));
  }
  updateRoutine(id: string, patch: Partial<Routine>): void {
    this.set((p) => ({ ...p, routines: p.routines.map((r) => (r.id === id ? { ...r, ...patch, id } : r)) }));
  }
  updateRoutineStep(routineId: string, stepId: string, patch: Partial<RoutineStep>): void {
    this.set((p) => ({ ...p, routines: p.routines.map((r) => (r.id === routineId ? { ...r, steps: r.steps.map((s) => (s.id === stepId ? { ...s, ...patch, id: stepId } : s)) } : r)) }));
  }
  toggleSkincareStep(stepId: string, dateKey: string): void {
    this.set((p) => {
      const state = p.skincare || { steps: [], logs: {} };
      const day = { ...(state.logs?.[dateKey] || {}) };
      if (day[stepId]) delete day[stepId];
      else day[stepId] = new Date().toISOString();
      return { ...p, skincare: { ...state, logs: { ...(state.logs || {}), [dateKey]: day } } };
    });
  }
}

/** The fake store typed as the real StoreApi; any method the fake lacks throws instead of silently doing nothing. */
function makeStore(data: CoreData): StoreApi {
  const fake = new FakeStore(data);
  return new Proxy(fake as unknown as Record<string, unknown>, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      return () => {
        throw new Error(`fake store has no "${prop}"`);
      };
    },
  }) as unknown as StoreApi;
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const TODAY = toDateKey();

function habit(partial: Partial<Habit>): Habit {
  return { id: 'h1', title: 'Read', category: 'Growth', type: 'boolean', target: 1, unit: 'done', createdAt: '2026-01-01', ...partial };
}

function rem(partial: Partial<Reminder>): Reminder {
  return { id: 'r1', title: 'Stretch', category: 'General', time: '09:00', intervalMinutes: 0, enabled: true, frequency: 'daily', ...partial };
}

function task(partial: Partial<Task>): Task {
  return { id: 't1', title: 'Buy milk', priority: 'Medium', category: 'Personal', dueDate: TODAY, completed: false, ...partial };
}

function fixture(): CoreData {
  const base = createEmptyData('Tester');
  return {
    ...base,
    habits: [habit({ id: 'h1', title: 'Read 20 pages' }), habit({ id: 'h2', title: 'Push-ups', category: 'Health' })],
    habitLogs: { [TODAY]: { h1: 1 } },
    dailyLogs: { [TODAY]: { ...emptyDailyMetrics(), waterMl: 1200, sleepHours: 7.5, sleepQuality: 4, mood: 4, energy: 3, focusMinutes: 45, workoutMinutes: 30, workoutType: 'Strength' } },
    tasks: [task({ id: 't1', title: 'Buy milk' }), task({ id: 't2', title: 'Call the dentist', priority: 'High' }), task({ id: 't3', title: 'Stretch', completed: false }), task({ id: 't4', title: 'Stretch morning' }), task({ id: 't5', title: 'Stretch evening' }), task({ id: 't6', title: 'Morning run' })],
    reminders: [
      rem({ id: 'r1', title: 'Morning stretch', time: '07:00' }),
      rem({ id: 'r2', title: 'Drink water', category: 'Water', time: '08:00' }),
      rem({ id: 'r3', title: 'Evening review', time: '21:00' }),
    ],
    reminderLogs: { [TODAY]: { r1: { status: 'done', at: '' }, r2: { status: 'missed', at: '' } } },
    meals: [{ id: 'm1', date: TODAY, type: 'Lunch', description: 'Chicken rice', calories: 1850, proteinGrams: 110, time: '13:00' }],
    goals: [{ id: 'g1', title: 'Read 12 books', category: 'Learning', targetDate: '2027-12-31', current: 3, target: 12, unit: 'books', milestones: [] }],
    medicines: [
      { id: 'med1', name: 'Vitamin D', dose: '1 tablet', times: ['08:00', '21:00'], foodTiming: 'any', foodOffsetMinutes: 30, startDate: '2026-01-01', stock: 10, stockPerDose: 1, enabled: true, createdAt: '' },
      { id: 'med2', name: 'Iron', dose: '1 tablet', times: ['08:00'], foodTiming: 'after', foodOffsetMinutes: 30, startDate: '2026-01-01', enabled: true, createdAt: '' },
    ],
    medicationLogs: { [TODAY]: { 'med1@08:00': 'taken' } },
  };
}

type Run = (actions: AgentAction[], opts?: { confirmToken?: string }, data?: CoreData) => { store: CoreData; results: AgentActionResult[] };

function runner(): Run {
  return (actions, opts, data = fixture()) => {
    const store = makeStore(data);
    const results = executeAgentActionsDetailed(actions, data, store, opts);
    return { store: store.data, results };
  };
}

function collect<K extends keyof AppEvents>(event: K): { events: AppEvents[K][]; off: () => void } {
  const events: AppEvents[K][] = [];
  const off = on(event, (payload) => {
    events.push(payload);
  });
  return { events, off };
}

// ---------------------------------------------------------------------------

describe('v6 agent tools — every tool is handled', () => {
  it('HANDLED_TOOLS equals the AGENT_TOOLS names, both ways', () => {
    assert.deepEqual([...HANDLED_TOOLS].sort(), [...AGENT_TOOL_NAMES].sort());
    assert.equal(HANDLED_TOOLS.size, AGENT_TOOLS.length);
    assert.ok(HANDLED_TOOLS.size > 80, `only ${HANDLED_TOOLS.size} tools`);
    for (const name of ['update_task', 'update_reminder', 'get_today_summary', 'navigate_to', 'open_modal', 'undo_last_action']) assert.ok(HANDLED_TOOLS.has(name), name);
  });

  it('every handler returns a well-formed result for empty arguments (validation, never a throw)', () => {
    clearUndoStack();
    const names = [...AGENT_TOOL_NAMES];
    const { results } = runner()(names.map((name) => ({ name, args: {} })));
    const malformed = results.filter((r) => !r || typeof r.label !== 'string' || !r.label || typeof r.ok !== 'boolean' || r.name !== names[results.indexOf(r)]);
    assert.deepEqual(malformed, []);
    // Only tools that need the browser (audio / timers) may end as "failed"; everything else validates its arguments.
    const failed = results.filter((r) => r.error === 'failed').map((r) => r.name);
    assert.ok(failed.every((n) => ['start_focus', 'play_music', 'stop_music', 'start_breathing', 'start_workout', 'start_nap'].includes(n)), `unexpected failures: ${failed.join(', ')}`);
    assert.ok(results.some((r) => r.ok && r.output), 'read tools answered');
    const readTools = ['get_today_summary', 'list_tasks', 'list_habits', 'list_reminders', 'review_missed', 'motivate_me'];
    for (const name of readTools) assert.equal(results[names.indexOf(name)].ok, true, `${name} must stay ok with no arguments: ${results[names.indexOf(name)].label}`);
    clearUndoStack();
  });

  it('results line up with the actions, including unknown tools', () => {
    const { results } = runner()([{ name: 'log_water', args: { amountMl: 250 } }, { name: 'not_a_tool', args: {} }]);
    assert.equal(results.length, 2);
    assert.equal(results[0].name, 'log_water');
    assert.equal(results[0].ok, true);
    assert.equal(results[1].ok, false);
    assert.equal(results[1].error, 'invalid');
    assert.match(results[1].label, /There is no tool called "not_a_tool"/);
  });
});

describe('v6 agent tools — truthful results', () => {
  it('matchAll returns every item containing every query word; an exact title wins', () => {
    const titles = ['Stretch morning', 'Stretch evening', 'Morning run', 'Read 20 pages', 'Push-ups'];
    const items = titles.map((title) => ({ title }));
    assert.deepEqual(matchAll(items, (t) => t.title, 'stretch').map((t) => t.title), ['Stretch morning', 'Stretch evening']);
    assert.deepEqual(matchAll(items, (t) => t.title, 'morning run').map((t) => t.title), ['Morning run']);
    assert.deepEqual(matchAll(items, (t) => t.title, 'read pages').map((t) => t.title), ['Read 20 pages']);
    assert.deepEqual(matchAll(items, (t) => t.title, 'pushups').map((t) => t.title), ['Push-ups'], 'a single-word prefix resolves');
    assert.deepEqual(matchAll(items, (t) => t.title, 'milk shake'), [], 'a multi-word query never matches on some of its words');
    assert.deepEqual(matchAll(items, (t) => t.title, ''), []);
    assert.deepEqual(matchAll([...items, { title: 'Stretch' }], (t) => t.title, ' stretch ').map((t) => t.title), ['Stretch'], 'exact (trimmed, case-insensitive) wins and is never ambiguous');
  });

  it('reports not_found instead of doing nothing', () => {
    const { results, store } = runner()([{ name: 'complete_task', args: { titleMatch: 'milk shake' } }, { name: 'remove_habit', args: { titleMatch: 'yoga' } }]);
    assert.equal(results[0].ok, false);
    assert.equal(results[0].error, 'not_found');
    assert.equal(results[0].label, 'No open task found matching "milk shake"');
    assert.equal(results[1].error, 'not_found');
    assert.equal(results[1].label, 'No habit found matching "yoga"');
    assert.equal(store.tasks.length, 6);
    assert.equal(store.habits.length, 2);
    assert.equal(store.tasks.find((t) => t.id === 't1')?.completed, false, '"milk shake" did not complete "Buy milk"');
  });

  it('reports ambiguous with the candidates and removes nothing', () => {
    const { results, store } = runner()([{ name: 'remove_task', args: { titleMatch: 'morning' } }]);
    assert.equal(results[0].ok, false);
    assert.equal(results[0].error, 'ambiguous');
    assert.equal(results[0].label, 'Which one did you mean: Morning run, Stretch morning?');
    assert.deepEqual(results[0].candidates, ['Morning run', 'Stretch morning']);
    assert.equal(store.tasks.length, 6);
  });

  it('an exact title match is never ambiguous and "already done" is not a failure', () => {
    const { results, store } = runner()([
      { name: 'complete_task', args: { titleMatch: 'Stretch' } },
      { name: 'complete_task', args: { titleMatch: 'stretch' } },
    ]);
    assert.equal(results[0].ok, true);
    assert.equal(store.tasks.find((t) => t.id === 't3')?.completed, true);
    assert.equal(store.tasks.find((t) => t.id === 't4')?.completed, false, 'the longer titles were left alone');
    assert.equal(store.tasks.find((t) => t.id === 't6')?.completed, false);
    assert.equal(results[1].ok, true);
    assert.equal(results[1].label, 'Already done: Stretch');
  });

  it('flags invalid arguments instead of logging made-up numbers', () => {
    const { results, store } = runner()([
      { name: 'log_sleep', args: {} },
      { name: 'log_steps', args: {} },
      { name: 'add_task', args: { title: '   ' } },
      { name: 'set_goal', args: { goal: 'happiness', value: 10 } },
      { name: 'log_care', args: { item: 'teeth' } },
    ]);
    for (const r of results) assert.equal(r.ok, false, r.label);
    assert.ok(results.every((r) => r.error === 'invalid'), JSON.stringify(results.map((r) => r.error)));
    assert.match(results[0].label, /How many hours/);
    assert.match(results[3].label, /Unknown goal "happiness"/);
    assert.match(results[4].label, /Unknown care item "teeth"/);
    assert.equal(store.dailyLogs[TODAY].sleepHours, 7.5, 'nothing was overwritten');
    assert.equal(store.dailyLogs[TODAY].steps, undefined);
  });

  it('a handler that throws becomes a failed result and never aborts the batch', () => {
    const data = fixture();
    // A store whose actions all blow up: the tools that need it fail, the ones that do not still answer.
    const broken = new Proxy({ data }, { get: (target, prop: string) => (prop in target ? target[prop as keyof typeof target] : () => { throw new Error('store down'); }) }) as unknown as StoreApi;
    const results = executeAgentActionsDetailed(
      [
        { name: 'log_water', args: { amountMl: 100 } },
        { name: 'motivate_me', args: {} },
        { name: 'log_water', args: { amountMl: 100 } },
      ],
      data,
      broken
    );
    assert.equal(results[0].ok, false);
    assert.equal(results[0].error, 'failed');
    assert.match(results[0].label, /^log water failed — nothing was changed$/);
    assert.equal(results[1].ok, true);
    assert.equal(results[2].error, 'failed');
  });

  it('read-only tools stay ok', () => {
    const { results } = runner()([{ name: 'review_missed', args: { range: 'today' } }, { name: 'motivate_me', args: {} }]);
    assert.ok(results.every((r) => r.ok));
    assert.match(results[0].label, /Missed today: 1 reminder/);
  });

  it('the legacy wrapper keeps success labels and prefixes every failure with ⚠', () => {
    const data = fixture();
    const store = makeStore(data);
    const labels = executeAgentActions([{ name: 'log_water', args: { amountMl: 250 } }, { name: 'complete_task', args: { titleMatch: 'milk' } }, { name: 'complete_task', args: { titleMatch: 'nope' } }], data, store);
    assert.deepEqual(labels, ['+250ml water', 'Done: Buy milk', '⚠ No open task found matching "nope"']);
  });
});

describe('v6 agent tools — bulk-delete safety', () => {
  beforeEach(() => clearUndoStack());

  it('needsConfirmation: two removals, or one that reads like "all"', () => {
    assert.equal(needsConfirmation([{ name: 'remove_task', args: { titleMatch: 'milk' } }]), false);
    assert.equal(needsConfirmation([{ name: 'remove_task', args: { titleMatch: 'milk' } }, { name: 'remove_habit', args: { titleMatch: 'read' } }]), true);
    assert.equal(needsConfirmation([{ name: 'remove_task', args: { titleMatch: 'all' } }]), true);
    assert.equal(needsConfirmation([{ name: 'remove_reminder', args: { titleMatch: 'clear everything' } }]), true);
    assert.equal(needsConfirmation([{ name: 'remove_medicine', args: { nameMatch: 'everything' } }]), true);
    assert.equal(needsConfirmation([{ name: 'remove_stake', args: { match: 'all of them' } }]), true);
    assert.equal(needsConfirmation([{ name: 'complete_task', args: { titleMatch: 'all' } }]), false, 'only remove_* tools count');
  });

  it('holds the removals, runs everything else, and emits confirmActions with only the held actions', () => {
    const bus = collect('confirmActions');
    const { results, store } = runner()(
      [
        { name: 'log_water', args: { amountMl: 250 } },
        { name: 'remove_task', args: { titleMatch: 'milk' } },
        { name: 'remove_habit', args: { titleMatch: 'push-ups' } },
      ],
      { confirmToken: 'nope' }
    );
    assert.equal(results[0].ok, true, 'the non-removal action still ran');
    assert.equal(results[1].error, 'pending_confirmation');
    assert.equal(results[1].label, 'Needs confirmation: remove 2 items — say "confirm" or tap Confirm');
    assert.equal(results[2].error, 'pending_confirmation');
    assert.equal(store.tasks.length, 6, 'nothing was removed');
    assert.equal(store.habits.length, 2);
    assert.equal(store.dailyLogs[TODAY].waterMl, 1450);
    assert.equal(bus.events.length, 1);
    assert.equal(bus.events[0].actions.length, 2);
    assert.deepEqual(bus.events[0].actions.map((a) => a.name), ['remove_task', 'remove_habit']);
    assert.match(bus.events[0].summary, /Remove 2 items: task "milk", habit "push-ups"\?/);
    bus.off();
  });

  it('runs the removals once the batch comes back with confirmToken "confirmed"', () => {
    const bus = collect('confirmActions');
    const actions: AgentAction[] = [
      { name: 'remove_task', args: { titleMatch: 'milk' } },
      { name: 'remove_task', args: { titleMatch: 'dentist' } },
    ];
    const { store } = runner()(actions, { confirmToken: 'confirmed' });
    assert.deepEqual(store.tasks.map((t) => t.id), ['t3', 't4', 't5', 't6']);
    assert.equal(bus.events.length, 0, 'nothing is held, so nothing is asked');
    bus.off();
  });

  it('a confirmed "all" query executes normally — it matches titles, it never wipes a list', () => {
    const { results, store } = runner()([{ name: 'remove_task', args: { titleMatch: 'all' } }], { confirmToken: 'confirmed' });
    assert.equal(results[0].error, 'not_found');
    assert.equal(store.tasks.length, 6);
  });
});

describe('v6 agent tools — undo', () => {
  beforeEach(() => clearUndoStack());

  it('undoes add_task, complete_task and remove_task exactly', () => {
    const data = fixture();
    const store = makeStore(data);
    const added = executeAgentActionsDetailed([{ name: 'add_task', args: { title: 'Water the plants', dueDate: 'tomorrow' } }], data, store);
    assert.equal(added[0].ok, true);
    assert.equal(added[0].label, 'Added task: Water the plants (due tomorrow)');
    assert.ok(added[0].undoId, 'mutating results carry an undoId');
    assert.equal(peekUndo()?.label, 'Added task: Water the plants (due tomorrow)');
    assert.equal(peekUndo()?.id, added[0].undoId);
    const newTask = store.data.tasks[0];
    assert.equal(newTask.title, 'Water the plants');
    assert.equal(newTask.dueDate, addDays(TODAY, 1));

    const undone = undoLastAction();
    assert.ok(undone?.ok);
    assert.equal(undone.name, 'undo_last_action');
    assert.equal(undone.label, 'Removed task: Water the plants');
    assert.ok(!store.data.tasks.some((t) => t.id === newTask.id));
    assert.equal(peekUndo(), null);

    executeAgentActionsDetailed([{ name: 'complete_task', args: { titleMatch: 'dentist' } }, { name: 'remove_task', args: { titleMatch: 'milk' } }], store.data, store);
    assert.ok(!store.data.tasks.some((t) => t.id === 't1'));
    assert.equal(undoLastAction()?.label, 'Restored task: Buy milk');
    const restored = store.data.tasks.find((t) => t.id === 't1');
    assert.deepEqual(restored, { id: 't1', title: 'Buy milk', priority: 'Medium', category: 'Personal', dueDate: TODAY, completed: false }, 'same id, same fields');
    assert.equal(undoLastAction()?.label, 'Reopened: Call the dentist');
    assert.equal(store.data.tasks.find((t) => t.id === 't2')?.completed, false);
    assert.equal(store.data.tasks.find((t) => t.id === 't2')?.completedAt, undefined);
    assert.equal(undoLastAction(), null);
  });

  it('restores a removed completed task as completed', () => {
    const data = fixture();
    const store = makeStore(data);
    executeAgentActionsDetailed([{ name: 'complete_task', args: { titleMatch: 'milk' } }], data, store);
    executeAgentActionsDetailed([{ name: 'remove_task', args: { titleMatch: 'milk' } }], store.data, store);
    assert.ok(!store.data.tasks.some((t) => t.id === 't1'));
    assert.equal(undoLastAction()?.label, 'Restored task: Buy milk');
    assert.equal(store.data.tasks.find((t) => t.id === 't1')?.completed, true);
  });

  it('undoes add_reminder and remove_reminder (same id)', () => {
    const data = fixture();
    const store = makeStore(data);
    const [added] = executeAgentActionsDetailed([{ name: 'add_reminder', args: { title: 'Take vitamins', time: '7pm', category: 'Care' } }], data, store);
    assert.equal(added.label, 'Reminder "Take vitamins" at 19:00');
    const id = store.data.reminders[0].id;
    assert.equal(store.data.reminders[0].time, '19:00');
    assert.equal(undoLastAction()?.label, 'Removed reminder: Take vitamins');
    assert.ok(!store.data.reminders.some((r) => r.id === id));

    executeAgentActionsDetailed([{ name: 'remove_reminder', args: { titleMatch: 'water' } }], store.data, store);
    assert.ok(!store.data.reminders.some((r) => r.id === 'r2'));
    assert.equal(undoLastAction()?.label, 'Restored reminder: Drink water');
    assert.equal(store.data.reminders.find((r) => r.id === 'r2')?.title, 'Drink water', 'the reminder keeps its id');
  });

  it('undoes water (the store accepts negative deltas), habits and habit state', () => {
    const data = fixture();
    const store = makeStore(data);
    executeAgentActionsDetailed(
      [
        { name: 'log_water', args: { amountMl: 500 } },
        { name: 'toggle_habit', args: { titleMatch: 'push-ups', completed: true } },
        { name: 'add_habit', args: { title: 'Journal', category: 'Mind' } },
      ],
      data,
      store
    );
    assert.equal(store.data.dailyLogs[TODAY].waterMl, 1700);
    assert.equal(store.data.habitLogs[TODAY].h2, 1);
    assert.equal(store.data.habits.length, 3);
    assert.equal(undoLastAction()?.label, 'Removed habit: Journal');
    assert.equal(store.data.habits.length, 2);
    assert.equal(undoLastAction()?.label, 'Unchecked: Push-ups');
    assert.equal(store.data.habitLogs[TODAY].h2, 0);
    assert.equal(undoLastAction()?.label, 'Removed 500ml water');
    assert.equal(store.data.dailyLogs[TODAY].waterMl, 1200);
  });

  it('undo_last_action reports "Nothing to undo" on an empty stack', () => {
    const { results } = runner()([{ name: 'undo_last_action', args: {} }]);
    assert.equal(results[0].ok, false);
    assert.equal(results[0].error, 'not_found');
    assert.equal(results[0].label, 'Nothing to undo');
  });

  it('the undo stack is capped at 20 and is cleared by clearUndoStack', () => {
    const data = fixture();
    const store = makeStore(data);
    for (let i = 0; i < 25; i++) executeAgentActionsDetailed([{ name: 'log_water', args: { amountMl: 100 } }], store.data, store);
    let n = 0;
    while (undoLastAction()?.ok) n++;
    assert.equal(n, 20);
    assert.equal(peekUndo(), null);
    executeAgentActionsDetailed([{ name: 'log_water', args: { amountMl: 100 } }], store.data, store);
    assert.ok(peekUndo());
    clearUndoStack();
    assert.equal(peekUndo(), null);
  });

  it('edits made through patchData never drop changes made earlier in the same batch', () => {
    const { store } = runner()([
      { name: 'add_habit', args: { title: 'Meditate', category: 'Mind' } },
      { name: 'log_water', args: { amountMl: 300 } },
      { name: 'update_task', args: { titleMatch: 'milk', newTitle: 'Buy oat milk' } },
    ]);
    assert.equal(store.habits.length, 3, 'the habit added before the edit survived');
    assert.equal(store.dailyLogs[TODAY].waterMl, 1500, 'the water logged before the edit survived');
    assert.equal(store.tasks.find((t) => t.id === 't1')?.title, 'Buy oat milk');
  });

  it('patchData is a functional edit: it sees the latest state, not a snapshot', () => {
    const data = fixture();
    const store = makeStore(data);
    const stale = data;
    store.addTask({ title: 'Added later', priority: 'Low', category: 'Personal', dueDate: TODAY });
    patchData(store, (prev) => ({ ...prev, tasks: prev.tasks.map((t) => (t.id === 't1' ? { ...t, priority: 'High' } : t)) }));
    assert.equal(store.data.tasks.length, 7, 'the task added after the snapshot was taken is still there');
    assert.equal(stale.tasks.length, 6);
  });
});

describe('v6 agent tools — new edit tools', () => {
  beforeEach(() => clearUndoStack());

  it('resolveDueDate understands relative words, weekdays and ISO dates', () => {
    const base = '2026-01-01'; // a Thursday
    assert.deepEqual(resolveDueDate('today', base), { key: '2026-01-01', label: 'today' });
    assert.deepEqual(resolveDueDate('Tomorrow!', base), { key: '2026-01-02', label: 'tomorrow' });
    assert.deepEqual(resolveDueDate('in 3 days', base), { key: '2026-01-04', label: 'in 3 days' });
    assert.deepEqual(resolveDueDate('next week', base), { key: '2026-01-08', label: 'next week' });
    assert.deepEqual(resolveDueDate('monday', base), { key: '2026-01-05', label: 'monday' });
    assert.deepEqual(resolveDueDate('next Thursday', base), { key: '2026-01-08', label: 'next thursday' });
    assert.deepEqual(resolveDueDate('thursday', base), { key: '2026-01-01', label: 'today' });
    assert.deepEqual(resolveDueDate('2026-03-02', base), { key: '2026-03-02', label: '2026-03-02' });
    assert.deepEqual(resolveDueDate('friday', base), { key: '2026-01-02', label: 'tomorrow' });
    assert.equal(resolveDueDate('sometime soon', base), null);
    assert.equal(resolveDueDate('', base), null);
  });

  it('update_task renames, re-prioritises, reschedules and reopens — only the given fields', () => {
    const data = fixture();
    const store = makeStore(data);
    const [r] = executeAgentActionsDetailed([{ name: 'update_task', args: { titleMatch: 'milk', newTitle: 'Buy oat milk', priority: 'High', dueDate: 'tomorrow', category: 'Groceries' } }], data, store);
    assert.equal(r.ok, true);
    assert.equal(r.label, 'Updated task "Buy milk": title → "Buy oat milk", priority → High, due tomorrow, category → Groceries');
    const t = store.data.tasks.find((x) => x.id === 't1')!;
    assert.deepEqual({ title: t.title, priority: t.priority, dueDate: t.dueDate, category: t.category }, { title: 'Buy oat milk', priority: 'High', dueDate: addDays(TODAY, 1), category: 'Groceries' });
    assert.equal(t.completed, false);

    executeAgentActionsDetailed([{ name: 'update_task', args: { titleMatch: 'oat milk', completed: true } }], store.data, store);
    assert.equal(store.data.tasks.find((x) => x.id === 't1')?.completed, true);
    executeAgentActionsDetailed([{ name: 'update_task', args: { titleMatch: 'oat milk', completed: 'false' } }], store.data, store);
    assert.equal(store.data.tasks.find((x) => x.id === 't1')?.completed, false, '"false" as a string is honoured');
  });

  it('update_task reports not_found / ambiguous / invalid instead of pretending', () => {
    const { results } = runner()([
      { name: 'update_task', args: { titleMatch: 'milk', completed: false } },
      { name: 'update_task', args: { titleMatch: 'ghost' } },
      { name: 'update_task', args: { titleMatch: 'morning' } },
      { name: 'update_task', args: { titleMatch: 'milk', dueDate: 'next fortnight' } },
    ]);
    assert.equal(results[0].ok, false);
    assert.equal(results[0].error, 'invalid');
    assert.equal(results[1].error, 'not_found');
    assert.equal(results[2].error, 'ambiguous');
    assert.deepEqual(results[2].candidates, ['Morning run', 'Stretch morning']);
    assert.equal(results[3].error, 'invalid');
    assert.match(results[3].label, /couldn't understand the date "next fortnight"/);
  });

  it('update_habit patches the given fields and can be undone', () => {
    const data = fixture();
    const store = makeStore(data);
    const [r] = executeAgentActionsDetailed([{ name: 'update_habit', args: { titleMatch: 'read', newTitle: 'Read 30 pages', target: '30', unit: 'pages', frequency: 'weekly' } }], data, store);
    assert.equal(r.ok, true, r.label);
    const h = store.data.habits.find((x) => x.id === 'h1')!;
    assert.deepEqual({ title: h.title, type: h.type, target: h.target, unit: h.unit, frequency: h.frequency }, { title: 'Read 30 pages', type: 'target', target: 30, unit: 'pages', frequency: 'weekly' });
    assert.equal(undoLastAction()?.ok, true);
    assert.deepEqual(store.data.habits.find((x) => x.id === 'h1'), data.habits[0]);
  });

  it('update_reminder moves the time ("7pm"), weekdays, on/off and note', () => {
    const data = fixture();
    const store = makeStore(data);
    const [r] = executeAgentActionsDetailed([{ name: 'update_reminder', args: { titleMatch: 'morning stretch', time: '7pm', repeatDays: [1, 3, 5], aiNote: 'Loosen up before you sit down.' } }], data, store);
    assert.equal(r.ok, true, r.label);
    const rem1 = store.data.reminders.find((x) => x.id === 'r1')!;
    assert.deepEqual({ time: rem1.time, days: rem1.repeatDays, frequency: rem1.frequency, note: rem1.aiNote }, { time: '19:00', days: [1, 3, 5], frequency: 'weekly', note: 'Loosen up before you sit down.' });
    const [off] = executeAgentActionsDetailed([{ name: 'update_reminder', args: { titleMatch: 'morning stretch', enabled: false, intervalMinutes: 90 } }], store.data, store);
    assert.equal(off.ok, true, off.label);
    const rem2 = store.data.reminders.find((x) => x.id === 'r1')!;
    assert.equal(rem2.enabled, false);
    assert.equal(rem2.intervalMinutes, 90);
    assert.equal(rem2.time, '19:00', 'untouched fields stay');
    assert.equal(undoLastAction()?.ok, true);
    assert.equal(store.data.reminders.find((x) => x.id === 'r1')?.enabled, true);
    assert.equal(undoLastAction()?.label, 'Restored reminder "Morning stretch"');
    assert.deepEqual(store.data.reminders.find((x) => x.id === 'r1'), data.reminders[0], 'the exact previous reminder is back — weekdays, time, note, on/off');
  });

  it('update_journal creates today\'s entry when there is none, then patches it in place', () => {
    const data = fixture();
    const store = makeStore(data);
    const [created] = executeAgentActionsDetailed([{ name: 'update_journal', args: { win: 'Shipped the report' } }], data, store);
    assert.equal(created.ok, true, created.label);
    assert.equal(created.name, 'update_journal');
    assert.match(created.label, /^No entry yet today — saved journal entry/);
    const entry = store.data.journal[0];
    assert.equal(entry.date, TODAY);
    assert.equal(entry.win, 'Shipped the report');

    const [patched] = executeAgentActionsDetailed([{ name: 'update_journal', args: { lesson: 'Start earlier', mood: '3' } }], store.data, store);
    assert.equal(patched.ok, true, patched.label);
    assert.equal(patched.label, "Updated today's journal: lesson, mood → 3/5");
    assert.equal(store.data.journal.length, 1, 'the entry was edited, not duplicated');
    assert.deepEqual({ id: store.data.journal[0].id, win: store.data.journal[0].win, lesson: store.data.journal[0].lesson, mood: store.data.journal[0].mood }, { id: entry.id, win: 'Shipped the report', lesson: 'Start earlier', mood: 3 });
    assert.equal(undoLastAction()?.ok, true);
    assert.equal(store.data.journal[0].lesson, '');
    assert.equal(store.data.journal[0].mood, entry.mood);
  });

  it('edit_meal corrects the most recent meal by default, or a matched one, keeping its id', () => {
    const data = fixture();
    const store = makeStore(data);
    store.addMeal({ date: TODAY, type: 'Snack', description: 'Apple', calories: 95, time: '16:00' });
    const [snack] = executeAgentActionsDetailed([{ name: 'edit_meal', args: { calories: 120, proteinGrams: 1 } }], store.data, store);
    assert.equal(snack.ok, true, snack.label);
    assert.equal(snack.label, 'Updated Snack: kcal → 120, protein → 1');
    const apple = store.data.meals[0];
    assert.deepEqual({ calories: apple.calories, proteinGrams: apple.proteinGrams, description: apple.description }, { calories: 120, proteinGrams: 1, description: 'Apple' });
    assert.equal(store.data.meals.length, 2);

    const [lunch] = executeAgentActionsDetailed([{ name: 'edit_meal', args: { mealMatch: 'chicken', calories: '1550', type: 'Dinner' } }], store.data, store);
    assert.equal(lunch.ok, true, lunch.label);
    const m1 = store.data.meals.find((m) => m.id === 'm1')!;
    assert.equal(m1.calories, 1550);
    assert.equal(m1.type, 'Dinner');
    assert.equal(m1.proteinGrams, 110);
    assert.equal(store.data.meals[1].id, 'm1', 'edited in place');
  });

  it('update_goal renames / retargets (patched) and sets progress (updateGoalProgress)', () => {
    const data = fixture();
    const store = makeStore(data);
    const [progress] = executeAgentActionsDetailed([{ name: 'update_goal', args: { goalMatch: 'books', current: '4' } }], data, store);
    assert.equal(progress.ok, true, progress.label);
    assert.equal(store.data.goals[0].current, 4);
    const [edited] = executeAgentActionsDetailed([{ name: 'update_goal', args: { goalMatch: 'books', title: 'Read 24 books', target: 24, current: 30 } }], store.data, store);
    assert.equal(edited.ok, true, edited.label);
    assert.deepEqual({ title: store.data.goals[0].title, target: store.data.goals[0].target, current: store.data.goals[0].current }, { title: 'Read 24 books', target: 24, current: 24 });
    const [missing] = executeAgentActionsDetailed([{ name: 'update_goal', args: { goalMatch: 'marathon' } }], store.data, store);
    assert.equal(missing.error, 'not_found');
    assert.equal(missing.label, 'No goal found matching "marathon"');
  });
});

describe('v6 agent tools — read tools', () => {
  it('get_today_summary returns a compact multi-line picture with the expected fragments', () => {
    const { results } = runner()([{ name: 'get_today_summary', args: {} }]);
    const out = results[0].output!;
    assert.equal(results[0].ok, true);
    assert.ok(out.split('\n').length >= 8, out);
    assert.match(out, /Habits: 1\/2 done · pending: Push-ups/);
    assert.match(out, /Water: 1200 \/ 2500 ml \(48%\)/);
    assert.match(out, /Sleep: 7\.5 h · quality 4\/5/);
    assert.match(out, /Mood: 4\/5 · Energy: 3\/5/);
    assert.match(out, /Focus: 45 min \(goal 120\) · Workout: 30 min/);
    assert.match(out, /Meals: 1 · 1850 kcal \(goal 2200\) · protein 110 g \(goal 130\)/);
    assert.match(out, /Tasks: 6 open, 6 due today: Buy milk; Call the dentist; Stretch; Stretch morning; Stretch evening; Morning run/);
    assert.match(out, /Reminders today: 1 done · 1 missed · 1 pending \(Evening review 21:00\)/);
    assert.match(out, /Medicines: 1 taken · 2 due \(next: Iron 08:00\)/);
    assert.match(out, /Missed \(not reviewed\): reminder Drink water/);
    assert.match(results[0].label, /^Today: 1\/2 habits, 1200 ml water, 6 open tasks$/);
  });

  it('list_tasks is spoken-friendly and id-free', () => {
    const { results } = runner()([{ name: 'list_tasks', args: {} }, { name: 'list_tasks', args: { includeCompleted: true, limit: 2 } }]);
    assert.equal(results[0].output, '• Call the dentist — High, due today, open\n• Buy milk — Medium, due today, open\n• Stretch — Medium, due today, open\n• Stretch morning — Medium, due today, open\n• Stretch evening — Medium, due today, open\n• Morning run — Medium, due today, open');
    assert.doesNotMatch(results[0].output, /t\d/, 'no ids');
    assert.equal(results[1].output, '• Call the dentist — High, due today, open\n• Buy milk — Medium, due today, open\n… and 4 more');
    const empty = runner()([{ name: 'list_tasks', args: {} }], undefined, { ...createEmptyData('T') });
    assert.equal(empty.results[0].ok, true);
    assert.equal(empty.results[0].output, 'No open tasks.');
  });

  it('list_habits and list_reminders filter and format', () => {
    const { results } = runner()([
      { name: 'list_habits', args: {} },
      { name: 'list_habits', args: { includeDoneToday: false } },
      { name: 'list_reminders', args: { category: 'Water' } },
      { name: 'list_reminders', args: { onlyEnabled: true } },
    ]);
    assert.equal(results[0].output, '• Read 20 pages — Growth, done\n• Push-ups — Health, pending');
    assert.equal(results[1].output, '• Push-ups — Health, pending');
    assert.equal(results[2].output, '• Drink water — 08:00, every day, Water');
    assert.match(results[3].output!, /• Morning stretch — 07:00, every day, General/);
    assert.match(results[3].output!, /• Evening review — 21:00, every day, General/);
  });

  it('a rescheduled task shows its new due label in list_tasks', () => {
    const data = fixture();
    const store = makeStore(data);
    executeAgentActionsDetailed([{ name: 'update_task', args: { titleMatch: 'milk', dueDate: 'tomorrow' } }], data, store);
    const [listed] = executeAgentActionsDetailed([{ name: 'list_tasks', args: { limit: 1 } }], store.data, store);
    assert.equal(listed.output, '• Call the dentist — High, due today, open\n… and 5 more');
    const [all] = executeAgentActionsDetailed([{ name: 'list_tasks', args: { limit: 50 } }], store.data, store);
    assert.match(all.output!, /• Buy milk — Medium, due tomorrow, open/);
  });
});

describe('v6 agent tools — navigation, modals, declarations', () => {
  it('navigate_to resolves plain words to pages and emits the navigate event', () => {
    const nav = collect('navigate');
    const pages = ['my tasks', 'to-do', 'gym', 'workout', 'medicines', 'pills', 'quit tracker', 'home', 'coach', 'water', 'sleep', 'meals', 'food', 'reminders', 'alarms', 'journal', 'charts', 'progress', 'settings', 'music', 'scripts', 'focus', 'timers', 'breathing', 'discipline', 'goals', 'routines', 'counters', 'habits', 'journey'];
    const actions: AgentAction[] = pages.map((page) => ({ name: 'navigate_to', args: { page } }));
    const { results } = runner()(actions);
    const tabs = nav.events.map((e) => e.tab);
    assert.deepEqual(tabs, ['tasks', 'tasks', 'gym', 'gym', 'medicines', 'medicines', 'quit', 'today', 'ai', 'water', 'sleep', 'meals', 'meals', 'reminders', 'reminders', 'journal', 'charts', 'charts', 'settings', 'music', 'scripts', 'focus', 'timers', 'breathing', 'discipline', 'goals', 'routines', 'counters', 'habits', 'journey']);
    assert.ok(results.every((r) => r.ok), JSON.stringify(results.filter((r) => !r.ok)));
    assert.equal(results[0].label, 'Opened Tasks');
    nav.off();
  });

  it('navigate_to reports an unknown page with the valid list; navigate_tab no longer falls back to today', () => {
    const nav = collect('navigate');
    const { results } = runner()([{ name: 'navigate_to', args: { page: 'banana' } }, { name: 'navigate_tab', args: { tab: 'moon' } }]);
    assert.equal(results[0].ok, false);
    assert.equal(results[0].error, 'not_found');
    assert.match(results[0].label, /^Unknown page "banana"\. Try: today, discipline, quit, habits, /);
    assert.equal(results[1].error, 'invalid');
    assert.equal(nav.events.length, 0, 'nothing was opened');
    nav.off();
  });

  it('open_modal opens the check-in, the panic reset and the alarm test', () => {
    const checkin = collect('openCheckIn');
    const panic = collect('openPanic');
    const alarm = collect('alarmTest');
    const { results } = runner()([
      { name: 'open_modal', args: { modal: 'checkin', prompt: 'What are you doing?' } },
      { name: 'open_modal', args: { modal: 'panic' } },
      { name: 'open_modal', args: { modal: 'alarm_test' } },
      { name: 'open_modal', args: { modal: 'settings' } },
    ]);
    assert.ok(results[0].ok && results[1].ok && results[2].ok);
    assert.deepEqual(checkin.events, [{ prompt: 'What are you doing?' }]);
    assert.equal(panic.events.length, 1);
    assert.equal(alarm.events.length, 1);
    assert.equal(results[3].ok, false);
    assert.equal(results[3].error, 'invalid');
    checkin.off();
    panic.off();
    alarm.off();
  });

  it('toLiveFunctionDeclarations produces the Gemini Live Schema shape', () => {
    const decls = toLiveFunctionDeclarations();
    assert.equal(decls.length, AGENT_TOOLS.length);
    assert.deepEqual(decls.map((d) => d.name), AGENT_TOOLS.map((t) => t.name));
    const byName = new Map(decls.map((d) => [d.name, d]));
    const update = byName.get('update_reminder')!;
    assert.equal(update.parameters.type, 'OBJECT');
    assert.deepEqual(update.parameters.required, ['titleMatch']);
    assert.equal(update.parameters.properties.time.type, 'STRING');
    assert.equal(update.parameters.properties.enabled.type, 'BOOLEAN');
    assert.equal(update.parameters.properties.intervalMinutes.type, 'NUMBER');
    assert.equal(update.parameters.properties.repeatDays.type, 'ARRAY');
    assert.deepEqual(update.parameters.properties.repeatDays.items, { type: 'STRING' });
    assert.deepEqual(update.parameters.properties.category.enum?.slice(0, 2), ['Water', 'Breathing']);
    assert.ok(update.parameters.propertyOrdering?.includes('aiNote'));
    const addHabit = byName.get('add_habit')!;
    assert.equal(addHabit.parameters.properties.target.type, 'NUMBER');
    assert.ok(addHabit.description.length > 10);
    const summary = byName.get('get_today_summary')!;
    assert.deepEqual(summary.parameters, { type: 'OBJECT', properties: {}, required: [] });
    const todo = byName.get('make_todo_list')!;
    assert.deepEqual(todo.parameters.properties.items, { type: 'ARRAY', items: { type: 'STRING' } });
    const json = JSON.stringify(decls);
    assert.ok(!/"required":(true|false)/.test(json), 'the prompt-only required flag never leaks into the schema');
    for (const d of decls) {
      assert.ok(d.name && d.description);
      for (const p of Object.values(d.parameters.properties)) {
        assert.ok(['STRING', 'NUMBER', 'BOOLEAN', 'ARRAY', 'OBJECT'].includes(p.type), `${d.name}: ${p.type}`);
        if (p.type === 'ARRAY') assert.ok(p.items, `${d.name} array needs items`);
      }
      for (const r of d.parameters.required) assert.ok(r in d.parameters.properties, `${d.name}: required "${r}" is not a property`);
    }
  });

  it('coerceArgs turns numeric and boolean strings into numbers and booleans for the new params', () => {
    const all = parseActions('<<ACTIONS>>[{"name":"update_goal","args":{"goalMatch":"books","target":"24","current":"4"}},{"name":"edit_meal","args":{"calories":"600","proteinGrams":"30","carbsGrams":"50","fatGrams":"20"}},{"name":"update_reminder","args":{"titleMatch":"x","intervalMinutes":"90","enabled":"false"}},{"name":"update_journal","args":{"mood":"4"}},{"name":"update_task","args":{"titleMatch":"x","completed":"false"}}]');
    assert.equal(all.length, 5);
    assert.deepEqual(all[0].args, { goalMatch: 'books', target: 24, current: 4 });
    assert.deepEqual(all[1].args, { calories: 600, proteinGrams: 30, carbsGrams: 50, fatGrams: 20 });
    assert.deepEqual(all[2].args, { titleMatch: 'x', intervalMinutes: 90, enabled: false });
    assert.deepEqual(all[3].args, { mood: 4 });
    assert.deepEqual(all[4].args, { titleMatch: 'x', completed: false });
  });

  it('add_task accepts relative due dates and rejects unintelligible ones', () => {
    const { results, store } = runner()([
      { name: 'add_task', args: { title: 'Call mum', dueDate: 'tomorrow' } },
      { name: 'add_task', args: { title: 'Renew passport', dueDate: 'next monday' } },
      { name: 'add_task', args: { title: 'Pay rent', dueDate: 'soonish' } },
    ]);
    assert.equal(store.tasks.find((t) => t.title === 'Call mum')?.dueDate, addDays(TODAY, 1));
    assert.equal(store.tasks.find((t) => t.title === 'Renew passport')?.dueDate, addDays(TODAY, ((1 - new Date().getDay() + 7) % 7) || 7));
    assert.match(results[1].label, /^Added task: Renew passport \(due (next monday|tomorrow)\)$/);
    assert.equal(results[2].ok, false);
    assert.equal(results[2].error, 'invalid');
    assert.ok(!store.tasks.some((t) => t.title === 'Pay rent'));
  });
});

describe('v7 music tools', () => {
  const run = runner();
  it('search_music needs words and explains when nothing matches', () => {
    const data = fixture();
    const blank = run([{ name: 'search_music', args: { query: '' } }], undefined, data);
    assert.equal(blank.results[0].ok, false);
    assert.equal(blank.results[0].error, 'invalid');
    const miss = run([{ name: 'search_music', args: { query: 'zzzqqq' } }], undefined, data);
    assert.equal(miss.results[0].ok, false);
    assert.equal(miss.results[0].error, 'not_found');
  });
  it('search_music prefers an uploaded track and otherwise picks the matching station', () => {
    const data = fixture();
    data.musicTracks = [{ id: 'm1', name: 'Legs Day Mix', scope: 'workout', mediaId: 'x', mimeType: 'audio/mpeg', sizeBytes: 10, addedAt: '', tags: ['hype'] }] as never;
    const track = run([{ name: 'search_music', args: { query: 'legs' } }], undefined, data);
    assert.equal(track.results[0].ok, true);
    assert.match(track.results[0].label, /Playing "Legs Day Mix"/);
    const station = run([{ name: 'search_music', args: { query: 'something for a run' } }], undefined, data);
    assert.equal(station.results[0].ok, true);
    assert.match(station.results[0].label, /Cardio Run/);
  });
  it('next_music / previous_music are honest when nothing is playing', () => {
    const next = run([{ name: 'next_music', args: {} }]);
    assert.equal(next.results[0].ok, true);
    assert.match(next.results[0].label, /Nothing is playing/);
    const prev = run([{ name: 'previous_music', args: {} }]);
    assert.equal(prev.results[0].ok, true);
    assert.match(prev.results[0].label, /Nothing is playing/);
  });
  it('log_care asks for the photo proof the vault still needs', () => {
    const data = fixture();
    const withPhoto = { ...data, proofs: [{ id: 'p', date: TODAY, category: 'Make Bed', note: '', createdAt: '' }] } as never;
    const missing = run([{ name: 'log_care', args: { item: 'makeBed', done: true } }], undefined, data);
    assert.equal(missing.results[0].ok, true);
    assert.match(missing.results[0].output || '', /open_capture/);
    const covered = run([{ name: 'log_care', args: { item: 'makeBed', done: true } }], undefined, withPhoto);
    assert.equal(covered.results[0].output, undefined);
  });
});
