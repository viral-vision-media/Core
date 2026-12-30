import { useCallback, useEffect, useState } from 'react';
import { createEmptyData, createSeedData } from '../data/seed';
import {
  BedEscapeState,
  BodyMeasurement,
  ChallengeState,
  CoreData,
  Counter,
  DailyChecklist,
  DailyMetrics,
  ExpenseEntry,
  FocusSession,
  Goal,
  Habit,
  HealthBooster,
  JournalEntry,
  MAX_WATER_ML,
  MealEntry,
  ModuleToggles,
  NightAudit,
  ProofCategory,
  QuitHabit,
  Reminder,
  Routine,
  Task,
  TriggerLog,
  UserSettings,
  VoiceName,
} from '../types/core';
import { createId, emptyDailyMetrics, toDateKey } from '../utils/date';

const VALID_MALE_VOICES = new Set<VoiceName>(['Charon', 'Fenrir', 'Puck']);

const STORAGE_KEY = 'core_self_improvement_v1';

function loadInitialData(): CoreData {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createSeedData();
    const parsed = JSON.parse(raw) as Partial<CoreData>;
    if (!parsed || typeof parsed !== 'object' || !parsed.settings) {
      return createSeedData();
    }
    const fallback = createEmptyData(parsed.settings.name || 'Friend');
    const rawVoice = parsed.settings.voiceName as string | undefined;
    const safeVoice: VoiceName = VALID_MALE_VOICES.has(rawVoice as VoiceName)
      ? (rawVoice as VoiceName)
      : 'Charon';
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
        ttsEngine: parsed.settings.ttsEngine || 'local',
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
      reminders:
        Array.isArray(parsed.reminders) && parsed.reminders.length > 0
          ? parsed.reminders
          : createSeedData().reminders,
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
      exerciseOverload:
        parsed.exerciseOverload && typeof parsed.exerciseOverload === 'object'
          ? parsed.exerciseOverload
          : {},
      quitHabits:
        Array.isArray(parsed.quitHabits) && parsed.quitHabits.length > 0
          ? parsed.quitHabits
          : createEmptyData().quitHabits,
      healthBoosters:
        Array.isArray(parsed.healthBoosters) && parsed.healthBoosters.length > 0
          ? parsed.healthBoosters
          : createEmptyData().healthBoosters,
      boosterLogs:
        parsed.boosterLogs && typeof parsed.boosterLogs === 'object' ? parsed.boosterLogs : {},
      bedEscape:
        parsed.bedEscape && typeof parsed.bedEscape === 'object'
          ? {
              inBedNow: Boolean(parsed.bedEscape.inBedNow),
              lastStatusAt: parsed.bedEscape.lastStatusAt || new Date().toISOString(),
              escapesToday: parsed.bedEscape.escapesToday || {},
              minutesOutToday: parsed.bedEscape.minutesOutToday || {},
              phoneOutOfBedRule: parsed.bedEscape.phoneOutOfBedRule ?? true,
              noTvInBedRule: parsed.bedEscape.noTvInBedRule ?? true,
              bedEscapeStreak: parsed.bedEscape.bedEscapeStreak || 0,
              lastEscapeDate: parsed.bedEscape.lastEscapeDate || '',
              bedAlertIntervalMin: parsed.bedEscape.bedAlertIntervalMin || 45,
            }
          : createEmptyData().bedEscape,
    };
  } catch {
    return createSeedData();
  }
}

export function useCoreStore() {
  const [data, setData] = useState<CoreData>(loadInitialData);

  // Persist to localStorage whenever state updates
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // Storage full or unavailable
    }
  }, [data]);

  // Sync theme and lite-mode classes on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (data.settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    root.classList.toggle('lite-mode', Boolean(data.settings.liteMode));
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', data.settings.theme === 'dark' ? '#0B0F14' : '#0D9488');
    }
  }, [data.settings.theme, data.settings.liteMode]);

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
    setData((prev) => {
      const nextSettings = { ...prev.settings, ...patch };
      if (patch.waterGoalMl !== undefined) {
        nextSettings.waterGoalMl = Math.min(MAX_WATER_ML, Math.max(500, patch.waterGoalMl));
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
  const addWater = useCallback((dateKey: string, amountMl: number) => {
    setData((prev) => {
      const current = prev.dailyLogs[dateKey] || emptyDailyMetrics();
      const nextWater = Math.min(MAX_WATER_ML, Math.max(0, current.waterMl + amountMl));
      return {
        ...prev,
        dailyLogs: {
          ...prev.dailyLogs,
          [dateKey]: { ...current, waterMl: nextWater },
        },
      };
    });
  }, []);

  // Counters
  const addCounter = useCallback((counter: Omit<Counter, 'id' | 'updatedAt' | 'startedAt'>) => {
    const now = new Date().toISOString();
    const next: Counter = {
      ...counter,
      id: createId('cnt'),
      startedAt: now,
      updatedAt: now,
    };
    setData((prev) => ({ ...prev, counters: [next, ...prev.counters] }));
  }, []);

  const stepCounter = useCallback((id: string, delta: number) => {
    const now = new Date().toISOString();
    setData((prev) => ({
      ...prev,
      counters: prev.counters.map((c) =>
        c.id === id ? { ...c, value: Math.max(0, c.value + delta), updatedAt: now } : c
      ),
    }));
  }, []);

  const resetCounter = useCallback((id: string) => {
    const now = new Date().toISOString();
    setData((prev) => ({
      ...prev,
      counters: prev.counters.map((c) =>
        c.id === id ? { ...c, value: 0, startedAt: now, updatedAt: now } : c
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
    setData((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) =>
        t.id === id
          ? {
              ...t,
              completed: !t.completed,
              completedAt: !t.completed ? new Date().toISOString() : undefined,
            }
          : t
      ),
    }));
  }, []);

  const deleteTask = useCallback((id: string) => {
    setData((prev) => ({ ...prev, tasks: prev.tasks.filter((t) => t.id !== id) }));
  }, []);

  // Goals
  const addGoal = useCallback((goal: Omit<Goal, 'id'>) => {
    setData((prev) => ({ ...prev, goals: [{ ...goal, id: createId('goal') }, ...prev.goals] }));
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
    setData((prev) => ({
      ...prev,
      routines: prev.routines.map((r) =>
        r.id === routineId
          ? {
              ...r,
              steps: r.steps.map((s) => (s.id === stepId ? { ...s, done: !s.done } : s)),
            }
          : r
      ),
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
    setData((prev) => ({
      ...prev,
      routines: [...prev.routines, { ...routine, id: createId('rtn'), lastResetDate: toDateKey() }],
    }));
  }, []);

  // Focus Sessions
  const logFocusSession = useCallback((session: Omit<FocusSession, 'id' | 'completedAt'>) => {
    const next: FocusSession = {
      ...session,
      id: createId('fc'),
      completedAt: new Date().toISOString(),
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
    const next: JournalEntry = {
      ...entry,
      id: createId('jr'),
      createdAt: new Date().toISOString(),
    };
    setData((prev) => ({ ...prev, journal: [next, ...prev.journal] }));
  }, []);

  const deleteJournalEntry = useCallback((id: string) => {
    setData((prev) => ({ ...prev, journal: prev.journal.filter((j) => j.id !== id) }));
  }, []);

  // Meals & Daily Care Checklist
  const addMeal = useCallback((meal: Omit<MealEntry, 'id'>) => {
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

  const importData = useCallback((jsonText: string): { ok: boolean; error?: string } => {
    try {
      const parsed = JSON.parse(jsonText) as CoreData;
      if (!parsed || !parsed.settings || !Array.isArray(parsed.habits)) {
        return { ok: false, error: 'That file does not look like a valid Core backup.' };
      }
      setData(parsed);
      return { ok: true };
    } catch {
      return { ok: false, error: 'Could not read that JSON file.' };
    }
  }, []);

  const resetToEmpty = useCallback(() => {
    setData((prev) => ({
      ...createEmptyData(prev.settings.name),
      settings: {
        ...createEmptyData(prev.settings.name).settings,
        theme: prev.settings.theme,
      },
    }));
  }, []);

  // Reminders
  const addReminder = useCallback((rem: Omit<Reminder, 'id'>) => {
    const next: Reminder = { ...rem, id: createId('rem') };
    setData((prev) => ({ ...prev, reminders: [next, ...prev.reminders] }));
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

  const markReminderTriggered = useCallback((id: string) => {
    const now = new Date().toISOString();
    setData((prev) => ({
      ...prev,
      reminders: prev.reminders.map((r) =>
        r.id === id ? { ...r, lastTriggeredAt: now, snoozedUntil: undefined } : r
      ),
    }));
  }, []);

  const snoozeReminder = useCallback((id: string, minutes = 10) => {
    const until = new Date(Date.now() + minutes * 60000).toISOString();
    setData((prev) => ({
      ...prev,
      reminders: prev.reminders.map((r) =>
        r.id === id ? { ...r, snoozedUntil: until } : r
      ),
    }));
  }, []);

  const restoreDefaultReminders = useCallback(() => {
    const presets = createSeedData().reminders;
    setData((prev) => {
      const existingTitles = new Set(prev.reminders.map((r) => r.title.toLowerCase()));
      const additions = presets.filter((p) => !existingTitles.has(p.title.toLowerCase()));
      return {
        ...prev,
        reminders: [...prev.reminders, ...additions],
      };
    });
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

  const restoreSampleData = useCallback(() => {
    setData((prev) => {
      const sample = createSeedData();
      return {
        ...sample,
        settings: {
          ...sample.settings,
          name: prev.settings.name || sample.settings.name,
          theme: prev.settings.theme,
          voiceName: prev.settings.voiceName,
          autoSpeak: prev.settings.autoSpeak,
          soundAlerts: prev.settings.soundAlerts,
          liteMode: prev.settings.liteMode,
        },
      };
    });
  }, []);

  // Discipline System Actions
  const saveMorningContract = useCallback((dateKey: string, wins: string[], locked = true) => {
    const cleanWins = wins.map((w) => w.trim()).filter(Boolean).slice(0, 3);
    setData((prev) => ({
      ...prev,
      contracts: {
        ...(prev.contracts || {}),
        [dateKey]: {
          date: dateKey,
          wins: cleanWins,
          locked,
          signedAt: new Date().toISOString(),
        },
      },
    }));
  }, []);

  const saveNightAudit = useCallback((audit: Omit<NightAudit, 'createdAt'>) => {
    const now = new Date().toISOString();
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
    const now = new Date();
    const next: TriggerLog = {
      ...trigger,
      id: createId('trg'),
      timestamp: now.toISOString(),
      hour: now.getHours(),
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
    (dateKey: string, category: ProofCategory, dataUrl: string, note = '') => {
      const next = {
        id: createId('prf'),
        date: dateKey,
        category,
        dataUrl,
        note: note.trim(),
        createdAt: new Date().toISOString(),
      };
      setData((prev) => ({
        ...prev,
        // Cap gallery at 14 compressed photos to keep localStorage fast & safe
        proofs: [next, ...(prev.proofs || [])].slice(0, 14),
      }));
    },
    []
  );

  const deleteProofPhoto = useCallback((id: string) => {
    setData((prev) => ({
      ...prev,
      proofs: (prev.proofs || []).filter((p) => p.id !== id),
    }));
  }, []);

  const addExpense = useCallback((entry: Omit<ExpenseEntry, 'id' | 'createdAt'>) => {
    const next: ExpenseEntry = {
      ...entry,
      id: createId('exp'),
      createdAt: new Date().toISOString(),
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

  const startChallenge = useCallback((title: string, targetDays: 7 | 30 | 75, rules: string[]) => {
    const next: ChallengeState = {
      id: createId('chg'),
      title,
      targetDays,
      startDate: toDateKey(),
      rules: rules.filter(Boolean),
      checkIns: {},
      resets: 0,
    };
    setData((prev) => ({ ...prev, challenge: next }));
  }, []);

  const checkInChallengeDay = useCallback((dateKey: string) => {
    setData((prev) => {
      if (!prev.challenge) return prev;
      const done = Boolean(prev.challenge.checkIns[dateKey]);
      return {
        ...prev,
        challenge: {
          ...prev.challenge,
          checkIns: {
            ...prev.challenge.checkIns,
            [dateKey]: !done,
          },
        },
      };
    });
  }, []);

  const resetChallenge = useCallback(() => {
    setData((prev) => {
      if (!prev.challenge) return prev;
      return {
        ...prev,
        challenge: {
          ...prev.challenge,
          startDate: toDateKey(),
          checkIns: {},
          resets: (prev.challenge.resets || 0) + 1,
        },
      };
    });
  }, []);

  const recordExerciseOverload = useCallback((exerciseId: string, stepBonus = 1, reset = false) => {
    const now = new Date().toISOString();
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
      startedAt: new Date().toISOString(),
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
    const now = new Date().toISOString();
    setData((prev) => ({
      ...prev,
      quitHabits: (prev.quitHabits || []).map((q) =>
        q.id === id ? { ...q, startedAt: now, resets: (q.resets || 0) + 1 } : q
      ),
    }));
  }, []);

  const updateQuitHabit = useCallback((id: string, patch: Partial<QuitHabit>) => {
    setData((prev) => ({
      ...prev,
      quitHabits: (prev.quitHabits || []).map((q) => (q.id === id ? { ...q, ...patch } : q)),
    }));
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
    const next: HealthBooster = { ...entry, id: createId('bst') };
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
    const nowIso = new Date().toISOString();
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
    const nowIso = new Date().toISOString();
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
        lastStatusAt: new Date().toISOString(),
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

  return {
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
    addReminder,
    toggleReminder,
    deleteReminder,
    markReminderTriggered,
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
    deleteTriggerLog,
    addProofPhoto,
    deleteProofPhoto,
    addExpense,
    deleteExpense,
    toggleNoSpendDay,
    addMeasurement,
    deleteMeasurement,
    startChallenge,
    checkInChallengeDay,
    resetChallenge,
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
  };
}
