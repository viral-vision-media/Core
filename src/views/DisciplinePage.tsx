import { CommitNumberInput } from '../components/CommitNumberInput';
import { SinceTimer } from '../components/v5/SinceTimer';
import React, { useEffect, useMemo, useRef, useState } from 'react';
const RankCard = React.lazy(() => import('../components/v4/RankCard').then((m) => ({ default: m.RankCard })));
import {
  AlertTriangle,
  BookOpen,
  Gift,
  Camera,
  Check,
  CheckCircle2,
  Flame,
  Footprints,
  Lock,
  Moon,
  Plus,
  RotateCcw,
  Scale,
  Shield,
  ShieldAlert,
  Sparkles,
  Sun,
  Trash2,
  Volume2,
  Wallet,
} from 'lucide-react';
import {
  CoreData,
  DailyChecklist,
  ExpenseEntry,
  PenaltyEntry,
  ProofCategory,
  RewardRequirement,
  Stake,
  StakeVerdict,
  TriggerReason,
  UserSettings,
  WeeklyReview,
} from '../types/core';
import { speakCoachSpeech } from '../utils/audio';
import { RewardsCard, StakesCard } from '../components/v3/StakesRewards';
import { WeeklyReviewCard } from '../components/v3/WeeklyReviewCard';
import { ShareCardButton } from '../components/v3/ShareCardButton';
import { emptyDailyMetrics, toDateKey } from '../utils/date';
import { BookTrackerCard } from '../components/BookTrackerCard';
import { ProofVaultSection } from '../components/ProofVaultSection';
import {
  buildVoiceBriefingText,
  calculateDisciplineScore,
  DEFAULT_CHALLENGE_PRESETS,
  getMissedYesterdayHabits,
  getWeeklyBossReview,
} from '../utils/discipline';
import { wall } from '../utils/clock';

interface DisciplinePageProps {
  data: CoreData;
  onOpenPanic: () => void;
  onSaveContract: (dateKey: string, wins: string[], locked: boolean) => void;
  onSaveNightAudit: (audit: {
    date: string;
    keptWord: boolean;
    distraction: string;
    tomorrowWin: string;
    score: number;
  }) => void;
  onAddTrigger: (trigger: { reason: TriggerReason; note: string; kind: 'urge' | 'defeated' | 'relapse' }) => void;
  onDeleteTrigger: (id: string) => void;
  onAddProof: (
    dateKey: string,
    category: ProofCategory,
    dataUrl: string,
    note: string,
    aiResult?: { verified?: boolean; score?: number; verdict?: string; coachComment?: string }
  ) => string;
  onUpdateProofVerification?: (
    id: string,
    result: { verified: boolean; score: number; verdict: string; coachComment: string }
  ) => void;
  onDeleteProof: (id: string) => void;
  onAddExpense: (entry: { date: string; amount: number; label: string; category: ExpenseEntry['category'] }) => void;
  onDeleteExpense: (id: string) => void;
  onToggleNoSpend: (dateKey: string) => void;
  onUpdateDailyMetrics: (dateKey: string, patch: Record<string, unknown>) => void;
  onToggleCareCheck: (dateKey: string, field: keyof DailyChecklist) => void;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  onAddMeasurement: (entry: { date: string; weightKg: number; waistCm?: number; chestCm?: number; armsCm?: number }) => void;
  onDeleteMeasurement: (id: string) => void;
  onStartChallenge: (title: string, targetDays: 7 | 30 | 75, rules: string[]) => void;
  onCheckInChallenge: (dateKey: string) => void;
  onResetChallenge: () => void;
  onAddBook: (title: string, author: string, totalPages: number) => void;
  onLogBookPages: (bookId: string, pages: number, dateKey?: string) => void;
  onDeleteBook: (bookId: string) => void;
  /** ---- v3: stakes, rewards, AI weekly review, share card ---- */
  onToast?: (text: string, kind?: 'info' | 'success' | 'warn') => void;
  onAddStake?: (rule: string, penalty: string, category?: Stake['category']) => void;
  onSetStakeVerdict?: (stakeId: string, verdict: StakeVerdict) => void;
  onToggleStake?: (id: string, active: boolean) => void;
  onDeleteStake?: (id: string) => void;
  onLogPenalty?: (entry: Omit<PenaltyEntry, 'id' | 'createdAt'>) => void;
  onAddReward?: (title: string, requirementType: RewardRequirement, requirementValue: number, subject?: string) => void;
  onClaimReward?: (id: string) => void;
  onDeleteReward?: (id: string) => void;
  onSaveReview?: (review: Omit<WeeklyReview, 'id' | 'createdAt'>) => string;
  onDeleteReview?: (id: string) => void;
  onReadReview?: (review: WeeklyReview) => void;
}

type Section = 'command' | 'commit' | 'challenge' | 'pillars' | 'proof';

const EXPENSE_CATEGORIES: ExpenseEntry['category'][] = ['Food', 'Needs', 'Impulse', 'Bills', 'Other'];
const TRIGGER_REASONS: TriggerReason[] = ['Bored', 'Tired', 'Stressed', 'Late Night', 'Social'];

export const DisciplinePage: React.FC<DisciplinePageProps> = ({
  data,
  onOpenPanic,
  onSaveContract,
  onSaveNightAudit,
  onAddTrigger,
  onDeleteTrigger,
  onAddProof,
  onUpdateProofVerification,
  onDeleteProof,
  onAddExpense,
  onDeleteExpense,
  onToggleNoSpend,
  onUpdateDailyMetrics,
  onToggleCareCheck,
  onUpdateSettings,
  onAddMeasurement,
  onDeleteMeasurement,
  onStartChallenge,
  onCheckInChallenge,
  onResetChallenge,
  onAddBook,
  onLogBookPages,
  onDeleteBook,
  onToast,
  onAddStake,
  onSetStakeVerdict,
  onToggleStake,
  onDeleteStake,
  onLogPenalty,
  onAddReward,
  onClaimReward,
  onDeleteReward,
  onSaveReview,
  onDeleteReview,
  onReadReview,
}) => {
  const today = toDateKey();
  const todayMetrics = data.dailyLogs[today] || emptyDailyMetrics();
  const care = todayMetrics.dailyChecklist || {};

  const [section, setSection] = useState<Section>('command');
  const [speakingSlot, setSpeakingSlot] = useState<string | null>(null);

  // Morning Contract state
  const existingContract = data.contracts?.[today];
  const [win1, setWin1] = useState(existingContract?.wins[0] || '');
  const [win2, setWin2] = useState(existingContract?.wins[1] || '');
  const [win3, setWin3] = useState(existingContract?.wins[2] || '');

  // Night Audit state
  const todayAudit = (data.nightAudits || []).find((a) => a.date === today);
  const [keptWord, setKeptWord] = useState<boolean>(todayAudit?.keptWord ?? true);
  const [distraction, setDistraction] = useState(todayAudit?.distraction || '');
  const [tomorrowWin, setTomorrowWin] = useState(todayAudit?.tomorrowWin || '');
  const [auditSavedMsg, setAuditSavedMsg] = useState(false);

  // Re-seed day-bound inputs when the calendar day changes while the page stays open.
  useEffect(() => {
    const m = data.dailyLogs[today] || emptyDailyMetrics();
    setWin1(data.contracts?.[today]?.wins[0] || '');
    setWin2(data.contracts?.[today]?.wins[1] || '');
    setWin3(data.contracts?.[today]?.wins[2] || '');
    const audit = (data.nightAudits || []).find((a) => a.date === today);
    setKeptWord(audit?.keptWord ?? true);
    setDistraction(audit?.distraction || '');
    setTomorrowWin(audit?.tomorrowWin || '');
    setStepsInput(String(m.steps || 0));
    setPagesInput(String(m.pagesRead || 0));
    setSkillInput(String(m.skillMinutes || 0));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [today]);

  // Friction countdown for resetting Challenge
  const [resetCooldown, setResetCooldown] = useState<number | null>(null);
  const resetCooldownTimerRef = useRef<number | null>(null);
  const [proofDefaultCat, setProofDefaultCat] = useState<ProofCategory>('Make Bed');
  const pendingChallengeRef = useRef<{ title: string; targetDays: 7 | 30 | 75; rules: string[] } | null>(null);
  const delaySec = Math.max(5, Math.min(60, data.settings.frictionDelaySeconds ?? 30));

  // Expenses state
  const [expAmount, setExpAmount] = useState('');
  const [expLabel, setExpLabel] = useState('');
  const [expCategory, setExpCategory] = useState<ExpenseEntry['category']>('Food');

  // Reading / Skill / Steps state
  const [stepsInput, setStepsInput] = useState(String(todayMetrics.steps || 0));
  const [pagesInput, setPagesInput] = useState(String(todayMetrics.pagesRead || 0));
  // "+N pages" buttons update the store directly — keep the manual input from clobbering them.
  useEffect(() => {
    setPagesInput(String(todayMetrics.pagesRead || 0));
  }, [todayMetrics.pagesRead]);
  const [skillInput, setSkillInput] = useState(String(todayMetrics.skillMinutes || 0));

  // Body Measurements state
  const [weightInput, setWeightInput] = useState('');
  const [waistInput, setWaistInput] = useState('');
  const [chestInput, setChestInput] = useState('');
  const [armsInput, setArmsInput] = useState('');

  // Trigger quick-log state
  const [trigReason, setTrigReason] = useState<TriggerReason>('Bored');
  const [trigNote, setTrigNote] = useState('');

  const todayExpenses = (data.expenses || []).filter((e) => e.date === today);
  const dailyBudget = Math.max(1, data.settings.dailyBudget ?? 25);
  const spentToday = todayMetrics.spentAmount || 0;
  const savingsPct = Math.min(
    100,
    Math.round(((data.settings.savingsCurrent || 0) / Math.max(1, data.settings.savingsGoal || 1000)) * 100)
  );

  // Challenge progress calculation
  const challenge = data.challenge;
  const challengeDoneCount = challenge ? Object.values(challenge.checkIns || {}).filter(Boolean).length : 0;
  const challengeTodayDone = Boolean(challenge?.checkIns?.[today]);

  // Trigger hour histogram
  const hourCounts = useMemo(() => {
    const buckets: Record<number, number> = {};
    (data.triggers || []).forEach((t) => {
      buckets[t.hour] = (buckets[t.hour] || 0) + 1;
    });
    return Object.entries(buckets)
      .map(([h, c]) => ({ hour: Number(h), count: c }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 4);
  }, [data.triggers]);

  // Latest measurement delta
  const measurements = data.measurements || [];
  const latestWeight = measurements[0]?.weightKg;
  const prevWeight = measurements[1]?.weightKg;
  const weightDelta =
    latestWeight !== undefined && prevWeight !== undefined
      ? Math.round((latestWeight - prevWeight) * 10) / 10
      : null;

  const scoreRes = useMemo(() => calculateDisciplineScore(data, today), [data, today]);
  const weekly = useMemo(() => getWeeklyBossReview(data, today), [data, today]);
  const missedYesterday = useMemo(() => getMissedYesterdayHabits(data, today), [data, today]);

  const speakBriefing = async (slot: 'morning' | 'midday' | 'night') => {
    setSpeakingSlot(slot);
    try {
      const text = buildVoiceBriefingText(data, slot);
      await speakCoachSpeech(text, data.settings, 'Grounded calm mentor voice', { isCue: true });
    } catch {
      // Ignore speech failure
    } finally {
      setSpeakingSlot(null);
    }
  };

  const handleLockContract = (e: React.FormEvent) => {
    e.preventDefault();
    const wins = [win1.trim(), win2.trim(), win3.trim()].filter(Boolean);
    if (wins.length === 0) return;
    onSaveContract(today, wins, true);
    const readText = `Morning contract locked for today. Priority wins: ${wins.join('. ')}. Keep your word.`;
    speakCoachSpeech(readText, data.settings, 'Focused morning accountability voice', { isCue: true }).catch(() => {});
  };

  const handleAuditSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveNightAudit({
      date: today,
      keptWord,
      distraction: distraction.trim(),
      tomorrowWin: tomorrowWin.trim(),
      score: scoreRes.score,
    });
    setAuditSavedMsg(true);
    window.setTimeout(() => setAuditSavedMsg(false), 3000);
  };

  useEffect(
    () => () => {
      if (resetCooldownTimerRef.current) window.clearInterval(resetCooldownTimerRef.current);
    },
    []
  );

  const startResetCountdown = () => {
    setResetCooldown(delaySec);
    if (resetCooldownTimerRef.current) window.clearInterval(resetCooldownTimerRef.current);
    const timer = window.setInterval(() => {
      setResetCooldown((prev) => {
        if (prev === null) {
          window.clearInterval(timer);
          return null;
        }
        if (prev <= 1) {
          window.clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    resetCooldownTimerRef.current = timer;
  };

  const rankAccent =
    scoreRes.rank === 'S'
      ? 'text-amber-500 dark:text-amber-400'
      : scoreRes.rank === 'A'
      ? 'text-emerald-600 dark:text-emerald-400'
      : scoreRes.rank === 'B'
      ? 'text-sky-600 dark:text-sky-400'
      : 'text-rose-600 dark:text-rose-400';

  return (
    <div className="space-y-5 pb-24">
      {/* Header & Urgent Controls */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-mono uppercase tracking-widest text-teal-600 dark:text-teal-400">
            Discipline HQ · Local-First
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Hold Your Standard
          </h1>
        </div>
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={onOpenPanic}
            className="h-11 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 active:scale-[0.98] transition"
          >
            <ShieldAlert className="w-4 h-4" />
            Panic Reset (90s)
          </button>
          <button
            type="button"
            onClick={() => speakBriefing(wall().getHours() < 12 ? 'morning' : wall().getHours() < 18 ? 'midday' : 'night')}
            disabled={speakingSlot !== null}
            className="h-11 px-4 rounded-xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60"
          >
            <Volume2 className="w-4 h-4 text-teal-600 dark:text-teal-400" />
            {speakingSlot ? 'Speaking…' : 'Voice Brief'}
          </button>
        </div>
      </div>

      {/* Section Segmented Nav — v4: a 3 + 2 grid on phones (every tab visible, no truncation), one row on larger screens */}
      <div className="grid grid-cols-6 sm:grid-cols-5 gap-1.5 p-1 rounded-2xl bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
        {[
          { id: 'command' as const, label: 'Score & Contracts', short: 'Score', icon: Shield },
          { id: 'commit' as const, label: 'Stakes · Rewards · Review', short: 'Stakes', icon: Gift },
          { id: 'challenge' as const, label: 'Challenges', short: 'Challenges', icon: Flame },
          { id: 'pillars' as const, label: 'Money · Read · Body', short: 'Money · Body', icon: Wallet },
          { id: 'proof' as const, label: 'Triggers & Proof', short: 'Triggers & Proof', icon: Camera },
        ].map((tab, i) => {
          const Icon = tab.icon;
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id)}
              aria-label={tab.label}
              className={`h-11 sm:h-10 px-2 sm:px-3 min-w-0 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition ${
                i < 3 ? 'col-span-2 sm:col-span-1' : 'col-span-3 sm:col-span-1'
              } ${
                active
                  ? 'bg-white dark:bg-[#18212C] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden truncate sm:inline">{tab.label}</span>
              <span className="truncate sm:hidden">{tab.short}</span>
            </button>
          );
        })}
      </div>

      {/* ======================================================= */}
      {/* COMMAND: SCORE, CONTRACT, NIGHT AUDIT & WEEKLY REVIEW   */}
      {/* ======================================================= */}
      {section === 'command' && (
        <div className="space-y-4">
          {/* Score Hero */}
          <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="text-[11px] font-mono uppercase tracking-widest text-slate-500 dark:text-slate-400">
                  Daily Discipline Score · Rank {weekly.weeklyRank} Weekly Avg ({weekly.avgScore})
                </p>
                <div className="flex items-baseline gap-3">
                  <span className="text-5xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {scoreRes.score}
                  </span>
                  <span className="text-sm font-mono text-slate-400">/ 100</span>
                  <span className={`text-2xl font-black font-mono ${rankAccent}`}>
                    {scoreRes.rank}
                  </span>
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    · {scoreRes.label}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {(['morning', 'midday', 'night'] as const).map((slot) => (
                  <button
                    key={slot}
                    type="button"
                    onClick={() => speakBriefing(slot)}
                    className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-300 capitalize whitespace-nowrap shrink-0 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    {slot} Brief
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800/80">
              {scoreRes.breakdown.map((p) => {
                const pct = p.max > 0 ? Math.round((p.earned / p.max) * 100) : 0;
                return (
                  <div key={p.key} className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-slate-600 dark:text-slate-300 truncate">
                        {p.label}
                      </span>
                      <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {p.earned}/{p.max}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          pct >= 80
                            ? 'bg-emerald-500'
                            : pct >= 50
                            ? 'bg-teal-500'
                            : 'bg-amber-500'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <p className="text-[10px] font-mono text-slate-400">{p.detail}</p>
                  </div>
                );
              })}
            </div>
          </section>

          {/* v4: Rank & badges */}
          <React.Suspense fallback={null}>
            <RankCard data={data} />
          </React.Suspense>

          {/* Never Miss Twice Alert */}
          {missedYesterday.length > 0 && (
            <section className="rounded-2xl bg-amber-50 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-900/60 p-4 flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="text-xs font-bold text-amber-900 dark:text-amber-200">
                  Never Miss Twice · {missedYesterday.length} habit{missedYesterday.length === 1 ? '' : 's'} missed yesterday
                </p>
                <p className="text-xs text-amber-800/90 dark:text-amber-300/90 mt-0.5">
                  Prioritize today: {missedYesterday.map((h) => h.title).join(' · ')}.
                </p>
              </div>
            </section>
          )}

          {/* Morning Contract & Night Audit */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <form
              onSubmit={handleLockContract}
              className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 space-y-3"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Lock className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                    Morning Contract
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    3 must-win missions for today
                  </p>
                </div>
                {existingContract?.locked && (
                  <span className="text-[11px] font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                    Locked ✓
                  </span>
                )}
              </div>

              {[
                { val: win1, set: setWin1, ph: 'Win #1 (non-negotiable)…' },
                { val: win2, set: setWin2, ph: 'Win #2…' },
                { val: win3, set: setWin3, ph: 'Win #3…' },
              ].map((item, idx) => (
                <input
                  key={idx}
                  type="text"
                  value={item.val}
                  onChange={(e) => item.set(e.target.value)}
                  placeholder={item.ph}
                  className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
              ))}

              <button
                type="submit"
                className="w-full h-11 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-2 active:scale-[0.98] transition"
              >
                <Lock className="w-3.5 h-3.5" />
                {existingContract?.locked ? 'Update & Read Aloud' : 'Lock Contract & Read Aloud'}
              </button>
            </form>

            <form
              onSubmit={handleAuditSubmit}
              className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 space-y-3"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Moon className="w-4 h-4 text-indigo-500" />
                    Night Audit (9:30 PM)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    60-second honest review · saved to Journal
                  </p>
                </div>
                {todayAudit && (
                  <span className="text-[11px] font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                    Done ✓
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setKeptWord(true)}
                  className={`flex-1 h-10 rounded-xl text-xs font-semibold border transition ${
                    keptWord
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Kept My Word
                </button>
                <button
                  type="button"
                  onClick={() => setKeptWord(false)}
                  className={`flex-1 h-10 rounded-xl text-xs font-semibold border transition ${
                    !keptWord
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Broke My Word
                </button>
              </div>

              <input
                type="text"
                value={distraction}
                onChange={(e) => setDistraction(e.target.value)}
                placeholder="What broke my focus today?"
                className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <input
                type="text"
                value={tomorrowWin}
                onChange={(e) => setTomorrowWin(e.target.value)}
                placeholder="#1 non-negotiable for tomorrow?"
                className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />

              <button
                type="submit"
                className="w-full h-11 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center justify-center gap-2 active:scale-[0.98] transition"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {auditSavedMsg ? 'Audit Saved to Journal' : 'Save Night Audit'}
              </button>
            </form>
          </div>

          {/* Weekly Boss Review */}
          <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-mono uppercase tracking-widest text-slate-500 dark:text-slate-400">
                  Last 7 Days · Boss Review
                </p>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  Weekly Avg {weekly.avgScore}/100 · Rank {weekly.weeklyRank}
                </h2>
              </div>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                Best: {weekly.strongestDay.label} ({weekly.strongestDay.score}) · Weakest: {weekly.weakestPillar.label} ({weekly.weakestPillar.pct}%)
              </span>
            </div>

            <div className="grid grid-cols-7 gap-2 items-end h-24 pt-2">
              {weekly.days.map((d) => (
                <div key={d.dateKey} className="flex flex-col items-center gap-1 h-full justify-end">
                  <span className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {d.score}
                  </span>
                  <div className="w-full rounded-t-lg bg-slate-100 dark:bg-slate-800 h-14 flex items-end overflow-hidden">
                    <div
                      className={`w-full rounded-t-lg ${
                        d.score >= 72 ? 'bg-teal-500' : d.score >= 52 ? 'bg-sky-500' : 'bg-amber-500'
                      }`}
                      style={{ height: `${Math.max(8, d.score)}%` }}
                    />
                  </div>
                  <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                    {d.short}
                  </span>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
              <div>
                <p className="text-slate-500 dark:text-slate-400">Workout</p>
                <p className="font-mono font-bold text-slate-900 dark:text-white">{weekly.totalWorkoutMinutes} min</p>
              </div>
              <div>
                <p className="text-slate-500 dark:text-slate-400">Water</p>
                <p className="font-mono font-bold text-slate-900 dark:text-white">{weekly.totalWaterLiters} L</p>
              </div>
              <div>
                <p className="text-slate-500 dark:text-slate-400">Avg Protein</p>
                <p className="font-mono font-bold text-slate-900 dark:text-white">{weekly.avgProteinGrams} g/day</p>
              </div>
              <div>
                <p className="text-slate-500 dark:text-slate-400">Danger Hour</p>
                <p className="font-mono font-bold text-slate-900 dark:text-white">{weekly.peakDangerHour}</p>
              </div>
            </div>

            <p className="rounded-xl bg-slate-50 dark:bg-[#0B1017] border border-slate-200 dark:border-slate-800 px-4 py-3 text-xs text-slate-700 dark:text-slate-200">
              <strong className="text-slate-900 dark:text-white">One Rule Next Week:</strong> {weekly.nextWeekRule}
            </p>
          </section>
        </div>
      )}

      {/* ======================================================= */}
      {/* v3: STAKES, REWARDS, AI WEEKLY REVIEW                  */}
      {/* ======================================================= */}
      {section === 'commit' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {onAddStake && onSetStakeVerdict && onToggleStake && onDeleteStake && onLogPenalty && (
            <StakesCard data={data} onAddStake={onAddStake} onVerdict={onSetStakeVerdict} onLogPenalty={onLogPenalty} onToggleActive={onToggleStake} onDeleteStake={onDeleteStake} />
          )}
          {onAddReward && onClaimReward && onDeleteReward && <RewardsCard data={data} onAddReward={onAddReward} onClaim={onClaimReward} onDeleteReward={onDeleteReward} />}
          {onSaveReview && onDeleteReview && onReadReview && onToast && (
            <WeeklyReviewCard data={data} onSave={onSaveReview} onReadAloud={onReadReview} onDelete={onDeleteReview} onToast={onToast} />
          )}
          {onToast && (
            <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 flex flex-col items-start gap-3">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">Share today</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">Today's discipline score as an image for your accountability partner or your feed.</p>
              <ShareCardButton data={data} onToast={onToast} />
            </section>
          )}
        </div>
      )}

      {/* ======================================================= */}
      {/* CHALLENGE: 7 / 30 / 75-DAY STRICT MODE                  */}
      {/* ======================================================= */}
      {section === 'challenge' && (
        <div className="space-y-4">
          {challenge ? (
            <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-[11px] font-mono uppercase tracking-widest text-teal-600 dark:text-teal-400">
                    <span className="inline-flex items-center gap-2">Active Challenge · <SinceTimer sinceIso={new Date(challenge.startDate).toISOString()} label="running" tone="amber" size="sm" /></span>
                  </p>
                  <h2 className="text-xl font-bold text-slate-900 dark:text-white">{challenge.title}</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                    Day {challengeDoneCount} of {challenge.targetDays} · Resets: {challenge.resets || 0}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onCheckInChallenge(today)}
                  className={`h-12 px-5 rounded-2xl text-xs font-bold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition ${
                    challengeTodayDone
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950'
                  }`}
                >
                  <Check className="w-4 h-4" />
                  {challengeTodayDone ? 'Today Checked In' : 'Complete Day Today'}
                </button>
              </div>

              <div className="h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-emerald-500 transition-all"
                  style={{
                    width: `${Math.min(100, Math.round((challengeDoneCount / Math.max(1, challenge.targetDays)) * 100))}%`,
                  }}
                />
              </div>

              <div className="space-y-2 pt-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Daily Non-Negotiable Rules
                </p>
                <ul className="space-y-1.5">
                  {challenge.rules.map((r, i) => (
                    <li
                      key={i}
                      className="text-xs text-slate-700 dark:text-slate-200 flex items-center gap-2"
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-teal-500 shrink-0" />
                      {r}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Reset requires a {delaySec}s friction cooldown so you think twice.
                </span>
                {resetCooldown === null ? (
                  <button
                    type="button"
                    onClick={startResetCountdown}
                    className="h-9 px-3 rounded-xl border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset to Day 0
                  </button>
                ) : resetCooldown > 0 ? (
                  <span className="text-xs font-mono font-bold text-amber-600 dark:text-amber-400">
                    Cooling down… {resetCooldown}s
                  </span>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const pending = pendingChallengeRef.current;
                        if (pending) {
                          onStartChallenge(pending.title, pending.targetDays, pending.rules);
                          pendingChallengeRef.current = null;
                        } else {
                          onResetChallenge();
                        }
                        setResetCooldown(null);
                      }}
                      className="h-9 px-3 rounded-xl bg-rose-600 text-white text-xs font-bold"
                    >
                      {pendingChallengeRef.current ? 'Confirm Switch' : 'Confirm Reset'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        pendingChallengeRef.current = null;
                        setResetCooldown(null);
                      }}
                      className="h-9 px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            </section>
          ) : null}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {DEFAULT_CHALLENGE_PRESETS.map((preset) => (
              <div
                key={preset.targetDays}
                className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <p className="text-[11px] font-mono uppercase tracking-widest text-teal-600 dark:text-teal-400">
                    {preset.targetDays}-Day Standard
                  </p>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">{preset.title}</h3>
                  <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-300">
                    {preset.rules.map((r, i) => (
                      <li key={i}>· {r}</li>
                    ))}
                  </ul>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    // Switching modes mid-challenge is a reset in disguise → apply the same cooldown friction.
                    if (data.challenge) {
                      startResetCountdown();
                      setResetCooldown(delaySec);
                      pendingChallengeRef.current = preset;
                      return;
                    }
                    onStartChallenge(preset.title, preset.targetDays, preset.rules);
                  }}
                  className="w-full h-10 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs font-semibold"
                >
                  {data.challenge ? `Switch to ${preset.targetDays}-Day (hold)` : `Start ${preset.targetDays}-Day Mode`}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ======================================================= */}
      {/* PILLARS: MONEY, READING/SKILL, SUNLIGHT/STEPS, BODY     */}
      {/* ======================================================= */}
      {section === 'pillars' && (
        <div className="space-y-4">
          {/* Sunlight, Cold Shower, Steps */}
          <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Body Signals · Reading · Skill Hours
            </h2>
            <div className="grid grid-cols-3 gap-2">
              {[
                { key: 'sunlight' as const, label: 'Sunlight', icon: Sun },
                { key: 'coldShower' as const, label: 'Cold Shower', icon: Sparkles },
                { key: 'stepsDone' as const, label: '8k+ Steps', icon: Footprints },
              ].map((item) => {
                const Icon = item.icon;
                const active = Boolean(care[item.key]);
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => onToggleCareCheck(today, item.key)}
                    className={`h-12 px-2 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition ${
                      active
                        ? 'bg-emerald-600 border-emerald-600 text-white'
                        : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1">
                  <Footprints className="w-3.5 h-3.5" /> Steps Today
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    min={0}
                    value={stepsInput}
                    onChange={(e) => setStepsInput(e.target.value)}
                    className="flex-1 min-w-0 h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm font-mono text-slate-900 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() => onUpdateDailyMetrics(today, { steps: Math.max(0, Number(stepsInput) || 0) })}
                    className="h-10 px-3 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-bold shrink-0"
                  >
                    Save
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1">
                  <BookOpen className="w-3.5 h-3.5" /> Pages Read (goal {data.settings.readingGoalPages ?? 20})
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    min={0}
                    value={pagesInput}
                    onChange={(e) => setPagesInput(e.target.value)}
                    className="flex-1 min-w-0 h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm font-mono text-slate-900 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() => onUpdateDailyMetrics(today, { pagesRead: Math.max(0, Number(pagesInput) || 0) })}
                    className="h-10 px-3 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-bold shrink-0"
                  >
                    Save
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1">
                  <Flame className="w-3.5 h-3.5" /> Skill Min (goal {data.settings.skillGoalMinutes ?? 45})
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    min={0}
                    value={skillInput}
                    onChange={(e) => setSkillInput(e.target.value)}
                    className="flex-1 min-w-0 h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm font-mono text-slate-900 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() => onUpdateDailyMetrics(today, { skillMinutes: Math.max(0, Number(skillInput) || 0) })}
                    className="h-10 px-3 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-bold shrink-0"
                  >
                    Save
                  </button>
                </div>
              </div>
            </div>
          </section>

          <BookTrackerCard
            books={data.books || []}
            dailyGoalPages={data.settings.readingGoalPages ?? 20}
            onAddBook={onAddBook}
            onLogPages={onLogBookPages}
            onDeleteBook={onDeleteBook}
            onSnapBookProof={() => {
              setProofDefaultCat('Book Reading');
              setSection('proof');
            }}
          />

          {/* Money & No-Spend Discipline */}
          <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Wallet className="w-4 h-4 text-emerald-500" />
                  Money & No-Spend Discipline
                </h2>
                <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  Spent today: ${spentToday.toFixed(2)} / ${dailyBudget} budget · Savings {savingsPct}%
                </p>
              </div>
              <button
                type="button"
                onClick={() => onToggleNoSpend(today)}
                className={`h-10 px-4 rounded-xl text-xs font-bold border transition whitespace-nowrap shrink-0 ${
                  todayMetrics.noSpend
                    ? 'bg-emerald-600 border-emerald-600 text-white'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                }`}
              >
                {todayMetrics.noSpend ? 'No-Spend Day ✓' : 'Mark No-Spend Day'}
              </button>
            </div>

            <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full ${
                  spentToday > dailyBudget ? 'bg-rose-500' : 'bg-emerald-500'
                }`}
                style={{ width: `${Math.min(100, Math.round((spentToday / dailyBudget) * 100))}%` }}
              />
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const amt = Number(expAmount);
                if (!amt || amt <= 0) return;
                onAddExpense({
                  date: today,
                  amount: Math.round(amt * 100) / 100,
                  label: expLabel.trim() || expCategory,
                  category: expCategory,
                });
                setExpAmount('');
                setExpLabel('');
              }}
              className="grid grid-cols-1 sm:grid-cols-[110px_1fr_110px_auto] gap-2"
            >
              <input
                type="number"
                step="0.01"
                min="0"
                placeholder="Amount"
                value={expAmount}
                onChange={(e) => setExpAmount(e.target.value)}
                className="h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm font-mono text-slate-900 dark:text-white"
              />
              <input
                type="text"
                placeholder="What did you buy?"
                value={expLabel}
                onChange={(e) => setExpLabel(e.target.value)}
                className="h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-white"
              />
              <select
                value={expCategory}
                onChange={(e) => setExpCategory(e.target.value as ExpenseEntry['category'])}
                className="h-10 px-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
              >
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="h-10 px-4 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> Add
              </button>
            </form>

            {todayExpenses.length > 0 && (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {todayExpenses.map((e) => (
                  <div key={e.id} className="py-2 flex items-center justify-between text-xs gap-2">
                    <span className="text-slate-800 dark:text-slate-200 truncate">
                      {e.label} · <span className="text-slate-400">{e.category}</span>
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono font-bold text-slate-900 dark:text-white">
                        ${e.amount.toFixed(2)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onDeleteExpense(e.id)}
                        className="text-slate-400 hover:text-rose-500 p-1"
                        aria-label="Delete expense"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
              <label className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                Daily budget $
                <CommitNumberInput
                  value={data.settings.dailyBudget ?? 25}
                  fallback={25}
                  min={1}
                  max={100000}
                  onCommit={(n) => onUpdateSettings({ dailyBudget: n })}
                  ariaLabel="Daily budget"
                  className="w-16 h-8 px-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-slate-900 dark:text-white"
                />
              </label>
              <label className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                Saved $
                <CommitNumberInput
                  value={data.settings.savingsCurrent ?? 0}
                  fallback={0}
                  min={0}
                  max={100000000}
                  onCommit={(n) => onUpdateSettings({ savingsCurrent: n })}
                  ariaLabel="Amount saved"
                  className="w-20 h-8 px-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-slate-900 dark:text-white"
                />
              </label>
              <label className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                Goal $
                <CommitNumberInput
                  value={data.settings.savingsGoal ?? 1000}
                  fallback={1000}
                  min={1}
                  max={100000000}
                  onCommit={(n) => onUpdateSettings({ savingsGoal: n })}
                  ariaLabel="Savings goal"
                  className="w-20 h-8 px-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-slate-900 dark:text-white"
                />
              </label>
            </div>
          </section>

          {/* Body Measurements */}
          <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Scale className="w-4 h-4 text-sky-500" />
                Body Transformation Log
              </h2>
              {latestWeight !== undefined && (
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  Latest: {latestWeight} kg
                  {weightDelta !== null ? ` (${weightDelta > 0 ? '+' : ''}${weightDelta} kg)` : ''}
                </span>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const w = Number(weightInput);
                if (!w || w <= 0) return;
                onAddMeasurement({
                  date: today,
                  weightKg: Math.round(w * 10) / 10,
                  waistCm: waistInput ? Math.max(0, Number(waistInput)) || undefined : undefined,
                  chestCm: chestInput ? Math.max(0, Number(chestInput)) || undefined : undefined,
                  armsCm: armsInput ? Math.max(0, Number(armsInput)) || undefined : undefined,
                });
                setWeightInput('');
                setWaistInput('');
                setChestInput('');
                setArmsInput('');
              }}
              className="grid grid-cols-2 sm:grid-cols-5 gap-2"
            >
              <input
                type="number"
                step="0.1"
                placeholder="Weight kg"
                value={weightInput}
                onChange={(e) => setWeightInput(e.target.value)}
                className="h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-900 dark:text-white"
              />
              <input
                type="number"
                step="0.5"
                placeholder="Waist cm"
                value={waistInput}
                onChange={(e) => setWaistInput(e.target.value)}
                className="h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-900 dark:text-white"
              />
              <input
                type="number"
                step="0.5"
                placeholder="Chest cm"
                value={chestInput}
                onChange={(e) => setChestInput(e.target.value)}
                className="h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-900 dark:text-white"
              />
              <input
                type="number"
                step="0.5"
                placeholder="Arms cm"
                value={armsInput}
                onChange={(e) => setArmsInput(e.target.value)}
                className="h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-900 dark:text-white"
              />
              <button
                type="submit"
                className="col-span-2 sm:col-span-1 h-10 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-bold"
              >
                Log
              </button>
            </form>

            {measurements.length > 0 && (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {measurements.slice(0, 6).map((m) => (
                  <div key={m.id} className="py-2 flex items-center justify-between text-xs gap-2">
                    <span className="font-mono text-slate-500 dark:text-slate-400">{m.date}</span>
                    <span className="font-mono text-slate-800 dark:text-slate-200">
                      {m.weightKg}kg
                      {m.waistCm ? ` · W ${m.waistCm}` : ''}
                      {m.chestCm ? ` · C ${m.chestCm}` : ''}
                      {m.armsCm ? ` · A ${m.armsCm}` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => onDeleteMeasurement(m.id)}
                      className="text-slate-400 hover:text-rose-500 p-1"
                      aria-label="Delete measurement"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ======================================================= */}
      {/* TRIGGERS & 100-DAY AI PROOF VAULT                       */}
      {/* ======================================================= */}
      {section === 'proof' && (
        <div className="space-y-4">
          <ProofVaultSection
            defaultCategory={proofDefaultCat}
            proofs={data.proofs || []}
            settings={data.settings}
            onAddProof={onAddProof}
            onUpdateProofVerification={onUpdateProofVerification}
            onDeleteProof={onDeleteProof}
          />

          {/* Dopamine / Bad-Habit Trigger Log */}
          <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-rose-500" />
                  Dopamine & Urge Trigger Log
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Peak danger hour: <strong className="text-slate-800 dark:text-slate-100">{weekly.peakDangerHour}</strong> · Top trigger: <strong className="text-slate-800 dark:text-slate-100">{weekly.topTriggerReason}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenPanic}
                className="h-9 px-3 rounded-xl bg-rose-600 text-white text-xs font-bold whitespace-nowrap shrink-0"
              >
                Open 90s Reset
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {TRIGGER_REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setTrigReason(r)}
                  className={`h-9 px-3 rounded-xl text-xs font-semibold border transition ${
                    trigReason === r
                      ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950 border-slate-900 dark:border-white'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={trigNote}
                onChange={(e) => setTrigNote(e.target.value)}
                placeholder="What happened right before the urge?"
                className="flex-1 h-10 px-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
              />
              <button
                type="button"
                onClick={() => {
                  onAddTrigger({ reason: trigReason, note: trigNote.trim() || 'Quick log', kind: 'urge' });
                  setTrigNote('');
                }}
                className="h-10 px-4 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-bold shrink-0"
              >
                Log Trigger
              </button>
            </div>

            {hourCounts.length > 0 && (
              <div className="flex flex-wrap gap-3 text-xs font-mono text-slate-500 dark:text-slate-400">
                {hourCounts.map((b) => {
                  const h12 = b.hour % 12 === 0 ? 12 : b.hour % 12;
                  const am = b.hour >= 12 ? 'PM' : 'AM';
                  return (
                    <span key={b.hour}>
                      {h12}{am}: <strong className="text-slate-900 dark:text-white">{b.count}×</strong>
                    </span>
                  );
                })}
              </div>
            )}

            {(data.triggers || []).length > 0 && (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {(data.triggers || []).slice(0, 8).map((t) => (
                  <div key={t.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <span className="font-semibold text-slate-900 dark:text-white">{t.reason}</span>
                      <span className="text-slate-400 font-mono">
                        {' '}· {t.kind} · {t.hour}:00
                      </span>
                      {t.note && <p className="text-slate-500 dark:text-slate-400 truncate">{t.note}</p>}
                    </div>
                    <button
                      type="button"
                      onClick={() => onDeleteTrigger(t.id)}
                      className="text-slate-400 hover:text-rose-500 p-1 shrink-0"
                      aria-label="Delete trigger log"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
