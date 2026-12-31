/**
 * v3 data export — pure CSV builder (one long-format file: dataset, date, key, value).
 * Unit-tested in tests/v3.test.ts.
 */
import type { CoreData } from '../types/core';

export function csvEscape(value: unknown): string {
  const text = value === undefined || value === null ? '' : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows: unknown[][]): string {
  return rows.map((row) => row.map(csvEscape).join(',')).join('\r\n');
}

/** RFC 4180: every record ends with CRLF. */
export function buildDataExport(data: CoreData, todayKey: string): string {
  const rows: unknown[][] = [['dataset', 'date', 'key', 'value']];
  const push = (dataset: string, date: string, key: unknown, value: unknown) => rows.push([dataset, date, key, value]);

  for (const habit of data.habits || []) push('habit', todayKey, habit.title, `${habit.target} ${habit.unit}`.trim());
  for (const [date, logs] of Object.entries(data.habitLogs || {})) {
    const byHabit = logs as Record<string, number>;
    for (const [habitId, value] of Object.entries(byHabit)) {
      const habit = (data.habits || []).find((h) => h.id === habitId);
      push('habit_log', date, habit?.title || habitId, value);
    }
  }
  for (const [date, day] of Object.entries(data.dailyLogs || {})) {
    const m = day;
    if (m.waterMl) push('water_ml', date, 'water', m.waterMl);
    if (m.sleepHours) push('sleep_hours', date, 'sleep', m.sleepHours);
    if (m.workoutMinutes) push('workout_minutes', date, 'workout', m.workoutMinutes);
    if (m.focusMinutes) push('focus_minutes', date, 'focus', m.focusMinutes);
    if (m.pagesRead) push('pages_read', date, 'pages', m.pagesRead);
    if (m.steps) push('steps', date, 'steps', m.steps);
    if (m.mood) push('mood', date, 'mood', m.mood);
  }
  for (const [date, doses] of Object.entries(data.medicationLogs || {})) {
    for (const [key, status] of Object.entries(doses as Record<string, string>)) push('medicine_dose', date, key, status);
  }
  for (const exp of data.expenses || []) push('expense', exp.date || todayKey, exp.category, exp.amount);
  for (const f of data.focusSessions || []) push('focus_session', f.date, f.mode, f.minutes);
  for (const m of data.measurements || []) push('weight_kg', m.date, 'weight', m.weightKg);
  for (const [date, fast] of Object.entries(data.fastLogs || {})) push('fast_hours', date, 'fast', fast.hours || 0);
  for (const [date, verdicts] of Object.entries(data.stakeLogs || {})) {
    for (const [stakeId, verdict] of Object.entries(verdicts as Record<string, string>)) {
      const stake = (data.stakes || []).find((s) => s.id === stakeId);
      push('stake_verdict', date, stake?.rule || stakeId, verdict);
    }
  }
  return toCsv(rows);
}

export function exportFilename(prefix: string, todayKey: string): string {
  return `core-${prefix}-${todayKey}.csv`;
}

/** Triggers a browser download (no-op outside the browser). */
export function downloadText(filename: string, text: string, mime = 'text/csv;charset=utf-8'): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    return true;
  } catch {
    return false;
  }
}
