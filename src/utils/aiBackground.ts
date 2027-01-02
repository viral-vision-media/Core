/**
 * v2 Background coach — makes the AI "run 24/7" without a server and without draining battery:
 *
 *  1. While the app is open + online, ONE cheap batch request pre-writes the coach's spoken
 *     lines for the next 24 h (reminders, training slots, medicine doses, nudges, briefings).
 *  2. Those lines are stored on the device and attached to Android local notifications, so
 *     when the phone is off / the app is killed the user still receives AI-written coaching.
 *  3. Zero-token local rules (coachEngine) fill any gap, so there is always something to say.
 *
 * At most two batches per day, only over free tiers, paused when offline, over the token
 * budget, or low on battery.
 */
import type { CoreData } from '../types/core';
import { aiRequestBackground, isNativeApp } from '../services/ai';
import { hasAnyProvider, readRouterSettings, todayTokens } from '../services/aiProfiles';
import { realNowMs } from './clock';
import { addDays, formatHHMM12h, toDateKey } from './date';
import { isWithinSleepWindow } from './date';
import { dosesForDate } from './medicines';
import { evaluateMoment, type CoachMomentInput } from './coachEngine';
import { emptyDailyMetrics } from './date';
import { isHabitComplete } from './date';

const BATCH_KEY = 'core_ai_lines_batches_v2';
export const BATCH_LIMIT = 2;
export const KEYS_PER_BATCH = 12;

export interface LineKey {
  /** date the line belongs to */
  dateKey: string;
  /** `rem:<id>` | `slot:<id>` | `med:<medId>@HH:MM` | `nudge:HH:MM` | `brief:slot` */
  key: string;
  hint: string;
}

export function cachedLine(data: CoreData, dateKey: string, key: string): string | undefined {
  return data.aiLines?.days?.[dateKey]?.[key];
}

export function setBatchesToday(count: number): void {
  try {
    localStorage.setItem(BATCH_KEY, JSON.stringify({ date: toDateKey(), count }));
  } catch {
    // Ignore
  }
}

function batchesToday(): number {
  try {
    const raw = localStorage.getItem(BATCH_KEY);
    const parsed = raw ? (JSON.parse(raw) as { date: string; count: number }) : null;
    return parsed?.date === toDateKey() ? parsed.count || 0 : 0;
  } catch {
    return 0;
  }
}

function isSleepTime(now: Date, settings: CoreData['settings']): boolean {
  return isWithinSleepWindow(now, settings.bedTime, settings.wakeTime);
}

/** Keys worth pre-generating for the next ~24 hours, newest gaps first. */
export function planLineKeys(data: CoreData, now: Date): LineKey[] {
  const today = toDateKey(now);
  const tomorrow = addDays(today, 1);
  const keys: LineKey[] = [];
  const add = (dateKey: string, key: string, hint: string) => {
    if (!cachedLine(data, dateKey, key) && !keys.some((k) => k.dateKey === dateKey && k.key === key)) keys.push({ dateKey, key, hint });
  };
  for (const rem of data.reminders) {
    if (!rem.enabled || rem.intervalMinutes > 0 || rem.category === 'Medicine') continue;
    if (rem.oneOffDate && rem.oneOffDate !== today) continue;
    if (rem.repeatDays && rem.repeatDays.length > 0 && rem.repeatDays.length < 7) {
      const day = new Date(now);
      day.setDate(day.getDate() + 1);
      if (!rem.repeatDays.includes(day.getDay())) continue;
    }
    add(tomorrow, `rem:${rem.id}`, `${formatHHMM12h(rem.time)} ${rem.category} reminder: "${rem.title}"`);
  }
  for (const slot of data.settings.trainingSchedule || []) {
    if (slot.enabled) add(tomorrow, `slot:${slot.id}`, `${formatHHMM12h(slot.time)} ${slot.label} ${slot.discipline} training slot`);
  }
  for (const med of data.medicines || []) {
    for (const dose of dosesForDate([med], data.medicationLogs, tomorrow)) {
      add(tomorrow, `med:${dose.key}`, `${formatHHMM12h(dose.time)} ${med.name} ${med.dose} dose (${dose.foodLabel})`);
    }
  }
  add(tomorrow, 'brief:morning', 'morning briefing (wake-up energy + the day\'s #1 mission)');
  add(tomorrow, 'brief:midday', 'midday briefing (reset posture, water, focus)');
  add(tomorrow, 'brief:night', 'night briefing (wind-down, review, protect sleep)');
  if ((data.settings.nudgeEveryMinutes || 0) > 0) {
    for (const h of [10, 14, 18, 21]) add(tomorrow, `nudge:${String(h).padStart(2, '0')}:00`, `${h}:00 proactive "what now" nudge`);
  }
  return keys.slice(0, KEYS_PER_BATCH * 2);
}

/** Zero-token fallback line for any key (used when no AI line exists). */
export function localLineFor(data: CoreData, key: string, now: Date): string {
  const name = data.settings.name || 'Champion';
  if (key.startsWith('rem:')) {
    const rem = data.reminders.find((r) => r.id === key.slice(4));
    if (rem) return `${name}, it's time: ${rem.title}. Do it now, not later.`;
  }
  if (key.startsWith('slot:')) {
    const slot = (data.settings.trainingSchedule || []).find((s) => s.id === key.slice(5));
    if (slot) return `${name}, your ${slot.label} ${slot.discipline} session starts now. Warm up and move.`;
  }
  if (key.startsWith('med:')) {
    const medId = key.slice(4).split('@')[0];
    const time = key.split('@')[1];
    const med = (data.medicines || []).find((m) => m.id === medId);
    if (med) return `${name}, ${med.name} ${med.dose} at ${time} — ${med.foodTiming === 'any' ? 'take it now' : `take it ${med.foodTiming} food`}.`;
  }
  if (key === 'brief:morning') return `${name}, the day is yours. Water, make the bed, lock your three wins — then move.`;
  if (key === 'brief:midday') return `${name}, midday reset: stand tall, drink water, and guard the next hour of focus.`;
  if (key === 'brief:night') return `${name}, wind down now. Dim the screen, brush, and prepare for a strong night.`;
  if (key.startsWith('nudge:')) {
    const rules = evaluateMoment(buildInput(data, now, Infinity, Infinity));
    return rules[0]?.line || `${name}, what are you doing right now? Make the next 10 minutes count.`;
  }
  return `${name}, stay disciplined — do the hard thing first.`;
}

export function buildInput(data: CoreData, now: Date, minutesSinceCheckIn: number, minutesSinceNudge: number, lastSpokenMs?: number): CoachMomentInput {
  const today = toDateKey(now);
  const metrics = data.dailyLogs[today] || emptyDailyMetrics();
  const log = data.habitLogs[today] || {};
  const habitsDone = data.habits.filter((h) => isHabitComplete(h, log[h.id])).length;
  return { now, data, metrics, habitsDone, habitsTotal: data.habits.length, minutesSinceCheckIn, minutesSinceNudge, lastSpokenMs };
}

function compactSnapshot(data: CoreData): string {
  const today = toDateKey();
  const m = data.dailyLogs[today] || emptyDailyMetrics();
  const log = data.habitLogs[today] || {};
  const done = data.habits.filter((h) => isHabitComplete(h, log[h.id])).length;
  const quit = (data.quitHabits || []).map((q) => `${q.title} ${Math.floor((realNowMs() - new Date(q.startedAt).getTime()) / 86400000)}d clean`).join(', ');
  return [
    `Habits ${done}/${data.habits.length}`,
    `Water ${m.waterMl}/${data.settings.waterGoalMl}ml`,
    `Workout ${m.workoutMinutes}m`,
    `Sleep ${m.sleepHours}h`,
    `Screen ${m.screenTimeHours}h/${data.settings.screenTimeLimitHours ?? 3.5}h`,
    `Focus ${m.focusMinutes}m`,
    `Clean clocks: ${quit || 'none'}`,
  ].join(' | ');
}

interface LinesBatchResponse {
  lines: Record<string, string>;
}

export interface PreGenerateResult {
  generated: number;
  skipped?: 'disabled' | 'budget' | 'offline' | 'battery' | 'batches' | 'native-only' | 'no-provider' | 'nothing';
}

/**
 * Pre-writes the next AI lines. Call on app open (once) and on resume. Returns how many lines
 * were written; never throws.
 */
export async function preGenerateLines(
  data: CoreData,
  weather: { tempC: number | null; condition: string },
  battery: { level: number | null; charging: boolean },
  now: Date,
  write: (dateKey: string, lines: Record<string, string>) => void
): Promise<PreGenerateResult> {
  const settings = data.settings;
  if (settings.backgroundCoachEnabled === false) return { generated: 0, skipped: 'disabled' };
  if (isSleepTime(now, settings) && !isNativeApp()) return { generated: 0, skipped: 'nothing' };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { generated: 0, skipped: 'offline' };
  if (battery.level !== null && battery.level < 25 && !battery.charging) return { generated: 0, skipped: 'battery' };
  if (settings.aiNudgesOnlyWhenCharging && !battery.charging && isNativeApp()) return { generated: 0, skipped: 'battery' };
  if (!hasAnyProvider('chat')) return { generated: 0, skipped: 'no-provider' };
  const router = readRouterSettings(settings);
  if (todayTokens() >= router.aiDailyTokenBudget) return { generated: 0, skipped: 'budget' };
  const batches = batchesToday();
  if (batches >= BATCH_LIMIT) return { generated: 0, skipped: 'batches' };
  const keys = planLineKeys(data, now);
  if (!keys.length) return { generated: 0, skipped: 'nothing' };
  const slice = keys.slice(0, KEYS_PER_BATCH);
  setBatchesToday(batches + 1);
  const hints: Record<string, string> = {};
  slice.forEach((k) => (hints[k.key] = k.hint));
  try {
    const res = await aiRequestBackground<LinesBatchResponse>('/api/coach/lines-batch', {
      keys: slice.map((k) => k.key),
      hints: JSON.stringify(hints),
      name: settings.name,
      timeText: now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }),
      weather: weather.tempC !== null ? `${weather.tempC}°C ${weather.condition}` : 'unknown',
      snapshot: compactSnapshot(data),
    });
    if (!res?.lines) return { generated: 0 };
    // v5.4: synthesize the new lines into the persistent voice cache in the background — when the
    // reminder fires, the coach speaks instantly and no characters are billed at that moment.
    void import('./audio').then(({ prefetchSpeech }) => prefetchSpeech(Object.values(res.lines), settings, { voice: settings.voiceName })).catch(() => undefined);
    let generated = 0;
    const byDate = new Map<string, Record<string, string>>();
    for (const k of slice) {
      const line = res.lines[k.key];
      if (!line) continue;
      const bucket = byDate.get(k.dateKey) || {};
      bucket[k.key] = line;
      byDate.set(k.dateKey, bucket);
      generated++;
    }
    byDate.forEach((lines, dateKey) => write(dateKey, lines));
    return { generated };
  } catch {
    return { generated: 0 };
  }
}
