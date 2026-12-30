import { useCallback, useEffect, useState } from 'react';
import { createEmptyData, createSeedData } from '../data/seed';
import {
  CoreData,
  Counter,
  DailyMetrics,
  FocusSession,
  Goal,
  Habit,
  JournalEntry,
  MealEntry,
  ModuleToggles,
  Reminder,
  Routine,
  Task,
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

  // Sync theme class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (data.settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', data.settings.theme === 'dark' ? '#0B0F14' : '#0D9488');
    }
  }, [data.settings.theme]);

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
    setData((prev) => ({
      ...prev,
      settings: { ...prev.settings, ...patch },
    }));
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
      return {
        ...prev,
        dailyLogs: {
          ...prev.dailyLogs,
          [dateKey]: { ...current, ...patch },
        },
      };
    });
  }, []);

  const addWater = useCallback((dateKey: string, amountMl: number) => {
    setData((prev) => {
      const current = prev.dailyLogs[dateKey] || emptyDailyMetrics();
      return {
        ...prev,
        dailyLogs: {
          ...prev.dailyLogs,
          [dateKey]: { ...current, waterMl: Math.max(0, current.waterMl + amountMl) },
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
    (
      dateKey: string,
      field: 'bath' | 'skincareAm' | 'skincarePm' | 'makeBed' | 'openWindows' | 'cleanRoom',
      value?: boolean
    ) => {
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
  };
}
