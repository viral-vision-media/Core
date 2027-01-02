import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Ban,
  BedDouble,
  Check,
  CheckCircle2,
  Clock,
  DollarSign,
  Dumbbell,
  Flame,
  Leaf,
  Plus,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Sun,
  Timer,
  Trash2,
  Tv,
  Volume2,
  Wind,
  Trophy,
} from 'lucide-react';
import { BedEscapeState, CoreData, HealthBooster, NavTab, QuitHabit, Reminder, UserSettings } from '../types/core';
import { QuitPlanCard } from '../components/QuitPlanCard';
import { playTone, speakCoachSpeech, unlockAudio } from '../utils/audio';
import { toDateKey } from '../utils/date';
import { now as clockNow, realNowMs } from '../utils/clock';
import { playSfx } from '../utils/sfx';

interface AddictionPageProps {
  data: CoreData;
  onAddQuitHabit: (entry: Omit<QuitHabit, 'id' | 'startedAt' | 'cravingsDefeated' | 'resets'>) => void;
  onDeleteQuitHabit: (id: string) => void;
  onRecordCravingDefeated: (id: string) => void;
  onResetQuitHabit: (id: string) => void;
  onToggleBooster: (dateKey: string, boosterId: string) => void;
  onAddHealthBooster: (entry: Omit<HealthBooster, 'id'>) => void;
  onDeleteHealthBooster: (id: string) => void;
  onSetBedStatus: (inBedNow: boolean) => void;
  onUpdateBedEscapeSettings: (patch: Partial<BedEscapeState>) => void;
  onOpenBedEscape: () => void;
  onOpenPanicReset: () => void;
  onNavigate: (tab: NavTab) => void;
  /** v2 */
  onSetQuitPlan?: (id: string, plan: { protocol?: string[]; commitment?: string; recoveryPlan?: string; dailyLimitMinutes?: number }) => void;
  /** v5.3 */
  onRenewPledge?: (quitId: string) => boolean;
  onCelebrateMilestones?: () => Array<{ title: string; days: number }>;
  onUpdateSettings?: (patch: Partial<UserSettings>) => void;
  /** v4: creates the urge-shield reminder. */
  onAddReminder?: (rem: Omit<Reminder, 'id'> & { id?: string }) => void;
}

const SMOKING_MILESTONES = [
  { label: '20m', minutes: 20, title: 'Heart rate & blood pressure settle down' },
  { label: '12h', minutes: 12 * 60, title: 'Carbon monoxide clears back to normal' },
  { label: '48h', minutes: 48 * 60, title: 'Taste, smell & nerve endings sharpen' },
  { label: '2w', minutes: 14 * 24 * 60, title: 'Circulation & lung stamina rebound' },
  { label: '1m', minutes: 30 * 24 * 60, title: 'Coughing fades & cilia regenerate' },
  { label: '3m', minutes: 90 * 24 * 60, title: 'Deep breathing capacity climbs up to 30%' },
];

const BORED_SWAPS: Array<{ label: string; meta: string; tab?: NavTab; action?: 'escape' | 'panic' }> = [
  { label: '10 Fast Squats', meta: 'Floods brain with blood in 30s', tab: 'gym' },
  { label: '90s Breathe Reset', meta: 'Kills cravings & stress spike', tab: 'breathing' },
  { label: 'Cold Water + Garlic', meta: 'Body boost instead of phone', tab: 'water' },
  { label: 'Emergency Panic Reset', meta: 'Audio shield when urge hits hard', action: 'panic' },
  { label: '10m Deep Focus Sprint', meta: 'Steal your attention back', tab: 'focus' },
  { label: 'Get Out of Bed (60s)', meta: 'Physical pattern interrupt', action: 'escape' },
];

/** v2: real phone usage (Android Usage stats) with per-app limits — the "phone reality" of digital habits. */
const PhoneRealityCard: React.FC<{ data: CoreData; onUpdateSettings?: (patch: Partial<UserSettings>) => void }> = ({ data, onUpdateSettings }) => {
  const today = toDateKey();
  const usage = data.appUsage?.[today] || {};
  const top = Object.entries(usage).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const total = Object.values(usage).reduce((s, m) => s + m, 0);
  const limits = data.settings.phoneRealityPerAppLimits || {};
  return (
    <div className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-mono text-sky-600 dark:text-sky-400 uppercase tracking-wider">Phone reality</p>
          <h3 className="text-lg font-bold text-slate-900 dark:text-white">Other apps today</h3>
        </div>
        <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
          <input type="checkbox" checked={Boolean(data.settings.phoneRealityEnabled)} onChange={(e) => onUpdateSettings?.({ phoneRealityEnabled: e.target.checked })} className="accent-teal-600" />
          measure
        </label>
      </div>
      {top.length === 0 ? (
        <p className="text-xs text-slate-500 dark:text-slate-400">No other-app usage yet. On Android, turn on “measure” and grant Usage access in Settings → Permissions Center — or log it manually with the AI coach (“I spent 40 minutes on TikTok”).</p>
      ) : (
        <>
          <p className="text-sm font-semibold text-slate-900 dark:text-white">{Math.floor(total / 60)}h {total % 60}m other apps</p>
          <ul className="space-y-1.5">
            {top.map(([app, min]) => {
              const limit = limits[app];
              const over = limit && min >= limit;
              const pct = limit ? Math.min(100, (min / limit) * 100) : 0;
              return (
                <li key={app} className="text-xs">
                  <div className="flex justify-between"><span className="truncate">{app}</span><span className={`font-mono tabular-nums ${over ? 'text-rose-600 dark:text-rose-300 font-semibold' : 'text-slate-500'}`}>{min}m{limit ? ` / ${limit}m` : ''}</span></div>
                  {limit && <div className="h-1 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden mt-0.5"><div className={`h-full ${over ? 'bg-rose-500' : 'bg-teal-500'}`} style={{ width: `${pct}%` }} /></div>}
                </li>
              );
            })}
          </ul>
        </>
      )}
      <p className="text-[10px] text-slate-400">Digital habits only change when the real numbers are in front of you. Ask the coach to set a limit: “limit YouTube to 30 minutes a day”.</p>
    </div>
  );
};

function formatElapsedClock(ms: number) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const secs = sec % 60;
  return {
    days,
    hours: String(hours).padStart(2, '0'),
    mins: String(mins).padStart(2, '0'),
    secs: String(secs).padStart(2, '0'),
    totalMinutes: sec / 60,
    totalDays: ms / 86400000,
  };
}

export const AddictionPage: React.FC<AddictionPageProps> = ({
  data,
  onAddQuitHabit,
  onDeleteQuitHabit,
  onRecordCravingDefeated,
  onResetQuitHabit,
  onToggleBooster,
  onAddHealthBooster,
  onDeleteHealthBooster,
  onSetBedStatus,
  onUpdateBedEscapeSettings,
  onOpenBedEscape,
  onOpenPanicReset,
  onNavigate,
  onRenewPledge,
  onCelebrateMilestones,
  onSetQuitPlan,
  onUpdateSettings,
  onAddReminder,
}) => {
  const [section, setSection] = useState<'bed' | 'quit' | 'boosters'>('bed');
  const [nowMs, setNowMs] = useState(() => realNowMs());
  const [urgeTimerSec, setUrgeTimerSec] = useState(0);
  const [urgeHabitId, setUrgeHabitId] = useState<string | null>(null);
  const [resetLockHabit, setResetLockHabit] = useState<QuitHabit | null>(null);
  const [resetCountdown, setResetCountdown] = useState(0);
  const [milestoneBanner, setMilestoneBanner] = useState('');

  useEffect(() => {
    if (!resetLockHabit) {
      setResetCountdown(0);
      return;
    }
    setResetCountdown(30);
    const id = window.setInterval(() => {
      setResetCountdown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [resetLockHabit]);

  // Add custom quit habit state
  const [newQuitTitle, setNewQuitTitle] = useState('');
  const [newQuitCategory, setNewQuitCategory] = useState<QuitHabit['category']>('Other');
  const [newQuitCost, setNewQuitCost] = useState('0');
  const [newQuitMins, setNewQuitMins] = useState('30');
  const [newQuitWhy, setNewQuitWhy] = useState('');
  const [showQuitForm, setShowQuitForm] = useState(false);

  // Add custom booster state
  const [newBstTitle, setNewBstTitle] = useState('');
  const [newBstDose, setNewBstDose] = useState('');
  const [newBstTiming, setNewBstTiming] = useState<HealthBooster['timing']>('Morning');
  const [newBstBenefit, setNewBstBenefit] = useState('');
  const [showBstForm, setShowBstForm] = useState(false);

  const todayKey = toDateKey();
  const quitHabits = data.quitHabits || [];
  const boosters = data.healthBoosters || [];
  const todayBoosters = data.boosterLogs?.[todayKey] || {};
  const bed: BedEscapeState = data.bedEscape || {
    inBedNow: false,
    lastStatusAt: clockNow().toISOString(),
    escapesToday: {},
    minutesOutToday: {},
    phoneOutOfBedRule: true,
    noTvInBedRule: true,
    bedEscapeStreak: 0,
    lastEscapeDate: '',
    bedAlertIntervalMin: 45,
  };

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(realNowMs()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // v5.3: celebrate newly reached quit milestones once (I-Am-Sober style) — fanfare + banner.
  useEffect(() => {
    if (!onCelebrateMilestones) return;
    const hits = onCelebrateMilestones();
    if (!hits.length) return;
    playSfx('levelUp');
    playSfx('reward', 600);
    setMilestoneBanner(hits.map((h) => `${h.days} day${h.days === 1 ? '' : 's'} clean — ${h.title}`).join(' · '));
    window.setTimeout(() => setMilestoneBanner(''), 6000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (urgeTimerSec <= 0) return;
    const id = window.setInterval(() => {
      setUrgeTimerSec((prev) => {
        if (prev <= 1) {
          if (data.settings.soundAlerts) playTone(587.33, 0.35, 0.08);
          speakCoachSpeech(
            'You surfed the urge for five full minutes. The craving wave passed. You are in control.',
            data.settings,
            'Calm, proud, firm male mentor voice',
            { isCue: true }
          ).catch(() => {});
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [urgeTimerSec > 0, data.settings]);

  const totals = useMemo(() => {
    return quitHabits.reduce(
      (acc, q) => {
        const cleanDays = Math.max(0, (nowMs - new Date(q.startedAt).getTime()) / 86400000);
        acc.moneySaved += cleanDays * (q.dailyCost || 0);
        acc.hoursReclaimed += (cleanDays * (q.dailyMinutesWasted || 0)) / 60;
        acc.cravings += q.cravingsDefeated || 0;
        return acc;
      },
      { moneySaved: 0, hoursReclaimed: 0, cravings: 0 }
    );
  }, [quitHabits, nowMs]);

  const boostersDoneCount = boosters.filter((b) => todayBoosters[b.id]).length;
  const escapesToday = bed.escapesToday?.[todayKey] || 0;
  const minsOutToday = bed.minutesOutToday?.[todayKey] || 0;

  const startUrgeSurf = (habit: QuitHabit) => {
    unlockAudio();
    setUrgeHabitId(habit.id);
    setUrgeTimerSec(300);
    speakCoachSpeech(
      `Hold for five minutes. Remember why you quit ${habit.title}: ${habit.why || 'you deserve a clear mind and strong body'}.`,
      data.settings,
      'Calm, authoritative, grounded male mentor voice',
      { isCue: true }
    ).catch(() => {});
  };

  const speakWhy = (habit: QuitHabit) => {
    unlockAudio();
    speakCoachSpeech(
      `${habit.title}. ${habit.why || 'Stay strong. Cravings pass in five minutes.'} Do this instead: ${habit.replacement || 'Drink cold water and walk outside.'}`,
      data.settings,
      'Deep, calm, authoritative male mentor voice',
      { isCue: true }
    ).catch(() => {});
  };

  const handleAddQuit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newQuitTitle.trim()) return;
    onAddQuitHabit({
      title: newQuitTitle.trim(),
      category: newQuitCategory,
      dailyCost: Math.max(0, Number(newQuitCost) || 0),
      dailyMinutesWasted: Math.max(0, Number(newQuitMins) || 0),
      why: newQuitWhy.trim() || 'I choose freedom and clarity over cheap impulses.',
      replacement: 'Drink cold water, take 5 deep breaths, and leave the room.',
    });
    setNewQuitTitle('');
    setNewQuitWhy('');
    setShowQuitForm(false);
  };

  const handleAddBooster = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBstTitle.trim()) return;
    onAddHealthBooster({
      title: newBstTitle.trim(),
      dose: newBstDose.trim() || '1 serving',
      timing: newBstTiming,
      benefit: newBstBenefit.trim() || 'Daily natural vitality support',
    });
    setNewBstTitle('');
    setNewBstDose('');
    setNewBstBenefit('');
    setShowBstForm(false);
  };

  return (
    <div className="space-y-8">
      {/* v5.3: milestone celebration banner */}
      {milestoneBanner && (
        <div className="rounded-3xl bg-gradient-to-r from-amber-500 to-orange-500 text-slate-950 p-5 shadow-xl flex items-center gap-4 animate-slide-up" role="status">
          <Trophy className="w-8 h-8 shrink-0" />
          <div>
            <p className="text-sm font-black uppercase tracking-wider">Milestone unlocked</p>
            <p className="text-sm font-semibold mt-0.5">{milestoneBanner}</p>
          </div>
        </div>
      )}
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono text-rose-600 dark:text-rose-400">
            Reclaim Your Life · Bed Escape & Quit Sanctuary
          </p>
          <h1 className="mt-1 text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
            Break Loops &amp; Heal
          </h1>
          <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400 max-w-xl">
            Stop living in bed, break smoking, nail biting, TV &amp; bad scrolling, and fuel your body daily with garlic, ginger, and natural boosters.
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenBedEscape}
          className="h-11 px-5 rounded-2xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold inline-flex items-center gap-2 self-start whitespace-nowrap shrink-0 active:scale-95 transition"
        >
          <BedDouble className="w-4 h-4" />
          Escape Bed (60s)
        </button>
      </div>

      {/* Live Reclaimed Stats Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-4">
          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
            <BedDouble className="w-3.5 h-3.5 text-amber-500" /> Bed Escape Streak
          </p>
          <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {bed.bedEscapeStreak} days
          </p>
        </div>
        <div className="rounded-2xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-4">
          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
            <DollarSign className="w-3.5 h-3.5 text-emerald-500" /> Money Saved
          </p>
          <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            ${totals.moneySaved.toFixed(2)}
          </p>
        </div>
        <div className="rounded-2xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-4">
          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
            <Clock className="w-3.5 h-3.5 text-sky-500" /> Time Reclaimed
          </p>
          <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {totals.hoursReclaimed.toFixed(1)}h
          </p>
        </div>
        <div className="rounded-2xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-4">
          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
            <Leaf className="w-3.5 h-3.5 text-teal-500" /> Boosters Today
          </p>
          <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-teal-600 dark:text-teal-400">
            {boostersDoneCount} / {boosters.length}
          </p>
        </div>
      </div>

      {/* Section Switcher */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'bed' as const, label: 'Bed-Loop Breaker', icon: BedDouble },
          { id: 'quit' as const, label: `Quit Addictions (${quitHabits.length})`, icon: Ban },
          { id: 'boosters' as const, label: `Garlic & Boosters (${boostersDoneCount}/${boosters.length})`, icon: Leaf },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id)}
              className={`h-11 px-4 rounded-2xl text-xs font-semibold inline-flex items-center gap-2 border transition whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 border-slate-900 dark:border-teal-400'
                  : 'bg-white dark:bg-[#121820] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Icon className="w-4 h-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* SECTION 1: BED-LOOP BREAKER */}
      {section === 'bed' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <section className="lg:col-span-7 rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-6 sm:p-7 space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs font-mono text-amber-600 dark:text-amber-400">
                  Primary Habit Fix
                </p>
                <h2 className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">
                  Bed is for sleep only
                </h2>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  Toggle your live status so Core reminds you if you get stuck in bed scrolling or watching TV.
                </p>
              </div>
              <span
                className={`text-xs font-mono font-bold ${
                  bed.inBedNow
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {bed.inBedNow ? 'Currently IN bed' : 'Currently OUT of bed'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => onSetBedStatus(false)}
                className={`h-14 rounded-2xl border text-sm font-bold flex items-center justify-center gap-2 transition active:scale-95 ${
                  !bed.inBedNow
                    ? 'bg-emerald-600 border-emerald-600 text-white shadow-lg shadow-emerald-600/20'
                    : 'bg-slate-50 dark:bg-[#0D131B] border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200'
                }`}
              >
                <Sun className="w-4 h-4" /> I am OUT of bed
              </button>
              <button
                type="button"
                onClick={() => onSetBedStatus(true)}
                className={`h-14 rounded-2xl border text-sm font-bold flex items-center justify-center gap-2 transition active:scale-95 ${
                  bed.inBedNow
                    ? 'bg-rose-600 border-rose-600 text-white shadow-lg shadow-rose-600/20'
                    : 'bg-slate-50 dark:bg-[#0D131B] border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200'
                }`}
              >
                <BedDouble className="w-4 h-4" /> Going into bed
              </button>
            </div>

            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="rounded-2xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200/70 dark:border-slate-800 p-3.5">
                <p className="text-[10px] font-mono text-slate-500">Escapes Today</p>
                <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {escapesToday}
                </p>
              </div>
              <div className="rounded-2xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200/70 dark:border-slate-800 p-3.5">
                <p className="text-[10px] font-mono text-slate-500">Out-of-Bed Min</p>
                <p className="mt-1 text-xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  {minsOutToday}m
                </p>
              </div>
              <div className="rounded-2xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200/70 dark:border-slate-800 p-3.5">
                <p className="text-[10px] font-mono text-slate-500">Check Interval</p>
                <p className="mt-1 text-xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
                  {bed.bedAlertIntervalMin}m
                </p>
              </div>
            </div>

            {/* Bed Rules */}
            <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800/80">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Bedroom Iron Rules
              </h3>
              <button
                type="button"
                onClick={() => onUpdateBedEscapeSettings({ phoneOutOfBedRule: !bed.phoneOutOfBedRule })}
                className="w-full flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200/80 dark:border-slate-800 text-left"
              >
                <span className="inline-flex items-center gap-2.5 text-sm font-medium text-slate-800 dark:text-slate-200">
                  <Smartphone className="w-4 h-4 text-rose-500" />
                  Phone charges outside bed reach
                </span>
                <span
                  className={`h-6 w-11 rounded-full p-0.5 transition-colors flex items-center ${
                    bed.phoneOutOfBedRule ? 'bg-emerald-500 justify-end' : 'bg-slate-300 dark:bg-slate-700 justify-start'
                  }`}
                >
                  <span className="h-5 w-5 rounded-full bg-white shadow" />
                </span>
              </button>

              <button
                type="button"
                onClick={() => onUpdateBedEscapeSettings({ noTvInBedRule: !bed.noTvInBedRule })}
                className="w-full flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200/80 dark:border-slate-800 text-left"
              >
                <span className="inline-flex items-center gap-2.5 text-sm font-medium text-slate-800 dark:text-slate-200">
                  <Tv className="w-4 h-4 text-sky-500" />
                  Zero TV / videos lying in bed
                </span>
                <span
                  className={`h-6 w-11 rounded-full p-0.5 transition-colors flex items-center ${
                    bed.noTvInBedRule ? 'bg-emerald-500 justify-end' : 'bg-slate-300 dark:bg-slate-700 justify-start'
                  }`}
                >
                  <span className="h-5 w-5 rounded-full bg-white shadow" />
                </span>
              </button>

              <label className="block pt-1">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>In-bed check-in alert interval</span>
                  <span className="font-mono font-semibold">{bed.bedAlertIntervalMin} min</span>
                </div>
                <input
                  type="range"
                  min={15}
                  max={90}
                  step={15}
                  value={bed.bedAlertIntervalMin}
                  onChange={(e) => onUpdateBedEscapeSettings({ bedAlertIntervalMin: Number(e.target.value) })}
                  className="mt-2 w-full accent-amber-500"
                />
              </label>
            </div>
          </section>

          {/* Instant Replacement Menu */}
          <section className="lg:col-span-5 rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-6 sm:p-7 space-y-4">
            <div>
              <p className="text-xs font-mono text-teal-600 dark:text-teal-400">Pattern Interrupt</p>
              <h2 className="mt-1 text-xl font-bold text-slate-900 dark:text-white">
                Bored in bed? Swap it now
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Your brain wants stimulation, not the mattress. Pick one 60-second replacement:
              </p>
            </div>

            <div className="space-y-2.5">
              {BORED_SWAPS.map((swap) => (
                <button
                  key={swap.label}
                  type="button"
                  onClick={() => {
                    if (swap.action === 'escape') onOpenBedEscape();
                    else if (swap.action === 'panic') onOpenPanicReset();
                    else if (swap.tab) onNavigate(swap.tab);
                  }}
                  className="w-full p-4 rounded-2xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200/80 dark:border-slate-800 hover:border-teal-500/60 text-left flex items-center justify-between gap-3 transition active:scale-[0.99]"
                >
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">{swap.label}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">{swap.meta}</p>
                  </div>
                  <Sparkles className="w-4 h-4 text-teal-500 shrink-0" />
                </button>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* SECTION 2: QUIT ADDICTIONS */}
      {section === 'quit' && (
        <div className="space-y-6">
          {/* Active 5-Minute Surf the Urge Banner */}
          {urgeTimerSec > 0 && (
            <div className="rounded-3xl bg-slate-900 text-white border border-teal-500/50 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="text-xs font-mono text-teal-300 inline-flex items-center gap-1.5">
                  <Wind className="w-4 h-4" /> Surf the Urge · Do not give in
                </p>
                <p className="text-lg font-bold">
                  {quitHabits.find((q) => q.id === urgeHabitId)?.title || 'Craving Wave'}
                </p>
                <p className="text-xs text-slate-300">
                  Breathe slowly and wait out the peak. Cravings fade fast after 5 minutes.
                </p>
              </div>
              <div className="flex items-center gap-4 shrink-0">
                <span className="text-4xl font-bold font-mono tabular-nums text-teal-300">
                  {String(Math.floor(urgeTimerSec / 60)).padStart(2, '0')}:
                  {String(urgeTimerSec % 60).padStart(2, '0')}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (urgeHabitId) onRecordCravingDefeated(urgeHabitId);
                    setUrgeTimerSec(0);
                  }}
                  className="h-11 px-4 rounded-xl bg-emerald-500 text-slate-950 text-xs font-bold whitespace-nowrap"
                >
                  Craving Gone (+1)
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Live Clean Clocks
            </h2>
            <button
              type="button"
              onClick={() => setShowQuitForm((v) => !v)}
              className="h-10 px-4 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" /> Add Habit to Quit
            </button>
          </div>

          {showQuitForm && (
            <form
              onSubmit={handleAddQuit}
              className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
            >
              <input
                type="text"
                placeholder="e.g. No Sugar Drinks"
                value={newQuitTitle}
                onChange={(e) => setNewQuitTitle(e.target.value)}
                required
                className="h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm"
              />
              <select
                value={newQuitCategory}
                onChange={(e) => setNewQuitCategory(e.target.value as QuitHabit['category'])}
                className="h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm"
              >
                <option value="Smoking">Smoking / Vaping</option>
                <option value="Nail Biting">Nail Biting</option>
                <option value="TV">Mindless TV</option>
                <option value="Bad Scroll">Bad Scroll / Reels</option>
                <option value="Substance">Substance</option>
                <option value="Other">Other</option>
              </select>
              <input
                type="number"
                min={0}
                step="0.5"
                placeholder="$ saved/day"
                value={newQuitCost}
                onChange={(e) => setNewQuitCost(e.target.value)}
                className="h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm font-mono"
              />
              <input
                type="number"
                min={0}
                placeholder="Minutes wasted/day"
                value={newQuitMins}
                onChange={(e) => setNewQuitMins(e.target.value)}
                className="h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm font-mono"
              />
              <input
                type="text"
                placeholder="Why I'm quitting (spoken aloud on cravings)"
                value={newQuitWhy}
                onChange={(e) => setNewQuitWhy(e.target.value)}
                className="sm:col-span-2 lg:col-span-3 h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm"
              />
              <button
                type="submit"
                className="h-10 rounded-xl bg-teal-600 text-white text-sm font-semibold"
              >
                Save Tracker
              </button>
            </form>
          )}

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            {quitHabits.map((q) => {
              const elapsed = formatElapsedClock(nowMs - new Date(q.startedAt).getTime());
              const saved = elapsed.totalDays * (q.dailyCost || 0);
              const hours = (elapsed.totalDays * (q.dailyMinutesWasted || 0)) / 60;
              const isSmoking = q.category === 'Smoking';

              return (
                <article
                  key={q.id}
                  className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-6 space-y-5 flex flex-col justify-between"
                >
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-xs font-mono text-rose-600 dark:text-rose-400">
                          {q.category} · {q.cravingsDefeated} cravings beaten
                        </p>
                        {(() => {
                          const pledged = Boolean(data.quitPledges?.[q.id]?.[toDateKey()]);
                          return (
                            <div className="mt-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  if (!onRenewPledge) return;
                                  const first = onRenewPledge(q.id);
                                  playSfx(first ? 'contract' : 'tick');
                                  if (first && q.commitment) {
                                    void speakCoachSpeech(`Pledge renewed. ${q.commitment}`, data.settings, undefined, { isCue: true }).catch(() => undefined);
                                  }
                                }}
                                className={`h-9 px-3.5 rounded-xl text-[11px] font-bold inline-flex items-center gap-1.5 transition active:scale-95 ${pledged ? 'bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/40' : 'bg-teal-600 text-white hover:bg-teal-700'}`}
                              >
                                {pledged ? '✓ Pledged today' : 'Renew today\'s pledge'}
                              </button>
                            </div>
                          );
                        })()}
                        <h3 className="mt-0.5 text-xl font-bold text-slate-900 dark:text-white">
                          {q.title}
                        </h3>
                      </div>
                      <button
                        type="button"
                        onClick={() => onDeleteQuitHabit(q.id)}
                        aria-label={`Delete ${q.title}`}
                        className="p-2 rounded-xl text-slate-400 hover:text-rose-500"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    {/* Live Ticking Clean Clock */}
                    <div className="grid grid-cols-4 gap-2 text-center rounded-2xl bg-slate-50 dark:bg-[#0B121B] border border-slate-200/70 dark:border-slate-800 p-3.5">
                      {[
                        { label: 'Days', value: elapsed.days },
                        { label: 'Hrs', value: elapsed.hours },
                        { label: 'Min', value: elapsed.mins },
                        { label: 'Sec', value: elapsed.secs },
                      ].map((unit) => (
                        <div key={unit.label}>
                          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white leading-none">
                            {unit.value}
                          </p>
                          <p className="mt-1 text-[10px] font-mono text-slate-500">{unit.label}</p>
                        </div>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-xs font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                      {q.dailyCost > 0 && (
                        <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                          ${saved.toFixed(2)} saved
                        </span>
                      )}
                      {q.dailyCost > 0 && <span>·</span>}
                      <span>{hours.toFixed(1)}h reclaimed</span>
                      {q.resets > 0 && (
                        <>
                          <span>·</span>
                          <span className="text-slate-400">{q.resets} resets</span>
                        </>
                      )}
                    </div>

                    <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1">
                      <p>
                        <strong className="text-slate-800 dark:text-slate-200">My Why:</strong> {q.why}
                      </p>
                      <p>
                        <strong className="text-slate-800 dark:text-slate-200">Do instead:</strong> {q.replacement}
                      </p>
                    </div>

                    {/* Body Recovery Timeline for Smoking / Vaping */}
                    {isSmoking && (
                      <div className="space-y-2 pt-3 border-t border-slate-100 dark:border-slate-800/80">
                        <p className="text-xs font-mono text-teal-600 dark:text-teal-400 inline-flex items-center gap-1.5">
                          <Activity className="w-3.5 h-3.5" /> Body Recovery Timeline
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {SMOKING_MILESTONES.map((m) => {
                            const unlocked = elapsed.totalMinutes >= m.minutes;
                            const pct = Math.min(100, Math.round((elapsed.totalMinutes / m.minutes) * 100));
                            return (
                              <div
                                key={m.label}
                                className={`rounded-xl border p-2.5 text-xs ${
                                  unlocked
                                    ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-400/50 text-emerald-800 dark:text-emerald-300'
                                    : 'bg-slate-50 dark:bg-[#0D131B] border-slate-200/70 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                <div className="flex items-center justify-between font-mono text-[11px] font-bold">
                                  <span>{m.label}</span>
                                  <span>{unlocked ? 'Recovered' : `${pct}%`}</span>
                                </div>
                                <p className="mt-0.5 text-[11px] leading-snug">{m.title}</p>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Action Controls */}
                  <div className="flex flex-wrap items-center gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => startUrgeSurf(q)}
                      className="h-10 px-3.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Timer className="w-3.5 h-3.5" /> 5m Urge Timer
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onRecordCravingDefeated(q.id);
                        if (data.settings.soundAlerts) playTone(587.33, 0.18, 0.06);
                      }}
                      className="h-10 px-3.5 rounded-xl bg-emerald-600/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/40 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" /> Beat Craving +1
                    </button>
                    <button
                      type="button"
                      onClick={() => speakWhy(q)}
                      className="h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Volume2 className="w-3.5 h-3.5" /> Hear Why
                    </button>
                    <button
                      type="button"
                      onClick={() => setResetLockHabit(q)}
                      className="h-10 px-3 rounded-xl border border-rose-300/60 dark:border-rose-800 text-xs font-medium text-rose-600 dark:text-rose-400 inline-flex items-center gap-1 whitespace-nowrap ml-auto"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Reset
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}

      {/* SECTION 3: NATURAL HEALTH BOOSTERS */}
      {section === 'quit' && quitHabits.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {quitHabits.map((q) => (
            <QuitPlanCard key={q.id} habit={q} data={data} onSetPlan={(id, plan) => onSetQuitPlan?.(id, plan)} onOpenPanic={onOpenPanicReset} onAddShield={onAddReminder} />
          ))}
          <PhoneRealityCard data={data} onUpdateSettings={onUpdateSettings} />
        </div>
      )}

      {section === 'boosters' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Natural Daily Boosters ({boostersDoneCount}/{boosters.length})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Raw garlic cloves, ginger, warm lemon water &amp; clean morning fuel to sharpen energy and recovery.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowBstForm((v) => !v)}
              className="h-10 px-4 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" /> Add Booster
            </button>
          </div>

          {showBstForm && (
            <form
              onSubmit={handleAddBooster}
              className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
            >
              <input
                type="text"
                placeholder="e.g. Black Seed Oil"
                value={newBstTitle}
                onChange={(e) => setNewBstTitle(e.target.value)}
                required
                className="h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm"
              />
              <input
                type="text"
                placeholder="Dose (e.g. 1 tsp)"
                value={newBstDose}
                onChange={(e) => setNewBstDose(e.target.value)}
                className="h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm"
              />
              <select
                value={newBstTiming}
                onChange={(e) => setNewBstTiming(e.target.value as HealthBooster['timing'])}
                className="h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm"
              >
                <option value="Morning">Morning</option>
                <option value="Afternoon">Afternoon</option>
                <option value="Evening">Evening</option>
                <option value="Anytime">Anytime</option>
              </select>
              <input
                type="text"
                placeholder="Benefit"
                value={newBstBenefit}
                onChange={(e) => setNewBstBenefit(e.target.value)}
                className="h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm"
              />
              <button
                type="submit"
                className="sm:col-span-2 lg:col-span-4 h-10 rounded-xl bg-teal-600 text-white text-sm font-semibold"
              >
                Save Natural Booster
              </button>
            </form>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {boosters.map((b) => {
              const checked = Boolean(todayBoosters[b.id]);
              return (
                <div
                  key={b.id}
                  className={`rounded-3xl border p-5 flex items-start justify-between gap-3 transition-all ${
                    checked
                      ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-500/60'
                      : 'bg-white dark:bg-[#121820] border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onToggleBooster(todayKey, b.id);
                      if (!checked && data.settings.soundAlerts) playTone(523, 0.16, 0.05);
                    }}
                    className="flex-1 text-left flex items-start gap-3"
                  >
                    <span
                      className={`mt-0.5 h-6 w-6 rounded-lg border flex items-center justify-center shrink-0 transition ${
                        checked
                          ? 'bg-emerald-600 border-emerald-600 text-white'
                          : 'border-slate-300 dark:border-slate-700'
                      }`}
                    >
                      {checked && <Check className="w-4 h-4" />}
                    </span>
                    <div className="min-w-0">
                      <p className="text-[11px] font-mono text-teal-600 dark:text-teal-400">
                        {b.timing} · {b.dose}
                      </p>
                      <h3 className={`mt-0.5 text-base font-semibold ${checked ? 'line-through text-slate-500 dark:text-slate-400' : 'text-slate-900 dark:text-white'}`}>
                        {b.title}
                      </h3>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                        {b.benefit}
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteHealthBooster(b.id)}
                    aria-label={`Remove ${b.title}`}
                    className="p-1.5 text-slate-400 hover:text-rose-500 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 30-second Friction Delay Lock before resetting any Quit Clock */}
      {resetLockHabit && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-3xl bg-white dark:bg-[#101620] border border-slate-200 dark:border-slate-800 p-6 space-y-5 shadow-2xl">
            <div className="space-y-1.5">
              <p className="text-xs font-mono text-rose-600 dark:text-rose-400">
                30-Second Friction Guard
              </p>
              <h3 className="text-xl font-bold text-slate-900 dark:text-white">
                Reset {resetLockHabit.title}?
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Pause for 30 seconds before resetting your clean clock. A slip teaches you the trigger — only reset if you truly need a fresh Day 0.
              </p>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setResetLockHabit(null)}
                className="flex-1 h-11 rounded-2xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-bold"
              >
                Keep My Streak
              </button>
              <button
                type="button"
                disabled={resetCountdown > 0}
                onClick={() => {
                  onResetQuitHabit(resetLockHabit.id);
                  setResetLockHabit(null);
                }}
                className="flex-1 h-11 rounded-2xl border border-rose-400 text-rose-600 dark:text-rose-400 text-xs font-semibold disabled:opacity-50"
              >
                {resetCountdown > 0 ? `Reset (${resetCountdown}s)` : 'Confirm Reset'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
