/**
 * v5.5 challenge engine — pure functions (no DOM) for the multi-challenge system.
 *
 * A challenge starts TODAY with a live timer and asks for one check-in per day. Two modes:
 *   • strict   — one missed day restarts the run (the "hard" model). Rest days are not allowed.
 *   • flexible — up to 3 missed "free days" and explicit rest days; the run only extends.
 *                A 4th missed day fails it and it must be restarted.
 * Research-backed choice: a single missed day does not materially affect habit formation (Lally et
 * al., 2010), so most templates are forgiving; streak-breaking apps are the ones people quit.
 */
import type { Challenge, ChallengeCategory, ChallengeDayStatus, ChallengeMode, ChallengeStatus } from '../types/core';
import { now as clockNow, realNowMs, wallOf } from './clock';
import { addDays, keyDiffDays, toDateKey } from './date';

export const FLEX_GRACE_DAYS = 3;
/** Shortest / longest challenge a user may build. */
export const MIN_CHALLENGE_DAYS = 3;
export const MAX_CHALLENGE_DAYS = 365;
/** Most challenges people can run in parallel before consistency drops. */
export const MAX_ACTIVE_CHALLENGES = 3;

export interface ChallengeTemplate {
  id: string;
  title: string;
  days: number;
  category: ChallengeCategory;
  mode: ChallengeMode;
  tagline: string;
  rules: string[];
  /** 1 = starter, 2 = serious, 3 = brutal */
  hardness: 1 | 2 | 3;
}

export const CHALLENGE_TEMPLATES: ChallengeTemplate[] = [
  // ---- discipline ----
  { id: 'morning-7', title: '7-Day Morning Protocol', days: 7, category: 'discipline', mode: 'flexible', tagline: 'Own the first hour and the day follows.', rules: ['Out of bed on the first alarm — no snooze', 'Make the bed within 60 seconds', '10 minutes of daylight before any screen', 'No phone for the first 30 minutes'], hardness: 1 },
  { id: 'iron-75', title: 'Iron 75', days: 75, category: 'discipline', mode: 'strict', tagline: 'The brutal one. Miss a day, start again.', rules: ['45 minutes of training every day', 'No junk food and no sugary drinks', 'Read 10 pages of a real book', '3 litres of water, done before 8 pm', 'One progress photo every day'], hardness: 3 },
  { id: 'no-spend-30', title: '30-Day No-Spend', days: 30, category: 'discipline', mode: 'flexible', tagline: 'Only essentials for a month. Watch the savings grow.', rules: ['Nothing beyond food, transport and bills', 'Log every expense the moment you pay', 'Wait 48 hours before buying any "want"'], hardness: 2 },
  // ---- health ----
  { id: 'cold-30', title: '30-Day Cold Finish', days: 30, category: 'health', mode: 'flexible', tagline: 'End every shower with 60 seconds of cold.', rules: ['Finish every shower with 60 seconds of cold water', 'Log it the moment you step out', 'A rest day is allowed — never two in a row'], hardness: 2 },
  { id: 'no-sugar-21', title: '21-Day No Sugar', days: 21, category: 'health', mode: 'flexible', tagline: 'Reset your taste buds in three weeks.', rules: ['No sweets, pastries or candy', 'No sugary drinks — water, tea or black coffee', 'Read every label before you eat something packaged'], hardness: 2 },
  { id: 'hydration-10', title: '10-Day Hydration Reset', days: 10, category: 'health', mode: 'flexible', tagline: 'Three litres, every day, before 8 pm.', rules: ['Drink 500 ml within 10 minutes of waking', '3 litres of water before 8 pm', 'No sugary drinks'], hardness: 1 },
  { id: 'sleep-14', title: '14-Day Sleep Discipline', days: 14, category: 'health', mode: 'flexible', tagline: 'Same bedtime, every night, no screens before sleep.', rules: ['In bed at the same time every night', 'No screens in the last 60 minutes before bed', '7.5 hours in bed, measured by the app'], hardness: 2 },
  // ---- fitness ----
  { id: 'strength-30', title: '30-Day Strength Base', days: 30, category: 'fitness', mode: 'flexible', tagline: 'A daily push and pull base, whatever else happens.', rules: ['100 push-ups and 50 squats split through the day', 'One proper training session', 'Hit your protein goal'], hardness: 2 },
  { id: 'walk-21', title: '21-Day 10k Walk', days: 21, category: 'fitness', mode: 'flexible', tagline: '10,000 steps, every single day.', rules: ['10,000 steps every day', 'Log them before 10 pm', 'A rest day is allowed — never two in a row'], hardness: 1 },
  // ---- mind ----
  { id: 'stoic-7', title: '7-Day Stoic Mind', days: 7, category: 'mind', mode: 'flexible', tagline: 'No complaining. One quote. Three gratitudes.', rules: ['No complaining all day — reframe instead', 'Read one Stoic quote every morning', 'Write 3 gratitudes before sleeping'], hardness: 1 },
  { id: 'deep-work-14', title: '14-Day Deep Work', days: 14, category: 'mind', mode: 'flexible', tagline: '90 minutes of real work before noon, phone in another room.', rules: ['90 minutes of deep work before noon', 'Phone in another room while working', 'Log the focus minutes in Core'], hardness: 2 },
  { id: 'reading-30', title: '30-Day Reading Habit', days: 30, category: 'mind', mode: 'flexible', tagline: '20 pages a day — 600 pages in a month.', rules: ['Read 20 pages every day', 'Phone in another room while reading', 'Write one sentence about what you read'], hardness: 1 },
  { id: 'still-mind-21', title: '21-Day Still Mind', days: 21, category: 'mind', mode: 'flexible', tagline: 'Ten minutes of stillness a day.', rules: ['10 minutes of meditation every day', 'Three mindful breaths before every meal', 'One line in the journal at night'], hardness: 1 },
  // ---- digital ----
  { id: 'digital-sunset-14', title: '14-Day Digital Sunset', days: 14, category: 'digital', mode: 'flexible', tagline: 'Phone away one hour before bed.', rules: ['Phone on the charger 60 minutes before bed', 'No short video apps at all', 'Log your screen time every evening'], hardness: 2 },
  { id: 'dopamine-7', title: '7-Day Dopamine Reset', days: 7, category: 'digital', mode: 'strict', tagline: 'One week without the quick hits.', rules: ['No short video, no junk food, no gaming', '20-minute walk without the phone', 'Cold finish every shower'], hardness: 2 },
];

export const CHALLENGE_CATEGORIES: Array<{ id: ChallengeCategory; label: string }> = [
  { id: 'discipline', label: 'Discipline' },
  { id: 'health', label: 'Health' },
  { id: 'fitness', label: 'Fitness' },
  { id: 'mind', label: 'Mind' },
  { id: 'digital', label: 'Digital' },
  { id: 'custom', label: 'Custom' },
];

export function templateById(id: string | undefined | null): ChallengeTemplate | null {
  return CHALLENGE_TEMPLATES.find((t) => t.id === id) || null;
}

export interface NewChallengeInput {
  title: string;
  days: number;
  rules: string[];
  mode: ChallengeMode;
  category: ChallengeCategory;
  templateId?: string;
}

/** Builds a challenge that starts right now — the live timer runs from this moment. */
export function buildChallenge(input: NewChallengeInput, nowIso = clockNow().toISOString()): Challenge {
  const days = Math.max(MIN_CHALLENGE_DAYS, Math.min(MAX_CHALLENGE_DAYS, Math.round(Number(input.days) || 30)));
  return {
    id: `chg_${realNowMs().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    title: input.title.trim().slice(0, 80) || `${days}-Day Challenge`,
    days,
    category: input.category,
    mode: input.mode,
    startDate: toDateKey(wallOf(new Date(nowIso))),
    startedAt: nowIso,
    rules: input.rules.map((r) => r.trim()).filter(Boolean).slice(0, 8),
    ...(input.templateId ? { templateId: input.templateId } : {}),
    log: {},
    resets: 0,
    bestRun: 0,
    status: 'active',
    createdAt: nowIso,
  };
}

export const CHALLENGE_MILESTONES = [3, 7, 14, 21, 30, 50, 75, 100, 150, 200, 365];

export function milestonesHit(daysDone: number): number[] {
  return CHALLENGE_MILESTONES.filter((m) => m <= daysDone);
}

export interface ChallengeProgress {
  id: string;
  status: ChallengeStatus;
  /** Days that count toward the goal right now (strict: the current run; flexible: all done days). */
  daysDone: number;
  /** Consecutive kept days (done or rest) ending today or yesterday. */
  run: number;
  missed: number;
  freeUsed: number;
  freeLeft: number;
  todayStatus?: ChallengeDayStatus;
  todayKept: boolean;
  todayIsRest: boolean;
  /** True when a rest day may be logged today (flexible mode, not already resting yesterday). */
  canRest: boolean;
  /** 1-based calendar position of today since startDate. */
  calendarDay: number;
  projectedEnd: string;
  daysUntilEnd: number;
  progressPct: number;
  completed: boolean;
  failed: boolean;
  /** The day the current run started (strict: the day after the last miss). */
  runStartDate: string;
  /** Milestones reached so far (3, 7, 14, 21, 30 …) — each is celebrated once. */
  milestones: number[];
}

function countDone(log: Record<string, ChallengeDayStatus>): number {
  let n = 0;
  for (const v of Object.values(log)) if (v === 'done') n++;
  return n;
}

/**
 * Evaluates a challenge from its log. Days between startDate and yesterday without an entry count
 * as missed; today only counts once the user checks in. Finished challenges are summarised.
 */
export function evaluateChallenge(ch: Challenge, today: string): ChallengeProgress {
  const calendarDay = Math.max(1, keyDiffDays(ch.startDate, today) + 1);
  if (ch.status !== 'active') {
    const done = ch.finalDays ?? countDone(ch.log);
    return {
      id: ch.id, status: ch.status, daysDone: done, run: 0, missed: 0, freeUsed: 0, freeLeft: 0,
      todayStatus: undefined, todayKept: false, todayIsRest: false, canRest: false, calendarDay,
      projectedEnd: ch.endedAt ? toDateKey(wallOf(new Date(ch.endedAt))) : today, daysUntilEnd: 0,
      progressPct: Math.min(100, Math.round((done / Math.max(1, ch.days)) * 100)), completed: ch.status === 'completed', failed: ch.status === 'failed',
      runStartDate: ch.startDate, milestones: milestonesHit(done),
    };
  }
  let done = 0;
  let run = 0;
  let missed = 0;
  let runStart = ch.startDate;
  const past = keyDiffDays(ch.startDate, today);
  for (let i = 0; i < past; i++) {
    const d = addDays(ch.startDate, i);
    const st = ch.log[d];
    if (st === 'done') {
      done++;
      run++;
    } else if (st === 'rest') {
      run++;
    } else {
      missed++;
      run = 0;
      runStart = addDays(d, 1);
    }
  }
  const todayStatus = ch.log[today];
  if (todayStatus === 'done') {
    done++;
    run++;
  } else if (todayStatus === 'rest') {
    run++;
  }
  // strict counts the unbroken run (today's rest cannot exist there); flexible counts every done day
  const daysDone = ch.mode === 'strict' ? run : done;
  const freeUsed = ch.mode === 'flexible' ? Math.min(missed, FLEX_GRACE_DAYS) : 0;
  const failed = ch.mode === 'flexible' && missed > FLEX_GRACE_DAYS;
  const remaining = Math.max(0, ch.days - daysDone);
  const restYesterday = ch.log[addDays(today, -1)] === 'rest';
  const todayKept = todayStatus === 'done' || todayStatus === 'rest';
  return {
    id: ch.id,
    status: failed ? 'failed' : 'active',
    daysDone,
    run,
    missed,
    freeUsed,
    freeLeft: ch.mode === 'flexible' ? Math.max(0, FLEX_GRACE_DAYS - missed) : 0,
    todayStatus,
    todayKept,
    todayIsRest: todayStatus === 'rest',
    canRest: ch.mode === 'flexible' && !todayKept && !restYesterday && !failed,
    calendarDay,
    projectedEnd: addDays(today, remaining),
    daysUntilEnd: remaining,
    progressPct: Math.min(100, Math.round((daysDone / Math.max(1, ch.days)) * 100)),
    completed: daysDone >= ch.days,
    failed,
    runStartDate: runStart,
    milestones: milestonesHit(daysDone),
  };
}

export type CalendarCellStatus = ChallengeDayStatus | 'missed' | 'today' | 'future';

export interface CalendarCell {
  date: string;
  status: CalendarCellStatus;
  /** 1-based position since startDate. */
  n: number;
}

/**
 * How a past day without an entry shows: strict = missed; flexible = "free" while grace lasts, then
 * missed. Today shows its own status; the future is "future".
 */
export function dayCellStatus(ch: Challenge, date: string, today: string): CalendarCellStatus {
  if (date > today) return 'future';
  const logged = ch.log[date];
  if (logged) return logged;
  if (date === today) return 'today';
  if (ch.mode === 'strict') return 'missed';
  let seen = 0;
  const upto = keyDiffDays(ch.startDate, date);
  for (let i = 0; i <= upto; i++) if (!ch.log[addDays(ch.startDate, i)]) seen++;
  return seen <= FLEX_GRACE_DAYS ? 'free' : 'missed';
}

/** Grid from startDate until the projected end (never shorter than the plan), for the day dots. */
export function challengeCalendar(ch: Challenge, progress: ChallengeProgress, today: string): CalendarCell[] {
  const cells: CalendarCell[] = [];
  const count = Math.max(ch.days, progress.calendarDay, keyDiffDays(ch.startDate, progress.projectedEnd) + 1);
  for (let i = 0; i < count; i++) {
    const date = addDays(ch.startDate, i);
    cells.push({ date, n: i + 1, status: dayCellStatus(ch, date, today) });
  }
  return cells;
}

/** A short, local coach line for the current state — no AI call needed. */
export function challengeCoachLine(p: ChallengeProgress, title: string): string {
  const pct = p.progressPct;
  if (p.completed) return `${title} — done. Every single day earned. That is who you are now.`;
  if (p.failed) return `${title} slipped past the free days. No guilt — restart it today, a day earlier than tomorrow.`;
  if (p.todayKept) {
    if (p.todayIsRest) return `Rest day on ${title} — taken on purpose, not by accident. Tomorrow you go again.`;
    if (p.milestones.length) return `Day ${p.daysDone} of ${title} is banked. Milestone ${p.milestones[p.milestones.length - 1]} behind you — tomorrow is just one more rep.`;
    return `Day ${p.daysDone} of ${title} banked. ${p.daysUntilEnd === 0 ? 'That was the last one.' : `${p.daysUntilEnd} to go.`} Same time tomorrow.`;
  }
  if (p.calendarDay === 1) return `${title} starts now. Do today's rules and check in — day one is the one that matters most.`;
  if (pct >= 66) return `${pct}% through ${title}. Most people quit right here. Check in today and separate yourself.`;
  if (pct >= 33) return `A third of ${title} is behind you. Today is just one more check-in.`;
  return `${title}, day ${p.daysDone + 1}. Keep it small: do the rules, then check in.`;
}

/** Badge-style XP weight of a challenge (longer and strict are worth more). */
export function challengeXpWeight(c: { days: number; mode: ChallengeMode }): number {
  return Math.max(1, Math.round(c.days / 10) * (c.mode === 'strict' ? 2 : 1));
}

export function activeChallenges(list: Challenge[] | undefined): Challenge[] {
  return (list || []).filter((c) => c.status === 'active');
}

export function templatesByCategory(): Array<{ id: ChallengeCategory; label: string; items: ChallengeTemplate[] }> {
  return CHALLENGE_CATEGORIES.filter((c) => c.id !== 'custom').map((c) => ({ ...c, items: CHALLENGE_TEMPLATES.filter((t) => t.category === c.id) }));
}
