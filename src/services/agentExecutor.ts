/**
 * Agent action executor — runs the tool calls a model emitted against the Core store.
 * Plain TypeScript (no React): App.tsx wraps it in a hook and feeds it the latest data.
 *
 * Every action produces a structured AgentActionResult: `ok` only when the state really changed (or
 * the read really happened), otherwise `not_found` / `ambiguous` / `invalid` / `failed` /
 * `pending_confirmation` with a label that says exactly what did not happen. One bad action never
 * aborts the rest of the batch. Mutating actions record an inverse on a small undo stack.
 *
 * Store limits this module works around (see `patchData`): the store has no update actions for
 * tasks, goals, meals, journal entries, focus sessions, medicine logs, stakes… and its add actions
 * do not return ids.
 */
import type {
  ActivityVerdict,
  AgentMemoryCategory,
  BookEntry,
  BookPagePhoto,
  Challenge,
  CoreData,
  DailyChecklist,
  DailyMetrics,
  FoodTiming,
  FastingState,
  Goal,
  Habit,
  HabitCategory,
  HabitFrequency,
  JournalEntry,
  MealEntry,
  MealType,
  Medicine,
  NavTab,
  QuitHabit,
  Reminder,
  ReminderCategory,
  ReminderFrequency,
  RewardRequirement,
  ScriptKind,
  Stake,
  Strictness,
  CustomAlarm,
  DayPlanItem,
  GoalCategory,
  Script,
  Task,
  TaskPriority,
  UserSettings,
} from '../types/core';
import { activeChallenges, CHALLENGE_TEMPLATES, evaluateChallenge, MAX_ACTIVE_CHALLENGES, templateById } from '../utils/challengeEngine';
import type { useCoreStore } from '../store/useCoreStore';
import { AGENT_TOOL_NAMES, type AgentAction, type AgentToolName } from '../services/agentTools';
import { focusActions, getFocusState } from '../utils/focusTimer';
import { getMusicState, next as musicNext, playByRequest, playProcedural, previous as musicPrevious, PROCEDURAL_META, proceduralForScope, searchMusic, stopMusic, type ProceduralKind } from '../utils/music';
import { emit, emitWhenReady } from '../utils/appBus';
import { CARE_PROOF_CATEGORY, hasProofFor } from '../utils/proofPrompts';
import { habitStreak } from '../utils/recurrence';
import { buildDayTimeline, defaultPlaceFor, describeAbsence, findConflicts, flexibleTasksForDay, freeSlots, planTasksIntoDay, replanAroundAbsence } from '../utils/schedule';
import { CATEGORY_DEFAULT_MINUTES } from '../utils/routineIcons';
import { parseHm as parseHmLocal, toHm as toHmLocal, formatMinutes12h } from '../utils/routineTimeline';
import { morningRoutineEnd, skincareDoneCount, skincareTimelineLine, skincareTimes } from '../utils/skincare';
import type { Routine, RoutineStep, ScheduleEvent, ScheduleCategory, SchedulePlace, SkincareStep } from '../types/core';
import { setMusicVolume } from '../utils/music';
import { adherence, adherenceLabel, dosesForDate, normalizeHhmmList, stockDaysLeft } from '../utils/medicines';
import { addDays, createId, emptyDailyMetrics, formatHHMM12h, fromDateKey, getLastNDays, keyDiffDays, toDateKey, weekStartKey } from '../utils/date';
import { instantAtWall, now as clockNow } from '../utils/clock';
import { forecastBrief } from '../utils/forecastStore';
import { getRandomStoicQuote } from '../data/stoic';
import { habitMissedPeriods, isHabitCompleteOn, isReminderDueOn, outcomeStats } from '../utils/recurrence';

export type StoreApi = ReturnType<typeof useCoreStore>;

const VALID_TABS = new Set<NavTab>([
  'today', 'discipline', 'quit', 'habits', 'counters', 'tasks', 'routines', 'goals', 'water', 'breathing', 'gym',
  'sleep', 'meals', 'timers', 'reminders', 'ai', 'charts', 'focus', 'journal', 'journey', 'settings', 'medicines', 'music', 'scripts',
  // v8
  'schedule', 'skincare',
]);
export { VALID_TABS };

const REMINDER_CATEGORIES = new Set<ReminderCategory>(['Water', 'Breathing', 'Gym', 'Focus', 'Sleep', 'Stoic', 'Meal', 'Care', 'Room', 'Wake', 'Posture', 'Medicine', 'Activity', 'General']);
const SCRIPT_KINDS = new Set<ScriptKind>(['motivation', 'morning', 'night', 'bedtime', 'workout', 'meditation', 'breathing', 'habit', 'custom']);
const PLACES = ['Home', 'Gym', 'Office', 'School', 'Outside', 'Other'] as const;
const HABIT_CATEGORIES = new Set<HabitCategory>(['Health', 'Mind', 'Work', 'Growth']);
const HABIT_FREQUENCIES = new Set<HabitFrequency>(['daily', 'weekly', 'monthly']);
const MEAL_TYPES = new Set<MealType>(['Breakfast', 'Lunch', 'Dinner', 'Snack']);

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

export interface AgentActionResult {
  /** Tool name. */
  name: string;
  /** Did the action change / read state as intended. */
  ok: boolean;
  /** Human line, e.g. "Added task: Buy milk" / "No task found matching "milk"". */
  label: string;
  error?: 'not_found' | 'ambiguous' | 'invalid' | 'failed' | 'pending_confirmation';
  /** For `ambiguous`: the titles that matched. */
  candidates?: string[];
  /** For read tools: the text the model must see. */
  output?: string;
  /** When the action can be undone: the id of its undo entry. */
  undoId?: string;
}

type ActionResultError = NonNullable<AgentActionResult['error']>;

const ok = (name: string, label: string, extra: Partial<AgentActionResult> = {}): AgentActionResult => ({ name, ok: true, label, ...extra });
const fail = (name: string, error: ActionResultError, label: string, extra: Partial<AgentActionResult> = {}): AgentActionResult => ({ name, ok: false, error, label, ...extra });
const invalid = (name: string, label: string): AgentActionResult => fail(name, 'invalid', label);

// ---------------------------------------------------------------------------
// Argument helpers
// ---------------------------------------------------------------------------

/** Parses "22:30", "10:30 PM", "11pm", "7", "06:00:00" → "HH:MM" or '' when hopeless. */
export function toHhmm(raw: unknown): string {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return '';
  const m = /^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*(am|pm)?$/.exec(s);
  if (!m) return '';
  let h = Number(m[1]);
  const min = Number(m[2] || 0);
  const mer = m[3];
  if (mer === 'pm' && h < 12) h += 12;
  if (mer === 'am' && h === 12) h = 0;
  if (!Number.isFinite(h) || h < 0 || h > 23 || min < 0 || min > 59) return '';
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

function clamp(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** A finite number, or undefined when the argument is missing / not a number. */
function num(v: unknown): number | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

/** Booleans that may arrive as "true" / "false" strings (text-protocol models). */
function bool(v: unknown, fallback: boolean): boolean {
  if (v === undefined || v === null || v === '') return fallback;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (s === 'false' || s === 'no' || s === '0') return false;
    if (s === 'true' || s === 'yes' || s === '1') return true;
  }
  return Boolean(v);
}

function text(v: unknown, max: number): string {
  return String(v ?? '').trim().slice(0, max);
}

function hhmmNow(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WEEKDAYS_SHORT = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** 0 = Sunday … 6 = Saturday of a YYYY-MM-DD key. */
function weekdayOf(key: string): number {
  return fromDateKey(key).getDay();
}

/** "today", "tomorrow", "next monday", "in 3 days", "fri", YYYY-MM-DD → { key, label }; null when unintelligible. */
export function resolveDueDate(raw: unknown, today: string): { key: string; label: string } | null {
  const s = String(raw ?? '').trim().toLowerCase().replace(/[,.!?]+$/, '').replace(/\s+/g, ' ');
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return { key: s, label: dueLabel(s, today) };
  const relative: Record<string, number> = { today: 0, tonight: 0, tomorrow: 1, 'day after tomorrow': 2, 'next week': 7, 'in a week': 7 };
  if (s in relative) {
    const n = relative[s];
    return { key: addDays(today, n), label: n === 0 ? 'today' : n === 1 ? 'tomorrow' : s };
  }
  const inDays = /^in (\d{1,3}) days?$/.exec(s);
  if (inDays) {
    const n = clamp(inDays[1], 0, 365, 0);
    return { key: addDays(today, n), label: n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days` };
  }
  const m = /^(?:next |on |this )?(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)(?:\b|$)/.exec(s);
  if (m) {
    const idx = WEEKDAYS.findIndex((w, i) => w === m[1] || WEEKDAYS_SHORT[i] === m[1]);
    const isNext = s.startsWith('next ');
    let ahead = (idx - weekdayOf(today) + 7) % 7;
    if (ahead === 0 && isNext) ahead = 7;
    return { key: addDays(today, ahead), label: ahead === 0 ? 'today' : ahead === 1 ? 'tomorrow' : `${isNext ? 'next ' : ''}${WEEKDAYS[idx]}` };
  }
  return null;
}

/** Spoken due label relative to `today`: "due today" / "due tomorrow" / "overdue 2 days" / "due Fri 9 Jan". */
function dueLabel(key: string, today: string): string {
  const diff = keyDiffDays(today, key);
  if (diff === 0) return 'today';
  if (diff === 1) return 'tomorrow';
  if (diff < 0) return `overdue ${-diff} day${diff === -1 ? '' : 's'}`;
  if (diff < 7) return `this ${WEEKDAYS[weekdayOf(key)]}`;
  return key;
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

/**
 * Every item a title query could mean. An exact — case-insensitive, trimmed — text match wins and
 * is never ambiguous. Otherwise every query word must appear in the item text: a multi-word query
 * needs each word somewhere in the text, a single-word query must be the start of one of its words
 * (ignoring punctuation, so "pushups" → "Push-ups"). A single word is deliberately never matched
 * as a raw substring: "all" must not resolve to "Call the dentist", "milk shake" to "Buy milk".
 */
export function matchAll<T>(list: T[], textOf: (t: T) => string, raw: unknown): T[] {
  const q = String(raw ?? '').trim().toLowerCase();
  if (!q) return [];
  const norm = (t: T) => textOf(t).trim().toLowerCase();
  const exact = list.filter((t) => norm(t) === q);
  if (exact.length) return exact;
  const bare = (w: string) => w.replace(/[^a-z0-9]/g, '');
  const words = q.split(/\s+/).filter(Boolean);
  const hits = words.length === 1
    ? list.filter((t) => norm(t).split(/\s+/).some((w) => bare(w).startsWith(bare(words[0]))))
    : list.filter((t) => words.every((w) => norm(t).includes(w)));
  const starts = hits.filter((t) => norm(t).startsWith(q));
  return starts.length ? [...starts, ...hits.filter((t) => !starts.includes(t))] : hits;
}

/** The same object without keys whose value is undefined (so a restored item keeps its exact shape). */
function defined<T extends object>(obj: T): T {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as T;
}

type Picked<T> = { item: T } | { failure: AgentActionResult };

/** Resolves one item by title for a tool that needs exactly one: not_found / ambiguous otherwise. */
function pick<T>(name: string, list: T[], textOf: (t: T) => string, raw: unknown, thing: string): Picked<T> {
  const q = String(raw ?? '').trim();
  if (!q) return { failure: invalid(name, `Which ${thing}? Give me its title.`) };
  const hits = matchAll(list, textOf, q);
  if (!hits.length) return { failure: fail(name, 'not_found', `No ${thing} found matching "${q}"`) };
  const titles = hits.map((h) => textOf(h));
  // Two items with the very same title are indistinguishable — the first is as good as any.
  if (new Set(titles.map((t) => t.trim().toLowerCase())).size > 1) {
    return { failure: fail(name, 'ambiguous', `Which one did you mean: ${titles.slice(0, 6).join(', ')}?`, { candidates: titles.slice(0, 8) }) };
  }
  return { item: hits[0] };
}

// ---------------------------------------------------------------------------
// Store access
// ---------------------------------------------------------------------------

/**
 * Functional edit of the LATEST store state — the one safe way to change something the store has no
 * action for (task fields, goal titles, meal macros, a single reminder outcome, focus minutes…).
 *
 * `replaceData(next)` replaces the whole data set, so building `next` from the executor's `data`
 * snapshot would silently drop every change made earlier in the same batch or tick. But
 * `replaceData` forwards its argument verbatim to React's state setter, and React treats a function
 * argument as an updater: the function receives the newest state. The updater must stay pure — ids
 * and timestamps are created outside of it. This relies on `replaceData` staying a verbatim
 * passthrough; a native `store.patchData((prev) => next)` would remove that dependency.
 */
export function patchData(store: StoreApi, mutate: (prev: CoreData) => CoreData): void {
  store.replaceData(((prev: CoreData) => mutate(prev)) as unknown as CoreData);
}

/**
 * Store add actions do not return the id they generated. This queues a no-op updater right behind
 * the add that lets `peek` read the new item from the state as it will be after that add (the
 * collections are newest-first). The read happens when React processes the queue — before any later
 * undo, never synchronously — which is why the result is written into a box.
 */
function readBack(store: StoreApi, peek: (prev: CoreData) => void): void {
  patchData(store, (prev) => {
    peek(prev);
    return prev;
  });
}

// ---------------------------------------------------------------------------
// Undo stack
// ---------------------------------------------------------------------------

export interface UndoEntry {
  id: string;
  /** Label of the action this entry reverses ("Added task: Buy milk"). */
  label: string;
  at: number;
  /** Applies the inverse; the label describes what was restored. */
  run: () => AgentActionResult;
}

/** Undo entries are per session (module level) and bounded. */
const UNDO_MAX = 20;
const undoStack: UndoEntry[] = [];
let undoSeq = 0;

function pushUndo(entry: UndoEntry): void {
  undoStack.push(entry);
  if (undoStack.length > UNDO_MAX) undoStack.splice(0, undoStack.length - UNDO_MAX);
}

const undone = (label: string): AgentActionResult => ok('undo_last_action', label);

/** Thrown by an inverse whose store-generated id has not been read back yet (undo in the same tick as the add). */
class NotReadyError extends Error {
  constructor() {
    super('undo target not read back yet');
  }
}

function notReadyUnless(id: string): void {
  if (!id) throw new NotReadyError();
}

/** Reverses the most recent coach action. Returns null when there is nothing to undo. */
export function undoLastAction(): AgentActionResult | null {
  const entry = undoStack.pop();
  if (!entry) return null;
  try {
    return { ...entry.run(), name: 'undo_last_action' };
  } catch (err) {
    if (err instanceof NotReadyError) {
      // Undone in the same tick as the add, before the store's id was read back — keep it for a retry.
      undoStack.push(entry);
      return fail('undo_last_action', 'failed', `Couldn't undo "${entry.label}" yet — try again in a moment`);
    }
    return fail('undo_last_action', 'failed', `Couldn't undo "${entry.label}"`);
  }
}

/** The action the next undo would reverse, without running it. */
export function peekUndo(): { id: string; label: string } | null {
  const top = undoStack[undoStack.length - 1];
  return top ? { id: top.id, label: top.label } : null;
}

export function clearUndoStack(): void {
  undoStack.length = 0;
}

// ---------------------------------------------------------------------------
// Bulk-delete safety
// ---------------------------------------------------------------------------

const REMOVAL_THINGS: Record<string, string> = {
  remove_habit: 'habit',
  remove_task: 'task',
  remove_reminder: 'reminder',
  remove_medicine: 'medicine',
  remove_stake: 'stake',
  remove_shopping: 'shopping item',
  // v6.1
  remove_goal: 'goal',
  remove_book: 'book',
  remove_quit_habit: 'quit clock',
  remove_custom_alarm: 'alarm',
  remove_script: 'script',
  remove_routine_step: 'routine step',
  // v8
  remove_schedule_event: 'schedule event',
  remove_workout_log: 'workout log',
  remove_challenge: 'challenge',
  remove_booster: 'booster',
  clear_shopping: 'shopping list',
};

function isRemoval(name: unknown): boolean {
  return Object.prototype.hasOwnProperty.call(REMOVAL_THINGS, String(name));
}

/** The title/query a removal action was given. */
function removalQuery(action: AgentAction): string {
  const a = action.args || {};
  return String(a.titleMatch ?? a.match ?? a.nameMatch ?? a.goalMatch ?? a.bookMatch ?? a.habitMatch ?? a.labelMatch ?? a.stepMatch ?? a.exerciseMatch ?? a.challengeMatch ?? a.eventMatch ?? '').trim();
}

/** Reads like "all" / "everything" / "clear" — a removal that could wipe a whole list. */
export function looksLikeRemoveAll(query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return false;
  return /^(all|everything|every|each|clear|empty|wipe|delete|remove)\b/.test(q) || /\b(all|everything)\b/.test(q);
}

/** True when a batch needs the user's confirmation before any removal runs: 2+ `remove_*` tools, or one whose query reads like "all". */
export function needsConfirmation(actions: AgentAction[]): boolean {
  const removals = (actions || []).filter((a) => a && isRemoval(a.name));
  return removals.length >= 2 || removals.some((a) => a.name === 'clear_shopping' || looksLikeRemoveAll(removalQuery(a)));
}

function pendingLabel(removals: AgentAction[]): string {
  if (removals.length >= 2) return `Needs confirmation: remove ${removals.length} items — say "confirm" or tap Confirm`;
  const one = removals[0];
  return `Needs confirmation: remove ${REMOVAL_THINGS[one.name]} matching "${removalQuery(one)}" — say "confirm" or tap Confirm`;
}

function removalSummary(removals: AgentAction[]): string {
  const parts = removals.map((a) => `${REMOVAL_THINGS[a.name]} "${removalQuery(a)}"`);
  return `Remove ${removals.length === 1 ? parts[0] : `${removals.length} items: ${parts.join(', ')}`}?`;
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

interface Ctx {
  name: AgentToolName;
  a: Record<string, unknown>;
  /** Snapshot the batch started from — used for matching and reading, never as a base for writes. */
  data: CoreData;
  /** What earlier actions of the same batch already did (the snapshot cannot show it). */
  batch: { completedTasks: Set<string> };
  store: StoreApi;
  today: string;
  /** Records the inverse of this action and returns the undo id for the result. */
  undo: (label: string, run: () => AgentActionResult) => string;
}

type Handler = (ctx: Ctx) => AgentActionResult;

/** A successful mutation with its inverse: `undoLabel` says what the undo restores. */
function mutate(ctx: Ctx, label: string, undoLabel: string, run: () => void): AgentActionResult {
  const undoId = ctx.undo(label, () => {
    run();
    return undone(undoLabel);
  });
  return ok(ctx.name, label, { undoId });
}

function logFocus(store: StoreApi, today: string, minutes: number, taskTitle?: string): void {
  store.logFocusSession({ date: today, minutes: Math.max(1, Math.round(minutes)), mode: 'Focus', taskTitle: (taskTitle || '').trim() || 'Coach focus block' });
}

/** Maps a spoken pattern name to the Breathing studio's pattern index (Box, 4-7-8, Deep Sigh, Coherent, Energize, Bed Release). */
const BREATHING_PATTERNS: Array<{ re: RegExp; idx: number }> = [
  { re: /box|square|4-4-4|4\s*4\s*4/, idx: 0 },
  { re: /4[-\s]?7[-\s]?8|sleep/, idx: 1 },
  { re: /sigh|deep|reset/, idx: 2 },
  { re: /coherent|5[-\s]?5|5\.5|heart/, idx: 3 },
  { re: /energ|wake|boost/, idx: 4 },
  { re: /release|bed|night|unwind/, idx: 5 },
];

const GOAL_SETTINGS: Record<string, keyof UserSettings> = {
  waterMl: 'waterGoalMl', sleepHours: 'sleepGoalHours', focusMinutes: 'focusGoalMinutes', workoutMinutes: 'workoutGoalMinutes',
  calories: 'calorieGoal', proteinGrams: 'proteinGoalGrams', screenTimeHours: 'screenTimeLimitHours', pages: 'readingGoalPages',
  skillMinutes: 'skillGoalMinutes', dailyBudget: 'dailyBudget',
};

const CARE_ITEMS: Array<keyof DailyChecklist> = ['bath', 'skincareAm', 'skincarePm', 'makeBed', 'openWindows', 'cleanRoom', 'sunlight', 'coldShower', 'stepsDone', 'brushAm', 'brushEve', 'brushNight', 'faceWashAm', 'faceWashEve', 'faceWashNight'];
const STAKE_CATEGORIES: Stake['category'][] = ['Health', 'Focus', 'Money', 'Sleep', 'Habit', 'Other'];
const MEMORY_CATEGORIES: AgentMemoryCategory[] = ['goal', 'struggle', 'preference', 'health', 'routine', 'other'];
const REWARD_TYPES: RewardRequirement[] = ['streak', 'cleanDays', 'score', 'checkins'];
const STRICTNESS_LEVELS: Strictness[] = ['relaxed', 'normal', 'hard', 'extreme'];
const EXPENSE_CATEGORIES = ['Food', 'Needs', 'Impulse', 'Bills', 'Other'];

const isIsoDate = (v: unknown): boolean => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const isPriority = (v: unknown): v is TaskPriority => ['High', 'Medium', 'Low'].includes(String(v));

/** Weekday list (0 = Sun … 6 = Sat) from an array argument; undefined = every day. */
function weekdayList(v: unknown): number[] | undefined {
  const days = Array.isArray(v) ? [...new Set(v.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))] : undefined;
  return days && days.length && days.length < 7 ? days : undefined;
}

const WEEKDAY_SHORT_LABEL = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const daysLabel = (days: number[] | undefined): string => (days && days.length ? days.map((d) => WEEKDAY_SHORT_LABEL[d]).join(' ') : 'every day');

function todayJournal(ctx: Ctx): JournalEntry | undefined {
  // The journal is newest-first, so the first entry of today is the latest one.
  return ctx.data.journal.find((j) => j.date === ctx.today);
}

// ---- page resolver for navigate_to ----

const PAGE_ROUTES: Array<[RegExp, NavTab]> = [
  // v8: the smart schedule and skincare come first so "my schedule" never lands on plain reminders.
  [/\b(schedule|planner|calendar|agenda|day plan|timetable|my day)\b/, 'schedule'],
  [/\b(skincare|skin care|skin|face wash|grooming|hygiene|beard|hair care|shampoo)\b/, 'skincare'],
  [/\b(quit|addiction|addictive|craving|cravings|sober|smoking|vaping|quit tracker)\b/, 'quit'],
  [/\b(medicines?|meds?|pills?|supplements?|medication|dose|doses)\b/, 'medicines'],
  [/\b(to[\s-]*dos?|tasks?)\b/, 'tasks'],
  [/\bhabits?\b/, 'habits'],
  [/\b(gym|workouts?|training|exercise|exercises|lift|lifting|strength)\b/, 'gym'],
  [/\b(coach|ai|chat|assistant|talk|voice)\b/, 'ai'],
  [/\b(water|hydration|hydrating|drink|drinks)\b/, 'water'],
  [/\b(sleep|bedtime|bed time|night|rest)\b/, 'sleep'],
  [/\b(meals?|food|eat|eating|nutrition|diet|calories?|macros?|protein)\b/, 'meals'],
  [/\b(reminders?|alarms?|alerts?)\b/, 'reminders'],
  [/\b(journal|diary|reflect|reflection)\b/, 'journal'],
  [/\b(charts?|progress|stats|statistics|analytics|graphs?|index)\b/, 'charts'],
  [/\b(settings?|config|configuration|preferences|options)\b/, 'settings'],
  [/\b(music|songs?|audio|tracks?|playlist)\b/, 'music'],
  [/\b(scripts?|speeches)\b/, 'scripts'],
  [/\b(focus|pomodoro|deep work|studying|study)\b/, 'focus'],
  [/\b(timers?|nap|stopwatch|countdown)\b/, 'timers'],
  [/\b(breathing|breath|breathwork|meditation|meditate|meditating|calm|relax|relaxing)\b/, 'breathing'],
  [/\b(discipline|score|contract|contracts|stake|stakes|audit|audits)\b/, 'discipline'],
  [/\b(goals?)\b/, 'goals'],
  [/\b(routines?|ritual|rituals|morning flow|evening flow)\b/, 'routines'],
  [/\b(counters?|streaks?|trackers?)\b/, 'counters'],
  [/\b(journey|timeline|history|memories|gallery|photos|captures?)\b/, 'journey'],
  [/\b(today|home|dashboard|overview|start)\b/, 'today'],
];

/** Plain-words page name → tab id ("my tasks" → tasks, "gym" → gym, "coach" → ai…). */
export function resolvePage(raw: unknown): NavTab | null {
  const s = String(raw ?? '').trim().toLowerCase().replace(/[.!?]+$/, '');
  if (!s) return null;
  if (VALID_TABS.has(s as NavTab)) return s as NavTab;
  const stripped = s.replace(/^(?:please\s+)?(?:open|go to|go|show|take me to|navigate to|switch to)\s+/i, '').replace(/^(?:the|my)\s+/, '').replace(/\s+(?:page|tab|screen)$/, '');
  if (VALID_TABS.has(stripped as NavTab)) return stripped as NavTab;
  for (const [re, tab] of PAGE_ROUTES) if (re.test(stripped)) return tab;
  return null;
}

const PAGE_NAMES: Record<NavTab, string> = {
  today: 'Today', discipline: 'Discipline', quit: 'Quit', habits: 'Habits', counters: 'Counters', tasks: 'Tasks', routines: 'Routines', goals: 'Goals',
  water: 'Water', breathing: 'Breathing', gym: 'Gym', sleep: 'Sleep', meals: 'Meals', timers: 'Timers', reminders: 'Reminders', ai: 'Coach',
  charts: 'Charts', focus: 'Focus', journal: 'Journal', journey: 'Journey', settings: 'Settings', medicines: 'Medicines', music: 'Music', scripts: 'Scripts', books: 'Reading Studio',
  schedule: 'Schedule', skincare: 'Skincare',
};

// ---- v8: small helpers for the schedule / routine / skincare tools ----
const SCHEDULE_CATEGORIES: ScheduleCategory[] = ['Wake', 'Routine', 'Meal', 'Work', 'Meeting', 'Study', 'Training', 'Care', 'Medicine', 'Errand', 'Personal', 'Sleep', 'Other'];
const SCHEDULE_PLACES: SchedulePlace[] = ['anywhere', 'home', 'gym', 'office', 'school'];
function isScheduleCategory(v: unknown): v is ScheduleCategory {
  return SCHEDULE_CATEGORIES.includes(v as ScheduleCategory);
}
function isSchedulePlace(v: unknown): v is SchedulePlace {
  return SCHEDULE_PLACES.includes(v as SchedulePlace);
}
function guessScheduleCategory(title: string): ScheduleCategory {
  const t = title.toLowerCase();
  if (/\b(meeting|call|stand-?up|standup|sync|interview|appointment|dentist|doctor|clinic|vet|class|lecture|therapy)\b/.test(t)) return 'Meeting';
  if (/\b(study|learn|course|revision|homework|read|reading|practice)\b/.test(t)) return 'Study';
  if (/\b(gym|workout|train|run|yoga|stretch|exercise|cardio|lift)\b/.test(t)) return 'Training';
  if (/\b(breakfast|lunch|dinner|snack|meal|eat|food|cook)\b/.test(t)) return 'Meal';
  if (/\b(medicine|pill|dose|vitamin|supplement)\b/.test(t)) return 'Medicine';
  if (/\b(skin ?care|face|brush|teeth|shower|shampoo|groom)\b/.test(t)) return 'Care';
  if (/\b(buy|shop|grocer|errand|pick up|drop|bank|post)\b/.test(t)) return 'Errand';
  if (/\b(work|code|design|write|report|deep work|focus)\b/.test(t)) return 'Work';
  return 'Other';
}
/** "16:00" → "4:00 PM" for labels. */
function formatHm(hhmm: string | undefined): string {
  if (!hhmm) return '';
  return formatMinutes12h(parseHmLocal(hhmm, 0));
}

const HANDLERS: Record<AgentToolName, Handler> = {
  // ---- logging ----
  log_water: (ctx) => {
    const { a, store, today } = ctx;
    const amt = Math.round(clamp(a.amountMl, 50, 2000, 250));
    // v9: "I drank water at 12" back-fills the drink at that time so the pattern stays honest.
    const atHm = toHhmm(a.at);
    const atIso = atHm ? instantAtWall(today, parseHmLocal(atHm, -1)).toISOString() : undefined;
    if (atHm && atIso && new Date(atIso).getTime() > clockNow().getTime() + 60_000) return invalid(ctx.name, 'That time is still in the future — log the drink when it happens.');
    store.addWater(today, amt, atIso);
    return mutate(ctx, `+${amt}ml water${atHm ? ` at ${formatHHMM12h(atHm)}` : ''}`, `Removed ${amt}ml water`, () => store.addWater(today, -amt));
  },
  // ---- v9 ----
  get_forecast: (ctx) => {
    const { today, data } = ctx;
    const m = data.dailyLogs[today] || emptyDailyMetrics();
    const coldDays = getLastNDays(today, 14).filter((k) => data.dailyLogs[k]?.dailyChecklist?.coldShower).length;
    const brief = forecastBrief({ workoutDoneToday: m.workoutMinutes > 0, coldShowerHabit: coldDays >= 5 });
    if (!brief) return ok(ctx.name, 'No forecast is loaded for this location yet (open the app once with location + internet). Answer from general knowledge and say the live forecast is unavailable.');
    return ok(
      ctx.name,
      `Now ${brief.nowC !== null ? `${Math.round(brief.nowC)}°C` : 'temperature unknown'}. ${brief.rain ? `Rain: ${brief.rain}.` : 'No rain expected for the rest of today.'} ${brief.sun ? `Sun: ${brief.sun}.` : ''} Shower advice: ${brief.shower?.line || 'no advice yet'} Rest of the day: ${brief.hourlyLine}.`
    );
  },
  read_book_pages: (ctx) => {
    const { a, data } = ctx;
    const picked = pick(ctx.name, data.books || [], (b) => b.title, a.bookMatch, 'book');
    if ('failure' in picked) return picked.failure;
    const from = num(a.fromPage) ?? 0;
    const to = num(a.toPage) ?? 99999;
    const pages = (picked.item.pages || []).filter((p) => p.text && p.page >= from && p.page <= to).sort((x, y) => x.page - y.page) as Array<BookPagePhoto & { text: string }>;
    if (!pages.length) return ok(ctx.name, `"${picked.item.title}" has no photographed pages with text yet${picked.item.pages?.length ? ' — the page photos still need to be analyzed (book_command analyze)' : ' — photograph a page in the Reading Studio first'}.`);
    let budget = 7000;
    const parts: string[] = [];
    for (const p of pages) {
      const t = p.text.slice(0, budget);
      if (!t) break;
      parts.push(`[page ${p.page}] ${t}`);
      budget -= t.length;
    }
    return ok(ctx.name, `Pages of "${picked.item.title}":\n${parts.join('\n')}`);
  },
  book_command: (ctx) => {
    const { a, data } = ctx;
    const action = ['analyze', 'guide', 'open'].includes(String(a.action)) ? (String(a.action) as 'analyze' | 'guide' | 'open') : 'open';
    const picked = pick(ctx.name, data.books || [], (b) => b.title, a.bookMatch ?? '', 'book');
    if ('failure' in picked) return picked.failure;
    const book = picked.item;
    const pageNum = num(a.page);
    const page = pageNum !== undefined ? book.pages?.find((p) => p.page === pageNum) : book.pages?.[book.pages.length - 1];
    if (action === 'analyze' && !page) return invalid(ctx.name, `"${book.title}" has no photographed page${pageNum !== undefined ? ` number ${pageNum}` : ''} — add the photo first.`);
    const chapterIdx = num(a.chapterIdx);
    const chapter = chapterIdx !== undefined ? book.chapters?.[chapterIdx] : undefined;
    if (action === 'guide' && book.chapters?.length && !chapter) return invalid(ctx.name, `Chapter ${chapterIdx} does not exist — "${book.title}" has ${book.chapters.length} chapters.`);
    emit('navigate', { tab: 'books' });
    emit('bookCommand', { action, bookId: book.id, pageId: page?.id, chapterIdx: chapter ? chapterIdx : undefined });
    return ok(ctx.name, action === 'analyze' ? `Analyzing page ${page?.page} of "${book.title}" in the Reading Studio` : action === 'guide' ? `Writing the guide for "${chapter?.title || book.title}"` : `Opened "${book.title}"`);
  },
  log_mood_energy: (ctx) => {
    const { a, store, today, data } = ctx;
    const mood = num(a.mood);
    const energy = num(a.energy);
    if (mood === undefined && energy === undefined) return invalid(ctx.name, 'Nothing to log — give a mood and/or energy from 1 to 5.');
    const patch: Partial<DailyMetrics> = {};
    if (mood !== undefined) patch.mood = Math.round(clamp(mood, 1, 5, 3));
    if (energy !== undefined) patch.energy = Math.round(clamp(energy, 1, 5, 3));
    const prev = data.dailyLogs[today] || emptyDailyMetrics();
    store.updateDailyMetrics(today, patch);
    return mutate(ctx, `Logged mood ${patch.mood ?? (prev.mood || '–')}/5, energy ${patch.energy ?? (prev.energy || '–')}/5`, 'Restored mood/energy', () =>
      store.updateDailyMetrics(today, { mood: prev.mood, energy: prev.energy })
    );
  },
  log_sleep: (ctx) => {
    const { a, store, today, data } = ctx;
    const hours = num(a.hours);
    if (hours === undefined) return invalid(ctx.name, 'How many hours did you sleep?');
    const prev = data.dailyLogs[today] || emptyDailyMetrics();
    const patch: Partial<DailyMetrics> = { sleepHours: round1(clamp(hours, 0, 16, 7.5)) };
    if (a.quality !== undefined) patch.sleepQuality = Math.round(clamp(a.quality, 1, 5, 3));
    store.updateDailyMetrics(today, patch);
    return mutate(ctx, `Sleep: ${patch.sleepHours}h`, 'Restored sleep', () => store.updateDailyMetrics(today, { sleepHours: prev.sleepHours, sleepQuality: prev.sleepQuality }));
  },
  log_workout: (ctx) => {
    const { a, store, today } = ctx;
    const minutes = Math.round(clamp(a.minutes, 1, 600, 20));
    store.addWorkoutMinutes(today, minutes, text(a.workoutType, 60) || 'Workout');
    return mutate(ctx, `Workout: +${minutes}m`, `Removed the ${minutes}m workout`, () => store.addWorkoutMinutes(today, -minutes));
  },
  log_screen_time: (ctx) => {
    const { a, store, today, data } = ctx;
    const hours = num(a.hours);
    if (hours === undefined) return invalid(ctx.name, 'How many hours of screen time?');
    const prev = data.dailyLogs[today]?.screenTimeHours ?? 0;
    const value = round1(clamp(hours, 0, 24, 0));
    store.updateDailyMetrics(today, { screenTimeHours: value });
    return mutate(ctx, `Screen time: ${value}h`, 'Restored screen time', () => store.updateDailyMetrics(today, { screenTimeHours: prev }));
  },
  log_steps: (ctx) => {
    const { a, store, today, data } = ctx;
    const steps = num(a.steps);
    if (steps === undefined) return invalid(ctx.name, 'How many steps?');
    const prev = data.dailyLogs[today]?.steps ?? 0;
    const value = Math.round(clamp(steps, 0, 200000, 0));
    store.updateDailyMetrics(today, { steps: value });
    return mutate(ctx, `Steps: ${value}`, 'Restored step count', () => store.updateDailyMetrics(today, { steps: prev }));
  },
  log_focus: (ctx) => {
    const { a, store, today, data } = ctx;
    const minutes = num(a.minutes);
    if (minutes === undefined) return invalid(ctx.name, 'Focus timer: how many minutes?');
    const logged = Math.round(clamp(minutes, 1, 600, 25));
    const title = text(a.taskTitle, 120);
    logFocus(store, today, logged, title);
    const box = { id: '' };
    readBack(store, (prev) => {
      const s = prev.focusSessions[0];
      if (s && s.date === today && s.minutes === logged) box.id = s.id;
    });
    return mutate(ctx, `Focus: +${logged}m`, `Removed the ${logged}m focus block`, () => {
      notReadyUnless(box.id);
      patchData(store, (prev) => {
        const day = prev.dailyLogs[today] || emptyDailyMetrics();
        return {
          ...prev,
          focusSessions: prev.focusSessions.filter((s) => s.id !== box.id),
          dailyLogs: { ...prev.dailyLogs, [today]: { ...day, focusMinutes: Math.max(0, day.focusMinutes - logged) } },
        };
      });
    });
  },
  log_meal: (ctx) => {
    const { a, store, today, data } = ctx;
    const type = (MEAL_TYPES.has(String(a.type) as MealType) ? String(a.type) : 'Snack') as MealType;
    const desc = text(a.description, 200);
    if (!desc) return invalid(ctx.name, 'What did you eat?');
    store.addMeal({
      date: today,
      type,
      description: desc,
      calories: num(a.calories) !== undefined ? clamp(a.calories, 0, 20000, 0) : undefined,
      proteinGrams: num(a.proteinGrams) !== undefined ? clamp(a.proteinGrams, 0, 1000, 0) : undefined,
      carbsGrams: num(a.carbsGrams) !== undefined ? clamp(a.carbsGrams, 0, 2000, 0) : undefined,
      fatGrams: num(a.fatGrams) !== undefined ? clamp(a.fatGrams, 0, 500, 0) : undefined,
      time: hhmmNow(),
    });
    const box = { id: '' };
    readBack(store, (prev) => {
      const m = prev.meals[0];
      if (m && m.date === today && m.description === desc) box.id = m.id;
    });
    return mutate(ctx, `Logged ${type}: ${desc.slice(0, 40)}`, `Removed ${type}: ${desc.slice(0, 40)}`, () => {
      notReadyUnless(box.id);
      store.deleteMeal(box.id);
    });
  },
  log_care: (ctx) => {
    const { a, store, today, data } = ctx;
    const item = String(a.item || '') as keyof DailyChecklist;
    if (!CARE_ITEMS.includes(item)) return invalid(ctx.name, `Unknown care item "${text(a.item, 40)}". Try: ${CARE_ITEMS.join(', ')}.`);
    const done = bool(a.done, true);
    const prev = Boolean(data.dailyLogs[today]?.dailyChecklist?.[item]);
    store.toggleCareCheck(today, item, done);
    const result = mutate(ctx, `${item}: ${done ? 'done' : 'pending'}`, `${item}: ${prev ? 'done' : 'pending'}`, () => store.toggleCareCheck(today, item, prev));
    // v7: these items are proven with a photo. When there is none for today the coach asks for it
    // (the shell opens the camera through its own checklist watcher — see utils/proofPrompts).
    const proofCategory = done ? CARE_PROOF_CATEGORY[item] : undefined;
    if (!proofCategory) return result;
    if (hasProofFor(data.proofs, proofCategory, today)) return result;
    return {
      ...result,
      label: `${item}: done — no photo yet`,
      output: `Logged "${item}" for today. The user has NOT added a photo proof for "${proofCategory}" today. Say so in ONE short sentence and ask them to take the photo now; then call open_capture with category "${proofCategory}".`,
    };
  },
  log_shampoo: (ctx) => {
    const { a, store, today } = ctx;
    const date = isIsoDate(a.date) ? String(a.date) : today;
    store.logShampooWash(date);
    return mutate(ctx, 'Logged shampoo wash', 'Removed the shampoo wash', () => store.removeShampooWash(date));
  },
  log_book_pages: (ctx) => {
    const { a, store, today, data } = ctx;
    const pages = num(a.pages);
    if (pages === undefined) return invalid(ctx.name, 'How many pages did you read?');
    const logged = Math.round(clamp(pages, 1, 2000, 10));
    const books = data.books || [];
    const needle = text(a.bookTitle, 80).toLowerCase();
    const target = (needle ? books.find((b) => b.title.toLowerCase().includes(needle)) : undefined) || books.find((b) => !b.completed) || books[0];
    const prevPagesRead = data.dailyLogs[today]?.pagesRead ?? 0;
    const prevBook: BookEntry | undefined = target ? { ...target, logs: target.logs.map((l) => ({ ...l })) } : undefined;
    const bookId = target?.id;
    if (target) store.logBookPages(target.id, logged, today);
    else store.updateDailyMetrics(today, { pagesRead: prevPagesRead + logged });
    return mutate(ctx, target ? `+${logged} pages in ${target.title}` : `+${logged} pages read`, 'Removed the reading log', () =>
      patchData(store, (prev) => {
        const day = prev.dailyLogs[today] || emptyDailyMetrics();
        return {
          ...prev,
          books: prevBook ? (prev.books || []).map((b) => (b.id === bookId ? prevBook : b)) : prev.books || [],
          dailyLogs: { ...prev.dailyLogs, [today]: { ...day, pagesRead: Math.max(0, (day.pagesRead ?? 0) - logged) } },
        };
      })
    );
  },
  log_expense: (ctx) => {
    const { a, store, today } = ctx;
    const amount = num(a.amount);
    if (amount === undefined || amount <= 0) return invalid(ctx.name, 'How much was spent?');
    const label = text(a.label, 80) || 'Expense';
    const catRaw = String(a.category || 'Other');
    store.addExpense({ date: today, amount: round1(clamp(amount, 0.01, 1e6, 0)), label, category: (EXPENSE_CATEGORIES.includes(catRaw) ? catRaw : 'Other') as 'Food' | 'Needs' | 'Impulse' | 'Bills' | 'Other' });
    const box = { id: '' };
    readBack(store, (prev) => {
      const e = prev.expenses?.[0];
      if (e && e.date === today && e.label === label) box.id = e.id;
    });
    return mutate(ctx, `Spent ${round1(amount)}: ${label}`, `Removed expense "${label}"`, () => {
      notReadyUnless(box.id);
      store.deleteExpense(box.id);
    });
  },
  toggle_no_spend: (ctx) => {
    const { store, today } = ctx;
    store.toggleNoSpendDay(today);
    return mutate(ctx, 'Toggled No-Spend day', 'Restored No-Spend day', () => store.toggleNoSpendDay(today));
  },
  log_fast: (ctx) => {
    const { a, store, today, data } = ctx;
    const hours = num(a.hours);
    if (hours === undefined) return invalid(ctx.name, 'How many hours was the fast?');
    const logged = Math.round(clamp(hours, 4, 48, 16) * 10) / 10;
    const prev = data.fastLogs?.[today];
    store.logFast(logged);
    return mutate(ctx, `Fast: ${logged}h`, 'Removed the fast', () =>
      patchData(store, (p) => {
        const fastLogs = { ...(p.fastLogs || {}) };
        if (prev) fastLogs[today] = prev;
        else delete fastLogs[today];
        return { ...p, fastLogs };
      })
    );
  },

  // ---- habits ----
  add_habit: (ctx) => {
    const { a, store } = ctx;
    const title = text(a.title, 80);
    if (!title) return invalid(ctx.name, 'What is the habit?');
    const type = a.type === 'target' ? 'target' : 'boolean';
    const freq = (HABIT_FREQUENCIES.has(String(a.frequency) as HabitFrequency) && String(a.frequency) !== 'daily' ? String(a.frequency) : 'daily') as HabitFrequency;
    store.addHabit({
      title,
      category: (HABIT_CATEGORIES.has(String(a.category) as HabitCategory) ? String(a.category) : 'Health') as HabitCategory,
      type,
      target: type === 'target' ? Math.max(1, clamp(a.target, 1, 10000, 10)) : freq === 'daily' ? 1 : Math.max(1, clamp(a.target, 1, 30, 3)),
      unit: type === 'target' ? text(a.unit, 20) || 'min' : 'done',
      frequency: freq,
    });
    const box = { id: '' };
    readBack(store, (prev) => {
      const h = prev.habits[prev.habits.length - 1];
      if (h && h.title === title) box.id = h.id;
    });
    return mutate(ctx, `Added ${freq} habit: ${title}`, `Removed habit: ${title}`, () => {
      notReadyUnless(box.id);
      store.deleteHabit(box.id);
    });
  },
  update_habit: (ctx) => {
    const { a, store } = ctx;
    const picked = pick(ctx.name, ctx.data.habits, (h) => h.title, a.titleMatch, 'habit');
    if ('failure' in picked) return picked.failure;
    const h = picked.item;
    const patch: Partial<Habit> = {};
    const changes: string[] = [];
    const newTitle = text(a.newTitle, 80);
    if (newTitle && newTitle !== h.title) {
      patch.title = newTitle;
      changes.push(`title → "${newTitle}"`);
    }
    if (a.category !== undefined && HABIT_CATEGORIES.has(String(a.category) as HabitCategory) && String(a.category) !== h.category) {
      patch.category = String(a.category) as HabitCategory;
      changes.push(`category → ${patch.category}`);
    }
    const target = num(a.target);
    const unit = a.unit !== undefined && a.unit !== null ? text(a.unit, 20) : '';
    // A target above 1 or a real unit turns a yes/no habit into a measurable one.
    if (h.type === 'boolean' && ((target !== undefined && target > 1) || (unit && unit !== 'done'))) {
      patch.type = 'target';
      changes.push('now measured');
    }
    if (target !== undefined && target >= 1 && target !== h.target) {
      patch.target = Math.round(clamp(target, 1, 10000, h.target));
      changes.push(`target → ${patch.target} ${unit || h.unit}`);
    }
    if (unit && unit !== h.unit && (patch.type === 'target' || h.type === 'target')) {
      patch.unit = unit;
      changes.push(`unit → ${unit}`);
    }
    if (a.frequency !== undefined && HABIT_FREQUENCIES.has(String(a.frequency) as HabitFrequency) && String(a.frequency) !== (h.frequency || 'daily')) {
      patch.frequency = String(a.frequency) as HabitFrequency;
      changes.push(`frequency → ${patch.frequency}`);
    }
    if (!changes.length) return invalid(ctx.name, `Nothing to change on "${h.title}" — give a new title, category, target, unit or frequency.`);
    const prev: Habit = { ...h };
    store.updateHabit(h.id, patch);
    return mutate(ctx, `Updated habit "${h.title}": ${changes.join(', ')}`, `Restored habit "${h.title}"`, () =>
      patchData(store, (p) => ({ ...p, habits: p.habits.map((x) => (x.id === h.id ? prev : x)) }))
    );
  },
  set_habit_frequency: (ctx) => {
    const { a, store } = ctx;
    const picked = pick(ctx.name, ctx.data.habits, (h) => h.title, a.titleMatch, 'habit');
    if ('failure' in picked) return picked.failure;
    const h = picked.item;
    const freq = (['weekly', 'monthly'].includes(String(a.frequency)) ? String(a.frequency) : 'daily') as HabitFrequency;
    const target = freq === 'daily' ? (h.type === 'boolean' ? 1 : h.target) : Math.max(1, clamp(a.target, 1, 30, h.type === 'boolean' ? 3 : h.target));
    const prev: Habit = { ...h };
    store.updateHabit(h.id, { frequency: freq, target });
    return mutate(
      ctx,
      `${h.title} is now ${freq}${freq === 'daily' ? '' : ` · ${target} per ${freq === 'weekly' ? 'week' : 'month'}`}`,
      `Restored ${h.title} to ${h.frequency === 'weekly' || h.frequency === 'monthly' ? `${h.target} per ${h.frequency}` : 'daily'}`,
      () => patchData(store, (p) => ({ ...p, habits: p.habits.map((x) => (x.id === h.id ? prev : x)) }))
    );
  },
  toggle_habit: (ctx) => {
    const { a, store, today, data } = ctx;
    const picked = pick(ctx.name, data.habits, (h) => h.title, a.titleMatch, 'habit');
    if ('failure' in picked) return picked.failure;
    const h = picked.item;
    // The parameter is required; when a model forgets it the useful reading is "mark it done".
    const done = bool(a.completed, true);
    const prev = data.habitLogs[today]?.[h.id] ?? 0;
    store.setHabitValue(today, h.id, done ? (h.type === 'boolean' ? 1 : h.target) : 0);
    return mutate(ctx, `${done ? 'Completed' : 'Unchecked'}: ${h.title}`, `${done ? 'Unchecked' : 'Restored'}: ${h.title}`, () => store.setHabitValue(today, h.id, prev));
  },
  remove_habit: (ctx) => {
    const { a, store } = ctx;
    const picked = pick(ctx.name, ctx.data.habits, (h) => h.title, a.titleMatch, 'habit');
    if ('failure' in picked) return picked.failure;
    const h = picked.item;
    store.deleteHabit(h.id);
    // The store keeps the habit's logs, so re-adding it with the same id restores its whole history.
    return mutate(ctx, `Removed habit: ${h.title}`, `Restored habit: ${h.title}`, () =>
      patchData(store, (prev) => (prev.habits.some((x) => x.id === h.id) ? prev : { ...prev, habits: [...prev.habits, h] }))
    );
  },

  // ---- tasks ----
  add_task: (ctx) => {
    const { a, store, today } = ctx;
    const title = text(a.title, 120);
    if (!title) return invalid(ctx.name, 'What should the task be called?');
    const due = a.dueDate === undefined || a.dueDate === null || a.dueDate === '' ? { key: today, label: 'today' } : resolveDueDate(a.dueDate, today);
    if (!due) return invalid(ctx.name, `I couldn't understand the date "${text(a.dueDate, 40)}" — say "tomorrow", "monday" or YYYY-MM-DD.`);
    store.addTask({ title, priority: (isPriority(a.priority) ? a.priority : 'Medium') as TaskPriority, category: text(a.category, 30) || 'Personal', dueDate: due.key });
    const box = { id: '' };
    readBack(store, (prev) => {
      const t = prev.tasks[0];
      if (t && t.title === title && !t.completed) box.id = t.id;
    });
    return mutate(ctx, `Added task: ${title}${due.key !== today ? ` (due ${due.label})` : ''}`, `Removed task: ${title}`, () => {
      notReadyUnless(box.id);
      store.deleteTask(box.id);
    });
  },
  make_todo_list: (ctx) => {
    const { a, store, today } = ctx;
    const titles = (Array.isArray(a.items) ? a.items : []).map((t) => text(t, 120)).filter(Boolean).slice(0, 12);
    if (!titles.length) return invalid(ctx.name, 'Nothing to add — the list looked empty.');
    const priority = (isPriority(a.priority) ? a.priority : 'Medium') as TaskPriority;
    const due = a.dueDate === undefined || a.dueDate === null || a.dueDate === '' ? { key: today, label: 'today' } : resolveDueDate(a.dueDate, today);
    if (!due) return invalid(ctx.name, `I couldn't understand the date "${text(a.dueDate, 40)}" — say "tomorrow", "monday" or YYYY-MM-DD.`);
    for (const title of titles) store.addTask({ title, priority, category: 'Personal', dueDate: due.key });
    const box = { ids: [] as string[] };
    readBack(store, (prev) => {
      const wanted = new Set(titles);
      box.ids = prev.tasks.slice(0, titles.length).filter((t) => wanted.has(t.title) && !t.completed).map((t) => t.id);
    });
    return mutate(ctx, `Added ${titles.length} tasks to the to-do list${due.key !== today ? ` (due ${due.label})` : ''}`, `Removed ${titles.length} tasks`, () => {
      notReadyUnless(box.ids.join(','));
      patchData(store, (prev) => ({ ...prev, tasks: prev.tasks.filter((t) => !box.ids.includes(t.id)) }));
    });
  },
  update_task: (ctx) => {
    const { a, store, today } = ctx;
    const picked = pick(ctx.name, ctx.data.tasks, (t) => t.title, a.titleMatch, 'task');
    if ('failure' in picked) return picked.failure;
    const t = picked.item;
    const patch: Partial<Task> = {};
    const changes: string[] = [];
    const newTitle = text(a.newTitle, 120);
    if (newTitle && newTitle !== t.title) {
      patch.title = newTitle;
      changes.push(`title → "${newTitle}"`);
    }
    if (a.priority !== undefined && isPriority(a.priority) && a.priority !== t.priority) {
      patch.priority = a.priority;
      changes.push(`priority → ${a.priority}`);
    }
    if (a.dueDate !== undefined && a.dueDate !== null && a.dueDate !== '') {
      const due = resolveDueDate(a.dueDate, today);
      if (!due) return invalid(ctx.name, `I couldn't understand the date "${text(a.dueDate, 40)}" — say "tomorrow", "monday" or YYYY-MM-DD.`);
      if (due.key !== t.dueDate) {
        patch.dueDate = due.key;
        changes.push(`due ${due.label}`);
      }
    }
    const category = text(a.category, 30);
    if (category && category !== t.category) {
      patch.category = category;
      changes.push(`category → ${category}`);
    }
    if (a.completed !== undefined && a.completed !== null && a.completed !== '') {
      const completed = bool(a.completed, !t.completed);
      if (completed !== t.completed) {
        patch.completed = completed;
        patch.completedAt = completed ? new Date().toISOString() : undefined;
        changes.push(completed ? 'done' : 'reopened');
      }
    }
    if (!changes.length) return invalid(ctx.name, `Nothing to change on "${t.title}" — give a new title, priority, due date, category or completed.`);
    const prev: Task = { ...t };
    patchData(store, (p) => ({ ...p, tasks: p.tasks.map((x) => (x.id === t.id ? { ...x, ...patch } : x)) }));
    return mutate(ctx, `Updated task "${t.title}": ${changes.join(', ')}`, `Restored task "${t.title}"`, () =>
      patchData(store, (p) => ({ ...p, tasks: p.tasks.map((x) => (x.id === t.id ? prev : x)) }))
    );
  },
  complete_task: (ctx) => {
    const { a, data, store } = ctx;
    const open = data.tasks.filter((t) => !t.completed);
    const picked = pick(ctx.name, open, (t) => t.title, a.titleMatch, 'open task');
    if ('failure' in picked) {
      const q = String(a.titleMatch ?? '').trim();
      const doneHits = q ? matchAll(data.tasks.filter((t) => t.completed), (t) => t.title, q) : [];
      if (doneHits.length === 1) return ok(ctx.name, `Already done: ${doneHits[0].title}`);
      return picked.failure;
    }
    if (ctx.batch.completedTasks.has(picked.item.id)) return ok(ctx.name, `Already done: ${picked.item.title}`);
    const t = picked.item;
    ctx.batch.completedTasks.add(t.id);
    store.toggleTask(t.id);
    return mutate(ctx, `Done: ${t.title}`, `Reopened: ${t.title}`, () =>
      patchData(store, (prev) => ({ ...prev, tasks: prev.tasks.map((x) => (x.id === t.id ? { ...x, completed: false, completedAt: undefined } : x)) }))
    );
  },
  remove_task: (ctx) => {
    const { a, store } = ctx;
    const picked = pick(ctx.name, ctx.data.tasks, (t) => t.title, a.titleMatch, 'task');
    if ('failure' in picked) return picked.failure;
    const t = picked.item;
    store.deleteTask(t.id);
    return mutate(ctx, `Removed task: ${t.title}`, `Restored task: ${t.title}`, () =>
      patchData(store, (prev) => (prev.tasks.some((x) => x.id === t.id) ? prev : { ...prev, tasks: [t, ...prev.tasks] }))
    );
  },

  // ---- counters ----
  add_counter: (ctx) => {
    const { a, store } = ctx;
    const title = text(a.title, 80);
    if (!title) return invalid(ctx.name, 'What should the counter be called?');
    store.addCounter({ title, unit: text(a.unit, 20) || (a.type === 'streak' ? 'days' : 'times'), step: Math.max(1, clamp(a.step, 1, 1000, 1)), value: 0, goal: num(a.goal) !== undefined ? clamp(a.goal, 1, 1e9, 10) : undefined, kind: a.type === 'streak' ? 'streak' : 'count' });
    const box = { id: '' };
    readBack(store, (prev) => {
      const c = prev.counters[0];
      if (c && c.title === title) box.id = c.id;
    });
    return mutate(ctx, `Added counter: ${title}`, `Removed counter: ${title}`, () => {
      notReadyUnless(box.id);
      store.deleteCounter(box.id);
    });
  },
  update_counter: (ctx) => {
    const { a, store } = ctx;
    const picked = pick(ctx.name, ctx.data.counters, (c) => c.title, a.titleMatch, 'counter');
    if ('failure' in picked) return picked.failure;
    const c = picked.item;
    const delta = num(a.delta);
    if (delta === undefined) return invalid(ctx.name, `${c.title}: by how much?`);
    const d = clamp(delta, -100000, 100000, 1);
    if (!d) return invalid(ctx.name, `${c.title}: the change must not be zero.`);
    store.stepCounter(c.id, d);
    const prevValue = c.value;
    return mutate(ctx, `${c.title}: ${d > 0 ? `+${d}` : d}`, `Restored ${c.title} to ${prevValue}`, () =>
      patchData(store, (prev) => ({ ...prev, counters: prev.counters.map((x) => (x.id === c.id ? { ...x, value: prevValue } : x)) }))
    );
  },

  // ---- reminders ----
  add_reminder: (ctx) => {
    const { a, store } = ctx;
    const title = text(a.title, 100);
    const time = toHhmm(a.time) || '09:00';
    const catRaw = String(a.category || 'General');
    const cat = (REMINDER_CATEGORIES.has(catRaw as ReminderCategory) ? catRaw : 'General') as ReminderCategory;
    if (!title) return invalid(ctx.name, 'What should the reminder be called?');
    if (ctx.data.reminders.length >= 60) return invalid(ctx.name, 'Reminder limit reached (60) — delete one first.');
    // The store honours a caller-chosen id, which makes the undo exact.
    const id = createId('rem');
    const repeat = weekdayList(a.repeatDays);
    store.addReminder({
      id,
      title,
      category: cat,
      time,
      intervalMinutes: Math.round(clamp(a.intervalMinutes, 0, 720, 0)),
      enabled: true,
      strict: ['Water', 'Breathing', 'Gym', 'Sleep', 'Wake', 'Room', 'Medicine', 'Activity'].includes(cat),
      speakAI: true,
      repeatDays: repeat,
      oneOffDate: isIsoDate(a.oneOffDate) ? String(a.oneOffDate) : undefined,
      dayOfMonth: Math.round(clamp(a.dayOfMonth, 1, 28, 1)),
      frequency: (['weekly', 'monthly', 'once'].includes(String(a.frequency)) ? String(a.frequency) : repeat ? 'weekly' : 'daily') as ReminderFrequency,
      aiNote: text(a.aiNote, 160) || undefined,
      createdByAi: true,
    });
    return mutate(ctx, `Reminder "${title}" at ${time}`, `Removed reminder: ${title}`, () => store.deleteReminder(id));
  },
  update_reminder: (ctx) => {
    const { a, store } = ctx;
    const picked = pick(ctx.name, ctx.data.reminders, (r) => r.title, a.titleMatch, 'reminder');
    if ('failure' in picked) return picked.failure;
    const r = picked.item;
    const patch: Partial<Reminder> = {};
    const changes: string[] = [];
    const newTitle = text(a.newTitle, 100);
    if (newTitle && newTitle !== r.title) {
      patch.title = newTitle;
      changes.push(`title → "${newTitle}"`);
    }
    if (a.time !== undefined && a.time !== null && a.time !== '') {
      const time = toHhmm(a.time);
      if (!time) return invalid(ctx.name, `I couldn't understand the time "${text(a.time, 20)}" — say "7pm" or "19:00".`);
      if (time !== r.time) {
        patch.time = time;
        changes.push(`time → ${time}`);
      }
    }
    if (a.repeatDays !== undefined && a.repeatDays !== null) {
      const days = weekdayList(a.repeatDays);
      if (JSON.stringify(days) !== JSON.stringify(r.repeatDays)) {
        patch.repeatDays = days;
        // The store keeps an already-set frequency, so spell out what the new days mean.
        patch.frequency = days ? 'weekly' : r.oneOffDate ? 'once' : 'daily';
        changes.push(`days → ${daysLabel(days)}`);
      }
    }
    if (a.enabled !== undefined && a.enabled !== null && a.enabled !== '') {
      const enabled = bool(a.enabled, !r.enabled);
      if (enabled !== r.enabled) {
        patch.enabled = enabled;
        changes.push(enabled ? 'on' : 'off');
      }
    }
    if (a.category !== undefined && REMINDER_CATEGORIES.has(String(a.category) as ReminderCategory) && String(a.category) !== r.category) {
      patch.category = String(a.category) as ReminderCategory;
      changes.push(`category → ${patch.category}`);
    }
    if (a.aiNote !== undefined && a.aiNote !== null) {
      const note = text(a.aiNote, 160);
      if (note !== (r.aiNote || '')) {
        patch.aiNote = note || undefined;
        changes.push('coaching note updated');
      }
    }
    if (a.intervalMinutes !== undefined && a.intervalMinutes !== null && a.intervalMinutes !== '') {
      const interval = Math.round(clamp(a.intervalMinutes, 0, 720, 0));
      if (interval !== r.intervalMinutes) {
        patch.intervalMinutes = interval;
        changes.push(interval ? `every ${interval} min` : 'once a day');
      }
    }
    if (!changes.length) return invalid(ctx.name, `Nothing to change on "${r.title}" — give a new title, time, days, on/off, category, note or interval.`);
    const prev = defined<Reminder>({ ...r, repeatDays: r.repeatDays ? [...r.repeatDays] : undefined });
    store.updateReminder(r.id, patch);
    return mutate(ctx, `Updated reminder "${r.title}": ${changes.join(', ')}`, `Restored reminder "${r.title}"`, () =>
      patchData(store, (p) => ({ ...p, reminders: p.reminders.map((x) => (x.id === r.id ? prev : x)) }))
    );
  },
  log_reminder_done: (ctx) => {
    const { a, store, today, data } = ctx;
    const picked = pick(ctx.name, data.reminders, (r) => r.title, a.titleMatch, 'reminder');
    if ('failure' in picked) return picked.failure;
    const r = picked.item;
    const status = String(a.status || '').toLowerCase() === 'skipped' ? 'skipped' : 'done';
    const prev = data.reminderLogs?.[today]?.[r.id];
    store.logReminderOutcome(r.id, status, 'manual');
    return mutate(ctx, `${status === 'done' ? 'Done' : 'Skipped'}: ${r.title}`, `Cleared "${r.title}" for today`, () =>
      patchData(store, (p) => {
        const day = { ...(p.reminderLogs?.[today] || {}) };
        if (prev) day[r.id] = prev;
        else delete day[r.id];
        const reminderLogs = { ...(p.reminderLogs || {}) };
        if (Object.keys(day).length) reminderLogs[today] = day;
        else delete reminderLogs[today];
        return { ...p, reminderLogs };
      })
    );
  },
  remove_reminder: (ctx) => {
    const { a, store } = ctx;
    const picked = pick(ctx.name, ctx.data.reminders, (r) => r.title, a.titleMatch, 'reminder');
    if ('failure' in picked) return picked.failure;
    const r = picked.item;
    store.deleteReminder(r.id);
    return mutate(ctx, `Removed reminder: ${r.title}`, `Restored reminder: ${r.title}`, () => store.addReminder({ ...r }));
  },

  // ---- routines, alarms ----
  build_routine: (ctx) => {
    const { a, store } = ctx;
    const period = String(a.period).toLowerCase().includes('evening') ? 'Evening' : 'Morning';
    const steps = (Array.isArray(a.steps) ? a.steps : [])
      .map((st) => {
        const str = String(st ?? '').trim();
        const m = /^(.*?):\s*(\d{1,2})$/.exec(str);
        return m ? { title: m[1].slice(0, 80), minutes: Math.max(1, Math.min(90, Number(m[2]))) } : { title: str.slice(0, 80), minutes: 5 };
      })
      .filter((st) => st.title)
      .slice(0, 10)
      .map((st, i) => ({ id: `st_${Date.now()}_${i}`, title: st.title, minutes: st.minutes, done: false }));
    if (!steps.length) return invalid(ctx.name, 'No steps were given for the routine.');
    const title = `${period} flow`;
    store.addRoutine({ title, period, steps });
    const box = { id: '' };
    readBack(store, (prev) => {
      const r = prev.routines[prev.routines.length - 1];
      if (r && r.title === title && r.steps.length === steps.length) box.id = r.id;
    });
    return mutate(ctx, `Built a ${period} routine with ${steps.length} steps`, `Removed the ${period.toLowerCase()} routine`, () => {
      notReadyUnless(box.id);
      patchData(store, (prev) => ({ ...prev, routines: prev.routines.filter((r) => r.id !== box.id) }));
    });
  },
  add_routine_step: (ctx) => {
    const { a, store, data } = ctx;
    const period = a.period === 'Evening' ? 'Evening' : 'Morning';
    const title = text(a.title, 100);
    if (!title) return invalid(ctx.name, 'What is the new step?');
    const rtn = data.routines.find((r) => r.period === period) || data.routines[0];
    if (!rtn) return fail(ctx.name, 'not_found', `No routine found matching "${period.toLowerCase()}"`);
    store.addRoutineStep(rtn.id, title, Math.round(clamp(a.minutes, 1, 240, 5)));
    const box = { id: '' };
    readBack(store, (prev) => {
      const r = prev.routines.find((x) => x.id === rtn.id);
      const last = r?.steps[r.steps.length - 1];
      if (last && last.title === title) box.id = last.id;
    });
    return mutate(ctx, `${period} routine + "${title}"`, `Removed "${title}" from the ${period.toLowerCase()} routine`, () => {
      notReadyUnless(box.id);
      store.deleteRoutineStep(rtn.id, box.id);
    });
  },
  add_custom_alarm: (ctx) => {
    const { a, store, data } = ctx;
    const time = toHhmm(a.time);
    if (!time) return invalid(ctx.name, `I couldn't understand the time "${text(a.time, 20)}" — say "6:30am" or "06:30".`);
    const label = text(a.label, 80) || 'Alarm';
    store.addCustomAlarm({ label, time, enabled: true, soundId: data.settings.alarmSoundId, soundName: data.settings.alarmSoundName, boostGain: clamp(a.boostGain, 1, 2.8, 2.4), hardUnlock: a.hardUnlock === undefined ? true : bool(a.hardUnlock, true) });
    const box = { id: '' };
    readBack(store, (prev) => {
      const al = prev.customAlarms?.[prev.customAlarms.length - 1];
      if (al && al.label === label && al.time === time) box.id = al.id;
    });
    return mutate(ctx, `Alarm "${label}" at ${time}`, `Removed alarm "${label}"`, () => {
      notReadyUnless(box.id);
      store.deleteCustomAlarm(box.id);
    });
  },
  set_alarm: (ctx) => {
    const { a, store, data } = ctx;
    const patch: Partial<UserSettings> = {};
    const prev: Partial<UserSettings> = {};
    const changes: string[] = [];
    const t = a.time === undefined ? '' : toHhmm(a.time);
    if (a.time !== undefined && a.time !== null && a.time !== '') {
      if (!t) return invalid(ctx.name, `I couldn't understand the time "${text(a.time, 20)}".`);
      patch.wakeTime = t;
      changes.push(`wake time → ${t}`);
    }
    if (a.enabled !== undefined && a.enabled !== null && a.enabled !== '') {
      patch.alarmEnabled = bool(a.enabled, true);
      changes.push(patch.alarmEnabled ? 'on' : 'off');
    }
    if (a.label !== undefined && a.label !== null && a.label !== '') {
      patch.alarmLabel = text(a.label, 80);
      changes.push(`label → "${patch.alarmLabel}"`);
    }
    if (!changes.length) return invalid(ctx.name, 'Nothing to change — give a time, enabled or label.');
    const before = data.settings as unknown as Record<string, unknown>;
    for (const key of Object.keys(patch)) (prev as unknown as Record<string, unknown>)[key] = before[key];
    store.updateSettings(patch);
    return mutate(ctx, `Wake alarm: ${changes.join(', ')}`, 'Restored the wake alarm', () => store.updateSettings(prev));
  },
  set_bedtime: (ctx) => {
    const { a, store, data } = ctx;
    const t = toHhmm(a.time) || toHhmm(a.bedtime);
    if (!t) return invalid(ctx.name, `I couldn't understand the time "${text(a.time ?? a.bedtime, 20)}" — say "10:30pm" or "22:30".`);
    const prev = data.settings.bedTime;
    store.updateSettings({ bedTime: t });
    return mutate(ctx, `Bedtime → ${t}`, `Bedtime → ${prev}`, () => store.updateSettings({ bedTime: prev }));
  },

  // ---- journal ----
  add_journal: (ctx) => {
    const { a, store, today } = ctx;
    const fields = { win: text(a.win, 500), lesson: text(a.lesson, 500), gratitude: text(a.gratitude, 500), note: text(a.note, 2000) };
    const mood = num(a.mood);
    if (!fields.win && !fields.lesson && !fields.gratitude && !fields.note && mood === undefined) return invalid(ctx.name, 'Nothing to journal — give a win, lesson, gratitude, note or mood.');
    store.addJournalEntry({ date: today, mood: Math.round(clamp(mood, 1, 5, 4)), ...fields });
    const box = { id: '' };
    readBack(store, (prev) => {
      const j = prev.journal[0];
      if (j && j.date === today) box.id = j.id;
    });
    return mutate(ctx, 'Saved journal entry', 'Removed the journal entry', () => {
      notReadyUnless(box.id);
      store.deleteJournalEntry(box.id);
    });
  },
  update_journal: (ctx) => {
    const { a, store, today, data } = ctx;
    const entry = todayJournal(ctx);
    if (!entry) {
      const created = HANDLERS.add_journal(ctx);
      return created.ok ? { ...created, name: ctx.name, label: `No entry yet today — ${created.label.toLowerCase()}` } : { ...created, name: ctx.name };
    }
    const patch: Partial<JournalEntry> = {};
    const changes: string[] = [];
    for (const key of ['win', 'lesson', 'gratitude', 'note'] as const) {
      if (a[key] !== undefined && a[key] !== null && a[key] !== '') {
        const value = text(a[key], key === 'note' ? 2000 : 500);
        if (value !== entry[key]) {
          patch[key] = value;
          changes.push(key);
        }
      }
    }
    const mood = num(a.mood);
    if (mood !== undefined) {
      const value = Math.round(clamp(mood, 1, 5, entry.mood));
      if (value !== entry.mood) {
        patch.mood = value;
        changes.push(`mood → ${value}/5`);
      }
    }
    if (!changes.length) return invalid(ctx.name, "Today's entry already says exactly that — nothing to change.");
    const prev: JournalEntry = { ...entry };
    patchData(store, (p) => ({ ...p, journal: p.journal.map((j) => (j.id === entry.id ? { ...j, ...patch } : j)) }));
    return mutate(ctx, `Updated today's journal: ${changes.join(', ')}`, "Restored today's journal entry", () =>
      patchData(store, (p) => ({ ...p, journal: p.journal.map((j) => (j.id === entry.id ? prev : j)) }))
    );
  },

  // ---- meals (edit) ----
  edit_meal: (ctx) => {
    const { a, store, today, data } = ctx;
    const meals = data.meals.filter((m) => m.date === today);
    if (!meals.length) return fail(ctx.name, 'not_found', 'No meals logged today');
    const q = text(a.mealMatch, 80);
    let meal: MealEntry;
    if (!q) meal = meals[0];
    else {
      const picked = pick(ctx.name, meals, (m) => m.description, q, 'meal');
      if ('failure' in picked) return picked.failure;
      meal = picked.item;
    }
    const patch: Partial<MealEntry> = {};
    const changes: string[] = [];
    const description = text(a.description, 200);
    if (a.description !== undefined && a.description !== null && a.description !== '' && description !== meal.description) {
      patch.description = description;
      changes.push(`description → "${description.slice(0, 40)}"`);
    }
    for (const key of ['calories', 'proteinGrams', 'carbsGrams', 'fatGrams'] as const) {
      const value = num(a[key]);
      if (value !== undefined && value !== meal[key]) {
        patch[key] = round1(clamp(value, 0, key === 'calories' ? 20000 : key === 'proteinGrams' ? 1000 : key === 'carbsGrams' ? 2000 : 500, 0));
        changes.push(`${key === 'calories' ? 'kcal' : key === 'proteinGrams' ? 'protein' : key === 'carbsGrams' ? 'carbs' : 'fat'} → ${patch[key]}`);
      }
    }
    if (a.type !== undefined && MEAL_TYPES.has(String(a.type) as MealType) && String(a.type) !== meal.type) {
      patch.type = String(a.type) as MealType;
      changes.push(`type → ${patch.type}`);
    }
    if (!changes.length) return invalid(ctx.name, `Nothing to change on "${meal.description.slice(0, 40)}" — give a description, calories, macros or type.`);
    const prev: MealEntry = { ...meal };
    patchData(store, (p) => ({ ...p, meals: p.meals.map((m) => (m.id === meal.id ? { ...m, ...patch } : m)) }));
    return mutate(ctx, `Updated ${meal.type}: ${changes.join(', ')}`, 'Restored the meal', () =>
      patchData(store, (p) => ({ ...p, meals: p.meals.map((m) => (m.id === meal.id ? prev : m)) }))
    );
  },

  // ---- goals, measurements, counters ----
  update_goal: (ctx) => {
    const { a, store, data } = ctx;
    const picked = pick(ctx.name, data.goals || [], (g) => g.title, a.goalMatch, 'goal');
    if ('failure' in picked) return picked.failure;
    const g = picked.item;
    const patch: Partial<Goal> = {};
    const changes: string[] = [];
    const title = text(a.title, 120);
    if (title && title !== g.title) {
      patch.title = title;
      changes.push(`title → "${title}"`);
    }
    const target = num(a.target);
    if (target !== undefined && target >= 1 && target !== g.target) {
      patch.target = round1(clamp(target, 1, 1e9, g.target));
      changes.push(`target → ${patch.target} ${g.unit}`);
    }
    const current = num(a.current);
    if (current !== undefined && current >= 0 && current !== g.current) {
      patch.current = round1(clamp(current, 0, patch.target ?? g.target, g.current));
      changes.push(`progress → ${patch.current}/${patch.target ?? g.target}`);
    }
    if (!changes.length) return invalid(ctx.name, `Nothing to change on "${g.title}" — give a title, target or current progress.`);
    const prev: Goal = { ...g, milestones: g.milestones.map((m) => ({ ...m })) };
    if (patch.title === undefined && patch.target === undefined) store.updateGoalProgress(g.id, patch.current ?? g.current);
    else patchData(store, (p) => ({ ...p, goals: p.goals.map((x) => (x.id === g.id ? { ...x, ...patch } : x)) }));
    return mutate(ctx, `Updated goal "${g.title}": ${changes.join(', ')}`, `Restored goal "${g.title}"`, () =>
      patchData(store, (p) => ({ ...p, goals: p.goals.map((x) => (x.id === g.id ? prev : x)) }))
    );
  },
  add_measurement: (ctx) => {
    const { a, store, today } = ctx;
    const weight = num(a.weightKg);
    if (weight === undefined || weight < 20 || weight > 400) return invalid(ctx.name, 'What is your weight (in kg)?');
    store.addMeasurement({ date: today, weightKg: round1(weight), waistCm: num(a.waistCm) !== undefined ? clamp(a.waistCm, 30, 250, NaN) : undefined, chestCm: num(a.chestCm) !== undefined ? clamp(a.chestCm, 30, 250, NaN) : undefined, armsCm: num(a.armsCm) !== undefined ? clamp(a.armsCm, 10, 80, NaN) : undefined });
    const box = { id: '' };
    readBack(store, (prev) => {
      const m = prev.measurements?.[0];
      if (m && m.date === today && m.weightKg === round1(weight)) box.id = m.id;
    });
    return mutate(ctx, `Weight ${round1(weight)}kg`, 'Removed the measurement', () => {
      notReadyUnless(box.id);
      store.deleteMeasurement(box.id);
    });
  },

  // ---- medicines ----
  add_medicine: (ctx) => {
    const { a, store, today } = ctx;
    const name = text(a.name, 80);
    const times = normalizeHhmmList(Array.isArray(a.times) ? a.times.map(String) : []);
    if (!name) return invalid(ctx.name, 'Which medicine?');
    if (!times.length) return invalid(ctx.name, `At what time${/\b\d\b/.test(name) || /twice|two|three|thrice/i.test(name) ? 's' : ''} is ${name} taken? (e.g. ["08:00", "20:00"])`);
    const foodRaw = String(a.foodTiming || 'any');
    const foodTiming: FoodTiming = ['before', 'after', 'with', 'any'].includes(foodRaw) ? (foodRaw as FoodTiming) : 'any';
    const id = store.addMedicine({
      name,
      dose: text(a.dose, 60) || '1 dose',
      purpose: text(a.purpose, 160) || undefined,
      times,
      foodTiming,
      foodOffsetMinutes: Math.round(clamp(a.foodOffsetMinutes, 0, 180, 30)),
      weekdays: weekdayList(a.weekdays),
      startDate: today,
      stock: num(a.stock) !== undefined ? Math.round(clamp(a.stock, 0, 100000, 0)) : undefined,
      stockPerDose: 1,
      notes: text(a.notes, 300) || undefined,
      enabled: true,
    });
    return mutate(ctx, `Medicine "${name}" · ${times.length} dose${times.length > 1 ? 's' : ''}/day, ${foodTiming} food`, `Removed ${name}`, () => store.deleteMedicine(id));
  },
  log_medicine: (ctx) => {
    const { a, store, today, data } = ctx;
    const meds = data.medicines || [];
    const needle = text(a.nameMatch, 80).toLowerCase();
    let med: Medicine | undefined;
    if (!needle) med = meds.find((m) => m.enabled);
    else {
      const picked = pick(ctx.name, meds, (m) => m.name, needle, 'medicine');
      if ('failure' in picked) return picked.failure;
      med = picked.item;
    }
    if (!med) return fail(ctx.name, 'not_found', needle ? `No medicine found matching "${needle}"` : 'No medicines scheduled yet');
    const times = normalizeHhmmList(med.times);
    if (!times.length) return fail(ctx.name, 'invalid', `${med.name} has no dose times`);
    const requested = toHhmm(a.time);
    const date = isIsoDate(a.date) ? String(a.date) : today;
    const logged = data.medicationLogs?.[date] || {};
    const time = (requested && times.includes(requested) ? requested : times.find((t) => !logged[`${med.id}@${t}`])) || times[0];
    const status = String(a.status || '').toLowerCase() === 'skipped' ? 'skipped' : 'taken';
    const key = `${med.id}@${time}`;
    const prevStatus = logged[key];
    const prevStock = med.stock;
    store.logDose(date, med.id, time, status);
    return mutate(ctx, `${med.name} ${time}: ${status}`, `${med.name} ${time}: ${prevStatus || 'not logged'}`, () =>
      patchData(store, (p) => {
        const day = { ...(p.medicationLogs?.[date] || {}) };
        if (prevStatus) day[key] = prevStatus;
        else delete day[key];
        const medicationLogs = { ...(p.medicationLogs || {}) };
        if (Object.keys(day).length) medicationLogs[date] = day;
        else delete medicationLogs[date];
        return { ...p, medicationLogs, medicines: (p.medicines || []).map((m) => (m.id === med.id ? { ...m, stock: prevStock } : m)) };
      })
    );
  },
  update_medicine: (ctx) => {
    const { a, store } = ctx;
    const picked = pick(ctx.name, ctx.data.medicines || [], (m) => m.name, a.nameMatch, 'medicine');
    if ('failure' in picked) return picked.failure;
    const med = picked.item;
    const patch: Partial<Medicine> = {};
    const changes: string[] = [];
    if (Array.isArray(a.times)) {
      const times = normalizeHhmmList(a.times.map(String));
      if (!times.length) return invalid(ctx.name, 'Those dose times did not parse — use 24-hour "HH:MM".');
      if (times.join(',') !== med.times.join(',')) {
        patch.times = times;
        changes.push(`times → ${times.join(', ')}`);
      }
    }
    if (['before', 'after', 'with', 'any'].includes(String(a.foodTiming || '')) && String(a.foodTiming) !== med.foodTiming) {
      patch.foodTiming = a.foodTiming as FoodTiming;
      changes.push(`food rule → ${a.foodTiming}`);
    }
    const stock = num(a.stock);
    if (stock !== undefined && stock !== med.stock) {
      patch.stock = Math.round(clamp(stock, 0, 100000, 0));
      changes.push(`stock → ${patch.stock}`);
    }
    if (a.enabled !== undefined && a.enabled !== null && a.enabled !== '') {
      const enabled = bool(a.enabled, !med.enabled);
      if (enabled !== med.enabled) {
        patch.enabled = enabled;
        changes.push(enabled ? 'on' : 'off');
      }
    }
    if (a.notes !== undefined && a.notes !== null) {
      const notes = text(a.notes, 300);
      if (notes !== (med.notes || '')) {
        patch.notes = notes || undefined;
        changes.push('notes updated');
      }
    }
    if (a.date !== undefined && a.date !== null && a.date !== '') {
      if (!isIsoDate(a.date)) return invalid(ctx.name, `I couldn't understand the end date "${text(a.date, 20)}" — use YYYY-MM-DD.`);
      if (String(a.date) !== med.endDate) {
        patch.endDate = String(a.date);
        changes.push(`ends ${a.date}`);
      }
    }
    if (!changes.length) return invalid(ctx.name, `Nothing to change on ${med.name} — give times, food rule, stock, enabled, notes or an end date.`);
    const prev: Medicine = { ...med, times: [...med.times] };
    store.updateMedicine(med.id, patch);
    return mutate(ctx, `Updated ${med.name}: ${changes.join(', ')}`, `Restored ${med.name}`, () =>
      patchData(store, (p) => ({ ...p, medicines: (p.medicines || []).map((m) => (m.id === med.id ? prev : m)) }))
    );
  },
  remove_medicine: (ctx) => {
    const { a, store } = ctx;
    const picked = pick(ctx.name, ctx.data.medicines || [], (m) => m.name, a.nameMatch, 'medicine');
    if ('failure' in picked) return picked.failure;
    const med = picked.item;
    // Deleting a medicine also deletes the dose reminders the store created for it.
    const reminders = ctx.data.reminders.filter((r) => r.medicineId === med.id);
    store.deleteMedicine(med.id);
    return mutate(ctx, `Removed ${med.name}`, `Restored ${med.name}`, () =>
      patchData(store, (prev) => ({
        ...prev,
        medicines: (prev.medicines || []).some((m) => m.id === med.id) ? prev.medicines : [med, ...(prev.medicines || [])],
        reminders: [...prev.reminders, ...reminders.filter((r) => !prev.reminders.some((x) => x.id === r.id))],
      }))
    );
  },

  // ---- activity, check-ins, music, scripts ----
  log_activity: (ctx) => {
    const { a, store, today } = ctx;
    const activity = text(a.activity, 200);
    if (!activity) return invalid(ctx.name, 'What are you doing right now?');
    const now = new Date();
    const v = String(a.verdict || '');
    const id = store.addActivitySample({ at: now.toISOString(), date: today, hour: now.getHours(), activity, verdict: (['good', 'neutral', 'bad', 'unclear'].includes(v) ? v : 'neutral') as ActivityVerdict, note: text(a.note, 300) || undefined, source: 'user' });
    return mutate(ctx, `Logged: ${activity.slice(0, 40)}`, 'Removed the activity log', () => store.deleteActivitySample(id));
  },
  ask_check_in: (ctx) => {
    const prompt = text(ctx.a.prompt, 200);
    emit('openCheckIn', { prompt: prompt || undefined });
    return ok(ctx.name, 'Asked: what are you doing right now?');
  },
  play_music: (ctx) => {
    const { a, data } = ctx;
    const scopeRaw = String(a.scope || '');
    const procRaw = String(a.procedural || '');
    const scope = (['workout', 'cardio', 'yoga', 'meditation', 'focus', 'sleep', 'general'] as const).find((s) => s === scopeRaw);
    const procedural = (Object.keys(PROCEDURAL_META) as ProceduralKind[]).find((k) => k === procRaw || PROCEDURAL_META[k].label.toLowerCase() === procRaw.toLowerCase());
    const label = playByRequest({ scope, trackName: text(a.trackName, 80), procedural }, data.musicTracks);
    emit('musicChanged', {});
    return label.startsWith('No music found') ? fail(ctx.name, 'not_found', label) : ok(ctx.name, label);
  },
  stop_music: (ctx) => {
    stopMusic();
    emit('musicChanged', {});
    return ok(ctx.name, 'Music stopped');
  },
  next_music: (ctx) => {
    const st = getMusicState();
    if (st.source === 'none') return ok(ctx.name, 'Nothing is playing yet — tell me what to play (play_music or search_music).');
    if (st.source === 'track' && st.queue.length > 1) {
      musicNext();
      emit('musicChanged', {});
      const upcoming = st.queue[(st.queueIndex + 1) % st.queue.length];
      return ok(ctx.name, `Next track: ${upcoming?.name || 'the next one in the queue'}`);
    }
    // A station (or a single track): move to the next station of the same section.
    const stations = [...proceduralForScope(st.scope), ...proceduralForScope('general')];
    if (!stations.length) return ok(ctx.name, 'There is nothing else in this section — upload more tracks in Music.');
    const i = st.kind ? stations.indexOf(st.kind) : -1;
    const kind = stations[(i + 1) % stations.length];
    playProcedural(kind);
    emit('musicChanged', {});
    return ok(ctx.name, `Playing ${PROCEDURAL_META[kind].label}`);
  },
  previous_music: (ctx) => {
    const st = getMusicState();
    if (st.source === 'none') return ok(ctx.name, 'Nothing is playing yet.');
    if (st.source === 'track' && st.queue.length > 1) {
      musicPrevious();
      emit('musicChanged', {});
      const back = st.queue[(st.queueIndex - 1 + st.queue.length) % st.queue.length];
      return ok(ctx.name, `Back to ${back?.name || 'the previous track'}`);
    }
    const stations = [...proceduralForScope(st.scope), ...proceduralForScope('general')];
    if (!stations.length) return ok(ctx.name, 'There is nothing before this in the section.');
    const i = st.kind ? stations.indexOf(st.kind) : 0;
    const kind = stations[(i - 1 + stations.length) % stations.length];
    playProcedural(kind);
    emit('musicChanged', {});
    return ok(ctx.name, `Playing ${PROCEDURAL_META[kind].label}`);
  },
  search_music: (ctx) => {
    const { a, data } = ctx;
    const query = text(a.query, 80);
    if (!query) return invalid(ctx.name, 'Tell me what to play — a name, a mood or a section.');
    const found = searchMusic(query, data.musicTracks);
    if (!found) return fail(ctx.name, 'not_found', `Nothing matches "${query}". Try a station (epic, cardio, yoga, calm, motivation, focus, sleep) or upload the track in Music.`);
    const label = playByRequest(found.opts, data.musicTracks);
    emit('musicChanged', {});
    return label.startsWith('No music found') ? fail(ctx.name, 'not_found', label) : ok(ctx.name, `${label} (matched "${query}")`);
  },
  save_script: (ctx) => {
    const { a, store } = ctx;
    const title = text(a.title, 100) || 'Coach Script';
    const sections = Array.isArray(a.sections)
      ? (a.sections as Array<{ label?: string; text?: string }>).map((s) => ({ label: text(s?.label, 60), text: text(s?.text, 1500), pauseAfterSec: 2 })).filter((s) => s.text)
      : [];
    const body = text(a.text, 12000) || sections.map((s) => s.text).join('\n\n');
    if (!body) return invalid(ctx.name, 'The script is empty — give the text to save.');
    const kindRaw = String(a.kind || 'motivation') as ScriptKind;
    const id = store.addScript({ title, kind: SCRIPT_KINDS.has(kindRaw) ? kindRaw : 'custom', text: body, sections: sections.length ? sections : undefined, voiceStyle: text(a.voiceStyle, 80) || undefined, durationMin: Math.max(1, Math.round(body.split(/\s+/).length / 140)), source: 'ai' });
    return mutate(ctx, `Saved script "${title}"`, `Removed script "${title}"`, () => store.deleteScript(id));
  },
  speak_text: (ctx) => {
    const { a } = ctx;
    const body = text(a.text, 400);
    if (!body) return invalid(ctx.name, 'There is nothing to say — give the line.');
    emit('speakNow', { text: body, style: text(a.style, 20) });
    return ok(ctx.name, 'Coach speaking now');
  },
  play_script: (ctx) => {
    const { a, data } = ctx;
    const scripts = data.scripts || [];
    const q = text(a.titleMatch, 80);
    let script = scripts[0];
    if (q) {
      const picked = pick(ctx.name, scripts, (s) => s.title, q, 'script');
      if ('failure' in picked) return picked.failure;
      script = picked.item;
    }
    if (!script) return fail(ctx.name, 'not_found', q ? `No script found matching "${q}"` : 'No saved scripts yet');
    emit('playScript', { scriptId: script.id });
    return ok(ctx.name, `Playing "${script.title}"`);
  },

  // ---- studios & navigation ----
  start_workout: (ctx) => {
    const { a } = ctx;
    const needle = text(a.exercise, 60).toLowerCase();
    const sets = num(a.sets) !== undefined ? Math.round(clamp(a.sets, 1, 10, 3)) : undefined;
    const reps = num(a.reps) !== undefined ? Math.round(clamp(a.reps, 1, 500, 15)) : undefined;
    emit('navigate', { tab: 'gym' });
    // The exercise catalogue is a lazy chunk so the agent module stays small.
    void import('../data/exercises').then(({ EXERCISES }) => {
      const ex = needle ? EXERCISES.find((e) => e.id.replace(/_/g, ' ').includes(needle) || e.name.toLowerCase().includes(needle) || needle.includes(e.name.toLowerCase())) : undefined;
      emit('gymLaunch', { exerciseId: ex?.id || null, sets, reps });
    });
    return ok(ctx.name, `Opened workout${needle ? `: ${needle}` : ''}`);
  },
  start_breathing: (ctx) => {
    const { a } = ctx;
    const needle = text(a.pattern, 40).toLowerCase();
    const hit = needle ? BREATHING_PATTERNS.find((p) => p.re.test(needle)) : undefined;
    emit('breathingLaunch', { patternIdx: hit ? hit.idx : 0, cycles: num(a.cycles) !== undefined ? Math.round(clamp(a.cycles, 1, 30, 6)) : undefined });
    emit('navigate', { tab: 'breathing' });
    return ok(ctx.name, 'Opened breathing');
  },
  start_focus: (ctx) => {
    const { a } = ctx;
    const minutes = Math.round(clamp(a.minutes, 5, 180, 25));
    focusActions.startCustom(minutes, text(a.taskTitle, 120));
    return ok(ctx.name, `Focus timer: ${minutes}m`);
  },
  start_nap: (ctx) => {
    const minutes = Number(ctx.a.minutes) === 90 ? 90 : 20;
    emit('navigate', { tab: 'timers' });
    emit('napLaunch', { minutes });
    return ok(ctx.name, `Nap timer: ${minutes}m`);
  },
  navigate_tab: (ctx) => {
    const raw = String(ctx.a.tab || '').trim();
    const target = resolvePage(raw);
    if (!target) return invalid(ctx.name, `Unknown page "${text(ctx.a.tab, 30)}". Try: ${[...VALID_TABS].join(', ')}.`);
    emit('navigate', { tab: target });
    return ok(ctx.name, `Opened ${PAGE_NAMES[target]}`);
  },
  navigate_to: (ctx) => {
    const raw = text(ctx.a.page, 60);
    const target = resolvePage(raw);
    if (!target) return fail(ctx.name, 'not_found', `Unknown page "${raw}". Try: ${[...VALID_TABS].join(', ')}.`);
    emit('navigate', { tab: target });
    return ok(ctx.name, `Opened ${PAGE_NAMES[target]}`);
  },
  open_modal: (ctx) => {
    const modal = text(ctx.a.modal, 20).toLowerCase();
    if (modal === 'checkin') {
      emit('openCheckIn', { prompt: text(ctx.a.prompt, 200) || undefined });
      return ok(ctx.name, 'Opened the check-in');
    }
    if (modal === 'panic') {
      emit('openPanic', {});
      return ok(ctx.name, 'Opened 90s Panic Reset');
    }
    if (modal === 'alarm_test') {
      emit('alarmTest', {});
      return ok(ctx.name, 'Testing the wake alarm');
    }
    return invalid(ctx.name, `Unknown dialog "${text(ctx.a.modal, 20)}". Try: checkin, panic, alarm_test.`);
  },
  open_panic_reset: (ctx) => {
    emit('openPanic', {});
    return ok(ctx.name, 'Opened 90s Panic Reset');
  },
  log_bed_escape: (ctx) => {
    const action = String(ctx.a.action || 'open_mission');
    if (action === 'out_of_bed') {
      ctx.store.recordBedEscape(ctx.today);
      return ok(ctx.name, 'Marked OUT of bed (+1 win)');
    }
    if (action === 'in_bed') {
      ctx.store.setBedStatus(true);
      return ok(ctx.name, 'Marked IN bed');
    }
    emit('openBedEscape', {});
    return ok(ctx.name, 'Launched 60s Bed Escape');
  },

  // ---- settings ----
  set_goal: (ctx) => {
    const { a, store, data } = ctx;
    const key = String(a.goal || '');
    const setting = GOAL_SETTINGS[key];
    const value = num(a.value);
    if (!setting) return invalid(ctx.name, `Unknown goal "${text(a.goal, 30)}". Try: ${Object.keys(GOAL_SETTINGS).join(', ')}.`);
    if (value === undefined) return invalid(ctx.name, `${key}: what value?`);
    const prev = data.settings[setting];
    store.updateSettings({ [setting]: value } as Partial<UserSettings>);
    return mutate(ctx, `${key} goal → ${value}`, `${key} goal → ${prev}`, () => store.updateSettings({ [setting]: prev } as Partial<UserSettings>));
  },
  set_place: (ctx) => {
    const place = String(ctx.a.place || '');
    if (!(PLACES as readonly string[]).includes(place)) return invalid(ctx.name, `Unknown place "${text(ctx.a.place, 20)}". Try: ${PLACES.join(', ')}.`);
    const prev = ctx.data.settings.placeMode || 'Home';
    ctx.store.updateSettings({ placeMode: place as (typeof PLACES)[number] });
    return mutate(ctx, `Place → ${place}`, `Place → ${prev}`, () => ctx.store.updateSettings({ placeMode: prev as UserSettings['placeMode'] }));
  },
  set_strictness: (ctx) => {
    const level = String(ctx.a.level || '') as Strictness;
    if (!STRICTNESS_LEVELS.includes(level)) return invalid(ctx.name, `Unknown strictness "${text(ctx.a.level, 20)}". Try: relaxed, normal, hard, extreme.`);
    const prev = ctx.data.settings.strictness || 'normal';
    ctx.store.updateSettings({ strictness: level });
    return mutate(ctx, `Strictness: ${level}`, `Strictness: ${prev}`, () => ctx.store.updateSettings({ strictness: prev }));
  },
  set_fasting: (ctx) => {
    const { a, store, data } = ctx;
    const start = toHhmm(a.start);
    const end = toHhmm(a.end);
    if (!start || !end) return invalid(ctx.name, 'Set the eating window with a start and an end time, e.g. 12:00 and 20:00.');
    const prev: FastingState = { ...(data.fasting || { enabled: false, windowStart: '12:00', windowEnd: '20:00', targetHours: 16 }) };
    store.setFasting({ enabled: true, windowStart: start, windowEnd: end, targetHours: Math.round(clamp(a.targetHours, 12, 36, 16)) });
    return mutate(ctx, `Eating window ${start}–${end}`, 'Restored the eating window', () => store.setFasting(prev));
  },
  set_nudge_cadence: (ctx) => {
    const raw = Math.round(Number(ctx.a.nudgeMinutes));
    const minutes = [0, 60, 120, 180].includes(raw) ? raw : 0;
    const prev = ctx.data.settings.nudgeEveryMinutes ?? 0;
    ctx.store.updateSettings({ nudgeEveryMinutes: minutes });
    return mutate(ctx, minutes ? `Nudges every ${minutes}m` : 'Nudges off', `Nudges every ${prev}m`, () => ctx.store.updateSettings({ nudgeEveryMinutes: prev }));
  },
  set_app_limit: (ctx) => {
    const { a, store, data } = ctx;
    const app = text(a.appName, 60);
    if (!app) return invalid(ctx.name, 'Which app?');
    const minutes = Math.round(clamp(a.minutesPerDay, 1, 1440, 30));
    const prev = { ...(data.settings.phoneRealityPerAppLimits || {}) };
    store.updateSettings({ phoneRealityPerAppLimits: { ...prev, [app]: minutes } });
    return mutate(ctx, `${app} limit: ${minutes}m/day`, `Removed the ${app} limit`, () => store.updateSettings({ phoneRealityPerAppLimits: prev }));
  },
  log_app_usage: (ctx) => {
    const { a, store, today, data } = ctx;
    const app = text(a.appName, 60);
    const minutes = num(a.minutes);
    if (!app) return invalid(ctx.name, 'Which app?');
    if (minutes === undefined || minutes <= 0) return invalid(ctx.name, `${app}: how many minutes?`);
    const prev = data.appUsage?.[today]?.[app];
    store.logAppUsage(today, app, clamp(minutes, 1, 1440, 0));
    return mutate(ctx, `${app}: +${Math.round(minutes)}m`, `Restored ${app} usage`, () =>
      patchData(store, (p) => {
        const day = { ...(p.appUsage?.[today] || {}) };
        if (prev !== undefined) day[app] = prev;
        else delete day[app];
        const appUsage = { ...(p.appUsage || {}) };
        if (Object.keys(day).length) appUsage[today] = day;
        else delete appUsage[today];
        return { ...p, appUsage };
      })
    );
  },

  // ---- discipline ----
  lock_morning_contract: (ctx) => {
    const { a, store, today, data } = ctx;
    const wins = (Array.isArray(a.wins) ? a.wins : []).map((w) => text(w, 120)).filter(Boolean);
    if (!wins.length) return invalid(ctx.name, 'Nothing to lock — give up to 3 Must-Wins.');
    const prev = data.contracts?.[today];
    store.saveMorningContract(today, wins.slice(0, 3), true);
    return mutate(ctx, `Locked ${Math.min(3, wins.length)} Must-Wins`, 'Restored the morning contract', () =>
      patchData(store, (p) => {
        const contracts = { ...(p.contracts || {}) };
        if (prev) contracts[today] = prev;
        else delete contracts[today];
        return { ...p, contracts };
      })
    );
  },
  add_stake: (ctx) => {
    const { a, store } = ctx;
    const rule = text(a.rule, 160);
    const penalty = text(a.penalty, 160);
    if (!rule) return invalid(ctx.name, 'What is the rule?');
    if (!penalty) return invalid(ctx.name, `What happens if "${rule}" is broken?`);
    const id = store.addStake(rule, penalty, (STAKE_CATEGORIES.includes(a.category as Stake['category']) ? a.category : 'Habit') as Stake['category']);
    return mutate(ctx, `Stake: ${rule}`, `Removed stake: ${rule}`, () => store.deleteStake(id));
  },
  remove_stake: (ctx) => {
    const { a, store } = ctx;
    const picked = pick(ctx.name, ctx.data.stakes || [], (s) => s.rule, a.match, 'stake');
    if ('failure' in picked) return picked.failure;
    const s = picked.item;
    store.deleteStake(s.id);
    // Stake logs are keyed by stake id, so the same id must come back.
    return mutate(ctx, `Removed stake: ${s.rule}`, `Restored stake: ${s.rule}`, () =>
      patchData(store, (prev) => (prev.stakes?.some((x) => x.id === s.id) ? prev : { ...prev, stakes: [s, ...(prev.stakes || [])] }))
    );
  },
  log_stake: (ctx) => {
    const { a, store, today, data } = ctx;
    const picked = pick(ctx.name, data.stakes || [], (s) => s.rule, a.match, 'stake');
    if ('failure' in picked) return picked.failure;
    const s = picked.item;
    const broke = String(a.result || '').toLowerCase() === 'broke';
    const prevVerdict = data.stakeLogs?.[today]?.[s.id];
    const prevMisses = s.misses;
    store.setStakeVerdict(s.id, broke ? 'broke' : 'kept');
    return mutate(ctx, `${broke ? 'Broke' : 'Kept'}: ${s.rule}`, `Cleared "${s.rule}" for today`, () =>
      patchData(store, (p) => {
        const day = { ...(p.stakeLogs?.[today] || {}) };
        if (prevVerdict) day[s.id] = prevVerdict;
        else delete day[s.id];
        const stakeLogs = { ...(p.stakeLogs || {}) };
        if (Object.keys(day).length) stakeLogs[today] = day;
        else delete stakeLogs[today];
        return { ...p, stakeLogs, stakes: (p.stakes || []).map((x) => (x.id === s.id ? { ...x, misses: prevMisses } : x)) };
      })
    );
  },
  add_reward: (ctx) => {
    const { a, store } = ctx;
    const title = text(a.title, 120);
    if (!title) return invalid(ctx.name, 'What is the reward?');
    const type = (REWARD_TYPES.includes(a.requirementType as RewardRequirement) ? a.requirementType : 'streak') as RewardRequirement;
    const id = store.addReward(title, type, clamp(a.requirementValue, 1, 3650, 7), text(a.subject, 120));
    return mutate(ctx, `Reward: ${title}`, `Removed reward: ${title}`, () => store.deleteReward(id));
  },
  claim_reward: (ctx) => {
    const { a, data, store } = ctx;
    const unclaimed = (data.rewards || []).filter((r) => !r.claimed);
    const picked = pick(ctx.name, unclaimed, (r) => r.title, a.titleMatch, 'unclaimed reward');
    if ('failure' in picked) {
      const q = String(a.titleMatch ?? '').trim();
      const claimed = q ? matchAll((data.rewards || []).filter((r) => r.claimed), (r) => r.title, q) : [];
      if (claimed.length === 1) return ok(ctx.name, `Already claimed: ${claimed[0].title}`);
      return picked.failure;
    }
    const r = picked.item;
    store.claimReward(r.id);
    return mutate(ctx, `Claimed: ${r.title}`, `Unclaimed: ${r.title}`, () =>
      patchData(store, (prev) => ({ ...prev, rewards: (prev.rewards || []).map((x) => (x.id === r.id ? { ...x, claimed: false, claimedAt: undefined } : x)) }))
    );
  },
  remember_fact: (ctx) => {
    const { a, store, data } = ctx;
    const fact = text(a.fact, 200);
    if (fact.length < 4) return invalid(ctx.name, 'What should I remember?');
    const prevMemory = data.agentMemory || [];
    store.rememberFact(fact, (MEMORY_CATEGORIES.includes(a.category as AgentMemoryCategory) ? a.category : 'other') as AgentMemoryCategory, 'ai', 60);
    return mutate(ctx, 'Remembered for next time', 'Forgotten again', () => patchData(store, (p) => ({ ...p, agentMemory: prevMemory })));
  },
  forget_fact: (ctx) => {
    const { a, store, data } = ctx;
    const q = text(a.factMatch, 200);
    if (q.length < 3) return invalid(ctx.name, 'Which fact should I forget?');
    // A tiny query ("a", "to") would wipe the whole memory — require a real phrase.
    const memory = data.agentMemory || [];
    const hits = memory.filter((e) => e.id === q || e.fact.toLowerCase().includes(q.toLowerCase()));
    if (!hits.length) return fail(ctx.name, 'not_found', `No remembered fact found matching "${q}"`);
    if (hits.length > 1) return fail(ctx.name, 'ambiguous', `Which one did you mean: ${hits.slice(0, 6).map((e) => e.fact).join(', ')}?`, { candidates: hits.slice(0, 8).map((e) => e.fact) });
    store.forgetFact(hits[0].id);
    return mutate(ctx, 'Forgotten a fact', 'Restored the fact', () => patchData(store, (p) => { const memory = p.agentMemory || []; return { ...p, agentMemory: memory.some((e) => e.id === hits[0].id) ? memory : [...memory, hits[0]] }; }));
  },

  // ---- quit track & boosters ----
  log_quit_craving: (ctx) => {
    const { a, store, data } = ctx;
    const picked = pick(ctx.name, data.quitHabits || [], (h) => `${h.title} ${h.category}`, a.habitMatch, 'quit habit');
    if ('failure' in picked) return picked.failure;
    const q = picked.item;
    if (String(a.outcome || '').toLowerCase() === 'reset') {
      store.resetQuitHabit(q.id);
      return mutate(ctx, `Reset clock: ${q.title}`, `Restored the ${q.title} clock`, () => store.updateQuitHabit(q.id, { startedAt: q.startedAt, resets: q.resets }));
    }
    store.recordCravingDefeated(q.id);
    return mutate(ctx, `Urge beaten: ${q.title} (+1)`, `Removed the ${q.title} urge log`, () =>
      patchData(store, (prev) => ({ ...prev, quitHabits: (prev.quitHabits || []).map((h) => (h.id === q.id ? { ...h, cravingsDefeated: q.cravingsDefeated } : h)) }))
    );
  },
  set_quit_plan: (ctx) => {
    const { a, store } = ctx;
    const picked = pick(ctx.name, ctx.data.quitHabits || [], (h) => `${h.title} ${h.category}`, a.habitMatch, 'quit habit');
    if ('failure' in picked) return picked.failure;
    const q = picked.item;
    const plan: Parameters<StoreApi['setQuitPlan']>[1] = {};
    if (Array.isArray(a.protocol)) {
      const steps = a.protocol.map((s) => text(s, 160)).filter(Boolean).slice(0, 8);
      if (!steps.length) return invalid(ctx.name, 'The urge protocol was empty.');
      plan.protocol = steps;
    }
    if (a.commitment !== undefined && a.commitment !== null && a.commitment !== '') {
      plan.commitment = text(a.commitment, 240);
    }
    if (a.recoveryPlan !== undefined && a.recoveryPlan !== null && a.recoveryPlan !== '') {
      plan.recoveryPlan = text(a.recoveryPlan, 400);
    }
    if (a.dailyLimitMinutes !== undefined && a.dailyLimitMinutes !== null && a.dailyLimitMinutes !== '') {
      plan.dailyLimitMinutes = Math.round(clamp(a.dailyLimitMinutes, 0, 1440, 0));
    }
    if (!Object.keys(plan).length) return invalid(ctx.name, `Nothing to change on ${q.title} — give protocol steps, a commitment, a recovery plan or a daily limit.`);
    const prev = defined<QuitHabit>({ ...q, protocol: q.protocol ? [...q.protocol] : undefined });
    store.setQuitPlan(q.id, plan);
    return mutate(ctx, `Quit plan for ${q.title}`, `Restored the ${q.title} plan`, () =>
      patchData(store, (p) => ({ ...p, quitHabits: (p.quitHabits || []).map((h) => (h.id === q.id ? prev : h)) }))
    );
  },
  log_booster: (ctx) => {
    const { a, store, today, data } = ctx;
    const picked = pick(ctx.name, data.healthBoosters || [], (b) => b.title, a.titleMatch, 'booster');
    if ('failure' in picked) return picked.failure;
    const b = picked.item;
    const done = bool(a.done, true);
    const prev = Boolean(data.boosterLogs?.[today]?.[b.id]);
    store.toggleBooster(today, b.id, done);
    return mutate(ctx, `${b.title}: ${done ? 'taken' : 'pending'}`, `${b.title}: ${prev ? 'taken' : 'pending'}`, () => store.toggleBooster(today, b.id, prev));
  },

  // ---- challenges ----
  challenge_checkin: (ctx) => {
    const { a, store, today, data } = ctx;
    const active = activeChallenges(data.challenges);
    const q = text(a.challengeMatch, 80);
    let match: Challenge | undefined;
    if (!q) match = active[0];
    else {
      const picked = pick(ctx.name, active, (c) => c.title, q, 'active challenge');
      if ('failure' in picked) return picked.failure;
      match = picked.item;
    }
    if (!match) return fail(ctx.name, 'not_found', q ? `No active challenge found matching "${q}"` : 'No active challenge right now');
    const rest = bool(a.rest, false) && match.mode === 'flexible';
    const before: Challenge = { ...match, log: { ...match.log } };
    if (rest) store.restChallengeDay(match.id, today);
    else store.checkInChallengeDay(match.id, today);
    const p = evaluateChallenge({ ...match, log: { ...match.log, [today]: rest ? 'rest' : 'done' }, status: 'active' }, today);
    return mutate(ctx, `${match.title}: ${rest ? 'rest day' : `day ${p.daysDone} of ${match.days} checked in`}${p.completed ? ' — COMPLETE' : ''}`, `Undid today's ${match.title} check-in`, () =>
      patchData(store, (prev) => ({ ...prev, challenges: (prev.challenges || []).map((c) => (c.id === match.id ? before : c)) }))
    );
  },
  start_challenge: (ctx) => {
    const { a, store, data } = ctx;
    const wanted = text(a.template, 60).toLowerCase();
    const tpl = templateById(wanted) || CHALLENGE_TEMPLATES.find((t) => t.title.toLowerCase().includes(wanted));
    const customTitle = text(a.title, 80);
    if (!tpl && !customTitle) return invalid(ctx.name, `Unknown challenge "${text(a.template, 40)}". Try: ${CHALLENGE_TEMPLATES.map((t) => t.title).join(', ')} — or give a custom title.`);
    if (activeChallenges(data.challenges).length >= MAX_ACTIVE_CHALLENGES) return invalid(ctx.name, `Too many active challenges (max ${MAX_ACTIVE_CHALLENGES}) — finish one first.`);
    let title: string;
    let id: string;
    if (tpl) {
      id = store.startChallenge({ title: tpl.title, days: tpl.days, rules: tpl.rules, mode: tpl.mode, category: tpl.category, templateId: tpl.id });
      title = tpl.title;
    } else {
      id = store.startChallenge({ title: customTitle, days: Math.round(Number(a.days) || 30), rules: text(a.rules, 600).split(/\n|;/).map((x) => x.trim()).filter(Boolean), mode: 'flexible', category: 'custom' });
      title = customTitle;
    }
    return mutate(ctx, `${title} started — timer running`, `Removed challenge ${title}`, () => store.deleteChallenge(id));
  },

  // ---- planning, review, reading ----
  plan_day: (ctx) => {
    emit('openPlanner', {});
    return ok(ctx.name, 'Opening day planner');
  },
  break_down_goal: (ctx) => {
    const { a, data } = ctx;
    const goals = data.goals || [];
    const q = text(a.goalMatch, 80);
    let goal: Goal | undefined;
    if (!q) goal = goals.find((g) => g.current < g.target);
    else {
      const picked = pick(ctx.name, goals, (g) => g.title, q, 'goal');
      if ('failure' in picked) return picked.failure;
      goal = picked.item;
    }
    if (!goal) return fail(ctx.name, 'not_found', q ? `No goal found matching "${q}"` : 'No open goals yet — add a goal first');
    emit('planGoal', { goalId: goal.id });
    return ok(ctx.name, `Breaking down: ${goal.title}`);
  },
  build_workout_plan: (ctx) => {
    const { a } = ctx;
    emit('planWorkout', {
      goal: ['strength', 'fatloss', 'flexibility', 'endurance'].includes(String(a.planGoal)) ? String(a.planGoal) : 'strength',
      level: ['beginner', 'intermediate', 'advanced'].includes(String(a.planLevel)) ? String(a.planLevel) : 'beginner',
    });
    return ok(ctx.name, 'Building a 7-day plan');
  },
  weekly_review: (ctx) => {
    emit('openReview', {});
    return ok(ctx.name, 'Opening weekly review');
  },
  motivate_me: (ctx) => {
    const focus = text(ctx.a.focus, 60) || 'discipline';
    const q = getRandomStoicQuote();
    return ok(ctx.name, `“${q.text}” — ${q.author}. Applied to ${focus} right now.`);
  },
  review_missed: (ctx) => {
    const { a, today, data } = ctx;
    const range = ['week', 'month'].includes(String(a.range)) ? (String(a.range) as 'week' | 'month') : 'today';
    const from = range === 'today' ? today : range === 'week' ? weekStartKey(today) : `${today.slice(0, 7)}-01`;
    const stats = outcomeStats(data.reminderLogs, from, today);
    const missedReminders: string[] = [];
    for (let k = from; k <= today; k = addDays(k, 1)) {
      const day = data.reminderLogs?.[k] || {};
      for (const [id, o] of Object.entries(day)) {
        if (o.status !== 'missed') continue;
        const rem = data.reminders.find((r) => r.id === id);
        if (rem) missedReminders.push(`${rem.title} (${k})`);
      }
    }
    const missedHabits = (data.habits || [])
      .map((h) => ({ h, n: range === 'today' ? (habitMissedPeriods(h, data.habitLogs, today, 1)[0]?.key === addDays(today, -1) && !data.habitLogs[today]?.[h.id] ? 1 : 0) : habitMissedPeriods(h, data.habitLogs, today, 60).filter((p) => p.endKey >= from).length }))
      .filter((x) => x.n > 0)
      .map((x) => `${x.h.title} (${x.n} ${x.h.frequency === 'weekly' ? 'week' : x.h.frequency === 'monthly' ? 'month' : 'day'}${x.n === 1 ? '' : 's'})`);
    const scope = range === 'today' ? 'today' : range === 'week' ? 'this week' : 'this month';
    if (!missedReminders.length && !missedHabits.length) return ok(ctx.name, `Nothing missed ${scope}: ${stats.done} reminder${stats.done === 1 ? '' : 's'} done, 0 missed.`);
    return ok(
      ctx.name,
      `Missed ${scope}: ${missedReminders.length ? `${missedReminders.length} reminder${missedReminders.length === 1 ? '' : 's'} (${missedReminders.slice(0, 4).join('; ')}${missedReminders.length > 4 ? ', …' : ''})` : 'no reminders'}; ${missedHabits.length ? `${missedHabits.length} habit${missedHabits.length === 1 ? '' : 's'} (${missedHabits.slice(0, 4).join('; ')})` : 'no habits'}.`
    );
  },
  get_today_summary: (ctx) => {
    const output = todaySummary(ctx);
    const day = ctx.data.dailyLogs[ctx.today] || emptyDailyMetrics();
    const openTasks = ctx.data.tasks.filter((t) => !t.completed).length;
    const habits = ctx.data.habits || [];
    const doneHabits = habits.filter((h) => isHabitCompleteOn(h, ctx.data.habitLogs, ctx.today)).length;
    return ok(ctx.name, `Today: ${doneHabits}/${habits.length} habits, ${Math.round(day.waterMl)} ml water, ${openTasks} open task${openTasks === 1 ? '' : 's'}`, { output });
  },
  list_tasks: (ctx) => {
    const { a, today, data } = ctx;
    const includeCompleted = bool(a.includeCompleted, false);
    const limit = Math.round(clamp(a.limit, 1, 50, 20));
    const tasks = data.tasks.filter((t) => includeCompleted || !t.completed);
    if (!tasks.length) return ok(ctx.name, includeCompleted ? 'No tasks yet.' : 'No open tasks.', { output: includeCompleted ? 'No tasks yet.' : 'No open tasks.' });
    const priorityOrder: Record<TaskPriority, number> = { High: 0, Medium: 1, Low: 2 };
    const sorted = [...tasks].sort((x, y) => priorityOrder[x.priority] - priorityOrder[y.priority] || x.dueDate.localeCompare(y.dueDate));
    const lines = sorted.slice(0, limit).map((t) => `• ${t.title} — ${t.priority}, due ${dueLabel(t.dueDate, today)}, ${t.completed ? 'done' : 'open'}${t.category && t.category !== 'Personal' ? `, ${t.category}` : ''}`);
    const output = lines.join('\n') + (sorted.length > limit ? `\n… and ${sorted.length - limit} more` : '');
    return ok(ctx.name, `${tasks.length} task${tasks.length === 1 ? '' : 's'}${includeCompleted ? '' : ' open'}`, { output });
  },
  list_habits: (ctx) => {
    const { a, today, data } = ctx;
    const includeDone = bool(a.includeDoneToday, true);
    const habits = (data.habits || []).filter((h) => includeDone || !isHabitCompleteOn(h, data.habitLogs, today));
    if (!habits.length) {
      const empty = includeDone ? 'No habits yet.' : 'Every habit is done for today.';
      return ok(ctx.name, empty, { output: empty });
    }
    const lines = habits.map((h) => {
      const value = data.habitLogs[today]?.[h.id] || 0;
      const freq = h.frequency || 'daily';
      const progress = h.type === 'boolean' ? (value ? 'done' : 'pending') : `${value}/${h.target} ${h.unit}`;
      return `• ${h.title} — ${h.category}, ${progress}${freq !== 'daily' ? ` (${freq})` : ''}`;
    });
    return ok(ctx.name, `${habits.length} habit${habits.length === 1 ? '' : 's'}`, { output: lines.join('\n') });
  },
  list_reminders: (ctx) => {
    const { a, data } = ctx;
    const onlyEnabled = bool(a.onlyEnabled, false);
    const category = text(a.category, 30).toLowerCase();
    const reminders = data.reminders.filter((r) => (!onlyEnabled || r.enabled) && (!category || r.category.toLowerCase() === category));
    if (!reminders.length) {
      const empty = category ? `No ${category} reminders.` : 'No reminders yet.';
      return ok(ctx.name, empty, { output: empty });
    }
    const lines = [...reminders]
      .sort((x, y) => x.time.localeCompare(y.time))
      .map((r) => `• ${r.title} — ${r.time}${r.intervalMinutes > 0 ? ` every ${r.intervalMinutes} min` : ''}, ${daysLabel(r.repeatDays)}, ${r.category}${r.enabled ? '' : ', off'}`);
    return ok(ctx.name, `${reminders.length} reminder${reminders.length === 1 ? '' : 's'}`, { output: lines.join('\n') });
  },

  // ---- shopping ----
  add_shopping: (ctx) => {
    const { a, store, data } = ctx;
    const item = text(a.item, 120);
    if (!item) return invalid(ctx.name, 'What should go on the list?');
    if ((data.shopping || []).some((x) => x.toLowerCase() === item.toLowerCase())) return ok(ctx.name, `Already on the list: ${item}`);
    store.addShoppingItem(item);
    return mutate(ctx, `Shopping: ${item}`, `Removed ${item} from the list`, () => store.removeShoppingItem(item));
  },
  remove_shopping: (ctx) => {
    const { a, store } = ctx;
    const q = text(a.match, 120);
    if (!q) return invalid(ctx.name, 'Which item should come off the list?');
    const hits = matchAll(ctx.data.shopping || [], (x) => x, q);
    if (!hits.length) return fail(ctx.name, 'not_found', `No shopping item found matching "${q}"`);
    if (hits.length > 1 && new Set(hits.map((x) => x.toLowerCase())).size > 1) return fail(ctx.name, 'ambiguous', `Which one did you mean: ${hits.slice(0, 6).join(', ')}?`, { candidates: hits.slice(0, 8) });
    const hit = hits[0];
    store.removeShoppingItem(hit);
    return mutate(ctx, `Removed: ${hit}`, `Restored ${hit} on the list`, () => store.addShoppingItem(hit));
  },

  // ---- v6.1: read everything ----
  list_counters: (ctx) => {
    const counters = ctx.data.counters;
    if (!counters.length) return ok(ctx.name, 'No counters yet.', { output: 'No counters yet. Create one with add_counter.' });
    const output = counters.map((c) => `• ${c.title}: ${c.value} ${c.unit}${c.goal ? ` (goal ${c.goal})` : ''}${c.kind === 'streak' ? ', streak' : `, step ${c.step}`}`).join('\n');
    return ok(ctx.name, `${counters.length} counter${counters.length === 1 ? '' : 's'}`, { output });
  },
  list_goals: (ctx) => {
    const goals = ctx.data.goals || [];
    if (!goals.length) return ok(ctx.name, 'No goals yet.', { output: 'No goals yet. Create one with add_goal.' });
    const lines = goals.map((g) => {
      const ms = g.milestones?.length ? `; milestones: ${g.milestones.map((m) => `${m.done ? '✓' : '○'} ${m.title}`).join(', ')}` : '';
      return `• ${g.title}: ${g.current}/${g.target} ${g.unit}, due ${dueLabel(g.targetDate, ctx.today)}, ${g.category}${ms}`;
    });
    return ok(ctx.name, `${goals.length} goal${goals.length === 1 ? '' : 's'}`, { output: lines.join('\n') });
  },
  list_medicines: (ctx) => {
    const meds = ctx.data.medicines || [];
    if (!meds.length) return ok(ctx.name, 'No medicines yet.', { output: 'No medicines scheduled.' });
    const lines = meds.map((m) => {
      const stock = stockDaysLeft(m);
      return `• ${m.name} (${m.dose}): ${m.times.join(', ')} daily, ${m.foodTiming} food${m.enabled ? '' : ', DISABLED'}${stock !== null ? `, stock ${stock} day${stock === 1 ? '' : 's'} left` : ''}`;
    });
    return ok(ctx.name, `${meds.length} medicine${meds.length === 1 ? '' : 's'}`, { output: lines.join('\n') });
  },
  list_challenges: (ctx) => {
    const all = ctx.data.challenges || [];
    if (!all.length) return ok(ctx.name, 'No challenges yet.', { output: 'No challenges yet. start_challenge begins one today.' });
    const lines = all.map((c) => {
      const p = evaluateChallenge(c, ctx.today);
      const state = c.status === 'active' ? `day ${p.daysDone} of ${c.days} done` : c.status;
      return `• ${c.title}: ${state}${c.status === 'active' ? `, started ${c.startDate}` : ''} (${c.mode})`;
    });
    return ok(ctx.name, `${all.length} challenge${all.length === 1 ? '' : 's'}`, { output: lines.join('\n') });
  },
  list_stakes: (ctx) => {
    const { data, today } = ctx;
    const stakes = data.stakes || [];
    if (!stakes.length) return ok(ctx.name, 'No stakes yet.', { output: 'No commitment stakes. add_stake creates one.' });
    const todayLog = data.stakeLogs?.[today] || {};
    const lines = stakes.map((st) => `• "${st.rule}" → penalty: ${st.penalty}. Today: ${todayLog[st.id] ? todayLog[st.id] : 'not judged yet'}${st.active ? '' : ' (inactive)'}`);
    return ok(ctx.name, `${stakes.length} stake${stakes.length === 1 ? '' : 's'}`, { output: lines.join('\n') });
  },
  list_rewards: (ctx) => {
    const rewards = ctx.data.rewards || [];
    if (!rewards.length) return ok(ctx.name, 'No rewards yet.', { output: 'No rewards set. add_reward creates one.' });
    const lines = rewards.map((r) => `• ${r.title}: needs ${r.requirementValue} ${r.requirementType}${r.subject ? ` (${r.subject})` : ''}${r.claimed ? ' — CLAIMED' : ' — unclaimed'}`);
    return ok(ctx.name, `${rewards.length} reward${rewards.length === 1 ? '' : 's'}`, { output: lines.join('\n') });
  },
  list_books: (ctx) => {
    const books = ctx.data.books || [];
    if (!books.length) return ok(ctx.name, 'No books yet.', { output: 'No books tracked. add_book adds one.' });
    const lines = books.map((b) => `• ${b.title} by ${b.author || 'unknown'}: page ${b.currentPage}/${b.totalPages}${b.completed ? ' — COMPLETED' : b.currentPage > 0 ? '' : ' (not started)'}${b.chapters?.length ? `; chapters: ${b.chapters.map((c) => c.title).join(', ')}` : ''}${b.pages?.length ? `; ${b.pages.length} photographed pages (${b.pages.filter((p) => p.text).length} with text)` : ''}${b.ebook ? `; e-book "${b.ebook.name}"` : ''}`);
    return ok(ctx.name, `${books.length} book${books.length === 1 ? '' : 's'}`, { output: lines.join('\n') });
  },
  list_scripts: (ctx) => {
    const scripts = ctx.data.scripts || [];
    if (!scripts.length) return ok(ctx.name, 'No scripts yet.', { output: 'No saved scripts. save_script writes one for the voice to read.' });
    const lines = scripts.map((x) => `• "${x.title}" (${x.kind}, ~${x.durationMin} min${x.playCount ? `, played ${x.playCount}×` : ''})`);
    return ok(ctx.name, `${scripts.length} script${scripts.length === 1 ? '' : 's'}`, { output: lines.join('\n') });
  },
  list_alarms: (ctx) => {
    const { data } = ctx;
    const wake = `• Wake alarm: ${data.settings.alarmEnabled ? `ON at ${data.settings.wakeTime}` : 'OFF'}${data.settings.alarmLabel ? ` — ${data.settings.alarmLabel}` : ''}`;
    const custom = (data.customAlarms || []).map((x) => `• ${x.label}: ${x.time} (${daysLabel(x.repeatDays)})${x.enabled ? '' : ' — disabled'}`);
    return ok(ctx.name, `${(data.customAlarms || []).length + 1} alarm${custom.length ? 's' : ''}`, { output: [wake, ...custom].join('\n') });
  },
  list_meals: (ctx) => {
    const { a, data } = ctx;
    const date = isIsoDate(a.date) ? String(a.date) : ctx.today;
    const meals = (data.meals || []).filter((m) => m.date === date);
    if (!meals.length) return ok(ctx.name, `No meals logged on ${date}.`, { output: `No meals logged on ${date}.` });
    const cal = meals.reduce((s, m) => s + (m.calories || 0), 0);
    const prot = meals.reduce((s, m) => s + (m.proteinGrams || 0), 0);
    const lines = meals.map((m) => `• ${m.type}: ${m.description}${m.calories ? ` (${m.calories} kcal${m.proteinGrams ? `, ${m.proteinGrams}g protein` : ''})` : ''}`);
    return ok(ctx.name, `${meals.length} meal${meals.length === 1 ? '' : 's'} on ${date}`, { output: `${lines.join('\n')}\nTotal: ${cal} kcal, ${prot}g protein` });
  },
  list_journal: (ctx) => {
    const limit = Math.round(clamp(ctx.a.limit, 1, 20, 5));
    const entries = (ctx.data.journal || []).slice(0, limit);
    if (!entries.length) return ok(ctx.name, 'No journal entries yet.', { output: 'No journal entries yet.' });
    const lines = entries.map((j) => `• ${j.date}${j.mood ? ` (mood ${j.mood}/5)` : ''}${j.win ? ` — win: ${j.win}` : ''}${j.lesson ? `; lesson: ${j.lesson}` : ''}${j.gratitude ? `; grateful: ${j.gratitude}` : ''}`);
    return ok(ctx.name, `${entries.length} journal entr${entries.length === 1 ? 'y' : 'ies'}`, { output: lines.join('\n') });
  },
  list_quit_habits: (ctx) => {
    const quits = ctx.data.quitHabits || [];
    if (!quits.length) return ok(ctx.name, 'No quit clocks yet.', { output: 'No quit clocks. add_quit_habit starts one.' });
    const lines = quits.map((q) => {
      const days = ((Date.now() - new Date(q.startedAt).getTime()) / 86400000).toFixed(1);
      return `• ${q.title}: ${days} days clean, ${q.cravingsDefeated} urges beaten, $${(Number(days) * (q.dailyCost || 0)).toFixed(2)} saved${q.why ? ` — why: ${q.why}` : ''}`;
    });
    return ok(ctx.name, `${quits.length} quit clock${quits.length === 1 ? '' : 's'}`, { output: lines.join('\n') });
  },
  list_shopping: (ctx) => {
    const items = ctx.data.shopping || [];
    if (!items.length) return ok(ctx.name, 'The shopping list is empty.', { output: 'The shopping list is empty.' });
    return ok(ctx.name, `${items.length} item${items.length === 1 ? '' : 's'}`, { output: items.map((x) => `• ${x}`).join('\n') });
  },
  list_music: (ctx) => {
    const tracks = ctx.data.musicTracks || [];
    const lines = tracks.length ? tracks.map((t) => `• "${t.name}" (${t.scope})${t.tags?.length ? ` [${t.tags.join(', ')}]` : ''}`) : ['No uploaded tracks yet.'];
    const byScope: Record<string, string[]> = {};
    (Object.keys(PROCEDURAL_META) as ProceduralKind[]).forEach((k) => (byScope[PROCEDURAL_META[k].scope] ||= []).push(PROCEDURAL_META[k].label));
    lines.push(`Stations always available: ${Object.entries(byScope).map(([scope, names]) => `${scope}: ${names.join(', ')}`).join(' | ')}.`);
    lines.push('Sections are scoped: gym stations in the gym, cardio in cardio, yoga in yoga and breathing. search_music finds a track or station from plain words.');
    return ok(ctx.name, `${tracks.length} track${tracks.length === 1 ? '' : 's'}`, { output: lines.join('\n') });
  },
  list_memory: (ctx) => {
    const mem = ctx.data.agentMemory || [];
    if (!mem.length) return ok(ctx.name, 'Nothing remembered yet.', { output: 'No personal facts remembered yet. remember_fact saves one.' });
    const lines = mem.map((e) => `• [${e.category}] ${e.fact}`);
    return ok(ctx.name, `${mem.length} remembered fact${mem.length === 1 ? '' : 's'}`, { output: lines.join('\n') });
  },
  list_routines: (ctx) => {
    const routines = ctx.data.routines;
    if (!routines.length) return ok(ctx.name, 'No routines yet.', { output: 'No routines. build_routine or add_routine creates one.' });
    const blocks = routines.map((r) => `• ${r.title} (${r.period}):\n${r.steps.map((st) => `   ${st.done ? '✓' : '○'} ${st.title} — ${st.minutes} min`).join('\n')}`);
    return ok(ctx.name, `${routines.length} routine${routines.length === 1 ? '' : 's'}`, { output: blocks.join('\n') });
  },
  get_stats: (ctx) => {
    const { a, data, today } = ctx;
    const range = ['week', 'month'].includes(String(a.range)) ? (String(a.range) as 'week' | 'month') : 'today';
    const n = range === 'today' ? 1 : range === 'week' ? 7 : 30;
    const keys: string[] = [];
    for (let i = n - 1; i >= 0; i--) keys.push(addDays(today, -i));
    const logs = keys.map((k) => data.dailyLogs[k]).filter(Boolean);
    const avg = (sel: (m: DailyMetrics) => number | undefined) => {
      const vals = logs.map(sel).filter((v): v is number => typeof v === 'number' && v > 0);
      return vals.length ? round1(vals.reduce((s, v) => s + v, 0) / vals.length) : 0;
    };
    const sum = (sel: (m: DailyMetrics) => number | undefined) => logs.reduce((s, m) => s + (sel(m) || 0), 0);
    const meals = (data.meals || []).filter((m) => keys.includes(m.date));
    const cal = Math.round(meals.reduce((s, m) => s + (m.calories || 0), 0) / (range === 'today' ? 1 : n));
    const prot = Math.round(meals.reduce((s, m) => s + (m.proteinGrams || 0), 0) / (range === 'today' ? 1 : n));
    let habitPct = 0;
    if (data.habits.length) {
      const done = keys.reduce((acc, k) => acc + data.habits.filter((h) => isHabitCompleteOn(h, data.habitLogs, k)).length, 0);
      habitPct = Math.round((done / (data.habits.length * n)) * 100);
    }
    const stats = outcomeStats(data.reminderLogs, keys[0], today);
    const output = [
      `${range === 'today' ? 'Today' : range === 'week' ? 'Last 7 days' : 'Last 30 days'}:`,
      `Habits completed: ${habitPct}%`,
      `Water: ${range === 'today' ? sum((m) => m.waterMl) + ' ml' : avg((m) => m.waterMl) + ' ml/day avg'}`,
      `Sleep: ${avg((m) => m.sleepHours)}h avg`,
      `Workout: ${Math.round(sum((m) => m.workoutMinutes))} min total`,
      `Focus: ${Math.round(sum((m) => m.focusMinutes))} min total`,
      `Screen time: ${avg((m) => m.screenTimeHours)}h avg`,
      `Calories: ~${cal} kcal/day, protein ~${prot}g/day`,
      `Reminders: ${stats.done} done, ${stats.missed} missed`,
    ].join('\n');
    return ok(ctx.name, `${range} stats`, { output });
  },
  get_streaks: (ctx) => {
    const { data, today } = ctx;
    const lines: string[] = [];
    data.habits.forEach((h) => {
      const st = habitStreak(h, data.habitLogs, today);
      if (st.current > 0 || st.best > 0) lines.push(`• ${h.title}: ${st.current} day${st.current === 1 ? '' : 's'} current (best ${st.best})`);
    });
    (data.quitHabits || []).forEach((q) => {
      const days = ((Date.now() - new Date(q.startedAt).getTime()) / 86400000).toFixed(1);
      lines.push(`• ${q.title}: ${days} days clean (best ${q.bestStreak || 0})`);
    });
    if (data.bedEscape?.bedEscapeStreak) lines.push(`• Bed-escape streak: ${data.bedEscape.bedEscapeStreak} days`);
    activeChallenges(data.challenges).forEach((c) => {
      const p = evaluateChallenge(c, today);
      lines.push(`• ${c.title}: day ${p.daysDone} of ${c.days}`);
    });
    const output = lines.length ? lines.join('\n') : 'No active streaks yet — the first day of everything starts today.';
    return ok(ctx.name, 'live streaks', { output });
  },
  search_app: (ctx) => {
    const q = text(ctx.a.query, 120);
    if (!q) return invalid(ctx.name, 'What should I search for?');
    const { data } = ctx;
    const sections: string[] = [];
    const add = (label: string, hits: string[]) => {
      if (hits.length) sections.push(`${label}: ${hits.slice(0, 6).join(' | ')}${hits.length > 6 ? ` (+${hits.length - 6} more)` : ''}`);
    };
    add('Tasks', matchAll(data.tasks, (t) => t.title, q).map((t) => t.title));
    add('Habits', matchAll(data.habits, (h) => h.title, q).map((h) => h.title));
    add('Reminders', matchAll(data.reminders, (r) => r.title, q).map((r) => r.title));
    add('Medicines', matchAll(data.medicines || [], (m) => m.name, q).map((m) => m.name));
    add('Goals', matchAll(data.goals || [], (g) => g.title, q).map((g) => g.title));
    add('Counters', matchAll(data.counters, (c) => c.title, q).map((c) => c.title));
    add('Scripts', matchAll(data.scripts || [], (x) => x.title, q).map((x) => x.title));
    add('Books', matchAll(data.books || [], (b) => b.title, q).map((b) => b.title));
    add('Challenges', matchAll(data.challenges || [], (c) => c.title, q).map((c) => c.title));
    add('Stakes', matchAll(data.stakes || [], (st) => st.rule, q).map((st) => st.rule));
    add('Memory', matchAll(data.agentMemory || [], (e) => e.fact, q).map((e) => e.fact));
    add('Shopping', matchAll(data.shopping || [], (x) => x, q));
    if (!sections.length) return fail(ctx.name, 'not_found', `Nothing in the app matches "${q}".`);
    return ok(ctx.name, `Found matches for "${q}"`, { output: sections.join('\n') });
  },

  // ---- v6.1: create / edit everything ----
  add_goal: (ctx) => {
    const { a, store, today } = ctx;
    const title = text(a.title, 120);
    const target = num(a.target);
    if (!title) return invalid(ctx.name, 'What is the goal?');
    if (target === undefined || target <= 0) return invalid(ctx.name, `What is the target number for "${title}" (e.g. 10 km, 50 pages)?`);
    const categories: GoalCategory[] = ['Health', 'Career', 'Learning', 'Finance', 'Personal'];
    const category = categories.includes(a.category as GoalCategory) ? (a.category as GoalCategory) : 'Personal';
    const due = resolveDueDate(a.targetDate, today) || { key: addDays(today, 30), label: 'in 30 days' };
    store.addGoal({ title, category, targetDate: due.key, current: Math.max(0, num(a.current) ?? 0), target: Math.max(1, target), unit: text(a.unit, 20) || 'times', milestones: [] });
    const box = { id: '' };
    readBack(store, (prev) => {
      const g = prev.goals[0];
      if (g && g.title === title && !box.id) box.id = g.id;
    });
    return mutate(ctx, `Goal set: ${title} — ${Math.max(0, num(a.current) ?? 0)}/${target} ${text(a.unit, 20) || 'times'}, due ${due.label}`, 'Removed the goal', () => {
      notReadyUnless(box.id);
      store.deleteGoal(box.id);
    });
  },
  remove_goal: (ctx) => {
    const { a, store } = ctx;
    const picked = pick(ctx.name, ctx.data.goals || [], (g) => g.title, a.goalMatch, 'goal');
    if ('failure' in picked) return picked.failure;
    const g = picked.item;
    store.deleteGoal(g.id);
    return mutate(ctx, `Removed goal: ${g.title}`, `Restored goal: ${g.title}`, () => patchData(store, (prev) => (prev.goals.some((x) => x.id === g.id) ? prev : { ...prev, goals: [g, ...prev.goals] })));
  },
  add_milestone: (ctx) => {
    const { a, store } = ctx;
    const picked = pick(ctx.name, ctx.data.goals || [], (g) => g.title, a.goalMatch, 'goal');
    if ('failure' in picked) return picked.failure;
    const title = text(a.title, 120);
    if (!title) return invalid(ctx.name, 'What is the milestone?');
    const goal = picked.item;
    store.addMilestone(goal.id, title);
    const box = { id: '' };
    readBack(store, (prev) => {
      const g = prev.goals.find((x) => x.id === goal.id);
      const m = g?.milestones?.[(g.milestones?.length || 1) - 1];
      if (m && m.title === title) box.id = m.id;
    });
    return mutate(ctx, `Milestone on "${goal.title}": ${title}`, 'Removed the milestone', () => {
      notReadyUnless(box.id);
      patchData(store, (prev) => ({ ...prev, goals: prev.goals.map((g) => (g.id === goal.id ? { ...g, milestones: (g.milestones || []).filter((m) => m.id !== box.id) } : g)) }));
    });
  },
  toggle_milestone: (ctx) => {
    const { a, store } = ctx;
    const picked = pick(ctx.name, ctx.data.goals || [], (g) => g.title, a.goalMatch, 'goal');
    if ('failure' in picked) return picked.failure;
    const goal = picked.item;
    const mp = pick(ctx.name, goal.milestones || [], (m) => m.title, a.milestoneMatch, 'milestone');
    if ('failure' in mp) return mp.failure;
    const m = mp.item;
    const done = bool(a.done, !m.done);
    store.toggleMilestone(goal.id, m.id);
    return mutate(ctx, `${done ? 'Milestone done' : 'Milestone reopened'}: ${m.title}`, `${done ? 'Reopened' : 'Completed'} milestone: ${m.title}`, () => store.toggleMilestone(goal.id, m.id));
  },
  edit_counter: (ctx) => {
    const { a, store } = ctx;
    const picked = pick(ctx.name, ctx.data.counters, (c) => c.title, a.titleMatch, 'counter');
    if ('failure' in picked) return picked.failure;
    const c = picked.item;
    const patch: Partial<typeof c> = {};
    const changes: string[] = [];
    const newTitle = text(a.newTitle, 80);
    if (newTitle && newTitle !== c.title) {
      patch.title = newTitle;
      changes.push(`title → "${newTitle}"`);
    }
    const unit = text(a.unit, 20);
    if (unit && unit !== c.unit) {
      patch.unit = unit;
      changes.push(`unit → ${unit}`);
    }
    const goal = num(a.goal);
    if (goal !== undefined && goal !== c.goal) {
      patch.goal = Math.max(1, Math.round(goal));
      changes.push(`goal → ${Math.max(1, Math.round(goal))}`);
    }
    const step = num(a.step);
    if (step !== undefined && step !== c.step) {
      patch.step = clamp(step, 1, 1000, 1);
      changes.push(`step → ${clamp(step, 1, 1000, 1)}`);
    }
    if (!changes.length) return invalid(ctx.name, `Nothing to change on "${c.title}" — give a new title, unit, goal or step.`);
    const prev = { ...c };
    patchData(store, (p) => ({ ...p, counters: p.counters.map((x) => (x.id === c.id ? { ...x, ...patch } : x)) }));
    return mutate(ctx, `Updated counter: ${changes.join(', ')}`, `Restored counter "${c.title}"`, () => patchData(store, (p) => ({ ...p, counters: p.counters.map((x) => (x.id === c.id ? prev : x)) })));
  },
  add_book: (ctx) => {
    const { a, store } = ctx;
    const title = text(a.title, 120);
    const totalPages = num(a.totalPages);
    if (!title) return invalid(ctx.name, 'What is the book called?');
    if (totalPages === undefined || totalPages < 1) return invalid(ctx.name, `How many pages does "${title}" have?`);
    store.addBook(title, text(a.author, 80) || 'Unknown', Math.round(clamp(totalPages, 1, 20000, 100)));
    const box = { id: '' };
    readBack(store, (prev) => {
      const b = prev.books?.[0];
      if (b && b.title === title) box.id = b.id;
    });
    return mutate(ctx, `Book added: ${title} (${Math.round(clamp(totalPages, 1, 20000, 100))} pages)`, 'Removed the book', () => {
      notReadyUnless(box.id);
      store.deleteBook(box.id);
    });
  },
  update_book: (ctx) => {
    const { a, store, today } = ctx;
    const books = ctx.data.books || [];
    const match = text(a.bookMatch, 80);
    const picked = match ? pick(ctx.name, books, (b) => b.title, match, 'book') : { item: books.find((b) => !b.completed) || books[0] } as Picked<(typeof books)[number]>;
    if ('failure' in picked) return picked.failure;
    if (!picked.item) return fail(ctx.name, 'not_found', 'No books tracked yet — add_book creates one.');
    const b = picked.item;
    const changes: string[] = [];
    const pages = num(a.pagesRead);
    if (pages !== undefined && pages > 0) {
      store.logBookPages(b.id, Math.round(clamp(pages, 1, 500, 1)), today);
      changes.push(`+${Math.round(clamp(pages, 1, 500, 1))} pages`);
    }
    const patch: Partial<typeof b> = {};
    const currentPage = num(a.currentPage);
    if (currentPage !== undefined && currentPage !== b.currentPage) {
      patch.currentPage = Math.round(clamp(currentPage, 0, b.totalPages, 0));
      changes.push(`page ${patch.currentPage}`);
    }
    const completed = a.completed === undefined ? undefined : bool(a.completed, true);
    if (completed !== undefined && completed !== b.completed) {
      patch.completed = completed;
      if (completed) patch.currentPage = b.totalPages;
      changes.push(completed ? 'completed' : 'reopened');
    }
    if (!changes.length) return invalid(ctx.name, `Nothing to change on "${b.title}" — give pagesRead, currentPage or completed.`);
    const prev = { ...b };
    if (Object.keys(patch).length) patchData(store, (p) => ({ ...p, books: (p.books || []).map((x) => (x.id === b.id ? { ...x, ...patch } : x)) }));
    return mutate(ctx, `${b.title}: ${changes.join(', ')}`, `Restored "${b.title}"`, () => patchData(store, (p) => ({ ...p, books: (p.books || []).map((x) => (x.id === b.id ? prev : x)) })));
  },
  remove_book: (ctx) => {
    const { a, store } = ctx;
    const picked = pick(ctx.name, ctx.data.books || [], (b) => b.title, a.bookMatch, 'book');
    if ('failure' in picked) return picked.failure;
    const b = picked.item;
    store.deleteBook(b.id);
    return mutate(ctx, `Removed book: ${b.title}`, `Restored book: ${b.title}`, () => patchData(store, (prev) => (prev.books?.some((x) => x.id === b.id) ? prev : { ...prev, books: [b, ...(prev.books || [])] })));
  },
  add_quit_habit: (ctx) => {
    const { a, store } = ctx;
    const title = text(a.title, 80);
    if (!title) return invalid(ctx.name, 'What habit are you quitting?');
    const categories: Array<QuitHabit['category']> = ['Smoking', 'Nail Biting', 'TV', 'Bad Scroll', 'Substance', 'Other'];
    const category = categories.includes(a.category as QuitHabit['category']) ? (a.category as QuitHabit['category']) : 'Other';
    store.addQuitHabit({ title, category, dailyCost: Math.max(0, num(a.dailyCost) ?? 0), dailyMinutesWasted: 0, why: text(a.why, 300), replacement: text(a.replacement, 200) });
    const box = { id: '' };
    readBack(store, (prev) => {
      const q = prev.quitHabits?.[0];
      if (q && q.title === title) box.id = q.id;
    });
    return mutate(ctx, `Quit clock started: ${title} — day one starts now`, 'Removed the quit clock', () => {
      notReadyUnless(box.id);
      store.deleteQuitHabit(box.id);
    });
  },
  update_quit_habit: (ctx) => {
    const { a, store } = ctx;
    const picked = pick(ctx.name, ctx.data.quitHabits || [], (q) => q.title, a.habitMatch, 'quit habit');
    if ('failure' in picked) return picked.failure;
    const q = picked.item;
    const patch: Partial<QuitHabit> = {};
    const changes: string[] = [];
    const newTitle = text(a.newTitle, 80);
    if (newTitle && newTitle !== q.title) {
      patch.title = newTitle;
      changes.push(`title → "${newTitle}"`);
    }
    const categories: Array<QuitHabit['category']> = ['Smoking', 'Nail Biting', 'TV', 'Bad Scroll', 'Substance', 'Other'];
    if (categories.includes(a.category as QuitHabit['category']) && a.category !== q.category) {
      patch.category = a.category as QuitHabit['category'];
      changes.push(`category → ${a.category}`);
    }
    const cost = num(a.dailyCost);
    if (cost !== undefined && cost !== q.dailyCost) {
      patch.dailyCost = Math.max(0, round1(cost));
      changes.push(`saves $${Math.max(0, round1(cost))}/day`);
    }
    const why = text(a.why, 300);
    if (why && why !== q.why) {
      patch.why = why;
      changes.push('new why');
    }
    const replacement = text(a.replacement, 200);
    if (replacement && replacement !== q.replacement) {
      patch.replacement = replacement;
      changes.push('new replacement behavior');
    }
    if (!changes.length) return invalid(ctx.name, `Nothing to change on "${q.title}" — give a new title, category, daily cost, why or replacement.`);
    const prev = { ...q };
    store.updateQuitHabit(q.id, patch);
    return mutate(ctx, `Updated "${q.title}": ${changes.join(', ')}`, `Restored "${q.title}"`, () => store.updateQuitHabit(q.id, prev));
  },
  remove_quit_habit: (ctx) => {
    const { a, store } = ctx;
    const picked = pick(ctx.name, ctx.data.quitHabits || [], (q) => q.title, a.habitMatch, 'quit habit');
    if ('failure' in picked) return picked.failure;
    const q = picked.item;
    store.deleteQuitHabit(q.id);
    return mutate(ctx, `Removed quit clock: ${q.title}`, `Restored quit clock: ${q.title}`, () => patchData(store, (prev) => (prev.quitHabits?.some((x) => x.id === q.id) ? prev : { ...prev, quitHabits: [q, ...(prev.quitHabits || [])] })));
  },
  update_custom_alarm: (ctx) => {
    const { a, store } = ctx;
    const picked = pick(ctx.name, ctx.data.customAlarms || [], (x) => x.label, a.labelMatch, 'alarm');
    if ('failure' in picked) return picked.failure;
    const alm = picked.item;
    const patch: Partial<CustomAlarm> = {};
    const changes: string[] = [];
    if (a.time !== undefined && a.time !== null && a.time !== '') {
      const t = toHhmm(a.time);
      if (!t) return invalid(ctx.name, `I couldn't read the time "${text(a.time, 40)}" — say "7:30" or "19:00".`);
      if (t !== alm.time) {
        patch.time = t;
        changes.push(`time → ${t}`);
      }
    }
    const newLabel = text(a.newLabel, 80);
    if (newLabel && newLabel !== alm.label) {
      patch.label = newLabel;
      changes.push(`label → "${newLabel}"`);
    }
    if (a.enabled !== undefined && a.enabled !== null && a.enabled !== '') {
      const enabled = bool(a.enabled, !alm.enabled);
      if (enabled !== alm.enabled) {
        patch.enabled = enabled;
        changes.push(enabled ? 'enabled' : 'disabled');
      }
    }
    const days = weekdayList(a.repeatDays);
    if (days && JSON.stringify([...(days || [])].sort()) !== JSON.stringify([...(alm.repeatDays || [])].sort())) {
      patch.repeatDays = days;
      changes.push(`days → ${daysLabel(days)}`);
    }
    if (!changes.length) return invalid(ctx.name, `Nothing to change on "${alm.label}" — give a time, new label, enabled state or weekdays.`);
    const prev = { ...alm };
    store.updateCustomAlarm(alm.id, patch);
    return mutate(ctx, `Updated alarm: ${changes.join(', ')}`, `Restored alarm "${alm.label}"`, () => store.updateCustomAlarm(alm.id, prev));
  },
  remove_custom_alarm: (ctx) => {
    const { a, store } = ctx;
    const picked = pick(ctx.name, ctx.data.customAlarms || [], (x) => x.label, a.labelMatch, 'alarm');
    if ('failure' in picked) return picked.failure;
    const alm = picked.item;
    store.deleteCustomAlarm(alm.id);
    return mutate(ctx, `Removed alarm: ${alm.label}`, `Restored alarm: ${alm.label}`, () => patchData(store, (prev) => (prev.customAlarms?.some((x) => x.id === alm.id) ? prev : { ...prev, customAlarms: [alm, ...(prev.customAlarms || [])] })));
  },
  update_script: (ctx) => {
    const { a, store } = ctx;
    const picked = pick(ctx.name, ctx.data.scripts || [], (x) => x.title, a.titleMatch, 'script');
    if ('failure' in picked) return picked.failure;
    const sc = picked.item;
    const patch: Partial<Script> = {};
    const changes: string[] = [];
    const newTitle = text(a.newTitle, 100);
    if (newTitle && newTitle !== sc.title) {
      patch.title = newTitle;
      changes.push(`title → "${newTitle}"`);
    }
    const body = text(a.text, 12000);
    if (body && body !== sc.text) {
      patch.text = body;
      changes.push('new text');
    }
    if (SCRIPT_KINDS.has(a.kind as ScriptKind) && a.kind !== sc.kind) {
      patch.kind = a.kind as ScriptKind;
      changes.push(`kind → ${a.kind}`);
    }
    const voiceStyle = text(a.voiceStyle, 80);
    if (voiceStyle && voiceStyle !== sc.voiceStyle) {
      patch.voiceStyle = voiceStyle;
      changes.push('new voice style');
    }
    if (!changes.length) return invalid(ctx.name, `Nothing to change on "${sc.title}" — give a new title, text, kind or voice style.`);
    const prev = { ...sc };
    store.updateScript(sc.id, patch);
    return mutate(ctx, `Updated script "${sc.title}": ${changes.join(', ')}`, `Restored script "${sc.title}"`, () => store.updateScript(sc.id, prev));
  },
  remove_script: (ctx) => {
    const { a, store } = ctx;
    const picked = pick(ctx.name, ctx.data.scripts || [], (x) => x.title, a.titleMatch, 'script');
    if ('failure' in picked) return picked.failure;
    const sc = picked.item;
    store.deleteScript(sc.id);
    return mutate(ctx, `Removed script: ${sc.title}`, `Restored script: ${sc.title}`, () => patchData(store, (prev) => (prev.scripts?.some((x) => x.id === sc.id) ? prev : { ...prev, scripts: [sc, ...(prev.scripts || [])] })));
  },
  add_routine: (ctx) => {
    const { a, store } = ctx;
    const period = String(a.period).toLowerCase().includes('evening') ? 'Evening' : 'Morning';
    const title = text(a.title, 80) || `${period} routine`;
    const raw = Array.isArray(a.steps) ? a.steps : [];
    const steps = raw
      .map((st) => {
        const str = String(st ?? '').trim();
        const m = /^(.*?):\s*(\d{1,2})$/.exec(str);
        return m ? { title: m[1].slice(0, 80), minutes: Math.max(1, Math.min(90, Number(m[2]))) } : { title: str.slice(0, 80), minutes: 5 };
      })
      .filter((st) => st.title)
      .slice(0, 10)
      .map((st, i) => ({ id: `st_${Date.now()}_${i}`, title: st.title, minutes: st.minutes, done: false }));
    if (!steps.length) return invalid(ctx.name, 'Give the steps as "title:minutes", e.g. ["Drink water:2", "Stretch:10"].');
    store.addRoutine({ title, period, steps });
    const box = { id: '' };
    readBack(store, (prev) => {
      const r = prev.routines[0];
      if (r && r.title === title) box.id = r.id;
    });
    return mutate(ctx, `Routine "${title}" created with ${steps.length} steps`, 'Removed the routine', () => {
      notReadyUnless(box.id);
      patchData(store, (prev) => ({ ...prev, routines: prev.routines.filter((r) => r.id !== box.id) }));
    });
  },
  remove_routine_step: (ctx) => {
    const { a, store } = ctx;
    const period = String(a.period).toLowerCase().includes('evening') ? 'Evening' : 'Morning';
    const rtn = ctx.data.routines.find((r) => r.period === period) || ctx.data.routines[0];
    if (!rtn) return fail(ctx.name, 'not_found', 'No routine to remove a step from.');
    const picked = pick(ctx.name, rtn.steps, (st) => st.title, a.stepMatch, 'routine step');
    if ('failure' in picked) return picked.failure;
    const step = picked.item;
    store.deleteRoutineStep(rtn.id, step.id);
    return mutate(ctx, `Removed step: ${step.title}`, `Restored step: ${step.title}`, () =>
      patchData(store, (prev) => ({ ...prev, routines: prev.routines.map((r) => (r.id === rtn.id ? { ...r, steps: r.steps.some((x) => x.id === step.id) ? r.steps : [...r.steps, step] } : r)) }))
    );
  },
  save_day_review: (ctx) => {
    const { a, store, today } = ctx;
    const rating = num(a.rating);
    if (rating === undefined || rating < 1 || rating > 10) return invalid(ctx.name, 'How was the day, 1 to 10?');
    const win = text(a.win, 300) || 'Finished the day';
    const lesson = text(a.lesson, 300);
    const date = isIsoDate(a.date) ? String(a.date) : today;
    store.saveDayReview(date, { rating: Math.round(clamp(rating, 1, 10, 5)), win: lesson ? `${win} — lesson: ${lesson}` : win });
    return mutate(ctx, `Day review saved: ${Math.round(clamp(rating, 1, 10, 5))}/10 — ${win}`, 'Removed the day review', () =>
      patchData(store, (prev) => {
        if (!prev.dayReviews?.[date]) return prev;
        const next = { ...prev.dayReviews };
        delete next[date];
        return { ...prev, dayReviews: next };
      })
    );
  },
  set_day_plan: (ctx) => {
    const { a, store, today } = ctx;
    const categories = ['Water', 'Breathing', 'Gym', 'Focus', 'Sleep', 'Stoic', 'Meal', 'Care', 'Room', 'Wake', 'Posture', 'Medicine', 'Activity', 'General'];
    const raw = Array.isArray(a.items) ? a.items : [];
    const items: DayPlanItem[] = [];
    for (let i = 0; i < raw.length && i < 16; i++) {
      const it = raw[i] as Record<string, unknown> | string;
      const obj = typeof it === 'string' ? { title: it } : it || {};
      const title = text((obj as Record<string, unknown>).title, 100);
      if (!title) continue;
      const t = toHhmm((obj as Record<string, unknown>).time) || `${String(8 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`;
      const catRaw = String((obj as Record<string, unknown>).category || 'General');
      items.push({ time: t, title, category: (categories.includes(catRaw) ? catRaw : 'General') as DayPlanItem['category'] });
    }
    if (!items.length) return invalid(ctx.name, 'Give the plan as items: [{"time":"08:00","title":"Deep work","category":"Focus"}, …].');
    const date = isIsoDate(a.date) ? String(a.date) : today;
    const prevItems = ctx.data.dayPlans?.[date] || [];
    store.setDayPlan(date, items);
    return mutate(ctx, `Day plan set: ${items.length} blocks for ${date === today ? 'today' : date}`, 'Restored the previous day plan', () => store.setDayPlan(date, prevItems));
  },
  set_habit_detail: (ctx) => {
    const { a, store, today } = ctx;
    const picked = pick(ctx.name, ctx.data.habits, (h) => h.title, a.habitMatch, 'habit');
    if ('failure' in picked) return picked.failure;
    const h = picked.item;
    const rating = num(a.feltRating);
    const note = text(a.note, 300);
    if (rating === undefined && !note) return invalid(ctx.name, `How did "${h.title}" feel (1-5), or give me a note?`);
    const key = `${today}:${h.id}`;
    const prev = ctx.data.habitDetails?.[key];
    store.setHabitDetail(today, h.id, { note, rating: rating !== undefined ? Math.round(clamp(rating, 1, 5, 3)) : undefined });
    return mutate(ctx, `Noted on ${h.title}${rating !== undefined ? `: felt ${Math.round(clamp(rating, 1, 5, 3))}/5` : ''}`, 'Removed the habit note', () => store.setHabitDetail(today, h.id, prev ? { note: prev.note, rating: prev.rating } : null));
  },
  set_shampoo_cadence: (ctx) => {
    const { a, store } = ctx;
    const days = num(a.days);
    if (days === undefined || days < 1 || days > 14) return invalid(ctx.name, 'Every how many days? (1 to 14)');
    const prev = ctx.data.shampoo?.targetEveryDays || 3;
    store.setShampooCadence(Math.round(clamp(days, 1, 14, 3)));
    return mutate(ctx, `Shampoo every ${Math.round(clamp(days, 1, 14, 3))} days now`, `Shampoo cadence back to every ${prev} days`, () => store.setShampooCadence(prev));
  },
  log_workout_set: (ctx) => {
    const { a, store, today } = ctx;
    const exercise = text(a.exercise, 60);
    const amount = num(a.amount);
    if (!exercise) return invalid(ctx.name, 'Which exercise?');
    if (amount === undefined || amount <= 0) return invalid(ctx.name, `How many on ${exercise}? (reps or seconds)`);
    const unit: 'reps' | 'sec' = /sec|second|hold|plank|wall/i.test(String(a.unit || '') + exercise) ? 'sec' : 'reps';
    const sets = Math.round(clamp(a.sets, 1, 10, 1));
    const amt = Math.round(clamp(amount, 1, 2000, 10));
    const minutes = Math.round(clamp(a.minutes, 1, 240, sets * Math.max(1, Math.round(amt / 10))));
    store.recordWorkoutSetLog({ date: today, exerciseId: `coach_${exercise.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`, exerciseName: exercise, category: 'Coach', amount: amt, unit, sets, calories: Math.max(4, Math.round((unit === 'sec' ? amt : amt * 2) / 6)) });
    store.addWorkoutMinutes(today, minutes, `${exercise} (${amt} ${unit})`);
    const box = { id: '' };
    readBack(store, (prev) => {
      const w = prev.workoutLogs?.[0];
      if (w && w.exerciseName === exercise && w.date === today) box.id = w.id;
    });
    return mutate(ctx, `Logged ${sets}× ${amt} ${unit} on ${exercise} (+${minutes} min)`, 'Removed the workout set', () => {
      notReadyUnless(box.id);
      store.deleteWorkoutLog(box.id);
    });
  },
  remove_workout_log: (ctx) => {
    const { a, store } = ctx;
    const date = isIsoDate(a.date) ? String(a.date) : ctx.today;
    const logs = (ctx.data.workoutLogs || []).filter((w) => w.date === date);
    const picked = pick(ctx.name, logs, (w) => w.exerciseName, a.exerciseMatch, 'workout log');
    if ('failure' in picked) return picked.failure;
    const w = picked.item;
    store.deleteWorkoutLog(w.id);
    return mutate(ctx, `Removed workout log: ${w.exerciseName} (${w.amount} ${w.unit})`, `Restored workout log: ${w.exerciseName}`, () =>
      patchData(store, (prev) => (prev.workoutLogs?.some((x) => x.id === w.id) ? prev : { ...prev, workoutLogs: [w, ...(prev.workoutLogs || [])] }))
    );
  },
  remove_challenge: (ctx) => {
    const { a, store } = ctx;
    const picked = pick(ctx.name, ctx.data.challenges || [], (c) => c.title, a.challengeMatch, 'challenge');
    if ('failure' in picked) return picked.failure;
    const c = picked.item;
    store.deleteChallenge(c.id);
    return mutate(ctx, `Removed challenge: ${c.title}`, `Restored challenge: ${c.title}`, () =>
      patchData(store, (prev) => (prev.challenges?.some((x) => x.id === c.id) ? prev : { ...prev, challenges: [c, ...(prev.challenges || [])] }))
    );
  },
  clear_shopping: (ctx) => {
    const { store, data } = ctx;
    const prevItems = [...(data.shopping || [])];
    if (!prevItems.length) return ok(ctx.name, 'The shopping list is already empty.');
    store.clearShopping();
    return mutate(ctx, `Cleared the shopping list (${prevItems.length} items)`, 'Restored the shopping list', () => prevItems.forEach((x) => store.addShoppingItem(x)));
  },
  add_booster: (ctx) => {
    const { a, store } = ctx;
    const title = text(a.title, 80);
    if (!title) return invalid(ctx.name, 'Which booster?');
    const timings = ['Morning', 'Afternoon', 'Evening', 'Anytime'];
    const timing = timings.includes(a.timing as never) ? (a.timing as 'Morning' | 'Afternoon' | 'Evening' | 'Anytime') : 'Anytime';
    store.addHealthBooster({ title, dose: text(a.dose, 60) || '1 dose', timing, benefit: text(a.benefit, 160) || 'General health' });
    const box = { id: '' };
    readBack(store, (prev) => {
      const b = prev.healthBoosters?.[0];
      if (b && b.title === title) box.id = b.id;
    });
    return mutate(ctx, `Booster added: ${title}`, 'Removed the booster', () => {
      notReadyUnless(box.id);
      store.deleteHealthBooster(box.id);
    });
  },
  remove_booster: (ctx) => {
    const { a, store } = ctx;
    const picked = pick(ctx.name, ctx.data.healthBoosters || [], (b) => b.title, a.titleMatch, 'booster');
    if ('failure' in picked) return picked.failure;
    const b = picked.item;
    store.deleteHealthBooster(b.id);
    return mutate(ctx, `Removed booster: ${b.title}`, `Restored booster: ${b.title}`, () =>
      patchData(store, (prev) => (prev.healthBoosters?.some((x) => x.id === b.id) ? prev : { ...prev, healthBoosters: [b, ...(prev.healthBoosters || [])] }))
    );
  },
  toggle_theme: (ctx) => {
    const { a, store, data } = ctx;
    const want = a.theme === 'dark' || a.theme === 'light' ? (a.theme as 'dark' | 'light') : data.settings.theme === 'dark' ? 'light' : 'dark';
    const prev = data.settings.theme;
    store.updateSettings({ theme: want });
    return mutate(ctx, `Theme → ${want}`, `Theme back to ${prev}`, () => store.updateSettings({ theme: prev }));
  },
  set_user_name: (ctx) => {
    const { a, store, data } = ctx;
    const name = text(a.name, 40);
    if (!name) return invalid(ctx.name, 'What should I call you?');
    const prev = data.settings.name;
    store.updateSettings({ name });
    return mutate(ctx, `I'll call you ${name} from now on`, `Name back to ${prev}`, () => store.updateSettings({ name: prev }));
  },
  set_music_volume: (ctx) => {
    const { a } = ctx;
    const volume = num(a.volume);
    if (volume === undefined || volume < 0 || volume > 1) return invalid(ctx.name, 'Give the volume between 0 (muted) and 1 (full), e.g. 0.35.');
    setMusicVolume(clamp(volume, 0, 1, 0.5));
    emit('musicChanged', {});
    return ok(ctx.name, `Music volume → ${Math.round(clamp(volume, 0, 1, 0.5) * 100)}%`);
  },
  stop_focus: (ctx) => {
    const state = getFocusState();
    if (!state.running) return ok(ctx.name, 'No focus timer is running.');
    if (state.deepLock && state.secondsLeft > 0) return fail(ctx.name, 'invalid', 'The commitment lock is active — finish the block or turn the lock off in Focus first.');
    focusActions.toggle();
    return ok(ctx.name, `Focus timer stopped with ${Math.round(state.secondsLeft / 60)} min left`);
  },
  share_progress_card: (ctx) => {
    emitWhenReady('shareCard', {});
    return ok(ctx.name, 'Opening the progress card — pick Draw & Share');
  },
  open_capture: (ctx) => {
    const { a } = ctx;
    const categories = ['Body Progress', 'Wake Up', 'Make Bed', 'Workout', 'Meal', 'Brush Teeth', 'Face Wash', 'Book Reading', 'Clean Room', 'Shampoo', 'Memory', 'Challenge', 'Habit', 'Focus', 'Journal', 'Skill', 'Cold Shower'];
    const category = categories.includes(a.category as never) ? (a.category as string) : undefined;
    emit('openCapture', { category });
    return ok(ctx.name, 'Camera is open — take the proof photo');
  },

  // ---- undo ----
  // ---- v8: the smart schedule ----
  add_schedule_event: (ctx) => {
    const { a, store, today } = ctx;
    const title = text(a.title, 100);
    if (!title) return invalid(ctx.name, 'What should I put on the schedule?');
    const start = toHhmm(a.start);
    if (!start) return invalid(ctx.name, 'When does it start? Give a time like "16:00" or "4 pm".');
    const due = a.date === undefined || a.date === null || a.date === '' ? { key: today, label: 'today' } : resolveDueDate(a.date, today);
    if (!due) return invalid(ctx.name, `I couldn't understand the date "${text(a.date, 40)}".`);
    const category = isScheduleCategory(a.category) ? a.category : guessScheduleCategory(title);
    const place = isSchedulePlace(a.place) ? a.place : defaultPlaceFor(category, title);
    const endRaw = toHhmm(a.endTime);
    const duration = endRaw && parseHmLocal(endRaw, 0) > parseHmLocal(start, 0) ? parseHmLocal(endRaw, 0) - parseHmLocal(start, 0) : CATEGORY_DEFAULT_MINUTES[category];
    const id = createId('evt');
    store.addScheduleEvent({ id, title, start, end: toHmLocal(parseHmLocal(start, 0) + duration), date: due.key, category, place, notes: text(a.notes, 200) || undefined, alarm: bool(a.alarm, false), flexible: !bool(a.fixed, false), createdByAi: true });
    return mutate(ctx, `Added to the schedule: ${title} ${formatHm(start)}–${toHmLocal(parseHmLocal(start, 0) + duration)} ${due.label} (${category}, ${place})`, `Removed "${title}" from the schedule`, () => store.deleteScheduleEvent(id));
  },
  update_schedule_event: (ctx) => {
    const { a, store, data } = ctx;
    const found = pick(ctx.name, data.schedule || [], (e) => e.title, a.eventMatch, 'schedule event');
    if ('failure' in found) return found.failure;
    const ev = found.item;
    const patch: Partial<ScheduleEvent> = {};
    const start = toHhmm(a.start);
    if (start) patch.start = start;
    const end = toHhmm(a.endTime);
    if (end) patch.end = end;
    if (a.title !== undefined && text(a.title, 100)) patch.title = text(a.title, 100);
    if (isScheduleCategory(a.category)) patch.category = a.category;
    if (isSchedulePlace(a.place)) patch.place = a.place;
    if (a.notes !== undefined) patch.notes = text(a.notes, 200) || undefined;
    if (a.date !== undefined && a.date !== null && a.date !== '') {
      const due = resolveDueDate(a.date, ctx.today);
      if (!due) return invalid(ctx.name, `I couldn't understand the date "${text(a.date, 40)}".`);
      patch.date = due.key;
    }
    if (!Object.keys(patch).length) return invalid(ctx.name, 'What should change — the time, the title, the type or the place?');
    if (patch.start || patch.end) patch.movedFrom = { start: ev.start, date: ev.date };
    const before = { ...ev };
    store.updateScheduleEvent(ev.id, patch);
    const when = patch.start ? ` to ${formatHm(patch.start)}` : '';
    return mutate(ctx, `Moved "${patch.title || ev.title}"${when}${patch.date ? ` (${patch.date})` : ''}`, `Put "${ev.title}" back to ${formatHm(ev.start)}`, () => store.updateScheduleEvent(ev.id, { start: before.start, end: before.end, title: before.title, category: before.category, place: before.place, notes: before.notes, date: before.date, movedFrom: before.movedFrom }));
  },
  remove_schedule_event: (ctx) => {
    const { a, store, data } = ctx;
    const found = pick(ctx.name, data.schedule || [], (e) => e.title, a.eventMatch, 'schedule event');
    if ('failure' in found) return found.failure;
    const ev = found.item;
    store.deleteScheduleEvent(ev.id);
    return mutate(ctx, `Removed "${ev.title}" from the schedule`, `Restored "${ev.title}"`, () => store.addScheduleEvent({ ...ev }));
  },
  list_schedule: (ctx) => {
    const { data, a, today } = ctx;
    const due = a.date === undefined || a.date === null || a.date === '' ? { key: today, label: 'today' } : resolveDueDate(a.date, today);
    if (!due) return invalid(ctx.name, `I couldn't understand the date "${text(a.date, 40)}".`);
    const dayDate = fromDateKey(due.key);
    dayDate.setHours(12, 0, 0, 0);
    const items = buildDayTimeline(data, due.key, dayDate);
    const conflicts = findConflicts(items);
    const slots = freeSlots(items, parseHmLocal(data.settings.wakeTime, 0) + 15, parseHmLocal(data.settings.bedTime, 0), 30);
    const lines = items.map((i) => `${toHmLocal(i.start)}–${toHmLocal(i.end)} ${i.title}${i.done ? ' (done)' : ''} [${i.category}${i.place !== 'anywhere' ? `, ${i.place}` : ''}${i.flexible === false ? ', fixed' : ''}]`);
    const out = [`Schedule for ${due.key} (24-hour clock):`, ...(lines.length ? lines : ['nothing scheduled yet']), `Free gaps (30+ min): ${slots.length ? slots.map((sl) => `${formatHm(toHmLocal(sl.start))}–${formatHm(toHmLocal(sl.end))}`).join(', ') : 'none'}`, `Overlaps: ${conflicts.length ? conflicts.map((c) => `${c.a.title} / ${c.b.title}`).join('; ') : 'none'}`, `Open tasks without a time: ${flexibleTasksForDay(data, due.key).map((t) => t.title).join(', ') || 'none'}`].join('\n');
    return ok(ctx.name, `Schedule for ${due.label} listed`, { output: out });
  },
  plan_my_day: (ctx) => {
    const { a, store, data, today } = ctx;
    const due = a.date === undefined || a.date === null || a.date === '' ? { key: today, label: 'today' } : resolveDueDate(a.date, today);
    if (!due) return invalid(ctx.name, `I couldn't understand the date "${text(a.date, 40)}".`);
    const dayDate = fromDateKey(due.key);
    dayDate.setHours(12, 0, 0, 0);
    const day = buildDayTimeline(data, due.key, dayDate);
    const tasks = flexibleTasksForDay(data, due.key).slice(0, 8);
    if (!tasks.length) return ok(ctx.name, 'Nothing to plan — every task is done or has a time.', { output: 'All open tasks are scheduled or done.' });
    const block = clamp(a.blockMinutes, 10, 180, 30);
    const plan = planTasksIntoDay(day, tasks, { wake: parseHmLocal(data.settings.wakeTime, 0), bed: parseHmLocal(data.settings.bedTime, 0), blockMinutes: block });
    const ids: string[] = [];
    for (const p of plan) {
      const id = createId('evt');
      ids.push(id);
      store.addScheduleEvent({ id, title: p.title, start: p.start, end: p.end, date: due.key, category: 'Other', place: 'anywhere', notes: 'planned by the coach', createdByAi: true });
    }
    const line = plan.map((p) => `${formatHm(p.start)} ${p.title}`).join(', ');
    return mutate(ctx, `Planned ${plan.length} task${plan.length === 1 ? '' : 's'} into ${due.label}: ${line}`, 'Removed the planned blocks', () => { for (const id of ids) store.deleteScheduleEvent(id); });
  },
  im_away: (ctx) => {
    const { a, store, data, today } = ctx;
    const from = toHhmm(a.from);
    const to = toHhmm(a.to);
    if (!from || !to) return invalid(ctx.name, 'From when until when? Give two times like "14:00" and "18:00".');
    if (parseHmLocal(to, 0) <= parseHmLocal(from, 0)) return invalid(ctx.name, 'The end of the time away must be after its start.');
    const due = a.date === undefined || a.date === null || a.date === '' ? { key: today } : resolveDueDate(a.date, today);
    if (!due) return invalid(ctx.name, `I couldn't understand the date "${text(a.date, 40)}".`);
    const place = isSchedulePlace(a.place) ? a.place : 'anywhere';
    const reason = text(a.reason, 40) || (place === 'anywhere' ? 'outside' : place === 'office' ? 'at the office' : place === 'gym' ? 'at the gym' : place === 'school' ? 'at school' : 'at home');
    const dayDate = fromDateKey(due.key);
    dayDate.setHours(12, 0, 0, 0);
    const day = buildDayTimeline(data, due.key, dayDate);
    const events = (data.schedule || []).filter((e) => e.date <= due.key && (!e.endDate || e.endDate >= due.key));
    const result = replanAroundAbsence(events, day, { from: parseHmLocal(from, 0), to: parseHmLocal(to, 0), place, reason });
    const before = result.moves.map((m) => ({ id: m.event.id, start: m.event.start, end: m.event.end, movedFrom: m.event.movedFrom }));
    store.applyScheduleMoves(result.moves.map((m) => ({ id: m.event.id, start: m.to, reason })));
    if (data.settings.placeMode !== (place === 'anywhere' ? 'Outside' : place === 'home' ? 'Home' : place === 'office' ? 'Office' : place === 'school' ? 'School' : 'Gym')) {
      store.updateSettings({ placeMode: place === 'anywhere' ? 'Outside' : place === 'home' ? 'Home' : place === 'office' ? 'Office' : place === 'school' ? 'School' : 'Gym' });
    }
    return mutate(ctx, describeAbsence(result).replace(/^./, (c) => c.toUpperCase()), 'Put the moved events back', () => { for (const b of before) store.updateScheduleEvent(b.id, { start: b.start, end: b.end, movedFrom: b.movedFrom }); });
  },
  // ---- v8: the routine clock ----
  set_routine_clock: (ctx) => {
    const { a, store, data } = ctx;
    const anchor = a.anchor === 'bed' || a.anchor === 'custom' || a.anchor === 'wake' ? a.anchor : null;
    if (!anchor) return invalid(ctx.name, 'Anchor to what — wake, bed or a custom start time?');
    const routines = data.routines || [];
    let target: Routine | undefined;
    if (a.routineMatch !== undefined && a.routineMatch !== null && a.routineMatch !== '') {
      const found = pick(ctx.name, routines, (r) => r.title, a.routineMatch, 'routine');
      if ('failure' in found) return found.failure;
      target = found.item;
    } else {
      const period = a.period === 'Evening' ? 'Evening' : 'Morning';
      target = routines.find((r) => r.period === period) || routines[0];
    }
    if (!target) return fail(ctx.name, 'not_found', 'There is no routine yet — create one first with add_routine.');
    const startTime = anchor === 'custom' ? toHhmm(a.startTime) : undefined;
    if (anchor === 'custom' && !startTime) return invalid(ctx.name, 'A fixed start needs a time like "07:00".');
    const before = { anchor: target.anchor, startTime: target.startTime };
    store.updateRoutine(target.id, { anchor, ...(startTime ? { startTime } : {}), timed: true });
    return mutate(ctx, `${target.title} now follows ${anchor === 'wake' ? 'the wake-up time' : anchor === 'bed' ? 'bedtime' : `a fixed start at ${formatHm(startTime)}`} — every step has a clock time`, 'Restored the previous clock', () => store.updateRoutine(target.id, { anchor: before.anchor, startTime: before.startTime }));
  },
  update_routine_step: (ctx) => {
    const { a, store, data } = ctx;
    const routines = data.routines || [];
    const period = a.period === 'Evening' ? 'Evening' : a.period === 'Morning' ? 'Morning' : null;
    const pool = period ? routines.filter((r) => r.period === period) : routines;
    const found = pick(ctx.name, pool.flatMap((r) => r.steps.map((s) => ({ routine: r, step: s }))), (x) => x.step.title, a.stepMatch, 'routine step');
    if ('failure' in found) return found.failure;
    const { routine, step } = found.item;
    const patch: Partial<RoutineStep> = {};
    if (a.title !== undefined && text(a.title, 100)) patch.title = text(a.title, 100);
    const minutes = num(a.minutes);
    if (minutes !== undefined) patch.minutes = clamp(minutes, 1, 240, step.minutes);
    const offset = num(a.offsetMinutes);
    if (offset !== undefined) patch.offsetMinutes = clamp(offset, 0, 600, 0);
    if (!Object.keys(patch).length) return invalid(ctx.name, 'What should change — the title, the minutes or the start offset?');
    const before = { title: step.title, minutes: step.minutes, offsetMinutes: step.offsetMinutes };
    store.updateRoutineStep(routine.id, step.id, patch);
    const merged = { ...step, ...patch };
    return mutate(ctx, `${merged.title}: ${merged.minutes} min${merged.offsetMinutes !== undefined ? `, starts ${merged.offsetMinutes} min after ${routine.period === 'Evening' ? 'the evening anchor' : 'wake-up'}` : ''}`, 'Restored the step', () => store.updateRoutineStep(routine.id, step.id, before));
  },
  // ---- v8: skincare ----
  log_skincare: (ctx) => {
    const { a, store, data } = ctx;
    const period = a.skinPeriod === 'PM' ? 'PM' : a.skinPeriod === 'AM' ? 'AM' : null;
    const state = data.skincare;
    if (!state) return fail(ctx.name, 'not_found', 'The skincare routine is not set up.');
    const wanted = Array.isArray(a.stepIds) ? a.stepIds.map((x) => String(x)) : [];
    const today = ctx.today;
    let targets: SkincareStep[] = [];
    if (wanted.length) {
      // Named steps win; a period, when given, narrows the search to that half of the routine.
      const pool = period ? state.steps.filter((s) => s.period === period && !s.hidden) : state.steps;
      for (const w of wanted) {
        const found = matchAll(pool, (s) => s.title, w);
        if (found.length) targets.push(found[0]);
      }
      if (!targets.length) return fail(ctx.name, 'not_found', `No skincare step matches "${wanted.join(', ')}".`, { candidates: state.steps.filter((s) => !s.hidden).map((s) => s.title).slice(0, 12) });
    } else if (period) {
      targets = state.steps.filter((s) => s.period === period && !s.hidden);
    } else {
      return invalid(ctx.name, 'Which steps — a period (AM / PM) or the step names?');
    }
    const done = bool(a.done, true);
    const changed: SkincareStep[] = [];
    for (const step of targets) {
      const isDone = Boolean(state.logs?.[today]?.[step.id]);
      if (isDone !== done) {
        store.toggleSkincareStep(step.id, today);
        changed.push(step);
      }
    }
    if (!changed.length) return ok(ctx.name, done ? 'Those steps were already logged for today.' : 'Those steps were not logged today.', { output: done ? 'already done' : 'nothing to undo' });
    const count = skincareDoneCount(data.skincare, today, period || changed[0].period);
    return mutate(ctx, `${done ? 'Logged' : 'Un-logged'} ${changed.length} skincare step${changed.length === 1 ? '' : 's'}${period ? ` (${period} ${count.done}/${count.total})` : ''}`, 'Undid the skincare change', () => { for (const step of changed) store.toggleSkincareStep(step.id, today); });
  },
  list_skincare: (ctx) => {
    const { data, a, today } = ctx;
    const state = data.skincare;
    if (!state) return ok(ctx.name, 'Skincare is not set up.', { output: 'No skincare routine.' });
    const period = a.skinPeriod === 'PM' ? 'PM' : a.skinPeriod === 'AM' ? 'AM' : null;
    const steps = state.steps.filter((s) => !s.hidden && (!period || s.period === period));
    const morningEnd = morningRoutineEnd(data.routines, data.settings.wakeTime);
    const lines = (['AM', 'PM'] as const).filter((p) => !period || p === period).flatMap((p) => skincareTimes(steps.filter((s) => s.period === p), p, data.settings.wakeTime, data.settings.bedTime, morningEnd).map(({ step, start, end }) => `${p} ${formatHm(toHmLocal(start))}–${formatHm(toHmLocal(end))} ${step.title}${data.skincare?.logs?.[today]?.[step.id] ? ' ✓' : ''}`));
    const out = [`Skincare ${period || 'AM + PM'}:`, ...lines, skincareTimelineLine(state, today)].join('\n');
    return ok(ctx.name, `Skincare ${period || 'routine'} listed`, { output: out });
  },
  undo_last_action: (ctx) => {
    const r = undoLastAction();
    return r || fail(ctx.name, 'not_found', 'Nothing to undo');
  },
};

/** Every tool the executor handles — kept equal to `AGENT_TOOL_NAMES` by tests/v6-agent-tools.test.ts. */
export const HANDLED_TOOLS: Set<string> = new Set(Object.keys(HANDLERS));

/** "Thu 2026-01-01 · 14:05"-style header weekday. */
function dayName(date: Date): string {
  return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][date.getDay()];
}

function sum(meals: MealEntry[], key: 'calories' | 'proteinGrams'): number {
  return meals.reduce((n, m) => n + (m[key] || 0), 0);
}

/** Compact multi-line picture of today — the text `get_today_summary` hands to the model. */
function todaySummary(ctx: Ctx): string {
  const { data, today } = ctx;
  const s = data.settings;
  const day = data.dailyLogs[today] || emptyDailyMetrics();
  const lines: string[] = [`${dayName(new Date())} ${today} · ${hhmmNow()}`];

  const habits = data.habits || [];
  const doneHabits = habits.filter((h) => isHabitCompleteOn(h, data.habitLogs, today));
  const pendingHabits = habits.filter((h) => !doneHabits.includes(h));
  lines.push(
    !habits.length
      ? 'Habits: none tracked'
      : `Habits: ${doneHabits.length}/${habits.length} done${pendingHabits.length ? ` · pending: ${pendingHabits.map((h) => h.title).slice(0, 6).join(', ')}${pendingHabits.length > 6 ? '…' : ''}` : ''}`
  );

  const waterGoal = s.waterGoalMl || 2500;
  lines.push(`Water: ${Math.round(day.waterMl)} / ${waterGoal} ml${waterGoal ? ` (${Math.round((day.waterMl / waterGoal) * 100)}%)` : ''}`);

  lines.push(day.sleepHours ? `Sleep: ${round1(day.sleepHours)} h${day.sleepQuality ? ` · quality ${day.sleepQuality}/5` : ''} (goal ${s.sleepGoalHours} h)` : 'Sleep: not logged yet');
  lines.push(day.mood || day.energy ? `Mood: ${day.mood || '–'}/5 · Energy: ${day.energy || '–'}/5` : 'Mood/energy: not logged yet');
  lines.push(`Focus: ${Math.round(day.focusMinutes)} min (goal ${s.focusGoalMinutes}) · Workout: ${Math.round(day.workoutMinutes)} min (goal ${s.workoutGoalMinutes})${day.workoutType ? ` ${day.workoutType}` : ''}`);

  const meals = (data.meals || []).filter((m) => m.date === today);
  lines.push(
    !meals.length
      ? 'Meals: none logged yet'
      : `Meals: ${meals.length} · ${Math.round(sum(meals, 'calories'))} kcal (goal ${s.calorieGoal ?? 2200}) · protein ${Math.round(sum(meals, 'proteinGrams'))} g (goal ${s.proteinGoalGrams ?? 130})`
  );

  const open = data.tasks.filter((t) => !t.completed);
  const dueToday = open.filter((t) => t.dueDate <= today);
  lines.push(
    !open.length
      ? 'Tasks: nothing open'
      : `Tasks: ${open.length} open${dueToday.length ? `, ${dueToday.length} due today` : ''}: ${open.slice(0, 6).map((t) => t.title).join('; ')}${open.length > 6 ? '…' : ''}`
  );

  const due = data.reminders.filter((r) => r.enabled && isReminderDueOn(r, today));
  const outcomes = data.reminderLogs?.[today] || {};
  const stats = outcomeStats(data.reminderLogs, today, today, due.map((r) => r.id));
  const pendingReminders = due.filter((r) => !outcomes[r.id]);
  lines.push(
    !due.length
      ? 'Reminders today: none due'
      : `Reminders today: ${stats.done} done · ${stats.missed} missed · ${pendingReminders.length} pending${pendingReminders.length ? ` (${pendingReminders.slice(0, 5).map((r) => `${r.title} ${r.time}`).join(', ')}${pendingReminders.length > 5 ? '…' : ''})` : ''}`
  );

  const medicines = data.medicines || [];
  const doses = dosesForDate(medicines, data.medicationLogs, today);
  const nextDose = doses.find((d) => !d.status);
  const lowStock = medicines.filter((m) => {
    const days = stockDaysLeft(m);
    return days !== null && days <= 5;
  });
  lines.push(
    !doses.length && !medicines.length
      ? 'Medicines: none'
      : `Medicines: ${doses.filter((d) => d.status === 'taken').length} taken · ${doses.filter((d) => !d.status).length} due${nextDose ? ` (next: ${nextDose.medicine.name} ${nextDose.time})` : ''}${adherence(medicines, data.medicationLogs, today, 7).percent !== null ? ` · 7-day adherence ${adherenceLabel(adherence(medicines, data.medicationLogs, today, 7))}` : ''}${lowStock.length ? ` · low stock: ${lowStock.map((m) => `${m.name} (${m.stock} left)`).join(', ')}` : ''}`
  );

  const missedReminders = due.filter((r) => outcomes[r.id]?.status === 'missed');
  const missedHabits = habits
    .filter((h) => habitMissedPeriods(h, data.habitLogs, today, 1)[0]?.key === addDays(today, -1) && !data.habitLogs[today]?.[h.id])
    .map((h) => h.title);
  lines.push(
    !missedReminders.length && !missedHabits.length
      ? 'Missed: nothing outstanding'
      : `Missed (not reviewed): ${[...missedReminders.map((r) => `reminder ${r.title}`), ...missedHabits.map((h) => `habit ${h} (yesterday)`)].join(', ')}`
  );
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Execution
// ---------------------------------------------------------------------------

/**
 * Runs a batch of tool calls and reports what each one really did, in the order it was given.
 *
 * Matching and reading use the `data` snapshot the batch started from; writes go through store
 * actions or `patchData`, so a later action in the same batch can never undo an earlier one.
 *
 * Bulk removals (see `needsConfirmation`) are held back unless `confirmToken === 'confirmed'`:
 * they come back as `pending_confirmation` and the `confirmActions` bus event carries exactly those
 * actions, so the UI can re-run them with the token once the user agrees.
 */
export function executeAgentActionsDetailed(actions: AgentAction[], data: CoreData, store: StoreApi, opts?: { confirmToken?: string }): AgentActionResult[] {
  const list = Array.isArray(actions) ? actions : [];
  const today = toDateKey();
  const hold = needsConfirmation(list) && opts?.confirmToken !== 'confirmed';
  const results: AgentActionResult[] = new Array(list.length);
  const inverses: Array<{ order: number; entry: UndoEntry }> = [];
  const held: Array<{ index: number; action: AgentAction }> = [];
  const batch = { completedTasks: new Set<string>() };

  list.forEach((action, index) => {
    const name = action?.name;
    if (!action || typeof action !== 'object' || !AGENT_TOOL_NAMES.has(name)) {
      results[index] = invalid(String(name ?? ''), `There is no tool called "${String(name ?? '')}".`);
      return;
    }
    if (hold && isRemoval(name)) {
      held.push({ index, action });
      return;
    }
    const ctx: Ctx = {
      name: name as AgentToolName,
      a: action.args && typeof action.args === 'object' ? action.args : {},
      data,
      batch,
      store,
      today,
      undo: (label, run) => {
        const id = `undo_${++undoSeq}`;
        inverses.push({ order: index, entry: { id, label, at: Date.now(), run } });
        return id;
      },
    };
    try {
      results[index] = HANDLERS[ctx.name](ctx);
    } catch {
      // One bad action must never abort the rest.
      results[index] = fail(name, 'failed', `${labelFor(name)} failed — nothing was changed`);
    }
  });

  if (held.length) {
    const removals = held.map((h) => h.action);
    for (const h of held) results[h.index] = fail(h.action.name, 'pending_confirmation', pendingLabel(removals));
    emit('confirmActions', { actions: removals, summary: removalSummary(removals) });
  }

  // Inverses are pushed in action order so the last action is the first one undone.
  inverses.sort((a, b) => a.order - b.order).forEach((x) => pushUndo(x.entry));
  return results;
}

function labelFor(name: string): string {
  return name.replace(/_/g, ' ');
}

/**
 * Legacy wrapper: the labels of everything that worked, with "⚠ " in front of everything that did
 * not (held, not found, ambiguous, invalid or failed) so a failed action is never silently dropped.
 * Read tools contribute their short label; use `executeAgentActionsDetailed` for their text.
 */
export function executeAgentActions(actions: AgentAction[], data: CoreData, store: StoreApi): string[] {
  return executeAgentActionsDetailed(actions, data, store).map((r) => (r.ok ? r.label : `⚠ ${r.label}`));
}
