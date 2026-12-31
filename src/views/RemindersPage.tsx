import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Plus,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { CoreData, Reminder, ReminderCategory, UserSettings } from '../types/core';
import { isNativeApp } from '../services/ai';
import { ensureNotificationPermission } from '../services/native';
import {
  formatDurationHm,
  formatHHMM12h,
  formatTime12h,
  formatWeekdayBangla,
  minutesUntilHHMM,
} from '../utils/date';

interface RemindersPageProps {
  data: CoreData;
  onAddReminder: (rem: Omit<Reminder, 'id'>) => void;
  onToggleReminder: (id: string) => void;
  onDeleteReminder: (id: string) => void;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  onRestorePresets: () => void;
  onTestReminder: (rem: Reminder) => void;
}

const CATEGORIES: Array<'All' | ReminderCategory> = [
  'All',
  'Wake',
  'Room',
  'Water',
  'Breathing',
  'Gym',
  'Meal',
  'Care',
  'Stoic',
  'Posture',
  'Focus',
  'Sleep',
  'Medicine',
  'Activity',
  'General',
];
const WEEKDAYS = [
  { d: 0, l: 'রবি' }, { d: 1, l: 'সোম' }, { d: 2, l: 'মঙ্গল' }, { d: 3, l: 'বুধ' },
  { d: 4, l: 'বৃহস্পতি' }, { d: 5, l: 'শুক্র' }, { d: 6, l: 'শনি' },
];

const QUICK_PRESETS: Array<{
  title: string;
  category: ReminderCategory;
  time: string;
  intervalMinutes: number;
  strict?: boolean;
  speakAI?: boolean;
}> = [
  { title: 'Make bed tight (first win)', category: 'Room', time: '06:05', intervalMinutes: 0, strict: true, speakAI: true },
  { title: 'Open windows for fresh air', category: 'Room', time: '06:20', intervalMinutes: 0, strict: true },
  { title: 'Morning shower & skincare', category: 'Care', time: '06:30', intervalMinutes: 0, strict: true },
  { title: 'Breakfast — protein & water', category: 'Meal', time: '08:00', intervalMinutes: 0, strict: true, speakAI: true },
  { title: 'Drink 250ml water', category: 'Water', time: '09:00', intervalMinutes: 60, strict: true },
  { title: 'Box breathing (2 min)', category: 'Breathing', time: '11:30', intervalMinutes: 120, strict: true },
  { title: 'Screen break — eyes off phone', category: 'Posture', time: '14:00', intervalMinutes: 90, strict: true, speakAI: true },
  { title: 'Evening workout session', category: 'Gym', time: '18:00', intervalMinutes: 0, strict: true, speakAI: true },
  { title: 'Clean room & reset desk', category: 'Room', time: '19:30', intervalMinutes: 0, strict: true, speakAI: true },
  { title: 'Night bed stretch & prep', category: 'Room', time: '22:15', intervalMinutes: 0, strict: true, speakAI: true },
  { title: 'Lights dim & sleep', category: 'Sleep', time: '22:30', intervalMinutes: 0, strict: true, speakAI: true },
];

export const RemindersPage: React.FC<RemindersPageProps> = ({
  data,
  onAddReminder,
  onToggleReminder,
  onDeleteReminder,
  onUpdateSettings,
  onRestorePresets,
  onTestReminder,
}) => {
  const [now, setNow] = useState(() => new Date());
  const [filter, setFilter] = useState<'All' | ReminderCategory>('All');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<ReminderCategory>('Water');
  const [time, setTime] = useState('09:00');
  const [interval, setIntervalMin] = useState(60);
  const [strict, setStrict] = useState(true);
  const [speakAI, setSpeakAI] = useState(true);
  // v2: weekday rule (empty = every day) and the coach line the reminder speaks.
  const [days, setDays] = useState<number[]>([]);
  const [aiNote, setAiNote] = useState('');
  const [notifPerm, setNotifPerm] = useState<string>(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const nextInfo = useMemo(() => {
    const enabled = data.reminders.filter((r) => r.enabled);
    if (enabled.length === 0) return null;
    const withDiff = enabled.map((r) => ({ r, diff: minutesUntilHHMM(now, r.time) }));
    withDiff.sort((a, b) => a.diff - b.diff);
    return withDiff[0];
  }, [data.reminders, now]);

  const filtered =
    filter === 'All' ? data.reminders : data.reminders.filter((r) => r.category === filter);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    onAddReminder({
      title: title.trim(),
      category,
      time: time || '09:00',
      intervalMinutes: Number(interval) || 0,
      enabled: true,
      strict,
      speakAI,
      repeatDays: days.length && days.length < 7 ? days : undefined,
      aiNote: aiNote.trim() || undefined,
    });
    setTitle('');
    setAiNote('');
  };

  const askNotif = async () => {
    try {
      // Native app: ask Android for POST_NOTIFICATIONS (+ exact alarm) permission.
      const granted = await ensureNotificationPermission();
      if (isNativeApp()) {
        setNotifPerm(granted ? 'granted' : 'denied');
        return;
      }
      if (typeof Notification === 'undefined') {
        setNotifPerm('denied');
        return;
      }
      setNotifPerm(await Notification.requestPermission());
    } catch {
      setNotifPerm('denied');
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono text-indigo-600 dark:text-indigo-400">
            Discipline Schedule & Alerts
          </p>
          <h1 className="mt-1 text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
            Reminders & Check-Ins
          </h1>
          <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
            Preset full-day schedule with 12-hour clock, forced check-ins, and spoken Stoic nudges.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start">
          <button
            type="button"
            onClick={onRestorePresets}
            className="h-11 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#121820] text-xs font-medium inline-flex items-center gap-2 hover:border-teal-500/50"
          >
            <RotateCcw className="w-3.5 h-3.5 text-teal-500" />
            Load Full Presets
          </button>
          <button
            type="button"
            onClick={() => onUpdateSettings({ soundAlerts: !data.settings.soundAlerts })}
            className="h-11 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#121820] text-xs font-medium inline-flex items-center gap-2"
          >
            {data.settings.soundAlerts ? (
              <Volume2 className="w-4 h-4 text-teal-500" />
            ) : (
              <VolumeX className="w-4 h-4 text-slate-400" />
            )}
            {data.settings.soundAlerts ? 'Chimes On' : 'Muted'}
          </button>
          <button
            type="button"
            onClick={askNotif}
            className="h-11 px-4 rounded-2xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-semibold"
          >
            {notifPerm === 'granted' ? 'Alerts Enabled' : notifPerm === 'denied' ? 'Alerts Blocked' : 'Allow Alerts'}
          </button>
        </div>
      </div>
      {notifPerm === 'denied' && (
        <p className="-mt-6 text-xs text-amber-600 dark:text-amber-400">
          Alerts are blocked. Enable notifications for Core in your phone/browser settings to receive alarms and reminders in the background.
        </p>
      )}

      {/* Live 12-Hour Clock + Next Alert + Discipline Guard Toggles */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-6">
          <p className="text-xs text-slate-500 dark:text-slate-400">Current time (12-hour)</p>
          <p className="mt-1.5 text-4xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {formatTime12h(now, true)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            <span className="font-bn">{formatWeekdayBangla(now)}</span>, {now.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}
          </p>
        </div>

        <div className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 flex flex-col justify-between">
          <div className="flex items-center gap-2 text-xs font-mono text-teal-600 dark:text-teal-400">
            <Bell className="w-3.5 h-3.5" />
            Next scheduled alert
          </div>
          {nextInfo ? (
            <div className="mt-2">
              <p className="text-lg font-semibold text-slate-900 dark:text-white truncate">
                {nextInfo.r.title}
              </p>
              <p className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-1">
                {nextInfo.r.category} · {formatHHMM12h(nextInfo.r.time)} · in{' '}
                {formatDurationHm(nextInfo.diff)}
              </p>
            </div>
          ) : (
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
              No active reminders enabled.
            </p>
          )}
        </div>

        <div className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 space-y-3">
          <p className="text-xs font-mono text-slate-500 dark:text-slate-400">Auto Discipline Rules</p>
          {[
            {
              key: 'strictCheckIn' as const,
              label: 'Force check-in lock',
              val: data.settings.strictCheckIn,
            },
            {
              key: 'stoicAutoVoice' as const,
              label: 'Auto AI Stoic voice',
              val: data.settings.stoicAutoVoice,
            },
            {
              key: 'hourlyChime' as const,
              label: 'Hourly time chime',
              val: data.settings.hourlyChime,
            },
          ].map((rule) => (
            <div key={rule.key} className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                {rule.label}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={rule.val}
                onClick={() => onUpdateSettings({ [rule.key]: !rule.val })}
                className={`w-10 h-6 rounded-full p-0.5 transition-colors ${
                  rule.val ? 'bg-teal-600 dark:bg-teal-500' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                    rule.val ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Create Reminder */}
      <form
        onSubmit={handleSubmit}
        className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Add Custom Reminder
          </h2>
          <div className="flex items-center gap-4 text-xs">
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={strict}
                onChange={(e) => setStrict(e.target.checked)}
                className="accent-teal-600 w-4 h-4 rounded"
              />
              Strict check-in
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={speakAI}
                onChange={(e) => setSpeakAI(e.target.checked)}
                className="accent-teal-600 w-4 h-4 rounded"
              />
              AI Voice nudge
            </label>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g., Drink 250ml water & stand tall"
            className="sm:col-span-5 h-12 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131B] text-sm"
          />
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as ReminderCategory)}
            className="sm:col-span-2 h-12 px-3 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131B] text-sm"
          >
            {CATEGORIES.filter((c) => c !== 'All').map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <input
            type="time"
            value={time}
            onChange={(e) => setTime(e.target.value)}
            className="sm:col-span-2 h-12 px-3 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131B] text-sm font-mono"
          />
          <select
            value={interval}
            onChange={(e) => setIntervalMin(Number(e.target.value))}
            className="sm:col-span-2 h-12 px-3 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131B] text-xs"
          >
            <option value={0}>Daily</option>
            <option value={30}>Every 30m</option>
            <option value={45}>Every 45m</option>
            <option value={60}>Every 1h</option>
            <option value={90}>Every 1.5h</option>
            <option value={120}>Every 2h</option>
          </select>
          <button
            type="submit"
            className="sm:col-span-1 h-12 rounded-2xl bg-teal-600 text-white flex items-center justify-center hover:bg-teal-700"
            aria-label="Add reminder"
          >
            <Plus className="w-5 h-5" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-2">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">Days (none = every day)</span>
          {WEEKDAYS.map((w) => {
            const on = days.includes(w.d);
            return (
              <button key={w.d} type="button" onClick={() => setDays(on ? days.filter((x) => x !== w.d) : [...days, w.d])} className={`font-bn px-2 py-1 rounded-lg text-[11px] font-medium border ${on ? 'bg-teal-500 text-white border-teal-500' : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'}`}>
                {w.l}
              </button>
            );
          })}
        </div>
        <label className="block">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">Coach line to say with it (optional — the AI writes one if you leave it empty)</span>
          <input value={aiNote} onChange={(e) => setAiNote(e.target.value)} maxLength={160} placeholder="Hydrate now — your afternoon depends on it." className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131B] text-xs" />
        </label>
        <div className="flex flex-wrap gap-2 pt-1">
          {QUICK_PRESETS.map((p) => {
            const exists = data.reminders.some((r) => r.title === p.title);
            return (
              <button
                key={p.title}
                type="button"
                disabled={exists}
                onClick={() => onAddReminder({ ...p, enabled: true })}
                className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:border-teal-500/60 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {exists ? '✓' : '+'} {p.title} ({formatHHMM12h(p.time)})
              </button>
            );
          })}
        </div>
      </form>

      {/* Filter */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        {CATEGORIES.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setFilter(c)}
            className={`px-3.5 py-2 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 ${
              filter === c
                ? 'bg-slate-900 text-white dark:bg-teal-500 dark:text-slate-950'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800'
            }`}
          >
            {c}
          </button>
        ))}
      </div>

      {/* Reminder Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {filtered.map((rem) => (
          <div
            key={rem.id}
            className={`bg-white dark:bg-[#121820] border rounded-3xl p-5 flex items-center justify-between gap-4 transition-opacity ${
              rem.enabled
                ? 'border-slate-200 dark:border-slate-800'
                : 'border-slate-200/60 dark:border-slate-800/50 opacity-60'
            }`}
          >
            <div className="min-w-0 space-y-1">
              <p className="text-xs font-mono text-slate-500 dark:text-slate-400 flex items-center gap-1.5 flex-wrap">
                <span>{rem.category}</span>
                <span>·</span>
                <span>
                  {rem.intervalMinutes > 0
                    ? `Every ${rem.intervalMinutes}m`
                    : rem.repeatDays && rem.repeatDays.length && rem.repeatDays.length < 7
                      ? <span className="font-bn">{rem.repeatDays.map((d) => WEEKDAYS.find((w) => w.d === d)?.l).join(' ')}</span>
                      : rem.oneOffDate
                        ? `Once · ${rem.oneOffDate}`
                        : 'Daily'}
                </span>
                {rem.createdByAi && (
                  <span className="inline-flex items-center gap-1 text-teal-600 dark:text-teal-300" aria-label="Created by the AI coach">
                    <Sparkles className="w-3 h-3" /> AI
                  </span>
                )}
                {rem.strict && (
                  <ShieldAlert
                    className="w-3.5 h-3.5 text-amber-500 inline"
                    aria-label="Strict check-in"
                  />
                )}
                {rem.speakAI && (
                  <Sparkles
                    className="w-3.5 h-3.5 text-teal-500 inline"
                    aria-label="AI voice enabled"
                  />
                )}
              </p>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white truncate">
                {rem.title}
              </h3>
              <p className="text-2xl font-bold font-mono tabular-nums text-slate-800 dark:text-slate-100">
                {formatHHMM12h(rem.time)}
              </p>
              {rem.aiNote && <p className="text-[11px] text-teal-700 dark:text-teal-300">“{rem.aiNote}”</p>}
            </div>

            <div className="flex flex-col items-end gap-3 shrink-0">
              <button
                type="button"
                role="switch"
                aria-checked={rem.enabled}
                onClick={() => onToggleReminder(rem.id)}
                className={`w-12 h-7 rounded-full transition-colors p-0.5 ${
                  rem.enabled ? 'bg-teal-600 dark:bg-teal-500' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`block h-6 w-6 rounded-full bg-white shadow transition-transform ${
                    rem.enabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onTestReminder(rem)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:border-teal-500/50"
                >
                  Test
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteReminder(rem.id)}
                  aria-label="Delete reminder"
                  className="p-1.5 text-slate-400 hover:text-rose-600"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
