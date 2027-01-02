/**
 * v10: the AI layer that never dead-ends.
 *
 * Providers rate-limit their free tiers (Gemini: 10 requests a minute, 250 a day per key). The
 * gateway already rotates keys and waits out a short limit (see ai.ts); this module is the last
 * line of defence for the user's own requests:
 *
 *  - `aiRequestOrLocal`  — runs an AI request and, when it fails for any reason the request
 *                          itself cannot fix (busy keys, no key, offline, network, server, a
 *                          malformed answer), answers with a LOCAL fallback instead of an error.
 *                          Only a 4xx that blames the input (empty message, unreadable photo) is
 *                          still thrown, because no retry or fallback can repair that input.
 *  - `localCoachReply`  — a deterministic, zero-token coach answer grounded in the user's own
 *                          data: the part of day, water, habits done, the next scheduled thing and
 *                          one concrete instruction. It reuses the pure coach rules
 *                          (coachEngine, coachInitiative, the day schedule) and parses the same
 *                          snapshot text the AI coach receives, so it needs no store access.
 */
import type { CoreData } from '../types/core';
import { aiRequest, type AiRequestOptions } from './ai';
import { AiError, isInputError, type AiErrorCode, type Json } from './aiCore';
import { buildInput } from '../utils/aiBackground';
import { buildNextUp, evaluateMoment, type CoachRule } from '../utils/coachEngine';
import { evaluateInitiatives, type InitiativeProposal } from '../utils/coachInitiative';
import { buildDayTimeline, findSlot, nowOrNext } from '../utils/schedule';
import { dayPart, dayPartLabel, type DayPart } from '../utils/timeAwareness';
import { emptyDailyMetrics, formatHHMM12h, formatTime12h, isHabitComplete, isWithinSleepWindow, parseHHMMToMinutes, toDateKey } from '../utils/date';
import { wall } from '../utils/clock';

// ---------------------------------------------------------------------------
// aiRequestOrLocal
// ---------------------------------------------------------------------------

/** The gateway's request function — injectable so the fallback can be unit-tested without keys. */
export type AiRequestFn = <T>(path: string, body?: Json, timeoutMs?: number, opts?: AiRequestOptions) => Promise<T>;

export interface AiOrLocalOptions extends AiRequestOptions {
  /** Request timeout handed to the gateway (its own default when omitted). */
  timeoutMs?: number;
  /** The request function to call (defaults to `aiRequest`; tests inject a fake one). */
  request?: AiRequestFn;
}

export interface AiOrLocalResult<T> {
  value: T;
  /** True when `local()` answered because the AI request failed. */
  local: boolean;
  /** The failure's code when `local` is true. */
  code?: AiErrorCode;
  /** Short, calm line for the UI ("The AI keys are busy this minute — this answer came from Core's own rules."). */
  note?: string;
  /** The failure itself (for logs). */
  error?: AiError;
}

/** What the UI says next to a local answer — calm, and never "the AI is finished". */
export function localAnswerNote(err: unknown): string {
  const code = err instanceof AiError ? err.code : 'server';
  switch (code) {
    case 'offline':
      return 'You are offline — this answer came from Core\'s own rules on this phone.';
    case 'rate-limit':
      return 'The AI keys are busy this minute — this answer came from Core\'s own rules. Ask again in a moment for the full coach.';
    case 'no-key':
      return 'No AI key is connected — this answer came from Core\'s own rules. Add a free key in Settings → AI Providers for the full coach.';
    case 'budget':
      return 'Background features are resting their quota — this answer came from Core\'s own rules.';
    case 'network':
    case 'timeout':
    case 'cors':
    case 'server':
      return 'The AI could not be reached just now — this answer came from Core\'s own rules. It will be retried on your next message.';
    default:
      return 'The AI answer was not usable just now — this answer came from Core\'s own rules. It will be retried on your next message.';
  }
}

/**
 * Runs an AI request; when it fails for a reason the request cannot fix, answers with `local()`
 * instead of throwing, and flags the answer so the UI can say "offline answer".
 * A 4xx that blames the input itself (empty message, unreadable photo, unknown path) is rethrown:
 * a local answer would only hide a mistake the user has to fix.
 */
export async function aiRequestOrLocal<T>(path: string, body: Json | undefined, local: () => T | Promise<T>, opts: AiOrLocalOptions = {}): Promise<AiOrLocalResult<T>> {
  const { request = aiRequest, timeoutMs, ...rest } = opts;
  try {
    const value = await request<T>(path, body, timeoutMs, rest);
    return { value, local: false };
  } catch (err) {
    if (isInputError(err)) throw err;
    const fallback = await local();
    return {
      value: fallback,
      local: true,
      code: err instanceof AiError ? err.code : undefined,
      note: localAnswerNote(err),
      error: err instanceof AiError ? err : undefined,
    };
  }
}

// ---------------------------------------------------------------------------
// localCoachReply — the day's facts
// ---------------------------------------------------------------------------

export interface LocalCoachInput {
  prompt: string;
  /** The context text the AI coach receives (`buildCoachSnapshot` or `buildContextSnapshot`). Optional. */
  snapshot?: string;
  kind?: 'chat' | 'script' | 'plan';
  /** The user's name (defaults to the snapshot's name, then "Champion" like the coach rules). */
  name?: string;
  /** Clock for deterministic output (defaults to the wall clock). */
  now?: Date;
  /** The store data — when given, the real coach rules, the day timeline and the next-up list are used. */
  data?: CoreData;
}

interface DayFacts {
  name: string;
  /** Minutes since midnight (wall clock). */
  nowMin: number;
  wakeMin: number;
  bedMin: number;
  habitsDone: number;
  habitsTotal: number;
  waterMl: number;
  waterGoal: number;
  workoutMin: number;
  focusMin: number;
  pages: number;
  pagesGoal: number;
  sleepH: number;
  screenH: number;
  /** Anything logged today at all (water, a habit, training, reading). */
  logged: boolean;
  /** The next scheduled thing, already worded ("Journal at 9:00 PM"). */
  nextThing: string | null;
  /** The first open task title. */
  openTask: string | null;
}

type Intent = 'water' | 'workout' | 'sleep' | 'read' | 'focus' | 'habits' | 'medicine' | 'screen';

/** What the user is asking about, and the coach-engine rules that answer it. */
const INTENTS: Array<{ id: Intent; test: RegExp; rules: string[] }> = [
  { id: 'water', test: /water|hydrat|drink|thirst/i, rules: ['water_lag'] },
  { id: 'workout', test: /workout|gym|train|exercise|push[- ]?up|cardio|yoga|fitness/i, rules: ['workout_window', 'evening_no_workout'] },
  { id: 'sleep', test: /sleep|bedtime|\bbed\b|tired|wake|insomnia|rest/i, rules: ['sleep_window', 'wind_down'] },
  { id: 'read', test: /read|book|pages/i, rules: ['pages_lag'] },
  { id: 'focus', test: /focus|work|study|deep|concentrat|procrastinat/i, rules: ['focus_lag'] },
  { id: 'habits', test: /habit|routine|checklist/i, rules: ['habit_slack'] },
  { id: 'medicine', test: /medicine|pill|dose|vitamin|medicat/i, rules: ['med_due_', 'med_overdue_'] },
  { id: 'screen', test: /screen|phone|scroll|reel|social/i, rules: ['screen_over'] },
];

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DEFAULT_WAKE = 6 * 60;
const DEFAULT_BED = 22 * 60 + 30;
const DEFAULT_WATER_GOAL = 3000;

/** "22:30" — the 24-hour form the date helpers take. */
function hhmm(min: number): string {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** "10:30 PM" — the form people read. */
function clock(min: number): string {
  return formatHHMM12h(hhmm(min));
}

/** Minutes since midnight of a 12-hour "9:05 PM" string (null when it does not parse). */
function parseClock12(text: string): number | null {
  const m = /(\d{1,2}):(\d{2})\s*(AM|PM)?/i.exec(text);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2]);
  const period = m[3]?.toUpperCase();
  if (period === 'PM' && h < 12) h += 12;
  if (period === 'AM' && h === 12) h = 0;
  if (!Number.isFinite(h) || !Number.isFinite(min) || h > 23 || min > 59) return null;
  return h * 60 + min;
}

function firstMatch(text: string, patterns: RegExp[]): string | null {
  for (const p of patterns) {
    const m = p.exec(text);
    if (m) return m[1];
  }
  return null;
}

function numberOf(text: string, patterns: RegExp[], fallback: number): number {
  const raw = firstMatch(text, patterns);
  const n = raw === null ? NaN : Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

/** "Journal at 9:00 PM" out of the snapshot's schedule lines (null when nothing is scheduled). */
function nextThingFrom(snapshot: string): string | null {
  const routine = firstMatch(snapshot, [/(?:ROUTINE STEP DUE NOW|NEXT ROUTINE STEP):\s*([^\n|]+)/i]);
  if (routine) {
    const cleaned = routine.replace(/\s*\(in \d+ min\)\s*$/i, '').split('–')[0].trim();
    if (cleaned) return cleaned;
  }
  const plan = /Today's plan:\s*(\d{1,2}:\d{2})\s+([^;()\n]+)/i.exec(snapshot);
  if (plan) return `${plan[2].trim()} at ${formatHHMM12h(plan[1])}`;
  const event = /TODAY SCHEDULE EVENTS:\s*(\d{1,2}:\d{2})(?:–\d{1,2}:\d{2})?\s+([^;[\]\n]+)/i.exec(snapshot);
  if (event) return `${event[2].trim()} at ${formatHHMM12h(event[1])}`;
  return null;
}

/**
 * Reads the day's facts out of the snapshot text the AI coach is given. Both snapshot builders
 * (`buildCoachSnapshot` for the chat, `buildContextSnapshot` for the planner and the initiative)
 * label their lines, so a few tolerant patterns are enough; anything missing stays at its default.
 * `trustClock`: take the time of day from the snapshot (it was built for this very request);
 * pass false when the caller supplied its own clock.
 */
export function parseSnapshot(snapshot: string, fallbackNow: Date, trustClock = true): DayFacts {
  const clockText = trustClock ? firstMatch(snapshot, [/Time now:\s*(\d{1,2}:\d{2}\s*[AP]M)/i, /^Time:\s*(\d{1,2}:\d{2}\s*[AP]M)/im]) : null;
  const nowMin = (clockText ? parseClock12(clockText) : null) ?? fallbackNow.getHours() * 60 + fallbackNow.getMinutes();
  const wakeText = firstMatch(snapshot, [/Primary ON at (\d{1,2}:\d{2}\s*[AP]M)/i, /wake (\d{1,2}:\d{2})/i]);
  const bedText = firstMatch(snapshot, [/Bedtime:\s*(\d{1,2}:\d{2}\s*[AP]M)/i, /bedtime (\d{1,2}:\d{2})/i]);
  const habits = firstMatch(snapshot, [/Today habits:\s*(\d+\/\d+)/i, /Habits today \((\d+\/\d+)\)/i]);
  const [doneRaw, totalRaw] = (habits || '/').split('/');
  const waterMl = numberOf(snapshot, [/Water\s+(\d+)\/\d+ml/i], 0);
  const pages = numberOf(snapshot, [/Today read:\s*(\d+)p/i, /\bpages (\d+)/i], 0);
  const tasksRaw = firstMatch(snapshot, [/Open tasks:\s*\[([^\]]*)\]/i]);
  const openTask = tasksRaw ? tasksRaw.split(';')[0].replace(/\s*\(.*?\)\s*$/, '').trim() || null : null;
  return {
    name: firstMatch(snapshot, [/\|\s*User:\s*([^|\n]+)/i])?.trim() || 'Champion',
    nowMin,
    wakeMin: (wakeText ? parseClock12(wakeText) : null) ?? DEFAULT_WAKE,
    bedMin: (bedText ? parseClock12(bedText) : null) ?? DEFAULT_BED,
    habitsDone: Number(doneRaw) || 0,
    habitsTotal: Number(totalRaw) || 0,
    waterMl,
    waterGoal: numberOf(snapshot, [/Water\s+\d+\/(\d+)ml/i], DEFAULT_WATER_GOAL) || DEFAULT_WATER_GOAL,
    workoutMin: numberOf(snapshot, [/Workout\s+(\d+)m/i, /workout (\d+)m/i], 0),
    focusMin: numberOf(snapshot, [/\bFocus\s+(\d+)m/i, /focus (\d+)m/i], 0),
    pages,
    pagesGoal: numberOf(snapshot, [/reading goal[^0-9]*(\d+)/i], 0),
    sleepH: numberOf(snapshot, [/Sleep\s+([\d.]+)h/i, /sleep last night ([\d.]+)h/i], 0),
    screenH: numberOf(snapshot, [/Screen time today:\s*([\d.]+)h/i, /screen ([\d.]+)h/i], 0),
    logged: waterMl > 0 || Number(doneRaw) > 0 || pages > 0,
    nextThing: nextThingFrom(snapshot),
    openTask,
  };
}

/** The same facts straight from the store (exact — used when the caller has the data). */
function factsFromData(data: CoreData, now: Date): DayFacts {
  const today = toDateKey(now);
  const m = data.dailyLogs?.[today] || emptyDailyMetrics();
  const log = data.habitLogs?.[today] || {};
  const s = data.settings || ({} as CoreData['settings']);
  const habits = data.habits || [];
  const habitsDone = habits.filter((h) => isHabitComplete(h, log[h.id])).length;
  let nextThing: string | null = null;
  try {
    const next = buildNextUp(buildInput(data, now, 0, 0), 1)[0];
    if (next) nextThing = `${next.title} at ${formatTime12h(next.at)}`;
  } catch {
    // no schedule data — nothing to announce
  }
  const openTask = (data.tasks || []).find((t) => !t.completed)?.title || null;
  return {
    name: s.name || 'Champion',
    nowMin: now.getHours() * 60 + now.getMinutes(),
    wakeMin: parseHHMMToMinutes(s.wakeTime, DEFAULT_WAKE),
    bedMin: parseHHMMToMinutes(s.bedTime, DEFAULT_BED),
    habitsDone,
    habitsTotal: habits.length,
    waterMl: m.waterMl || 0,
    waterGoal: s.waterGoalMl || DEFAULT_WATER_GOAL,
    workoutMin: m.workoutMinutes || 0,
    focusMin: m.focusMinutes || 0,
    pages: m.pagesRead || 0,
    pagesGoal: s.readingGoalPages || 0,
    sleepH: m.sleepHours || 0,
    screenH: m.screenTimeHours || 0,
    logged: (m.waterMl || 0) > 0 || habitsDone > 0 || (m.workoutMinutes || 0) > 0 || (m.pagesRead || 0) > 0,
    nextThing,
    openTask,
  };
}

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

function intentOf(prompt: string): Intent | null {
  return INTENTS.find((i) => i.test.test(prompt))?.id || null;
}

// ---------------------------------------------------------------------------
// localCoachReply — wording
// ---------------------------------------------------------------------------

const PART_LINES: Record<DayPart, string> = {
  night: 'It is the middle of the night — sleep is the discipline now. Phone down, lights off.',
  early_morning: 'The first hour sets the tone: water, make the bed, move for two minutes, then the hardest thing first.',
  morning: 'Morning is your leverage — do the hardest thing on the list before noon and the day is already won.',
  midday: 'Midday reset: stand up, drink water, roll your shoulders back, then one focused block before lunch.',
  afternoon: 'The afternoon is where days slip — one 25-minute block of real work beats an hour of drifting.',
  evening: 'Evening is for closing loops: the smallest undone habit first, then wind down on time.',
  late_evening: 'It is late — lower the lights, brush, and protect tomorrow\'s energy. Nothing new starts now.',
};

function hm(min: number): string {
  const m = Math.max(0, Math.round(min));
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'}`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h}h ${rest}m` : `${h} hour${h === 1 ? '' : 's'}`;
}

const thousands = (n: number): string => Math.round(n).toLocaleString('en-US');

/** "9:00 AM on a Saturday morning" — the time anchor every local answer starts from. */
function timeAnchor(f: DayFacts, now: Date): string {
  return `${clock(f.nowMin)} on a ${WEEKDAYS[now.getDay()]} ${dayPartLabel(dayPart(f.nowMin))}`;
}

/** What the day looks like so far — the user's own numbers, or an honest "nothing yet". */
function statusLine(f: DayFacts): string {
  if (!f.logged && f.workoutMin === 0 && f.focusMin === 0 && f.sleepH === 0) return 'Nothing is logged yet today, so the day is still wide open.';
  const bits: string[] = [];
  if (f.waterGoal > 0) bits.push(`${thousands(f.waterMl)} of ${thousands(f.waterGoal)} ml water`);
  if (f.habitsTotal > 0) bits.push(`${f.habitsDone} of ${f.habitsTotal} habits done`);
  if (f.workoutMin > 0) bits.push(`${f.workoutMin} minutes of training`);
  if (f.focusMin > 0) bits.push(`${f.focusMin} focus minutes`);
  if (f.pages > 0) bits.push(`${f.pages} pages read`);
  if (f.sleepH > 0) bits.push(`${f.sleepH} hours of sleep last night`);
  const complete = f.waterMl >= f.waterGoal && f.habitsTotal > 0 && f.habitsDone >= f.habitsTotal;
  return complete ? `Today is in good shape: ${bits.join(', ')}.` : `So far today: ${bits.join(', ')}.`;
}

function inSleepWindow(f: DayFacts): boolean {
  const probe = new Date(2027, 0, 1, Math.floor(f.nowMin / 60), f.nowMin % 60);
  return isWithinSleepWindow(probe, hhmm(f.bedMin), hhmm(f.wakeMin));
}

/** One concrete thing to do right now, chosen for the intent and the day's facts. */
function instruction(f: DayFacts, intent: Intent | null): string {
  if (inSleepWindow(f)) return 'Put the phone down and sleep — that is the next rep.';
  const toBed = f.bedMin - f.nowMin;
  switch (intent) {
    case 'water': {
      if (f.waterMl >= f.waterGoal) return 'Water goal met — keep it there and carry on with the next item.';
      const glasses = Math.max(1, Math.ceil((f.waterGoal - f.waterMl) / 250));
      return `Drink a full glass of water now and log it — ${glasses} more to reach today's goal.`;
    }
    case 'workout':
      return f.workoutMin > 0
        ? `Move for another 10 minutes, or log what you already did (${f.workoutMin} minutes are in).`
        : 'Drop and do 10 push-ups right now, then 20 squats — that already counts as today\'s training.';
    case 'sleep':
      return toBed > 0
        ? `Bedtime is at ${clock(f.bedMin)}, ${hm(toBed)} from now — start winding down 45 minutes before.`
        : `Bedtime was at ${clock(f.bedMin)} — go now, and set the wake-up for ${clock(f.wakeMin)}.`;
    case 'read': {
      const left = f.pagesGoal > 0 && f.pages < f.pagesGoal ? Math.min(10, f.pagesGoal - f.pages) : 5;
      return `Read ${left} pages now — the phone goes in another room until they are done.`;
    }
    case 'focus':
      return f.openTask
        ? `Start a 25-minute focus block on "${f.openTask}" right now — nothing else exists until the timer ends.`
        : 'Start a 25-minute focus block right now on the one thing that matters most today.';
    default:
      break;
  }
  if (f.waterGoal > 0 && f.nowMin >= 8 * 60 && f.waterMl < 0.3 * f.waterGoal) return 'Drink a full glass of water now and log it.';
  if (f.habitsTotal > 0 && f.habitsDone < f.habitsTotal) {
    const left = f.habitsTotal - f.habitsDone;
    return `Do the smallest habit that is still open (${left} left today) — two minutes, then tick it.`;
  }
  if (f.openTask) return `Take "${f.openTask}" and work on it for 25 minutes.`;
  if (f.workoutMin === 0 && f.nowMin >= 15 * 60 && toBed > 60) return 'No training yet — 10 push-ups right now count.';
  return 'Pick the one thing that would make today a win and do its first two minutes now.';
}

/** Intent-matched or top rule from the coach engine (when the store data is available). */
function engineLine(data: CoreData, now: Date, intent: Intent | null): { line: string | null; instruction: string | null } {
  const input = safe(() => buildInput(data, now, 0, 0), null as ReturnType<typeof buildInput> | null);
  if (!input) return { line: null, instruction: null };
  const rules = safe(() => evaluateMoment(input), [] as CoachRule[]);
  const ids = INTENTS.find((i) => i.id === intent)?.rules || [];
  const hit = rules.find((r) => ids.some((id) => r.id.startsWith(id))) || rules[0];
  if (!hit) return { line: null, instruction: null };
  return { line: hit.line, instruction: hit.actionLabel ? `${hit.actionLabel} — do it now, not later.` : null };
}

/** The coach's own zero-token proposals (hydration gap, overdue task, streak at risk…). */
function initiativeLine(data: CoreData, now: Date): string | null {
  const proposals = safe(
    () => evaluateInitiatives(data, { now, todayKey: toDateKey(now), nowMin: now.getHours() * 60 + now.getMinutes(), hourly: [], appliedToday: new Set<string>(), aiRemindersToday: 0 }),
    [] as InitiativeProposal[]
  );
  return proposals[0]?.line || null;
}

/** The day plan from the real schedule: what is next and where the next free slot is. */
function scheduleLine(data: CoreData, now: Date): string | null {
  const items = safe(() => buildDayTimeline(data, toDateKey(now), now), null as ReturnType<typeof buildDayTimeline> | null);
  if (!items) return null;
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const { current, next } = nowOrNext(items, nowMin);
  const slot = findSlot(items, nowMin, 25, Math.max(nowMin + 5, parseHHMMToMinutes(data.settings?.bedTime, DEFAULT_BED) - 30));
  const parts: string[] = [];
  if (current) parts.push(`Right now: ${current.title} (${clock(current.start)}–${clock(current.end)})`);
  else if (next) parts.push(`Next up: ${next.title} at ${clock(next.start)}`);
  if (slot) parts.push(`Your next free 25-minute window is at ${clock(slot.start)}`);
  if (!parts.length) return null;
  const first = parts[0];
  return `${first.charAt(0).toUpperCase()}${first.slice(1)}${parts.length > 1 ? `, and ${parts[1].charAt(0).toLowerCase()}${parts[1].slice(1)}` : ''}.`;
}

// ---------------------------------------------------------------------------
// localCoachReply — public
// ---------------------------------------------------------------------------

/**
 * A deterministic, zero-token coach answer. The same input always produces the same text, so it is
 * unit-testable: it depends only on `now`, the prompt and the day's facts (from `data`, else from
 * the snapshot text, else nothing). It never throws and never touches the network.
 *
 * `kind` shapes the answer: 'chat' (default) is a short coach reply, 'script' a few spoken lines
 * for the script player, 'plan' the order of the rest of the day.
 */
export function localCoachReply(input: LocalCoachInput): string {
  // `now` is the location wall clock (its calendar fields are all that is read).
  const now = input.now || wall();
  const prompt = String(input.prompt || '').trim();
  const kind = input.kind || 'chat';
  // An explicit clock is authoritative; without one the snapshot's own time (built for this request) is used.
  const parsed = parseSnapshot(String(input.snapshot || ''), now, !input.now);
  const f: DayFacts = input.data ? { ...parsed, ...factsFromData(input.data, now) } : parsed;
  if (input.name) f.name = input.name;
  const data = input.data;
  const intent = intentOf(prompt);
  const part = PART_LINES[dayPart(f.nowMin)];
  const rules = data ? engineLine(data, now, intent) : { line: null, instruction: null };
  const coachLine = rules.line || (data ? initiativeLine(data, now) : null) || part;
  const todo = rules.instruction || instruction(f, intent);

  if (kind === 'plan') {
    const schedule = data ? scheduleLine(data, now) : null;
    const toBed = f.bedMin - f.nowMin;
    const next = f.nextThing
      ? `Next on your schedule: ${f.nextThing}.`
      : `Bedtime is at ${clock(f.bedMin)}${toBed > 0 ? `, ${hm(toBed)} from now` : ''}.`;
    const lines = [`${f.name}, here is the plan from where you stand at ${timeAnchor(f, now)}.`, statusLine(f), schedule || next, `First move: ${todo}`];
    lines.push(f.openTask ? `After that, "${f.openTask}" gets a 25-minute block.` : 'After that, take the next open item for a 25-minute block.');
    const openHabits = f.habitsTotal - f.habitsDone;
    if (openHabits > 0) lines.push(`${openHabits} habit${openHabits === 1 ? '' : 's'} still open — the smallest one before ${clock(f.bedMin - 120)}.`);
    return lines.join(' ');
  }

  if (kind === 'script') {
    const theme = intent === 'workout' ? 'training' : intent === 'sleep' ? 'night' : intent === 'focus' ? 'focus' : 'reset';
    const closer = theme === 'training' ? 'Breathe. Brace. One more rep than you planned.' : theme === 'night' ? 'Slow the breath, drop the shoulders, let the day close.' : theme === 'focus' ? 'One task. One timer. Nothing else until it rings.' : 'Small steps, kept promises, steady pace. That is the whole method.';
    return [
      `${f.name}. It is ${timeAnchor(f, now)}.`,
      part,
      statusLine(f),
      coachLine,
      todo,
      f.nextThing ? `Your next thing is ${f.nextThing} — be ready before it arrives.` : `Bedtime is at ${clock(f.bedMin)}; everything you want from today happens before then.`,
      closer,
      'Now go.',
    ].join('\n');
  }

  const lines = [`${f.name}, it is ${timeAnchor(f, now)}. ${statusLine(f)}`, coachLine, todo];
  if (f.nextThing && !/next/i.test(coachLine)) lines.push(`Next on your schedule: ${f.nextThing}.`);
  return lines.join(' ');
}
