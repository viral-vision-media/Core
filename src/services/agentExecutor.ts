/**
 * Agent action executor — runs the tool calls a model emitted against the Core store.
 * Plain TypeScript (no React): App.tsx wraps it in a hook and feeds it the latest data.
 * Every argument is validated and clamped; unknown tools are ignored.
 */
import type { AgentMemoryCategory, CoreData, DailyChecklist, HabitCategory, HabitFrequency, MealType, NavTab, ReminderCategory, ReminderFrequency, RewardRequirement, ScriptKind, Stake, Strictness, TaskPriority, ActivityVerdict, FoodTiming } from '../types/core';
import { activeChallenges, CHALLENGE_TEMPLATES, evaluateChallenge, MAX_ACTIVE_CHALLENGES, templateById } from '../utils/challengeEngine';
import type { useCoreStore } from '../store/useCoreStore';
import { AGENT_TOOL_NAMES, type AgentAction } from '../services/agentTools';
import { focusActions } from '../utils/focusTimer';
import { playByRequest, stopMusic, type ProceduralKind } from '../utils/music';
import { emit } from '../utils/appBus';
import { normalizeHhmmList } from '../utils/medicines';
import { addDays, toDateKey, weekStartKey } from '../utils/date';
import { getRandomStoicQuote } from '../data/stoic';
import { habitMissedPeriods, isReminderDueOn, outcomeStats } from '../utils/recurrence';

export type StoreApi = ReturnType<typeof useCoreStore>;

const VALID_TABS = new Set<NavTab>([
  'today', 'discipline', 'quit', 'habits', 'counters', 'tasks', 'routines', 'goals', 'water', 'breathing', 'gym',
  'sleep', 'meals', 'timers', 'reminders', 'ai', 'charts', 'focus', 'journal', 'journey', 'settings', 'medicines', 'music', 'scripts',
]);
export { VALID_TABS };

const REMINDER_CATEGORIES = new Set<ReminderCategory>(['Water', 'Breathing', 'Gym', 'Focus', 'Sleep', 'Stoic', 'Meal', 'Care', 'Room', 'Wake', 'Posture', 'Medicine', 'Activity', 'General']);
const SCRIPT_KINDS = new Set<ScriptKind>(['motivation', 'morning', 'night', 'bedtime', 'workout', 'meditation', 'breathing', 'habit', 'custom']);
const PLACES = ['Home', 'Gym', 'Office', 'School', 'Outside', 'Other'] as const;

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

/** Matches by every query word appearing in the item text (starts-with wins, then "some word starts with"). */
function matchBy<T>(list: T[], textOf: (t: T) => string, raw: unknown): T | undefined {
  const q = String(raw || '').trim().toLowerCase();
  if (!q) return undefined;
  const words = q.split(/\s+/).filter(Boolean);
  const includes = (t: T) => {
    const hay = textOf(t).toLowerCase();
    return words.every((w) => hay.includes(w)) || hay.includes(q);
  };
  const starts = list.find((t) => textOf(t).toLowerCase().startsWith(q));
  return starts || list.find(includes) || list.find((t) => textOf(t).toLowerCase().split(/\s+/).some((w) => w.startsWith(words[0])));
}

function matchTitle<T extends { title: string }>(list: T[], raw: unknown): T | undefined {
  return matchBy(list, (t) => t.title, raw);
}

function matchStake(list: Stake[] | undefined, raw: unknown): Stake | undefined {
  return matchBy(list || [], (t) => t.rule, raw);
}

function hhmmNow(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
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

export function executeAgentActions(actions: AgentAction[], data: CoreData, store: StoreApi): string[] {
  const today = toDateKey();
  const labels: string[] = [];
  for (const action of actions) {
    if (!action || !AGENT_TOOL_NAMES.has(action.name)) continue;
    const a = action.args || {};
    try {
      switch (action.name) {
        case 'log_water': {
          const amt = Math.round(clamp(a.amountMl, 50, 2000, 250));
          store.addWater(today, amt);
          labels.push(`+${amt}ml water`);
          break;
        }
        case 'add_habit': {
          const title = String(a.title || '').trim().slice(0, 80);
          if (title) {
            const type = a.type === 'target' ? 'target' : 'boolean';
            const freq = ['weekly', 'monthly'].includes(String(a.frequency)) ? (String(a.frequency) as 'weekly' | 'monthly') : 'daily';
            store.addHabit({
              title,
              category: (['Health', 'Mind', 'Work', 'Growth'].includes(String(a.category)) ? String(a.category) : 'Health') as HabitCategory,
              type,
              target: type === 'target' ? Math.max(1, clamp(a.target, 1, 10000, 10)) : freq === 'daily' ? 1 : Math.max(1, clamp(a.target, 1, 30, 3)),
              unit: type === 'target' ? String(a.unit || 'min').slice(0, 20) : 'done',
              frequency: freq,
            });
            labels.push(`Added ${freq} habit: ${title}`);
          }
          break;
        }
        case 'toggle_habit': {
          const match = matchTitle(data.habits, a.titleMatch);
          if (match) {
            const done = Boolean(a.completed);
            store.setHabitValue(today, match.id, done ? (match.type === 'boolean' ? 1 : match.target) : 0);
            labels.push(`${done ? 'Completed' : 'Unchecked'}: ${match.title}`);
          }
          break;
        }
        case 'add_task': {
          const title = String(a.title || '').trim().slice(0, 120);
          if (title) {
            store.addTask({
              title,
              priority: (['High', 'Medium', 'Low'].includes(String(a.priority)) ? String(a.priority) : 'Medium') as TaskPriority,
              category: String(a.category || 'Personal').slice(0, 30),
              dueDate: /^\d{4}-\d{2}-\d{2}$/.test(String(a.dueDate || '')) ? String(a.dueDate) : today,
            });
            labels.push(`Added task: ${title}`);
          }
          break;
        }
        case 'complete_task': {
          const match = matchTitle(data.tasks.filter((t) => !t.completed), a.titleMatch);
          if (match) {
            store.toggleTask(match.id);
            labels.push(`Done: ${match.title}`);
          }
          break;
        }
        case 'add_counter': {
          const title = String(a.title || '').trim().slice(0, 80);
          if (title) {
            store.addCounter({ title, unit: String(a.unit || (a.type === 'streak' ? 'days' : 'times')).slice(0, 20), step: Math.max(1, clamp(a.step, 1, 1000, 1)), value: 0, goal: a.goal ? clamp(a.goal, 1, 1e9, 10) : undefined, kind: a.type === 'streak' ? 'streak' : 'count' });
            labels.push(`Added counter: ${title}`);
          }
          break;
        }
        case 'update_counter': {
          const match = matchTitle(data.counters, a.titleMatch);
          if (match) {
            const delta = clamp(a.delta, -100000, 100000, 1);
            store.stepCounter(match.id, delta);
            labels.push(`${match.title}: ${delta > 0 ? `+${delta}` : delta}`);
          }
          break;
        }
        case 'log_mood_energy': {
          const patch: { mood?: number; energy?: number } = {};
          if (a.mood !== undefined) patch.mood = Math.round(clamp(a.mood, 1, 5, 3));
          if (a.energy !== undefined) patch.energy = Math.round(clamp(a.energy, 1, 5, 3));
          store.updateDailyMetrics(today, patch);
          labels.push('Logged mood/energy');
          break;
        }
        case 'log_sleep': {
          const hours = clamp(a.hours, 0, 16, 7.5);
          const patch: { sleepHours: number; sleepQuality?: number } = { sleepHours: round1(hours) };
          if (a.quality !== undefined) patch.sleepQuality = Math.round(clamp(a.quality, 1, 5, 3));
          store.updateDailyMetrics(today, patch);
          labels.push(`Sleep: ${round1(hours)}h`);
          break;
        }
        case 'log_workout': {
          const minutes = Math.round(clamp(a.minutes, 1, 600, 20));
          store.addWorkoutMinutes(today, minutes, String(a.workoutType || 'Workout').slice(0, 60));
          labels.push(`Workout: +${minutes}m`);
          break;
        }
        case 'log_screen_time': {
          const hours = clamp(a.hours, 0, 24, 0);
          store.updateDailyMetrics(today, { screenTimeHours: round1(hours) });
          labels.push(`Screen time: ${round1(hours)}h`);
          break;
        }
        case 'log_steps': {
          const steps = Math.round(clamp(a.steps, 0, 200000, 0));
          store.updateDailyMetrics(today, { steps });
          labels.push(`Steps: ${steps}`);
          break;
        }
        case 'add_reminder': {
          const title = String(a.title || '').trim().slice(0, 100);
          const time = toHhmm(a.time) || '09:00';
          const catRaw = String(a.category || 'General');
          const cat = (REMINDER_CATEGORIES.has(catRaw as ReminderCategory) ? catRaw : 'General') as ReminderCategory;
          if (title && data.reminders.length < 60) {
            const repeat = Array.isArray(a.repeatDays) ? a.repeatDays.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6) : undefined;
            store.addReminder({
              title,
              category: cat,
              time,
              intervalMinutes: Math.round(clamp(a.intervalMinutes, 0, 720, 0)),
              enabled: true,
              strict: ['Water', 'Breathing', 'Gym', 'Sleep', 'Wake', 'Room', 'Medicine', 'Activity'].includes(cat),
              speakAI: true,
              repeatDays: repeat && repeat.length && repeat.length < 7 ? [...new Set(repeat)] : undefined,
              oneOffDate: /^\d{4}-\d{2}-\d{2}$/.test(String(a.oneOffDate || '')) ? String(a.oneOffDate) : undefined,
              dayOfMonth: Math.round(clamp(a.dayOfMonth, 1, 28, 1)),
              frequency: (['weekly', 'monthly', 'once'].includes(String(a.frequency)) ? String(a.frequency) : repeat && repeat.length && repeat.length < 7 ? 'weekly' : 'daily') as ReminderFrequency,
              aiNote: String(a.aiNote || '').trim().slice(0, 160) || undefined,
              createdByAi: true,
            });
            labels.push(`Reminder "${title}" at ${time}`);
          }
          break;
        }
        case 'make_todo_list': {
          const raw = Array.isArray(a.items) ? a.items : [];
          const titles = raw.map((t) => String(t ?? '').trim().slice(0, 120)).filter(Boolean).slice(0, 12);
          const priority = ['High', 'Medium', 'Low'].includes(String(a.priority)) ? (String(a.priority) as TaskPriority) : 'Medium';
          const due = /^\d{4}-\d{2}-\d{2}$/.test(String(a.dueDate || '')) ? String(a.dueDate) : toDateKey();
          if (!titles.length) {
            labels.push('Nothing to add — the list looked empty.');
            break;
          }
          for (const title of titles) store.addTask({ title, priority, category: 'Personal', dueDate: due });
          labels.push(`Added ${titles.length} tasks to the to-do list`);
          break;
        }
        case 'build_routine': {
          const period = String(a.period).toLowerCase().includes('evening') ? 'Evening' : 'Morning';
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
          if (!steps.length) {
            labels.push('No steps were given for the routine.');
            break;
          }
          store.addRoutine({ title: `${period} flow`, period, steps });
          labels.push(`Built a ${period} routine with ${steps.length} steps`);
          break;
        }
        case 'motivate_me': {
          const focus = String(a.focus || 'discipline').slice(0, 60);
          const q = getRandomStoicQuote();
          labels.push(`“${q.text}” — ${q.author}. Applied to ${focus} right now.`);
          break;
        }
        case 'remove_habit': {
          const match = matchTitle(data.habits, a.titleMatch);
          if (match) {
            store.deleteHabit(match.id);
            labels.push(`Removed habit: ${match.title}`);
          }
          break;
        }
        case 'remove_task': {
          const match = matchTitle(data.tasks, a.titleMatch);
          if (match) {
            store.deleteTask(match.id);
            labels.push(`Removed task: ${match.title}`);
          }
          break;
        }
        case 'remove_reminder': {
          const match = matchTitle(data.reminders, a.titleMatch);
          if (match) {
            store.deleteReminder(match.id);
            labels.push(`Removed reminder: ${match.title}`);
          }
          break;
        }
        // ---- v5 ----
        case 'set_habit_frequency': {
          const match = matchTitle(data.habits, a.titleMatch);
          const freq = ['weekly', 'monthly'].includes(String(a.frequency)) ? (String(a.frequency) as HabitFrequency) : 'daily';
          if (match) {
            const target = freq === 'daily' ? (match.type === 'boolean' ? 1 : match.target) : Math.max(1, clamp(a.target, 1, 30, match.type === 'boolean' ? 3 : match.target));
            store.updateHabit(match.id, { frequency: freq, target });
            labels.push(`${match.title} is now ${freq}${freq === 'daily' ? '' : ` · ${target} per ${freq === 'weekly' ? 'week' : 'month'}`}`);
          }
          break;
        }
        case 'log_reminder_done': {
          const match = matchTitle(data.reminders, a.titleMatch);
          if (match) {
            const status = a.status === 'skipped' ? 'skipped' : 'done';
            store.logReminderOutcome(match.id, status, 'manual');
            labels.push(`${status === 'done' ? 'Done' : 'Skipped'}: ${match.title}`);
          }
          break;
        }
        case 'review_missed': {
          const today = toDateKey();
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
          if (!missedReminders.length && !missedHabits.length) {
            labels.push(`Nothing missed ${scope}: ${stats.done} reminder${stats.done === 1 ? '' : 's'} done, 0 missed.`);
          } else {
            labels.push(`Missed ${scope}: ${missedReminders.length ? `${missedReminders.length} reminder${missedReminders.length === 1 ? '' : 's'} (${missedReminders.slice(0, 4).join('; ')}${missedReminders.length > 4 ? ', …' : ''})` : 'no reminders'}; ${missedHabits.length ? `${missedHabits.length} habit${missedHabits.length === 1 ? '' : 's'} (${missedHabits.slice(0, 4).join('; ')})` : 'no habits'}.`);
          }
          break;
        }
        case 'log_meal': {
          const type = (['Breakfast', 'Lunch', 'Dinner', 'Snack'].includes(String(a.type)) ? String(a.type) : 'Snack') as MealType;
          const desc = String(a.description || '').trim().slice(0, 200);
          if (desc) {
            store.addMeal({
              date: today,
              type,
              description: desc,
              calories: a.calories ? clamp(a.calories, 0, 20000, 0) : undefined,
              proteinGrams: a.proteinGrams ? clamp(a.proteinGrams, 0, 1000, 0) : undefined,
              carbsGrams: a.carbsGrams ? clamp(a.carbsGrams, 0, 2000, 0) : undefined,
              fatGrams: a.fatGrams ? clamp(a.fatGrams, 0, 500, 0) : undefined,
              time: hhmmNow(),
            });
            labels.push(`Logged ${type}: ${desc.slice(0, 40)}`);
          }
          break;
        }
        case 'log_care': {
          const item = String(a.item || '') as keyof DailyChecklist;
          const allowedCare: Array<keyof DailyChecklist> = ['bath', 'skincareAm', 'skincarePm', 'makeBed', 'openWindows', 'cleanRoom', 'sunlight', 'coldShower', 'stepsDone', 'brushAm', 'brushEve', 'brushNight', 'faceWashAm', 'faceWashEve', 'faceWashNight'];
          if (allowedCare.includes(item)) {
            const done = a.done === undefined ? true : Boolean(a.done);
            store.toggleCareCheck(today, item, done);
            labels.push(`${item}: ${done ? 'done' : 'pending'}`);
          }
          break;
        }
        case 'log_shampoo': {
          store.logShampooWash(/^\d{4}-\d{2}-\d{2}$/.test(String(a.date || '')) ? String(a.date) : today);
          labels.push('Logged shampoo wash');
          break;
        }
        case 'log_book_pages': {
          const pages = Math.round(clamp(a.pages, 1, 2000, 10));
          const books = data.books || [];
          const needle = String(a.bookTitle || '').toLowerCase();
          const target = (needle ? books.find((b) => b.title.toLowerCase().includes(needle)) : undefined) || books.find((b) => !b.completed) || books[0];
          if (target) {
            store.logBookPages(target.id, pages, today);
            labels.push(`+${pages} pages in ${target.title}`);
          } else {
            store.updateDailyMetrics(today, { pagesRead: (data.dailyLogs[today]?.pagesRead || 0) + pages });
            labels.push(`+${pages} pages read`);
          }
          break;
        }
        case 'add_custom_alarm': {
          const label = String(a.label || 'Alarm').trim().slice(0, 80);
          const time = toHhmm(a.time);
          if (time) {
            store.addCustomAlarm({ label, time, enabled: true, soundId: data.settings.alarmSoundId, soundName: data.settings.alarmSoundName, boostGain: clamp(a.boostGain, 1, 2.8, 2.4), hardUnlock: a.hardUnlock !== false });
            labels.push(`Alarm "${label}" at ${time}`);
          }
          break;
        }
        case 'set_alarm': {
          const patch: { wakeTime?: string; alarmEnabled?: boolean; alarmLabel?: string } = {};
          const t = toHhmm(a.time);
          if (t) patch.wakeTime = t;
          if (a.enabled !== undefined) patch.alarmEnabled = Boolean(a.enabled);
          if (a.label) patch.alarmLabel = String(a.label).slice(0, 80);
          if (Object.keys(patch).length) {
            store.updateSettings(patch);
            labels.push(`Wake alarm → ${patch.wakeTime || (patch.alarmEnabled ? 'on' : 'off')}`);
          }
          break;
        }
        case 'add_routine_step': {
          const period = a.period === 'Evening' ? 'Evening' : 'Morning';
          const title = String(a.title || '').trim().slice(0, 100);
          const rtn = data.routines.find((r) => r.period === period) || data.routines[0];
          if (title && rtn) {
            store.addRoutineStep(rtn.id, title, Math.round(clamp(a.minutes, 1, 240, 5)));
            labels.push(`${period} routine + "${title}"`);
          }
          break;
        }
        case 'add_journal': {
          store.addJournalEntry({ date: today, mood: Math.round(clamp(a.mood, 1, 5, 4)), win: String(a.win || '').slice(0, 500), lesson: String(a.lesson || '').slice(0, 500), gratitude: String(a.gratitude || '').slice(0, 500), note: String(a.note || '').slice(0, 2000) });
          labels.push('Saved journal entry');
          break;
        }
        case 'navigate_tab': {
          const raw = String(a.tab || 'today') as NavTab;
          const target: NavTab = VALID_TABS.has(raw) ? raw : 'today';
          emit('navigate', { tab: target });
          labels.push(`Opened ${target}`);
          break;
        }
        case 'log_quit_craving': {
          const q = String(a.habitMatch || '').toLowerCase();
          const match = (data.quitHabits || []).find((h) => h.title.toLowerCase().includes(q) || h.category.toLowerCase().includes(q));
          if (match) {
            if (a.outcome === 'reset') {
              store.resetQuitHabit(match.id);
              labels.push(`Reset clock: ${match.title}`);
            } else {
              store.recordCravingDefeated(match.id);
              labels.push(`Urge beaten: ${match.title} (+1)`);
            }
          }
          break;
        }
        case 'log_booster': {
          const q = String(a.titleMatch || '').toLowerCase();
          const match = (data.healthBoosters || []).find((b) => b.title.toLowerCase().includes(q));
          if (match) {
            const done = a.done === undefined ? true : Boolean(a.done);
            store.toggleBooster(today, match.id, done);
            labels.push(`${match.title}: ${done ? 'taken' : 'pending'}`);
          }
          break;
        }
        // ---- v5.5 challenges ----
        case 'challenge_checkin': {
          const q = String(a.challengeMatch || '').toLowerCase();
          const active = activeChallenges(data.challenges);
          const match = active.find((c) => !q || c.title.toLowerCase().includes(q)) || active[0];
          if (!match) break;
          const rest = Boolean(a.rest) && match.mode === 'flexible';
          if (rest) store.restChallengeDay(match.id, today);
          else store.checkInChallengeDay(match.id, today);
          const p = evaluateChallenge({ ...match, log: { ...match.log, [today]: rest ? 'rest' : 'done' }, status: 'active' }, today);
          labels.push(`${match.title}: ${rest ? 'rest day' : `day ${p.daysDone} of ${match.days} checked in`}${p.completed ? ' — COMPLETE' : ''}`);
          break;
        }
        case 'start_challenge': {
          const wanted = String(a.template || '').toLowerCase();
          const tpl = templateById(wanted) || CHALLENGE_TEMPLATES.find((t) => t.title.toLowerCase().includes(wanted));
          if (tpl && activeChallenges(data.challenges).length < MAX_ACTIVE_CHALLENGES) {
            store.startChallenge({ title: tpl.title, days: tpl.days, rules: tpl.rules, mode: tpl.mode, category: tpl.category, templateId: tpl.id });
            labels.push(`${tpl.title} started — timer running`);
          } else if (String(a.title || '').trim()) {
            store.startChallenge({ title: String(a.title), days: Math.round(Number(a.days) || 30), rules: String(a.rules || '').split(/\n|;/).map((x) => x.trim()).filter(Boolean), mode: 'flexible', category: 'custom' });
            labels.push(`${a.title} started — timer running`);
          }
          break;
        }
        case 'log_bed_escape': {
          const action = String(a.action || 'open_mission');
          if (action === 'open_mission') {
            emit('openBedEscape', {});
            labels.push('Launched 60s Bed Escape');
          } else if (action === 'out_of_bed') {
            store.recordBedEscape(today);
            labels.push('Marked OUT of bed (+1 win)');
          } else {
            store.setBedStatus(true);
            labels.push('Marked IN bed');
          }
          break;
        }
        case 'log_expense': {
          const amount = clamp(a.amount, 0.01, 1e6, 0);
          const label = String(a.label || 'Expense').trim().slice(0, 80);
          const catRaw = String(a.category || 'Other');
          if (amount > 0) {
            store.addExpense({ date: today, amount: round1(amount), label, category: (['Food', 'Needs', 'Impulse', 'Bills', 'Other'].includes(catRaw) ? catRaw : 'Other') as 'Food' | 'Needs' | 'Impulse' | 'Bills' | 'Other' });
            labels.push(`Spent ${round1(amount)}: ${label}`);
          }
          break;
        }
        case 'toggle_no_spend': {
          store.toggleNoSpendDay(today);
          labels.push('Toggled No-Spend day');
          break;
        }
        case 'lock_morning_contract': {
          const wins = (Array.isArray(a.wins) ? a.wins : []).map((w) => String(w || '').trim().slice(0, 120)).filter(Boolean);
          if (wins.length) {
            store.saveMorningContract(today, wins.slice(0, 3), true);
            labels.push(`Locked ${Math.min(3, wins.length)} Must-Wins`);
          }
          break;
        }
        case 'open_panic_reset': {
          emit('openPanic', {});
          labels.push('Opened 90s Panic Reset');
          break;
        }
        // ---- v2 ----
        case 'set_goal': {
          const goals: Record<string, string> = { waterMl: 'waterGoalMl', sleepHours: 'sleepGoalHours', focusMinutes: 'focusGoalMinutes', workoutMinutes: 'workoutGoalMinutes', calories: 'calorieGoal', proteinGrams: 'proteinGoalGrams', screenTimeHours: 'screenTimeLimitHours', pages: 'readingGoalPages', skillMinutes: 'skillGoalMinutes', dailyBudget: 'dailyBudget' };
          const key = String(a.goal || '');
          const value = clamp(a.value, 0, 100000, NaN);
          if (goals[key] && Number.isFinite(value)) {
            store.updateSettings({ [goals[key]]: value } as never);
            labels.push(`${key} goal → ${value}`);
          }
          break;
        }
        case 'set_bedtime': {
          const t = toHhmm(a.time) || toHhmm(a.bedtime);
          if (t) {
            store.updateSettings({ bedTime: t });
            labels.push(`Bedtime → ${t}`);
          }
          break;
        }
        case 'log_focus': {
          const minutes = Math.round(clamp(a.minutes, 1, 600, 25));
          logFocus(store, today, minutes, String(a.taskTitle || ''));
          labels.push(`Focus: +${minutes}m`);
          break;
        }
        case 'add_medicine': {
          const name = String(a.name || '').trim().slice(0, 80);
          const times = normalizeHhmmList(Array.isArray(a.times) ? a.times.map(String) : []);
          if (name && times.length) {
            const foodRaw = String(a.foodTiming || 'any') as FoodTiming;
            const foodTiming: FoodTiming = ['before', 'after', 'with', 'any'].includes(foodRaw) ? foodRaw : 'any';
            const weekdays = Array.isArray(a.weekdays) ? a.weekdays.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6) : undefined;
            const stock = a.stock !== undefined && a.stock !== null ? Math.round(clamp(a.stock, 0, 100000, 0)) : undefined;
            store.addMedicine({ name, dose: String(a.dose || '1 dose').slice(0, 60), purpose: String(a.purpose || '').slice(0, 160) || undefined, times, foodTiming, foodOffsetMinutes: Math.round(clamp(a.foodOffsetMinutes, 0, 180, 30)), weekdays: weekdays && weekdays.length && weekdays.length < 7 ? [...new Set(weekdays)] : undefined, startDate: today, stock, stockPerDose: 1, notes: String(a.notes || '').slice(0, 300) || undefined, enabled: true });
            labels.push(`Medicine "${name}" · ${times.length} dose${times.length > 1 ? 's' : ''}/day, ${foodTiming} food`);
          }
          break;
        }
        case 'log_medicine': {
          const needle = String(a.nameMatch || '').toLowerCase();
          const meds = data.medicines || [];
          const med = needle ? meds.find((m) => m.name.toLowerCase().includes(needle)) : meds.find((m) => m.enabled);
          if (med) {
            const times = normalizeHhmmList(med.times);
            const requested = toHhmm(a.time);
            const date = /^\d{4}-\d{2}-\d{2}$/.test(String(a.date || '')) ? String(a.date) : today;
            const logged = data.medicationLogs?.[date] || {};
            const time = requested && times.includes(requested) ? requested : times.find((t) => !logged[`${med.id}@${t}`]) || times[0];
            if (time) {
              const status = a.status === 'skipped' ? 'skipped' : 'taken';
              store.logDose(date, med.id, time, status);
              labels.push(`${med.name} ${time}: ${status}`);
            }
          }
          break;
        }
        case 'update_medicine': {
          const needle = String(a.nameMatch || '').toLowerCase();
          const med = (data.medicines || []).find((m) => m.name.toLowerCase().includes(needle));
          if (med) {
            const patch: Partial<typeof med> = {};
            if (Array.isArray(a.times)) {
              const times = normalizeHhmmList(a.times.map(String));
              if (times.length) patch.times = times;
            }
            if (['before', 'after', 'with', 'any'].includes(String(a.foodTiming || ''))) patch.foodTiming = a.foodTiming as FoodTiming;
            if (a.stock !== undefined && a.stock !== null) patch.stock = Math.round(clamp(a.stock, 0, 100000, 0));
            if (a.enabled !== undefined) patch.enabled = Boolean(a.enabled);
            if (a.notes !== undefined) patch.notes = String(a.notes).slice(0, 300);
            if (/^\d{4}-\d{2}-\d{2}$/.test(String(a.date || ''))) patch.endDate = String(a.date);
            if (Object.keys(patch).length) {
              store.updateMedicine(med.id, patch);
              labels.push(`Updated ${med.name}`);
            }
          }
          break;
        }
        case 'remove_medicine': {
          const needle = String(a.nameMatch || '').toLowerCase();
          const med = (data.medicines || []).find((m) => m.name.toLowerCase().includes(needle));
          if (med) {
            store.deleteMedicine(med.id);
            labels.push(`Removed ${med.name}`);
          }
          break;
        }
        case 'log_activity': {
          const activity = String(a.activity || '').trim().slice(0, 200);
          if (activity) {
            const now = new Date();
            const v = String(a.verdict || '') as ActivityVerdict;
            store.addActivitySample({ at: now.toISOString(), date: today, hour: now.getHours(), activity, verdict: ['good', 'neutral', 'bad', 'unclear'].includes(v) ? v : 'neutral', note: String(a.note || '').slice(0, 300) || undefined, source: 'user' });
            labels.push(`Logged: ${activity.slice(0, 40)}`);
          }
          break;
        }
        case 'ask_check_in': {
          emit('openCheckIn', { prompt: String(a.prompt || '').slice(0, 200) || undefined });
          labels.push('Asked: what are you doing right now?');
          break;
        }
        case 'play_music': {
          const scope = String(a.scope || '') as never;
          const proc = String(a.procedural || '') as ProceduralKind;
          labels.push(playByRequest({ scope: ['workout', 'meditation', 'focus', 'sleep', 'general'].includes(scope) ? scope : undefined, trackName: String(a.trackName || ''), procedural: ['epic', 'calm', 'focus', 'sleep'].includes(proc) ? proc : undefined }, data.musicTracks));
          emit('musicChanged', {});
          break;
        }
        case 'stop_music': {
          stopMusic();
          emit('musicChanged', {});
          labels.push('Music stopped');
          break;
        }
        case 'save_script': {
          const title = String(a.title || 'Coach Script').trim().slice(0, 100);
          const kindRaw = String(a.kind || 'motivation') as ScriptKind;
          const sections = Array.isArray(a.sections)
            ? (a.sections as Array<{ label?: string; text?: string }>).map((s) => ({ label: String(s?.label || '').slice(0, 60), text: String(s?.text || '').slice(0, 1500), pauseAfterSec: 2 })).filter((s) => s.text)
            : [];
          const text = String(a.text || '').slice(0, 12000) || sections.map((s) => s.text).join('\n\n');
          if (text) {
            const words = text.split(/\s+/).length;
            store.addScript({ title, kind: SCRIPT_KINDS.has(kindRaw) ? kindRaw : 'custom', text, sections: sections.length ? sections : undefined, voiceStyle: String(a.voiceStyle || '').slice(0, 80) || undefined, durationMin: Math.max(1, Math.round(words / 140)), source: 'ai' });
            labels.push(`Saved script "${title}"`);
          }
          break;
        }
        case 'speak_text': {
          const text = String(a.text || '').trim().slice(0, 400);
          if (text) {
            emit('speakNow', { text, style: String(a.style || '') });
            labels.push('Coach speaking now');
          }
          break;
        }
        case 'play_script': {
          const needle = String(a.titleMatch || '').toLowerCase();
          const script = needle ? (data.scripts || []).find((s) => s.title.toLowerCase().includes(needle)) : data.scripts?.[0];
          if (script) {
            emit('playScript', { scriptId: script.id });
            labels.push(`Playing "${script.title}"`);
          }
          break;
        }
        case 'start_workout': {
          const needle = String(a.exercise || '').toLowerCase();
          const sets = a.sets ? Math.round(clamp(a.sets, 1, 10, 3)) : undefined;
          const reps = a.reps ? Math.round(clamp(a.reps, 1, 500, 15)) : undefined;
          emit('navigate', { tab: 'gym' });
          labels.push(`Opened workout${needle ? `: ${needle}` : ''}`);
          // The exercise catalogue is a lazy chunk so the agent module stays small.
          void import('../data/exercises').then(({ EXERCISES }) => {
            const ex = needle ? EXERCISES.find((e) => e.id.replace(/_/g, ' ').includes(needle) || e.name.toLowerCase().includes(needle) || needle.includes(e.name.toLowerCase())) : undefined;
            emit('gymLaunch', { exerciseId: ex?.id || null, sets, reps });
          });
          break;
        }
        case 'start_breathing': {
          const needle = String(a.pattern || '').toLowerCase();
          const hit = needle ? BREATHING_PATTERNS.find((p) => p.re.test(needle)) : undefined;
          emit('breathingLaunch', { patternIdx: hit ? hit.idx : needle ? 0 : 0, cycles: a.cycles ? Math.round(clamp(a.cycles, 1, 30, 6)) : undefined });
          emit('navigate', { tab: 'breathing' });
          labels.push('Opened breathing');
          break;
        }
        case 'start_focus': {
          const minutes = Math.round(clamp(a.minutes, 5, 180, 25));
          focusActions.startCustom(minutes, String(a.taskTitle || ''));
          labels.push(`Focus timer: ${minutes}m`);
          break;
        }
        case 'add_measurement': {
          const weight = clamp(a.weightKg, 20, 400, NaN);
          if (Number.isFinite(weight)) {
            store.addMeasurement({ date: today, weightKg: round1(weight), waistCm: a.waistCm ? clamp(a.waistCm, 30, 250, NaN) : undefined, chestCm: a.chestCm ? clamp(a.chestCm, 30, 250, NaN) : undefined, armsCm: a.armsCm ? clamp(a.armsCm, 10, 80, NaN) : undefined });
            labels.push(`Weight ${round1(weight)}kg`);
          }
          break;
        }
        case 'set_place': {
          const place = String(a.place || '') as (typeof PLACES)[number];
          if (PLACES.includes(place)) {
            store.updateSettings({ placeMode: place });
            labels.push(`Place → ${place}`);
          }
          break;
        }
        case 'log_app_usage': {
          const app = String(a.appName || '').trim().slice(0, 60);
          const minutes = clamp(a.minutes, 1, 1440, 0);
          if (app && minutes > 0) {
            store.logAppUsage(today, app, minutes);
            labels.push(`${app}: +${Math.round(minutes)}m`);
          }
          break;
        }
        case 'set_app_limit': {
          const app = String(a.appName || '').trim().slice(0, 60);
          const minutes = Math.round(clamp(a.minutesPerDay, 1, 1440, 30));
          if (app) {
            store.updateSettings({ phoneRealityPerAppLimits: { ...(data.settings.phoneRealityPerAppLimits || {}), [app]: minutes } });
            labels.push(`${app} limit: ${minutes}m/day`);
          }
          break;
        }
        case 'set_quit_plan': {
          const q = String(a.habitMatch || '').toLowerCase();
          const match = (data.quitHabits || []).find((h) => h.title.toLowerCase().includes(q) || h.category.toLowerCase().includes(q));
          if (match) {
            const plan: Parameters<StoreApi['setQuitPlan']>[1] = {};
            if (Array.isArray(a.protocol)) plan.protocol = a.protocol.map((s) => String(s).slice(0, 160)).filter(Boolean).slice(0, 8);
            if (a.commitment) plan.commitment = String(a.commitment).slice(0, 240);
            if (a.recoveryPlan) plan.recoveryPlan = String(a.recoveryPlan).slice(0, 400);
            if (a.dailyLimitMinutes !== undefined) plan.dailyLimitMinutes = Math.round(clamp(a.dailyLimitMinutes, 0, 1440, 0));
            if (Object.keys(plan).length) {
              store.setQuitPlan(match.id, plan);
              labels.push(`Quit plan for ${match.title}`);
            }
          }
          break;
        }
        case 'set_nudge_cadence': {
          const raw = Math.round(Number(a.nudgeMinutes));
          const minutes = [0, 60, 120, 180].includes(raw) ? raw : 0;
          store.updateSettings({ nudgeEveryMinutes: minutes });
          labels.push(minutes ? `Nudges every ${minutes}m` : 'Nudges off');
          break;
        }
        // ---- v3 ----
        case 'remember_fact': {
          const fact = String(a.fact || '').trim().slice(0, 200);
          const categories: AgentMemoryCategory[] = ['goal', 'struggle', 'preference', 'health', 'routine', 'other'];
          if (fact.length >= 4) {
            store.rememberFact(fact, categories.includes(a.category as AgentMemoryCategory) ? (a.category as AgentMemoryCategory) : 'other', 'ai', 60);
            labels.push('Remembered for next time');
          }
          break;
        }
        case 'forget_fact': {
          const q = String(a.factMatch || '').trim().toLowerCase();
          // A tiny query ("a", "to") would wipe the whole memory — require a real phrase.
          if (q.length >= 3) {
            const hits = (data.agentMemory || []).filter((e) => e.id === q || e.fact.toLowerCase().includes(q));
            if (hits.length) {
              store.forgetFact(q);
              labels.push(`Forgotten ${hits.length === 1 ? 'a fact' : hits.length + ' facts'}`);
            }
          }
          break;
        }
        case 'add_stake': {
          const rule = String(a.rule || '').trim().slice(0, 160);
          const penalty = String(a.penalty || '').trim().slice(0, 160);
          if (rule && penalty) {
            const categories: Stake['category'][] = ['Health', 'Focus', 'Money', 'Sleep', 'Habit', 'Other'];
            store.addStake(rule, penalty, categories.includes(a.category as Stake['category']) ? (a.category as Stake['category']) : 'Habit');
            labels.push(`Stake: ${rule}`);
          }
          break;
        }
        case 'remove_stake': {
          const stake = matchStake(data.stakes, a.match);
          if (stake) {
            store.deleteStake(stake.id);
            labels.push(`Removed stake: ${stake.rule}`);
          }
          break;
        }
        case 'log_stake': {
          const stake = matchStake(data.stakes, a.match);
          if (stake) {
            const broke = String(a.result || '').toLowerCase() === 'broke';
            store.setStakeVerdict(stake.id, broke ? 'broke' : 'kept');
            labels.push(`${broke ? 'Broke' : 'Kept'}: ${stake.rule}`);
          }
          break;
        }
        case 'add_reward': {
          const title = String(a.title || '').trim().slice(0, 120);
          const types: RewardRequirement[] = ['streak', 'cleanDays', 'score', 'checkins'];
          const type = types.includes(a.requirementType as RewardRequirement) ? (a.requirementType as RewardRequirement) : 'streak';
          if (title) {
            store.addReward(title, type, clamp(a.requirementValue, 1, 3650, 7), String(a.subject || '').slice(0, 120));
            labels.push(`Reward: ${title}`);
          }
          break;
        }
        case 'claim_reward': {
          const reward = matchTitle((data.rewards || []).filter((r) => !r.claimed), a.titleMatch);
          if (reward) {
            store.claimReward(reward.id);
            labels.push(`Claimed: ${reward.title}`);
          }
          break;
        }
        case 'log_fast': {
          const hours = Math.round(clamp(a.hours, 4, 48, 16) * 10) / 10;
          store.logFast(hours);
          labels.push(`Fast: ${hours}h`);
          break;
        }
        case 'set_fasting': {
          const start = toHhmm(a.start);
          const end = toHhmm(a.end);
          if (start && end) {
            store.setFasting({ enabled: true, windowStart: start, windowEnd: end, targetHours: Math.round(clamp(a.targetHours, 12, 36, 16)) });
            labels.push(`Eating window ${start}–${end}`);
          }
          break;
        }
        case 'set_strictness': {
          const levels: Strictness[] = ['relaxed', 'normal', 'hard', 'extreme'];
          if (levels.includes(a.level as Strictness)) {
            store.updateSettings({ strictness: a.level as Strictness });
            labels.push(`Strictness: ${a.level}`);
          }
          break;
        }
        case 'plan_day': {
          emit('openPlanner', {});
          labels.push('Opening day planner');
          break;
        }
        case 'break_down_goal': {
          const goal = matchTitle(data.goals || [], a.goalMatch) || (data.goals || []).find((g) => g.current < g.target);
          if (goal) {
            emit('planGoal', { goalId: goal.id });
            labels.push(`Breaking down: ${goal.title}`);
          } else {
            emit('toast', { text: 'Add a goal first, then I can break it into tasks.', kind: 'warn' });
          }
          break;
        }
        case 'build_workout_plan': {
          emit('planWorkout', {
            goal: ['strength', 'fatloss', 'flexibility', 'endurance'].includes(String(a.planGoal)) ? String(a.planGoal) : 'strength',
            level: ['beginner', 'intermediate', 'advanced'].includes(String(a.planLevel)) ? String(a.planLevel) : 'beginner',
          });
          labels.push('Building a 7-day plan');
          break;
        }
        case 'start_nap': {
          const minutes = Number(a.minutes) === 90 ? 90 : 20;
          emit('navigate', { tab: 'timers' });
          emit('napLaunch', { minutes });
          labels.push(`Nap timer: ${minutes}m`);
          break;
        }
        case 'add_shopping': {
          const item = String(a.item || '').trim().slice(0, 120);
          if (item) {
            store.addShoppingItem(item);
            labels.push(`Shopping: ${item}`);
          }
          break;
        }
        case 'remove_shopping': {
          const q = String(a.match || '').trim().toLowerCase();
          const hit = (data.shopping || []).find((x) => x.toLowerCase().includes(q));
          if (q && hit) {
            store.removeShoppingItem(hit);
            labels.push(`Removed: ${hit}`);
          }
          break;
        }
        case 'weekly_review': {
          emit('openReview', {});
          labels.push('Opening weekly review');
          break;
        }
        default:
          break;
      }
    } catch {
      // One bad action must never abort the rest.
    }
  }
  return labels;
}
