/**
 * v6.1 full-control tools — every read (list_*, get_stats, get_streaks, search_app) and every new
 * create/edit tool, with undo round-trips and the always-confirm rule for clear_shopping.
 * Pure logic with an in-memory store (same semantics as the real store's replaceData passthrough).
 * Run: npm test
 */
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { BookEntry, Challenge, CoreData, CustomAlarm, DayPlanItem, Goal, HabitCompletionDetail, HealthBooster, QuitHabit, Routine, Script, Task, WorkoutLogEntry } from '../src/types/core';
import { createEmptyData } from '../src/data/seed';
import { createId, emptyDailyMetrics, toDateKey, addDays } from '../src/utils/date';
import type { StoreApi } from '../src/services/agentExecutor';
import { clearUndoStack, executeAgentActionsDetailed, needsConfirmation, undoLastAction } from '../src/services/agentExecutor';
import type { AgentAction } from '../src/services/agentTools';
import { on } from '../src/utils/appBus';

type Setter = CoreData | ((prev: CoreData) => CoreData);

/** Minimal store mirroring the semantics of the actions the v6.1 tools use. */
class FakeStore {
  state: CoreData;
  constructor(state: CoreData) {
    this.state = state;
  }
  private set(next: Setter): void {
    this.state = typeof next === 'function' ? next(this.state) : next;
  }
  replaceData(next: Setter): void {
    this.set(next);
  }
  updateSettings(patch: Partial<CoreData['settings']>): void {
    this.set((p) => ({ ...p, settings: { ...p.settings, ...patch } }));
  }
  addGoal(goal: Omit<Goal, 'id'>): void {
    this.set((p) => ({ ...p, goals: [{ ...goal, id: createId('goal') }, ...p.goals] }));
  }
  deleteGoal(id: string): void {
    this.set((p) => ({ ...p, goals: p.goals.filter((g) => g.id !== id) }));
  }
  addMilestone(goalId: string, title: string): void {
    this.set((p) => ({ ...p, goals: p.goals.map((g) => (g.id === goalId ? { ...g, milestones: [...(g.milestones || []), { id: createId('ms'), title, done: false }] } : g)) }));
  }
  toggleMilestone(goalId: string, milestoneId: string): void {
    this.set((p) => ({ ...p, goals: p.goals.map((g) => (g.id === goalId ? { ...g, milestones: (g.milestones || []).map((m) => (m.id === milestoneId ? { ...m, done: !m.done } : m)) } : g)) }));
  }
  addBook(title: string, author: string, totalPages: number): void {
    this.set((p) => ({ ...p, books: [{ id: createId('book'), title, author, currentPage: 0, totalPages, completed: false, logs: [] } as unknown as BookEntry, ...(p.books || [])] }));
  }
  deleteBook(bookId: string): void {
    this.set((p) => ({ ...p, books: (p.books || []).filter((b) => b.id !== bookId) }));
  }
  logBookPages(bookId: string, pages: number, dateKey = toDateKey()): void {
    this.set((p) => ({
      ...p,
      books: (p.books || []).map((b) => (b.id === bookId ? { ...b, currentPage: Math.min(b.totalPages, b.currentPage + Math.max(1, Math.round(pages))), completed: b.currentPage + pages >= b.totalPages, log: [...(b.logs || []), { date: dateKey, pages }] } : b)),
    }));
  }
  addQuitHabit(entry: Omit<QuitHabit, 'id' | 'startedAt' | 'cravingsDefeated' | 'resets'>): void {
    this.set((p) => ({ ...p, quitHabits: [{ ...entry, id: createId('quit'), startedAt: new Date().toISOString(), cravingsDefeated: 0, resets: 0 }, ...(p.quitHabits || [])] }));
  }
  updateQuitHabit(id: string, patch: Partial<QuitHabit>): void {
    this.set((p) => ({ ...p, quitHabits: (p.quitHabits || []).map((q) => (q.id === id ? { ...q, ...patch, id } : q)) }));
  }
  deleteQuitHabit(id: string): void {
    this.set((p) => ({ ...p, quitHabits: (p.quitHabits || []).filter((q) => q.id !== id) }));
  }
  updateCustomAlarm(id: string, patch: Partial<CustomAlarm>): void {
    this.set((p) => ({ ...p, customAlarms: (p.customAlarms || []).map((x) => (x.id === id ? { ...x, ...patch, id } : x)) }));
  }
  deleteCustomAlarm(id: string): void {
    this.set((p) => ({ ...p, customAlarms: (p.customAlarms || []).filter((x) => x.id !== id) }));
  }
  updateScript(id: string, patch: Partial<Script>): void {
    this.set((p) => ({ ...p, scripts: (p.scripts || []).map((x) => (x.id === id ? { ...x, ...patch, id } : x)) }));
  }
  deleteScript(id: string): void {
    this.set((p) => ({ ...p, scripts: (p.scripts || []).filter((x) => x.id !== id) }));
  }
  addRoutine(routine: Omit<Routine, 'id' | 'lastResetDate'>): void {
    this.set((p) => ({ ...p, routines: [{ ...routine, id: createId('rtn'), lastResetDate: toDateKey() }, ...p.routines] }));
  }
  deleteRoutineStep(routineId: string, stepId: string): void {
    this.set((p) => ({ ...p, routines: p.routines.map((r) => (r.id === routineId ? { ...r, steps: r.steps.filter((st) => st.id !== stepId) } : r)) }));
  }
  saveDayReview(dateKey: string, review: { rating: number; win: string }): void {
    this.set((p) => ({ ...p, dayReviews: { ...(p.dayReviews || {}), [dateKey]: { date: dateKey, rating: review.rating, win: review.win, createdAt: new Date().toISOString() } } }));
  }
  setDayPlan(dateKey: string, items: DayPlanItem[]): void {
    this.set((p) => ({ ...p, dayPlans: { ...(p.dayPlans || {}), [dateKey]: items } }));
  }
  setHabitDetail(dateKey: string, habitId: string, detail: Partial<HabitCompletionDetail> | null): void {
    this.set((p) => {
      const key = `${dateKey}:${habitId}`;
      const map = { ...(p.habitDetails || {}) };
      if (!detail) delete map[key];
      else map[key] = { note: detail.note || '', rating: detail.rating, at: new Date().toISOString() };
      return { ...p, habitDetails: map };
    });
  }
  setShampooCadence(days: number): void {
    this.set((p) => ({ ...p, shampoo: { ...(p.shampoo || { washDates: [], targetEveryDays: 3 }), targetEveryDays: days } }));
  }
  recordWorkoutSetLog(entry: Omit<WorkoutLogEntry, 'id' | 'timestamp'>): void {
    this.set((p) => ({ ...p, workoutLogs: [{ ...entry, id: createId('wl'), timestamp: new Date().toISOString() }, ...(p.workoutLogs || [])] }));
  }
  deleteWorkoutLog(id: string): void {
    this.set((p) => ({ ...p, workoutLogs: (p.workoutLogs || []).filter((w) => w.id !== id) }));
  }
  addWorkoutMinutes(dateKey: string, minutes: number, _type?: string): void {
    this.set((p) => {
      const m = p.dailyLogs[dateKey] || emptyDailyMetrics();
      return { ...p, dailyLogs: { ...p.dailyLogs, [dateKey]: { ...m, workoutMinutes: m.workoutMinutes + minutes } } };
    });
  }
  deleteChallenge(id: string): void {
    this.set((p) => ({ ...p, challenges: (p.challenges || []).filter((c) => c.id !== id) }));
  }
  clearShopping(): void {
    this.set((p) => ({ ...p, shopping: [] }));
  }
  addShoppingItem(item: string): void {
    this.set((p) => ({ ...p, shopping: [...(p.shopping || []), item] }));
  }
  addHealthBooster(entry: Omit<HealthBooster, 'id'>): void {
    this.set((p) => ({ ...p, healthBoosters: [{ ...entry, id: createId('bo'), createdAt: new Date().toISOString() }, ...(p.healthBoosters || [])] }));
  }
  deleteHealthBooster(id: string): void {
    this.set((p) => ({ ...p, healthBoosters: (p.healthBoosters || []).filter((b) => b.id !== id) }));
  }
}

const today = toDateKey();
let store: FakeStore;

// The real app feeds the executor the LATEST state on every call — these helpers do the same,
// so a tool can see what an earlier call created (add_book → update_book in two calls).
const run = (name: string, args: Record<string, unknown> = {}, opts?: { confirmToken?: string }) =>
  executeAgentActionsDetailed([{ name, args } as AgentAction], store.state, store as unknown as StoreApi, opts)[0];

/** Rich store: one of everything the read tools can list. */
function richData(): CoreData {
  const base = createEmptyData('Ari');
  base.settings.theme = 'light';
  base.tasks.push({ id: 't1', title: 'Buy milk', priority: 'High', category: 'Personal', dueDate: today, completed: false } as Task);
  base.goals = [{ id: 'g1', title: 'Run 10km', category: 'Health', targetDate: addDays(today, 30), current: 3, target: 10, unit: 'km', milestones: [{ id: 'ms1', title: 'First 5km', done: false }] } as Goal];
  base.counters = [{ id: 'c1', title: 'Cold showers', unit: 'times', step: 1, value: 12, goal: 30, kind: 'count', startedAt: new Date().toISOString(), updatedAt: new Date().toISOString() }];
  base.books = [{ id: 'b1', title: 'Meditations', author: 'Marcus', currentPage: 40, totalPages: 200, completed: false, logs: [] } as unknown as BookEntry];
  base.scripts = [{ id: 's1', title: 'Morning hype', kind: 'motivation', text: 'Go.', durationMin: 1, createdAt: new Date().toISOString(), source: 'ai' }];
  base.customAlarms = [{ id: 'a1', label: 'Stretch break', time: '14:00', enabled: true }];
  base.quitHabits = [{ id: 'q1', title: 'No smoking', category: 'Smoking', startedAt: new Date(Date.now() - 5 * 86400000).toISOString(), dailyCost: 6, dailyMinutesWasted: 20, cravingsDefeated: 2, resets: 0, why: 'For my lungs', replacement: 'Chew gum' }];
  base.shopping = ['Oats', 'Eggs'];
  base.agentMemory = [{ id: 'm1', fact: 'Wants to run a 10k', category: 'goal', source: 'user', createdAt: new Date().toISOString() }];
  base.meals = [{ id: 'me1', date: today, type: 'Breakfast', description: 'Oats and eggs', calories: 500, proteinGrams: 30, time: '08:00' }];
  for (let i = 1; i < 7; i++) base.meals.push({ id: `me${i + 1}`, date: addDays(today, -i), type: 'Breakfast', description: 'Oats and eggs', calories: 500, proteinGrams: 30, time: '08:00' });
  base.journal = [{ id: 'j1', date: today, mood: 4, win: 'Morning run', lesson: '', gratitude: '', note: '', createdAt: new Date().toISOString() }];
  base.stakes = [{ id: 'st1', rule: 'No sugar after 8pm', penalty: 'No dessert tomorrow', category: 'Health', active: true, misses: 0, createdAt: new Date().toISOString() }];
  base.rewards = [{ id: 'r1', title: 'New shoes', requirementType: 'checkins', requirementValue: 14, subject: '', claimed: false, createdAt: new Date().toISOString() }];
  base.healthBoosters = [{ id: 'bo1', title: 'Raw garlic', dose: '1 clove', timing: 'Morning', benefit: 'Immunity', createdAt: new Date().toISOString() }];
  base.workoutLogs = [{ id: 'w1', date: today, exerciseId: 'pushups', exerciseName: 'Push-ups', category: 'Chest', amount: 20, unit: 'reps', sets: 2, calories: 10, timestamp: new Date().toISOString() }];
  base.routines = [{ id: 'rt1', title: 'Morning flow', period: 'Morning', steps: [{ id: 'stp1', title: 'Drink water', minutes: 2, done: false }], lastResetDate: today }];
  base.musicTracks = [{ id: 'mu1', name: 'Beast mode', scope: 'workout', mediaId: 'x', mimeType: 'audio/mpeg', sizeBytes: 1000, addedAt: new Date().toISOString() }];
  base.challenges = [{ id: 'ch1', title: '7-Day Morning Protocol', days: 7, category: 'discipline', mode: 'flexible', startDate: today, startedAt: new Date().toISOString(), rules: ['Up by 7'], log: {}, resets: 0, status: 'active', bestRun: 0, createdAt: new Date().toISOString() } as Challenge];
  for (let i = 0; i < 7; i++) base.dailyLogs[addDays(today, -i)] = { ...emptyDailyMetrics(), waterMl: 1500, sleepHours: 7.5, workoutMinutes: 20, focusMinutes: 45, screenTimeHours: 2 };
  return base;
}

beforeEach(() => {
  store = new FakeStore(structuredClone(richData()));
  clearUndoStack();
});

describe('v6.1 full-control reads', () => {
  it('lists every collection with its key facts', () => {
    assert.match(run('list_tasks').output!, /Buy milk/);
    assert.match(run('list_goals').output!, /Run 10km: 3\/10 km/);
    assert.match(run('list_counters').output!, /Cold showers: 12 times/);
    assert.match(run('list_books').output!, /Meditations.*40\/200/);
    assert.match(run('list_scripts').output!, /Morning hype/);
    assert.match(run('list_alarms').output!, /Stretch break: 14:00/);
    assert.match(run('list_quit_habits').output!, /No smoking: 5\.0 days clean/);
    assert.match(run('list_shopping').output!, /Oats/);
    assert.match(run('list_memory').output!, /Wants to run a 10k/);
    assert.match(run('list_meals').output!, /Oats and eggs \(500 kcal/);
    assert.match(run('list_journal').output!, /Morning run/);
    assert.match(run('list_stakes').output!, /No sugar after 8pm/);
    assert.match(run('list_rewards').output!, /New shoes/);
    assert.match(run('list_medicines').output!, /No medicines/);
    assert.match(run('list_music').output!, /Beast mode/);
    assert.match(run('list_routines').output!, /Drink water — 2 min/);
    assert.match(run('list_challenges').output!, /7-Day Morning Protocol/);
  });

  it('empty installs get graceful read results, not failures', () => {
    store.state = createEmptyData('New');
    for (const t of ['list_counters', 'list_goals', 'list_books', 'list_scripts', 'list_shopping', 'list_memory', 'list_quit_habits', 'list_challenges']) {
      const r = run(t);
      assert.equal(r.ok, true, t);
      assert.ok(r.output!.length > 3, t);
    }
  });

  it('get_stats averages a week and reports habit %', () => {
    const r = run('get_stats', { range: 'week' });
    assert.match(r.output!, /Habits completed: \d+%/);
    assert.match(r.output!, /Water: 1500 ml\/day avg/);
    assert.match(r.output!, /Sleep: 7\.5h avg/);
    assert.match(r.output!, /Workout: 140 min total/);
    assert.match(r.output!, /Focus: 315 min total/);
    assert.match(r.output!, /Calories: ~500 kcal\/day/);
  });

  it('get_streaks reports the quit clock', () => {
    assert.match(run('get_streaks').output!, /No smoking: 5\.0 days clean/);
  });

  it('search_app finds a task and reports nothing for a miss', () => {
    assert.match(run('search_app', { query: 'milk' }).output!, /Tasks: Buy milk/);
    assert.match(run('search_app', { query: 'meditations' }).output!, /Books: Meditations/);
    const miss = run('search_app', { query: 'zzzz' });
    assert.equal(miss.ok, false);
    assert.equal(miss.error, 'not_found');
  });
});

describe('v6.1 full-control edits', () => {
  it('add_goal → appears in goals; undo removes it; invalid without a target', () => {
    const r = run('add_goal', { title: 'Read 12 books', target: 12, unit: 'books', targetDate: 'next month' });
    assert.equal(r.ok, true);
    assert.ok(store.state.goals.some((g) => g.title === 'Read 12 books'));
    assert.match(undoLastAction()!.label, /Removed the goal/);
    assert.ok(!store.state.goals.some((g) => g.title === 'Read 12 books'));
    assert.equal(run('add_goal', { title: 'No target' }).error, 'invalid');
  });

  it('add_milestone + toggle_milestone round-trip', () => {
    assert.equal(run('add_milestone', { goalMatch: '10km', title: 'First 5km done' }).ok, true);
    const goal = store.state.goals.find((g) => g.id === 'g1')!;
    assert.equal(goal.milestones.length, 2);
    const t = run('toggle_milestone', { goalMatch: '10km', milestoneMatch: 'First 5km' });
    assert.equal(t.ok, true);
    assert.equal(store.state.goals.find((g) => g.id === 'g1')!.milestones[0].done, true);
  });

  it('edit_counter renames and re-goals, undo restores', () => {
    const r = run('edit_counter', { titleMatch: 'cold showers', newTitle: 'Ice showers', goal: 50 });
    assert.equal(r.ok, true);
    const c = store.state.counters.find((x) => x.id === 'c1')!;
    assert.equal(c.title, 'Ice showers');
    assert.equal(c.goal, 50);
    undoLastAction();
    assert.equal(store.state.counters.find((x) => x.id === 'c1')!.title, 'Cold showers');
  });

  it('add_book → update_book pages → undo restores the page count', () => {
    assert.equal(run('add_book', { title: 'Deep Work', author: 'Cal Newport', totalPages: 300 }).ok, true);
    const b = store.state.books!.find((x) => x.title === 'Deep Work')!;
    const r = run('update_book', { bookMatch: 'deep work', pagesRead: 25 });
    assert.equal(r.ok, true);
    assert.equal(store.state.books!.find((x) => x.id === b.id)!.currentPage, 25);
    undoLastAction();
    assert.equal(store.state.books!.find((x) => x.id === b.id)!.currentPage, 0);
  });

  it('add_quit_habit → update_quit_habit → remove with undo', () => {
    assert.equal(run('add_quit_habit', { title: 'No late snacks', category: 'Other', dailyCost: 2, why: 'Sleep better' }).ok, true);
    const q = store.state.quitHabits!.find((x) => x.title === 'No late snacks')!;
    const u = run('update_quit_habit', { habitMatch: 'late snacks', dailyCost: 4 });
    assert.equal(u.ok, true);
    assert.equal(store.state.quitHabits!.find((x) => x.id === q.id)!.dailyCost, 4);
    const rem = run('remove_quit_habit', { habitMatch: 'late snacks' }, { confirmToken: 'confirmed' });
    assert.equal(rem.ok, true);
    assert.ok(!store.state.quitHabits!.some((x) => x.id === q.id));
    undoLastAction();
    assert.ok(store.state.quitHabits!.some((x) => x.id === q.id));
  });

  it('update_custom_alarm changes time and days; undo restores', () => {
    const r = run('update_custom_alarm', { labelMatch: 'stretch', time: '15:30', repeatDays: [1, 3, 5] });
    assert.equal(r.ok, true);
    const a = store.state.customAlarms!.find((x) => x.id === 'a1')!;
    assert.equal(a.time, '15:30');
    assert.deepEqual(a.repeatDays, [1, 3, 5]);
    undoLastAction();
    assert.equal(store.state.customAlarms!.find((x) => x.id === 'a1')!.time, '14:00');
  });

  it('update_script rewrites the text; remove_script deletes and undo restores', () => {
    assert.equal(run('update_script', { titleMatch: 'morning hype', text: 'Today is mine. Full effort.' }).ok, true);
    assert.equal(store.state.scripts!.find((x) => x.id === 's1')!.text, 'Today is mine. Full effort.');
    assert.equal(run('remove_script', { titleMatch: 'morning hype' }, { confirmToken: 'confirmed' }).ok, true);
    assert.ok(!store.state.scripts!.some((x) => x.id === 's1'));
    undoLastAction();
    assert.ok(store.state.scripts!.some((x) => x.id === 's1'));
  });

  it('add_routine builds steps and remove_routine_step removes one', () => {
    assert.equal(run('add_routine', { period: 'Evening', title: 'Wind-down', steps: ['Dim lights:5', 'Stretch:10'] }).ok, true);
    const rt = store.state.routines.find((r) => r.title === 'Wind-down')!;
    assert.equal(rt.steps.length, 2);
    assert.equal(run('remove_routine_step', { period: 'evening', stepMatch: 'dim' }, { confirmToken: 'confirmed' }).ok, true);
    assert.equal(store.state.routines.find((r) => r.id === rt.id)!.steps.length, 1);
  });

  it('save_day_review stores the rating and undo removes it', () => {
    const r = run('save_day_review', { rating: 8, win: 'Kept the streak', lesson: 'Phone away by 10' });
    assert.equal(r.ok, true);
    assert.equal(store.state.dayReviews![today].rating, 8);
    assert.match(store.state.dayReviews![today].win, /Kept the streak — lesson: Phone away by 10/);
    undoLastAction();
    assert.equal(store.state.dayReviews![today], undefined);
    assert.equal(run('save_day_review', { rating: 12, win: 'x' }).error, 'invalid');
  });

  it('set_day_plan replaces the plan and undo restores the previous one', () => {
    store.state.dayPlans = { [today]: [{ time: '09:00', title: 'Old block', category: 'Focus' }] };
    const r = run('set_day_plan', { items: [{ time: '08:00', title: 'Deep work', category: 'Focus' }, { time: '13:00', title: 'Gym', category: 'Gym' }, { title: 'No time given' }] });
    assert.equal(r.ok, true);
    assert.equal(store.state.dayPlans![today].length, 3);
    assert.equal(store.state.dayPlans![today][0].time, '08:00');
    assert.equal(store.state.dayPlans![today][2].category, 'General');
    undoLastAction();
    assert.equal(store.state.dayPlans![today][0].title, 'Old block');
  });

  it('set_habit_detail records the felt rating and undo clears it', () => {
    store.state.habits.push({ id: 'h1', title: 'Read 20 pages', category: 'Growth', type: 'boolean', target: 1, unit: 'done', frequency: 'daily', createdAt: today });
    const r = run('set_habit_detail', { habitMatch: 'read', feltRating: 4, note: 'Felt sharp today' });
    assert.equal(r.ok, true);
    assert.equal(store.state.habitDetails![`${today}:h1`].rating, 4);
    undoLastAction();
    assert.equal(store.state.habitDetails![`${today}:h1`], undefined);
  });

  it('set_shampoo_cadence changes the cadence and undo restores it', () => {
    assert.equal(run('set_shampoo_cadence', { days: 2 }).ok, true);
    assert.equal(store.state.shampoo!.targetEveryDays, 2);
    undoLastAction();
    assert.equal(store.state.shampoo!.targetEveryDays, 3);
    assert.equal(run('set_shampoo_cadence', { days: 99 }).error, 'invalid');
  });

  it('log_workout_set logs the set and minutes; undo removes the log', () => {
    const r = run('log_workout_set', { exercise: 'Push-ups', amount: 25, sets: 3 });
    assert.equal(r.ok, true);
    const w = store.state.workoutLogs![0];
    assert.equal(w.exerciseName, 'Push-ups');
    assert.equal(w.amount, 25);
    assert.equal(w.sets, 3);
    assert.ok(store.state.dailyLogs[today].workoutMinutes > 0);
    const before = store.state.workoutLogs!.length;
    undoLastAction();
    assert.equal(store.state.workoutLogs!.length, before - 1);
  });

  it('remove_workout_log deletes the matching set and undo restores it', () => {
    assert.equal(run('remove_workout_log', { exerciseMatch: 'push', date: today }, { confirmToken: 'confirmed' }).ok, true);
    assert.ok(!store.state.workoutLogs!.some((w) => w.id === 'w1'));
    undoLastAction();
    assert.ok(store.state.workoutLogs!.some((w) => w.id === 'w1'));
  });

  it('remove_challenge deletes and undo restores', () => {
    assert.equal(run('remove_challenge', { challengeMatch: 'morning protocol' }, { confirmToken: 'confirmed' }).ok, true);
    assert.equal(store.state.challenges!.length, 0);
    undoLastAction();
    assert.equal(store.state.challenges!.length, 1);
  });

  it('clear_shopping always needs confirmation, then works and undoes', () => {
    assert.equal(needsConfirmation([{ name: 'clear_shopping', args: {} } as AgentAction]), true);
    const held = run('clear_shopping');
    assert.equal(held.error, 'pending_confirmation');
    assert.deepEqual(store.state.shopping, ['Oats', 'Eggs']);
    const done = run('clear_shopping', {}, { confirmToken: 'confirmed' });
    assert.equal(done.ok, true);
    assert.deepEqual(store.state.shopping, []);
    undoLastAction();
    assert.deepEqual(store.state.shopping, ['Oats', 'Eggs']);
  });

  it('add_booster / remove_booster round-trip', () => {
    assert.equal(run('add_booster', { title: 'Green tea', dose: '1 cup', timing: 'Afternoon', benefit: 'Calm focus' }).ok, true);
    assert.ok(store.state.healthBoosters!.some((b) => b.title === 'Green tea'));
    assert.equal(run('remove_booster', { titleMatch: 'garlic' }, { confirmToken: 'confirmed' }).ok, true);
    assert.ok(!store.state.healthBoosters!.some((b) => b.id === 'bo1'));
    undoLastAction();
    assert.ok(store.state.healthBoosters!.some((b) => b.id === 'bo1'));
  });

  it('toggle_theme and set_user_name change settings with undo', () => {
    assert.equal(run('toggle_theme', {}).ok, true);
    assert.equal(store.state.settings.theme, 'dark');
    undoLastAction();
    assert.equal(store.state.settings.theme, 'light');
    assert.equal(run('set_user_name', { name: 'Champion' }).ok, true);
    assert.equal(store.state.settings.name, 'Champion');
    undoLastAction();
    assert.equal(store.state.settings.name, 'Ari');
  });

  it('set_music_volume clamps and accepts decimals', () => {
    assert.equal(run('set_music_volume', { volume: 0.35 }).ok, true);
    assert.match(run('set_music_volume', { volume: 0.35 }).label, /35%/);
    assert.equal(run('set_music_volume', { volume: 5 }).error, 'invalid');
  });

  it('stop_focus reports when nothing is running', () => {
    const r = run('stop_focus');
    assert.equal(r.ok, true);
    assert.match(r.label, /No focus timer is running/);
  });

  it('share_progress_card and open_capture fire their bus events', () => {
    let shared = false;
    let captured = '';
    const off1 = on('shareCard', () => {
      shared = true;
    });
    const off2 = on('openCapture', ({ category }) => {
      captured = category || '';
    });
    assert.equal(run('share_progress_card').ok, true);
    assert.equal(run('open_capture', { category: 'Meal' }).ok, true);
    off1();
    off2();
    assert.equal(shared, true);
    assert.equal(captured, 'Meal');
  });
});
