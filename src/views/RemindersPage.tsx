import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Edit3,
  LayoutGrid,
  ListChecks,
  MapPin,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  ShieldAlert,
  SkipForward,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { CoreData, Reminder, ReminderCategory, ReminderFrequency, UserSettings } from '../types/core';
import { isNativeApp } from '../services/ai';
import { ensureNotificationPermission } from '../services/native';
import { addDays, formatAge, formatDurationHm, formatHHMM12h, formatTime12h, formatWeekdayBangla, minutesUntilHHMM, toDateKey, weekStartKey } from '../utils/date';
import { wall, wallMinutes, zoneLabel } from '../utils/clock';
import { isReminderDueOn, ordinalSuffix, outcomeStats, reminderDayOfMonth, reminderDueLabel, reminderFrequency } from '../utils/recurrence';
import { PRESET_GROUPS, REMINDER_PRESETS, presetsInGroup, presetToReminder, reminderMatchesPreset } from '../utils/reminderPresets';
import { AiHealthChip } from '../components/v9/AiHealthChip';

interface RemindersPageProps {
  data: CoreData;
  onAddReminder: (rem: Omit<Reminder, 'id'>) => void;
  onUpdateReminder: (id: string, patch: Partial<Reminder>) => void;
  onLogOutcome: (id: string, status: 'done' | 'missed' | 'skipped', via?: 'checkin' | 'toast' | 'auto' | 'manual', dateKey?: string) => void;
  onToggleReminder: (id: string) => void;
  onDeleteReminder: (id: string) => void;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  onRestorePresets: () => void;
  onTestReminder: (rem: Reminder) => void;
  /** v9: run the coach's own check right now (it schedules reminders into gaps). */
  onCoachCheck?: () => void;
}

const CATEGORIES: Array<'All' | ReminderCategory> = [
  'All', 'Wake', 'Room', 'Water', 'Breathing', 'Gym', 'Meal', 'Care', 'Stoic', 'Posture', 'Focus', 'Sleep', 'Medicine', 'Activity', 'General',
];
const WEEKDAYS = [
  { d: 1, l: 'Mon' }, { d: 2, l: 'Tue' }, { d: 3, l: 'Wed' }, { d: 4, l: 'Thu' }, { d: 5, l: 'Fri' }, { d: 6, l: 'Sat' }, { d: 0, l: 'Sun' },
];

type Tab = 'schedule' | 'templates' | 'missed';
type MissedRange = 'today' | 'week' | 'month';

const CARD = 'bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl';
const BTN = 'h-11 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#121820] text-xs font-medium inline-flex items-center gap-2 hover:border-teal-500/50 transition';
const INPUT = 'h-12 px-3 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131B] text-sm';
const CHIP_BTN = 'h-10 px-3 rounded-xl text-xs font-semibold border transition';

/** Compact editor used for both "add" and "edit". */
function ReminderEditor({
  initial,
  onSave,
  onCancel,
}: {
  initial?: Reminder;
  onSave: (rem: Omit<Reminder, 'id'>) => void;
  onCancel?: () => void;
}) {
  const [title, setTitle] = useState(initial?.title || '');
  const [category, setCategory] = useState<ReminderCategory>(initial?.category || 'General');
  const [time, setTime] = useState(initial?.time || '09:00');
  const [frequency, setFrequency] = useState<ReminderFrequency>(initial ? reminderFrequency(initial) : 'daily');
  const [days, setDays] = useState<number[]>(initial?.repeatDays?.length ? initial.repeatDays : [1, 2, 3, 4, 5]);
  const [dayOfMonth, setDayOfMonth] = useState<number>(initial ? reminderDayOfMonth(initial) : 1);
  const [oneOffDate, setOneOffDate] = useState<string>(initial?.oneOffDate || toDateKey());
  const [interval, setIntervalMin] = useState(initial?.intervalMinutes || 0);
  const [strict, setStrict] = useState(initial?.strict ?? true);
  const [speakAI, setSpeakAI] = useState(initial?.speakAI ?? true);
  const [aiNote, setAiNote] = useState(initial?.aiNote || '');

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !time) return;
    onSave({
      title: title.trim(),
      category,
      time,
      intervalMinutes: frequency === 'daily' ? Number(interval) || 0 : 0,
      enabled: initial?.enabled ?? true,
      strict,
      speakAI,
      frequency,
      repeatDays: frequency === 'weekly' ? [...days].sort((a, b) => a - b) : undefined,
      dayOfMonth: frequency === 'monthly' ? dayOfMonth : undefined,
      oneOffDate: frequency === 'once' ? oneOffDate : undefined,
      aiNote: aiNote.trim() || undefined,
    });
  };

  return (
    <form onSubmit={submit} className={`${CARD} p-5 space-y-4`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
          {initial ? <><Pencil className="w-4 h-4 text-teal-500" /> Edit reminder</> : <><Plus className="w-4 h-4 text-teal-500" /> New reminder</>}
        </h2>
        <div className="flex items-center gap-4 text-xs">
          <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-600 dark:text-slate-300">
            <input type="checkbox" checked={strict} onChange={(e) => setStrict(e.target.checked)} className="accent-teal-600 w-4 h-4" />
            Strict check-in
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-600 dark:text-slate-300">
            <input type="checkbox" checked={speakAI} onChange={(e) => setSpeakAI(e.target.checked)} className="accent-teal-600 w-4 h-4" />
            Coach voice
          </label>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
        <input type="text" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What should Core remind you?" className={`sm:col-span-6 ${INPUT}`} />
        <select value={category} onChange={(e) => setCategory(e.target.value as ReminderCategory)} className={`sm:col-span-3 ${INPUT}`} aria-label="Category">
          {CATEGORIES.filter((c) => c !== 'All').map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <input type="time" required value={time} onChange={(e) => setTime(e.target.value)} className={`sm:col-span-3 ${INPUT} font-mono`} aria-label="Time" />
      </div>

      {/* v5 timeframe: every day / every week / every month / once */}
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-2">Repeats</p>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Repeats">
          {([
            ['daily', 'Every day', CalendarDays],
            ['weekly', 'Every week', CalendarDays],
            ['monthly', 'Every month', CalendarDays],
            ['once', 'Once', Clock],
          ] as Array<[ReminderFrequency, string, typeof CalendarDays]>).map(([f, label, Icon]) => (
            <button key={f} type="button" role="radio" aria-checked={frequency === f} onClick={() => setFrequency(f)} className={`${CHIP_BTN} inline-flex items-center gap-1.5 ${frequency === f ? 'bg-teal-600 border-teal-600 text-white' : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-teal-500/50'}`}>
              <Icon className="w-3.5 h-3.5" />{label}
            </button>
          ))}
        </div>
        {frequency === 'weekly' && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">On</span>
            {WEEKDAYS.map((w) => {
              const on = days.includes(w.d);
              return (
                <button key={w.d} type="button" aria-pressed={on} onClick={() => setDays(on ? days.filter((x) => x !== w.d) : [...days, w.d])} className={`px-3 h-9 rounded-lg text-xs font-semibold border transition ${on ? 'bg-teal-500 text-white border-teal-500' : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'}`}>
                  {w.l}
                </button>
              );
            })}
            {days.length === 0 && <span className="text-[11px] text-rose-500">Pick at least one day</span>}
          </div>
        )}
        {frequency === 'monthly' && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">On day</span>
            <select value={dayOfMonth} onChange={(e) => setDayOfMonth(Number(e.target.value))} className="h-9 px-2 rounded-lg text-xs border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0D131B]" aria-label="Day of month">
              {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}{ordinalSuffix(d)}</option>)}
            </select>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">of every month</span>
          </div>
        )}
        {frequency === 'once' && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input type="date" value={oneOffDate} onChange={(e) => setOneOffDate(e.target.value)} className="h-10 px-3 rounded-xl text-xs border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0D131B]" aria-label="Date" />
          </div>
        )}
        {frequency === 'daily' && (
          <select value={interval} onChange={(e) => setIntervalMin(Number(e.target.value))} className="mt-2 h-10 px-3 rounded-xl text-xs border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0D131B]" aria-label="Repeat through the day">
            <option value={0}>Once a day at this time</option>
            <option value={30}>Repeat every 30 min</option>
            <option value={45}>Repeat every 45 min</option>
            <option value={60}>Repeat every hour</option>
            <option value={90}>Repeat every 1.5 h</option>
            <option value={120}>Repeat every 2 h</option>
          </select>
        )}
      </div>

      <label className="block">
        <span className="text-[11px] text-slate-500 dark:text-slate-400">Coach line to say with it (optional — the AI writes one if left empty)</span>
        <input value={aiNote} onChange={(e) => setAiNote(e.target.value)} maxLength={160} placeholder="Hydrate now — your afternoon depends on it." className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131B] text-xs" />
      </label>
      <div className="flex items-center gap-2">
        <button type="submit" className="h-11 px-5 rounded-2xl bg-teal-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-teal-700 active:scale-95 transition">
          <Check className="w-4 h-4" />{initial ? 'Save changes' : 'Add reminder'}
        </button>
        {initial && onCancel && (
          <button type="button" onClick={onCancel} className={BTN}>Cancel</button>
        )}
      </div>
    </form>
  );
}

export const RemindersPage: React.FC<RemindersPageProps> = ({
  data,
  onAddReminder,
  onUpdateReminder,
  onLogOutcome,
  onToggleReminder,
  onDeleteReminder,
  onUpdateSettings,
  onRestorePresets,
  onTestReminder,
  onCoachCheck,
}) => {
  const [now, setNow] = useState(() => wall());
  const [tab, setTab] = useState<Tab>('schedule');
  const [filter, setFilter] = useState<'All' | ReminderCategory>('All');
  const [editing, setEditing] = useState<string | null>(null);
  const [notifPerm, setNotifPerm] = useState<string>(typeof Notification !== 'undefined' ? Notification.permission : 'unsupported');
  const [missedRange, setMissedRange] = useState<MissedRange>('today');
  const [templateQuery, setTemplateQuery] = useState('');
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const id = window.setInterval(() => setNow(wall()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const today = toDateKey(now);
  const reminders = data.reminders;
  const logs = data.reminderLogs || {};
  const grace = data.settings.missedGraceMinutes || 15;

  // ---- stats ----
  const stats = useMemo(() => {
    const week = outcomeStats(logs, weekStartKey(today), today);
    const month = outcomeStats(logs, `${today.slice(0, 7)}-01`, today);
    const todayOutcomes = Object.values(logs[today] || {});
    const doneToday = todayOutcomes.filter((o) => o.status === 'done').length;
    const missedToday = todayOutcomes.filter((o) => o.status === 'missed').length;
    const nowMin = wallMinutes(now);
    const pendingToday = reminders.filter((r) => {
      if (!r.enabled || r.intervalMinutes > 0 || !isReminderDueOn(r, today)) return false;
      if (logs[today]?.[r.id]) return false;
      const dueMin = Number(r.time.slice(0, 2)) * 60 + Number(r.time.slice(3));
      return nowMin >= dueMin;
    }).length;
    return { week, month, doneToday, missedToday, pendingToday };
  }, [logs, reminders, now, today]);

  const nextInfo = useMemo(() => {
    const enabled = reminders.filter((r) => r.enabled && r.intervalMinutes <= 0 && isReminderDueOn(r, today));
    if (enabled.length === 0) return null;
    const withDiff = enabled.map((r) => ({ r, diff: minutesUntilHHMM(now, r.time) })).sort((a, b) => a.diff - b.diff);
    return withDiff[0];
  }, [reminders, now, today]);

  const filtered = useMemo(() => {
    const list = filter === 'All' ? reminders : reminders.filter((r) => r.category === filter);
    return [...list].sort((a, b) => (a.enabled === b.enabled ? a.time.localeCompare(b.time) : a.enabled ? -1 : 1));
  }, [reminders, filter]);

  // ---- missed list ----
  const missedRows = useMemo(() => {
    const from = missedRange === 'today' ? today : missedRange === 'week' ? weekStartKey(today) : `${today.slice(0, 7)}-01`;
    const rows: Array<{ key: string; rem: Reminder; status: 'missed' | 'skipped' }> = [];
    for (let k = from; k <= today; k = addDays(k, 1)) {
      const day = logs[k];
      if (!day) continue;
      for (const [id, o] of Object.entries(day)) {
        if (o.status === 'done') continue;
        const rem = reminders.find((r) => r.id === id);
        if (!rem) continue;
        rows.push({ key: `${k}_${id}`, rem, status: o.status });
      }
    }
    return rows.sort((a, b) => (a.key < b.key ? 1 : -1));
  }, [logs, reminders, today, missedRange]);

  const askNotif = async () => {
    try {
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

  const statusFor = (r: Reminder): { label: string; cls: string } => {
    const o = logs[today]?.[r.id];
    if (o?.status === 'done') return { label: 'Done today', cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' };
    if (o?.status === 'missed') return { label: 'Missed today', cls: 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300' };
    if (o?.status === 'skipped') return { label: 'Skipped today', cls: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400' };
    if (!r.enabled) return { label: 'Paused', cls: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400' };
    if (!isReminderDueOn(r, today)) return { label: 'Not today', cls: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400' };
    const diff = minutesUntilHHMM(now, r.time);
    if (diff === 0) return { label: 'Due now', cls: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300' };
    return { label: `In ${formatDurationHm(diff)}`, cls: 'bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300' };
  };

  const templates = useMemo(() => {
    const q = templateQuery.trim().toLowerCase();
    return PRESET_GROUPS.map((group) => ({ group, items: presetsInGroup(group).filter((p) => !q || p.title.toLowerCase().includes(q) || p.category.toLowerCase().includes(q)) })).filter((g) => g.items.length > 0);
  }, [templateQuery]);
  const addedCount = useMemo(() => REMINDER_PRESETS.filter((p) => reminders.some((r) => reminderMatchesPreset(r, p))).length, [reminders]);
  const aiToday = useMemo(() => reminders.filter((r) => r.enabled && r.createdByAi && r.oneOffDate === toDateKey(now)).sort((a, b) => a.time.localeCompare(b.time)), [reminders, now]);

  return (
    <div className="space-y-6">
      {/* header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono text-indigo-600 dark:text-indigo-400 flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5" />{zoneLabel()}
          </p>
          <h1 className="mt-1 text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">Reminders & Check-Ins</h1>
          <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400 max-w-xl">
            Daily, weekly or monthly — Core tracks what you did and what you missed, so nothing slips quietly.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start">
          <button type="button" onClick={askNotif} className="h-11 px-4 rounded-2xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-semibold">
            {notifPerm === 'granted' ? 'Alerts Enabled' : notifPerm === 'denied' ? 'Alerts Blocked' : 'Allow Alerts'}
          </button>
          <button type="button" onClick={() => onUpdateSettings({ soundAlerts: !data.settings.soundAlerts })} className={BTN}>
            {data.settings.soundAlerts ? <Volume2 className="w-4 h-4 text-teal-500" /> : <VolumeX className="w-4 h-4 text-slate-400" />}
            {data.settings.soundAlerts ? 'Chimes On' : 'Muted'}
          </button>
        </div>
      </div>
      {notifPerm === 'denied' && (
        <p className="-mt-4 text-xs text-amber-600 dark:text-amber-400">Alerts are blocked. Enable notifications for Core in your phone/browser settings to receive alarms and reminders in the background.</p>
      )}

      {/* v9: the coach's own reminders — what it scheduled, whether it is on, and a one-tap check */}
      <section className="rounded-3xl bg-gradient-to-br from-indigo-600 via-violet-600 to-fuchsia-600 text-white p-5 shadow-lg shadow-indigo-600/20">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-mono uppercase tracking-widest text-indigo-100 inline-flex items-center gap-1.5"><Sparkles className="w-3.5 h-3.5" /> The coach makes reminders too</p>
            <h2 className="mt-1 text-xl font-black tracking-tight">{data.settings.coachAutopilot === false ? 'Autopilot is off' : aiToday.length ? `${aiToday.length} reminder${aiToday.length === 1 ? '' : 's'} from the coach today` : 'It fills the gaps you did not plan'}</h2>
            <p className="mt-1 text-sm text-indigo-100 max-w-xl">
              {data.settings.coachAutopilot === false
                ? 'Turn it on and the coach watches your water gaps, the rain, your reading goal and overdue tasks — and schedules what is missing, with a fresh spoken line at the time.'
                : aiToday.length
                ? aiToday.map((r) => `${r.title} ${formatHHMM12h(r.time)}`).join(' · ')
                : 'Nothing needed planning yet. Tell the coach "remind me to stretch at 4" or let it find the gaps on its own.'}
            </p>
          </div>
          <div className="flex flex-col items-end gap-2">
            <AiHealthChip compact className="border-white/30 bg-white/15 text-white" />
            <div className="flex gap-2">
              <button type="button" onClick={() => onUpdateSettings({ coachAutopilot: data.settings.coachAutopilot === false })} className="rounded-2xl bg-white/15 hover:bg-white/25 px-4 py-2 text-xs font-bold">
                {data.settings.coachAutopilot === false ? 'Turn on' : 'Turn off'}
              </button>
              {onCoachCheck && data.settings.coachAutopilot !== false && (
                <button type="button" onClick={onCoachCheck} className="rounded-2xl bg-white text-indigo-700 px-4 py-2 text-xs font-bold active:scale-95 transition">Check now</button>
              )}
            </div>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-2 text-[11px] font-semibold">
          <label className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 cursor-pointer">
            <input type="checkbox" checked={data.settings.aiReminderLines !== false} onChange={(e) => onUpdateSettings({ aiReminderLines: e.target.checked })} className="accent-white" />
            fresh AI line when a reminder fires
          </label>
          <label className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 cursor-pointer">
            <input type="checkbox" checked={data.settings.strictCheckIn !== false} onChange={(e) => onUpdateSettings({ strictCheckIn: e.target.checked })} className="accent-white" />
            strict reminders lock the screen
          </label>
        </div>
      </section>

      {/* stats strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard label="Today" value={`${stats.doneToday}`} sub={`${stats.doneToday} done · ${stats.missedToday} missed · ${stats.pendingToday} pending`} tone={stats.missedToday > 0 ? 'rose' : 'teal'} />
        <StatCard label="This week" value={stats.week.adherence === null ? '—' : `${Math.round(stats.week.adherence * 100)}%`} sub={`${stats.week.done} done · ${stats.week.missed} missed`} tone="indigo" />
        <StatCard label="This month" value={stats.month.adherence === null ? '—' : `${Math.round(stats.month.adherence * 100)}%`} sub={`${stats.month.done} done · ${stats.month.missed} missed`} tone="emerald" />
        <div className={`${CARD} p-4 flex flex-col justify-between`}>
          <p className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5"><Clock className="w-3.5 h-3.5" />Now</p>
          <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">{formatTime12h(now, true)}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">{formatWeekdayBangla(now)}</p>
        </div>
      </div>

      {/* next alert + rules */}
      <div className={`${CARD} p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3`}>
        <div className="flex items-center gap-3 min-w-0">
          <span className="h-10 w-10 rounded-2xl bg-indigo-50 dark:bg-indigo-500/15 flex items-center justify-center shrink-0"><Bell className="w-5 h-5 text-indigo-600 dark:text-indigo-300" /></span>
          {nextInfo ? (
            <div className="min-w-0">
              <p className="text-xs font-mono text-indigo-600 dark:text-indigo-400">Next alert</p>
              <p className="text-base font-semibold text-slate-900 dark:text-white truncate">{nextInfo.r.title}</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">{nextInfo.r.category} · {formatHHMM12h(nextInfo.r.time)} · in {formatDurationHm(nextInfo.diff)}</p>
            </div>
          ) : (
            <div>
              <p className="text-xs font-mono text-indigo-600 dark:text-indigo-400">Next alert</p>
              <p className="text-sm text-slate-500 dark:text-slate-400">No reminders scheduled. Add one below or pick a template.</p>
            </div>
          )}
        </div>
        <div className="flex items-center gap-4 flex-wrap">
          {([
            ['strictCheckIn', 'Force check-in lock'],
            ['stoicAutoVoice', 'Coach voice on alerts'],
            ['autoFollowUpMissed', 'Follow-up reminder when missed'],
            ['hourlyChime', 'Hourly chime'],
          ] as const).map(([key, label]) => (
            <label key={key} className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
              <input type="checkbox" checked={key === 'autoFollowUpMissed' ? data.settings.autoFollowUpMissed !== false : Boolean(data.settings[key])} onChange={(e) => onUpdateSettings({ [key]: e.target.checked } as Partial<UserSettings>)} className="accent-teal-600 w-4 h-4" />
              {label}
            </label>
          ))}
        </div>
      </div>

      {/* tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5" role="tablist">
        {([
          ['schedule', 'Schedule', ListChecks, reminders.length],
          ['templates', 'Templates', LayoutGrid, REMINDER_PRESETS.length],
          ['missed', 'Missed', AlertTriangle, stats.week.missed],
        ] as Array<[Tab, string, typeof Bell, number]>).map(([t, label, Icon, count]) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`px-3.5 h-10 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition ${tab === t ? 'bg-slate-900 text-white dark:bg-teal-500 dark:text-slate-950' : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800'}`}>
            <Icon className="w-3.5 h-3.5" />{label}
            <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono ${tab === t ? 'bg-white/20' : 'bg-slate-200/70 dark:bg-slate-800'}`}>{count}</span>
          </button>
        ))}
      </div>

      {tab === 'schedule' && (
        <>
          <ReminderEditor onSave={(rem) => onAddReminder(rem)} />

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {CATEGORIES.map((c) => (
              <button key={c} type="button" onClick={() => setFilter(c)} className={`px-3.5 py-2 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 ${filter === c ? 'bg-slate-900 text-white dark:bg-teal-500 dark:text-slate-950' : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800'}`}>{c}</button>
            ))}
          </div>

          {reminders.length === 0 ? (
            <EmptyState onTemplates={() => setTab('templates')} />
          ) : filtered.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-8">Nothing in this category.</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filtered.map((rem) => {
                const st = statusFor(rem);
                const isEditing = editing === rem.id;
                return (
                  <div key={rem.id} className={`${CARD} p-5 transition-opacity ${rem.enabled ? '' : 'opacity-70'}`}>
                    {isEditing ? (
                      <div>
                        <ReminderEditor initial={rem} onCancel={() => setEditing(null)} onSave={(patch) => { onUpdateReminder(rem.id, patch); setEditing(null); }} />
                        <div className="flex justify-end gap-2 mt-3">
                          <button type="button" onClick={() => { onLogOutcome(rem.id, 'done', 'manual'); setEditing(null); }} className={`${BTN} h-9`}><CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />Mark done today</button>
                          <button type="button" onClick={() => onDeleteReminder(rem.id)} className={`${BTN} h-9 text-rose-600`}><Trash2 className="w-3.5 h-3.5" />Delete</button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0 space-y-1.5 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">{reminderDueLabel(rem)}</span>
                            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">{rem.category}</span>
                            {rem.createdByAi && <span className="inline-flex items-center gap-1 text-[11px] text-teal-600 dark:text-teal-300"><Sparkles className="w-3 h-3" />AI</span>}
                            {rem.strict && <ShieldAlert className="w-3.5 h-3.5 text-amber-500" aria-label="Strict check-in" />}
                            {rem.speakAI && <Sparkles className="w-3.5 h-3.5 text-teal-500" aria-label="Coach voice" />}
                          </div>
                          <h3 className="text-base font-semibold text-slate-900 dark:text-white leading-snug">{rem.title}</h3>
                          <div className="flex items-baseline gap-2 flex-wrap">
                            <p className="text-2xl font-bold font-mono tabular-nums text-slate-800 dark:text-slate-100">{formatHHMM12h(rem.time)}</p>
                            <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${st.cls}`}>{st.label}</span>
                          </div>
                          {rem.aiNote && <p className="text-[11px] text-teal-700 dark:text-teal-300">“{rem.aiNote}”</p>}
                          {rem.createdAt && (
                            <p className="text-[11px] text-slate-400 dark:text-slate-500">Added {formatAge(rem.createdAt, today)}</p>
                          )}
                        </div>
                        <div className="flex flex-col items-end gap-2 shrink-0">
                          <button type="button" role="switch" aria-checked={rem.enabled} aria-label={rem.enabled ? 'Pause reminder' : 'Enable reminder'} onClick={() => onToggleReminder(rem.id)} className={`w-12 h-7 rounded-full transition-colors p-0.5 ${rem.enabled ? 'bg-teal-600 dark:bg-teal-500' : 'bg-slate-300 dark:bg-slate-700'}`}>
                            <span className={`block h-6 w-6 rounded-full bg-white shadow transition-transform ${rem.enabled ? 'translate-x-5' : 'translate-x-0'}`} />
                          </button>
                          <div className="flex items-center gap-1">
                            <button type="button" onClick={() => setEditing(rem.id)} className="p-2 rounded-lg text-slate-500 hover:text-teal-600 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Edit reminder"><Edit3 className="w-4 h-4" /></button>
                            <button type="button" onClick={() => onTestReminder(rem)} className="px-2.5 h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-medium hover:border-teal-500/50">Test</button>
                            <button type="button" onClick={() => onDeleteReminder(rem.id)} className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Delete reminder"><Trash2 className="w-4 h-4" /></button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {tab === 'templates' && (
        <div className="space-y-4">
          <div className={`${CARD} p-5`}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2"><LayoutGrid className="w-4 h-4 text-teal-500" />Reminder templates</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{REMINDER_PRESETS.length} ready-made reminders in {PRESET_GROUPS.length} groups. Tap + to add — {addedCount} added so far.</p>
              </div>
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input value={templateQuery} onChange={(e) => setTemplateQuery(e.target.value)} placeholder="Search templates…" className={`${INPUT} h-10 pl-9 w-full sm:w-64 text-xs`} aria-label="Search templates" />
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" onClick={onRestorePresets} className="h-9 px-3 rounded-xl bg-teal-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-teal-700 active:scale-95"><RotateCcw className="w-3.5 h-3.5" />Add a full starter day</button>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">Adds the core daily reminders that are not already in your list.</span>
            </div>
          </div>
          {templates.map(({ group, items }) => (
            <div key={group} className={`${CARD} overflow-hidden`}>
              <button type="button" onClick={() => setOpenGroups((p) => ({ ...p, [group]: p[group] === false }))} aria-expanded={openGroups[group] !== false} className="w-full flex items-center justify-between px-5 py-3.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40">
                <span className="text-sm font-semibold text-slate-900 dark:text-white">{group} <span className="text-slate-400 font-normal">· {items.length}</span></span>
                <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${openGroups[group] === false ? '-rotate-90' : ''}`} />
              </button>
              {openGroups[group] !== false && (
                <div className="px-5 pb-5 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {items.map((p) => {
                    const added = reminders.some((r) => reminderMatchesPreset(r, p));
                    return (
                      <button key={p.id} type="button" disabled={added} onClick={() => onAddReminder(presetToReminder(p))} className={`flex items-center gap-3 text-left p-3 rounded-2xl border transition ${added ? 'border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/60 dark:bg-emerald-500/10' : 'border-slate-200 dark:border-slate-700 hover:border-teal-500/60 active:scale-[0.99]'}`}>
                        <span className="text-xl shrink-0">{p.emoji}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs font-semibold text-slate-900 dark:text-white truncate">{p.title}</span>
                          <span className="block text-[10px] text-slate-500 dark:text-slate-400">{p.category} · {formatHHMM12h(p.time)} · {p.frequency === 'weekly' ? 'weekly' : p.frequency === 'monthly' ? `day ${p.dayOfMonth}` : p.frequency === 'once' ? 'once' : p.intervalMinutes ? `every ${p.intervalMinutes} min` : 'daily'}</span>
                        </span>
                        <span className={`shrink-0 h-7 w-7 rounded-full flex items-center justify-center ${added ? 'bg-emerald-500 text-white' : 'bg-teal-600 text-white'}`}>{added ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
          {templates.length === 0 && <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-8">No templates match “{templateQuery}”.</p>}
        </div>
      )}

      {tab === 'missed' && (
        <div className="space-y-4">
          <div className="flex items-center gap-2 flex-wrap">
            {([['today', 'Today'], ['week', 'This week'], ['month', 'This month']] as Array<[MissedRange, string]>).map(([r, label]) => (
              <button key={r} type="button" onClick={() => setMissedRange(r)} className={`h-10 px-3.5 rounded-xl text-xs font-semibold transition ${missedRange === r ? 'bg-slate-900 text-white dark:bg-teal-500 dark:text-slate-950' : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800'}`}>{label}</button>
            ))}
            <span className="ml-auto text-xs text-slate-500 dark:text-slate-400">A reminder counts as missed {grace} min after its time.</span>
          </div>
          {missedRows.length === 0 ? (
            <div className={`${CARD} p-8 text-center`}>
              <CheckCircle2 className="w-10 h-10 mx-auto text-emerald-500" />
              <p className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">Nothing missed {missedRange === 'today' ? 'today' : missedRange === 'week' ? 'this week' : 'this month'}</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Keep going — missed items show up here so you can review them.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {missedRows.map((row) => (
                <div key={row.key} className={`${CARD} p-4 flex items-center gap-3`}>
                  <span className={`h-10 w-10 rounded-2xl flex items-center justify-center shrink-0 ${row.status === 'missed' ? 'bg-rose-50 dark:bg-rose-500/15' : 'bg-slate-100 dark:bg-slate-800'}`}>
                    {row.status === 'missed' ? <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-300" /> : <SkipForward className="w-5 h-5 text-slate-500" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">{row.rem.title}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{formatHHMM12h(row.rem.time)} · {row.key.slice(0, 10)} · {row.status}</p>
                  </div>
                  <button type="button" onClick={() => onLogOutcome(row.rem.id, 'done', 'manual', row.key.slice(0, 10))} className="h-9 px-3 rounded-xl bg-emerald-600 text-white text-[11px] font-semibold inline-flex items-center gap-1 active:scale-95"><Check className="w-3.5 h-3.5" />I did it</button>
                  <button type="button" onClick={() => onLogOutcome(row.rem.id, 'skipped', 'manual', row.key.slice(0, 10))} className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-[11px] font-medium">Skip</button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

function StatCard({ label, value, sub, tone }: { label: string; value: string; sub: string; tone: 'teal' | 'rose' | 'indigo' | 'emerald' }) {
  const toneCls = { teal: 'text-teal-600 dark:text-teal-300', rose: 'text-rose-600 dark:text-rose-300', indigo: 'text-indigo-600 dark:text-indigo-300', emerald: 'text-emerald-600 dark:text-emerald-300' }[tone];
  return (
    <div className={`${CARD} p-4`}>
      <p className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">{label}</p>
      <p className={`mt-1 text-3xl font-bold font-mono tabular-nums ${toneCls}`}>{value}</p>
      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{sub}</p>
    </div>
  );
}

function EmptyState({ onTemplates }: { onTemplates: () => void }) {
  return (
    <div className={`${CARD} p-8 text-center`}>
      <span className="mx-auto h-14 w-14 rounded-3xl bg-indigo-50 dark:bg-indigo-500/15 flex items-center justify-center"><Bell className="w-7 h-7 text-indigo-600 dark:text-indigo-300" /></span>
      <h3 className="mt-4 text-base font-semibold text-slate-900 dark:text-white">No reminders yet</h3>
      <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">Start blank with the form above, or pick from {REMINDER_PRESETS.length} ready-made reminders — morning, focus, sleep, weekly and monthly.</p>
      <button type="button" onClick={onTemplates} className="mt-4 h-11 px-5 rounded-2xl bg-teal-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-teal-700 active:scale-95"><LayoutGrid className="w-4 h-4" />Browse templates</button>
    </div>
  );
}
