/**
 * Medicine schedule helpers — pure functions shared by the UI, the scheduler, the native
 * notification plan and the AI snapshot. Unit-tested in tests/v2.test.ts.
 */
import type { DoseStatus, FoodTiming, MedicationLog, Medicine } from '../types/core';
import { wall } from './clock';
import { addDays, getLastNDays, parseHHMMToMinutes } from './date';

export interface DoseDue {
  medicine: Medicine;
  /** HH:MM */
  time: string;
  key: string;
  status?: DoseStatus;
  /** Whole minutes from `nowMinutes` until this dose (negative = already passed today). */
  minutesUntil: number;
  foodLabel: string;
  passed: boolean;
}

export function doseKey(medicineId: string, time: string): string {
  return `${medicineId}@${time}`;
}

export function normalizeHhmmList(times: string[]): string[] {
  const seen = new Set<string>();
  for (const t of times || []) {
    const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(t).trim());
    if (m) seen.add(`${m[1].padStart(2, '0')}:${m[2]}`);
  }
  return [...seen].sort();
}

/** "Take 1 tablet (500 mg) · 30 min before food" — the human food-rule label. */
export function foodRuleLabel(med: Pick<Medicine, 'foodTiming' | 'foodOffsetMinutes'>): string {
  const mins = Math.max(0, Math.round(med.foodOffsetMinutes || 0));
  switch (med.foodTiming) {
    case 'before':
      return mins > 0 ? `${mins} min before food` : 'before food';
    case 'after':
      return mins > 0 ? `${mins} min after food` : 'after food';
    case 'with':
      return 'with food';
    default:
      return 'any time';
  }
}

export function isMedicineActiveOn(med: Medicine, dateKey: string): boolean {
  if (!med.enabled) return false;
  if (med.startDate && dateKey < med.startDate) return false;
  if (med.endDate && dateKey > med.endDate) return false;
  if (med.weekdays && med.weekdays.length > 0 && med.weekdays.length < 7) {
    const [y, m, d] = dateKey.split('-').map(Number);
    const weekday = new Date(y, (m || 1) - 1, d || 1).getDay();
    if (!med.weekdays.includes(weekday)) return false;
  }
  return true;
}

/** Every dose scheduled on `dateKey` with its logged status (sorted by time). */
export function dosesForDate(medicines: Medicine[], logs: MedicationLog | undefined, dateKey: string): DoseDue[] {
  const out: DoseDue[] = [];
  for (const medicine of medicines || []) {
    if (!isMedicineActiveOn(medicine, dateKey)) continue;
    for (const time of normalizeHhmmList(medicine.times)) {
      const key = doseKey(medicine.id, time);
      out.push({
        medicine,
        time,
        key,
        status: logs?.[dateKey]?.[key],
        minutesUntil: 0,
        foodLabel: foodRuleLabel(medicine),
        passed: false,
      });
    }
  }
  return out.sort((a, b) => a.time.localeCompare(b.time));
}

/** Doses of the day relative to now: `passed` and `minutesUntil` filled in. */
export function dosesToday(medicines: Medicine[], logs: MedicationLog | undefined, now: Date, dateKey: string): DoseDue[] {
  const nowMin = now.getHours() * 60 + now.getMinutes();
  return dosesForDate(medicines, logs, dateKey).map((d) => {
    const minutesUntil = parseHHMMToMinutes(d.time, 0) - nowMin;
    return { ...d, minutesUntil, passed: minutesUntil < 0 };
  });
}

export interface DueWindow {
  /** Doses whose time is within ±`windowMinutes` of now and not logged yet. */
  dueNow: DoseDue[];
  /** Next unlogged dose today (or null when the day is complete). */
  next: DoseDue | null;
  /** Passed-but-unlogged doses of today. */
  overdue: DoseDue[];
}

export function dueWindow(doses: DoseDue[], windowMinutes = 15): DueWindow {
  const dueNow = doses.filter((d) => !d.status && Math.abs(d.minutesUntil) <= windowMinutes);
  const overdue = doses.filter((d) => !d.status && d.passed && Math.abs(d.minutesUntil) > windowMinutes);
  const next = doses.find((d) => !d.status && !d.passed) || null;
  return { dueNow, next, overdue };
}

export function logDose(logs: MedicationLog | undefined, dateKey: string, key: string, status: DoseStatus): MedicationLog {
  return { ...(logs || {}), [dateKey]: { ...(logs?.[dateKey] || {}), [key]: status } };
}

export interface AdherenceResult {
  /** Share of due doses taken, or null when no dose was due in the window (nothing to report). */
  percent: number | null;
  taken: number;
  skipped: number;
  missed: number;
  /** 0-100 for the last `days` ignoring unlogged future doses. */
}

/** Adherence over the last `days` days counting taken / skipped / missed (past, unlogged). `now` is the location wall clock. */
export function adherence(medicines: Medicine[], logs: MedicationLog | undefined, todayKey: string, days = 7, now: Date = wall()): AdherenceResult {
  let taken = 0;
  let skipped = 0;
  let missed = 0;
  for (const key of getLastNDays(todayKey, days)) {
    const isToday = key === todayKey;
    for (const dose of dosesForDate(medicines, logs, key)) {
      const status = logs?.[key]?.[dose.key];
      if (status === 'taken') taken++;
      else if (status === 'skipped') skipped++;
      else {
        const passed = !isToday || parseHHMMToMinutes(dose.time, 0) < now.getHours() * 60 + now.getMinutes() - 60;
        if (passed) missed++;
      }
    }
  }
  const denom = taken + skipped + missed;
  // v7.0.1: no dose due in the window is "nothing to report", not 100 %.
  return { percent: denom ? Math.round((taken / denom) * 100) : null, taken, skipped, missed };
}

/** "85%" for a real adherence figure, "—" when no dose was due. */
export function adherenceLabel(adh: AdherenceResult): string {
  return adh.percent === null ? '—' : `${adh.percent}%`;
}

/** Consecutive days (ending yesterday or today) on which every scheduled dose was taken. */
export function medicineStreak(med: Medicine, logs: MedicationLog | undefined, todayKey: string): number {
  let streak = 0;
  let cursor = todayKey;
  const todayDoses = dosesForDate([med], logs, cursor);
  if (todayDoses.some((d) => d.status !== 'taken')) cursor = addDays(cursor, -1);
  for (let i = 0; i < 365; i++) {
    const doses = dosesForDate([med], logs, cursor);
    if (doses.length === 0) {
      cursor = addDays(cursor, -1);
      continue;
    }
    if (doses.every((d) => d.status === 'taken')) {
      streak++;
      cursor = addDays(cursor, -1);
    } else break;
  }
  return streak;
}

/** Estimated days of stock left, or null when stock is not tracked. */
export function stockDaysLeft(med: Medicine): number | null {
  if (typeof med.stock !== 'number' || med.stock < 0) return null;
  const perDay = Math.max(1, med.times.length) * Math.max(1, med.stockPerDose || 1);
  return Math.floor(med.stock / perDay);
}

/** Compact text block for the AI snapshot. */
export function medicinesToText(medicines: Medicine[], logs: MedicationLog | undefined, now: Date, todayKey: string): string {
  if (!medicines.length) return 'Medicines: none';
  const doses = dosesToday(medicines, logs, now, todayKey);
  const parts = doses.map((d) => {
    const status = d.status === 'taken' ? 'TAKEN' : d.status === 'skipped' ? 'skipped' : d.passed ? 'MISSED' : 'due';
    return `${d.medicine.name} ${d.medicine.dose} @${d.time} (${d.foodLabel}) → ${status}`;
  });
  const stocks = medicines
    .map((m) => {
      const days = stockDaysLeft(m);
      return days !== null ? `${m.name}: ${m.stock} left (~${days}d)` : null;
    })
    .filter(Boolean);
  const adh = adherence(medicines, logs, todayKey, 7, now);
  return `Medicines (7-day adherence ${adherenceLabel(adh)}): ${parts.join(' | ')}${stocks.length ? ` | Stock: ${stocks.join(', ')}` : ''}`;
}

/** Every medicine dose for a date as scheduler-ready reminder-like items. */
export function doseReminderText(dose: DoseDue): { title: string; body: string } {
  return {
    title: `${dose.medicine.name} — ${dose.medicine.dose}`,
    body: `${dose.foodLabel === 'any time' ? 'Time for your dose' : `Take it ${dose.foodLabel}`}${dose.medicine.purpose ? ` · ${dose.medicine.purpose}` : ''}`,
  };
}
