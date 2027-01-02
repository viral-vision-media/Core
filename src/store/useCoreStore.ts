import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createEmptyData, createSeedData } from '../data/seed';import {
  ActivitySample,
  BedEscapeState,
  BodyMeasurement,
  BookEntry,
  BookPagePhoto,
  AvatarData,
  CoachLogEntry,
  WaterDrink,
  ChallengeState,
  Challenge,
  ChallengeDayStatus,
  CaptureLink,
  DayReview,
  HabitCompletionDetail,
  CoreData,
  Counter,
  CustomAlarm,
  DailyChecklist,
  DailyMetrics,
  DoseStatus,
  AgentMemoryCategory,
  AgentMemoryEntry,
  DayPlanItem,
  ExpenseEntry,
  FastingState,
  PenaltyEntry,
  Reward,
  RewardRequirement,
  Stake,
  StakeVerdict,
  WorkoutPlan,
  WeeklyReview,

  FocusSession,
  Goal,
  Habit,
  HealthBooster,
  JournalEntry,
  MAX_WATER_ML,
  MealEntry,
  MedicationLog,
  Medicine,
  ModuleToggles,
  MusicTrack,
  NightAudit,
  ProofCategory,
  ProofPhoto,
  QuitHabit,
  Reminder,
  ReminderCategory,
  ReminderOutcome,
  RankLogEntry,
  Routine,
  RoutineStep,
  ScheduleEvent,
  SkincareStep,
  Script,
  ShampooTracker,
  Strictness,
  Task,
  TriggerLog,
  UserSettings,
  VoiceName,
  WorkoutLogEntry,
  ScoreSample,
  TrainingSlot,
} from '../types/core';
import { addDays, createId, emptyDailyMetrics, parseHHMMToMinutes, toDateKey } from '../utils/date';
import { pushHistory } from '../utils/counterStats';
import { seedSkincare } from '../utils/skincare';
import { buildChallenge, evaluateChallenge, NewChallengeInput } from '../utils/challengeEngine';
import { captureClock } from '../utils/captures';
import { instantAtWall, now as clockNow, realNowMs, todayKey as clockTodayKey, wall, wallHoursOf, wallOf } from '../utils/clock';
import { DEFAULT_MISSED_GRACE_MIN, habitProgress, isHabitCompleteOn, isReminderDueOn, missedReminders, reminderFrequency } from '../utils/recurrence';
import { calculateDisciplineScore } from '../utils/discipline';
import { dueMilestones } from '../utils/quitEngine';
import { STARTER_DAY_PRESETS, presetToReminder, reminderMatchesPreset } from '../utils/reminderPresets';
import { accentMetaColor, applyAccent } from '../utils/accents';
import { encryptText, isEncryptedBackup } from '../utils/secureBackup';
import { deleteProofImage, saveProofImage } from '../utils/mediaDb';
import { resetAiRouteCache } from '../services/ai';
import { ensurePresetProfile, ensureProfileModelsMigrated, ensureTtsPresets, migrateLegacyGeminiKey } from '../services/aiProfiles';
import { coachVoiceIds, DEFAULT_VOICE_ID } from '../services/voices';
import { playSfx } from '../utils/sfx';
import { compactForStorage, mirrorRead, mirrorWrite } from '../utils/storageMirror';
import { earliestEvidenceDate } from '../utils/timeSince';
import { logDose as logDosePure, normalizeHhmmList } from '../utils/medicines';

// v5.4: every voice of the catalog (services/voices.ts) — Speechify voices first, Gemini as backup.
const VALID_MALE_VOICES = new Set<VoiceName>(coachVoiceIds());

const STORAGE_KEY = 'core_self_improvement_v1';
const DEFAULT_AVATAR_LOOK: AvatarData['look'] = { hair: 'short01', brows: '01', skin: 'Light', eyes: 'Brown' };
/** Snapshot written just before a backup import so the user can undo a bad import. */
export const SAFETY_BACKUP_KEY = 'core_self_improvement_safety_v1';
const SAFETY_BACKUP_AT_KEY = 'core_self_improvement_safety_at_v1';
/** v2: lines older than this are pruned from the AI line cache. */
const AI_LINE_KEEP_DAYS = 3;
const ACTIVITY_KEEP = 2000;
/** v3: the prompt carries at most this many remembered facts. */
export const AGENT_MEMORY_MAX = 60;

export function getSafetyBackup(): { data: CoreData; savedAt: string } | null {
  try {
    const raw = localStorage.getItem(SAFETY_BACKUP_KEY);
    if (!raw) return null;
    const normalized = normalizeCoreData(JSON.parse(raw));
    if (!normalized) return null;
    return { data: normalized, savedAt: localStorage.getItem(SAFETY_BACKUP_AT_KEY) || '' };
  } catch {
    return null;
  }
}

/** v5.5: the legacy single `challenge` (v4) becomes the first entry of the multi-challenge list. */
function migrateChallenges(parsed: Partial<CoreData>): Challenge[] {
  const list: Challenge[] = Array.isArray(parsed.challenges) ? parsed.challenges.filter((c) => c && typeof c.id === 'string' && typeof c.title === 'string') : [];
  const legacy = parsed.challenge;
  if (legacy && legacy.id && !list.some((c) => c.id === legacy.id)) {
    const checkIns = legacy.checkIns || {};
    const log: Record<string, ChallengeDayStatus> = {};
    for (const [d, v] of Object.entries(checkIns)) if (v) log[d] = 'done';
    // Noon of the start day in the user's zone, not the device's.
    const startedAt = instantAtWall(legacy.startDate || toDateKey(), 12 * 60).toISOString();
    list.push({
      id: legacy.id,
      title: legacy.title,
      days: legacy.targetDays || 30,
      category: 'custom',
      mode: 'flexible',
      startDate: legacy.startDate || toDateKey(),
      startedAt,
      rules: legacy.rules || [],
      log,
      resets: legacy.resets || 0,
      bestRun: 0,
      status: 'active',
      createdAt: startedAt,
    });
  }
  return list;
}

/**
 * Accepts any parsed JSON and returns a fully-shaped CoreData with every collection defaulted,
 * clamped and typed. Used for first load, backup import and sample restore so the app can never
 * crash on partial/corrupt data.
 */
export function normalizeCoreData(input: unknown, fallbackName = 'Friend'): CoreData | null {
  const parsed = input as Partial<CoreData> | null;
  if (!parsed || typeof parsed !== 'object' || typeof parsed.settings !== 'object' || !parsed.settings) {
    return null;
  }
  {
    const fallback = createEmptyData((parsed.settings as Partial<UserSettings>).name || fallbackName);
    const rawVoice = parsed.settings.voiceName as string | undefined;
    const knownVoice: VoiceName = VALID_MALE_VOICES.has(rawVoice as VoiceName) ? (rawVoice as VoiceName) : DEFAULT_VOICE_ID;
    // v5.4: the untouched v5.3 default (Charon) moves once to the measured best male voice. A voice the
    // user picked themselves is never changed.
    const migrated =
      !parsed.settings.voicePicked && !parsed.settings.voice54Migrated && rawVoice === 'Charon' ? DEFAULT_VOICE_ID : knownVoice;
    const safeVoice: VoiceName = migrated;
    return {
      ...fallback,
      ...parsed,
      settings: {
        ...fallback.settings,
        ...parsed.settings,
        calorieGoal: parsed.settings.calorieGoal ?? 2200,
        proteinGoalGrams: parsed.settings.proteinGoalGrams ?? 130,
        screenTimeLimitHours: parsed.settings.screenTimeLimitHours ?? 3.5,
        screenTimeAlertEnabled: parsed.settings.screenTimeAlertEnabled ?? true,
        talkativeCoach: parsed.settings.talkativeCoach ?? true,
        // v5: the AI voice is the default. Older installs had the device voice only because it was the default.
        ttsEngine: parsed.settings.ttsEngineChosen && parsed.settings.ttsEngine ? parsed.settings.ttsEngine : 'gemini',
        ttsEngineChosen: Boolean(parsed.settings.ttsEngineChosen),
        localVoiceFallback: parsed.settings.localVoiceFallback === true,
        // ---- v5.4 voice ----
        coachPace: Math.max(0.8, Math.min(1.2, Number(parsed.settings.coachPace) || 1)),
        coachCaptions: parsed.settings.coachCaptions !== false,
        voicePicked: parsed.settings.voicePicked === true,
        voice54Migrated: true,
        voiceInterrupt: parsed.settings.voiceInterrupt === true,
        installedAt: typeof parsed.settings.installedAt === 'string' ? parsed.settings.installedAt : '',
        sfx: parsed.settings.sfx ?? true,
        sfxVolume: typeof parsed.settings.sfxVolume === 'number' ? Math.max(0, Math.min(1, parsed.settings.sfxVolume)) : 0.6,
        localVoiceURI: parsed.settings.localVoiceURI || '',
        localVoiceRate: parsed.settings.localVoiceRate ?? 0.98,
        localVoicePitch: parsed.settings.localVoicePitch ?? 0.9,
        liteMode: parsed.settings.liteMode ?? false,
        dailyBudget: parsed.settings.dailyBudget ?? 25,
        savingsGoal: parsed.settings.savingsGoal ?? 1000,
        savingsCurrent: parsed.settings.savingsCurrent ?? 0,
        readingGoalPages: parsed.settings.readingGoalPages ?? 20,
        skillGoalMinutes: parsed.settings.skillGoalMinutes ?? 45,
        frictionDelaySeconds: parsed.settings.frictionDelaySeconds ?? 30,
        waterGoalMl: Math.min(MAX_WATER_ML, Math.max(500, parsed.settings.waterGoalMl ?? 2500)),
        voiceName: safeVoice,
        // ---- v2 defaults ----
        aiAutoRotate: parsed.settings.aiAutoRotate ?? true,
        aiDailyTokenBudget: Math.max(10_000, Number(parsed.settings.aiDailyTokenBudget) || 150_000),
        aiSmartTokens: parsed.settings.aiSmartTokens ?? true,
        localVoiceVolume: parsed.settings.localVoiceVolume ?? 1,
        localVoiceChunking: parsed.settings.localVoiceChunking ?? true,
        musicVolume: parsed.settings.musicVolume ?? 0.7,
        autoWorkoutMusic: parsed.settings.autoWorkoutMusic ?? true,
        coachDucksMusic: parsed.settings.coachDucksMusic ?? true,
        activityCheckinEnabled: parsed.settings.activityCheckinEnabled ?? true,
        activityCheckinMinutes: parsed.settings.activityCheckinMinutes ?? 90,
        activityCheckinVoice: parsed.settings.activityCheckinVoice ?? true,
        activityCheckinQuietHours: parsed.settings.activityCheckinQuietHours ?? true,
        backgroundCoachEnabled: parsed.settings.backgroundCoachEnabled ?? true,
        nudgeEveryMinutes: parsed.settings.nudgeEveryMinutes ?? 0,
        aiNudgesOnlyWhenCharging: parsed.settings.aiNudgesOnlyWhenCharging ?? false,
        placeMode: parsed.settings.placeMode || 'Home',
        phoneRealityEnabled: parsed.settings.phoneRealityEnabled ?? false,
        phoneRealityPerAppLimits: parsed.settings.phoneRealityPerAppLimits || {},
        // ---- v3 defaults. Data saved before v3 has no schemaVersion → that user already set the
        // app up, so the first-day wizard must not pop up; fresh v3 installs start at version 3.
        schemaVersion: Math.max(3, Number(parsed.settings.schemaVersion) || 0),
        onboarded: parsed.settings.onboarded ?? parsed.settings.schemaVersion === undefined,
        // ---- v5 clock & tracking defaults ----
        clockMode: parsed.settings.clockMode === 'device' ? 'device' : 'auto',
        timeZone: typeof parsed.settings.timeZone === 'string' ? parsed.settings.timeZone : '',
        networkTimeSync: parsed.settings.networkTimeSync ?? true,
        missedGraceMinutes: Math.max(1, Math.min(240, Number(parsed.settings.missedGraceMinutes) || DEFAULT_MISSED_GRACE_MIN)),
        missedTracking: parsed.settings.missedTracking ?? true,
        strictness: isStrictness(parsed.settings.strictness) ? parsed.settings.strictness : 'normal',
        coachInitiative: parsed.settings.coachInitiative ?? true,
        aiPersonalNudges: parsed.settings.aiPersonalNudges ?? true,
        digitalSunset: parsed.settings.digitalSunset ?? true,
        surpriseAudits:
          parsed.settings.surpriseAudits ??
          (parsed.settings.strictness === 'hard' || parsed.settings.strictness === 'extreme'),
        proteinByWeight: parsed.settings.proteinByWeight ?? true,
        waterByHeat: parsed.settings.waterByHeat ?? true,
        haptics: parsed.settings.haptics ?? true,
        pinLockEnabled: parsed.settings.pinLockEnabled ?? false,
        modules: {
          ...fallback.settings.modules,
          ...(parsed.settings.modules || {}),
        },
      },
      habits: Array.isArray(parsed.habits) ? parsed.habits : [],
      habitLogs: parsed.habitLogs && typeof parsed.habitLogs === 'object' ? parsed.habitLogs : {},
      dailyLogs: parsed.dailyLogs && typeof parsed.dailyLogs === 'object' ? parsed.dailyLogs : {},
      counters: Array.isArray(parsed.counters) ? parsed.counters : [],
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
      goals: Array.isArray(parsed.goals) ? parsed.goals : [],
      routines: Array.isArray(parsed.routines) ? parsed.routines : [],
      // v5: an empty list stays empty. Earlier versions re-injected the prebuilt reminders,
      // quit clocks, boosters and wake alarm here, so deleting them never "stuck".
      reminders: Array.isArray(parsed.reminders) ? parsed.reminders.filter((r) => r && typeof r.title === 'string') : [],
      focusSessions: Array.isArray(parsed.focusSessions) ? parsed.focusSessions : [],
      journal: Array.isArray(parsed.journal) ? parsed.journal : [],
      meals: Array.isArray(parsed.meals) ? parsed.meals : [],
      contracts: parsed.contracts && typeof parsed.contracts === 'object' ? parsed.contracts : {},
      nightAudits: Array.isArray(parsed.nightAudits) ? parsed.nightAudits : [],
      triggers: Array.isArray(parsed.triggers) ? parsed.triggers : [],
      proofs: Array.isArray(parsed.proofs) ? parsed.proofs : [],
      expenses: Array.isArray(parsed.expenses) ? parsed.expenses : [],
      measurements: Array.isArray(parsed.measurements) ? parsed.measurements : [],
      challenge: parsed.challenge === undefined ? null : parsed.challenge,
      // ---- v5.5 ----
      challenges: migrateChallenges(parsed),
      dayReviews: parsed.dayReviews && typeof parsed.dayReviews === 'object' ? parsed.dayReviews : {},
      habitDetails: parsed.habitDetails && typeof parsed.habitDetails === 'object' ? parsed.habitDetails : {},
      exerciseOverload:
        parsed.exerciseOverload && typeof parsed.exerciseOverload === 'object'
          ? parsed.exerciseOverload
          : {},
      quitHabits: Array.isArray(parsed.quitHabits) ? parsed.quitHabits.filter((q) => q && typeof q.title === 'string') : [],
      healthBoosters: Array.isArray(parsed.healthBoosters) ? parsed.healthBoosters.filter((b) => b && typeof b.title === 'string') : [],
      boosterLogs:
        parsed.boosterLogs && typeof parsed.boosterLogs === 'object' ? parsed.boosterLogs : {},
      bedEscape:
        parsed.bedEscape && typeof parsed.bedEscape === 'object'
          ? {
              inBedNow: Boolean(parsed.bedEscape.inBedNow),
              lastStatusAt: parsed.bedEscape.lastStatusAt || clockNow().toISOString(),
              escapesToday: parsed.bedEscape.escapesToday || {},
              minutesOutToday: parsed.bedEscape.minutesOutToday || {},
              phoneOutOfBedRule: parsed.bedEscape.phoneOutOfBedRule ?? true,
              noTvInBedRule: parsed.bedEscape.noTvInBedRule ?? true,
              bedEscapeStreak: parsed.bedEscape.bedEscapeStreak || 0,
              lastEscapeDate: parsed.bedEscape.lastEscapeDate || '',
              bedAlertIntervalMin: parsed.bedEscape.bedAlertIntervalMin || 45,
            }
          : createEmptyData().bedEscape,
      shampoo:
        parsed.shampoo && typeof parsed.shampoo === 'object'
          ? {
              washDates: Array.isArray(parsed.shampoo.washDates) ? parsed.shampoo.washDates : [],
              targetEveryDays: Math.max(1, Number(parsed.shampoo.targetEveryDays) || 3),
            }
          : { washDates: [], targetEveryDays: 3 },
      books: Array.isArray(parsed.books) ? parsed.books : [],
      customAlarms: Array.isArray(parsed.customAlarms) ? parsed.customAlarms.filter((a) => a && typeof a.label === 'string' && typeof a.time === 'string') : [],
      workoutLogs: Array.isArray(parsed.workoutLogs) ? parsed.workoutLogs : [],
      // ---- v2 ----
      medicines: Array.isArray(parsed.medicines) ? parsed.medicines.filter((m) => m && typeof m.name === 'string' && Array.isArray(m.times)) : [],
      medicationLogs: parsed.medicationLogs && typeof parsed.medicationLogs === 'object' ? parsed.medicationLogs : {},
      musicTracks: Array.isArray(parsed.musicTracks) ? parsed.musicTracks.filter((t) => t && typeof t.name === 'string') : [],
      scripts: Array.isArray(parsed.scripts) ? parsed.scripts.filter((s) => s && typeof s.title === 'string' && typeof s.text === 'string') : [],
      activitySamples: Array.isArray(parsed.activitySamples) ? parsed.activitySamples.filter((s) => s && typeof s.activity === 'string').slice(0, ACTIVITY_KEEP) : [],
      aiLines: parsed.aiLines && typeof parsed.aiLines === 'object' && parsed.aiLines.days && typeof parsed.aiLines.days === 'object' ? { days: parsed.aiLines.days } : { days: {} },
      appUsage: parsed.appUsage && typeof parsed.appUsage === 'object' ? parsed.appUsage : {},
      // ---- v3 ----
      stakes: Array.isArray(parsed.stakes) ? parsed.stakes.filter((x) => x && typeof x.rule === 'string') : [],
      stakeLogs: parsed.stakeLogs && typeof parsed.stakeLogs === 'object' ? parsed.stakeLogs : {},
      penalties: Array.isArray(parsed.penalties) ? parsed.penalties.filter((x) => x && typeof x.label === 'string') : [],
      rewards: Array.isArray(parsed.rewards) ? parsed.rewards.filter((x) => x && typeof x.title === 'string') : [],
      fasting: { ...createEmptyData().fasting!, ...(parsed.fasting || {}) },
      fastLogs: parsed.fastLogs && typeof parsed.fastLogs === 'object' ? parsed.fastLogs : {},
      workoutPlan: parsed.workoutPlan && typeof parsed.workoutPlan === 'object' ? parsed.workoutPlan : null,
      dayPlans: parsed.dayPlans && typeof parsed.dayPlans === 'object' ? parsed.dayPlans : {},
      agentMemory: Array.isArray(parsed.agentMemory) ? parsed.agentMemory.filter((x) => x && typeof x.fact === 'string').slice(0, AGENT_MEMORY_MAX) : [],
      weeklyReviews: Array.isArray(parsed.weeklyReviews) ? parsed.weeklyReviews.filter((x) => x && typeof x.summary === 'string').slice(0, 52) : [],
      audits: parsed.audits && typeof parsed.audits === 'object' ? parsed.audits : {},
      refill: { notifiedAtStock: { ...(parsed.refill?.notifiedAtStock || {}) } },
      shopping: Array.isArray(parsed.shopping) ? parsed.shopping.filter((x) => typeof x === 'string') : [],
      rankLog: Array.isArray((parsed as { rankLog?: unknown }).rankLog)
        ? ((parsed as { rankLog: unknown[] }).rankLog as unknown[]).filter((e) => e && typeof e === 'object' && typeof (e as { id?: unknown }).id === 'string').slice(-100) as RankLogEntry[]
        : [],
      // ---- v5 ----
      reminderLogs: parsed.reminderLogs && typeof parsed.reminderLogs === 'object' ? parsed.reminderLogs : {},
      scoreSamples: parsed.scoreSamples && typeof parsed.scoreSamples === 'object' ? parsed.scoreSamples : {},
      quitPledges: parsed.quitPledges && typeof parsed.quitPledges === 'object' ? parsed.quitPledges : {},
      quitMilestonesSeen: parsed.quitMilestonesSeen && typeof parsed.quitMilestonesSeen === 'object' ? parsed.quitMilestonesSeen : {},
      // ---- v8 ----
      schedule: Array.isArray(parsed.schedule) ? parsed.schedule.filter((e) => e && typeof e.title === 'string' && typeof e.start === 'string' && typeof e.date === 'string') : [],
      // The skincare routine is seeded for everyone (existing installs too) — it is a default the
      // user can hide or edit, never an empty page.
      skincare: parsed.skincare && typeof parsed.skincare === 'object' && Array.isArray(parsed.skincare.steps) && parsed.skincare.steps.length ? parsed.skincare : seedSkincare(),
      routineNudgeLog: parsed.routineNudgeLog && typeof parsed.routineNudgeLog === 'object' ? parsed.routineNudgeLog : {},
    };
  }
}

function isStrictness(value: unknown): value is Strictness {
  return value === 'relaxed' || value === 'normal' || value === 'hard' || value === 'extreme';
}

/** Strict shape check so a random JSON file can never be imported as a backup. */
export function looksLikeCoreBackup(input: unknown): input is Partial<CoreData> {
  const candidate = input as Partial<CoreData> | null;
  return (
    !!candidate &&
    typeof candidate === 'object' &&
    typeof candidate.settings === 'object' &&
    candidate.settings !== null &&
    typeof (candidate.settings as Partial<UserSettings>).name === 'string' &&
    Array.isArray(candidate.habits) &&
    (candidate.dailyLogs === undefined || typeof candidate.dailyLogs === 'object')
  );
}

/**
 * First install (v5): a completely EMPTY workspace — no habits, reminders, quit clocks, boosters,
 * training slots or alarms the user never asked for. Templates live in the Reminders / Habits pages
 * as one-tap additions. Demo data is only ever loaded when the user explicitly asks for it.
 */
function loadInitialData(): CoreData {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return normalizeCoreData(createEmptyData()) || createEmptyData();
    const normalized = normalizeCoreData(JSON.parse(raw));
    return normalized || normalizeCoreData(createEmptyData()) || createEmptyData();
  } catch {
    return createEmptyData();
  }
}

export function useCoreStore() {
  const [data, setData] = useState<CoreData>(loadInitialData);
  const dataRef = useRef(data);
  dataRef.current = data;

  // Persist to localStorage (debounced 250ms — the screen-time meter ticks every minute and
  // the whole JSON must not be serialised on every keystroke). Flushed immediately on page hide.
  useEffect(() => {
    const write = () => {
      const json = JSON.stringify(dataRef.current);
      try {
        localStorage.setItem(STORAGE_KEY, json);
      } catch {
        // v5: over the localStorage quota → drop rebuildable/cache fields and retry, never lose the user's logs.
        try {
          localStorage.setItem(STORAGE_KEY, compactForStorage(dataRef.current));
        } catch {
          // Mirror below still holds the full data
        }
      }
      // Mirror every save to IndexedDB (more room, survives storage clears).
      void mirrorWrite(json);
    };
    const timer = window.setTimeout(write, 250);
    const onHide = () => {
      window.clearTimeout(timer);
      write();
    };
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [data]);

  // v5: if localStorage was wiped (storage pressure, cleared browser data) restore the IndexedDB mirror once.
  useEffect(() => {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(STORAGE_KEY);
      if (raw) JSON.parse(raw);
    } catch {
      raw = null;
    }
    if (raw) return;
    let cancelled = false;
    void mirrorRead().then((json) => {
      if (cancelled || !json) return;
      try {
        const restored = normalizeCoreData(JSON.parse(json));
        if (!restored) return;
        // Only restore when the mirror holds more than the empty workspace we just created.
        const fresh = dataRef.current;
        const richer = (restored.habits?.length || 0) + (restored.reminders?.length || 0) + Object.keys(restored.habitLogs || {}).length > (fresh.habits?.length || 0) + (fresh.reminders?.length || 0) + Object.keys(fresh.habitLogs || {}).length;
        if (richer) {
          setData((prev) => ({ ...restored, settings: { ...restored.settings, onboarded: prev.settings.onboarded ?? restored.settings.onboarded } }));
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(restored));
          } catch {
            // Mirror keeps it
          }
        }
      } catch {
        // Corrupt mirror — ignore
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // v5.3: backfill the install date once — existing users get their earliest recorded day, not "today".
  useEffect(() => {
    if (data.settings.installedAt) return;
    const evidence = earliestEvidenceDate({
      habitLogs: data.habitLogs,
      dailyLogs: data.dailyLogs,
      journal: data.journal,
      reminders: data.reminders,
      quitHabits: data.quitHabits,
      customAlarms: data.customAlarms,
      focusSessions: data.focusSessions,
    });
    setData((prev) => ({ ...prev, settings: { ...prev.settings, installedAt: evidence || clockNow().toISOString() } }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // v2: the v1 single Gemini key becomes a Gemini profile once (the gateway only reads profiles).
  // v6: this is also the hook that brings an existing install up to the current release defaults —
  // model ids the release replaced (ensureProfileModelsMigrated, respects customised ids), the
  // built-in Gemini key and the built-in coach voice (both re-apply only when their key set
  // changed and the user has not removed them). The TTS engine and coach voice defaults are applied
  // by normalizeCoreData unless the user chose their own (ttsEngineChosen / voicePicked).
  useEffect(() => {
    if (data.settings.aiProfilesMigrated) return;
    migrateLegacyGeminiKey(data.settings.geminiApiKey);
    ensureProfileModelsMigrated();
    // v5: a built-in key so the AI works on first launch (only when the user has no key of their own).
    ensurePresetProfile();
    // v5.4: the built-in coach voice (Speechify) — voice-only profiles, added once per key set.
    ensureTtsPresets();
    resetAiRouteCache();
    setData((prev) => ({ ...prev, settings: { ...prev.settings, aiProfilesMigrated: true } }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync theme and lite-mode classes on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (data.settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    root.classList.toggle('lite-mode', Boolean(data.settings.liteMode));
    applyAccent(root, data.settings.accent);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', data.settings.theme === 'dark' ? '#0B0F14' : accentMetaColor(data.settings.accent));
    }
  }, [data.settings.theme, data.settings.liteMode, data.settings.accent]);

  // Auto-reset routine checkboxes on a new calendar day
  useEffect(() => {
    const today = toDateKey();
    setData((prev) => {
      const needsReset = prev.routines.some((r) => r.lastResetDate !== today);
      if (!needsReset) return prev;
      return {
        ...prev,
        routines: prev.routines.map((r) =>
          r.lastResetDate === today
            ? r
            : {
                ...r,
                lastResetDate: today,
                steps: r.steps.map((s) => ({ ...s, done: false })),
              }
        ),
      };
    });
  }, []);

  const updateSettings = useCallback((patch: Partial<UserSettings>) => {
    if (patch.geminiApiKey !== undefined) {
      // Transport (server vs direct) depends on whether a key exists — re-evaluate on next call.
      resetAiRouteCache();
    }
    setData((prev) => {
      const nextSettings = { ...prev.settings, ...patch };
      if (patch.waterGoalMl !== undefined) {
        nextSettings.waterGoalMl = Math.min(MAX_WATER_ML, Math.max(500, patch.waterGoalMl));
      }
      if (patch.geminiApiKey !== undefined) {
        nextSettings.geminiApiKey = String(patch.geminiApiKey || '').trim();
      }
      return {
        ...prev,
        settings: nextSettings,
      };
    });
  }, []);

  const toggleModule = useCallback((key: keyof ModuleToggles) => {
    setData((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        modules: {
          ...prev.settings.modules,
          [key]: !prev.settings.modules[key],
        },
      },
    }));
  }, []);

  const toggleTheme = useCallback(() => {
    setData((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        theme: prev.settings.theme === 'dark' ? 'light' : 'dark',
      },
    }));
  }, []);

  // Habits
  const addHabit = useCallback((habit: Omit<Habit, 'id' | 'createdAt'>) => {
    const next: Habit = {
      ...habit,
      id: createId('hab'),
      createdAt: toDateKey(),
    };
    setData((prev) => ({ ...prev, habits: [...prev.habits, next] }));
  }, []);

  const deleteHabit = useCallback((id: string) => {
    setData((prev) => ({
      ...prev,
      habits: prev.habits.filter((h) => h.id !== id),
    }));
  }, []);

  const setHabitValue = useCallback((dateKey: string, habitId: string, value: number) => {
    setData((prev) => ({
      ...prev,
      habitLogs: {
        ...prev.habitLogs,
        [dateKey]: {
          ...(prev.habitLogs[dateKey] || {}),
          [habitId]: Math.max(0, value),
        },
      },
    }));
  }, []);

  const toggleHabit = useCallback((dateKey: string, habit: Habit) => {
    setData((prev) => {
      const current = prev.habitLogs[dateKey]?.[habit.id] || 0;
      const done = habit.type === 'boolean' ? current >= 1 : current >= habit.target;
      if (!(prev.settings.sfx === false)) playSfx(done ? 'tick' : 'success');
      const nextVal = done ? 0 : habit.type === 'boolean' ? 1 : habit.target;
      return {
        ...prev,
        habitLogs: {
          ...prev.habitLogs,
          [dateKey]: {
            ...(prev.habitLogs[dateKey] || {}),
            [habit.id]: nextVal,
          },
        },
      };
    });
  }, []);

  // Daily Metrics
  const updateDailyMetrics = useCallback((dateKey: string, patch: Partial<DailyMetrics>) => {
    setData((prev) => {
      const current = prev.dailyLogs[dateKey] || emptyDailyMetrics();
      const safePatch =
        patch.waterMl !== undefined
          ? { ...patch, waterMl: Math.min(MAX_WATER_ML, Math.max(0, patch.waterMl)) }
          : patch;
      return {
        ...prev,
        dailyLogs: {
          ...prev.dailyLogs,
          [dateKey]: { ...current, ...safePatch },
        },
      };
    });
  }, []);

  // Hard 6L (6000 ml) safety lock on water intake
  const addWater = useCallback((dateKey: string, amountMl: number, atIso?: string) => {
    playSfx('water');
    // v5.2: reaching the day's water goal gets its own fanfare
    {
      const before = dataRef.current.dailyLogs[dateKey]?.waterMl || 0;
      const goal = dataRef.current.settings.waterGoalMl || 2500;
      if (before < goal && before + amountMl >= goal) playSfx('streak');
    }
    setData((prev) => {
      const current = prev.dailyLogs[dateKey] || emptyDailyMetrics();
      const amount = Math.max(0, Math.round(amountMl));
      const nextWater = Math.min(MAX_WATER_ML, Math.max(0, current.waterMl + amount));
      // v9: every drink keeps its time, so the coach learns WHEN the user drinks and can
      // schedule the next reminder into the real gap instead of a fixed interval.
      const parsedAt = atIso ? new Date(atIso) : null;
      const drink: WaterDrink = { at: parsedAt && !Number.isNaN(parsedAt.getTime()) ? parsedAt.toISOString() : clockNow().toISOString(), ml: amount };
      const dayLog = [...(prev.waterLog?.[dateKey] || [])];
      const last = dayLog[dayLog.length - 1];
      // Taps within the same minute merge into one drink (quick +250 +250 = one 500 ml drink).
      if (last && Math.abs(new Date(last.at).getTime() - new Date(drink.at).getTime()) < 60_000) {
        dayLog[dayLog.length - 1] = { ...last, ml: last.ml + amount };
      } else {
        dayLog.push(drink);
        dayLog.sort((x, y) => x.at.localeCompare(y.at));
      }
      return {
        ...prev,
        dailyLogs: {
          ...prev.dailyLogs,
          [dateKey]: { ...current, waterMl: nextWater, waterLog: dayLog },
        },
        waterLog: { ...(prev.waterLog || {}), [dateKey]: dayLog },
      };
    });
  }, []);

  /** v9: reset a day's water (total and drink timeline). */
  const resetWater = useCallback((dateKey: string) => {
    setData((prev) => {
      const current = prev.dailyLogs[dateKey] || emptyDailyMetrics();
      const waterLog = { ...(prev.waterLog || {}) };
      delete waterLog[dateKey];
      return { ...prev, dailyLogs: { ...prev.dailyLogs, [dateKey]: { ...current, waterMl: 0, waterLog: [] } }, waterLog };
    });
  }, []);

  /** v9: remove one drink from the log (swipe-to-undo on the water timeline). */
  const removeWaterDrink = useCallback((dateKey: string, at: string) => {
    setData((prev) => {
      const dayLog = (prev.waterLog?.[dateKey] || []).filter((d) => d.at !== at);
      const removed = (prev.waterLog?.[dateKey] || []).find((d) => d.at === at);
      const current = prev.dailyLogs[dateKey] || emptyDailyMetrics();
      return {
        ...prev,
        dailyLogs: {
          ...prev.dailyLogs,
          [dateKey]: { ...current, waterMl: Math.max(0, current.waterMl - (removed?.ml || 0)), waterLog: dayLog },
        },
        waterLog: { ...(prev.waterLog || {}), [dateKey]: dayLog },
      };
    });
  }, []);

  // Counters
  const addCounter = useCallback((counter: Omit<Counter, 'id' | 'updatedAt' | 'startedAt'>) => {
    const now = clockNow().toISOString();
    const next: Counter = {
      ...counter,
      id: createId('cnt'),
      startedAt: now,
      updatedAt: now,
      // v8: the baseline entry records the value BEFORE the first change, so "+N today" is exact.
      history: [{ at: now, value: 0 }],
      best: 0,
    };
    setData((prev) => ({ ...prev, counters: [next, ...prev.counters] }));
  }, []);

  const stepCounter = useCallback((id: string, delta: number) => {
    const now = clockNow().toISOString();
    setData((prev) => ({
      ...prev,
      counters: prev.counters.map((c) => {
        if (c.id !== id) return c;
        const value = Math.max(0, c.value + delta);
        const history = pushHistory(c.history && c.history.length ? c.history : [{ at: c.updatedAt || now, value: c.value }], value, now);
        return { ...c, value, updatedAt: now, history, best: Math.max(c.best || 0, value) };
      }),
    }));
  }, []);

  const resetCounter = useCallback((id: string) => {
    const now = clockNow().toISOString();
    setData((prev) => ({
      ...prev,
      counters: prev.counters.map((c) =>
        c.id === id
          ? { ...c, value: 0, startedAt: now, updatedAt: now, history: pushHistory(c.history, 0, now) }
          : c
      ),
    }));
  }, []);

  const deleteCounter = useCallback((id: string) => {
    setData((prev) => ({
      ...prev,
      counters: prev.counters.filter((c) => c.id !== id),
    }));
  }, []);

  // Tasks
  const addTask = useCallback((task: Omit<Task, 'id' | 'completed'>) => {
    const next: Task = {
      ...task,
      id: createId('tsk'),
      completed: false,
    };
    setData((prev) => ({ ...prev, tasks: [next, ...prev.tasks] }));
  }, []);

  const toggleTask = useCallback((id: string) => {
    const wasDone = dataRef.current.tasks.find((t) => t.id === id)?.completed;
    playSfx(wasDone ? 'tick' : 'success');
    setData((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) =>
        t.id === id
          ? {
              ...t,
              completed: !t.completed,
              completedAt: !t.completed ? clockNow().toISOString() : undefined,
            }
          : t
      ),
    }));
  }, []);

  const deleteTask = useCallback((id: string) => {
    setData((prev) => ({ ...prev, tasks: prev.tasks.filter((t) => t.id !== id) }));
  }, []);

  // Goals
  /** v5: every goal remembers when it was created, so the card can show its age and pace. */
  const addGoal = useCallback((goal: Omit<Goal, 'id'>) => {
    const next: Goal = { ...goal, id: createId('goal'), createdAt: clockNow().toISOString() };
    setData((prev) => ({ ...prev, goals: [next, ...prev.goals] }));
  }, []);

  const updateGoalProgress = useCallback((id: string, current: number) => {
    setData((prev) => ({
      ...prev,
      goals: prev.goals.map((g) =>
        g.id === id ? { ...g, current: Math.max(0, Math.min(g.target, current)) } : g
      ),
    }));
  }, []);

  const toggleMilestone = useCallback((goalId: string, milestoneId: string) => {
    playSfx('goal');
    setData((prev) => ({
      ...prev,
      goals: prev.goals.map((g) => {
        if (g.id !== goalId) return g;
        return {
          ...g,
          milestones: g.milestones.map((m) =>
            m.id === milestoneId ? { ...m, done: !m.done } : m
          ),
        };
      }),
    }));
  }, []);

  const addMilestone = useCallback((goalId: string, title: string) => {
    setData((prev) => ({
      ...prev,
      goals: prev.goals.map((g) =>
        g.id === goalId
          ? {
              ...g,
              milestones: [...g.milestones, { id: createId('ms'), title, done: false }],
            }
          : g
      ),
    }));
  }, []);

  const deleteGoal = useCallback((id: string) => {
    setData((prev) => ({ ...prev, goals: prev.goals.filter((g) => g.id !== id) }));
  }, []);

  // Routines
  const toggleRoutineStep = useCallback((routineId: string, stepId: string) => {
    playSfx('pop');
    setData((prev) => ({
      ...prev,
      routines: prev.routines.map((r) => {
        if (r.id !== routineId) return r;
        const steps = r.steps.map((s) => (s.id === stepId ? { ...s, done: !s.done } : s));
        // v5: count a completion the moment the last open step is ticked (not when unticking).
        const wasComplete = r.steps.length > 0 && r.steps.every((s) => s.done);
        const isComplete = steps.length > 0 && steps.every((s) => s.done);
        return { ...r, steps, completions: (r.completions || 0) + (!wasComplete && isComplete ? 1 : 0) };
      }),
    }));
  }, []);

  const resetRoutine = useCallback((routineId: string) => {
    setData((prev) => ({
      ...prev,
      routines: prev.routines.map((r) =>
        r.id === routineId
          ? { ...r, lastResetDate: toDateKey(), steps: r.steps.map((s) => ({ ...s, done: false })) }
          : r
      ),
    }));
  }, []);

  const addRoutineStep = useCallback((routineId: string, title: string, minutes: number) => {
    setData((prev) => ({
      ...prev,
      routines: prev.routines.map((r) =>
        r.id === routineId
          ? {
              ...r,
              steps: [...r.steps, { id: createId('st'), title, minutes: Math.max(1, minutes), done: false }],
            }
          : r
      ),
    }));
  }, []);

  const deleteRoutineStep = useCallback((routineId: string, stepId: string) => {
    setData((prev) => ({
      ...prev,
      routines: prev.routines.map((r) =>
        r.id === routineId ? { ...r, steps: r.steps.filter((s) => s.id !== stepId) } : r
      ),
    }));
  }, []);

  const addRoutine = useCallback((routine: Omit<Routine, 'id' | 'lastResetDate'>) => {
    const next: Routine = { ...routine, id: createId('rtn'), lastResetDate: clockTodayKey(), createdAt: clockNow().toISOString(), completions: 0 };
    setData((prev) => ({ ...prev, routines: [...prev.routines, next] }));
  }, []);

  // ---- v8: the routine clock ----
  /** v8: edit a routine (title, anchor, start time, weekdays, timed / coach flags). */
  const updateRoutine = useCallback((routineId: string, patch: Partial<Routine>) => {
    setData((prev) => ({ ...prev, routines: prev.routines.map((r) => (r.id === routineId ? { ...r, ...patch, id: routineId } : r)) }));
  }, []);

  /** v8: edit one step (title, minutes, explicit offset, picture). */
  const updateRoutineStep = useCallback((routineId: string, stepId: string, patch: Partial<RoutineStep>) => {
    setData((prev) => ({
      ...prev,
      routines: prev.routines.map((r) => (r.id === routineId ? { ...r, steps: r.steps.map((s) => (s.id === stepId ? { ...s, ...patch, id: stepId } : s)) } : r)),
    }));
  }, []);

  /** v8: move a step to another position (drag-and-drop on the timeline). */
  const reorderRoutineStep = useCallback((routineId: string, fromIndex: number, toIndex: number) => {
    setData((prev) => ({
      ...prev,
      routines: prev.routines.map((r) => {
        if (r.id !== routineId) return r;
        const steps = [...r.steps];
        const [moved] = steps.splice(fromIndex, 1);
        if (!moved) return r;
        steps.splice(Math.max(0, Math.min(steps.length, toIndex)), 0, moved);
        // A reordered list is sequential again: explicit offsets would scramble the new order.
        return { ...r, steps: steps.map(({ offsetMinutes: _omit, ...s }) => s as RoutineStep) };
      }),
    }));
  }, []);

  /** v8: the routine was completed start to finish (the "completions" counter on the timeline). */
  const resetAllRoutines = useCallback(() => {
    setData((prev) => ({ ...prev, routines: prev.routines.map((r) => ({ ...r, lastResetDate: clockTodayKey(), steps: r.steps.map((s) => ({ ...s, done: false })) })) }));
  }, []);

  /** v8: remember that the coach opened the forcing check-in for a step today (once per step per day). */
  const logRoutineNudge = useCallback((dateKey: string, routineId: string, stepId: string) => {
    setData((prev) => ({ ...prev, routineNudgeLog: { ...(prev.routineNudgeLog || {}), [`${dateKey}:${routineId}:${stepId}`]: clockNow().toISOString() } }));
  }, []);

  // ---- v8: the smart schedule ----
  const addScheduleEvent = useCallback((event: Omit<ScheduleEvent, 'id' | 'createdAt'> & { id?: string }) => {
    const next: ScheduleEvent = { ...event, id: event.id || createId('evt'), createdAt: clockNow().toISOString() };
    setData((prev) => ({ ...prev, schedule: [next, ...(prev.schedule || [])] }));
    return next.id;
  }, []);

  const updateScheduleEvent = useCallback((id: string, patch: Partial<ScheduleEvent>) => {
    setData((prev) => ({ ...prev, schedule: (prev.schedule || []).map((e) => (e.id === id ? { ...e, ...patch, id } : e)) }));
  }, []);

  const deleteScheduleEvent = useCallback((id: string) => {
    setData((prev) => {
      const gone = (prev.schedule || []).find((e) => e.id === id);
      const reminders = gone?.reminderId ? prev.reminders.filter((r) => r.id !== gone.reminderId) : prev.reminders;
      return { ...prev, schedule: (prev.schedule || []).filter((e) => e.id !== id), reminders };
    });
  }, []);

  /** v8: mark an event done / undone for one day. */
  const toggleScheduleDone = useCallback((id: string, dateKey: string = clockTodayKey()) => {
    playSfx('complete');
    setData((prev) => ({
      ...prev,
      schedule: (prev.schedule || []).map((e) => {
        if (e.id !== id) return e;
        const dates = { ...(e.doneDates || {}) };
        if (dates[dateKey]) delete dates[dateKey];
        else dates[dateKey] = clockNow().toISOString();
        return { ...e, doneDates: dates };
      }),
    }));
  }, []);

  /** v8: apply the moves the planner / the coach calculated (each move keeps its original time). */
  const applyScheduleMoves = useCallback((moves: Array<{ id: string; start: string; end?: string; reason?: string }>) => {
    setData((prev) => ({
      ...prev,
      schedule: (prev.schedule || []).map((e) => {
        const move = moves.find((m) => m.id === e.id);
        if (!move) return e;
        const duration = e.end ? Math.max(5, parseHHMMToMinutes(e.end, 0) - parseHHMMToMinutes(e.start, 0)) : 0;
        const startMin = parseHHMMToMinutes(move.start, 0);
        const end = move.end || (duration ? `${String(Math.floor((startMin + duration) / 60)).padStart(2, '0')}:${String((startMin + duration) % 60).padStart(2, '0')}` : e.end);
        return { ...e, start: move.start, end, movedFrom: { start: e.start, date: e.date } };
      }),
    }));
  }, []);

  // ---- v8: skincare ----
  const toggleSkincareStep = useCallback((stepId: string, dateKey: string = clockTodayKey()) => {
    playSfx('pop');
    setData((prev) => {
      const state = prev.skincare || seedSkincare();
      const day = { ...(state.logs?.[dateKey] || {}) };
      if (day[stepId]) delete day[stepId];
      else day[stepId] = clockNow().toISOString();
      return { ...prev, skincare: { ...state, logs: { ...(state.logs || {}), [dateKey]: day } } };
    });
  }, []);

  const addSkincareStep = useCallback((step: Omit<SkincareStep, 'id'>) => {
    setData((prev) => {
      const state = prev.skincare || seedSkincare();
      return { ...prev, skincare: { ...state, steps: [...state.steps, { ...step, id: createId('sk') }] } };
    });
  }, []);

  const updateSkincareStep = useCallback((stepId: string, patch: Partial<SkincareStep>) => {
    setData((prev) => {
      const state = prev.skincare || seedSkincare();
      return { ...prev, skincare: { ...state, steps: state.steps.map((s) => (s.id === stepId ? { ...s, ...patch, id: stepId } : s)) } };
    });
  }, []);

  const deleteSkincareStep = useCallback((stepId: string) => {
    setData((prev) => {
      const state = prev.skincare || seedSkincare();
      // Built-in steps are hidden instead of deleted so "reset" can bring them back.
      const step = state.steps.find((s) => s.id === stepId);
      const steps = step?.builtin ? state.steps.map((s) => (s.id === stepId ? { ...s, hidden: true } : s)) : state.steps.filter((s) => s.id !== stepId);
      return { ...prev, skincare: { ...state, steps } };
    });
  }, []);

  /** Bring back every hidden built-in step. */
  const resetSkincareSteps = useCallback(() => {
    setData((prev) => {
      const state = prev.skincare || seedSkincare();
      return { ...prev, skincare: { ...state, steps: state.steps.map((s) => (s.hidden ? { ...s, hidden: false } : s)) } };
    });
  }, []);

  // Focus Sessions
  const logFocusSession = useCallback((session: Omit<FocusSession, 'id' | 'completedAt'>) => {
    playSfx(session.mode === 'Focus' || session.mode === 'Deep' ? 'levelUp' : 'tick');
    const next: FocusSession = {
      ...session,
      id: createId('fc'),
      completedAt: clockNow().toISOString(),
    };
    setData((prev) => {
      const current = prev.dailyLogs[session.date] || emptyDailyMetrics();
      const addedMinutes =
        session.mode === 'Focus' || session.mode === 'Deep' ? session.minutes : 0;
      return {
        ...prev,
        focusSessions: [next, ...prev.focusSessions],
        dailyLogs: {
          ...prev.dailyLogs,
          [session.date]: {
            ...current,
            focusMinutes: current.focusMinutes + addedMinutes,
          },
        },
      };
    });
  }, []);

  // Journal
  const addJournalEntry = useCallback((entry: Omit<JournalEntry, 'id' | 'createdAt'>) => {
    playSfx('success');
    const next: JournalEntry = {
      ...entry,
      id: createId('jr'),
      createdAt: clockNow().toISOString(),
    };
    setData((prev) => ({ ...prev, journal: [next, ...prev.journal] }));
  }, []);

  const deleteJournalEntry = useCallback((id: string) => {
    setData((prev) => ({ ...prev, journal: prev.journal.filter((j) => j.id !== id) }));
  }, []);

  // Meals & Daily Care Checklist
  const addMeal = useCallback((meal: Omit<MealEntry, 'id'>) => {
    playSfx('complete');
    const next: MealEntry = { ...meal, id: createId('ml') };
    setData((prev) => ({ ...prev, meals: [next, ...prev.meals] }));
  }, []);

  const deleteMeal = useCallback((id: string) => {
    setData((prev) => ({ ...prev, meals: prev.meals.filter((m) => m.id !== id) }));
  }, []);

  const toggleCareCheck = useCallback(
    (dateKey: string, field: keyof DailyChecklist, value?: boolean) => {
      setData((prev) => {
        const current = prev.dailyLogs[dateKey] || emptyDailyMetrics();
        const prevChecklist = current.dailyChecklist || {};
        const nextVal = value !== undefined ? value : !prevChecklist[field];
        return {
          ...prev,
          dailyLogs: {
            ...prev.dailyLogs,
            [dateKey]: {
              ...current,
              dailyChecklist: {
                ...prevChecklist,
                [field]: nextVal,
              },
            },
          },
        };
      });
    },
    []
  );

  const addScreenTimeMinutes = useCallback((dateKey: string, minutes: number) => {
    setData((prev) => {
      const current = prev.dailyLogs[dateKey] || emptyDailyMetrics();
      const nextHours = Math.round((current.screenTimeHours + minutes / 60) * 100) / 100;
      return {
        ...prev,
        dailyLogs: {
          ...prev.dailyLogs,
          [dateKey]: {
            ...current,
            screenTimeHours: Math.max(0, nextHours),
          },
        },
      };
    });
  }, []);

  // Backup / Reset
  const exportData = useCallback(() => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `core-backup-${toDateKey()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [data]);

  const importData = useCallback(
    (jsonText: string): { ok: boolean; error?: string; encrypted?: boolean } => {
      try {
        let parsed: unknown;
        try {
          parsed = JSON.parse(jsonText);
        } catch {
          return { ok: false, error: 'Could not read that JSON file. Make sure it is an unedited Core backup.' };
        }
        if (isEncryptedBackup(parsed)) {
          return { ok: false, encrypted: true, error: 'This backup is encrypted — type its passphrase.' };
        }
        // Reject anything that is not clearly a Core backup (strict check before normalising).
        if (!looksLikeCoreBackup(parsed)) {
          return { ok: false, error: 'That file does not look like a valid Core backup.' };
        }
        const normalized = normalizeCoreData(parsed, data.settings.name);
        if (!normalized) {
          return { ok: false, error: 'That file does not look like a valid Core backup.' };
        }
        // Safety net: keep the previous data so a bad import can be undone.
        try {
          localStorage.setItem(SAFETY_BACKUP_KEY, JSON.stringify(data));
          localStorage.setItem(SAFETY_BACKUP_AT_KEY, clockNow().toISOString());
        } catch {
          // Ignore — best effort.
        }
        setData(normalized);
        return { ok: true };
      } catch {
        return { ok: false, error: 'Could not import that backup. Your current data was not changed.' };
      }
    },
    [data]
  );

  /** v4: AES-GCM encrypted export (.corelock) — for backups that leave the device. */
  const exportEncrypted = useCallback(
    async (passphrase: string): Promise<{ ok: boolean; error?: string }> => {
      try {
        const bundle = await encryptText(JSON.stringify(data), passphrase);
        const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `core-backup-${toDateKey()}.corelock`;
        a.click();
        URL.revokeObjectURL(url);
        return { ok: true };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : 'Could not encrypt the backup.' };
      }
    },
    [data],
  );

  const appendRankLog = useCallback((ids: string[]) => {
    if (!ids.length) return;
    const at = clockNow().toISOString();
    setData((prev) => ({ ...prev, rankLog: [...(prev.rankLog || []), ...ids.map((id) => ({ id, at }))] }));
  }, []);

  const clearAiLines = useCallback(() => setData((prev) => ({ ...prev, aiLines: { days: {} } })), []);

  const resetToEmpty = useCallback(() => {
    setData((prev) => ({
      ...createEmptyData(prev.settings.name),
      settings: {
        ...createEmptyData(prev.settings.name).settings,
        theme: prev.settings.theme,
      },
    }));
  }, []);

  // ---- v5: intraday snapshots (candlestick chart + live stats) ----
  /** Minimum gap between two automatic samples of the same day. */
  const SCORE_SAMPLE_GAP_MIN = 15;
  const SCORE_SAMPLE_KEEP_DAYS = 120;

  /**
   * Writes one snapshot of the day (score, water, focus, workout, habits, reminder adherence).
   * Called on a timer while the app is open and right after meaningful actions. Pass `force` to
   * ignore the minimum gap (e.g. just before the day is closed).
   */
  const recordScoreSample = useCallback((force = false, dateKey: string = clockTodayKey()) => {
    const d = dataRef.current;
    const w = wall();
    const m = w.getHours() * 60 + w.getMinutes();
    const existing = d.scoreSamples?.[dateKey] || [];
    if (!force && existing.length && m - existing[existing.length - 1].m < SCORE_SAMPLE_GAP_MIN) return;
    const day = d.dailyLogs[dateKey];
    const habits = d.habits || [];
    const doneShare = habits.length ? habits.filter((h) => isHabitCompleteOn(h, d.habitLogs, dateKey)).length / habits.length : 1;
    const dueToday = d.reminders.filter((r) => r.enabled && r.intervalMinutes <= 0 && isReminderDueOn(r, dateKey) && r.time <= `${String(w.getHours()).padStart(2, '0')}:${String(w.getMinutes()).padStart(2, '0')}`);
    const outcomes = d.reminderLogs?.[dateKey] || {};
    const judged = dueToday.filter((r) => outcomes[r.id]);
    const remShare = judged.length ? judged.filter((r) => outcomes[r.id].status === 'done').length / judged.length : 1;
    const sample: ScoreSample = {
      m,
      s: calculateDisciplineScore(d, dateKey).score,
      water: day?.waterMl || 0,
      focus: day?.focusMinutes || 0,
      workout: day?.workoutMinutes || 0,
      habits: doneShare,
      reminders: remShare,
    };
    setData((prev) => {
      const list = [...(prev.scoreSamples?.[dateKey] || []), sample];
      const pruned: typeof prev.scoreSamples = {};
      const cutoff = addDays(dateKey, -SCORE_SAMPLE_KEEP_DAYS);
      for (const [key, samples] of Object.entries(prev.scoreSamples || {})) if (key >= cutoff) pruned[key] = samples;
      pruned[dateKey] = list.slice(-96);
      return { ...prev, scoreSamples: pruned };
    });
  }, []);

  /** v5: the user solved an alarm (the lock modal was completed). `id` is empty for the primary wake alarm. */
  const recordAlarmSolved = useCallback((id?: string) => {
    if (!id) return;
    setData((prev) => ({
      ...prev,
      customAlarms: (prev.customAlarms || []).map((a) => (a.id === id ? { ...a, solvedCount: (a.solvedCount || 0) + 1 } : a)),
    }));
  }, []);

  /** v5: a custom alarm rang but was not solved within the catch-up window. */
  const recordAlarmMissed = useCallback((id: string) => {
    setData((prev) => ({
      ...prev,
      customAlarms: (prev.customAlarms || []).map((a) => (a.id === id ? { ...a, missedCount: (a.missedCount || 0) + 1 } : a)),
    }));
  }, []);

  /** v5: add a training slot with its creation date. */
  const addTrainingSlot = useCallback((slot: Omit<TrainingSlot, 'id' | 'createdAt'>) => {
    const next: TrainingSlot = { ...slot, id: createId('ts'), createdAt: clockNow().toISOString() };
    setData((prev) => ({ ...prev, settings: { ...prev.settings, trainingSchedule: [...(prev.settings.trainingSchedule || []), next] } }));
  }, []);

  /**
   * v5 upgrade helper: removes the prebuilt items earlier versions auto-loaded (identified by the
   * fixed ids the seed data uses — user-created items have random ids and are never touched).
   * Returns how many items were removed, per collection.
   */
  const removePrebuiltItems = useCallback(() => {
    const seed = createSeedData();
    const ids = new Set<string>();
    const collect = (value: unknown) => {
      if (Array.isArray(value)) value.forEach(collect);
      else if (value && typeof value === 'object') {
        const v = value as { id?: unknown };
        if (typeof v.id === 'string') ids.add(v.id);
        Object.values(v).forEach(collect);
      }
    };
    collect(seed.habits); collect(seed.reminders); collect(seed.quitHabits); collect(seed.healthBoosters); collect(seed.customAlarms); collect(seed.tasks); collect(seed.routines); collect(seed.goals);
    const count = { habits: 0, reminders: 0, quitHabits: 0, healthBoosters: 0, customAlarms: 0, tasks: 0, routines: 0, goals: 0, trainingSlots: 0 };
    setData((prev) => {
      const keep = <T extends { id: string }>(list: T[] | undefined, key: keyof typeof count): T[] => {
        const before = (list || []).length;
        const after = (list || []).filter((x) => !ids.has(x.id));
        count[key] = before - after.length;
        return after;
      };
      const slots = prev.settings.trainingSchedule || [];
      const keptSlots = slots.filter((x) => !ids.has(x.id));
      count.trainingSlots = slots.length - keptSlots.length;
      return {
        ...prev,
        habits: keep(prev.habits, 'habits'),
        reminders: keep(prev.reminders, 'reminders'),
        quitHabits: keep(prev.quitHabits, 'quitHabits'),
        healthBoosters: keep(prev.healthBoosters, 'healthBoosters'),
        customAlarms: keep(prev.customAlarms, 'customAlarms'),
        tasks: keep(prev.tasks, 'tasks'),
        routines: keep(prev.routines, 'routines'),
        goals: keep(prev.goals, 'goals'),
        settings: { ...prev.settings, trainingSchedule: keptSlots },
      };
    });
    return count;
  }, []);

  /** v5: add a habit from a template in one tap. */
  /** v5: edit a habit (title, target, frequency…). */
  const updateHabit = useCallback((id: string, patch: Partial<Habit>) => {
    setData((prev) => ({ ...prev, habits: prev.habits.map((h) => (h.id === id ? { ...h, ...patch, id } : h)) }));
  }, []);

  const addHabitFromPreset = useCallback((habit: Omit<Habit, 'id' | 'createdAt'>) => {
    const next: Habit = { ...habit, id: createId('hab'), createdAt: clockNow().toISOString() };
    setData((prev) => ({ ...prev, habits: [...prev.habits, next] }));
    return next.id;
  }, []);

  // Reminders
  /**
   * `id` is optional so planners can link back to the reminder they created.
   * v5: every reminder is stamped with its creation time and a normalised frequency
   * (daily / weekly / monthly / once) so the scheduler, the missed tracker and the stats agree.
   */
  const addReminder = useCallback((rem: Omit<Reminder, 'id'> & { id?: string }) => {
    const frequency = reminderFrequency(rem);
    const next: Reminder = {
      ...rem,
      id: rem.id || createId('rem'),
      frequency,
      createdAt: rem.createdAt || clockNow().toISOString(),
      ...(frequency === 'monthly' ? { dayOfMonth: rem.dayOfMonth || clockNow().getDate() } : {}),
    };
    setData((prev) => ({ ...prev, reminders: [next, ...prev.reminders] }));
  }, []);

  /** v7: switch several reminders off at once (used for one-off reminders whose day is over). */
  const disableReminders = useCallback((ids: string[]) => {
    if (!ids.length) return;
    setData((prev) => ({ ...prev, reminders: prev.reminders.map((r) => (ids.includes(r.id) && r.enabled ? { ...r, enabled: false } : r)) }));
  }, []);

  /** v5: edit an existing reminder (title, time, frequency, days…). */
  const updateReminder = useCallback((id: string, patch: Partial<Reminder>) => {
    setData((prev) => ({
      ...prev,
      reminders: prev.reminders.map((r) => {
        if (r.id !== id) return r;
        const merged: Reminder = { ...r, ...patch, id };
        const frequency = reminderFrequency(merged);
        return { ...merged, frequency, ...(frequency === 'monthly' && !merged.dayOfMonth ? { dayOfMonth: clockNow().getDate() } : {}) };
      }),
    }));
  }, []);

  const toggleReminder = useCallback((id: string) => {
    setData((prev) => ({
      ...prev,
      reminders: prev.reminders.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r)),
    }));
  }, []);

  const deleteReminder = useCallback((id: string) => {
    setData((prev) => ({
      ...prev,
      reminders: prev.reminders.filter((r) => r.id !== id),
    }));
  }, []);

  /** v5: record what happened with one reminder occurrence on one day (defaults to today). */
  const logReminderOutcome = useCallback((id: string, status: ReminderOutcome['status'], via: ReminderOutcome['via'] = 'manual', dateKey: string = clockTodayKey()) => {
    const at = clockNow().toISOString();
    if (via !== 'auto') playSfx(status === 'done' ? 'complete' : status === 'skipped' ? 'tick' : 'missed');
    setData((prev) => ({
      ...prev,
      reminderLogs: { ...(prev.reminderLogs || {}), [dateKey]: { ...(prev.reminderLogs?.[dateKey] || {}), [id]: { status, at, via } } },
    }));
  }, []);

  /**
   * v5 missed tracker — called once a minute by the scheduler tick. Any reminder that was due
   * today, whose time is at least `graceMin` behind and that has no outcome yet becomes "missed".
   * Returns the ids that were just marked so the caller can announce them.
   */
  const markMissedReminders = useCallback((dateKey: string = clockTodayKey(), wallMinutes?: number): string[] => {
    const latest = dataRef.current;
    if (latest.settings.missedTracking === false) return [];
    const grace = latest.settings.missedGraceMinutes || DEFAULT_MISSED_GRACE_MIN;
    const w = wall();
    const mins = typeof wallMinutes === 'number' ? wallMinutes : w.getHours() * 60 + w.getMinutes();
    const due = missedReminders(latest, dateKey, mins, grace);
    if (!due.length) return [];
    const at = clockNow().toISOString();
    const ids = due.map((r) => r.id);
    setData((prev) => {
      const day = { ...(prev.reminderLogs?.[dateKey] || {}) };
      for (const id of ids) if (!day[id]) day[id] = { status: 'missed', at, via: 'auto' };
      return { ...prev, reminderLogs: { ...(prev.reminderLogs || {}), [dateKey]: day } };
    });
    return ids;
  }, []);

  const markReminderTriggered = useCallback((id: string) => {
    const now = clockNow().toISOString();
    setData((prev) => ({
      ...prev,
      reminders: prev.reminders.map((r) =>
        r.id === id ? { ...r, lastTriggeredAt: now, snoozedUntil: undefined } : r
      ),
    }));
  }, []);

  const snoozeReminder = useCallback((id: string, minutes = 10) => {
    const until = new Date(clockNow().getTime() + minutes * 60000).toISOString();
    setData((prev) => ({
      ...prev,
      reminders: prev.reminders.map((r) =>
        r.id === id ? { ...r, snoozedUntil: until } : r
      ),
    }));
  }, []);

  /**
   * v5 "Add a full starter day": the core daily templates (morning → sleep) that are not already in
   * the list, in one tap. Unlike v1–v4 this is never automatic — the user asks for it.
   */
  const restoreDefaultReminders = useCallback(() => {
    const starter = STARTER_DAY_PRESETS.filter((p) => !dataRef.current.reminders.some((r) => reminderMatchesPreset(r, p))).map((p) => presetToReminder(p));
    if (!starter.length) return 0;
    const at = clockNow().toISOString();
    setData((prev) => ({ ...prev, reminders: [...starter.map((r) => ({ ...r, id: createId('rem'), createdAt: at })), ...prev.reminders] }));
    return starter.length;
  }, []);

  const addWorkoutMinutes = useCallback((dateKey: string, minutes: number, workoutType?: string) => {
    setData((prev) => {
      const current = prev.dailyLogs[dateKey] || emptyDailyMetrics();
      return {
        ...prev,
        dailyLogs: {
          ...prev.dailyLogs,
          [dateKey]: {
            ...current,
            workoutMinutes: Math.max(0, current.workoutMinutes + minutes),
            workoutType: workoutType || current.workoutType || 'Strength',
          },
        },
      };
    });
  }, []);

  // Replaces everything with demo data (the UI asks for confirmation first). Keeps identity & device settings.
  const restoreSampleData = useCallback(() => {
    setData((prev) => {
      const sample = createSeedData();
      try {
        localStorage.setItem(SAFETY_BACKUP_KEY, JSON.stringify(prev));
        localStorage.setItem(SAFETY_BACKUP_AT_KEY, clockNow().toISOString());
      } catch {
        // Ignore
      }
      return {
        ...sample,
        settings: {
          ...sample.settings,
          name: prev.settings.name || sample.settings.name,
          theme: prev.settings.theme,
          accent: prev.settings.accent,
          onboarded: prev.settings.onboarded,
          schemaVersion: prev.settings.schemaVersion,
          voiceName: prev.settings.voiceName,
          autoSpeak: prev.settings.autoSpeak,
          soundAlerts: prev.settings.soundAlerts,
          liteMode: prev.settings.liteMode,
          ttsEngine: prev.settings.ttsEngine,
          localVoiceURI: prev.settings.localVoiceURI,
          geminiApiKey: prev.settings.geminiApiKey,
          wakeTime: prev.settings.wakeTime,
          bedTime: prev.settings.bedTime,
        },
      };
    });
  }, []);

  // Discipline System Actions
  const saveMorningContract = useCallback((dateKey: string, wins: string[], locked = true) => {
    playSfx('contract');
    const cleanWins = wins.map((w) => w.trim()).filter(Boolean).slice(0, 3);
    setData((prev) => ({
      ...prev,
      contracts: {
        ...(prev.contracts || {}),
        [dateKey]: {
          date: dateKey,
          wins: cleanWins,
          locked,
          signedAt: clockNow().toISOString(),
        },
      },
    }));
  }, []);

  const saveNightAudit = useCallback((audit: Omit<NightAudit, 'createdAt'>) => {
    playSfx('bell');
    const now = clockNow().toISOString();
    const entry: NightAudit = { ...audit, createdAt: now };
    setData((prev) => {
      const filtered = (prev.nightAudits || []).filter((a) => a.date !== audit.date);
      const journalNote: JournalEntry = {
        id: createId('jr'),
        date: audit.date,
        mood: audit.keptWord ? 4 : 3,
        win: audit.keptWord ? 'Kept my word on daily standards.' : 'Honest self-audit completed.',
        lesson: audit.distraction || 'Stay vigilant around energy dips.',
        gratitude: `Tomorrow #1 non-negotiable: ${audit.tomorrowWin}`,
        note: `Night Audit — Kept word: ${audit.keptWord ? 'Yes' : 'No'}. Score: ${audit.score}/100.`,
        createdAt: now,
      };
      return {
        ...prev,
        nightAudits: [entry, ...filtered].slice(0, 90),
        journal: [journalNote, ...prev.journal],
      };
    });
  }, []);

  const addTriggerLog = useCallback((trigger: Omit<TriggerLog, 'id' | 'timestamp' | 'hour'>) => {
    const now = clockNow();
    const next: TriggerLog = {
      ...trigger,
      id: createId('trg'),
      timestamp: now.toISOString(),
      hour: wallHoursOf(now),
    };
    setData((prev) => ({
      ...prev,
      triggers: [next, ...(prev.triggers || [])].slice(0, 150),
    }));
  }, []);

  const deleteTriggerLog = useCallback((id: string) => {
    setData((prev) => ({
      ...prev,
      triggers: (prev.triggers || []).filter((t) => t.id !== id),
    }));
  }, []);

  const addProofPhoto = useCallback(
    (
      dateKey: string,
      category: ProofCategory,
      dataUrl: string,
      note = '',
      aiResult?: { verified?: boolean; score?: number; verdict?: string; coachComment?: string },
      capture?: { link?: CaptureLink }
    ): string => {
      const id = createId('prf');
      const mediaId = `media_${id}`;
      const createdAt = clockNow().toISOString();

      // Store binary image into high-capacity IndexedDB so user can inspect 100+ days without bloating localStorage
      void saveProofImage({
        id: mediaId,
        dataUrl,
        date: dateKey,
        category,
        createdAt,
      }).then((savedInIdb) => {
        if (!savedInIdb) {
          // Fallback: attach inline dataUrl only if IndexedDB is blocked
          setData((prev) => ({
            ...prev,
            proofs: (prev.proofs || []).map((p) => (p.id === id ? { ...p, dataUrl } : p)),
          }));
        }
      });

      const next: ProofPhoto = {
        id,
        date: dateKey,
        category,
        mediaId,
        note: note.trim(),
        createdAt,
        aiVerified: aiResult?.verified,
        aiScore: aiResult?.score,
        aiVerdict: aiResult?.verdict,
        aiFeedback: aiResult?.coachComment,
        // v5.5: the moment and what it belongs to
        timeOfDay: captureClock(createdAt),
        ...(capture?.link ? { link: capture.link } : {}),
      };
      setData((prev) => ({
        ...prev,
        // Keep up to 1,200 metadata records across 100+ days while binaries live in IndexedDB
        proofs: [next, ...(prev.proofs || [])].slice(0, 1200),
      }));
      return id;
    },
    []
  );

  const updateProofVerification = useCallback(
    (
      id: string,
      result: { verified?: boolean; score?: number; verdict?: string; coachComment?: string; caption?: string }
    ) => {
      setData((prev) => ({
        ...prev,
        proofs: (prev.proofs || []).map((p) =>
          p.id === id
            ? {
                ...p,
                ...(result.verified !== undefined ? { aiVerified: result.verified } : {}),
                ...(result.score !== undefined ? { aiScore: result.score } : {}),
                ...(result.verdict !== undefined ? { aiVerdict: result.verdict } : {}),
                ...(result.coachComment !== undefined ? { aiFeedback: result.coachComment } : {}),
                ...(result.caption !== undefined ? { caption: result.caption } : {}),
              }
            : p
        ),
      }));
    },
    []
  );

  const deleteProofPhoto = useCallback((id: string) => {
    setData((prev) => {
      const target = (prev.proofs || []).find((p) => p.id === id);
      if (target?.mediaId) {
        void deleteProofImage(target.mediaId);
      }
      return {
        ...prev,
        proofs: (prev.proofs || []).filter((p) => p.id !== id),
      };
    });
  }, []);

  const addExpense = useCallback((entry: Omit<ExpenseEntry, 'id' | 'createdAt'>) => {
    const next: ExpenseEntry = {
      ...entry,
      id: createId('exp'),
      createdAt: clockNow().toISOString(),
    };
    setData((prev) => {
      const current = prev.dailyLogs[entry.date] || emptyDailyMetrics();
      const spentAmount = Math.round(((current.spentAmount || 0) + entry.amount) * 100) / 100;
      return {
        ...prev,
        expenses: [next, ...(prev.expenses || [])].slice(0, 200),
        dailyLogs: {
          ...prev.dailyLogs,
          [entry.date]: { ...current, spentAmount, noSpend: false },
        },
      };
    });
  }, []);

  const deleteExpense = useCallback((id: string) => {
    setData((prev) => {
      const target = (prev.expenses || []).find((e) => e.id === id);
      if (!target) return prev;
      const current = prev.dailyLogs[target.date] || emptyDailyMetrics();
      const spentAmount = Math.max(0, Math.round(((current.spentAmount || 0) - target.amount) * 100) / 100);
      return {
        ...prev,
        expenses: (prev.expenses || []).filter((e) => e.id !== id),
        dailyLogs: {
          ...prev.dailyLogs,
          [target.date]: { ...current, spentAmount },
        },
      };
    });
  }, []);

  const toggleNoSpendDay = useCallback((dateKey: string) => {
    setData((prev) => {
      const current = prev.dailyLogs[dateKey] || emptyDailyMetrics();
      return {
        ...prev,
        dailyLogs: {
          ...prev.dailyLogs,
          [dateKey]: { ...current, noSpend: !current.noSpend },
        },
      };
    });
  }, []);

  const addMeasurement = useCallback((entry: Omit<BodyMeasurement, 'id'>) => {
    const next: BodyMeasurement = { ...entry, id: createId('bm') };
    setData((prev) => ({
      ...prev,
      measurements: [next, ...(prev.measurements || [])].slice(0, 120),
    }));
  }, []);

  const deleteMeasurement = useCallback((id: string) => {
    setData((prev) => ({
      ...prev,
      measurements: (prev.measurements || []).filter((m) => m.id !== id),
    }));
  }, []);

  // ---- v5.5 challenges (multi, start-timer, strict / flexible) ----
  /** Starts a challenge right now and returns its id. `startedAt` powers the live timer. */
  const startChallenge = useCallback((input: NewChallengeInput): string => {
    const next = buildChallenge(input);
    playSfx('challengeStart');
    setData((prev) => ({ ...prev, challenges: [...(prev.challenges || []), next] }));
    return next.id;
  }, []);

  const settleChallenge = useCallback((ch: Challenge, today: string): Challenge => {
    const p = evaluateChallenge({ ...ch, status: 'active' }, today);
    if (p.completed) return { ...ch, status: 'completed', endedAt: clockNow().toISOString(), finalDays: p.daysDone };
    if (p.failed) return { ...ch, status: 'failed', endedAt: clockNow().toISOString(), finalDays: p.daysDone };
    return ch;
  }, []);

  /** Checks today in (or unchecks it the same day). Completion and failure are settled here. */
  const checkInChallengeDay = useCallback((id: string, dateKey: string) => {
    const active = (data.challenges || []).find((c) => c.id === id);
    if (!active) return;
    const already = active.log[dateKey] === 'done';
    const log: Record<string, ChallengeDayStatus> = { ...active.log };
    if (already) delete log[dateKey];
    else log[dateKey] = 'done';
    const wasCompleted = active.status === 'completed';
    const next = { ...active, log, status: (wasCompleted ? 'active' : active.status) as Challenge['status'], lastCheckInAt: already ? active.lastCheckInAt : clockNow().toISOString() };
    if (!already) {
      const p = evaluateChallenge({ ...next, status: 'active' }, dateKey);
      if (p.completed) playSfx('challengeComplete');
      else if (p.milestones.length && p.daysDone === p.milestones[p.milestones.length - 1]) playSfx('milestone');
      else playSfx('challengeDay');
    }
    setData((prev) => ({ ...prev, challenges: (prev.challenges || []).map((c) => (c.id === id ? settleChallenge(next, dateKey) : c)) }));
  }, [data.challenges, settleChallenge]);

  /** Flexible mode: log today as a rest day (keeps the run alive, never two in a row). */
  const restChallengeDay = useCallback((id: string, dateKey: string) => {
    playSfx('rest');
    setData((prev) => ({
      ...prev,
      challenges: (prev.challenges || []).map((c) => (c.id === id && c.status === 'active' ? { ...c, log: { ...c.log, [dateKey]: 'rest' as ChallengeDayStatus } } : c)),
    }));
  }, []);

  /** A failed or abandoned challenge starts again from day one — the timer restarts now. */
  const restartChallenge = useCallback((id: string) => {
    playSfx('challengeStart');
    setData((prev) => ({
      ...prev,
      challenges: (prev.challenges || []).map((c) => {
        if (c.id !== id) return c;
        const doneCount = Object.values(c.log).filter((v) => v === 'done').length;
        return { ...c, status: 'active', log: {}, startDate: toDateKey(), startedAt: clockNow().toISOString(), resets: (c.resets || 0) + 1, bestRun: Math.max(c.bestRun || 0, c.finalDays || 0, doneCount), endedAt: undefined, finalDays: undefined };
      }),
    }));
  }, []);

  const abandonChallenge = useCallback((id: string) => {
    playSfx('challengeFail');
    setData((prev) => ({
      ...prev,
      challenges: (prev.challenges || []).map((c) => (c.id === id ? { ...c, status: 'abandoned', endedAt: clockNow().toISOString(), finalDays: Object.values(c.log).filter((v) => v === 'done').length } : c)),
    }));
  }, []);

  const deleteChallenge = useCallback((id: string) => {
    setData((prev) => ({ ...prev, challenges: (prev.challenges || []).filter((c) => c.id !== id) }));
  }, []);

  const linkChallengePhoto = useCallback((id: string, dateKey: string, proofId: string) => {
    setData((prev) => ({ ...prev, challenges: (prev.challenges || []).map((c) => (c.id === id ? { ...c, photos: { ...(c.photos || {}), [dateKey]: proofId } } : c)) }));
  }, []);

  /** Marks challenges whose run completed or failed while the app was closed. */
  const settleChallenges = useCallback(() => {
    const today = toDateKey();
    setData((prev) => {
      let changed = false;
      const next = (prev.challenges || []).map((c) => {
        if (c.status !== 'active') return c;
        const settled = settleChallenge(c, today);
        if (settled !== c) changed = true;
        return settled;
      });
      return changed ? { ...prev, challenges: next } : prev;
    });
  }, [settleChallenge]);

  // ---- v5.5 day review ----
  const saveDayReview = useCallback((dateKey: string, review: Omit<DayReview, 'date' | 'createdAt'>) => {
    playSfx('stamp');
    setData((prev) => ({ ...prev, dayReviews: { ...(prev.dayReviews || {}), [dateKey]: { ...review, date: dateKey, createdAt: clockNow().toISOString() } } }));
  }, []);

  // ---- v5.5 habit completion details (note / rating / photo) ----
  const setHabitDetail = useCallback((dateKey: string, habitId: string, detail: Partial<HabitCompletionDetail> | null) => {
    setData((prev) => {
      const key = `${dateKey}:${habitId}`;
      const map = { ...(prev.habitDetails || {}) };
      if (!detail) delete map[key];
      else map[key] = { note: detail.note || '', rating: detail.rating, photoId: detail.photoId, at: clockNow().toISOString() };
      return { ...prev, habitDetails: map };
    });
  }, []);

  const recordExerciseOverload = useCallback((exerciseId: string, stepBonus = 1, reset = false) => {
    const now = clockNow().toISOString();
    setData((prev) => {
      const current = prev.exerciseOverload?.[exerciseId] || { bonusReps: 0, cleanSets: 0, lastUpdated: now };
      const next = reset
        ? { bonusReps: 0, cleanSets: 0, lastUpdated: now }
        : {
            bonusReps: current.bonusReps + stepBonus,
            cleanSets: current.cleanSets + 1,
            lastUpdated: now,
          };
      return {
        ...prev,
        exerciseOverload: {
          ...(prev.exerciseOverload || {}),
          [exerciseId]: next,
        },
      };
    });
  }, []);

  // Addiction Quit Trackers
  const addQuitHabit = useCallback((entry: Omit<QuitHabit, 'id' | 'startedAt' | 'cravingsDefeated' | 'resets'>) => {
    const next: QuitHabit = {
      ...entry,
      id: createId('quit'),
      startedAt: clockNow().toISOString(),
      cravingsDefeated: 0,
      resets: 0,
    };
    setData((prev) => ({
      ...prev,
      quitHabits: [next, ...(prev.quitHabits || [])],
    }));
  }, []);

  const deleteQuitHabit = useCallback((id: string) => {
    setData((prev) => ({
      ...prev,
      quitHabits: (prev.quitHabits || []).filter((q) => q.id !== id),
    }));
  }, []);

  const recordCravingDefeated = useCallback((id: string) => {
    setData((prev) => ({
      ...prev,
      quitHabits: (prev.quitHabits || []).map((q) =>
        q.id === id ? { ...q, cravingsDefeated: (q.cravingsDefeated || 0) + 1 } : q
      ),
    }));
  }, []);

  const resetQuitHabit = useCallback((id: string) => {
    const now = clockNow().toISOString();
    setData((prev) => ({
      ...prev,
      quitHabits: (prev.quitHabits || []).map((q) =>
        q.id === id ? { ...q, startedAt: now, resets: (q.resets || 0) + 1 } : q
      ),
    }));
  }, []);

  const updateQuitHabit = useCallback((id: string, patch: Partial<QuitHabit>) => {
    setData((prev) => ({ ...prev, quitHabits: (prev.quitHabits || []).map((q) => (q.id === id ? { ...q, ...patch } : q)) }));
  }, []);

  /** v5.3: the daily pledge ritual — "today I renew my decision". Once per clock per day. */
  const renewQuitPledge = useCallback((quitId: string): boolean => {
    const key = clockTodayKey();
    if (Boolean(dataRef.current.quitPledges?.[quitId]?.[key])) return false;
    setData((prev) => ({
      ...prev,
      quitPledges: { ...(prev.quitPledges || {}), [quitId]: { ...((prev.quitPledges || {})[quitId] || {}), [key]: clockNow().toISOString() } },
    }));
    return true;
  }, []);

  /** v5.3: celebrate newly reached milestones (I-Am-Sober style) — returns what was reached now. */
  const celebrateQuitMilestones = useCallback((): Array<{ title: string; days: number }> => {
    const latest = dataRef.current;
    const out: Array<{ title: string; days: number }> = [];
    const seen: Record<string, number[]> = { ...(latest.quitMilestonesSeen || {}) };
    for (const q of latest.quitHabits || []) {
      const due = dueMilestones(q);
      if (!due.length) continue;
      seen[q.id] = [...(q.milestonesHit || []), ...due];
      for (const d of due) out.push({ title: q.title, days: d });
    }
    if (!out.length) return [];
    setData((prev) => ({
      ...prev,
      quitMilestonesSeen: seen,
      quitHabits: (prev.quitHabits || []).map((h) => {
        const extra = out.filter((o) => o.title === h.title).map((o) => o.days);
        return extra.length ? { ...h, milestonesHit: [...new Set([...(h.milestonesHit || []), ...extra])] } : h;
      }),
    }));
    return out;
  }, []);

  // Natural Health Boosters (Garlic, Ginger, Lemon Water, etc.)
  const toggleBooster = useCallback((dateKey: string, boosterId: string, forced?: boolean) => {
    setData((prev) => {
      const prevDay = prev.boosterLogs?.[dateKey] || {};
      const nextVal = forced !== undefined ? forced : !prevDay[boosterId];
      return {
        ...prev,
        boosterLogs: {
          ...(prev.boosterLogs || {}),
          [dateKey]: { ...prevDay, [boosterId]: nextVal },
        },
      };
    });
  }, []);

  const addHealthBooster = useCallback((entry: Omit<HealthBooster, 'id'>) => {
    const next: HealthBooster = { ...entry, id: createId('bst'), createdAt: clockNow().toISOString() };
    setData((prev) => ({
      ...prev,
      healthBoosters: [...(prev.healthBoosters || []), next],
    }));
  }, []);

  const deleteHealthBooster = useCallback((id: string) => {
    setData((prev) => ({
      ...prev,
      healthBoosters: (prev.healthBoosters || []).filter((b) => b.id !== id),
    }));
  }, []);

  // Bed-Loop Breaker
  const setBedStatus = useCallback((inBedNow: boolean) => {
    const today = toDateKey();
    const nowIso = clockNow().toISOString();
    setData((prev) => {
      const cur: BedEscapeState = prev.bedEscape || {
        inBedNow: false,
        lastStatusAt: nowIso,
        escapesToday: {},
        minutesOutToday: {},
        phoneOutOfBedRule: true,
        noTvInBedRule: true,
        bedEscapeStreak: 0,
        lastEscapeDate: '',
        bedAlertIntervalMin: 45,
      };
      const escapedNow = cur.inBedNow && !inBedNow;
      const escapesToday = {
        ...cur.escapesToday,
        [today]: (cur.escapesToday[today] || 0) + (escapedNow ? 1 : 0),
      };
      const newStreak =
        escapedNow && cur.lastEscapeDate !== today ? cur.bedEscapeStreak + 1 : cur.bedEscapeStreak;
      return {
        ...prev,
        bedEscape: {
          ...cur,
          inBedNow,
          lastStatusAt: nowIso,
          escapesToday,
          bedEscapeStreak: newStreak,
          lastEscapeDate: escapedNow ? today : cur.lastEscapeDate,
        },
      };
    });
  }, []);

  const recordBedEscape = useCallback((dateKey = toDateKey()) => {
    const nowIso = clockNow().toISOString();
    setData((prev) => {
      const cur: BedEscapeState = prev.bedEscape || {
        inBedNow: false,
        lastStatusAt: nowIso,
        escapesToday: {},
        minutesOutToday: {},
        phoneOutOfBedRule: true,
        noTvInBedRule: true,
        bedEscapeStreak: 0,
        lastEscapeDate: '',
        bedAlertIntervalMin: 45,
      };
      const newStreak = cur.lastEscapeDate === dateKey ? cur.bedEscapeStreak : cur.bedEscapeStreak + 1;
      return {
        ...prev,
        bedEscape: {
          ...cur,
          inBedNow: false,
          lastStatusAt: nowIso,
          escapesToday: {
            ...cur.escapesToday,
            [dateKey]: (cur.escapesToday[dateKey] || 0) + 1,
          },
          minutesOutToday: {
            ...cur.minutesOutToday,
            [dateKey]: (cur.minutesOutToday[dateKey] || 0) + 15,
          },
          bedEscapeStreak: newStreak,
          lastEscapeDate: dateKey,
        },
      };
    });
  }, []);

  const updateBedEscapeSettings = useCallback((patch: Partial<BedEscapeState>) => {
    setData((prev) => {
      const cur: BedEscapeState = prev.bedEscape || {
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
      return { ...prev, bedEscape: { ...cur, ...patch } };
    });
  }, []);

  const addOutOfBedMinutes = useCallback((dateKey: string, mins: number) => {
    setData((prev) => {
      if (!prev.bedEscape || prev.bedEscape.inBedNow) return prev;
      return {
        ...prev,
        bedEscape: {
          ...prev.bedEscape,
          minutesOutToday: {
            ...prev.bedEscape.minutesOutToday,
            [dateKey]: (prev.bedEscape.minutesOutToday[dateKey] || 0) + Math.max(0, mins),
          },
        },
      };
    });
  }, []);

  // Shampoo / Hair Wash Weekly Cadence Tracker
  const logShampooWash = useCallback((dateKey = toDateKey()) => {
    setData((prev) => {
      const cur: ShampooTracker = prev.shampoo || { washDates: [], targetEveryDays: 3 };
      const nextDates = Array.from(new Set([dateKey, ...cur.washDates])).sort((a, b) =>
        b.localeCompare(a)
      );
      return {
        ...prev,
        shampoo: { ...cur, washDates: nextDates.slice(0, 180) },
      };
    });
  }, []);

  const removeShampooWash = useCallback((dateKey: string) => {
    setData((prev) => {
      const cur: ShampooTracker = prev.shampoo || { washDates: [], targetEveryDays: 3 };
      return {
        ...prev,
        shampoo: { ...cur, washDates: cur.washDates.filter((d) => d !== dateKey) },
      };
    });
  }, []);

  const setShampooCadence = useCallback((days: number) => {
    setData((prev) => {
      const cur: ShampooTracker = prev.shampoo || { washDates: [], targetEveryDays: 3 };
      return {
        ...prev,
        shampoo: { ...cur, targetEveryDays: Math.max(1, Math.min(14, Math.round(days))) },
      };
    });
  }, []);

  // Book Reading Tracker
  const addBook = useCallback((title: string, author: string, totalPages: number) => {
    const cleanTitle = title.trim();
    if (!cleanTitle) return;
    const next: BookEntry = {
      id: createId('bk'),
      title: cleanTitle,
      author: author.trim() || 'Author',
      currentPage: 0,
      totalPages: Math.max(10, Math.round(totalPages) || 200),
      completed: false,
      startedAt: toDateKey(),
      logs: [],
    };
    setData((prev) => ({
      ...prev,
      books: [next, ...(prev.books || [])],
    }));
  }, []);

  const logBookPages = useCallback((bookId: string, pages: number, dateKey = toDateKey()) => {
    playSfx('tick');
    const delta = Math.max(1, Math.round(pages));
    setData((prev) => {
      const updatedBooks = (prev.books || []).map((b) => {
        if (b.id !== bookId) return b;
        const nextPage = Math.min(b.totalPages, b.currentPage + delta);
        const existingLog = b.logs.find((l) => l.date === dateKey);
        const nextLogs = existingLog
          ? b.logs.map((l) => (l.date === dateKey ? { ...l, pages: l.pages + delta } : l))
          : [{ date: dateKey, pages: delta }, ...b.logs].slice(0, 200);
        return {
          ...b,
          currentPage: nextPage,
          completed: nextPage >= b.totalPages,
          logs: nextLogs,
        };
      });
      const currentDay = prev.dailyLogs[dateKey] || emptyDailyMetrics();
      return {
        ...prev,
        books: updatedBooks,
        dailyLogs: {
          ...prev.dailyLogs,
          [dateKey]: {
            ...currentDay,
            pagesRead: (currentDay.pagesRead || 0) + delta,
          },
        },
      };
    });
  }, []);

  const deleteBook = useCallback((bookId: string) => {
    setData((prev) => ({
      ...prev,
      books: (prev.books || []).filter((b) => b.id !== bookId),
    }));
  }, []);

  // ---- v9: Book Studio (page photos, chapters, e-books, coach notes) ----
  /** Edit any book field (title, pages, chapters, reading position of an e-book…). */
  const updateBook = useCallback((bookId: string, patch: Partial<BookEntry>) => {
    setData((prev) => ({
      ...prev,
      books: (prev.books || []).map((b) => {
        if (b.id !== bookId) return b;
        const merged: BookEntry = { ...b, ...patch, id: bookId };
        if (patch.currentPage !== undefined || patch.totalPages !== undefined) merged.completed = merged.currentPage >= merged.totalPages;
        return merged;
      }),
    }));
  }, []);

  const addBookPage = useCallback((bookId: string, page: Omit<BookPagePhoto, 'id' | 'createdAt'>) => {
    const entry: BookPagePhoto = { ...page, id: createId('pg'), createdAt: clockNow().toISOString() };
    setData((prev) => ({
      ...prev,
      books: (prev.books || []).map((b) => (b.id === bookId ? { ...b, pages: [...(b.pages || []), entry] } : b)),
    }));
    return entry.id;
  }, []);

  const updateBookPage = useCallback((bookId: string, pageId: string, patch: Partial<BookPagePhoto>) => {
    setData((prev) => ({
      ...prev,
      books: (prev.books || []).map((b) => (b.id === bookId ? { ...b, pages: (b.pages || []).map((pg) => (pg.id === pageId ? { ...pg, ...patch } : pg)) } : b)),
    }));
  }, []);

  const removeBookPage = useCallback((bookId: string, pageId: string) => {
    setData((prev) => ({
      ...prev,
      books: (prev.books || []).map((b) => (b.id === bookId ? { ...b, pages: (b.pages || []).filter((pg) => pg.id !== pageId) } : b)),
    }));
  }, []);

  // ---- v9: the coach's own initiatives (logged so nothing repeats) ----
  const logCoachInitiative = useCallback((entry: Omit<CoachLogEntry, 'id'>) => {
    const next: CoachLogEntry = { ...entry, id: createId('cch') };
    setData((prev) => ({ ...prev, coachLog: [next, ...(prev.coachLog || [])].slice(0, 200) }));
    return next.id;
  }, []);

  // ---- v10: the 3D avatar (look + body profile) ----
  const setAvatar = useCallback((patch: Partial<AvatarData>) => {
    setData((prev) => ({ ...prev, avatar: { ...(prev.avatar || {}), ...patch, look: { ...DEFAULT_AVATAR_LOOK, ...(prev.avatar?.look || {}), ...(patch.look || {}) } as AvatarData['look'] } }));
  }, []);

  /** Undo: deletes the reminder the coach created (if any) and forgets the log entry. */
  const undoCoachInitiative = useCallback((logId: string) => {
    const entry = dataRef.current.coachLog?.find((e) => e.id === logId);
    setData((prev) => ({
      ...prev,
      reminders: entry?.reminderId ? prev.reminders.filter((r) => r.id !== entry.reminderId) : prev.reminders,
      coachLog: (prev.coachLog || []).filter((e) => e.id !== logId),
    }));
  }, []);

  // Multi-Alarm System with Custom Song + Loudness Overdrive
  const addCustomAlarm = useCallback(
    (alarm: Omit<CustomAlarm, 'id'>) => {
      const next: CustomAlarm = {
        ...alarm,
        id: createId('alm'),
        boostGain: Math.max(1, Math.min(2.8, alarm.boostGain ?? 2.4)),
        // v5: birth date + the "how often did this actually get me up" counters.
        createdAt: clockNow().toISOString(),
        solvedCount: 0,
        missedCount: 0,
      };
      setData((prev) => ({
        ...prev,
        customAlarms: [...(prev.customAlarms || []), next],
      }));
    },
    []
  );

  const updateCustomAlarm = useCallback((id: string, patch: Partial<CustomAlarm>) => {
    setData((prev) => ({
      ...prev,
      customAlarms: (prev.customAlarms || []).map((a) => (a.id === id ? { ...a, ...patch } : a)),
    }));
  }, []);

  const deleteCustomAlarm = useCallback((id: string) => {
    setData((prev) => ({
      ...prev,
      customAlarms: (prev.customAlarms || []).filter((a) => a.id !== id),
    }));
  }, []);

  // Full Persistent Workout Set Logs (100+ days)
  const recordWorkoutSetLog = useCallback(
    (entry: Omit<WorkoutLogEntry, 'id' | 'timestamp'>) => {
    playSfx('complete');
      const next: WorkoutLogEntry = {
        ...entry,
        id: createId('wl'),
        timestamp: clockNow().toISOString(),
      };
      setData((prev) => ({
        ...prev,
        workoutLogs: [next, ...(prev.workoutLogs || [])].slice(0, 2000),
      }));
    },
    []
  );

  const deleteWorkoutLog = useCallback((id: string) => {
    setData((prev) => ({
      ...prev,
      workoutLogs: (prev.workoutLogs || []).filter((w) => w.id !== id),
    }));
  }, []);

  // ---- v2 Medicines ----
  /** One strict, spoken reminder per dose time (weekdays follow the medicine). */
  function doseRemindersFor(med: Pick<Medicine, 'id' | 'name' | 'times' | 'weekdays'>): Reminder[] {
    return normalizeHhmmList(med.times).map((time) => ({
      id: createId('rem'),
      title: `${med.name} — dose at ${time}`,
      category: 'Medicine' as ReminderCategory,
      time,
      intervalMinutes: 0,
      enabled: true,
      strict: true,
      speakAI: true,
      repeatDays: med.weekdays && med.weekdays.length && med.weekdays.length < 7 ? [...med.weekdays] : undefined,
      medicineId: med.id,
      aiNote: `Time for ${med.name}. Log it as taken or skipped right now.`,
    }));
  }

  /** Keeps a medicine's reminders aligned with its dose times / weekday rule. */
  function syncDoseReminders(reminders: Reminder[], med: Medicine): Reminder[] {
    const times = normalizeHhmmList(med.times);
    const weekdays = med.weekdays && med.weekdays.length && med.weekdays.length < 7 ? [...med.weekdays] : undefined;
    const kept = reminders
      .filter((r) => !(r.medicineId === med.id) || times.includes(r.time))
      .map((r) => (r.medicineId === med.id ? { ...r, repeatDays: weekdays, enabled: med.enabled } : r));
    const have = new Set(kept.filter((r) => r.medicineId === med.id).map((r) => r.time));
    return [...kept, ...doseRemindersFor(med).filter((r) => !have.has(r.time))];
  }

  const addMedicine = useCallback((med: Omit<Medicine, 'id' | 'createdAt'>) => {
    const next: Medicine = { ...med, id: createId('med'), createdAt: clockNow().toISOString() };
    const reminders = doseRemindersFor(next);
    setData((prev) => ({ ...prev, medicines: [next, ...(prev.medicines || [])], reminders: [...prev.reminders, ...reminders] }));
    return next.id;
  }, []);

  const updateMedicine = useCallback((id: string, patch: Partial<Medicine>) => {
    setData((prev) => {
      const medicines = (prev.medicines || []).map((m) => (m.id === id ? { ...m, ...patch } : m));
      const updated = medicines.find((m) => m.id === id);
      return { ...prev, medicines, reminders: updated ? syncDoseReminders(prev.reminders, updated) : prev.reminders };
    });
  }, []);

  const deleteMedicine = useCallback((id: string) => {
    setData((prev) => ({
      ...prev,
      medicines: (prev.medicines || []).filter((m) => m.id !== id),
      // Remove the reminders the agent created for this medicine (soft match on name).
      reminders: prev.reminders.filter((r) => !(r.category === 'Medicine' && (r.medicineId ?? '') === id)),
    }));
  }, []);

  const logDose = useCallback((dateKey: string, medicineId: string, time: string, status: DoseStatus) => {
    if (status === 'taken') playSfx('success');
    setData((prev) => {
      const key = `${medicineId}@${time}`;
      const nextLogs = logDosePure(prev.medicationLogs, dateKey, key, status);
      const med = (prev.medicines || []).find((m) => m.id === medicineId);
      const medicines =
        status === 'taken' && med && typeof med.stock === 'number'
          ? (prev.medicines || []).map((m) => (m.id === medicineId ? { ...m, stock: Math.max(0, (m.stock || 0) - (m.stockPerDose || 1)) } : m))
          : prev.medicines || [];
      return { ...prev, medicationLogs: nextLogs, medicines };
    });
  }, []);

  // ---- v2 Music library ----
  const addMusicTrack = useCallback((track: Omit<MusicTrack, 'id' | 'addedAt'>) => {
    const next: MusicTrack = { ...track, id: createId('trk'), addedAt: clockNow().toISOString() };
    setData((prev) => ({ ...prev, musicTracks: [next, ...(prev.musicTracks || [])].slice(0, 200) }));
    return next.id;
  }, []);

  const updateMusicTrack = useCallback((id: string, patch: Partial<MusicTrack>) => {
    setData((prev) => ({
      ...prev,
      musicTracks: (prev.musicTracks || []).map((t) => (t.id === id ? { ...t, ...patch } : t)),
    }));
  }, []);

  const deleteMusicTrack = useCallback((id: string) => {
    setData((prev) => ({ ...prev, musicTracks: (prev.musicTracks || []).filter((t) => t.id !== id) }));
  }, []);

  // ---- v2 Script Library ----
  const addScript = useCallback((script: Omit<Script, 'id' | 'createdAt'>) => {
    const next: Script = { ...script, id: createId('sc'), createdAt: clockNow().toISOString(), playCount: 0 };
    setData((prev) => ({ ...prev, scripts: [next, ...(prev.scripts || [])].slice(0, 120) }));
    return next.id;
  }, []);

  const updateScript = useCallback((id: string, patch: Partial<Script>) => {
    setData((prev) => ({ ...prev, scripts: (prev.scripts || []).map((s) => (s.id === id ? { ...s, ...patch } : s)) }));
  }, []);

  const deleteScript = useCallback((id: string) => {
    setData((prev) => ({ ...prev, scripts: (prev.scripts || []).filter((s) => s.id !== id) }));
  }, []);

  const recordScriptPlayed = useCallback((id: string) => {
    setData((prev) => ({
      ...prev,
      scripts: (prev.scripts || []).map((s) =>
        s.id === id ? { ...s, playCount: (s.playCount || 0) + 1, lastPlayedAt: clockNow().toISOString() } : s
      ),
    }));
  }, []);

  // ---- v2 Activity ledger ----
  const addActivitySample = useCallback((sample: Omit<ActivitySample, 'id'>) => {
    const next: ActivitySample = { ...sample, id: createId('act') };
    setData((prev) => ({ ...prev, activitySamples: [next, ...(prev.activitySamples || [])].slice(0, ACTIVITY_KEEP) }));
    return next.id;
  }, []);

  const deleteActivitySample = useCallback((id: string) => {
    setData((prev) => ({ ...prev, activitySamples: (prev.activitySamples || []).filter((s) => s.id !== id) }));
  }, []);

  const clearActivity = useCallback(() => {
    setData((prev) => ({ ...prev, activitySamples: [] }));
  }, []);

  // ---- v2 AI line cache (coach speaks even offline / over budget) ----
  const setAiLine = useCallback((dateKey: string, key: string, line: string) => {
    if (!line.trim()) return;
    setData((prev) => ({
      ...prev,
      aiLines: {
        days: { ...(prev.aiLines?.days || {}), [dateKey]: { ...(prev.aiLines?.days?.[dateKey] || {}), [key]: line.trim().slice(0, 240) } },
      },
    }));
  }, []);

  const setAiLines = useCallback((dateKey: string, lines: Record<string, string>) => {
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(lines)) if (typeof v === 'string' && v.trim()) clean[k] = v.trim().slice(0, 240);
    if (!Object.keys(clean).length) return;
    const cutoff = toDateKey(wallOf(new Date(realNowMs() - AI_LINE_KEEP_DAYS * 86400000)));
    setData((prev) => {
      const days = { ...(prev.aiLines?.days || {}), [dateKey]: { ...(prev.aiLines?.days?.[dateKey] || {}), ...clean } };
      for (const d of Object.keys(days)) if (d < cutoff) delete days[d];
      return { ...prev, aiLines: { days } };
    });
  }, []);

  // ---- v2 Phone reality (other-app usage) ----
  const logAppUsage = useCallback((dateKey: string, app: string, minutes: number) => {
    if (!app.trim() || !Number.isFinite(minutes) || minutes <= 0) return;
    setData((prev) => ({
      ...prev,
      appUsage: {
        ...prev.appUsage,
        [dateKey]: { ...(prev.appUsage?.[dateKey] || {}), [app.trim().slice(0, 60)]: Math.round((prev.appUsage?.[dateKey]?.[app.trim()] || 0) + minutes) },
      },
    }));
  }, []);

  const mergeAppUsage = useCallback((dateKey: string, usage: Record<string, number>) => {
    const entries = Object.entries(usage).filter(([k, v]) => k && typeof v === 'number' && v > 0);
    if (!entries.length) return;
    setData((prev) => {
      const day = { ...(prev.appUsage?.[dateKey] || {}) };
      // Keep the larger of stored vs. freshly measured minutes (both are cumulative per day).
      for (const [k, v] of entries) day[k] = Math.max(day[k] || 0, Math.round(v));
      return { ...prev, appUsage: { ...prev.appUsage, [dateKey]: day } };
    });
  }, []);

  // ---- v2 quit plan (urge protocol, commitment, recovery) ----
  const setQuitPlan = useCallback(
    (id: string, plan: { protocol?: string[]; commitment?: string; recoveryPlan?: string; dailyLimitMinutes?: number }) => {
      setData((prev) => ({
        ...prev,
        quitHabits: (prev.quitHabits || []).map((q) => (q.id === id ? { ...q, ...plan } : q)),
      }));
    },
    []
  );

  // ---- v3 commitment stakes + penalty ledger ----
  const addStake = useCallback((rule: string, penalty: string, category: Stake['category'] = 'Habit') => {
    const item: Stake = {
      id: createId('stake'),
      rule: rule.trim().slice(0, 160),
      penalty: penalty.trim().slice(0, 160),
      category,
      active: true,
      misses: 0,
      createdAt: clockNow().toISOString(),
    };
    setData((prev) => ({ ...prev, stakes: [item, ...(prev.stakes || [])] }));
    return item.id;
  }, []);

  const updateStake = useCallback((id: string, patch: Partial<Stake>) => {
    setData((prev) => ({ ...prev, stakes: (prev.stakes || []).map((s) => (s.id === id ? { ...s, ...patch } : s)) }));
  }, []);

  const deleteStake = useCallback((id: string) => {
    setData((prev) => ({ ...prev, stakes: (prev.stakes || []).filter((s) => s.id !== id) }));
  }, []);

  /** Mark a stake kept or broken for a day (default today). Breaking it increments `misses`. */
  const setStakeVerdict = useCallback((stakeId: string, verdict: StakeVerdict, dateKey = toDateKey()) => {
    setData((prev) => {
      const day = { ...(prev.stakeLogs?.[dateKey] || {}) };
      const before = day[stakeId];
      day[stakeId] = verdict;
      const delta = verdict === 'broke' && before !== 'broke' ? 1 : verdict === 'kept' && before === 'broke' ? -1 : 0;
      return {
        ...prev,
        stakeLogs: { ...prev.stakeLogs, [dateKey]: day },
        stakes: (prev.stakes || []).map((s) => (s.id === stakeId && delta ? { ...s, misses: Math.max(0, s.misses + delta) } : s)),
      };
    });
  }, []);

  const logPenalty = useCallback((entry: Omit<PenaltyEntry, 'id' | 'createdAt'>) => {
    const item: PenaltyEntry = { ...entry, id: createId('pen'), createdAt: clockNow().toISOString() };
    setData((prev) => ({ ...prev, penalties: [item, ...(prev.penalties || []).slice(0, 200)] }));
    return item.id;
  }, []);

  const deletePenalty = useCallback((id: string) => {
    setData((prev) => ({ ...prev, penalties: (prev.penalties || []).filter((p) => p.id !== id) }));
  }, []);

  // ---- v3 rewards ----
  const addReward = useCallback((title: string, requirementType: RewardRequirement, requirementValue: number, subject?: string) => {
    const item: Reward = {
      id: createId('rwd'),
      title: title.trim().slice(0, 120),
      requirementType,
      requirementValue: Math.max(1, Math.round(requirementValue)),
      subject: subject?.trim().slice(0, 120),
      claimed: false,
      createdAt: clockNow().toISOString(),
    };
    setData((prev) => ({ ...prev, rewards: [item, ...(prev.rewards || [])] }));
    return item.id;
  }, []);

  const deleteReward = useCallback((id: string) => {
    setData((prev) => ({ ...prev, rewards: (prev.rewards || []).filter((r) => r.id !== id) }));
  }, []);

  const claimReward = useCallback((id: string) => {
    setData((prev) => ({ ...prev, rewards: (prev.rewards || []).map((r) => (r.id === id ? { ...r, claimed: true, claimedAt: clockNow().toISOString() } : r)) }));
  }, []);

  // ---- v3 fasting ----
  const setFasting = useCallback((patch: Partial<FastingState>) => {
    setData((prev) => ({ ...prev, fasting: { ...createEmptyData().fasting!, ...(prev.fasting || {}), ...patch } }));
  }, []);

  const logFast = useCallback((hours: number, dateKey = toDateKey()) => {
    setData((prev) => ({
      ...prev,
      fastLogs: { ...prev.fastLogs, [dateKey]: { hours: Math.max(0, Math.min(48, Math.round(hours * 10) / 10)), endedAt: clockNow().toISOString() } },
    }));
  }, []);

  const clearFast = useCallback((dateKey: string) => {
    setData((prev) => {
      const next = { ...prev.fastLogs };
      delete next[dateKey];
      return { ...prev, fastLogs: next };
    });
  }, []);

  // ---- v3 workout plan ----
  const setWorkoutPlan = useCallback((plan: WorkoutPlan | null) => {
    setData((prev) => ({ ...prev, workoutPlan: plan }));
  }, []);

  // ---- v3 day plan ----
  const setDayPlan = useCallback((dateKey: string, items: DayPlanItem[]) => {
    setData((prev) => {
      const next = { ...prev.dayPlans };
      if (items.length === 0) delete next[dateKey];
      else next[dateKey] = items;
      // Keep only the current + previous week of plans so storage stays small.
      const cutoff = wall();
      cutoff.setDate(cutoff.getDate() - 14);
      const cutKey = toDateKey(cutoff);
      for (const key of Object.keys(next)) if (key < cutKey) delete next[key];
      return { ...prev, dayPlans: next };
    });
  }, []);

  // ---- v3 agent memory ----
  const rememberFact = useCallback((fact: string, category: AgentMemoryCategory, source: AgentMemoryEntry['source'] = 'ai', importance = 50) => {
    const clean = fact.trim().replace(/\s+/g, ' ').slice(0, 200);
    if (clean.length < 3) return null;
    setData((prev) => {
      const existing = prev.agentMemory || [];
      const lower = clean.toLowerCase();
      const match = existing.find((e) => e.fact.toLowerCase() === lower || e.fact.toLowerCase().includes(lower) || lower.includes(e.fact.toLowerCase()));
      if (match) {
        return { ...prev, agentMemory: existing.map((e) => (e.id === match.id ? { ...e, fact: clean, category, importance: Math.max(e.importance || 0, importance) } : e)) };
      }
      return { ...prev, agentMemory: [{ id: createId('mem'), fact: clean, category, source, importance, createdAt: clockNow().toISOString() }, ...existing].slice(0, AGENT_MEMORY_MAX) };
    });
    return clean;
  }, []);

  const forgetFact = useCallback((match: string) => {
    const lower = match.trim().toLowerCase();
    setData((prev) => ({ ...prev, agentMemory: (prev.agentMemory || []).filter((e) => !(e.id === match || e.fact.toLowerCase().includes(lower))) }));
  }, []);

  // ---- v3 weekly review, audits, refill, shopping ----
  const addWeeklyReview = useCallback((review: Omit<WeeklyReview, 'id' | 'createdAt'>) => {
    const item: WeeklyReview = { ...review, id: createId('rev'), createdAt: clockNow().toISOString() };
    setData((prev) => ({ ...prev, weeklyReviews: [item, ...(prev.weeklyReviews || []).filter((r) => r.weekKey !== review.weekKey)] }));
    return item.id;
  }, []);

  const deleteWeeklyReview = useCallback((id: string) => {
    setData((prev) => ({ ...prev, weeklyReviews: (prev.weeklyReviews || []).filter((r) => r.id !== id) }));
  }, []);

  const setReviewScript = useCallback((reviewId: string, scriptId: string) => {
    setData((prev) => ({ ...prev, weeklyReviews: (prev.weeklyReviews || []).map((r) => (r.id === reviewId ? { ...r, scriptId } : r)) }));
  }, []);

  const bumpAudit = useCallback((dateKey = toDateKey()) => {
    setData((prev) => ({ ...prev, audits: { ...prev.audits, [dateKey]: ((prev.audits || {})[dateKey] || 0) + 1 } }));
  }, []);

  const setRefillNotified = useCallback((medicineId: string, stock: number) => {
    setData((prev) => ({ ...prev, refill: { notifiedAtStock: { ...(prev.refill?.notifiedAtStock || {}), [medicineId]: stock } } }));
  }, []);

  const addShoppingItem = useCallback((item: string) => {
    const clean = item.trim().slice(0, 120);
    if (!clean) return;
    setData((prev) => {
      const list = prev.shopping || [];
      if (list.some((x) => x.toLowerCase() === clean.toLowerCase())) return prev;
      return { ...prev, shopping: [clean, ...list].slice(0, 60) };
    });
  }, []);

  const removeShoppingItem = useCallback((item: string) => {
    setData((prev) => ({ ...prev, shopping: (prev.shopping || []).filter((x) => x !== item) }));
  }, []);

  const clearShopping = useCallback(() => setData((prev) => ({ ...prev, shopping: [] })), []);

  /** Replaces the whole data set with an already-shaped object (onboarding pack merge). */
  const replaceData = useCallback((next: CoreData) => setData(next), []);

  // Memoised so consumers that list `store` in effect deps only re-run when data actually changes.
  return useMemo(
    () => ({
    data,
    updateSettings,
    toggleModule,
    toggleTheme,
    addHabit,
    deleteHabit,
    setHabitValue,
    toggleHabit,
    updateDailyMetrics,
    addWater,
    resetWater,
    removeWaterDrink,
    addWorkoutMinutes,
    addCounter,
    stepCounter,
    resetCounter,
    deleteCounter,
    addTask,
    toggleTask,
    deleteTask,
    addGoal,
    updateGoalProgress,
    toggleMilestone,
    addMilestone,
    deleteGoal,
    toggleRoutineStep,
    resetRoutine,
    addRoutineStep,
    deleteRoutineStep,
    addRoutine,
    // ---- v8 ----
    updateRoutine,
    updateRoutineStep,
    reorderRoutineStep,
    resetAllRoutines,
    logRoutineNudge,
    addScheduleEvent,
    updateScheduleEvent,
    deleteScheduleEvent,
    toggleScheduleDone,
    applyScheduleMoves,
    toggleSkincareStep,
    addSkincareStep,
    updateSkincareStep,
    deleteSkincareStep,
    resetSkincareSteps,
    addReminder,
    toggleReminder,
    deleteReminder,
    markReminderTriggered,
    disableReminders,
    snoozeReminder,
    restoreDefaultReminders,
    logFocusSession,
    addJournalEntry,
    deleteJournalEntry,
    addMeal,
    deleteMeal,
    toggleCareCheck,
    addScreenTimeMinutes,
    exportData,
    importData,
    resetToEmpty,
    restoreSampleData,
    saveMorningContract,
    saveNightAudit,
    addTriggerLog,
    exportEncrypted,
    appendRankLog,
    clearAiLines,
    deleteTriggerLog,
    addProofPhoto,
    updateProofVerification,
    deleteProofPhoto,
    addExpense,
    deleteExpense,
    toggleNoSpendDay,
    addMeasurement,
    deleteMeasurement,
    startChallenge,
    checkInChallengeDay,
    restChallengeDay,
    restartChallenge,
    abandonChallenge,
    deleteChallenge,
    linkChallengePhoto,
    settleChallenges,
    saveDayReview,
    setHabitDetail,
    recordExerciseOverload,
    addQuitHabit,
    deleteQuitHabit,
    recordCravingDefeated,
    resetQuitHabit,
    updateQuitHabit,
    toggleBooster,
    addHealthBooster,
    deleteHealthBooster,
    setBedStatus,
    recordBedEscape,
    updateBedEscapeSettings,
    addOutOfBedMinutes,
    logShampooWash,
    removeShampooWash,
    setShampooCadence,
    addBook,
    logBookPages,
    deleteBook,
    addCustomAlarm,
    updateCustomAlarm,
    deleteCustomAlarm,
    recordWorkoutSetLog,
    deleteWorkoutLog,
    // v2
    addMedicine,
    updateMedicine,
    deleteMedicine,
    logDose,
    addMusicTrack,
    updateMusicTrack,
    deleteMusicTrack,
    addScript,
    updateScript,
    deleteScript,
    recordScriptPlayed,
    addActivitySample,
    deleteActivitySample,
    clearActivity,
    setAiLine,
    setAiLines,
    logAppUsage,
    mergeAppUsage,
    setQuitPlan,
    // v3
    addStake,
    updateStake,
    deleteStake,
    setStakeVerdict,
    logPenalty,
    deletePenalty,
    addReward,
    deleteReward,
    claimReward,
    setFasting,
    logFast,
    clearFast,
    setWorkoutPlan,
    setDayPlan,
    rememberFact,
    forgetFact,
    addWeeklyReview,
    setReviewScript,
    deleteWeeklyReview,
    bumpAudit,
    setRefillNotified,
    addShoppingItem,
    removeShoppingItem,
    clearShopping,
    replaceData,
    // v5
    updateReminder,
    logReminderOutcome,
    markMissedReminders,
    recordScoreSample,
    recordAlarmSolved,
    recordAlarmMissed,
    addTrainingSlot,
    addHabitFromPreset,
    updateHabit,
    renewQuitPledge,
    celebrateQuitMilestones,
    removePrebuiltItems,
    // v9
    updateBook,
    addBookPage,
    updateBookPage,
    removeBookPage,
    logCoachInitiative,
    undoCoachInitiative,
    setAvatar,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data]
  );
}
