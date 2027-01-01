import { CoreData, Habit, ProofCategory, TriggerReason } from '../types/core';
import { addDays, emptyDailyMetrics, toDateKey } from './date';

/** The 12 room / morning / hygiene checks every screen counts the same way. */
export const ROOM_CARE_FIELDS = [
  'makeBed',
  'openWindows',
  'cleanRoom',
  'bath',
  'sunlight',
  'coldShower',
  'brushAm',
  'brushEve',
  'brushNight',
  'faceWashAm',
  'faceWashEve',
  'faceWashNight',
] as const;

export type DisciplineRank = 'S' | 'A' | 'B' | 'C';

export interface DisciplinePillar {
  key: string;
  label: string;
  earned: number;
  max: number;
  detail: string;
}

export interface DisciplineScoreResult {
  score: number;
  rank: DisciplineRank;
  label: string;
  breakdown: DisciplinePillar[];
  /** v5: false when nothing at all was logged that day — the UI shows "—" instead of a fake score. */
  tracked: boolean;
}

/** True when the user logged anything for this day (habits, metrics, meals, training, focus, journal, contract). */
export function isDayTracked(data: CoreData, dateKey: string): boolean {
  if (data.dailyLogs?.[dateKey]) return true;
  if (data.habitLogs?.[dateKey] && Object.keys(data.habitLogs[dateKey]).length) return true;
  if ((data.meals || []).some((m) => m.date === dateKey)) return true;
  if ((data.workoutLogs || []).some((w) => w.date === dateKey)) return true;
  if ((data.focusSessions || []).some((f) => f.date === dateKey)) return true;
  if ((data.journal || []).some((j) => j.date === dateKey)) return true;
  if (data.contracts?.[dateKey]?.locked) return true;
  if ((data.nightAudits || []).some((a) => a.date === dateKey)) return true;
  return false;
}

export function getRankForScore(score: number): { rank: DisciplineRank; label: string } {
  if (score >= 88) return { rank: 'S', label: 'Relentless' };
  if (score >= 72) return { rank: 'A', label: 'Locked In' };
  if (score >= 52) return { rank: 'B', label: 'Building' };
  return { rank: 'C', label: 'Needs Reset' };
}

export function calculateDisciplineScore(data: CoreData, dateKey = toDateKey()): DisciplineScoreResult {
  const day = data.dailyLogs[dateKey] || emptyDailyMetrics();
  const care = day.dailyChecklist || {};
  const habits = data.habits || [];
  const dayHabits = data.habitLogs[dateKey] || {};
  const meals = (data.meals || []).filter((m) => m.date === dateKey);
  const tracked = isDayTracked(data, dateKey);
  if (!tracked) {
    // v5: an empty day has no score. Earlier versions gave it 20 free points, so a brand-new
    // install showed "yesterday 20", streaks and progress for days that never happened.
    const empty: DisciplinePillar[] = [
      { key: 'habits', label: 'Habits', earned: 0, max: 20, detail: '—' },
      { key: 'room', label: 'Morning & Room', earned: 0, max: 15, detail: '—' },
      { key: 'water', label: 'Water', earned: 0, max: 12, detail: '—' },
      { key: 'workout', label: 'Workout', earned: 0, max: 15, detail: '—' },
      { key: 'focus', label: 'Deep Focus', earned: 0, max: 13, detail: '—' },
      { key: 'protein', label: 'Protein', earned: 0, max: 10, detail: '—' },
      { key: 'screen', label: 'Screen Limit', earned: 0, max: 10, detail: '—' },
      { key: 'protocol', label: 'Contract & Audit', earned: 0, max: 5, detail: '—' },
    ];
    return { score: 0, rank: 'C', label: 'No data yet', breakdown: empty, tracked: false };
  }

  // 1. Habits (20 pts)
  let habitRatio = 0;
  if (habits.length > 0) {
    const sum = habits.reduce((acc, h) => {
      const val = dayHabits[h.id] || 0;
      return acc + Math.min(1, h.type === 'boolean' ? (val >= 1 ? 1 : 0) : val / Math.max(1, h.target));
    }, 0);
    habitRatio = sum / habits.length;
  } else {
    habitRatio = 0; // no habits yet → nothing earned (was a free 10 points)
  }
  const habitPts = Math.round(habitRatio * 20);

  // 2. Room, Morning & Hygiene (15 pts — includes Brush Teeth & Face Wash AM/Eve/Night)
  const roomDone = ROOM_CARE_FIELDS.filter((f) => care[f]).length;
  const roomPts = Math.round((roomDone / ROOM_CARE_FIELDS.length) * 15);

  // 3. Hydration (12 pts)
  const waterGoal = Math.max(500, data.settings.waterGoalMl || 2500);
  const waterPts = Math.round(Math.min(1, (day.waterMl || 0) / waterGoal) * 12);

  // 4. Training (15 pts)
  const workoutGoal = Math.max(10, data.settings.workoutGoalMinutes || 30);
  const workoutPts = Math.round(Math.min(1, (day.workoutMinutes || 0) / workoutGoal) * 15);

  // 5. Focus & Deep Work (13 pts)
  const focusGoal = Math.max(15, data.settings.focusGoalMinutes || 120);
  const focusPts = Math.round(Math.min(1, (day.focusMinutes || 0) / focusGoal) * 13);

  // 6. Fuel & Protein (10 pts)
  const proteinGoal = Math.max(40, data.settings.proteinGoalGrams || 130);
  const totalProtein = meals.reduce((sum, m) => sum + (m.proteinGrams || 0), 0);
  const mealPts = Math.round(Math.min(1, totalProtein / proteinGoal) * 10);

  // 7. Screen Discipline (10 pts)
  const screenLimit = Math.max(1, data.settings.screenTimeLimitHours ?? 3.5);
  const screenHrs = day.screenTimeHours || 0;
  // Screen discipline only counts when the time was actually logged (an unlogged day earns nothing).
  const screenLogged = Boolean(data.dailyLogs[dateKey]) && typeof data.dailyLogs[dateKey].screenTimeHours === 'number';
  const screenRatio = !screenLogged ? 0 : screenHrs <= screenLimit ? 1 : Math.max(0, 1 - (screenHrs - screenLimit) / screenLimit);
  const screenPts = Math.round(screenRatio * 10);

  // 8. Morning Contract / Audit Bonus (5 pts)
  const hasContract = Boolean(data.contracts?.[dateKey]?.locked);
  const hasAudit = Boolean((data.nightAudits || []).some((a) => a.date === dateKey));
  const protocolPts = (hasContract ? 3 : 0) + (hasAudit ? 2 : 0);

  const breakdown: DisciplinePillar[] = [
    { key: 'habits', label: 'Habits', earned: habitPts, max: 20, detail: `${Math.round(habitRatio * 100)}%` },
    { key: 'room', label: 'Morning & Room', earned: roomPts, max: 15, detail: `${roomDone}/${ROOM_CARE_FIELDS.length}` },
    { key: 'water', label: 'Water', earned: waterPts, max: 12, detail: `${((day.waterMl || 0) / 1000).toFixed(1)}L` },
    { key: 'workout', label: 'Workout', earned: workoutPts, max: 15, detail: `${day.workoutMinutes || 0}m` },
    { key: 'focus', label: 'Deep Focus', earned: focusPts, max: 13, detail: `${day.focusMinutes || 0}m` },
    { key: 'protein', label: 'Protein', earned: mealPts, max: 10, detail: `${totalProtein}g` },
    { key: 'screen', label: 'Screen Limit', earned: screenPts, max: 10, detail: `${screenHrs.toFixed(1)}h` },
    { key: 'protocol', label: 'Contract & Audit', earned: protocolPts, max: 5, detail: `${hasContract ? 'AM' : '--'}/${hasAudit ? 'PM' : '--'}` },
  ];

  const score = Math.min(100, breakdown.reduce((sum, p) => sum + p.earned, 0));
  const { rank, label } = getRankForScore(score);

  return { score, rank, label, breakdown, tracked };
}

export function getMissedYesterdayHabits(data: CoreData, todayKey = toDateKey()): Habit[] {
  const yesterday = addDays(todayKey, -1);
  const yLogs = data.habitLogs[yesterday] || {};
  return (data.habits || []).filter((h) => {
    // Only flag habits that existed yesterday
    if (h.createdAt && h.createdAt > yesterday) return false;
    const val = yLogs[h.id] || 0;
    const done = h.type === 'boolean' ? val >= 1 : val >= h.target;
    return !done;
  });
}

export interface WeeklyBossReview {
  avgScore: number;
  weeklyRank: DisciplineRank;
  strongestDay: { dateKey: string; label: string; score: number };
  weakestPillar: { label: string; pct: number };
  totalWorkoutMinutes: number;
  totalWaterLiters: number;
  avgProteinGrams: number;
  habitsDonePct: number;
  peakDangerHour: string;
  topTriggerReason: TriggerReason | 'None';
  nextWeekRule: string;
  days: { dateKey: string; short: string; score: number }[];
}

export function getWeeklyBossReview(data: CoreData, endKey = toDateKey()): WeeklyBossReview {
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const days: { dateKey: string; short: string; score: number }[] = [];
  const pillarTotals: Record<string, { label: string; earned: number; max: number }> = {};

  let totalWorkoutMinutes = 0;
  let totalWaterMl = 0;
  let totalProtein = 0;
  let totalHabitsPct = 0;

  for (let i = 6; i >= 0; i--) {
    const key = addDays(endKey, -i);
    const res = calculateDisciplineScore(data, key);
    const d = new Date(`${key}T12:00:00`);
    days.push({ dateKey: key, short: dayNames[d.getDay()], score: res.score });

    const metrics = data.dailyLogs[key] || emptyDailyMetrics();
    totalWorkoutMinutes += metrics.workoutMinutes || 0;
    totalWaterMl += metrics.waterMl || 0;
    const dayMeals = (data.meals || []).filter((m) => m.date === key);
    totalProtein += dayMeals.reduce((s, m) => s + (m.proteinGrams || 0), 0);

    res.breakdown.forEach((p) => {
      if (!pillarTotals[p.key]) pillarTotals[p.key] = { label: p.label, earned: 0, max: 0 };
      pillarTotals[p.key].earned += p.earned;
      pillarTotals[p.key].max += p.max;
      if (p.key === 'habits') totalHabitsPct += p.max > 0 ? p.earned / p.max : 0;
    });
  }

  const avgScore = Math.round(days.reduce((s, d) => s + d.score, 0) / days.length);
  const { rank: weeklyRank } = getRankForScore(avgScore);
  const strongestDay = days.reduce((best, cur) => (cur.score > best.score ? cur : best), days[0]);

  const pillars = Object.values(pillarTotals).map((p) => ({
    label: p.label,
    pct: p.max > 0 ? Math.round((p.earned / p.max) * 100) : 0,
  }));
  const weakestPillar = pillars.reduce((low, cur) => (cur.pct < low.pct ? cur : low), pillars[0] || { label: 'Habits', pct: 0 });

  const triggers = (data.triggers || []).filter((t) => t.timestamp >= addDays(endKey, -6));
  const hourCounts = new Map<number, number>();
  const reasonCounts = new Map<TriggerReason, number>();
  triggers.forEach((t) => {
    hourCounts.set(t.hour, (hourCounts.get(t.hour) || 0) + 1);
    reasonCounts.set(t.reason, (reasonCounts.get(t.reason) || 0) + 1);
  });

  let peakDangerHour = 'None logged';
  if (hourCounts.size > 0) {
    const [hr] = [...hourCounts.entries()].sort((a, b) => b[1] - a[1])[0];
    const h12 = hr % 12 === 0 ? 12 : hr % 12;
    const ampm = hr >= 12 ? 'PM' : 'AM';
    peakDangerHour = `${h12}:00 ${ampm}`;
  }

  let topTriggerReason: TriggerReason | 'None' = 'None';
  if (reasonCounts.size > 0) {
    topTriggerReason = [...reasonCounts.entries()].sort((a, b) => b[1] - a[1])[0][0];
  }

  const ruleMap: Record<string, string> = {
    'Morning & Room': 'Make your bed and step into sunlight before unlocking social apps.',
    Water: 'Drink 500ml right after waking and keep a full bottle within arm’s reach.',
    Workout: 'Schedule one non-negotiable 20-minute floor or bed session every day.',
    'Deep Focus': 'Run one 25-minute locked block before checking messages.',
    Protein: 'Anchor breakfast with 30g+ protein so evening cravings stay quiet.',
    'Screen Limit': 'Charge your phone outside reach 45 minutes before bedtime.',
    Habits: 'Use the Never Miss Twice rule: shrink a missed habit to 5 minutes tomorrow.',
    'Contract & Audit': 'Lock 3 morning wins right after the alarm and finish the 60s night audit.',
  };

  return {
    avgScore,
    weeklyRank,
    strongestDay: { dateKey: strongestDay.dateKey, label: strongestDay.short, score: strongestDay.score },
    weakestPillar,
    totalWorkoutMinutes,
    totalWaterLiters: Math.round((totalWaterMl / 1000) * 10) / 10,
    avgProteinGrams: Math.round(totalProtein / 7),
    habitsDonePct: Math.round((totalHabitsPct / 7) * 100),
    peakDangerHour,
    topTriggerReason,
    nextWeekRule: ruleMap[weakestPillar.label] || 'Protect the morning hour and never miss two days in a row.',
    days,
  };
}

export function buildVoiceBriefingText(data: CoreData, slot: 'morning' | 'midday' | 'night'): string {
  const today = toDateKey();
  const scoreRes = calculateDisciplineScore(data, today);
  const name = data.settings.name || 'champ';
  const day = data.dailyLogs[today] || emptyDailyMetrics();
  const missed = getMissedYesterdayHabits(data, today);
  const contract = data.contracts?.[today];
  const meals = (data.meals || []).filter((m) => m.date === today);
  const protein = meals.reduce((s, m) => s + (m.proteinGrams || 0), 0);

  if (slot === 'morning') {
    const missLine = missed.length > 0 ? `Remember never miss twice: prioritize ${missed[0].title} early.` : 'Zero missed habits from yesterday. Keep the chain alive.';
    return `Good morning ${name}. New day, clean slate. Make your bed, open the windows, and drink a full glass of water right now. ${missLine} Lock in your 3 must-win goals before scrolling.`;
  }

  if (slot === 'midday') {
    const waterPct = Math.round(((day.waterMl || 0) / Math.max(500, data.settings.waterGoalMl || 2500)) * 100);
    const contractLine = contract?.locked && contract.wins.length > 0 ? `Your top mission is ${contract.wins[0]}.` : 'Stay locked on your top priority.';
    return `Midday check-in, ${name}. Discipline score is ${scoreRes.score} out of 100, rank ${scoreRes.rank}. Hydration is at ${waterPct} percent and protein is ${protein} grams. ${contractLine} Drop the phone and finish the afternoon strong.`;
  }

  return `Evening wind-down, ${name}. You closed today at discipline score ${scoreRes.score}, rank ${scoreRes.rank}. ${day.workoutMinutes || 0} training minutes logged. Complete your 60-second night audit, prep your bed sheets, dim the lights, and get solid recovery sleep.`;
}

export function compressProofImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read photo file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.onload = () => {
        const maxW = 420;
        const scale = Math.min(1, maxW / img.width);
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas unavailable.'));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.55));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export const DEFAULT_CHALLENGE_PRESETS: Array<{
  title: string;
  targetDays: 7 | 30 | 75;
  rules: string[];
}> = [
  {
    title: '7-Day Discipline Sprint',
    targetDays: 7,
    rules: [
      'Wake on time & make bed',
      'No scrolling first 30 min',
      '20+ min movement & 2L+ water',
      'Complete 60s Night Audit',
    ],
  },
  {
    title: '30-Day Core Reset',
    targetDays: 30,
    rules: [
      'Wake on time & sunlight walk',
      'Hit protein & water goals',
      'Train 25+ min daily',
      'Screen time under limit + Night Audit',
    ],
  },
  {
    title: '75-Day Iron Standard',
    targetDays: 75,
    rules: [
      'Follow strict wake & bed times',
      'Two movement sessions or 45 min train',
      'Read 10+ pages & 45 min skill work',
      'Zero junk impulse spend + Night Audit',
    ],
  },
];

export const PROOF_CATEGORIES: ProofCategory[] = [
  'Body Progress',
  'Wake Up',
  'Make Bed',
  'Meal',
  'Workout',
  'Brush Teeth',
  'Face Wash',
  'Book Reading',
  'Clean Room',
  'Shampoo',
  // ---- v5.5 captures (described by the AI, not judged) ----
  'Memory',
  'Challenge',
  'Habit',
  'Focus',
  'Journal',
  'Skill',
  'Cold Shower',
  'Meditation',
];
