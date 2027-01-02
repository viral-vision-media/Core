/**
 * v10: the avatar's body and face — pure logic.
 *
 * The avatar is a mirror of the user's discipline. The BODY changes slowly, like a real one:
 * muscle grows over weeks of consistent training (and only the muscles that are trained), body fat
 * follows the calorie balance of the last two weeks, muscle is lost after weeks without training.
 * The FACE and the posture change within the day: a short night, a dry afternoon, too much screen
 * time, a logged mood, a finished workout. Everything here is explainable: each applied effect
 * is returned with its value, so the app can say "why you look like this".
 *
 * Morph names match the avatar model's catalog (avatar_morphs.json): muscle_*, *_fat, weight_loss,
 * age_older, posture_*, face_*, condition_*, emo_*.
 */
import type { AvatarLook as AvatarLookT, AvatarSkin, BodyProfile as BodyProfileT, CoreData, WorkoutLogEntry, AvatarMuscleLevel, AvatarMusclePart } from '../../types/core';
import { addDays, isHabitComplete } from '../date';
import { realNowMs } from '../clock';

export type SkinKey = AvatarSkin;
export type Mood = 'happy' | 'focused' | 'tired' | 'sad' | 'determined' | 'neutral';
export type BodyProfile = BodyProfileT;
export type AvatarLook = AvatarLookT;

export interface AvatarReason {
  /** Short label: "Training · 9 sessions this month". */
  label: string;
  /** What it did to the avatar: "shoulders and chest fuller". */
  effect: string;
  direction: 'good' | 'bad';
}

export interface AvatarState {
  /** Morph name → weight (already clamped to the catalog's range). */
  morphs: Record<string, number>;
  skin: SkinKey;
  mood: Mood;
  /** 0..100 — how the body looks right now (form). */
  score: number;
  /** Component scores 0..1. */
  parts: { training: number; nutrition: number; hydration: number; sleep: number; habits: number };
  /** 0..1 overall body-fat level, 0..2 bulk. */
  fatLevel: number;
  bulk: number;
  reasons: AvatarReason[];
}

export type MuscleGroup = 'chest' | 'back' | 'shoulders' | 'arms' | 'forearms' | 'thighs' | 'calves' | 'glutes' | 'abs' | 'neck';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const round2 = (v: number) => Math.round(v * 100) / 100;

/** Which muscles an exercise trains (by id, then by name words). */
export function muscleGroupsFor(w: Pick<WorkoutLogEntry, 'exerciseId' | 'exerciseName'>): MuscleGroup[] {
  const id = w.exerciseId.toLowerCase();
  const name = w.exerciseName.toLowerCase();
  const has = (...words: string[]) => words.some((x) => id.includes(x) || name.includes(x));
  const out = new Set<MuscleGroup>();
  if (has('chinup', 'pull', 'row', 'climb')) out.add('back');
  if (has('pushup', 'dip', 'bench', 'chest', 'bed_chest_open', 'cobra')) out.add('chest');
  if (has('pike', 'shoulder', 'press', 'handstand', 'wall_sit') && !id.includes('wall_sit')) out.add('shoulders');
  if (has('dip', 'curl', 'bicep', 'tricep', 'chinup', 'pushup')) out.add('arms');
  if (has('hang', 'grip', 'carry', 'chinup', 'climb', 'plank')) out.add('forearms');
  if (has('squat', 'lunge', 'wall_sit', 'bridge', 'high_knee', 'step')) out.add('thighs');
  if (has('calf', 'raise', 'jump', 'jack', 'burpee', 'high_knee')) out.add('calves');
  if (has('glute', 'bridge', 'squat', 'lunge', 'happy', 'bed_happy')) out.add('glutes');
  if (has('plank', 'crunch', 'climber', 'burpee', 'abs', 'core', 'vajrasana', 'fish', 'fold', 'bed_knee_chest')) out.add('abs');
  if (has('bridge', 'cobra', 'fish')) out.add('neck');
  if (!out.size) {
    // Unknown move: the category decides (the logs carry a category string).
    out.add('arms');
  }
  return [...out];
}

/** Volume that counts as "fully trained this month" per muscle group. */
const MONTHLY_TARGET: Record<MuscleGroup, number> = { chest: 900, back: 500, shoulders: 500, arms: 900, forearms: 300, thighs: 900, calves: 600, glutes: 700, abs: 600, neck: 120 };

export interface AvatarInputs {
  today: string;
  /** Minutes since midnight in the user's zone. */
  nowMin: number;
  wakeMin: number;
  bedMin: number;
}

/** Days with any training, volume per muscle group over a window, total training days ever. */
export function trainingSummary(data: CoreData, today: string, windowDays = 30) {
  const from = addDays(today, -(windowDays - 1));
  const daySet = new Set<string>();
  const allDays = new Set<string>();
  const volume: Record<MuscleGroup, number> = { chest: 0, back: 0, shoulders: 0, arms: 0, forearms: 0, thighs: 0, calves: 0, glutes: 0, abs: 0, neck: 0 };
  let volumeTotal = 0;
  let minutes = 0;
  let lastTrained: string | null = null;
  let lastTrainedAt: number | null = null;
  for (const w of data.workoutLogs || []) {
    const v = Math.max(0, w.amount) * Math.max(1, w.sets);
    allDays.add(w.date);
    if (lastTrained === null || w.date > lastTrained) lastTrained = w.date;
    if (w.date < from || w.date > today) continue;
    daySet.add(w.date);
    volumeTotal += v;
    for (const g of muscleGroupsFor(w)) volume[g] += v;
  }
  for (const [key, m] of Object.entries(data.dailyLogs || {})) {
    if (!m?.workoutMinutes) continue;
    allDays.add(key);
    if (lastTrained === null || key > lastTrained) lastTrained = key;
    if (key < from || key > today) continue;
    daySet.add(key);
    minutes += m.workoutMinutes;
  }
  const recent = (data.workoutLogs || []).filter((w) => w.date === today).map((w) => new Date(w.timestamp).getTime()).filter((t) => Number.isFinite(t));
  if (recent.length) lastTrainedAt = Math.max(...recent);
  return { daysInWindow: daySet.size, daysAllTime: allDays.size, volume, volumeTotal, minutes, lastTrained, lastTrainedAt };
}

/** Average daily calorie balance over the days with meals logged in the last `days` days. */
export function calorieBalance(data: CoreData, today: string, days = 14) {
  const from = addDays(today, -(days - 1));
  let totals = 0;
  let burned = 0;
  let loggedDays = new Set<string>();
  let lowDays = 0;
  const byDay = new Map<string, number>();
  for (const m of data.meals || []) {
    if (m.date < from || m.date > today) continue;
    byDay.set(m.date, (byDay.get(m.date) || 0) + (m.calories || 0));
  }
  for (const [key, m] of Object.entries(data.dailyLogs || {})) {
    if (key < from || key > today || !m?.workoutMinutes) continue;
    burned += m.workoutMinutes * 7;
  }
  for (const [key, kcal] of byDay) {
    loggedDays.add(key);
    totals += kcal;
    if (kcal < 1200) lowDays += 1;
  }
  const goal = data.settings.calorieGoal || 2200;
  const perDay = loggedDays.size ? totals / loggedDays.size : goal;
  const burnPerDay = loggedDays.size ? burned / loggedDays.size : 0;
  return { loggedDays: loggedDays.size, avgIntake: perDay, surplusPerDay: loggedDays.size ? perDay - goal - burnPerDay : 0, lowDays };
}

export const DEFAULT_BODY_PROFILE: BodyProfile = { bodyFatPct: 20, muscle: 'average', build: 'average', belly: 0.35, posture: 'neutral', updatedAt: '', source: 'manual' };

function fatLevelFromProfile(p: BodyProfile | undefined): number {
  if (!p) return 0.4;
  if (typeof p.bodyFatPct === 'number') return clamp((p.bodyFatPct - 9) / 24, 0, 1);
  return clamp(p.belly, 0, 1);
}

function muscleFromProfile(p: BodyProfile | undefined): number {
  switch (p?.muscle) {
    case 'very_high':
      return 1.3;
    case 'high':
      return 0.9;
    case 'low':
      return 0.15;
    default:
      return 0.45;
  }
}

/** Base morphs for a body profile alone (used right after a photo analysis). */
export function morphsForBodyProfile(p: BodyProfile): Record<string, number> {
  const fat = fatLevelFromProfile(p);
  const muscle = muscleFromProfile(p);
  const out: Record<string, number> = {
    muscle_bulk: round2(muscle),
    muscle_upper: round2(clamp(muscle * 0.95, 0, 1)),
    muscle_lower: round2(clamp(muscle * 0.85, 0, 1)),
    muscle_chest: round2(clamp(muscle * 0.9, 0, 1)),
    muscle_back: round2(clamp(muscle * 0.85, 0, 1)),
    muscle_shoulders: round2(clamp(muscle * 0.95, 0, 1)),
    muscle_arms: round2(clamp(muscle, 0, 1)),
    muscle_thighs: round2(clamp(muscle * 0.85, 0, 1)),
    muscle_glutes: round2(clamp(muscle * 0.8, 0, 1)),
    muscle_calves: round2(clamp(muscle * 0.6, 0, 1)),
    muscle_abs: round2(clamp(muscle * (1 - fat) * 1.1, 0, 1)),
    body_fat: round2(clamp(fat * 0.9, 0, 1)),
    belly_fat: round2(clamp(p.belly * 1.1, 0, 1)),
    love_handles: round2(clamp(fat * 0.75, 0, 1)),
    chest_fat: round2(clamp((fat - 0.3) * 0.9, 0, 1)),
    hip_fat: round2(clamp(fat * 0.5, 0, 1)),
    thigh_fat: round2(clamp(fat * 0.6, 0, 1)),
    face_fat: round2(clamp(fat * 0.35, 0, 1)),
    double_chin: round2(clamp((fat - 0.5) * 0.8, 0, 1)),
  };
  // v10: a part the photo judged keeps its own level (a trained chest on an average body stays a trained chest).
  const level01 = (level: AvatarMuscleLevel | undefined) => (level === 'very_high' ? 1.2 : level === 'high' ? 0.85 : level === 'low' ? 0.15 : 0.45);
  const part = p.muscleByPart || {};
  if (part.chest) out.muscle_chest = round2(level01(part.chest) * 0.9);
  if (part.shoulders) out.muscle_shoulders = round2(level01(part.shoulders) * 0.95);
  if (part.arms) out.muscle_arms = round2(level01(part.arms));
  if (part.back) out.muscle_back = round2(level01(part.back) * 0.85);
  if (part.core) out.muscle_abs = round2(clamp(level01(part.core) * (1 - fat) * 1.1, 0, 1));
  if (part.legs) {
    out.muscle_thighs = round2(level01(part.legs) * 0.85);
    out.muscle_calves = round2(level01(part.legs) * 0.6);
  }
  if (p.build === 'broad') {
    out.shoulders_wider = 0.6;
    out.chest_broader = 0.4;
  } else if (p.build === 'slim') {
    out.shoulders_narrower = 0.35;
    out.waist_thinner = 0.25;
  }
  if (p.posture === 'slouched') {
    out.posture_slouch = 0.6;
    out.posture_forward_head = 0.5;
  } else if (p.posture === 'upright') out.posture_confident = 0.5;
  return out;
}

/**
 * The whole avatar state for right now.
 */
export function computeAvatarState(data: CoreData, inputs: AvatarInputs, profile?: BodyProfile | null): AvatarState {
  const { today, nowMin, wakeMin, bedMin } = inputs;
  const m = data.dailyLogs[today] || { waterMl: 0, sleepHours: 0, sleepQuality: 0, mood: 0, energy: 0, workoutMinutes: 0, focusMinutes: 0, screenTimeHours: 0 };
  const training = trainingSummary(data, today, 30);
  const balance = calorieBalance(data, today, 14);
  const morphs: Record<string, number> = {};
  const reasons: AvatarReason[] = [];
  const set = (name: string, value: number, max = 1) => {
    morphs[name] = round2(clamp(value, 0, max));
  };

  // ---------------- BODY: muscle (slow) ----------------
  const consistency = clamp(training.daysInWindow / 12, 0, 1);
  const allTime = clamp(training.daysAllTime / 120, 0, 1) + 0.5 * clamp((training.daysAllTime - 120) / 200, 0, 1);
  const profileMuscle = muscleFromProfile(profile || undefined);
  // Muscle is the lower of "what the training built" and "what the profile says" only when a photo set it higher
  // than the training explains — then the training history is allowed to keep it (the photo is the truth today).
  const trainedBulk = 0.25 * consistency + 0.75 * allTime;
  const bulk = round2(clamp(profile ? Math.max(trainedBulk, profileMuscle * 0.8) : 0.2 + trainedBulk, 0, 2));
  const groupLevel = (g: MuscleGroup) => clamp((training.volume[g] / MONTHLY_TARGET[g]) * (0.4 + 0.6 * consistency), 0, 1);
  const upper = (groupLevel('chest') + groupLevel('back') + groupLevel('shoulders') + groupLevel('arms')) / 4;
  const lower = (groupLevel('thighs') + groupLevel('calves') + groupLevel('glutes')) / 3;
  // Only a body profile from a photo may say "this muscle is already there"; otherwise a muscle the
  // user never trains stays exactly as it is.
  const muscleFloor = profile ? profileMuscle * 0.7 : 0;
  set('muscle_bulk', bulk, 2);
  set('muscle_upper', Math.max(upper, muscleFloor * 0.9));
  set('muscle_lower', Math.max(lower, muscleFloor * 0.75));
  set('muscle_chest', Math.max(groupLevel('chest'), muscleFloor * 0.8));
  set('muscle_back', Math.max(groupLevel('back'), muscleFloor * 0.7));
  set('muscle_shoulders', Math.max(groupLevel('shoulders'), muscleFloor * 0.85));
  set('muscle_arms', Math.max(groupLevel('arms'), muscleFloor * 0.85));
  set('muscle_forearms', groupLevel('forearms'));
  set('muscle_thighs', Math.max(groupLevel('thighs'), muscleFloor * 0.7));
  set('muscle_calves', Math.max(groupLevel('calves'), muscleFloor * 0.45));
  set('muscle_glutes', Math.max(groupLevel('glutes'), muscleFloor * 0.65));
  set('muscle_neck', 0);
  const trainedTop = (Object.keys(MONTHLY_TARGET) as MuscleGroup[]).filter((g) => g !== 'neck').sort((a, b) => groupLevel(b) - groupLevel(a))[0];
  if (training.daysInWindow >= 12) reasons.push({ label: `Training · ${training.daysInWindow} sessions this month`, effect: 'full, hard muscles', direction: 'good' });
  else if (training.daysInWindow >= 1) reasons.push({ label: `Training · ${training.daysInWindow} session${training.daysInWindow === 1 ? '' : 's'} this month (12 for full effect)`, effect: `${trainedTop} is your most-trained muscle`, direction: 'good' });

  // Days without training eat muscle slowly (full loss after ~40 days).
  const lastTrained = training.lastTrained;
  const daysOff = lastTrained ? Math.round((new Date(`${today}T12:00:00`).getTime() - new Date(`${lastTrained}T12:00:00`).getTime()) / 86_400_000) : 99;
  if (daysOff > 10) {
    const loss = clamp((daysOff - 10) / 30, 0, 1);
    set('muscle_loss', loss * (training.daysAllTime > 0 ? 1 : 0.5));
    reasons.push({ label: `No training for ${daysOff} days`, effect: 'muscle is fading', direction: 'bad' });
  }

  // ---------------- BODY: fat (slow) ----------------
  // The daily calorie balance moves the anchor slowly: ±400 kcal/day for two weeks ≈ ±0.07 of the level.
  const drive = clamp(balance.surplusPerDay / 400, -1, 1) * (balance.loggedDays >= 3 ? 1 : 0);
  let fat = clamp(fatLevelFromProfile(profile || undefined) + drive * 0.07 + (training.daysInWindow < 4 && !profile ? 0.08 : 0), 0.05, 1);
  if (balance.loggedDays >= 3 && balance.surplusPerDay > 150) reasons.push({ label: `Nutrition · ${Math.round(balance.surplusPerDay)} kcal over target per day`, effect: 'belly and waist softer', direction: 'bad' });
  else if (balance.loggedDays >= 3 && balance.surplusPerDay < -150) reasons.push({ label: `Nutrition · ${Math.round(-balance.surplusPerDay)} kcal under target per day`, effect: 'waist tightening', direction: 'good' });
  set('body_fat', fat * 0.9);
  set('belly_fat', Math.max(fat * 1.1, profile?.belly ?? 0) * (drive > 0 ? 1 : 0.95));
  set('love_handles', fat * 0.75);
  set('chest_fat', (fat - 0.3) * 0.9);
  set('hip_fat', fat * 0.5);
  set('thigh_fat', fat * 0.6);
  set('face_fat', fat * 0.35);
  set('double_chin', (fat - 0.5) * 0.8);
  if (balance.lowDays >= 5 && balance.avgIntake < 1200) {
    set('weight_loss', balance.avgIntake < 900 ? 0.9 : 0.5);
    reasons.push({ label: `Nutrition · only ${Math.round(balance.avgIntake)} kcal on average`, effect: 'gaunt, underweight look', direction: 'bad' });
  }
  const belly = morphs.belly_fat || 0;
  set('muscle_abs', clamp((groupLevel('abs') * 0.7 + 0.3 * (1 - fat)) * (1 - belly * 0.9), 0, 1));

  // ---------------- FACE + POSTURE: today ----------------
  let mood: Mood = 'neutral';
  const sleep = m.sleepHours || 0;
  const sleepScore = clamp(sleep / (data.settings.sleepGoalHours || 8), 0, 1);
  if (sleep > 0 && sleep < 5) {
    set('condition_exhausted', 0.9);
    set('eye_bags', 0.7);
    set('emo_tired', 0.8);
    set('posture_slouch', Math.max(morphs.posture_slouch || 0, 0.35));
    mood = 'tired';
    reasons.push({ label: `Sleep · ${sleep} h last night`, effect: 'exhausted face, heavy eyes', direction: 'bad' });
  } else if (sleep > 0 && sleep < 6.5) {
    set('condition_exhausted', 0.45);
    set('eye_bags', 0.4);
    set('emo_tired', 0.4);
    reasons.push({ label: `Sleep · ${sleep} h last night`, effect: 'tired eyes', direction: 'bad' });
  } else if (sleep > 0 && sleep < 7.5) {
    set('condition_exhausted', 0.15);
  } else if (sleep >= 7.5) {
    set('face_younger', 0.15);
    reasons.push({ label: `Sleep · ${sleep} h last night`, effect: 'fresh, rested face', direction: 'good' });
  }

  // Hydration: what should be drunk by now vs what was.
  const goal = Math.min(6000, Math.max(500, data.settings.waterGoalMl || 2500));
  const dayFraction = bedMin > wakeMin ? clamp((nowMin - wakeMin) / (bedMin - wakeMin), 0, 1) : 1;
  const expected = goal * dayFraction;
  const hydration = expected > 0 ? clamp((m.waterMl || 0) / expected, 0, 1) : 1;
  if (dayFraction > 0.2 && hydration < 0.35) {
    set('condition_dehydrated', 0.75);
    set('face_gaunt', 0.5);
    reasons.push({ label: `Water · ${Math.round((m.waterMl || 0) / 100) / 10} of ${(goal / 1000).toFixed(1)} L by now`, effect: 'sunken cheeks, dry lips', direction: 'bad' });
  } else if (dayFraction > 0.2 && hydration < 0.6) {
    set('condition_dehydrated', 0.4);
    set('face_gaunt', 0.25);
    reasons.push({ label: 'Water · behind the pace', effect: 'slightly drawn face', direction: 'bad' });
  } else if (dayFraction > 0.35 && hydration >= 0.9) {
    reasons.push({ label: 'Water · on pace', effect: 'clear, fresh skin', direction: 'good' });
  }

  // Posture from screen time, late-night use and the small disciplined acts.
  const screen = m.screenTimeHours || 0;
  const limit = data.settings.screenTimeLimitHours || 3;
  const care = m.dailyChecklist || {};
  const lateNight = nowMin >= bedMin;
  const slouch = Math.max(morphs.posture_slouch || 0, clamp((screen - limit) * 0.8, 0, 1) * 0.6 + (lateNight ? 0.25 : 0));
  if (slouch > 0.15) {
    set('posture_slouch', slouch);
    set('posture_forward_head', clamp((screen / Math.max(1, limit)) * 0.5, 0, 1));
    if (screen > limit) reasons.push({ label: `Screen · ${screen} h vs ${limit} h limit`, effect: 'rounded shoulders, forward head', direction: 'bad' });
  } else {
    const upright = (care.makeBed ? 0.2 : 0) + (care.openWindows ? 0.1 : 0) + (m.workoutMinutes >= 20 ? 0.2 : 0) + (profile?.posture === 'upright' ? 0.3 : 0);
    if (upright >= 0.3) {
      set('posture_confident', clamp(upright, 0, 0.8));
      if (care.makeBed) reasons.push({ label: 'Discipline · bed made, windows open', effect: 'upright, open chest', direction: 'good' });
    }
  }

  // Mood, energy, habits.
  if (m.mood >= 4) {
    set('emo_happy', (m.mood - 3) * 0.35);
    mood = 'happy';
  } else if (m.mood > 0 && m.mood <= 2) {
    set('emo_sad', (3 - m.mood) * 0.5);
    set('mouth_frown', 0.4);
    mood = 'sad';
    reasons.push({ label: `Mood · ${m.mood}/5 today`, effect: 'downcast expression', direction: 'bad' });
  }
  if (m.energy > 0 && m.energy <= 2 && mood !== 'tired') {
    set('emo_tired', Math.max(morphs.emo_tired || 0, 0.3));
    mood = 'tired';
  }
  const habits = data.habits || [];
  const habitLog = data.habitLogs[today] || {};
  const done = habits.filter((h) => isHabitComplete(h, habitLog[h.id])).length;
  const habitRatio = habits.length ? done / habits.length : 1;
  if (habits.length && nowMin >= 18 * 60) {
    if (habitRatio >= 0.8) {
      set('emo_happy', Math.max(morphs.emo_happy || 0, 0.3));
      if (mood === 'neutral') mood = 'happy';
      reasons.push({ label: `Habits · ${done}/${habits.length} done today`, effect: 'a quiet, earned smile', direction: 'good' });
    } else if (habitRatio < 0.4) {
      set('emo_sad', Math.max(morphs.emo_sad || 0, 0.25));
      if (mood === 'neutral') mood = 'sad';
      reasons.push({ label: `Habits · only ${done}/${habits.length} done today`, effect: 'disappointed look', direction: 'bad' });
    }
  }
  // The real clock: a phone clock that is wrong must not fake (or hide) a just-finished session.
  if (training.lastTrainedAt !== null && realNowMs() - training.lastTrainedAt < 90 * 60_000) {
    set('emo_effort', 0.5);
    mood = 'determined';
  } else if ((m.workoutMinutes || 0) >= 20) {
    set('emo_focused', 0.2);
    if (mood === 'neutral') mood = 'determined';
  }
  const streak7 = habits.some((h) => {
    let n = 0;
    for (let i = 1; i <= 7; i++) {
      const k = addDays(today, -i);
      if (isHabitComplete(h, data.habitLogs[k]?.[h.id])) n += 1;
      else break;
    }
    return n >= 7;
  });
  if (streak7) set('emo_focused', Math.max(morphs.emo_focused || 0, 0.15));

  // Opposites never both fire: keep the stronger side.
  if (morphs.emo_happy && morphs.emo_sad) {
    if (morphs.emo_happy >= morphs.emo_sad) delete morphs.emo_sad;
    else delete morphs.emo_happy;
  }
  if (morphs.posture_confident && (morphs.posture_slouch || 0) > 0.2) delete morphs.posture_confident;

  // ---------------- score ----------------
  const proteinGoal = data.settings.proteinGoalGrams || 140;
  const proteinToday = (data.meals || []).filter((x) => x.date === today).reduce((s, x) => s + (x.proteinGrams || 0), 0);
  const parts = {
    training: clamp(0.5 * consistency + 0.5 * clamp(training.volumeTotal / 3000, 0, 1), 0, 1),
    nutrition: clamp(0.5 * clamp(proteinToday / proteinGoal, 0, 1) + 0.5 * (1 - Math.abs(drive)), 0, 1),
    hydration,
    sleep: sleepScore,
    habits: habitRatio,
  };
  const score = Math.round(100 * (0.35 * parts.training + 0.2 * parts.nutrition + 0.15 * parts.hydration + 0.2 * parts.sleep + 0.1 * parts.habits));

  const skin: SkinKey = profile?.posture === 'slouched' && (morphs.condition_exhausted || 0) > 0.6 ? 'Tired' : morphs.condition_exhausted && morphs.condition_exhausted > 0.7 ? 'Tired' : 'Light';
  return { morphs, skin, mood, score, parts, fatLevel: fat, bulk, reasons: reasons.slice(0, 5) };
}

/** The presets the Avatar page can preview (same weights as the reference helper). */
export const AVATAR_PRESETS: Record<string, { label: string; morphs: Record<string, number>; skin?: SkinKey }> = {
  normal: { label: 'Normal', morphs: {} },
  bodybuilder: { label: 'Bodybuilder', morphs: { muscle_bulk: 1.0, muscle_abs: 0.8, posture_confident: 0.6 }, skin: 'Light' },
  pushup_only: { label: 'Push-ups only', morphs: { muscle_upper: 1.0, muscle_abs: 0.3, muscle_arms: 0.8, muscle_chest: 0.9 } },
  squat_only: { label: 'Squats only', morphs: { muscle_lower: 1.0, muscle_thighs: 1.0, muscle_glutes: 0.9, muscle_calves: 0.7 } },
  overweight: { label: 'Overweight', morphs: { body_fat: 0.9, belly_fat: 0.8, love_handles: 0.7, face_fat: 0.6, chest_fat: 0.5 } },
  skinny: { label: 'Skinny', morphs: { weight_loss: 0.8, muscle_loss: 0.8 } },
  neglected: { label: 'Neglected', morphs: { muscle_loss: 0.7, posture_slouch: 0.8, belly_fat: 0.4, face_gaunt: 0.4, emo_tired: 0.5 }, skin: 'Tired' },
  energised: { label: 'Energised', morphs: { posture_confident: 0.8, muscle_bulk: 0.35, emo_happy: 0.5 } },
  dehydrated: { label: 'Dehydrated', morphs: { condition_dehydrated: 0.8, face_gaunt: 0.5 } },
  exhausted: { label: 'Exhausted', morphs: { condition_exhausted: 1.0, posture_slouch: 0.5, eye_bags: 0.7 }, skin: 'Tired' },
};

/** Parses the AI's answer about a full-body photo into a body profile (tolerant, clamped). */
export function parseBodyProfile(raw: unknown, nowIso: string): BodyProfile | null {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const num = (v: unknown, lo: number, hi: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? clamp(n, lo, hi) : undefined;
  };
  const oneOf = <T extends string>(v: unknown, options: readonly T[], fallback: T): T => (options.includes(v as T) ? (v as T) : fallback);
  const belly = num(r.belly, 0, 1);
  const bodyFatPct = num(r.bodyFatPct, 5, 60);
  if (belly === undefined && bodyFatPct === undefined) return null;
  const parts = (r.muscleByPart && typeof r.muscleByPart === 'object' ? r.muscleByPart : {}) as Record<string, unknown>;
  const muscleByPart: Partial<Record<AvatarMusclePart, AvatarMuscleLevel>> = {};
  for (const part of ['chest', 'shoulders', 'arms', 'back', 'core', 'legs'] as const) {
    const level = parts[part];
    if (level === 'low' || level === 'average' || level === 'high' || level === 'very_high') muscleByPart[part] = level;
  }
  return {
    bodyFatPct,
    muscle: oneOf(r.muscle, ['low', 'average', 'high', 'very_high'] as const, 'average'),
    muscleByPart: Object.keys(muscleByPart).length ? muscleByPart : undefined,
    confidence: num(r.confidence, 0, 1),
    build: oneOf(r.build, ['slim', 'average', 'broad'] as const, 'average'),
    belly: belly ?? clamp(((bodyFatPct ?? 20) - 10) / 20, 0, 1),
    posture: oneOf(r.posture, ['slouched', 'neutral', 'upright'] as const, 'neutral'),
    notes: typeof r.notes === 'string' ? r.notes.slice(0, 300) : undefined,
    updatedAt: nowIso,
    source: 'photo',
  };
}
