import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  Ban,
  BarChart3,
  BatteryCharging,
  BatteryLow,
  Bell,
  BookOpen,
  CheckSquare,
  Download,
  Droplets,
  Dumbbell,
  Flag,
  Flame,
  Hash,
  Home,
  Mic,
  Moon,
  Repeat,
  Settings,
  Shield,
  Sun,
  Timer,
  Utensils,
  Wind,
  X,
} from 'lucide-react';
import { BottomDock } from './components/BottomDock';
import { ActiveLockAlert, DisciplineLockModal } from './components/DisciplineLockModal';
import { getRandomStoicQuote } from './data/stoic';
import { useBattery } from './hooks/useBattery';
import { useOnlineStatus, usePWAInstall } from './hooks/usePWAInstall';
import { useWeather } from './hooks/useWeather';
import { useCoreStore } from './store/useCoreStore';
import { aiRequest, isNativeApp } from './services/ai';
import {
  ensureNotificationPermission,
  hashId,
  type ScheduledNotification,
  onAppResume,
  onBackButton,
  onNotificationTap,
  syncScheduledNotifications,
} from './services/native';
import { createSchedulerState, runSchedulerTick } from './utils/scheduler';
import { formatFocusClock, useFocusTimer } from './utils/focusTimer';
import { assetUrl } from './utils/assetUrl';
import {
  CoreData,
  CustomAlarm,
  DailyChecklist,
  HabitCategory,
  MealType,
  NavTab,
  Reminder,
  ReminderCategory,
  TaskPriority,
} from './types/core';
import {
  playBatteryAlertTone,
  playHourlyChime,
  playReminderChime,
  speakCoachSpeech,
  startAlarmSound,
  stopActiveSpeech,
  stopAlarmSound,
  unlockAudio,
} from './utils/audio';
import {
  addDays,
  emptyDailyMetrics,
  formatTime12h,
  isHabitComplete,
  isWithinSleepWindow,
  toDateKey,
} from './utils/date';
import { getAlarmAudio } from './utils/mediaDb';
import { buildVoiceBriefingText } from './utils/discipline';
import { TodayView } from './views/TodayView';
import type { AgentAction } from './views/AgentView';

// Heavy pages and overlays are split into their own chunks and loaded on first visit,
// so the Home screen paints with a small initial download.
const BedEscapeModal = lazy(() => import('./components/BedEscapeModal').then((m) => ({ default: m.BedEscapeModal })));
const InstallModal = lazy(() => import('./components/InstallModal').then((m) => ({ default: m.InstallModal })));
const PagesHubModal = lazy(() => import('./components/PagesHubModal').then((m) => ({ default: m.PagesHubModal })));
const PanicResetModal = lazy(() => import('./components/PanicResetModal').then((m) => ({ default: m.PanicResetModal })));
const AddictionPage = lazy(() => import('./views/AddictionPage').then((m) => ({ default: m.AddictionPage })));
const AgentView = lazy(() => import('./views/AgentView').then((m) => ({ default: m.AgentView })));
const BreathingPage = lazy(() => import('./views/BreathingPage').then((m) => ({ default: m.BreathingPage })));
const ChartsView = lazy(() => import('./views/ChartsView').then((m) => ({ default: m.ChartsView })));
const DisciplinePage = lazy(() => import('./views/DisciplinePage').then((m) => ({ default: m.DisciplinePage })));
const GymPage = lazy(() => import('./views/GymPage').then((m) => ({ default: m.GymPage })));
const MealsPage = lazy(() => import('./views/MealsPage').then((m) => ({ default: m.MealsPage })));
const MoreView = lazy(() => import('./views/MoreView').then((m) => ({ default: m.MoreView })));
const RemindersPage = lazy(() => import('./views/RemindersPage').then((m) => ({ default: m.RemindersPage })));
const SleepPage = lazy(() => import('./views/SleepPage').then((m) => ({ default: m.SleepPage })));
const TasksView = lazy(() => import('./views/TasksView').then((m) => ({ default: m.TasksView })));
const TimersPage = lazy(() => import('./views/TimersPage').then((m) => ({ default: m.TimersPage })));
const TrackersView = lazy(() => import('./views/TrackersView').then((m) => ({ default: m.TrackersView })));
const WaterPage = lazy(() => import('./views/WaterPage').then((m) => ({ default: m.WaterPage })));

function PageFallback() {
  return (
    <div className="flex items-center justify-center py-24" role="status" aria-label="Loading page">
      <span className="w-8 h-8 rounded-full border-2 border-teal-500 border-t-transparent animate-spin" />
    </div>
  );
}

const SIDEBAR_GROUPS: Array<{
  title: string;
  items: Array<{ id: NavTab; label: string; icon: typeof Home }>;
}> = [
  {
    title: 'Overview',
    items: [
      { id: 'today', label: 'Home', icon: Home },
      { id: 'discipline', label: 'Discipline HQ', icon: Shield },
      { id: 'quit', label: 'Quit & Bed Escape', icon: Ban },
      { id: 'ai', label: 'AI Voice Coach', icon: Mic },
    ],
  },
  {
    title: 'Daily Growth',
    items: [
      { id: 'habits', label: 'Habits', icon: Flame },
      { id: 'counters', label: 'Counters', icon: Hash },
      { id: 'tasks', label: 'To-Do Tasks', icon: CheckSquare },
      { id: 'routines', label: 'Routines', icon: Repeat },
      { id: 'goals', label: 'Life Goals', icon: Flag },
    ],
  },
  {
    title: 'Body & Discipline',
    items: [
      { id: 'water', label: 'Water Intake', icon: Droplets },
      { id: 'meals', label: 'Meals & Care', icon: Utensils },
      { id: 'breathing', label: 'Breathing', icon: Wind },
      { id: 'gym', label: 'Workout & Yoga', icon: Dumbbell },
      { id: 'sleep', label: 'Sleep & Alarm', icon: Moon },
      { id: 'timers', label: 'Timers & HIIT', icon: Timer },
      { id: 'reminders', label: 'Reminders', icon: Bell },
    ],
  },
  {
    title: 'Insights & Tools',
    items: [
      { id: 'charts', label: 'Charts & Growth', icon: BarChart3 },
      { id: 'focus', label: 'Focus Timer', icon: Timer },
      { id: 'journal', label: 'Journal', icon: BookOpen },
      { id: 'settings', label: 'Settings & Install', icon: Settings },
    ],
  },
];

const VALID_TABS = new Set<NavTab>([
  'today',
  'discipline',
  'quit',
  'habits',
  'counters',
  'tasks',
  'routines',
  'goals',
  'water',
  'meals',
  'breathing',
  'gym',
  'sleep',
  'timers',
  'reminders',
  'ai',
  'charts',
  'focus',
  'journal',
  'settings',
]);

/**
 * Builds the list of Android local notifications to schedule for the next 7 days so alarms and
 * reminders still reach the user when Core is in the background or the screen is off.
 */
function buildNotificationPlan(d: CoreData): ScheduledNotification[] {
  const items: ScheduledNotification[] = [];
  const now = new Date();
  const name = d.settings.name || 'Champion';
  const addForDays = (idKey: string, time: string, title: string, body: string, extra: Record<string, string>) => {
    const [h, m] = time.split(':').map((n) => Number(n) || 0);
    for (let i = 0; i < 7; i++) {
      const at = new Date(now);
      at.setDate(at.getDate() + i);
      at.setHours(h, m, 0, 0);
      items.push({ id: hashId(`${idKey}_${i}_${at.toDateString()}`), title, body, at, extra });
    }
  };
  if (d.settings.alarmEnabled && d.settings.wakeTime) {
    addForDays('wake', d.settings.wakeTime, `⏰ Core Alarm — ${d.settings.alarmLabel || 'Rise & Win'}`, `Wake up, ${name}. Solve the challenge to silence it.`, { coreAlarm: '1' });
  }
  for (const alm of d.customAlarms || []) {
    if (alm.enabled && alm.time && !(d.settings.alarmEnabled && alm.time === d.settings.wakeTime)) {
      addForDays(`alm_${alm.id}`, alm.time, `⏰ Core Alarm — ${alm.label}`, `Tap to start: ${alm.label}.`, { coreAlarm: '1', alarmId: alm.id });
    }
  }
  for (const rem of d.reminders) {
    if (rem.enabled && rem.intervalMinutes <= 0 && rem.time) {
      addForDays(`rem_${rem.id}`, rem.time, `Core — ${rem.category}`, rem.title, { reminderId: rem.id });
    }
  }
  for (const slot of d.settings.trainingSchedule || []) {
    if (slot.enabled && slot.time) {
      addForDays(`slot_${slot.id}`, slot.time, `Core — ${slot.label} Training`, `${slot.discipline} session starts now.`, { reminderId: `slot_${slot.id}` });
    }
  }
  return items;
}

export default function App() {
  const store = useCoreStore();
  const { data } = store;
  // Latest data/callbacks for timers that must not be re-created on every render.
  const dataRef = useRef(data);
  dataRef.current = data;
  const schedStateRef = useRef(createSchedulerState());
  const fireReminderRef = useRef<(rem: Reminder) => void>(() => undefined);
  const triggerAlarmRef = useRef<(alm?: CustomAlarm) => void>(() => undefined);
  const speakTextRef = useRef<(text: string) => void>(() => undefined);
  const lockAlertRef = useRef<ActiveLockAlert | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('today');
  const [selectedDate, setSelectedDate] = useState<string>(toDateKey());
  const [showInstallModal, setShowInstallModal] = useState(false);
  const [showPagesHub, setShowPagesHub] = useState(false);
  const [showPanicModal, setShowPanicModal] = useState(false);
  const [showBedEscapeModal, setShowBedEscapeModal] = useState(false);
  const [activeAlert, setActiveAlert] = useState<Reminder | null>(null);
  const [lockAlert, setLockAlert] = useState<ActiveLockAlert | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [speakingStoic, setSpeakingStoic] = useState(false);

  const battery = useBattery();
  const weather = useWeather();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const isOnline = useOnlineStatus();

  const lastAlarmDateRef = useRef('');
  const firedCustomAlarmsRef = useRef<Set<string>>(new Set());
  const lastHourChimeRef = useRef('');
  const lastTrainingSlotRef = useRef('');
  const batteryLastAlertMsRef = useRef(0);
  const batterySilencedRef = useRef(false);
  const screenTimeLastWarnMsRef = useRef(0);
  const bedLastAlertMsRef = useRef(0);
  const nightWarnedRef = useRef(false);

  const navigate = useCallback((tab: NavTab) => {
    setActiveTab(tab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  // Unlock Web Audio cleanly on first user interaction so alarms & pours play reliably on mobile
  useEffect(() => {
    const unlock = () => unlockAudio();
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  // Keep a crisp 12-hour app clock ticking
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Request AI-generated Stoic / discipline check-in line
  const requestStoicAI = useCallback(
    async (occasion = 'daily discipline reset'): Promise<string | null> => {
      try {
        const latest = dataRef.current;
        const today = toDateKey();
        const metrics = latest.dailyLogs[today] || emptyDailyMetrics();
        const doneHabits = latest.habits.filter((h) => isHabitComplete(h, latest.habitLogs[today]?.[h.id])).length;
        const summary = `${doneHabits}/${latest.habits.length} habits, ${metrics.waterMl}ml water, ${metrics.workoutMinutes}m workout`;
        const json = await aiRequest<{ text?: string }>('/api/voice/stoic', {
          occasion,
          timeText: formatTime12h(new Date()),
          name: latest.settings.name,
          battery: battery.level,
          summary,
        }, 20000);
        return json.text?.trim() || null;
      } catch {
        return null;
      }
    },
    [battery.level]
  );

  // Speak naturally via configured lightweight local male TTS, Hybrid, or Gemini TTS
  const speakText = useCallback(
    async (text: string) => {
      setSpeakingStoic(true);
      try {
        await speakCoachSpeech(
          text,
          data.settings,
          'Deep, calm, authoritative, grounded male Stoic mentor voice',
          { isCue: true }
        );
      } finally {
        setSpeakingStoic(false);
      }
    },
    [data.settings]
  );

  // Speak live 12-hour time + Stoic / AI discipline briefing
  const speakBriefing = useCallback(
    async (customText?: string) => {
      if (customText) {
        await speakText(customText);
        return;
      }
      setSpeakingStoic(true);
      const timeStr = formatTime12h(new Date());
      const aiLine = await requestStoicAI('time check and Stoic discipline nudge');
      const fallback = getRandomStoicQuote();
      const line = aiLine || `It is ${timeStr}. ${fallback.text} Remember: stay disciplined.`;
      await speakText(line);
    },
    [requestStoicAI, speakText]
  );

  const stopSpeaking = useCallback(() => {
    stopActiveSpeech();
    setSpeakingStoic(false);
  }, []);

  useEffect(() => {
    speakTextRef.current = speakText;
  }, [speakText]);

  // Persistent Focus timer: sessions keep counting on every page and log themselves on completion.
  const focusTimer = useFocusTimer({
    onLogSession: store.logFocusSession,
    onLockWarning: (message) => {
      void speakCoachSpeech(message, dataRef.current.settings, undefined, { isCue: true });
    },
  });

  // Non-alarm alerts must never replace a ringing alarm lock (that would hand the user a 1-tap dismiss).
  const pushLockAlert = useCallback((next: ActiveLockAlert) => {
    setLockAlert((prev) => (prev?.kind === 'alarm' && next.kind !== 'alarm' ? prev : next));
  }, []);

  const fireReminder = useCallback(
    (rem: Reminder) => {
      const q = getRandomStoicQuote();
      if (data.settings.soundAlerts) {
        playReminderChime();
      }
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try {
          new Notification(`Core — ${rem.category}`, {
            body: `${rem.title} (${formatTime12h(new Date())})`,
            icon: assetUrl('/pwa-192x192.png'),
          });
        } catch {
          // Ignore notification restrictions inside iframes
        }
      }

      if (data.settings.strictCheckIn && rem.strict) {
        pushLockAlert({
          kind: 'reminder',
          title: rem.title,
          message: `It’s ${formatTime12h(new Date())}. Complete this ${rem.category.toLowerCase()} check-in before moving on.`,
          reminder: rem,
          quote: `${q.text} — ${q.author}`,
        });
      } else {
        setActiveAlert(rem);
      }

      if (data.settings.stoicAutoVoice && rem.speakAI) {
        const todayKey = toDateKey();
        const metrics = data.dailyLogs[todayKey] || emptyDailyMetrics();
        const care = metrics.dailyChecklist || {};
        const logs = data.workoutLogs || [];
        const pushToday = logs
          .filter((w) => w.date === todayKey && w.exerciseName.toLowerCase().includes('push'))
          .reduce((s, w) => s + w.amount, 0);
        const push10Ago = logs
          .filter((w) => w.date === addDays(todayKey, -10) && w.exerciseName.toLowerCase().includes('push'))
          .reduce((s, w) => s + w.amount, 0);
        const weatherSummary =
          weather.tempC !== null ? `${weather.tempC}°C ${weather.condition}` : 'Not available';
        const snapshot = [
          `Water: ${metrics.waterMl}/${data.settings.waterGoalMl}ml, Workout: ${metrics.workoutMinutes}m`,
          `Push-Ups today: ${pushToday} vs 10 days ago: ${push10Ago}`,
          `Brush AM/Eve/Night: ${care.brushAm ? 'Y' : 'N'}/${care.brushEve ? 'Y' : 'N'}/${care.brushNight ? 'Y' : 'N'}, Face Wash AM/Eve/Night: ${care.faceWashAm ? 'Y' : 'N'}/${care.faceWashEve ? 'Y' : 'N'}/${care.faceWashNight ? 'Y' : 'N'}`,
          `Pages read today: ${metrics.pagesRead || 0}, Proof photos: ${(data.proofs || []).length}`,
        ].join(' | ');

        aiRequest<{ text?: string }>(
          '/api/coach/dynamic-reminder',
          {
            name: data.settings.name,
            title: rem.title,
            category: rem.category,
            timeText: formatTime12h(new Date()),
            weatherSummary,
            snapshot,
          },
          20000
        )
          .catch(() => null)
          .then((json: { text?: string } | null) => {
            const spoken = json?.text?.trim();
            if (spoken) {
              return speakText(spoken);
            }
            return requestStoicAI(`${rem.category} reminder: ${rem.title}`).then((line) =>
              speakText(line || `${rem.title}. ${q.text}`)
            );
          })
          .catch(() => {
            speakText(`${rem.title}. ${q.text}`);
          });
      }
    },
    [
      data.dailyLogs,
      data.proofs,
      data.settings.name,
      data.settings.soundAlerts,
      data.settings.stoicAutoVoice,
      data.settings.strictCheckIn,
      data.settings.waterGoalMl,
      data.workoutLogs,
      pushLockAlert,
      requestStoicAI,
      speakText,
      weather.condition,
      weather.tempC,
    ]
  );

  const triggerAlarm = useCallback(
    async (customAlarm?: CustomAlarm) => {
      if (data.settings.soundAlerts) {
        const songId = customAlarm?.soundId || data.settings.alarmSoundId;
        const boost = customAlarm?.boostGain ?? data.settings.alarmBoostGain ?? 2.4;
        const storedSong = songId ? await getAlarmAudio(songId).catch(() => null) : null;
        startAlarmSound(storedSong?.dataUrl, boost);
      }
      const q = getRandomStoicQuote();
      setLockAlert({
        kind: 'alarm',
        title: customAlarm?.label || data.settings.alarmLabel || 'Rise & win the morning',
        message:
          'This boosted alarm rings with overdrive loudness and no snooze. Solve 3 math checks or type I AM AWAKE to silence it.',
        quote: `${q.text} — ${q.author}`,
        alarmEndsAt: Date.now() + 30 * 60 * 1000,
      });
      if (data.settings.stoicAutoVoice) {
        requestStoicAI(
          `strong alarm wake-up briefing (${customAlarm?.label || 'morning wake-up'}) urging the man to get out of bed right now`
        ).then((line) => {
          if (line) speakText(line);
        });
      }
    },
    [
      data.settings.alarmBoostGain,
      data.settings.alarmLabel,
      data.settings.alarmSoundId,
      data.settings.soundAlerts,
      data.settings.stoicAutoVoice,
      requestStoicAI,
      speakText,
    ]
  );

  useEffect(() => {
    lockAlertRef.current = lockAlert;
  }, [lockAlert]);

  useEffect(() => {
    fireReminderRef.current = fireReminder;
  }, [fireReminder]);

  useEffect(() => {
    triggerAlarmRef.current = triggerAlarm;
  }, [triggerAlarm]);

  // Auto-stop unstoppable alarm after full 30-minute ring window
  useEffect(() => {
    if (lockAlert?.kind === 'alarm' && lockAlert.alarmEndsAt && now.getTime() >= lockAlert.alarmEndsAt) {
      stopAlarmSound();
      setLockAlert(null);
    }
  }, [lockAlert, now]);

  // Late-night phone guard (warns once per session if opened inside sleep window)
  useEffect(() => {
    if (!data.settings.nightGuard || nightWarnedRef.current) return;
    if (isWithinSleepWindow(new Date(), data.settings.bedTime, data.settings.wakeTime)) {
      nightWarnedRef.current = true;
      const timer = window.setTimeout(() => {
        const q = getRandomStoicQuote();
        pushLockAlert({
          kind: 'night',
          title: 'You should be resting right now',
          message: `Your sleep window started. Put the phone down soon so tomorrow starts sharp and disciplined.`,
          quote: `${q.text} — ${q.author}`,
        });
        if (data.settings.stoicAutoVoice) {
          requestStoicAI('late night phone usage warning urging user to sleep').then((line) => {
            if (line) speakText(line);
          });
        }
      }, 1500);
      return () => window.clearTimeout(timer);
    }
  }, [data.settings.bedTime, data.settings.nightGuard, data.settings.stoicAutoVoice, data.settings.wakeTime, pushLockAlert, requestStoicAI, speakText]);

  // Repeated low-battery voice & modal alert (every 5 minutes while <= 20% and not charging)
  useEffect(() => {
    if (!data.settings.batteryAlerts) return;
    if (!battery.low || battery.charging) {
      batterySilencedRef.current = false;
      batteryLastAlertMsRef.current = 0;
      return;
    }

    const alertBattery = () => {
      if (batterySilencedRef.current || battery.level === null) return;
      batteryLastAlertMsRef.current = Date.now();
      if (data.settings.soundAlerts) playBatteryAlertTone();
      pushLockAlert({
        kind: 'battery',
        title: `Battery is low (${battery.level}%)`,
        message: 'Plug in your charger now so your reminders and morning alarm stay alive. This alert repeats every 5 minutes until charging.',
      });
      if (data.settings.stoicAutoVoice) {
        speakText(
          `Heads up ${data.settings.name}. Your battery is at ${battery.level} percent. Please plug in your charger now.`
        );
      }
    };

    if (Date.now() - batteryLastAlertMsRef.current > 4.5 * 60 * 1000) {
      alertBattery();
    }

    const repeatId = window.setInterval(alertBattery, 5 * 60 * 1000);
    return () => window.clearInterval(repeatId);
  }, [battery.charging, battery.level, battery.low, data.settings.batteryAlerts, data.settings.name, data.settings.soundAlerts, data.settings.stoicAutoVoice, pushLockAlert, speakText]);

  // Active Screen-Time Meter & Overuse Discipline Warning (stable interval — refs only, never re-created)
  useEffect(() => {
    const id = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      const latest = dataRef.current;
      const todayKey = toDateKey();
      store.addScreenTimeMinutes(todayKey, 1);
      store.addOutOfBedMinutes(todayKey, 1);

      const bed = latest.bedEscape;
      const curHour = new Date().getHours();
      if (
        bed?.inBedNow &&
        curHour >= 7 &&
        curHour < 22 &&
        Date.now() - bedLastAlertMsRef.current > (bed.bedAlertIntervalMin || 45) * 60 * 1000
      ) {
        bedLastAlertMsRef.current = Date.now();
        if (latest.settings.soundAlerts) playReminderChime();
        if (latest.settings.stoicAutoVoice) {
          speakTextRef.current(
            `${latest.settings.name}, you marked yourself in bed during the day. Put the phone away, drop your feet on the floor, and start your 60 second bed escape.`
          );
        }
      }

      const usedHours = (latest.dailyLogs[todayKey]?.screenTimeHours || 0) + 1 / 60;
      const limitHours = latest.settings.screenTimeLimitHours ?? 3;
      if (
        (latest.settings.screenTimeAlertEnabled ?? true) &&
        limitHours > 0 &&
        usedHours >= limitHours &&
        Date.now() - screenTimeLastWarnMsRef.current > 30 * 60 * 1000
      ) {
        screenTimeLastWarnMsRef.current = Date.now();
        if (latest.settings.soundAlerts) playBatteryAlertTone();
        pushLockAlert({
          kind: 'screentime',
          title: `Screen time hit ${usedHours.toFixed(1)}h today`,
          message: `You crossed your ${limitHours}h daily screen limit. Put the phone down, rest your eyes, stretch, or drink water.`,
          quote: 'Every hour stolen by your screen is an hour stolen from your real goals.',
        });
        if (latest.settings.stoicAutoVoice) {
          speakTextRef.current(
            `${latest.settings.name}, you have used ${usedHours.toFixed(1)} hours of screen time today. Put the phone down right now and reset.`
          );
        }
      }
    }, 60 * 1000);
    return () => window.clearInterval(id);
  }, [pushLockAlert, store.addOutOfBedMinutes, store.addScreenTimeMinutes]);

  // ---- Scheduler: alarms, reminders, chimes, training slots, briefings ---------------------
  // Runs every second (on the clock tick) and again whenever the app returns to the foreground,
  // so alarms/reminders whose time passed while the phone was asleep are caught up.
  const schedulerTick = useCallback(
    (resume: boolean) => {
      const latest = dataRef.current;
      runSchedulerTick(new Date(), latest, schedStateRef.current, {
        markTriggered: store.markReminderTriggered,
        fireReminder: (rem) => fireReminderRef.current(rem),
        triggerAlarm: (alm) => triggerAlarmRef.current(alm),
        playHourlyChime: () => {
          if (latest.settings.soundAlerts) playHourlyChime();
        },
        speak: (text) => {
          if (latest.settings.stoicAutoVoice) speakTextRef.current(text);
        },
        openBriefing: (slot) => {
          if (latest.settings.stoicAutoVoice) speakTextRef.current(buildVoiceBriefingText(latest, slot));
        },
        openNightAuditPrompt: () =>
          pushLockAlert({
            kind: 'reminder',
            title: '9:30 PM Night Audit — 60 Seconds',
            message: 'Close the day honestly: Did you keep your word, what broke your focus, and what is your #1 win tomorrow?',
            quote: 'We suffer more in imagination than in reality — review the day clearly and sleep in peace.',
          }),
      }, { resume });
    },
    [pushLockAlert, store.markReminderTriggered]
  );

  useEffect(() => {
    schedulerTick(false);
  }, [now, schedulerTick]);

  useEffect(() => {
    schedulerTick(true);
    return onAppResume(() => {
      schedulerTick(true);
      // Re-sync on resume: Android may have rebooted (pending notifications are lost after a reboot).
      void syncScheduledNotifications(buildNotificationPlan(dataRef.current));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Native: schedule real Android notifications for alarms & reminders ------------------
  useEffect(() => {
    if (typeof document === 'undefined' || document.visibilityState !== 'visible') return;
    void ensureNotificationPermission().then((granted) => {
      if (granted) void syncScheduledNotifications(buildNotificationPlan(dataRef.current));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    data.reminders,
    data.customAlarms,
    data.settings.alarmEnabled,
    data.settings.wakeTime,
    data.settings.alarmLabel,
    data.settings.trainingSchedule,
  ]);

  // Tapping a posted alarm/reminder notification opens the matching in-app lock.
  useEffect(() => {
    return onNotificationTap(({ extra }) => {
      if (!extra) return;
      const latest = dataRef.current;
      if (extra.coreAlarm === '1') {
        const alm = latest.customAlarms?.find((a) => a.id === extra.alarmId);
        if (lockAlertRef.current?.kind !== 'alarm') triggerAlarmRef.current(alm);
      } else if (extra.reminderId) {
        const rem = latest.reminders.find((r) => r.id === extra.reminderId);
        if (rem) fireReminderRef.current(rem);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Android back button: close overlays first, then return Home, then exit.
  useEffect(() => {
    return onBackButton(() => {
      if (lockAlertRef.current) return true; // lock modals are non-dismissable via back
      if (showBedEscapeModal) { setShowBedEscapeModal(false); return true; }
      if (showPanicModal) { setShowPanicModal(false); return true; }
      if (showPagesHub) { setShowPagesHub(false); return true; }
      if (showInstallModal) { setShowInstallModal(false); return true; }
      if (activeAlert) { setActiveAlert(null); return true; }
      if (activeTab !== 'today') { navigate('today'); return true; }
      return false;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, showBedEscapeModal, showPanicModal, showPagesHub, showInstallModal, activeAlert, navigate]);

  // Roll the selected day forward at midnight so nothing is logged to "yesterday" by accident.
  const knownTodayRef = useRef(toDateKey());
  useEffect(() => {
    const todayKey = toDateKey();
    if (knownTodayRef.current !== todayKey) {
      const previous = knownTodayRef.current;
      knownTodayRef.current = todayKey;
      setSelectedDate((prev) => (prev === previous ? todayKey : prev));
    }
  }, [now]);

  // Execute real Gemini agent tool calls directly on the Core store
  const executeAgentActions = useCallback(
    (actions: AgentAction[]): string[] => {
      const today = toDateKey();
      const labels: string[] = [];

      for (const action of actions) {
        const a = action.args || {};
        switch (action.name) {
          case 'log_water': {
            const amt = Math.max(50, Number(a.amountMl) || 250);
            store.addWater(today, amt);
            labels.push(`+${amt}ml water`);
            break;
          }
          case 'add_habit': {
            const title = String(a.title || '').trim();
            if (title) {
              const cat = (['Health', 'Mind', 'Work', 'Growth'].includes(String(a.category))
                ? String(a.category)
                : 'Health') as HabitCategory;
              const type = a.type === 'target' ? 'target' : 'boolean';
              store.addHabit({
                title,
                category: cat,
                type,
                target: type === 'target' ? Math.max(1, Number(a.target) || 10) : 1,
                unit: type === 'target' ? String(a.unit || 'min') : 'done',
              });
              labels.push(`Added habit: ${title}`);
            }
            break;
          }
          case 'toggle_habit': {
            const q = String(a.titleMatch || '').toLowerCase();
            const match = data.habits.find((h) => h.title.toLowerCase().includes(q));
            if (match) {
              const done = Boolean(a.completed);
              store.setHabitValue(
                today,
                match.id,
                done ? (match.type === 'boolean' ? 1 : match.target) : 0
              );
              labels.push(`${done ? 'Completed' : 'Unchecked'}: ${match.title}`);
            }
            break;
          }
          case 'add_task': {
            const title = String(a.title || '').trim();
            if (title) {
              const priority = (['High', 'Medium', 'Low'].includes(String(a.priority))
                ? String(a.priority)
                : 'Medium') as TaskPriority;
              store.addTask({
                title,
                priority,
                category: String(a.category || 'Personal'),
                dueDate: today,
              });
              labels.push(`Added task: ${title}`);
            }
            break;
          }
          case 'complete_task': {
            const q = String(a.titleMatch || '').toLowerCase();
            const match = data.tasks.find((t) => !t.completed && t.title.toLowerCase().includes(q));
            if (match) {
              store.toggleTask(match.id);
              labels.push(`Done: ${match.title}`);
            }
            break;
          }
          case 'add_counter': {
            const title = String(a.title || '').trim();
            if (title) {
              store.addCounter({
                title,
                unit: String(a.unit || (a.kind === 'streak' ? 'days' : 'times')),
                step: Math.max(1, Number(a.step) || 1),
                value: 0,
                goal: a.goal ? Number(a.goal) : undefined,
                kind: a.kind === 'streak' ? 'streak' : 'count',
              });
              labels.push(`Added counter: ${title}`);
            }
            break;
          }
          case 'update_counter': {
            const q = String(a.titleMatch || '').toLowerCase();
            const match = data.counters.find((c) => c.title.toLowerCase().includes(q));
            if (match) {
              const delta = Number(a.delta) || 1;
              store.stepCounter(match.id, delta);
              labels.push(`${match.title}: ${delta > 0 ? `+${delta}` : delta}`);
            }
            break;
          }
          case 'log_mood_energy': {
            const patch: { mood?: number; energy?: number } = {};
            if (a.mood !== undefined) patch.mood = Math.max(1, Math.min(5, Math.round(Number(a.mood))));
            if (a.energy !== undefined) patch.energy = Math.max(1, Math.min(5, Math.round(Number(a.energy))));
            store.updateDailyMetrics(today, patch);
            labels.push('Logged mood/energy');
            break;
          }
          case 'log_sleep': {
            const hours = Math.max(0, Math.min(16, Number(a.hours) || 7.5));
            const patch: { sleepHours: number; sleepQuality?: number } = { sleepHours: hours };
            if (a.quality !== undefined) patch.sleepQuality = Math.max(1, Math.min(5, Math.round(Number(a.quality))));
            store.updateDailyMetrics(today, patch);
            labels.push(`Sleep: ${hours}h`);
            break;
          }
          case 'log_workout': {
            const minutes = Math.max(1, Number(a.minutes) || 20);
            store.addWorkoutMinutes(today, minutes, String(a.workoutType || 'Workout'));
            labels.push(`Workout: +${minutes}m`);
            break;
          }
          case 'log_screen_time': {
            const hours = Math.max(0, Math.min(24, Number(a.hours) || 0));
            store.updateDailyMetrics(today, { screenTimeHours: hours });
            labels.push(`Screen time: ${hours}h`);
            break;
          }
          case 'add_reminder': {
            const title = String(a.title || '').trim();
            if (title) {
              const allowed = ['Water', 'Breathing', 'Gym', 'Focus', 'Sleep', 'Stoic', 'Meal', 'Care', 'Room', 'Wake', 'Posture', 'General'];
              const cat = (allowed.includes(String(a.category)) ? String(a.category) : 'General') as ReminderCategory;
              store.addReminder({
                title,
                category: cat,
                time: String(a.time || '09:00'),
                intervalMinutes: Math.max(0, Number(a.intervalMinutes) || 0),
                enabled: true,
                strict: ['Water', 'Breathing', 'Gym', 'Sleep', 'Wake', 'Room'].includes(cat),
                speakAI: true,
              });
              labels.push(`Reminder: ${title}`);
            }
            break;
          }
          case 'remove_habit': {
            const q = String(a.titleMatch || '').toLowerCase();
            const match = data.habits.find((h) => h.title.toLowerCase().includes(q));
            if (match) {
              store.deleteHabit(match.id);
              labels.push(`Removed habit: ${match.title}`);
            }
            break;
          }
          case 'remove_task': {
            const q = String(a.titleMatch || '').toLowerCase();
            const match = data.tasks.find((t) => t.title.toLowerCase().includes(q));
            if (match) {
              store.deleteTask(match.id);
              labels.push(`Removed task: ${match.title}`);
            }
            break;
          }
          case 'remove_reminder': {
            const q = String(a.titleMatch || '').toLowerCase();
            const match = data.reminders.find((r) => r.title.toLowerCase().includes(q));
            if (match) {
              store.deleteReminder(match.id);
              labels.push(`Removed reminder: ${match.title}`);
            }
            break;
          }
          case 'log_meal': {
            const type = (['Breakfast', 'Lunch', 'Dinner', 'Snack'].includes(String(a.type))
              ? String(a.type)
              : 'Snack') as MealType;
            const desc = String(a.description || '').trim();
            if (desc) {
              const d = new Date();
              store.addMeal({
                date: today,
                type,
                description: desc,
                calories: a.calories ? Number(a.calories) : undefined,
                proteinGrams: a.proteinGrams ? Number(a.proteinGrams) : undefined,
                carbsGrams: a.carbsGrams ? Number(a.carbsGrams) : undefined,
                fatGrams: a.fatGrams ? Number(a.fatGrams) : undefined,
                time: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
              });
              labels.push(`Logged ${type}: ${desc}`);
            }
            break;
          }
          case 'log_care': {
            const item = String(a.item || '') as keyof DailyChecklist;
            const allowedCare: Array<keyof DailyChecklist> = [
              'bath',
              'skincareAm',
              'skincarePm',
              'makeBed',
              'openWindows',
              'cleanRoom',
              'sunlight',
              'coldShower',
              'stepsDone',
              'brushAm',
              'brushEve',
              'brushNight',
              'faceWashAm',
              'faceWashEve',
              'faceWashNight',
            ];
            if (allowedCare.includes(item)) {
              const done = a.done === undefined ? true : Boolean(a.done);
              store.toggleCareCheck(today, item, done);
              labels.push(`Updated ${item}: ${done ? 'done' : 'pending'}`);
            }
            break;
          }
          case 'log_shampoo': {
            const washDate = String(a.date || today);
            store.logShampooWash(washDate);
            labels.push(`Logged shampoo wash (${washDate})`);
            break;
          }
          case 'log_book_pages': {
            const pages = Math.max(1, Number(a.pages) || 10);
            const titleMatch = String(a.bookTitle || '').toLowerCase();
            const books = data.books || [];
            const targetBook =
              (titleMatch ? books.find((b) => b.title.toLowerCase().includes(titleMatch)) : undefined) ||
              books.find((b) => !b.completed) ||
              books[0];
            if (targetBook) {
              store.logBookPages(targetBook.id, pages, today);
              labels.push(`Logged +${pages} pages in ${targetBook.title}`);
            } else {
              const prevPages = data.dailyLogs[today]?.pagesRead || 0;
              store.updateDailyMetrics(today, { pagesRead: prevPages + pages });
              labels.push(`Logged +${pages} pages read`);
            }
            break;
          }
          case 'add_custom_alarm': {
            const label = String(a.label || 'Custom Alarm').trim();
            const time = String(a.time || '07:00').trim();
            const boostGain = Math.max(1, Math.min(2.8, Number(a.boostGain) || 2.4));
            store.addCustomAlarm({
              label,
              time,
              enabled: true,
              soundId: data.settings.alarmSoundId,
              soundName: data.settings.alarmSoundName,
              boostGain,
              hardUnlock: true,
            });
            labels.push(`Added ${label} at ${time}`);
            break;
          }
          case 'set_alarm': {
            const patch: { wakeTime?: string; alarmEnabled?: boolean; alarmLabel?: string } = {};
            if (a.time) patch.wakeTime = String(a.time);
            if (a.enabled !== undefined) patch.alarmEnabled = Boolean(a.enabled);
            if (a.label) patch.alarmLabel = String(a.label);
            store.updateSettings(patch);
            labels.push(`Alarm updated${patch.wakeTime ? ` to ${patch.wakeTime}` : ''}`);
            break;
          }
          case 'add_routine_step': {
            const period = a.period === 'Evening' ? 'Evening' : 'Morning';
            const title = String(a.title || '').trim();
            const rtn = data.routines.find((r) => r.period === period) || data.routines[0];
            if (title && rtn) {
              store.addRoutineStep(rtn.id, title, Math.max(1, Number(a.minutes) || 5));
              labels.push(`Added to ${period} routine: ${title}`);
            }
            break;
          }
          case 'add_journal': {
            store.addJournalEntry({
              date: today,
              mood: Math.max(1, Math.min(5, Number(a.mood) || 4)),
              win: String(a.win || ''),
              lesson: String(a.lesson || ''),
              gratitude: String(a.gratitude || ''),
              note: String(a.note || ''),
            });
            labels.push('Saved journal entry');
            break;
          }
          case 'navigate_tab': {
            const raw = String(a.tab || 'today') as NavTab;
            const target: NavTab = VALID_TABS.has(raw) ? raw : 'today';
            navigate(target);
            labels.push(`Opened ${target}`);
            break;
          }
          case 'log_quit_craving': {
            const q = String(a.habitMatch || '').toLowerCase();
            const match = (data.quitHabits || []).find(
              (h) => h.title.toLowerCase().includes(q) || h.category.toLowerCase().includes(q)
            );
            if (match) {
              if (a.outcome === 'reset') {
                store.resetQuitHabit(match.id);
                labels.push(`Reset ${match.title}`);
              } else {
                store.recordCravingDefeated(match.id);
                labels.push(`Craving beaten: ${match.title} (+1)`);
              }
            }
            break;
          }
          case 'log_booster': {
            const q = String(a.titleMatch || '').toLowerCase();
            const match = (data.healthBoosters || []).find((b) =>
              b.title.toLowerCase().includes(q)
            );
            if (match) {
              const done = a.done === undefined ? true : Boolean(a.done);
              store.toggleBooster(today, match.id, done);
              labels.push(`${match.title}: ${done ? 'done' : 'pending'}`);
            }
            break;
          }
          case 'log_bed_escape': {
            const action = String(a.action || 'open_mission');
            if (action === 'open_mission') {
              setShowBedEscapeModal(true);
              labels.push('Launched 60s Bed Escape');
            } else if (action === 'out_of_bed') {
              store.recordBedEscape(today);
              labels.push('Marked OUT of bed (+1 win)');
            } else if (action === 'in_bed') {
              store.setBedStatus(true);
              labels.push('Marked IN bed');
            }
            break;
          }
          case 'log_expense': {
            const amount = Math.max(0.01, Number(a.amount) || 0);
            const label = String(a.label || 'Expense').trim();
            const cat = (['Food', 'Needs', 'Impulse', 'Bills', 'Other'].includes(String(a.category))
              ? String(a.category)
              : 'Other') as 'Food' | 'Needs' | 'Impulse' | 'Bills' | 'Other';
            if (amount > 0 && label) {
              store.addExpense({ date: today, amount, label, category: cat });
              labels.push(`Logged $${amount.toFixed(2)}: ${label}`);
            }
            break;
          }
          case 'toggle_no_spend': {
            store.toggleNoSpendDay(today);
            labels.push('Toggled No-Spend day');
            break;
          }
          case 'lock_morning_contract': {
            const rawWins = Array.isArray(a.wins) ? a.wins.map((w) => String(w || '').trim()).filter(Boolean) : [];
            if (rawWins.length > 0) {
              store.saveMorningContract(today, rawWins.slice(0, 3), true);
              labels.push(`Locked ${Math.min(3, rawWins.length)} Must-Wins`);
            }
            break;
          }
          case 'open_panic_reset': {
            setShowPanicModal(true);
            labels.push('Opened 90s Panic Reset');
            break;
          }
          default:
            break;
        }
      }
      return labels;
    },
    [
      data.books,
      data.counters,
      data.dailyLogs,
      data.habits,
      data.healthBoosters,
      data.quitHabits,
      data.reminders,
      data.routines,
      data.settings.alarmSoundId,
      data.settings.alarmSoundName,
      data.tasks,
      navigate,
      store,
    ]
  );

  const handleInstallButton = async () => {
    if (isInstallable) {
      const ok = await install();
      if (!ok) setShowInstallModal(true);
    } else {
      setShowInstallModal(true);
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F7FA] dark:bg-[#0B0F14] text-slate-900 dark:text-slate-100 flex flex-col md:flex-row">
      {/* Spacious Grouped Desktop Sidebar (16 dedicated pages) */}
      <aside className="hidden md:flex md:flex-col md:w-[258px] md:shrink-0 md:sticky md:top-0 md:h-screen bg-white dark:bg-[#0F151D] border-r border-slate-200 dark:border-slate-800/90 px-4 py-5 justify-between">
        <div className="flex flex-col min-h-0 flex-1 gap-5">
          <div className="flex items-center justify-between px-2 shrink-0">
            <button
              type="button"
              onClick={() => navigate('today')}
              className="flex items-center gap-2.5 text-left"
            >
              <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true" className="shrink-0">
                <rect width="32" height="32" rx="8" className="fill-slate-900 dark:fill-slate-800" />
                <circle
                  cx="16"
                  cy="16"
                  r="9"
                  fill="none"
                  stroke="#14B8A6"
                  strokeWidth="2.8"
                  strokeDasharray="42 57"
                  strokeLinecap="round"
                  transform="rotate(-90 16 16)"
                />
                <circle cx="16" cy="16" r="3.4" fill="#14B8A6" />
              </svg>
              <div className="leading-tight">
                <span className="text-lg font-bold tracking-tight font-[var(--font-display)] text-slate-900 dark:text-white whitespace-nowrap">
                  Core
                </span>
                <p className="text-[10px] font-mono text-slate-400 tabular-nums">
                  {formatTime12h(now)}
                </p>
              </div>
            </button>

            {battery.supported && battery.level !== null && (
              <span
                className={`text-[11px] font-mono tabular-nums inline-flex items-center gap-1 ${
                  battery.low ? 'text-rose-500 font-semibold' : 'text-slate-400'
                }`}
              >
                {battery.charging ? (
                  <BatteryCharging className="w-3.5 h-3.5 text-emerald-500" />
                ) : battery.low ? (
                  <BatteryLow className="w-3.5 h-3.5" />
                ) : null}
                {battery.level}%
              </span>
            )}
          </div>

          <nav className="flex-1 overflow-y-auto space-y-5 pr-1 no-scrollbar" aria-label="Main navigation">
            {SIDEBAR_GROUPS.map((group) => (
              <div key={group.title} className="space-y-1">
                <p className="px-3 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  {group.title}
                </p>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => navigate(item.id)}
                      className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl text-[13px] font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-teal-50 text-teal-800 dark:bg-teal-500/15 dark:text-teal-300'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <Icon className="w-[17px] h-[17px] shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>
        </div>

        {/* Always-Visible Install / Download Button + Theme Toggle */}
        <div className="space-y-2 pt-4 border-t border-slate-100 dark:border-slate-800/80 shrink-0">
          <button
            type="button"
            onClick={handleInstallButton}
            className="w-full h-10 rounded-xl bg-teal-600 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 hover:bg-teal-700 active:scale-95 transition whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            {isInstalled ? 'App Info' : 'Download / Install'}
          </button>
          <button
            type="button"
            onClick={store.toggleTheme}
            className="w-full h-10 px-3 rounded-xl flex items-center gap-2.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors whitespace-nowrap"
          >
            {data.settings.theme === 'dark' ? (
              <>
                <Sun className="w-4 h-4" />
                Light Mode
              </>
            ) : (
              <>
                <Moon className="w-4 h-4" />
                Dark Mode
              </>
            )}
          </button>
        </div>
      </aside>

      {/* Mobile Top Bar (54px) with 12-hour Clock & ALWAYS-VISIBLE Install Button */}
      <header className="md:hidden sticky top-0 z-30 h-[54px] px-4 bg-white/95 dark:bg-[#0F151D]/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 pt-safe">
        <button
          type="button"
          onClick={() => navigate('today')}
          className="flex items-center gap-2 whitespace-nowrap shrink-0"
        >
          <svg width="24" height="24" viewBox="0 0 32 32" aria-hidden="true">
            <rect width="32" height="32" rx="8" className="fill-slate-900 dark:fill-slate-800" />
            <circle
              cx="16"
              cy="16"
              r="9"
              fill="none"
              stroke="#14B8A6"
              strokeWidth="2.8"
              strokeDasharray="42 57"
              strokeLinecap="round"
              transform="rotate(-90 16 16)"
            />
            <circle cx="16" cy="16" r="3.4" fill="#14B8A6" />
          </svg>
          <span className="text-base font-bold tracking-tight font-[var(--font-display)] text-slate-900 dark:text-white">
            Core
          </span>
          <span className="text-[11px] font-mono text-slate-400 tabular-nums ml-1">
            {formatTime12h(now)}
          </span>
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          {focusTimer.running && (
            <button
              type="button"
              onClick={() => navigate('focus')}
              aria-label="Focus session in progress — open Focus timer"
              className="h-9 px-2.5 rounded-lg bg-teal-50 dark:bg-teal-500/15 text-teal-700 dark:text-teal-300 text-xs font-mono tabular-nums inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 active:scale-95 transition"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-teal-500 animate-pulse" />
              {formatFocusClock(focusTimer.secondsLeft)}
            </button>
          )}
          {!isInstalled && !isNativeApp() && (
            <button
              type="button"
              onClick={handleInstallButton}
              className="h-9 px-3 rounded-lg bg-teal-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 active:scale-95 transition"
            >
              <Download className="w-3.5 h-3.5" />
              Install
            </button>
          )}
          <button
            type="button"
            onClick={store.toggleTheme}
            aria-label="Toggle theme"
            className="h-9 w-9 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            {data.settings.theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Main Content Area (16 dedicated spacious pages) */}
      <main className="flex-1 min-w-0 px-4 sm:px-8 lg:px-12 py-6 sm:py-9 pb-24 md:pb-14">
        <div className="max-w-6xl mx-auto">
        <Suspense fallback={<PageFallback />}>
          {activeTab === 'today' && (
            <TodayView
              data={data}
              selectedDate={selectedDate}
              now={now}
              battery={battery}
              weather={weather}
              speakingStoic={speakingStoic}
              onSelectDate={setSelectedDate}
              onToggleHabit={store.toggleHabit}
              onSetHabitValue={store.setHabitValue}
              onAddWater={store.addWater}
              onUpdateDaily={store.updateDailyMetrics}
              onToggleTask={store.toggleTask}
              onToggleRoutineStep={store.toggleRoutineStep}
              onQuickAddTask={(title) =>
                store.addTask({
                  title,
                  priority: 'Medium',
                  category: 'Personal',
                  dueDate: selectedDate,
                })
              }
              onAddJournalNote={(note) =>
                store.addJournalEntry({
                  date: selectedDate,
                  mood: data.dailyLogs[selectedDate]?.mood || 4,
                  win: '',
                  lesson: '',
                  gratitude: '',
                  note,
                })
              }
              onNavigate={navigate}
              onSpeakBriefing={speakBriefing}
              onStopSpeaking={stopSpeaking}
              onRequestStoicAI={() => requestStoicAI('daily Stoic discipline drop')}
              onTestCheckIn={() => {
                const waterRem = data.reminders.find((r) => r.category === 'Water') || data.reminders[0];
                if (waterRem) {
                  pushLockAlert({
                    kind: 'reminder',
                    title: waterRem.title,
                    message: `It’s ${formatTime12h(new Date())}. Check in to build relentless daily discipline.`,
                    reminder: waterRem,
                    quote: getRandomStoicQuote().text,
                  });
                }
              }}
              onOpenPanic={() => setShowPanicModal(true)}
              onToggleBooster={store.toggleBooster}
              onToggleCare={store.toggleCareCheck}
              onSetBedStatus={store.setBedStatus}
              onOpenBedEscape={() => setShowBedEscapeModal(true)}
            />
          )}

          {activeTab === 'habits' && (
            <TrackersView
              forcedSection="habits"
              data={data}
              selectedDate={selectedDate}
              onAddHabit={store.addHabit}
              onDeleteHabit={store.deleteHabit}
              onToggleHabit={store.toggleHabit}
              onSetHabitValue={store.setHabitValue}
              onAddCounter={store.addCounter}
              onStepCounter={store.stepCounter}
              onResetCounter={store.resetCounter}
              onDeleteCounter={store.deleteCounter}
              onAddWater={store.addWater}
              onUpdateDaily={store.updateDailyMetrics}
            />
          )}

          {activeTab === 'counters' && (
            <TrackersView
              forcedSection="counters"
              data={data}
              selectedDate={selectedDate}
              onAddHabit={store.addHabit}
              onDeleteHabit={store.deleteHabit}
              onToggleHabit={store.toggleHabit}
              onSetHabitValue={store.setHabitValue}
              onAddCounter={store.addCounter}
              onStepCounter={store.stepCounter}
              onResetCounter={store.resetCounter}
              onDeleteCounter={store.deleteCounter}
              onAddWater={store.addWater}
              onUpdateDaily={store.updateDailyMetrics}
            />
          )}

          {activeTab === 'tasks' && (
            <TasksView
              forcedSection="tasks"
              data={data}
              onAddTask={store.addTask}
              onToggleTask={store.toggleTask}
              onDeleteTask={store.deleteTask}
              onAddGoal={store.addGoal}
              onUpdateGoalProgress={store.updateGoalProgress}
              onToggleMilestone={store.toggleMilestone}
              onAddMilestone={store.addMilestone}
              onDeleteGoal={store.deleteGoal}
              onToggleRoutineStep={store.toggleRoutineStep}
              onResetRoutine={store.resetRoutine}
              onAddRoutineStep={store.addRoutineStep}
              onDeleteRoutineStep={store.deleteRoutineStep}
              onAddRoutine={store.addRoutine}
            />
          )}

          {activeTab === 'routines' && (
            <TasksView
              forcedSection="routines"
              data={data}
              onAddTask={store.addTask}
              onToggleTask={store.toggleTask}
              onDeleteTask={store.deleteTask}
              onAddGoal={store.addGoal}
              onUpdateGoalProgress={store.updateGoalProgress}
              onToggleMilestone={store.toggleMilestone}
              onAddMilestone={store.addMilestone}
              onDeleteGoal={store.deleteGoal}
              onToggleRoutineStep={store.toggleRoutineStep}
              onResetRoutine={store.resetRoutine}
              onAddRoutineStep={store.addRoutineStep}
              onDeleteRoutineStep={store.deleteRoutineStep}
              onAddRoutine={store.addRoutine}
            />
          )}

          {activeTab === 'goals' && (
            <TasksView
              forcedSection="goals"
              data={data}
              onAddTask={store.addTask}
              onToggleTask={store.toggleTask}
              onDeleteTask={store.deleteTask}
              onAddGoal={store.addGoal}
              onUpdateGoalProgress={store.updateGoalProgress}
              onToggleMilestone={store.toggleMilestone}
              onAddMilestone={store.addMilestone}
              onDeleteGoal={store.deleteGoal}
              onToggleRoutineStep={store.toggleRoutineStep}
              onResetRoutine={store.resetRoutine}
              onAddRoutineStep={store.addRoutineStep}
              onDeleteRoutineStep={store.deleteRoutineStep}
              onAddRoutine={store.addRoutine}
            />
          )}

          {activeTab === 'water' && (
            <WaterPage
              data={data}
              onAddWater={store.addWater}
              onResetWater={(dk) => store.updateDailyMetrics(dk, { waterMl: 0 })}
              onToggleReminder={store.toggleReminder}
              onAddWaterReminder={() =>
                store.addReminder({
                  title: 'Drink 250ml water',
                  category: 'Water',
                  time: '09:00',
                  intervalMinutes: 60,
                  enabled: true,
                  strict: true,
                })
              }
            />
          )}

          {activeTab === 'breathing' && (
            <BreathingPage data={data} onOpenReminders={() => navigate('reminders')} />
          )}

          {activeTab === 'discipline' && (
            <DisciplinePage
              data={data}
              onOpenPanic={() => setShowPanicModal(true)}
              onSaveContract={store.saveMorningContract}
              onSaveNightAudit={store.saveNightAudit}
              onAddTrigger={store.addTriggerLog}
              onDeleteTrigger={store.deleteTriggerLog}
              onAddProof={store.addProofPhoto}
              onUpdateProofVerification={store.updateProofVerification}
              onDeleteProof={store.deleteProofPhoto}
              onAddExpense={store.addExpense}
              onDeleteExpense={store.deleteExpense}
              onToggleNoSpend={store.toggleNoSpendDay}
              onUpdateDailyMetrics={store.updateDailyMetrics}
              onToggleCareCheck={store.toggleCareCheck}
              onUpdateSettings={store.updateSettings}
              onAddMeasurement={store.addMeasurement}
              onDeleteMeasurement={store.deleteMeasurement}
              onStartChallenge={store.startChallenge}
              onCheckInChallenge={store.checkInChallengeDay}
              onResetChallenge={store.resetChallenge}
              onAddBook={store.addBook}
              onLogBookPages={store.logBookPages}
              onDeleteBook={store.deleteBook}
            />
          )}

          {activeTab === 'quit' && (
            <AddictionPage
              data={data}
              onAddQuitHabit={store.addQuitHabit}
              onDeleteQuitHabit={store.deleteQuitHabit}
              onRecordCravingDefeated={store.recordCravingDefeated}
              onResetQuitHabit={store.resetQuitHabit}
              onToggleBooster={store.toggleBooster}
              onAddHealthBooster={store.addHealthBooster}
              onDeleteHealthBooster={store.deleteHealthBooster}
              onSetBedStatus={store.setBedStatus}
              onUpdateBedEscapeSettings={store.updateBedEscapeSettings}
              onOpenBedEscape={() => setShowBedEscapeModal(true)}
              onOpenPanicReset={() => setShowPanicModal(true)}
              onNavigate={navigate}
            />
          )}

          {activeTab === 'gym' && (
            <GymPage
              data={data}
              onAddWorkoutMinutes={store.addWorkoutMinutes}
              onUpdateSettings={store.updateSettings}
              onOpenTimers={() => navigate('timers')}
              onRecordOverload={store.recordExerciseOverload}
              onAddProof={store.addProofPhoto}
              onRecordWorkoutSetLog={store.recordWorkoutSetLog}
              onDeleteWorkoutLog={store.deleteWorkoutLog}
            />
          )}

          {activeTab === 'sleep' && (
            <SleepPage
              data={data}
              onUpdateSettings={store.updateSettings}
              onUpdateDaily={store.updateDailyMetrics}
              onTestAlarm={() => void triggerAlarm()}
              onOpenBreathing={() => navigate('breathing')}
              onAddAlarm={store.addCustomAlarm}
              onUpdateAlarm={store.updateCustomAlarm}
              onDeleteAlarm={store.deleteCustomAlarm}
            />
          )}

          {activeTab === 'timers' && (
            <TimersPage data={data} onAddWorkoutMinutes={store.addWorkoutMinutes} />
          )}

          {activeTab === 'reminders' && (
            <RemindersPage
              data={data}
              onAddReminder={store.addReminder}
              onToggleReminder={store.toggleReminder}
              onDeleteReminder={store.deleteReminder}
              onUpdateSettings={store.updateSettings}
              onRestorePresets={store.restoreDefaultReminders}
              onTestReminder={fireReminder}
            />
          )}

          {activeTab === 'meals' && (
            <MealsPage
              meals={data.meals || []}
              checklist={data.dailyLogs[selectedDate]?.dailyChecklist || {}}
              calorieGoal={data.settings.calorieGoal ?? 2200}
              proteinGoalGrams={data.settings.proteinGoalGrams ?? 140}
              shampoo={data.shampoo}
              onAddMeal={store.addMeal}
              onDeleteMeal={store.deleteMeal}
              onToggleCare={(field) => store.toggleCareCheck(selectedDate, field)}
              onLogShampoo={store.logShampooWash}
              onRemoveShampoo={store.removeShampooWash}
              onSetShampooCadence={store.setShampooCadence}
              onOpenProof={() => navigate('discipline')}
            />
          )}

          {activeTab === 'ai' && (
            <AgentView
              data={data}
              weather={weather}
              onExecuteActions={executeAgentActions}
              onChangeVoice={(voiceName) => store.updateSettings({ voiceName })}
              onUpdateSettings={store.updateSettings}
              onToggleAutoSpeak={() => store.updateSettings({ autoSpeak: !data.settings.autoSpeak })}
              onToggleTalkative={() =>
                store.updateSettings({ talkativeCoach: !(data.settings.talkativeCoach ?? true) })
              }
            />
          )}

          {activeTab === 'charts' && <ChartsView data={data} />}

          {activeTab === 'focus' && (
            <MoreView
              forcedSection="focus"
              data={data}
              isInstallable={isInstallable}
              isInstalled={isInstalled}
              isIOS={isIOS}
              onInstallApp={install}
              onOpenInstallModal={() => setShowInstallModal(true)}
              onNavigate={navigate}
              onToggleTheme={store.toggleTheme}
              onUpdateSettings={store.updateSettings}
              onToggleModule={store.toggleModule}
              onLogFocus={store.logFocusSession}
              onAddJournal={store.addJournalEntry}
              onDeleteJournal={store.deleteJournalEntry}
              onExport={store.exportData}
              onImport={store.importData}
              onResetEmpty={store.resetToEmpty}
              onRestoreSample={store.restoreSampleData}
            />
          )}

          {activeTab === 'journal' && (
            <MoreView
              forcedSection="journal"
              data={data}
              isInstallable={isInstallable}
              isInstalled={isInstalled}
              isIOS={isIOS}
              onInstallApp={install}
              onOpenInstallModal={() => setShowInstallModal(true)}
              onNavigate={navigate}
              onToggleTheme={store.toggleTheme}
              onUpdateSettings={store.updateSettings}
              onToggleModule={store.toggleModule}
              onLogFocus={store.logFocusSession}
              onAddJournal={store.addJournalEntry}
              onDeleteJournal={store.deleteJournalEntry}
              onExport={store.exportData}
              onImport={store.importData}
              onResetEmpty={store.resetToEmpty}
              onRestoreSample={store.restoreSampleData}
            />
          )}

          {activeTab === 'settings' && (
            <MoreView
              forcedSection="settings"
              data={data}
              isInstallable={isInstallable}
              isInstalled={isInstalled}
              isIOS={isIOS}
              onInstallApp={install}
              onOpenInstallModal={() => setShowInstallModal(true)}
              onNavigate={navigate}
              onToggleTheme={store.toggleTheme}
              onUpdateSettings={store.updateSettings}
              onToggleModule={store.toggleModule}
              onLogFocus={store.logFocusSession}
              onAddJournal={store.addJournalEntry}
              onDeleteJournal={store.deleteJournalEntry}
              onExport={store.exportData}
              onImport={store.importData}
              onResetEmpty={store.resetToEmpty}
              onRestoreSample={store.restoreSampleData}
            />
          )}
        </Suspense>
        </div>
      </main>

      {/* Upgraded Floating Glassmorphic Smart Command Dock */}
      <BottomDock
        activeTab={activeTab}
        onSelect={(tab) => {
          setShowPagesHub(false);
          navigate(tab);
        }}
        onOpenAllPages={() => setShowPagesHub(true)}
        onOpenPanic={() => setShowPanicModal(true)}
      />

      {/* Non-strict Toast Banner */}
      {activeAlert && (
        <div className="fixed top-16 md:top-5 right-4 left-4 sm:left-auto sm:w-96 z-50 bg-white dark:bg-[#121820] border border-teal-500/50 rounded-2xl p-4 shadow-2xl animate-slide-up space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Bell className="w-4 h-4 text-teal-600 dark:text-teal-400 mt-0.5 shrink-0" />
              <div>
                <p className="text-xs font-mono text-teal-700 dark:text-teal-300">
                  {activeAlert.category} Reminder · {formatTime12h(now)}
                </p>
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  {activeAlert.title}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActiveAlert(null)}
              aria-label="Dismiss reminder"
              className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex items-center gap-2">
            {activeAlert.category === 'Water' && (
              <button
                type="button"
                onClick={() => {
                  store.addWater(toDateKey(), 250);
                  setActiveAlert(null);
                }}
                className="flex-1 h-9 rounded-xl bg-sky-600 text-white text-xs font-medium"
              >
                Log +250ml
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                store.snoozeReminder(activeAlert.id, 10);
                setActiveAlert(null);
              }}
              className="px-3 h-9 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium"
            >
              Snooze 10m
            </button>
          </div>
        </div>
      )}

      {/* Strict Discipline Lock / Morning Alarm / Night Guard / Battery Alert Modal */}
      <DisciplineLockModal
        alert={lockAlert}
        now={now}
        speaking={speakingStoic}
        frictionDelaySeconds={data.settings.frictionDelaySeconds ?? 30}
        onSpeakText={speakText}
        onComplete={() => {
          stopAlarmSound();
          if (lockAlert?.kind === 'battery') {
            batterySilencedRef.current = true;
          }
          setLockAlert(null);
        }}
        onSnooze={(mins) => {
          stopAlarmSound();
          if (lockAlert?.reminder) {
            store.snoozeReminder(lockAlert.reminder.id, mins);
          }
          setLockAlert(null);
        }}
        onQuickAction={(act) => {
          if (act === 'water') store.addWater(toDateKey(), 250);
          else if (act === 'breathing') navigate('breathing');
          else if (act === 'gym') navigate('gym');
          else if (act === 'sleep') navigate('sleep');
          else if (act === 'meals') navigate('meals');
          else if (act === 'discipline') navigate('discipline');
        }}
      />

      <Suspense fallback={null}>
      {/* 90-Second Urge / Craving Panic Reset Modal */}
      <PanicResetModal
        open={showPanicModal}
        settings={data.settings}
        onClose={() => setShowPanicModal(false)}
        onLogTrigger={(reason, kind, note) =>
          store.addTriggerLog({ reason, kind, note })
        }
      />

      {/* 60-Second Emergency Bed Escape Mission Modal */}
      <BedEscapeModal
        open={showBedEscapeModal}
        settings={data.settings}
        onClose={() => setShowBedEscapeModal(false)}
        onComplete={() => store.recordBedEscape(toDateKey())}
      />

      {/* Subtle Offline Notice */}
      {!isOnline && (
        <div className="fixed bottom-20 md:bottom-5 left-4 right-4 sm:right-auto z-50 px-3.5 py-2 rounded-xl bg-amber-600 text-white text-xs font-medium shadow-lg">
          Offline mode — all changes save on your device.
        </div>
      )}

      {/* Mobile All-Pages Hub (16 dedicated pages) */}
      <PagesHubModal
        open={showPagesHub}
        activeTab={activeTab}
        data={data}
        onSelect={navigate}
        onClose={() => setShowPagesHub(false)}
        onOpenPanic={() => setShowPanicModal(true)}
      />

      {/* Always-Accessible Install / APK Modal */}
      <InstallModal
        open={showInstallModal}
        onClose={() => setShowInstallModal(false)}
        isInstallable={isInstallable}
        isInstalled={isInstalled}
        isIOS={isIOS}
        onInstallNative={install}
      />
      </Suspense>
    </div>
  );
}
