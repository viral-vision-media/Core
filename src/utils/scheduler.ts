/**
 * Core's scheduling engine — pure and framework-free so it can be unit-tested.
 *
 * App.tsx calls `runSchedulerTick()` once per second while open and once more whenever the
 * app returns to the foreground (`resume: true`), which lets it catch alarms/reminders whose
 * time passed while the phone was asleep or the app was closed.
 */
import type { CoreData, CustomAlarm, Reminder } from '../types/core';
import { toDateKey } from './date';

export interface SchedulerState {
  lastAlarmDate: string;
  firedCustomAlarms: Set<string>;
  lastHourChime: string;
  lastTrainingSlot: string;
}

export function createSchedulerState(): SchedulerState {
  return {
    lastAlarmDate: '',
    firedCustomAlarms: new Set<string>(),
    lastHourChime: '',
    lastTrainingSlot: '',
  };
}

export interface SchedulerCallbacks {
  markTriggered: (reminderId: string) => void;
  fireReminder: (reminder: Reminder) => void;
  triggerAlarm: (alarm?: CustomAlarm) => void;
  playHourlyChime: () => void;
  speak: (text: string) => void;
  /** Proactive time-of-day briefing (morning / midday / night). */
  openBriefing: (slot: 'morning' | 'midday' | 'night') => void;
  openNightAuditPrompt: () => void;
}

export interface SchedulerStorage {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

/** localStorage wrapper that never throws (private mode, restricted WebViews, tests). */
const safeStorage: SchedulerStorage = {
  get(key) {
    try {
      return typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
    } catch {
      // Ignore — dedupe falls back to in-memory for this session.
    }
  },
};

export interface SchedulerOptions {
  /** True when the app has just come back to the foreground → run missed-item catch-up. */
  resume?: boolean;
  /** Key/value storage for once-per-day stamps. Defaults to localStorage. */
  storage?: SchedulerStorage;
  /** How long after a scheduled alarm we still fire it on resume. */
  alarmCatchUpMinutes?: number;
  /** How long after a scheduled reminder we still fire it on resume. */
  reminderCatchUpMinutes?: number;
}

function hhmm(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Whole minutes from `time` (HH:MM, today) until `now`. Negative if `time` is still ahead. */
export function minutesSince(time: string, now: Date): number {
  const [h, m] = time.split(':').map((n) => Number(n) || 0);
  const then = new Date(now);
  then.setHours(h, m, 0, 0);
  return Math.round((now.getTime() - then.getTime()) / 60000);
}

function triggeredToday(rem: Reminder, todayKey: string): boolean {
  if (!rem.lastTriggeredAt) return false;
  try {
    return toDateKey(new Date(rem.lastTriggeredAt)) === todayKey;
  } catch {
    return false;
  }
}

/**
 * Runs one scheduler pass. Mutates `state` (de-duplication stamps) and invokes callbacks for
 * anything that is due now. At most one reminder fires per pass to avoid stacking modals.
 */
export function runSchedulerTick(
  now: Date,
  data: CoreData,
  state: SchedulerState,
  cb: SchedulerCallbacks,
  options: SchedulerOptions = {}
): void {
  const resume = Boolean(options.resume);
  const storage = options.storage || safeStorage;
  const alarmCatchUp = options.alarmCatchUpMinutes ?? 45;
  const reminderCatchUp = options.reminderCatchUpMinutes ?? 30;
  const time = hhmm(now);
  const todayKey = toDateKey(now);
  const settings = data.settings;

  // ---- Primary morning alarm -------------------------------------------------------------
  if (settings.alarmEnabled && settings.wakeTime) {
    const due = time === settings.wakeTime;
    const missed = resume && state.lastAlarmDate !== todayKey && minutesSince(settings.wakeTime, now) >= 0 && minutesSince(settings.wakeTime, now) <= alarmCatchUp;
    if ((due || missed) && state.lastAlarmDate !== todayKey) {
      state.lastAlarmDate = todayKey;
      cb.triggerAlarm();
    }
  }

  // ---- Custom alarms --------------------------------------------------------------------
  for (const alm of data.customAlarms || []) {
    if (!alm.enabled || !alm.time) continue;
    // The seeded "alm_wake" mirrors the primary wake alarm — never ring the same minute twice.
    if (settings.alarmEnabled && alm.time === settings.wakeTime) continue;
    const stamp = `${todayKey}_${alm.id}_${alm.time}`;
    const since = minutesSince(alm.time, now);
    const due = alm.time === time;
    const missed = resume && since >= 0 && since <= alarmCatchUp;
    if ((due || missed) && !state.firedCustomAlarms.has(stamp)) {
      state.firedCustomAlarms.add(stamp);
      cb.triggerAlarm(alm);
      break;
    }
  }

  // ---- Hourly chime ---------------------------------------------------------------------
  const hourStamp = `${todayKey}_${now.getHours()}`;
  if (settings.hourlyChime && now.getMinutes() === 0 && state.lastHourChime !== hourStamp) {
    state.lastHourChime = hourStamp;
    cb.playHourlyChime();
    cb.speak(`It is ${time}. Reset your posture and drink a sip of water.`);
  }

  // ---- Reminders ------------------------------------------------------------------------
  for (const rem of data.reminders) {
    if (!rem.enabled) continue;

    if (rem.snoozedUntil) {
      if (now.getTime() >= new Date(rem.snoozedUntil).getTime()) {
        cb.markTriggered(rem.id);
        cb.fireReminder(rem);
        break;
      }
      continue;
    }

    const lastMs = rem.lastTriggeredAt ? new Date(rem.lastTriggeredAt).getTime() : 0;
    if (rem.intervalMinutes > 0) {
      const intervalMs = rem.intervalMinutes * 60000;
      if (lastMs === 0) {
        if (rem.time === time) {
          cb.markTriggered(rem.id);
          cb.fireReminder(rem);
          break;
        }
      } else if (now.getTime() - lastMs >= intervalMs) {
        cb.markTriggered(rem.id);
        cb.fireReminder(rem);
        break;
      }
    } else {
      const due = rem.time === time && now.getTime() - lastMs > 90000;
      const since = minutesSince(rem.time, now);
      const missed =
        resume && since >= 0 && since <= reminderCatchUp && !triggeredToday(rem, todayKey);
      if (due || missed) {
        cb.markTriggered(rem.id);
        cb.fireReminder(rem);
        break;
      }
    }
  }

  // ---- Training schedule slots ----------------------------------------------------------
  for (const slot of data.settings.trainingSchedule || []) {
    const stamp = `${todayKey}_${slot.id}`;
    if (!slot.enabled || !slot.time || state.lastTrainingSlot === stamp) continue;
    const since = minutesSince(slot.time, now);
    if (slot.time === time || (resume && since >= 0 && since <= 20)) {
      state.lastTrainingSlot = stamp;
      cb.fireReminder({
        id: `slot_${slot.id}`,
        title: `${slot.label} ${slot.discipline} Session`,
        category: 'Gym',
        time: slot.time,
        intervalMinutes: 0,
        enabled: true,
        strict: true,
        speakAI: true,
      });
      break;
    }
  }

  // ---- Proactive time-of-day voice briefings (once per slot per day) --------------------
  const h = now.getHours();
  const slot: 'morning' | 'midday' | 'night' | null =
    h >= 6 && h < 10 ? 'morning' : h >= 13 && h < 15 ? 'midday' : h === 21 && now.getMinutes() >= 30 ? 'night' : null;
  if (slot && settings.stoicAutoVoice) {
    const key = `core_briefing_${todayKey}_${slot}`;
    if (!storage.get(key)) {
      storage.set(key, '1');
      cb.openBriefing(slot);
    }
  }

  // ---- 9:30 PM Night Audit prompt --------------------------------------------------------
  if (h === 21 && now.getMinutes() >= 30) {
    const auditDone = (data.nightAudits || []).some((a) => a.date === todayKey);
    const promptKey = `core_night_audit_prompt_${todayKey}`;
    if (!auditDone && !storage.get(promptKey)) {
      storage.set(promptKey, '1');
      cb.openNightAuditPrompt();
    }
  }
}
