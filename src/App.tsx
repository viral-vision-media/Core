import React, { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Ban,
  BarChart3,
  CalendarDays,
  Sparkles,
  BatteryCharging,
  BatteryLow,
  Bell,
  BookOpen,
  Images,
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
  Music,
  Pill,
  Repeat,
  ScrollText,
  Search,
  Settings,
  Shield,
  Sun,
  Timer,
  Utensils,
  Wind,
  X,
  ShieldAlert,
  Menu,
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  ChevronUp,
  MapPin,
  Clock,
} from 'lucide-react';
import { BottomDock } from './components/BottomDock';
import { newBadgeIds, rankState } from './utils/xp';
import { shieldDue, shieldKey, shieldLine, topRiskWindow, MIN_TRIGGERS, type RiskWindow } from './utils/urgeRisk';
import { ActiveLockAlert, DisciplineLockModal } from './components/DisciplineLockModal';
import { MusicPlayerBar } from './components/MusicPlayerBar';
import { CoachCheckInModal } from './components/CoachCheckInModal';
import { getRandomStoicQuote } from './data/stoic';
import { useBattery } from './hooks/useBattery';
import { useAgentExecutor, useNow } from './hooks/useAgentExecutor';
import { useOnlineStatus, usePWAInstall } from './hooks/usePWAInstall';
import { useWeather } from './hooks/useWeather';
import { evaluateInitiatives, INITIATIVE_INTERVAL_MS } from './utils/coachInitiative';
import { NAV_GROUPS, navBadges } from './utils/navMap';
import { dueIntervalScripts, getNowPlaying, markIntervalPlayed, playScriptEverywhere } from './utils/scriptPlayer';
import { hasKeyedProvider } from './services/aiProfiles';
import { ScriptMiniBar } from './components/v9/ScriptMiniBar';
import type { LucideIcon } from 'lucide-react';
import { todayKey as clockTodayKey, now as clockNow, realNowMs, useTodayKey, upcomingWallInstants, wallWeekday, instantAtWall, clockStatusText, useNetClock } from './utils/clock';
import { useCoreStore } from './store/useCoreStore';
import { aiRequest, aiRequestBackground, isNativeApp } from './services/ai';
import { aiRequestOrLocal } from './services/aiResilient';
import type { AgentAction } from './services/agentTools';
import {
  ensureNotificationPermission,
  hashId,
  type ScheduledNotification,
  onAppResume,
  onBackButton,
  onNotificationTap,
  syncScheduledNotifications,
} from './services/native';
import {
  cancelWakeAlarm,
  canScheduleExactAlarms,
  canUseFullScreenIntent,
  hasUsageAccess,
  hasOverlayPermission,
  hideVoiceBubble,
  isAlarmRinging,
  isIgnoringBatteryOptimizations,
  isVoiceBubbleShowing,
  queryOtherAppUsageToday,
  scheduleWakeAlarm,
  requestExactAlarms,
  requestFullScreenIntent,
  requestIgnoreBatteryOptimization,
  setVoiceBubbleState,
  showVoiceBubble,
  snoozeAlarmRing,
  stopAlarmRing,
  takeLaunchAction,
} from './services/nativeDevice';
import { activeRoutineStep, nextRoutineStep, routineDueOn, stepNudgeLine, stepTimes, formatRange, toHm } from './utils/routineTimeline';
import { eventsForDay } from './utils/schedule';
import { SchedulePage } from './views/SchedulePage';
import { SkincarePage } from './views/SkincarePage';
import { VoiceBubble } from './coach/VoiceBubble';
import { RunRoutineModal } from './components/v4/RunRoutineModal';
import { createSchedulerState, runSchedulerTick } from './utils/scheduler';
import { formatFocusClock, useFocusTimer } from './utils/focusTimer';
import { assetUrl } from './utils/assetUrl';
import { CaptureLink, CoreData, CustomAlarm, DailyChecklist, NavTab, ProofCategory, Reminder } from './types/core';
import { CaptureSheet } from './components/CaptureSheet';
import {
  playBatteryAlertTone,
  playHourlyChime,
  playReminderChime,
  isAppAudioPlaying,
  speakCoachSpeech,
  startAlarmSound,
  stopActiveSpeech,
  stopAlarmSound,
  stopAllSpeech,
  unlockAudio,
  onTtsFailure,
} from './utils/audio';
import { batchReminderLine, catchUpReminderFor, expiredOneOffIds } from './utils/timeAwareness';
import { getFocusState } from './utils/focusTimer';
import { onCoachCue, requestCoachCue } from './utils/coachCue';
import { installMusicVisibilityGuard, playSting } from './utils/music';
import {
  addDays,
  createId,
  emptyDailyMetrics,
  formatHHMM12h,
  formatTime12h,
  isHabitComplete,
  isWithinSleepWindow,
  parseHHMMToMinutes,
  toDateKey,
} from './utils/date';
import type { DayPlanItem, ReminderCategory } from './types/core';
import { getAlarmAudio } from './utils/mediaDb';
import { buildVoiceBriefingText } from './utils/discipline';
import { cachedLine, buildInput, localLineFor, preGenerateLines } from './utils/aiBackground';
import { evaluateMoment, shouldAskCheckIn } from './utils/coachEngine';
import { dosesToday, dueWindow, doseReminderText, stockDaysLeft } from './utils/medicines';
import { focusActions } from './utils/focusTimer';
import { cleanDays, dueMilestones } from './utils/quitEngine';
import { TodayView } from './views/TodayView';
import { AppLockGate } from './components/v3/AppLockGate';
import type { AuditRequest } from './components/v3/SurpriseAuditModal';
import type { PlannerItem } from './components/v3/DayPlannerModal';
import { addAiProfile, hasVoiceProvider } from './services/aiProfiles';
import { auditSlots, auditTopic, dueAuditIndex } from './utils/audits';
import { hasPin } from './utils/appLock';
import { haptic, liteSuggestion } from './utils/haptics';
import { saveSnapshot } from './utils/snapshots';
import { buildContextSnapshot } from './utils/aiSnapshot';
import { memoryToText } from './utils/agentMemory';
import { isoWeekKey } from './utils/weekly';
import { alarmGainFor, auditsPerDay, effectiveCheckinMinutes, effectiveFrictionSeconds, strictnessProfile, windDownMinutes } from './utils/strictness';
import { proteinGoalFor } from './utils/smartTargets';
import type { WeeklyReview } from './types/core';
import { emit, on as busOn, emitWhenReady } from './utils/appBus';
import { newlyDoneWithoutPhoto } from './utils/proofPrompts';
// v6: the always-on coach (Live voice + Voice Talk survive page changes) and its floating mini-bar
import { CoachProvider } from './coach/CoachProvider';
import { FloatingVoiceBar } from './coach/FloatingVoiceBar';
import { getCoachBridge } from './coach/bridge';
import { isReminderDueOn } from './utils/recurrence';
import { installSfxTaps, playSfx, setSfxEnabled, setSfxVolume, unlockSfx } from './utils/sfx';
import { pickProactiveNudge, type ProactiveReason } from './utils/proactiveCoach';
import { ZONE_REFRESH_MS, currentZone, currentZoneSource, detectZone, isNetworkSynced, networkOffsetMs, syncNetworkTime, wall, wallMinutes, zoneLabel, zoneShortLabel } from './utils/clock';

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
const JourneyView = lazy(() => import('./views/JourneyView').then((m) => ({ default: m.JourneyView })));
const MoreView = lazy(() => import('./views/MoreView').then((m) => ({ default: m.MoreView })));
const MedicinesPage = lazy(() => import('./views/MedicinesPage').then((m) => ({ default: m.MedicinesPage })));
const MusicPage = lazy(() => import('./views/MusicPage').then((m) => ({ default: m.MusicPage })));
const RemindersPage = lazy(() => import('./views/RemindersPage').then((m) => ({ default: m.RemindersPage })));
const ScriptsPage = lazy(() => import('./views/ScriptsPage').then((m) => ({ default: m.ScriptsPage })));
const SleepPage = lazy(() => import('./views/SleepPage').then((m) => ({ default: m.SleepPage })));
const TasksView = lazy(() => import('./views/TasksView').then((m) => ({ default: m.TasksView })));
const TimersPage = lazy(() => import('./views/TimersPage').then((m) => ({ default: m.TimersPage })));
// v3 overlays
const OnboardingWizard = lazy(() => import('./components/v3/OnboardingWizard').then((m) => ({ default: m.OnboardingWizard })));
const DayPlannerModal = lazy(() => import('./components/v3/DayPlannerModal').then((m) => ({ default: m.DayPlannerModal })));
const SurpriseAuditModal = lazy(() => import('./components/v3/SurpriseAuditModal').then((m) => ({ default: m.SurpriseAuditModal })));
const CommandPalette = lazy(() => import('./components/v3/CommandPalette').then((m) => ({ default: m.CommandPalette })));
const TrackersView = lazy(() => import('./views/TrackersView').then((m) => ({ default: m.TrackersView })));
const WaterPage = lazy(() => import('./views/WaterPage').then((m) => ({ default: m.WaterPage })));
const BookStudioPage = lazy(() => import('./views/BookStudioPage').then((m) => ({ default: m.BookStudioPage })));
const AvatarPage = lazy(() => import('./views/AvatarPage').then((m) => ({ default: m.AvatarPage })));

// v4: skeleton of a typical page instead of a lone spinner
function PageFallback() {
  return (
    <div className="space-y-5" role="status" aria-label="Loading page" aria-busy="true">
      <div className="space-y-2.5">
        <div className="sk h-8 w-40 max-w-full rounded-lg" />
        <div className="sk h-4 w-72 max-w-full rounded-md" />
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="sk h-24 rounded-2xl" />
        ))}
      </div>
      <div className="sk h-48 rounded-3xl" />
    </div>
  );
}

/** Mounted as the last child of the page boundary — reports when the page content is actually on screen. */
function PageReady({ onReady }: { onReady: () => void }) {
  useEffect(() => {
    onReady();
  }, [onReady]);
  return null;
}

type SidebarItem = { id: NavTab; label: string; icon: LucideIcon; tint: string };
/** v9: the sidebar is generated from `NAV_GROUPS` (one source of truth shared with the dock and the pages hub). */
const SIDEBAR_GROUPS: Array<{ id: string; title: string; items: SidebarItem[]; folded?: boolean }> = NAV_GROUPS.map((g) => ({
  id: g.id,
  title: g.title,
  folded: g.folded,
  items: g.items.map((i) => ({ id: i.id, label: i.label, icon: i.icon, tint: i.tint })),
}));
const FOLDED_KEY = 'core_sidebar_folded_v1';
function loadFolded(): Record<string, boolean> {
  const initial: Record<string, boolean> = {};
  for (const g of SIDEBAR_GROUPS) initial[g.title] = !g.folded;
  try {
    const saved = JSON.parse(localStorage.getItem(FOLDED_KEY) || '{}');
    if (saved && typeof saved === 'object') for (const g of SIDEBAR_GROUPS) if (typeof saved[g.title] === 'boolean') initial[g.title] = saved[g.title];
  } catch {
    // Ignore
  }
  return initial;
}

/** The grouped navigation — shared by the desktop sidebar and the phone drawer. */
const SidebarNav = memo(function SidebarNav({
  activeTab,
  collapsed,
  onNavigate,
  openGroups,
  toggleGroup,
  badges = {},
}: {
  activeTab: NavTab;
  collapsed: boolean;
  onNavigate: (tab: NavTab) => void;
  openGroups: Record<string, boolean>;
  toggleGroup: (title: string) => void;
  /** v9: live numbers per page ("3/7 habits", "2 tasks"). */
  badges?: Partial<Record<NavTab, string>>;
}) {
  return (
    <nav className="flex-1 overflow-y-auto space-y-3 pr-1 no-scrollbar" aria-label="Main navigation">
      {SIDEBAR_GROUPS.map((group) => {
        const open = openGroups[group.title] !== false;
        const attention = group.items.reduce((n, i) => n + (badges[i.id] && i.id !== 'water' && i.id !== 'sleep' && i.id !== 'meals' && i.id !== 'music' && i.id !== 'scripts' && i.id !== 'counters' ? 1 : 0), 0);
        return (
          <div key={group.title} className="space-y-0.5">
            <button
              type="button"
              onClick={() => toggleGroup(group.title)}
              aria-expanded={open}
              title={collapsed ? group.title : undefined}
              className={`w-full flex items-center gap-1.5 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 ${collapsed ? 'justify-center' : ''}`}
            >
              {!collapsed && <span>{group.title}</span>}
              {!collapsed && attention > 0 && !open && <span className="ml-auto rounded-full bg-teal-600 text-white text-[9px] font-bold px-1.5 py-px">{attention}</span>}
              <ChevronDown className={`w-3 h-3 transition-transform ${open ? '' : '-rotate-90'} ${collapsed ? 'rotate-0' : ''}`} />
            </button>
            {open && group.items.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              const badge = badges[item.id];
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  title={collapsed ? item.label : undefined}
                  aria-label={item.label}
                  aria-current={active ? 'page' : undefined}
                  className={`w-full flex items-center rounded-xl text-[13px] font-medium transition-colors whitespace-nowrap ${collapsed ? 'justify-center h-11 w-11 mx-auto' : 'gap-3 px-3 py-2.5'} ${
                    active
                      ? 'bg-teal-50 text-teal-800 dark:bg-teal-500/15 dark:text-teal-300'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <span className={`relative ${active ? '' : item.tint}`}>
                    <Icon className="w-[18px] h-[18px] shrink-0" />
                    {collapsed && badge && <span className="absolute -top-1.5 -right-2 min-w-[14px] h-[14px] px-0.5 rounded-full bg-teal-600 text-white text-[8px] font-bold leading-[14px] text-center">{badge}</span>}
                  </span>
                  {!collapsed && <span className="flex-1 text-left">{item.label}</span>}
                  {!collapsed && badge && (
                    <span className={`ml-auto rounded-full px-1.5 py-px text-[10px] font-bold tabular-nums ${active ? 'bg-teal-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'}`}>{badge}</span>
                  )}
                </button>
              );
            })}
          </div>
        );
      })}
    </nav>
  );
});

const VALID_TABS = new Set<NavTab>([
  'today', 'discipline', 'quit', 'habits', 'counters', 'tasks', 'routines', 'goals', 'water', 'meals', 'medicines', 'breathing', 'gym',
  'sleep', 'timers', 'reminders', 'ai', 'charts', 'focus', 'journal', 'journey', 'settings', 'music', 'scripts', 'books', 'avatar',
]);

const PERMS_ASKED_KEY = 'core_perms_asked_v2';
/** v9: how often the network clock is re-checked while the app is open. */
const NET_RESYNC_MS = 30 * 60 * 1000;

/**
 * Builds the list of Android local notifications for the next 7 days so alarms, reminders,
 * medicine doses, AI nudges and check-in prompts reach the user when Core is in the background
 * or the screen is off. Bodies carry pre-generated AI lines when available.
 */
/**
 * v7: besides the normal notifications, the wake-up alarm and the custom alarms get a native
 * alarm-clock alarm with a full-screen intent, so Core opens and rings even when the phone is
 * locked and the screen is off. Only the next occurrence of each is kept (max a handful).
 */
let wakeAlarmIds: number[] = [];
function buildWakeAlarmPlan(d: CoreData, now: Date = clockNow()): Array<{ id: number; title: string; body: string; at: Date; time?: string; repeatDays?: number[] }> {
  const out: Array<{ id: number; title: string; body: string; at: Date; time?: string; repeatDays?: number[] }> = [];
  // Same day walk as buildNotificationPlan, so a native alarm reuses the id of the plain
  // notification for that occurrence: the full-screen alarm then REPLACES that notification
  // instead of ringing twice.
  // v9: instants come from the location wall clock, never from the phone's zone.
  const next = (key: string, time: string, repeatDays?: number[]): { at: Date; id: number } | null => {
    const hit = upcomingWallInstants(time).find((occ) => !repeatDays || !repeatDays.length || repeatDays.length >= 7 || repeatDays.includes(occ.weekday));
    return hit ? { at: hit.at, id: hashId(`${key}_${hit.dateKey}_${time}`) } : null;
  };
  const name = d.settings.name || 'Champion';
  if (d.settings.alarmEnabled && d.settings.wakeTime) {
    const hit = next('wake', d.settings.wakeTime);
    // v8: the native side advances a repeating alarm itself after it rings (and restores it after a reboot).
    if (hit) out.push({ ...hit, title: `⏰ Core Alarm — ${d.settings.alarmLabel || 'Rise & Win'}`, body: `Wake up, ${name}. Core is opening — solve the challenge to silence it.`, at: hit.at, time: d.settings.wakeTime });
  }
  for (const alm of d.customAlarms || []) {
    if (!alm.enabled || !alm.time || (d.settings.alarmEnabled && alm.time === d.settings.wakeTime)) continue;
    const hit = next(`alm_${alm.id}`, alm.time, alm.repeatDays);
    if (hit) out.push({ id: hit.id, at: hit.at, title: `⏰ Core Alarm — ${alm.label}`, body: `Tap to start: ${alm.label}.`, time: alm.time, repeatDays: alm.repeatDays });
  }
  // v8: schedule events flagged "ring like an alarm" are real native alarms too.
  const weekday = wallWeekday();
  for (const ev of eventsForDay(d.schedule, clockTodayKey(), weekday)) {
    if (!ev.alarm) continue;
    const hit = next(`evt_${ev.id}`, ev.start);
    if (hit) out.push({ id: hit.id, at: hit.at, title: `⏰ ${ev.title}`, body: ev.notes || 'Your scheduled event starts now.', time: ev.repeatDays?.length || ev.endDate ? ev.start : undefined, repeatDays: ev.repeatDays });
  }
  return out.slice(0, 8);
}

function syncNativeAlerts(d: CoreData): void {
  const now = clockNow();
  void syncScheduledNotifications(buildNotificationPlan(d, now));
  if (!isNativeApp()) return;
  const plan = buildWakeAlarmPlan(d, now);
  const ids = plan.map((p) => p.id);
  const stale = wakeAlarmIds.filter((id) => !ids.includes(id));
  wakeAlarmIds = ids;
  for (const id of stale) void cancelWakeAlarm(id).catch(() => undefined);
  for (const alarm of plan) void scheduleWakeAlarm({ ...alarm, at: alarm.at.getTime() }).catch(() => undefined);
}

function buildNotificationPlan(d: CoreData, now: Date = clockNow()): ScheduledNotification[] {
  const items: ScheduledNotification[] = [];
  const name = d.settings.name || 'Champion';
  const lineFor = (dateKey: string, key: string) => cachedLine(d, dateKey, key);
  const addForDays = (
    idKey: string,
    time: string,
    title: string,
    bodyFor: (dateKey: string) => string,
    extra: Record<string, string>,
    repeatDays?: number[],
    /** v5: per-day recurrence check (weekly weekdays / monthly day / once). */
    dueOn?: (dateKey: string) => boolean
  ) => {
    for (const occ of upcomingWallInstants(time)) {
      if (repeatDays && repeatDays.length && repeatDays.length < 7 && !repeatDays.includes(occ.weekday)) continue;
      if (dueOn && !dueOn(occ.dateKey)) continue;
      items.push({ id: hashId(`${idKey}_${occ.dateKey}_${time}`), title, body: bodyFor(occ.dateKey), at: occ.at, extra });
    }
  };
  if (d.settings.alarmEnabled && d.settings.wakeTime) {
    addForDays('wake', d.settings.wakeTime, `⏰ Core Alarm — ${d.settings.alarmLabel || 'Rise & Win'}`, (dk) => lineFor(dk, 'brief:morning') || `Wake up, ${name}. Solve the challenge to silence it.`, { coreAlarm: '1' });
  }
  for (const alm of d.customAlarms || []) {
    if (alm.enabled && alm.time && !(d.settings.alarmEnabled && alm.time === d.settings.wakeTime)) {
      addForDays(`alm_${alm.id}`, alm.time, `⏰ Core Alarm — ${alm.label}`, () => `Tap to start: ${alm.label}.`, { coreAlarm: '1', alarmId: alm.id });
    }
  }
  for (const rem of d.reminders) {
    if (rem.enabled && rem.intervalMinutes <= 0 && rem.time) {
      if (rem.oneOffDate && rem.oneOffDate < clockTodayKey()) continue;
      // v5: daily / weekly / monthly / once rules are honoured by the system notifications too.
      addForDays(`rem_${rem.id}`, rem.time, `Core — ${rem.category}`, (dk) => lineFor(dk, `rem:${rem.id}`) || rem.aiNote || rem.title, { reminderId: rem.id }, rem.repeatDays, (dk) => isReminderDueOn(rem, dk));
    }
  }
  for (const slot of d.settings.trainingSchedule || []) {
    if (slot.enabled && slot.time) {
      addForDays(`slot_${slot.id}`, slot.time, `Core — ${slot.label} Training`, (dk) => lineFor(dk, `slot:${slot.id}`) || `${slot.discipline} session starts now.`, { reminderId: `slot_${slot.id}` });
    }
  }
  // v8: timed routine steps get a notification at their clock time (the coach's forcing check-in
  // happens in the app; this reaches the user when Core is in the background).
  if (d.settings.routineNudge !== false) {
    const weekday = wallWeekday();
    for (const r of d.routines) {
      if (r.timed === false || r.coach === false || !routineDueOn(r, weekday)) continue;
      for (const t of stepTimes(r, d.settings)) {
        if (t.step.done) continue;
        addForDays(`rt_${r.id}_${t.step.id}`, toHm(t.start), `Core — ${r.title}`, (dk) => lineFor(dk, `rt:${r.id}:${t.step.id}`) || `${t.step.title} · ${formatRange(t.start, t.end)} — start now.`, { coreRoutineStep: `${r.id}:${t.step.id}`, reminderId: `rt_${r.id}_${t.step.id}` });
      }
    }
    // v8: schedule events remind a little before they start.
    for (const ev of eventsForDay(d.schedule, clockTodayKey(), weekday)) {
      if (ev.doneDates?.[clockTodayKey()]) continue;
      const lead = ev.remindBefore === undefined ? 10 : Math.max(0, ev.remindBefore);
      const atMin = Math.max(0, parseHHMMToMinutes(ev.start, 0) - lead);
      addForDays(`evt_${ev.id}`, toHm(atMin), `Core — ${ev.category}: ${ev.title}`, (dk) => lineFor(dk, `evt:${ev.id}`) || `${ev.title}${ev.place && ev.place !== 'anywhere' ? ` (${ev.place})` : ''} at ${formatHHMM12h(ev.start)}${ev.notes ? ` — ${ev.notes}` : ''}.`, { coreEvent: ev.id, reminderId: `evt_${ev.id}` });
    }
  }
  // Medicine doses that have no reminder of their own (safety net — the store normally creates one per dose).
  const todayKey = clockTodayKey();
  for (const med of d.medicines || []) {
    if (!med.enabled) continue;
    const doses = dosesToday([med], d.medicationLogs, wall(), todayKey);
    for (const dose of doses) {
      if (d.reminders.some((r) => r.medicineId === med.id && r.time === dose.time && r.enabled)) continue;
      const text = doseReminderText(dose);
      addForDays(`dose_${dose.key}`, dose.time, `Core — Medicine: ${text.title}`, (dk) => lineFor(dk, `med:${dose.key}`) || text.body, { coreDose: dose.key }, med.weekdays);
    }
  }
  // v2: proactive "what now" nudges with pre-generated coaching lines.
  const nudgeEvery = d.settings.nudgeEveryMinutes || 0;
  if (nudgeEvery > 0) {
    const bedMin = parseHm(d.settings.bedTime, 22 * 60 + 30);
    const wakeMin = parseHm(d.settings.wakeTime, 6 * 60);
    let min = Math.ceil((wallMinutes() + 1) / nudgeEvery) * nudgeEvery;
    let scheduled = 0;
    const nowMs = realNowMs();
    for (let dayOffset = 0; dayOffset < 2 && scheduled < 14; dayOffset++) {
      const dk = addDays(todayKey, dayOffset);
      for (let m = dayOffset === 0 ? min : 0; m < 1440 && scheduled < 14; m += nudgeEvery) {
        const inSleep = bedMin > wakeMin ? m >= bedMin || m < wakeMin : m >= bedMin && m < wakeMin;
        const at = instantAtWall(dk, m);
        if (inSleep || at.getTime() <= nowMs + 60_000 || at.getTime() > nowMs + 24 * 3600 * 1000) continue;
        const hourKey = `nudge:${String(Math.floor(m / 60)).padStart(2, '0')}:00`;
        items.push({
          id: hashId(`nudge_${at.toISOString()}`),
          title: `Core Coach — ${name}, what now?`,
          body: lineFor(dk, hourKey) || localLineFor(d, hourKey, wall()),
          at,
          extra: { coreNudge: '1' },
        });
        scheduled++;
      }
    }
  }
  // v2: "What are you doing right now?" prompts while the app is closed.
  if (d.settings.activityCheckinEnabled !== false) {
    for (const [h, m] of [[10, 0], [15, 0], [20, 0]] as const) {
      addForDays('checkin', `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`, `Core — What are you doing right now?`, () => `Coach check-in: tap to answer in one line, ${name}.`, { coreCheckIn: '1' });
    }
  }
  return items;
}

function parseHm(hhmm: string, fallback: number): number {
  const [h, m] = (hhmm || '').split(':').map(Number);
  return Number.isFinite(h) ? h * 60 + (m || 0) : fallback;
}

/** v5: "DHAKA · GMT+6" (or "Device zone") for the header / drawer. */
function clockShortLabel(status: { zone: string; source: string; synced: boolean }): string {
  if (!status.zone) return 'Device zone';
  return zoneLabel(status.zone).replace(status.zone, zoneShortLabel(status.zone));
}

type HeaderClockProps = { className?: string };

/** Small clock that ticks on its own so the whole app no longer re-renders every second. */
const HeaderClock = memo(function HeaderClock({ className }: HeaderClockProps) {
  const now = useNow(1000);
  return <span className={className || 'text-[11px] font-mono text-slate-400 tabular-nums'}>{formatTime12h(now)}</span>;
});

/** Renders the lock modal with its own 1-second clock (only this subtree re-renders). */
const LockModalHost: React.FC<{
  alert: ActiveLockAlert | null;
  speaking: boolean;
  frictionDelaySeconds?: number;
  snoozeAllowed?: boolean;
  snoozeMinutes?: number;
  onSpeakText: (text: string) => void;
  onComplete: () => void;
  onSnooze: (mins: number) => void;
  onQuickAction: (a: 'water' | 'breathing' | 'gym' | 'sleep' | 'meals' | 'discipline') => void;
}> = (props) => {
  const now = useNow(1000, Boolean(props.alert));
  return <DisciplineLockModal {...props} now={now} />;
};

interface ToastState {
  id: number;
  text: string;
  kind: 'info' | 'success' | 'warn';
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
  const [checkInOpen, setCheckInOpen] = useState<{ prompt?: string } | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [activeAlert, setActiveAlert] = useState<Reminder | null>(null);
  const [activeAlertAt, setActiveAlertAt] = useState<Date>(() => wall());
  // ---- v5 navigation: slide-in drawer on phones, collapsible sidebar on desktop ----
  const navDay = useTodayKey();
  const navBadgeValues = useMemo(() => navBadges(data, navDay), [data, navDay]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem('core_sidebar_collapsed_v1') === '1';
    } catch {
      return false;
    }
  });
  // v5 clock status shown in the drawer / header (zone + network sync).
  const [clockStatus, setClockStatus] = useState(() => ({ zone: currentZone(), source: currentZoneSource(), synced: isNetworkSynced(), skew: networkOffsetMs() }));
  // v10: the one-line proof that the app runs on internet time, live ("internet time ✓ (device clock off by 2 h 13 m)").
  const netClock = useNetClock();
  const clockStatusLine = clockStatusText(netClock);
  // Which sidebar groups are open (remembered between sessions).
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(loadFolded);
  const toggleGroup = useCallback((title: string) => {
    setOpenGroups((prev) => {
      const next = { ...prev, [title]: prev[title] === false };
      try {
        localStorage.setItem(FOLDED_KEY, JSON.stringify(next));
      } catch {
        // Ignore
      }
      return next;
    });
  }, []);
  // Drawer: Esc closes, body scroll locks while open, swipe right→left on the panel closes it.
  const drawerMountedRef = useRef(false);
  useEffect(() => {
    if (drawerMountedRef.current) playSfx(drawerOpen ? 'open' : 'close');
    drawerMountedRef.current = true;
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [drawerOpen]);
  const drawerTouchX = useRef<number | null>(null);
  const drawerSwipe = {
    onTouchStart: (e: React.TouchEvent) => {
      drawerTouchX.current = e.touches[0]?.clientX ?? null;
    },
    onTouchEnd: (e: React.TouchEvent) => {
      const start = drawerTouchX.current;
      drawerTouchX.current = null;
      if (start === null) return;
      const end = e.changedTouches[0]?.clientX ?? start;
      if (start - end > 60) setDrawerOpen(false);
    },
  };
  const [lockAlert, setLockAlert] = useState<ActiveLockAlert | null>(null);
  const [runningRoutineId, setRunningRoutineId] = useState<string | null>(null);
  const scheduleFocusDateRef = useRef<string | null>(null);
  const [speakingStoic, setSpeakingStoic] = useState(false);
  // ---- v3 ----
  const [locked, setLocked] = useState(() => Boolean(hasPin() && data.settings.pinLockEnabled));
  const [wizardOpen, setWizardOpen] = useState(() => !data.settings.onboarded);
  const [showPlanner, setShowPlanner] = useState(false);
  /** v5.5: the universal Capture sheet (photo for anything) + what it was opened for. */
  const [capture, setCapture] = useState<{ open: boolean; category?: ProofCategory; link?: CaptureLink }>({ open: false });
  const openCapture = useCallback((category?: ProofCategory, link?: CaptureLink) => setCapture({ open: true, category, link }), []);
  const closeCapture = useCallback(() => setCapture((c) => ({ ...c, open: false })), []);
  const [audit, setAudit] = useState<AuditRequest | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);

  // v4: play the page-enter animation when the new page is actually on screen (after its lazy chunk loads)
  const pageRef = useRef<HTMLDivElement>(null);
  const [pageReady, setPageReady] = useState(0);
  const onPageReady = useCallback(() => setPageReady((n) => n + 1), []);
  useEffect(() => {
    const el = pageRef.current;
    if (!el || !pageReady) return;
    el.classList.remove('page-in');
    void el.offsetWidth; // restart the CSS animation
    el.classList.add('page-in');
  }, [pageReady]);

  // v4: urge shield banner — warns before a learned risky window opens (see the minute tick)
  const [shield, setShield] = useState<{ window: RiskWindow; why: string } | null>(null);
  const shieldRef = useRef<string | null>(null);

  // v4: badges — computed from history; a newly unlocked badge is logged and announced once.
  const badgeTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    window.clearTimeout(badgeTimer.current);
    badgeTimer.current = window.setTimeout(() => {
      const state = rankState(data);
      const ids = newBadgeIds(state, data.rankLog);
      if (!ids.length) return;
      store.appendRankLog(ids);
      const titles = ids.map((id) => state.badges.find((b) => b.id === id)?.title || '').filter(Boolean);
      showToast(ids.length === 1 ? `Badge unlocked — ${titles[0]}` : `${ids.length} badges unlocked — see Rank in Discipline HQ`, 'success');
      haptic('success', data.settings);
    }, 2500);
    return () => window.clearTimeout(badgeTimer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);
  const [dimmed, setDimmed] = useState(false);

  const battery = useBattery();
  const weather = useWeather();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const isOnline = useOnlineStatus();

  const firedCustomAlarmsRef = useRef<Set<string>>(new Set());
  const batteryLastAlertMsRef = useRef(0);
  const batterySilencedRef = useRef(false);
  const screenTimeLastWarnMsRef = useRef(0);
  const bedLastAlertMsRef = useRef(0);
  const nightWarnedRef = useRef(false);
  const firedDosesRef = useRef<Set<string>>(new Set());
  const lastCheckInRef = useRef(0);
  const lastCoachLineRef = useRef(0);
  const visibleSinceRef = useRef(realNowMs());
  const tickCountRef = useRef(0);
  const phoneRealityWarnedRef = useRef<Record<string, number>>({});
  const linesTriggeredRef = useRef('');
  /** v7: reminders that fire within this window are spoken as one sentence. */
  const REMINDER_SPEECH_WINDOW_MS = 6000;
  // ---- v3 ----
  const auditOpenRef = useRef(false);
  const auditShownRef = useRef('');
  const sunsetWindRef = useRef('');
  const sunsetLockRef = useRef('');
  const ruleNudgeRef = useRef({ date: '', count: 0, lastMs: 0 });
  const reviewPromptRef = useRef('');
  const hiddenAtRef = useRef(0);
  const initiativeBusyRef = useRef(false);
  // v5.5: settle challenge outcomes (completed / failed) once data or the clock changes; idempotent.
  // v7: when a challenge ends, the moment gets music — a victory theme when it is completed, the
  // Reset theme when it failed — and one spoken line. Statuses are compared with the last render,
  // so each challenge is celebrated / acknowledged exactly once.
  const challengeStatusRef = useRef<Record<string, string>>({});
  useEffect(() => {
    store.settleChallenges();
    const now: Record<string, string> = {};
    for (const c of data.challenges || []) {
      now[c.id] = c.status;
      const before = challengeStatusRef.current[c.id];
      if (before !== 'active') continue;
      if (c.status === 'completed') {
        playSting('victory');
        haptic('success', data.settings);
        requestCoachCue(`${c.title} — challenge complete. You kept your word for every day of it. That is who you are now.`);
      } else if (c.status === 'failed') {
        playSting('failure');
        requestCoachCue(`${c.title} ended without the win. One failed challenge is a lesson, not a verdict. Name what broke it, then start again smaller.`);
      }
    }
    challengeStatusRef.current = now;
  }, [data.challenges, data.settings, data.settings.networkTimeSync, store.settleChallenges]);
  const initiativeRemindersRef = useRef({ date: '', count: 0 });
  const snapshotRef = useRef('');
  const runInitiativeRef = useRef<() => Promise<void>>(async () => {});
  const breakDownGoalRef = useRef<(goalId: string) => Promise<void>>(async () => {});

  useEffect(() => {
    const off = installMusicVisibilityGuard();
    return off;
  }, []);

  // v7 photo proofs: when a photo-proven habit (making the bed, face wash, teeth, a clean room) is
  // switched on — on a page or by the coach — and there is no photo of it today, offer the camera.
  // One watcher for every path, so nothing is asked twice.
  const careChecklistRef = useRef<Partial<DailyChecklist> | undefined>(undefined);
  useEffect(() => {
    const todayKey = toDateKey(wall());
    const next = dataRef.current.dailyLogs?.[todayKey]?.dailyChecklist || {};
    const prev = careChecklistRef.current;
    careChecklistRef.current = next;
    if (!prev) return;
    for (const gap of newlyDoneWithoutPhoto(prev, next, dataRef.current.proofs, todayKey)) {
      emit('proofPrompt', { category: gap.category, item: gap.item });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.dailyLogs]);

  const openPanic = useCallback(() => {
    playSfx('panic');
    setShowPanicModal(true);
  }, []);

  const navigate = useCallback((tab: NavTab) => {
    setActiveTab(tab);
    // v5.2: every page has its own short accent — the app sounds alive and you can hear where you went.
    playSfx(
      tab === 'today' ? 'navHome'
        : tab === 'gym' || tab === 'timers' ? 'navTrain'
        : tab === 'sleep' || tab === 'breathing' || tab === 'medicines' ? 'navMind'
        : tab === 'charts' || tab === 'settings' || tab === 'journal' || tab === 'journey' ? 'navData'
        : tab === 'water' || tab === 'meals' ? 'navBody'
        : 'pop'
    );
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const showToast = useCallback((text: string, kind: ToastState['kind'] = 'info') => {
    if (!text) return;
    setToast({ id: realNowMs() + Math.random(), text, kind });
    // v5: toasts have a voice of their own
    if (kind === 'success') playSfx('success');
    else if (kind === 'warn') playSfx('warn');
    else playSfx('tick');
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3800);
    return () => window.clearTimeout(t);
  }, [toast]);

  // v5: when the AI voice cannot speak (offline / no key / over quota) tell the user once — never silently swap to a robotic voice.
  useEffect(() => onTtsFailure((message) => showToast(message, 'warn')), [showToast]);
  // v5.6: short spoken coach lines at the moments that matter (a challenge day held, the evening review,
  // a streak milestone, a comeback). One gate for all of them: the auto-voice setting, and never on top
  // of a reply that is still playing.
  const cueSettingsRef = useRef(data.settings);
  cueSettingsRef.current = data.settings;
  useEffect(
    () =>
      onCoachCue((line) => {
        const settings = cueSettingsRef.current;
        if (!(settings.autoSpeak || settings.stoicAutoVoice)) return;
        if (isAppAudioPlaying()) return;
        // No voice configured (and not on the device voice) — stay quiet instead of warning after every check-in.
        if ((settings.ttsEngine || 'gemini') === 'gemini' && !hasVoiceProvider()) return;
        void speakCoachSpeech(line, settings, undefined, { isCue: true }).catch(() => undefined);
      }),
    []
  );

  // Unlock Web Audio cleanly on first user interaction so alarms & pours play reliably on mobile
  useEffect(() => {
    installSfxTaps();
    setSfxEnabled(data.settings.sfx !== false);
    setSfxVolume(typeof data.settings.sfxVolume === 'number' ? data.settings.sfxVolume : 0.6);
  }, [data.settings.sfx, data.settings.sfxVolume]);

  useEffect(() => {
    const unlock = () => {
      unlockAudio();
      unlockSfx();
    };
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  // Request AI-generated Stoic / discipline check-in line (background → budget-aware)
  const requestStoicAI = useCallback(
    async (occasion = 'daily discipline reset'): Promise<string | null> => {
      try {
        const latest = dataRef.current;
        const today = toDateKey();
        const metrics = latest.dailyLogs[today] || emptyDailyMetrics();
        const doneHabits = latest.habits.filter((h) => isHabitComplete(h, latest.habitLogs[today]?.[h.id])).length;
        const summary = `${doneHabits}/${latest.habits.length} habits, ${metrics.waterMl}ml water, ${metrics.workoutMinutes}m workout`;
        const json = await aiRequestBackground<{ text?: string }>('/api/voice/stoic', {
          occasion,
          timeText: formatTime12h(wall()),
          name: latest.settings.name,
          battery: battery.level,
          summary,
        }, 20000);
        return json?.text?.trim() || null;
      } catch {
        return null;
      }
    },
    [battery.level]
  );

  const weatherText = weather.tempC !== null ? `${weather.tempC}°C ${weather.condition}` : '';

  // Speak naturally via configured lightweight local male TTS, Hybrid, or cloud TTS
  const speakText = useCallback(
    async (text: string) => {
      // v6: while a Live voice session is open the coach is already talking through it — hand the
      // line to the live model instead of playing a second TTS voice on top of the conversation.
      const bridge = getCoachBridge();
      if (bridge?.isLive()) {
        bridge.cue(`[reminder] Tell the user now, in one short natural sentence: "${text}".`);
        lastCoachLineRef.current = realNowMs();
        return;
      }
      // Voice Talk is listening: keep it from transcribing this line as a command.
      bridge?.announceSpokenLine(text);
      setSpeakingStoic(true);
      lastCoachLineRef.current = realNowMs();
      try {
        await speakCoachSpeech(text, dataRef.current.settings, 'Deep, calm, authoritative, grounded male Stoic mentor voice', { isCue: true, priority: 'announce' });
      } finally {
        setSpeakingStoic(false);
      }
    },
    []
  );

  // Speak live 12-hour time + Stoic / AI discipline briefing (briefing lines come from the pre-generated cache first)
  const speakBriefing = useCallback(
    async (customText?: string) => {
      if (customText) {
        await speakText(customText);
        return;
      }
      setSpeakingStoic(true);
      const d = dataRef.current;
      const today = toDateKey();
      const timeStr = formatTime12h(wall());
      const cached = cachedLine(d, today, 'brief:midday') || cachedLine(d, addDays(today, -1), 'brief:midday');
      const aiLine = cached || (await requestStoicAI('time check and Stoic discipline nudge'));
      const fallback = getRandomStoicQuote();
      const line = aiLine || `It is ${timeStr}. ${fallback.text} Remember: stay disciplined.`;
      await speakText(line);
    },
    [requestStoicAI, speakText]
  );

  const stopSpeaking = useCallback(() => {
    // v7: the user's stop also forgets the reminder lines still waiting to be spoken.
    stopAllSpeech();
    setSpeakingStoic(false);
  }, []);

  useEffect(() => {
    speakTextRef.current = speakText;
  }, [speakText]);

  const executeAgentActions = useAgentExecutor(data, store, activeTab === 'ai');

  // Persistent Focus timer: sessions keep counting on every page and log themselves on completion.
  const focusTimer = useFocusTimer({
    onLogSession: store.logFocusSession,
    onLockWarning: (message) => {
      void speakCoachSpeech(message, dataRef.current.settings, undefined, { isCue: true, priority: 'announce' });
    },
  });

  // Non-alarm alerts must never replace a ringing alarm lock (that would hand the user a 1-tap dismiss).
  const pushLockAlert = useCallback((next: ActiveLockAlert) => {
    setLockAlert((prev) => (prev?.kind === 'alarm' && next.kind !== 'alarm' ? prev : next));
  }, []);

  /**
   * v9 spoken line for a fired reminder. Preset-type reminders (hydration, breathing, stoic lines…)
   * get a FRESH line written at the moment they fire — the coach knows the time, the weather, how
   * much was drunk so far — instead of repeating yesterday's sentence. Order:
   * fresh dynamic line (user-priority, capped per day) → pre-generated line → reminder aiNote → local rule.
   */
  const speakForReminder = useCallback(
    (rem: Reminder) => {
      const latest = dataRef.current;
      const today = toDateKey();
      const cached = cachedLine(latest, today, `rem:${rem.id}`) || rem.aiNote;
      const fallback = () => {
        const local = topLocalLine();
        return speakText(cached || local || `${rem.title}. ${getRandomStoicQuote().text}`);
      };
      const wantsFresh = latest.settings.aiReminderLines !== false && rem.speakAI !== false && ['Water', 'Breathing', 'Stoic', 'Gym', 'Focus', 'Sleep', 'Care', 'General'].includes(rem.category);
      if (!wantsFresh || !reminderLineBudget.take()) {
        if (cached) {
          void speakText(cached);
          return;
        }
        fallback();
        return;
      }
      aiRequest<{ text?: string }>('/api/coach/dynamic-reminder', {
        name: latest.settings.name,
        title: rem.title,
        category: rem.category,
        timeText: formatTime12h(wall()),
        weatherSummary: weatherText || (weather.tempC !== null ? `${weather.tempC}°C ${weather.condition}` : ''),
        snapshot: compactProgress(latest, today),
        hourly: weather.hourly.length ? weather.highlights.rain || weather.highlights.sun || '' : '',
      }, 20000, { background: false })
        .then((json) => {
          const spoken = json?.text?.trim();
          if (spoken) {
            // Overwrite the cached line so the notification body and any replay use the fresh words too.
            store.setAiLine(today, `rem:${rem.id}`, spoken);
            return speakText(spoken);
          }
          return fallback();
        })
        .catch(() => fallback());
    },
    [speakText, store, weather.condition, weather.tempC, weather.hourly, weather.highlights, weatherText]
  );

  const speakForReminderRef = useRef<(rem: Reminder) => void>(() => undefined);
  // Fresh reminder lines are user-facing moments (not background noise), so they get their own
  // generous daily cap instead of competing with the 60-request background budget.
  const reminderLineBudget = useMemo(() => {
    const KEY = 'core_ai_reminder_lines_v1';
    return {
      take: () => {
        try {
          const today = toDateKey();
          const raw = JSON.parse(localStorage.getItem(KEY) || '{}') as { date?: string; count?: number };
          const count = raw.date === today ? raw.count || 0 : 0;
          if (count >= 40) return false;
          localStorage.setItem(KEY, JSON.stringify({ date: today, count: count + 1 }));
          return true;
        } catch {
          return true;
        }
      },
    };
  }, []);
  useEffect(() => {
    speakForReminderRef.current = speakForReminder;
  }, [speakForReminder]);

  const topLocalLine = useCallback((): string | null => {
    const latest = dataRef.current;
    const rules = evaluateMoment(buildInput(latest, wall(), 0, 0, lastCoachLineRef.current));
    return rules.find((r) => r.severity !== 'info')?.line || null;
  }, []);

  /**
   * v7 smart reminder delivery. Reminders that fire in the same minute used to arrive one chime,
   * one modal and one spoken line per second — five at 7 AM meant five interruptions, each cutting
   * the previous spoken line off. Now the first of a burst is announced at once and everything that
   * follows within the window is spoken as ONE calm sentence ("Three reminders: …"). While a focus
   * session runs, non-strict reminders stay silent, and a reminder the user already handled is not
   * announced again at all.
   */
  const reminderSpeechRef = useRef<{ items: Reminder[]; timer: number | null }>({ items: [], timer: null });
  const lastReminderChimeRef = useRef(0);
  const flushReminderSpeech = useCallback(() => {
    const batch = reminderSpeechRef.current;
    batch.timer = null;
    const items = batch.items.splice(0);
    if (!items.length) return;
    const latest = dataRef.current;
    if (!latest.settings.stoicAutoVoice) return;
    if (items.length === 1) {
      speakForReminderRef.current(items[0]);
      return;
    }
    void speakTextRef.current(batchReminderLine(items.map((r) => ({ title: r.title, time: r.time }))));
  }, []);

  const fireReminder = useCallback(
    (rem: Reminder, opts?: { immediate?: boolean }) => {
      const q = getRandomStoicQuote();
      const latest = dataRef.current;
      const todayKey = toDateKey(wall());
      // Already done or skipped today → nothing to announce (it still shows as done on the page).
      // The Test button always announces, so the user can hear what a reminder sounds like.
      const outcome = latest.reminderLogs?.[todayKey]?.[rem.id];
      if (outcome && outcome.status !== 'missed' && !opts?.immediate) return;
      const focusing = opts?.immediate ? false : getFocusState().running;
      const firstOfBurst = opts?.immediate || realNowMs() - lastReminderChimeRef.current > 45_000;
      const postNotification = () => {
        if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
        try {
          new Notification(`Core — ${rem.category}`, { body: `${rem.title} (${formatTime12h(wall())})`, icon: assetUrl('/pwa-192x192.png') });
        } catch {
          // Ignore notification restrictions inside iframes
        }
      };
      if (firstOfBurst) {
        lastReminderChimeRef.current = realNowMs();
        postNotification();
        if (latest.settings.soundAlerts && !focusing) playReminderChime();
        if (latest.settings.strictCheckIn && rem.strict) {
          pushLockAlert({
            kind: 'reminder',
            title: rem.title,
            message: `It’s ${formatTime12h(wall())}. Complete this ${rem.category.toLowerCase()} check-in before moving on.`,
            reminder: rem,
            quote: `${q.text} — ${q.author}`,
          });
        } else {
          setActiveAlert(rem);
          setActiveAlertAt(wall());
        }
      } else {
        // A later reminder of the same burst: a silent notification; only a strict one takes the lock.
        postNotification();
        if (latest.settings.strictCheckIn && rem.strict) {
          pushLockAlert({
            kind: 'reminder',
            title: rem.title,
            message: `It’s ${formatTime12h(wall())}. Complete this ${rem.category.toLowerCase()} check-in before moving on.`,
            reminder: rem,
            quote: `${q.text} — ${q.author}`,
          });
        }
      }
      if (latest.settings.stoicAutoVoice && rem.speakAI && !focusing) {
        if (opts?.immediate) {
          speakForReminderRef.current(rem);
        } else {
          const batch = reminderSpeechRef.current;
          batch.items.push(rem);
          if (batch.timer === null) batch.timer = window.setTimeout(flushReminderSpeech, REMINDER_SPEECH_WINDOW_MS);
        }
      }
    },
    [flushReminderSpeech, pushLockAlert]
  );

  const triggerAlarm = useCallback(
    async (customAlarm?: CustomAlarm) => {
      const latest = dataRef.current;
      // v8: on Android the native ring (alarm stream, max volume) is already playing when the
      // alarm opened the app — the web alarm would only add a second, quieter sound on top.
      if (!(await isAlarmRinging()) && latest.settings.soundAlerts) {
        const songId = customAlarm?.soundId || latest.settings.alarmSoundId;
        const boost = alarmGainFor(latest.settings, customAlarm?.boostGain ?? latest.settings.alarmBoostGain ?? 2.4);
        const storedSong = songId ? await getAlarmAudio(songId).catch(() => null) : null;
        startAlarmSound(storedSong?.dataUrl, boost);
      }
      const q = getRandomStoicQuote();
      setLockAlert({
        kind: 'alarm',
        title: customAlarm?.label || latest.settings.alarmLabel || 'Rise & win the morning',
        message: 'This boosted alarm rings with overdrive loudness and no snooze. Solve 3 math checks or type I AM AWAKE to silence it.',
        quote: `${q.text} — ${q.author}`,
        alarmEndsAt: realNowMs() + 30 * 60 * 1000,
        alarmId: customAlarm?.id,
      });
      if (latest.settings.stoicAutoVoice) {
        const cached = cachedLine(latest, toDateKey(), 'brief:morning');
        if (cached) {
          void speakText(cached);
        } else {
          requestStoicAI(`strong alarm wake-up briefing (${customAlarm?.label || 'morning wake-up'}) urging the man to get out of bed right now`).then((line) => {
            if (line) void speakText(line);
          });
        }
      }
    },
    [requestStoicAI, speakText]
  );

  // ---- v8: the routine clock — when a timed step's moment arrives the coach forces it ----
  const routineNudgeRef = useRef<string>('');
  useEffect(() => {
    const check = () => {
      const latest = dataRef.current;
      if (latest.settings.routineNudge === false) return;
      const now = wall();
      const hit = activeRoutineStep(latest, now);
      if (!hit || hit.routine.coach === false) return;
      const key = `${toDateKey(now)}:${hit.routine.id}:${hit.step.id}`;
      if (routineNudgeRef.current === key || latest.routineNudgeLog?.[key]) return;
      // Only the first minutes of the step's window (or the first overdue minute) — never a popup hours later.
      if (hit.minutesLate > 3) return;
      routineNudgeRef.current = key;
      store.logRoutineNudge(toDateKey(now), hit.routine.id, hit.step.id);
      const q = getRandomStoicQuote();
      const window = formatRange(hit.time.start, hit.time.end);
      playSfx('reminder');
      pushLockAlert({
        kind: 'routineStep',
        title: `${hit.routine.title}: ${hit.step.title}`,
        message: `It's ${formatTime12h(now)} — ${hit.step.title} runs ${window}. ${Math.max(1, hit.step.minutes)} minutes. Do it now, nothing else.`,
        quote: `${q.text} — ${q.author}`,
        routineId: hit.routine.id,
        stepId: hit.step.id,
      });
      if (latest.settings.stoicAutoVoice) void speakText(stepNudgeLine(hit.step, hit.time, hit.minutesLate, latest.settings.name));
      void getCoachBridge()?.pushContext(`Routine step due now: ${hit.step.title} (${window}).`);
    };
    check();
    const t = window.setInterval(check, 30_000);
    return () => window.clearInterval(t);
  }, [pushLockAlert, speakText, store]);

  // v8: the native orb comes back on the next launch when the user left it on.
  useEffect(() => {
    if (!isNativeApp() || data.settings.voiceBubbleOverlay !== true) return;
    void hasOverlayPermission().then((granted) => {
      if (granted) void showVoiceBubble();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- v8: charger events — connected, full, removed (the coach says it out loud once) ----
  const chargerRef = useRef<{ charging: boolean; level: number | null; said: number }>({ charging: false, level: null, said: 0 });
  useEffect(() => {
    const prev = chargerRef.current;
    if (data.settings.chargerAnnouncements === false || battery.level === null) return;
    const say = (text: string) => {
      if (realNowMs() - prev.said < 90_000) return;
      prev.said = realNowMs();
      void speakCoachSpeech(text, data.settings, undefined, { priority: 'announce', ignoreLive: false });
    };
    if (battery.charging && !prev.charging) {
      const full = battery.level >= 100;
      say(full ? 'Charger connected — battery already full. Unplug soon to protect it.' : `Charger connected at ${battery.level} percent. Your alarms and reminders are safe now.`);
      showToast(`Charging · ${battery.level}%`, 'success');
    } else if (!battery.charging && prev.charging && prev.level !== null) {
      say(`Charger removed at ${battery.level} percent${battery.level >= 90 ? ' — charged and ready.' : battery.level <= 30 ? '. Keep an eye on it, the alarm needs power.' : '.'}`);
    } else if (battery.charging && prev.charging && battery.level >= 100 && prev.level !== null && prev.level < 100) {
      say('Fully charged. Unplug the charger now — 100% held for hours wears the battery down.');
    }
    chargerRef.current = { charging: battery.charging, level: battery.level, said: prev.said };
  }, [battery.charging, battery.level, data.settings, showToast]);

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
    if (!lockAlert) return;
    if (lockAlert.kind === 'alarm' && lockAlert.alarmEndsAt) {
      const left = lockAlert.alarmEndsAt - realNowMs();
      const t = window.setTimeout(() => {
        stopAlarmSound();
        setLockAlert(null);
      }, Math.max(500, left));
      return () => window.clearTimeout(t);
    }
  }, [lockAlert]);

  // Late-night phone guard (warns once per session if opened inside sleep window)
  useEffect(() => {
    if (!data.settings.nightGuard || nightWarnedRef.current) return;
    if (isWithinSleepWindow(wall(), data.settings.bedTime, data.settings.wakeTime)) {
      nightWarnedRef.current = true;
      const timer = window.setTimeout(() => {
        const q = getRandomStoicQuote();
        pushLockAlert({ kind: 'night', title: 'You should be resting right now', message: 'Your sleep window started. Put the phone down soon so tomorrow starts sharp and disciplined.', quote: `${q.text} — ${q.author}` });
        if (data.settings.stoicAutoVoice) {
          requestStoicAI('late night phone usage warning urging user to sleep').then((line) => {
            if (line) void speakText(line);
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
      batteryLastAlertMsRef.current = realNowMs();
      if (data.settings.soundAlerts) playBatteryAlertTone();
      pushLockAlert({ kind: 'battery', title: `Battery is low (${battery.level}%)`, message: 'Plug in your charger now so your reminders and morning alarm stay alive. This alert repeats every 5 minutes until charging.' });
      if (data.settings.stoicAutoVoice) speakText(`Heads up ${data.settings.name}. Your battery is at ${battery.level} percent. Please plug in your charger now.`);
    };
    if (realNowMs() - batteryLastAlertMsRef.current > 4.5 * 60 * 1000) alertBattery();
    const repeatId = window.setInterval(alertBattery, 5 * 60 * 1000);
    return () => window.clearInterval(repeatId);
  }, [battery.charging, battery.level, battery.low, data.settings.batteryAlerts, data.settings.name, data.settings.soundAlerts, data.settings.stoicAutoVoice, pushLockAlert, speakText]);

  // ---- Every minute: screen-time meter, bed alerts, check-ins, quit milestones, phone reality ----
  useEffect(() => {
    const id = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      const latest = dataRef.current;
      const now = wall();
      const todayKey = toDateKey(now);
      tickCountRef.current += 1;
      store.addScreenTimeMinutes(todayKey, 1);
      store.addOutOfBedMinutes(todayKey, 1);

      const bed = latest.bedEscape;
      const curHour = now.getHours();
      if (bed?.inBedNow && curHour >= 7 && curHour < 22 && realNowMs() - bedLastAlertMsRef.current > (bed.bedAlertIntervalMin || 45) * 60 * 1000) {
        bedLastAlertMsRef.current = realNowMs();
        if (latest.settings.soundAlerts) playReminderChime();
        if (latest.settings.stoicAutoVoice) {
          speakTextRef.current(`${latest.settings.name}, you marked yourself in bed during the day. Put the phone away, drop your feet on the floor, and start your 60 second bed escape.`);
        }
      }

      const usedHours = (latest.dailyLogs[todayKey]?.screenTimeHours || 0) + 1 / 60;
      const limitHours = latest.settings.screenTimeLimitHours ?? 3;
      if ((latest.settings.screenTimeAlertEnabled ?? true) && limitHours > 0 && usedHours >= limitHours && realNowMs() - screenTimeLastWarnMsRef.current > 30 * 60 * 1000) {
        screenTimeLastWarnMsRef.current = realNowMs();
        if (latest.settings.soundAlerts) playBatteryAlertTone();
        pushLockAlert({ kind: 'screentime', title: `Screen time hit ${usedHours.toFixed(1)}h today`, message: `You crossed your ${limitHours}h daily screen limit. Put the phone down, rest your eyes, stretch, or drink water.`, quote: 'Every hour stolen by your screen is an hour stolen from your real goals.' });
        if (latest.settings.stoicAutoVoice) speakTextRef.current(`${latest.settings.name}, you have used ${usedHours.toFixed(1)} hours of screen time today. Put the phone down right now and reset.`);
      }

      // v2: "What are you doing right now?" on the configured interval while the app is open.
      const lastSample = latest.activitySamples?.[0]?.at;
      const minutesSince = lastSample ? (realNowMs() - new Date(lastSample).getTime()) / 60000 : undefined;
      const visibleMinutes = (realNowMs() - visibleSinceRef.current) / 60000;
      const decision = shouldAskCheckIn(latest.settings, minutesSince, now, visibleMinutes);
      if (decision.ask && lockAlertRef.current?.kind !== 'alarm' && !auditOpenRef.current && !initiativeBusyRef.current && realNowMs() - lastCheckInRef.current > 20 * 60 * 1000) {
        lastCheckInRef.current = realNowMs();
        // v3: coach initiative — the agent decides between speaking, asking, reminding or staying quiet.
        void runInitiativeRef.current();
      }

      // v3: surprise audits — deterministic slots per day; photo proof; capped by the strictness level.
      const auditCount = auditsPerDay(latest.settings);
      if (auditCount > 0 && !auditOpenRef.current && lockAlertRef.current?.kind !== 'alarm' && now.getHours() >= 9 && !isWithinSleepWindow(now, latest.settings.bedTime, latest.settings.wakeTime)) {
        const due = dueAuditIndex(now, auditSlots(todayKey, auditCount), latest.audits?.[todayKey] || 0);
        const stamp = `${todayKey}:${due}`;
        if (due >= 0 && auditShownRef.current !== stamp) {
          auditShownRef.current = stamp;
          auditOpenRef.current = true;
          const topic = auditTopic(todayKey, due);
          if (latest.settings.soundAlerts) playReminderChime();
          setAudit({ ...topic });
          if (latest.settings.stoicAutoVoice) speakTextRef.current(`${latest.settings.name}. Surprise audit: ${topic.title}. ${topic.prompt}`);
        }
      }

      // v3: Digital Sunset — wind-down nudge, then a dimmed screen and a night lock from 30 min before bed.
      const inSleep = isWithinSleepWindow(now, latest.settings.bedTime, latest.settings.wakeTime);
      if (latest.settings.digitalSunset !== false) {
        const bedMin = parseHHMMToMinutes(latest.settings.bedTime, 22 * 60 + 30);
        const nowMin = now.getHours() * 60 + now.getMinutes();
        const untilBed = bedMin >= 12 * 60 ? bedMin - nowMin : bedMin + 1440 - nowMin;
        setDimmed((prev) => (prev === untilBed <= 30 ? prev : untilBed <= 30));
        if (untilBed > 30 && untilBed <= windDownMinutes(latest.settings) && sunsetWindRef.current !== todayKey) {
          sunsetWindRef.current = todayKey;
          showToast(`Digital Sunset: ${untilBed} minutes to bedtime`, 'info');
          if (latest.settings.stoicAutoVoice) {
            const line = cachedLine(latest, todayKey, 'brief:night') || buildVoiceBriefingText(latest, 'night');
            void speakTextRef.current(line);
          }
        }
        if (untilBed <= 30 && untilBed > 0 && sunsetLockRef.current !== todayKey && latest.settings.nightGuard) {
          sunsetLockRef.current = todayKey;
          const q = getRandomStoicQuote();
          pushLockAlert({ kind: 'night', title: 'Digital Sunset — put the phone down', message: `${untilBed} minutes to your ${latest.settings.bedTime} bedtime. The screen stays dimmed until lights out.`, quote: `${q.text} — ${q.author}` });
        }
      } else {
        setDimmed(false);
      }
      void inSleep;

      // v3: personal nudge lines — when a coach rule fires, ask the AI for a tailored line (cached per rule per day).
      const nudge = ruleNudgeRef.current;
      if (nudge.date !== todayKey) {
        nudge.date = todayKey;
        nudge.count = 0;
        nudge.lastMs = 0;
      }
      if (latest.settings.stoicAutoVoice && nudge.count < 6 && realNowMs() - nudge.lastMs > 45 * 60 * 1000 && realNowMs() - lastCoachLineRef.current > 45 * 60 * 1000 && lockAlertRef.current?.kind !== 'alarm' && !auditOpenRef.current && !initiativeBusyRef.current) {
        const top = evaluateMoment(buildInput(latest, now, minutesSince || 0, 0, lastCoachLineRef.current)).find((r) => r.severity !== 'info');
        if (top) {
          nudge.lastMs = realNowMs();
          nudge.count += 1;
          const key = `rule:${top.id}`;
          const cached = cachedLine(latest, todayKey, key);
          if (cached) {
            void speakTextRef.current(cached);
          } else if (latest.settings.aiPersonalNudges !== false) {
            aiRequestBackground<{ text?: string }>('/api/voice/stoic', {
              occasion: `nudge about "${top.title}" — the built-in line is: ${top.line}`,
              timeText: formatTime12h(now),
              name: latest.settings.name,
              battery: battery.level,
              summary: compactProgress(latest, todayKey),
            }, 20000)
              .then((json) => {
                const text = json?.text?.trim();
                if (text) {
                  store.setAiLine(todayKey, key, text);
                  return speakTextRef.current(text);
                }
                return speakTextRef.current(top.line);
              })
              .catch(() => speakTextRef.current(top.line));
          } else {
            void speakTextRef.current(top.line);
          }
        }
      }

      // v3: medicine refill — low stock becomes a shopping-list item (once per stock level).
      for (const med of latest.medicines || []) {
        if (med.enabled === false) continue;
        const daysLeft = stockDaysLeft(med);
        if (daysLeft === null || daysLeft > 5) continue;
        if ((latest.refill?.notifiedAtStock || {})[med.id] === med.stock) continue;
        store.setRefillNotified(med.id, med.stock as number);
        store.addShoppingItem(`${med.name} — refill (${daysLeft} day${daysLeft === 1 ? '' : 's'} left)`);
        showToast(`${med.name} is running low — added to your shopping list`, 'warn');
      }

      // v3: weekly review prompt — Sunday evening, once a week.
      if (now.getDay() === 0 && now.getHours() >= 20) {
        const week = isoWeekKey(now);
        if (reviewPromptRef.current !== week) {
          reviewPromptRef.current = week;
          showToast('Weekly review is ready — Discipline HQ', 'info');
        }
      }

      // v4: urge shield — 15 minutes before a learned risky window opens, once per window.
      if ((latest.triggers || []).length >= MIN_TRIGGERS) {
        const win = topRiskWindow(latest.triggers, now);
        if (win && shieldDue(win)) {
          const key = shieldKey(win);
          if (shieldRef.current !== key) {
            shieldRef.current = key;
            const why = (latest.quitHabits || []).map((q) => q.why).filter(Boolean).join(' ');
            setShield({ window: win, why });
            if (latest.settings.stoicAutoVoice !== false) void speakCoachSpeech(shieldLine(win, why), latest.settings, undefined, { isCue: true });
          }
        } else if (!win) {
          shieldRef.current = null;
        }
      }

      // v2: quit milestones (zero-token celebration) + best-streak bookkeeping.
      for (const q of latest.quitHabits || []) {
        const due = dueMilestones(q, now);
        if (due.length) {
          store.updateQuitHabit(q.id, { milestonesHit: [...(q.milestonesHit || []), ...due], bestStreak: Math.max(q.bestStreak || 0, cleanDays(q.startedAt, now)) });
          const biggest = due[due.length - 1];
          showToast(`${biggest} day${biggest > 1 ? 's' : ''} clean on ${q.title} — milestone unlocked`, 'success');
          if (latest.settings.stoicAutoVoice) speakTextRef.current(`${latest.settings.name}, ${biggest} days clean on ${q.title}. That is real discipline. Keep going.`);
        } else {
          const days = cleanDays(q.startedAt, now);
          if (days > (q.bestStreak || 0)) store.updateQuitHabit(q.id, { bestStreak: days });
        }
      }

      // v2: Phone Reality — other-app usage from Android (every 15 minutes while open).
      if (latest.settings.phoneRealityEnabled && isNativeApp() && tickCountRef.current % 15 === 0) {
        void (async () => {
          if (!(await hasUsageAccess())) return;
          const usage = await queryOtherAppUsageToday();
          if (!usage) return;
          store.mergeAppUsage(todayKey, Object.fromEntries(usage.apps.map((a) => [a.name, a.minutes])));
          const limits = latest.settings.phoneRealityPerAppLimits || {};
          for (const app of usage.apps) {
            const limit = limits[app.name] || limits[app.package];
            if (limit && app.minutes >= limit && realNowMs() - (phoneRealityWarnedRef.current[app.name] || 0) > 30 * 60 * 1000) {
              phoneRealityWarnedRef.current[app.name] = realNowMs();
              pushLockAlert({ kind: 'screentime', title: `Phone Reality: ${app.name} at ${app.minutes}m`, message: `You passed your ${limit}-minute limit on ${app.name}. Close it and come back to your day.` });
              if (latest.settings.stoicAutoVoice) speakTextRef.current(`${latest.settings.name}, ${app.name} has taken ${app.minutes} minutes today. Close it now.`);
            }
          }
        })();
      }
    }, 60 * 1000);
    return () => window.clearInterval(id);
  }, [battery.level, pushLockAlert, showToast, store]);

  useEffect(() => {
    auditOpenRef.current = Boolean(audit);
  }, [audit]);

  // ---- v5 proactive coach: speaks first when something is missed, pending or the day went quiet ----
  const firedNudgesRef = useRef<Set<string>>(new Set());
  const firedDayRef = useRef('');
  const lastNudgeMinuteRef = useRef(-999);
  const maybeProactive = useCallback(
    (justMissed: Array<{ id: string; title: string; time: string }>) => {
      const latest = dataRef.current;
      const w = wall();
      const today = toDateKey(w);
      if (firedDayRef.current !== today) {
        firedDayRef.current = today;
        firedNudgesRef.current = new Set();
        lastNudgeMinuteRef.current = -999;
      }
      const mins = w.getHours() * 60 + w.getMinutes();
      const quiet = isWithinSleepWindow(w, latest.settings.bedTime, latest.settings.wakeTime) || latest.settings.coachInitiative === false;
      const nudge = pickProactiveNudge(
        latest,
        { wallMinutes: mins, todayKey: today, justMissed, firedToday: firedNudgesRef.current, quiet },
        lastNudgeMinuteRef.current
      );
      if (!nudge) return;
      firedNudgesRef.current.add(nudge.key);
      lastNudgeMinuteRef.current = mins;
      const reasonText: Record<ProactiveReason, string> = {
        missed: 'a scheduled reminder was just missed',
        pending_habits: 'the day is getting late and habits are still open',
        quiet_day: 'nothing has been logged yet today',
        evening_wrap: 'the day is ending',
      };
      playSfx(nudge.reason === 'missed' ? 'notify' : 'bell');
      void aiRequestBackground<{ text?: string }>('/api/coach/proactive', {
        name: latest.settings.name || 'Champion',
        reason: reasonText[nudge.reason],
        detail: nudge.detail,
        timeText: formatTime12h(w),
        snapshot: compactProgress(latest, today),
      }, 20000)
        .then((json) => {
          const text = json?.text?.trim();
          if (text) {
            showToast(text, 'info');
            if (latest.settings.stoicAutoVoice) void speakTextRef.current(text);
          } else {
            showToast(nudge.detail, 'warn');
          }
        })
        .catch(() => showToast(nudge.detail, 'warn'));
    },
    [showToast]
  );
  useEffect(() => {
    const id = window.setInterval(() => maybeProactive([]), 60_000);
    return () => window.clearInterval(id);
  }, [maybeProactive]);

  // ---- Scheduler: alarms, reminders, chimes, training slots, briefings, medicine doses ----
  // Runs every second (on an interval, not on render) and again whenever the app returns to
  // the foreground, so alarms/reminders whose time passed while the phone was asleep are caught up.
  const schedulerTick = useCallback(
    (resume: boolean) => {
      const latest = dataRef.current;
      // v5: the location wall clock drives every "what time is it" decision.
      const now = wall();
      runSchedulerTick(now, latest, schedStateRef.current, {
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
          if (!latest.settings.stoicAutoVoice) return;
          const cached = cachedLine(latest, toDateKey(now), `brief:${slot}`);
          void speakTextRef.current(cached || buildVoiceBriefingText(latest, slot));
        },
        openNightAuditPrompt: () =>
          pushLockAlert({
            kind: 'reminder',
            title: '9:30 PM Night Audit — 60 Seconds',
            message: 'Close the day honestly: Did you keep your word, what broke your focus, and what is your #1 win tomorrow?',
            quote: 'We suffer more in imagination than in reality — review the day clearly and sleep in peace.',
          }),
        // v5: reminders whose time passed un-done become "missed" (shown on Home + Reminders + stats).
        markMissed: () => {
          const missedIds = store.markMissedReminders();
          if (missedIds.length) playSfx('missed');
          // v7 "if I miss, remind me again": every reminder that just became missed gets a one-off
          // catch-up reminder later today (never twice, never for interval or catch-up reminders).
          if (latest.settings.autoFollowUpMissed !== false) {
            // `wall()` is the user's location clock — the same clock the scheduler fires on.
            const now = wall();
            const todayKey = toDateKey(now);
            for (const id of missedIds) {
              const rem = latest.reminders.find((r) => r.id === id);
              if (!rem) continue;
              const follow = catchUpReminderFor({ reminder: rem, now, bedTime: latest.settings.bedTime, wakeTime: latest.settings.wakeTime, todayKey, existing: latest.reminders });
              if (follow) store.addReminder({ ...follow, intervalMinutes: 0, enabled: true, createdByAi: true, speakAI: true });
            }
          }
          // v7: a one-off reminder whose day is over is switched off, so it stops counting as active.
          const expired = expiredOneOffIds(latest.reminders, toDateKey(wall()));
          if (expired.length) store.disableReminders(expired);
          if (missedIds.length) {
            const just = missedIds.map((id) => latest.reminders.find((r) => r.id === id)).filter((r): r is Reminder => Boolean(r)).map((r) => ({ id: r.id, title: r.title, time: formatHHMM12h(r.time) }));
            // The store write lands on the next render; the nudge reads the live ref a moment later.
            window.setTimeout(() => maybeProactive(just), 400);
          }
          if (missedIds.length && latest.settings.talkativeCoach !== false) {
            const titles = missedIds.map((id) => latest.reminders.find((r) => r.id === id)?.title).filter(Boolean);
            showToast(`Missed: ${titles.slice(0, 2).join(', ')}${titles.length > 2 ? ` +${titles.length - 2}` : ''}`, 'warn');
          }
        },
      }, { resume, realNowMs: realNowMs() });

      // v2 safety net: a dose whose time arrived but has no reminder of its own.
      const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      const todayKey = toDateKey(now);
      for (const dose of dosesToday(latest.medicines || [], latest.medicationLogs, now, todayKey)) {
        if (dose.time !== time || dose.status) continue;
        const stamp = `${todayKey}_${dose.key}`;
        if (firedDosesRef.current.has(stamp)) continue;
        if (latest.reminders.some((r) => r.medicineId === dose.medicine.id && r.time === dose.time && r.enabled)) continue;
        firedDosesRef.current.add(stamp);
        const text = doseReminderText(dose);
        if (latest.settings.soundAlerts) playReminderChime();
        const cached = cachedLine(latest, todayKey, `med:${dose.key}`);
        if (latest.settings.strictCheckIn) {
          pushLockAlert({ kind: 'reminder', title: text.title, message: `${text.body}. Mark it taken or skipped.`, reminder: { id: `dose_${dose.key}`, title: text.title, category: 'Medicine', time: dose.time, intervalMinutes: 0, enabled: true, strict: true, speakAI: true, medicineId: dose.medicine.id }, quote: 'Take your medicine on time — consistency is discipline too.' });
        } else {
          showToast(text.body);
        }
        if (latest.settings.stoicAutoVoice && cached) speakTextRef.current(cached);
      }
    },
    [pushLockAlert, showToast, store.markReminderTriggered, maybeProactive]
  );

  // ---- v5 clock: time zone from the device location + network time correction ----
  // Runs once on start, again when the app comes back (at most every 6 h), and whenever the user
  // flips the clock mode in Settings. Every failure degrades to the device clock silently.
  const lastZoneProbeRef = useRef(0);
  // v9: the network clock itself is re-checked every 30 minutes while the app is open (a phone clock
  // that drifts or a manual change used to go unnoticed for six hours).
  const lastNetSyncRef = useRef(0);
  const refreshClock = useCallback(async (force = false) => {
    const settings = dataRef.current.settings;
    const zoneDue = force || realNowMs() - lastZoneProbeRef.current > ZONE_REFRESH_MS;
    const netDue = settings.networkTimeSync !== false && realNowMs() - lastNetSyncRef.current > NET_RESYNC_MS;
    if (!zoneDue && !netDue) {
      setClockStatus({ zone: currentZone(), source: currentZoneSource(), synced: isNetworkSynced(), skew: networkOffsetMs() });
      return;
    }
    const skewBefore = networkOffsetMs();
    if (zoneDue) lastZoneProbeRef.current = realNowMs();
    if (netDue) lastNetSyncRef.current = realNowMs();
    const [zone, synced] = await Promise.all([zoneDue ? detectZone(settings.clockMode !== 'device') : Promise.resolve({ zone: currentZone(), source: currentZoneSource(), lat: null, lon: null }), netDue ? syncNetworkTime(true) : Promise.resolve(isNetworkSynced())]);
    // A corrected clock moves every planned alarm: rebuild the native schedule right away.
    if (Math.abs(skewBefore - networkOffsetMs()) > 30_000) syncNativeAlerts(dataRef.current);
    setClockStatus({ zone: zone.zone, source: zone.source, synced, skew: networkOffsetMs() });
    const patch: Partial<CoreData['settings']> = { timeZone: zone.zone };
    if (zone.lat !== null && zone.lon !== null) {
      patch.locationLat = zone.lat;
      patch.locationLon = zone.lon;
      patch.locationDetectedAt = clockNow().toISOString();
    }
    store.updateSettings(patch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.updateSettings]);
  useEffect(() => {
    void refreshClock(true);
    const off = onAppResume(() => void refreshClock(false));
    const id = window.setInterval(() => void refreshClock(false), NET_RESYNC_MS);
    return () => {
      window.clearInterval(id);
      off();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.settings.clockMode, data.settings.networkTimeSync]);
  // ---- v5: intraday snapshots for the candlestick chart (every 15 min while open) ----
  useEffect(() => {
    store.recordScoreSample(false);
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') store.recordScoreSample(false);
    }, 15 * 60 * 1000);
    const onHide = () => store.recordScoreSample(true);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onHide);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- v5: remember the desktop sidebar state ----
  useEffect(() => {
    try {
      localStorage.setItem('core_sidebar_collapsed_v1', sidebarCollapsed ? '1' : '0');
    } catch {
      // Ignore
    }
  }, [sidebarCollapsed]);

  // v9: scripts on a repeat interval play while the app is open (respect the sleep window and focus sessions).
  useEffect(() => {
    const run = () => {
      const latest = dataRef.current;
      if (latest.settings.scriptIntervals === false) return;
      const w = wall();
      const nowMin = w.getHours() * 60 + w.getMinutes();
      const bed = parseHm(latest.settings.bedTime, 22 * 60 + 30);
      const wake = parseHm(latest.settings.wakeTime, 6 * 60);
      const asleep = bed > wake ? nowMin >= bed || nowMin < wake : nowMin >= bed && nowMin < wake;
      if (asleep || getFocusState().running) return;
      // No voice provider connected → nothing to play (do not toast an error every minute).
      if (!hasKeyedProvider('tts') && !hasKeyedProvider('chat')) return;
      const playing = getNowPlaying();
      for (const script of dueIntervalScripts(latest.scripts || [], realNowMs(), playing ? [playing.scriptId] : [])) {
        playScriptEverywhere(script, latest.settings, { via: 'interval' });
        store.recordScriptPlayed(script.id);
        markIntervalPlayed(script.id, realNowMs());
        break; // one at a time
      }
    };
    run();
    const id = window.setInterval(run, 60_000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => schedulerTick(false), 1000);
    schedulerTick(true);
    const resume = onAppResume(() => {
      visibleSinceRef.current = realNowMs();
      schedulerTick(true);
      // Re-sync on resume: Android may have rebooted (pending notifications are lost after a reboot).
      syncNativeAlerts(dataRef.current);
      void maybePreGenerate();
      void runAutopilot('resume');
    });
    return () => {
      window.clearInterval(id);
      resume();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schedulerTick]);

  // ---- v9: coach autopilot — the coach checks the whole app on its own (rules first, AI voice on top) ----
  const autopilotBusyRef = useRef(false);
  const weatherRef = useRef(weather);
  weatherRef.current = weather;
  const runAutopilot = useCallback(
    async (reason: 'timer' | 'resume' | 'manual' = 'timer') => {
      const latest = dataRef.current;
      if (latest.settings.coachAutopilot === false || autopilotBusyRef.current) return;
      // A manual check ignores the throttle; the timer / resume paths run at most every 15 minutes.
      if (reason !== 'manual' && realNowMs() - autopilotLastRef.current < INITIATIVE_INTERVAL_MS - 60_000) return;
      autopilotLastRef.current = realNowMs();
      autopilotBusyRef.current = true;
      try {
        const nowD = wall();
        const todayKey = clockTodayKey();
        const appliedToday = new Set((latest.coachLog || []).filter((e) => toDateKey(new Date(e.at)) === todayKey).map((e) => e.initiative));
        const aiRemindersToday =
          (latest.coachLog || []).filter((e) => toDateKey(new Date(e.at)) === todayKey && e.kind === 'reminder').length +
          latest.reminders.filter((r) => r.createdByAi && r.createdAt && toDateKey(new Date(r.createdAt)) === todayKey && r.enabled).length;
        const proposals = evaluateInitiatives(latest, {
          now: nowD,
          todayKey,
          nowMin: nowD.getHours() * 60 + nowD.getMinutes(),
          hourly: weatherRef.current.hourly || [],
          appliedToday,
          aiRemindersToday,
        });
        if (!proposals.length) return;
        // At most two things per round, so the coach never floods the day; the rest waits for the next check.
        const batch = proposals.slice(0, 2);
        let lines: Record<string, string> = {};
        try {
          const res = await aiRequestBackground<{ lines?: Record<string, string> }>('/api/coach/autopilot', {
            name: latest.settings.name,
            timeText: formatTime12h(nowD),
            items: batch.map((p) => ({ id: p.id, line: p.line, why: p.why })),
          }, 20000);
          lines = res?.lines || {};
        } catch {
          lines = {}; // the rule's own words are already specific
        }
        let added = 0;
        for (const p of batch) {
          const line = (lines[p.id] || p.line).slice(0, 240);
          if (p.kind === 'reminder' && p.time && p.category) {
            if (latest.reminders.length + added >= 80) continue;
            const id = createId('rem');
            store.addReminder({ id, title: (p.title || 'Coach reminder').slice(0, 80), category: p.category, time: p.time, intervalMinutes: 0, enabled: true, oneOffDate: todayKey, aiNote: line, createdByAi: true, speakAI: latest.settings.aiReminderLines !== false });
            store.logCoachInitiative({ initiative: p.id, kind: 'reminder', line, why: p.why, at: clockNow().toISOString(), reminderId: id });
            added += 1;
            showToast(`Coach scheduled "${p.title}" at ${formatHHMM12h(p.time)}`, 'info');
          } else {
            store.logCoachInitiative({ initiative: p.id, kind: p.kind, line, why: p.why, at: clockNow().toISOString(), taskIds: p.taskIds });
            if (latest.settings.autoSpeak !== false || latest.settings.stoicAutoVoice) void speakText(line);
            else showToast(line, 'info');
          }
        }
        if (added) syncNativeAlerts(dataRef.current);
      } finally {
        autopilotBusyRef.current = false;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [showToast, speakText, store]
  );
  const autopilotLastRef = useRef(0);
  useEffect(() => {
    const first = window.setTimeout(() => void runAutopilot('resume'), 25_000);
    const id = window.setInterval(() => void runAutopilot('timer'), INITIATIVE_INTERVAL_MS);
    const off = busOn('coachAutopilotRun', () => void runAutopilot('manual'));
    return () => {
      window.clearTimeout(first);
      window.clearInterval(id);
      off();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- v2: pre-generate tomorrow's AI lines once per open (cheap, background, budget-aware) ----
  const maybePreGenerate = useCallback(async () => {
    const stamp = toDateKey();
    if (linesTriggeredRef.current === stamp) return;
    linesTriggeredRef.current = stamp;
    await new Promise((r) => setTimeout(r, 6000));
    await preGenerateLines(dataRef.current, { tempC: weather.tempC, condition: weather.condition }, battery, wall(), store.setAiLines);
    // Lines changed → refresh the notification bodies that carry them.
    syncNativeAlerts(dataRef.current);
  }, [battery, store.setAiLines, weather.condition, weather.tempC]);

  // ---- Native: schedule real Android notifications for alarms, reminders, doses & nudges ----
  useEffect(() => {
    if (typeof document === 'undefined' || document.visibilityState !== 'visible') return;
    void ensureNotificationPermission().then(async (granted) => {
      if (!granted) return;
      // v2 one-time: ask for the permissions the 24/7 coach needs on Android.
      try {
        if (!localStorage.getItem(PERMS_ASKED_KEY)) {
          localStorage.setItem(PERMS_ASKED_KEY, '1');
          if (!(await canScheduleExactAlarms())) await requestExactAlarms();
          if (!(await isIgnoringBatteryOptimizations())) await requestIgnoreBatteryOptimization();
        }
      } catch {
        // Ignore
      }
      syncNativeAlerts(dataRef.current);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.reminders, data.customAlarms, data.medicines, data.settings.alarmEnabled, data.settings.wakeTime, data.settings.alarmLabel, data.settings.trainingSchedule, data.settings.nudgeEveryMinutes, data.settings.activityCheckinEnabled, data.settings.bedTime]);

  // Tapping a posted alarm / reminder / dose / nudge / check-in notification opens the matching in-app flow.
  useEffect(() => {
    return onNotificationTap(({ extra }) => {
      if (!extra) return;
      const latest = dataRef.current;
      if (extra.coreAlarm === '1') {
        const alm = latest.customAlarms?.find((a) => a.id === extra.alarmId);
        if (lockAlertRef.current?.kind !== 'alarm') triggerAlarmRef.current(alm);
      } else if (extra.coreCheckIn === '1') {
        setCheckInOpen({ prompt: undefined });
      } else if (extra.coreNudge === '1') {
        setActiveTab('today');
        setCheckInOpen({ prompt: 'I checked in on you — what are you doing right now?' });
      } else if (extra.coreDose) {
        setActiveTab('medicines');
      } else if (extra.coreRoutineStep) {
        setActiveTab('today');
      } else if (extra.coreEvent) {
        setActiveTab('schedule');
        emitWhenReady('openSchedule', { date: latest.schedule?.find((e) => e.id === extra.coreEvent)?.date });
      } else if (extra.reminderId) {
        const rem = latest.reminders.find((r) => r.id === extra.reminderId);
        if (rem) fireReminderRef.current(rem);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- v3: coach initiative — at a check-in interval the agent decides what to do ----
  const runInitiative = useCallback(async () => {
    const latest = dataRef.current;
    if (latest.settings.coachInitiative === false) {
      setCheckInOpen({ prompt: undefined });
      return;
    }
    initiativeBusyRef.current = true;
    let plainCheckIn = true;
    try {
      const res = await aiRequestBackground<{ action?: string; text?: string; question?: string; reminder?: { title?: string; time?: string; category?: string } }>('/api/coach/initiative', {
        name: latest.settings.name,
        timeText: formatTime12h(wall()),
        tone: latest.settings.strictness || 'normal',
        intervalMinutes: effectiveCheckinMinutes(latest.settings),
        snapshot: buildContextSnapshot(latest, weatherText),
        memory: memoryToText(latest.agentMemory, 10),
      }, 20000);
      if (res) {
        const today = toDateKey();
        const state = initiativeRemindersRef.current;
        if (state.date !== today) {
          state.date = today;
          state.count = 0;
        }
        if (res.reminder?.title && res.reminder.time && state.count < 2 && !latest.reminders.some((r) => r.title.toLowerCase() === res.reminder!.title!.toLowerCase() && r.oneOffDate === today)) {
          state.count += 1;
          const category = String(res.reminder.category || 'General') as ReminderCategory;
          store.addReminder({ title: res.reminder.title.slice(0, 80), category, time: String(res.reminder.time), intervalMinutes: 0, enabled: true, oneOffDate: today, aiNote: 'The coach scheduled this from your check-in.', createdByAi: true });
          showToast(`Coach added a reminder: ${res.reminder.title} at ${res.reminder.time}`, 'info');
        }
        switch (res.action) {
          case 'speak':
            plainCheckIn = false;
            if (res.text) void speakText(res.text);
            break;
          case 'ask':
            plainCheckIn = false;
            setCheckInOpen({ prompt: res.question || undefined });
            break;
          case 'remind':
            plainCheckIn = false;
            break;
          default:
            plainCheckIn = false;
            break; // 'none' — stay quiet
        }
      }
    } catch {
      // Any failure falls back to the plain check-in below.
    } finally {
      initiativeBusyRef.current = false;
    }
    if (plainCheckIn) setCheckInOpen({ prompt: undefined });
  }, [showToast, speakText, store, weatherText]);

  useEffect(() => {
    runInitiativeRef.current = runInitiative;
  }, [runInitiative]);

  // ---- v3: goal breakdown — the AI splits a goal into dated tasks ----
  const breakDownGoal = useCallback(
    async (goalId: string) => {
      const latest = dataRef.current;
      const goal = (latest.goals || []).find((g) => g.id === goalId);
      if (!goal) return;
      showToast('Breaking the goal into tasks…');
      try {
        // v10: when no AI key is free right now, the goal is still broken into milestones from the
        // numbers themselves — the user never walks away empty-handed.
        const localPlan = (): { tasks: string[] } => {
          const span = (goal.target || 0) - (goal.current || 0);
          const unit = goal.unit || 'units';
          const milestones = Number.isFinite(span) && span > 0
            ? [0.25, 0.5, 0.75, 1].map((f) => `Reach ${Math.round((goal.current || 0) + span * f)} ${unit} — ${Math.round(f * 100)}% of “${goal.title}”`)
            : [`Do the first quarter of “${goal.title}”`, `Reach the halfway point of “${goal.title}”`, `Finish “${goal.title}”`];
          return { tasks: [`Write the plan for “${goal.title}”`, ...milestones, `Review what worked on “${goal.title}” and what to repeat`].slice(0, 8) };
        };
        const { value: res, local } = await aiRequestOrLocal<{ tasks?: string[] }>('/api/goal/breakdown', {
          name: latest.settings.name,
          goalTitle: goal.title,
          current: goal.current,
          target: goal.target,
          unit: goal.unit,
          deadline: goal.targetDate,
          notes: '',
        }, localPlan, { timeoutMs: 30000 });
        const tasks = (res.tasks || []).map((t) => String(t).trim()).filter(Boolean).slice(0, 8);
        if (!tasks.length) throw new Error('No tasks came back for that goal.');
        const today = wall();
        const hasDate = /^\d{4}-\d{2}-\d{2}/.test(goal.targetDate || '');
        const totalDays = hasDate ? Math.max(1, Math.round((new Date(goal.targetDate).getTime() - clockNow().getTime()) / 86400000)) : tasks.length * 2;
        const step = Math.max(1, Math.min(7, Math.floor(totalDays / tasks.length)));
        tasks.forEach((title, i) => {
          const due = addDays(toDateKey(today), i * step);
          store.addTask({ title: title.slice(0, 120), priority: i === 0 ? 'High' : 'Medium', category: 'Goal', dueDate: hasDate && due > goal.targetDate ? goal.targetDate : due });
        });
        navigate('tasks');
        showToast(local ? `${tasks.length} milestone tasks added — the AI will refine them when a key is free` : `${tasks.length} tasks added from "${goal.title}"`, local ? 'info' : 'success');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not break down the goal.', 'warn');
      }
    },
    [navigate, showToast, store]
  );

  useEffect(() => {
    breakDownGoalRef.current = breakDownGoal;
  }, [breakDownGoal]);

  // ---- v3: apply the reviewed day plan (one-off reminders + Home card) ----
  const applyPlan = useCallback(
    (items: PlannerItem[]) => {
      const latest = dataRef.current;
      const today = toDateKey();
      const categories: ReminderCategory[] = ['Water', 'Breathing', 'Gym', 'Focus', 'Sleep', 'Stoic', 'Meal', 'Care', 'Room', 'Wake', 'Posture', 'Medicine', 'Activity', 'General'];
      const plan: DayPlanItem[] = [];
      for (const item of items) {
        if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(item.time) || !item.title?.trim()) continue;
        const id = createId('rem');
        const time = item.time.padStart(5, '0');
        store.addReminder({
          id,
          title: item.title.trim().slice(0, 80),
          category: categories.includes(item.category as ReminderCategory) ? (item.category as ReminderCategory) : 'General',
          time,
          intervalMinutes: 0,
          enabled: true,
          oneOffDate: today,
          aiNote: item.aiNote?.slice(0, 120),
          createdByAi: true,
        });
        plan.push({ time, title: item.title.trim().slice(0, 80), category: (item.category as DayPlanItem['category']) || 'General', aiNote: item.aiNote?.slice(0, 120), reminderId: id });
      }
      const existing = latest.dayPlans?.[today] || [];
      store.setDayPlan(today, [...plan, ...existing].sort((a, b) => a.time.localeCompare(b.time)));
      setShowPlanner(false);
      showToast(plan.length ? `${plan.length} item${plan.length === 1 ? '' : 's'} scheduled for today` : 'Nothing to schedule', plan.length ? 'success' : 'warn');
    },
    [showToast, store]
  );

  // ---- v3: command palette actions ----
  const handlePaletteAction = useCallback(
    (id: string) => {
      switch (id) {
        case 'checkin':
          setCheckInOpen({ prompt: undefined });
          break;
        case 'water':
          store.addWater(toDateKey(), 250);
          showToast('+250 ml water', 'success');
          break;
        case 'focus':
          focusActions.startCustom(25, 'Focus block');
          navigate('focus');
          break;
        case 'plan':
          setShowPlanner(true);
          break;
        case 'review':
          navigate('discipline');
          emitWhenReady('runReview', {});
          break;
        case 'share':
          navigate('discipline');
          emitWhenReady('shareCard', {});
          break;
        case 'capture':
          openCapture();
          break;
        case 'panic':
          openPanic();
          break;
        case 'lock':
          if (hasPin() && dataRef.current.settings.pinLockEnabled) setLocked(true);
          else showToast('Set a PIN in Settings → Strictness first', 'warn');
          break;
        default:
          break;
      }
    },
    [navigate, showToast, store]
  );

  // ---- v3: permissions the 24/7 coach needs (asked by the wizard once) ----
  const requestCorePermissions = useCallback(async () => {
    try {
      await ensureNotificationPermission();
      localStorage.setItem(PERMS_ASKED_KEY, '1');
      if (!(await canScheduleExactAlarms())) await requestExactAlarms();
      if (!(await isIgnoringBatteryOptimizations())) await requestIgnoreBatteryOptimization();
    } catch {
      // Permissions are optional; the app keeps working without them.
    }
  }, []);

  // ---- v2: agent bus — tools ask the shell to open things ----
  useEffect(() => {
    const offs = [
      busOn('navigate', ({ tab }) => {
        const target = String(tab) as NavTab;
        if (VALID_TABS.has(target)) navigate(target);
      }),
      busOn('openPanic', () => openPanic()),
      busOn('openBedEscape', () => setShowBedEscapeModal(true)),
      busOn('openCheckIn', ({ prompt }) => setCheckInOpen({ prompt })),
      // ---- v3 ----
      busOn('openPlanner', () => {
        if (lockAlertRef.current || auditOpenRef.current) return;
        setShowPlanner(true);
      }),
      busOn('planGoal', ({ goalId }) => void breakDownGoalRef.current(goalId)),
      busOn('planWorkout', ({ goal, level }) => {
        emitWhenReady('planWorkout', { goal, level });
        navigate('gym');
      }),
      busOn('napLaunch', ({ minutes }) => {
        emitWhenReady('napLaunch', { minutes });
        navigate('timers');
      }),
      busOn('openReview', () => {
        navigate('discipline');
        emitWhenReady('runReview', {});
      }),
      busOn('speakNow', ({ text, style }) => {
        const styleMap: Record<string, string> = { calm: 'Calm, warm, steady male mentor voice', energetic: 'High-energy, fired-up male coach voice', stern: 'Stern, direct, no-excuses male mentor voice' };
        void speakCoachSpeech(text, dataRef.current.settings, styleMap[style || ''] || 'Deep, calm, authoritative, grounded male Stoic mentor voice', { isCue: false });
      }),
      busOn('toast', ({ text, kind }) => showToast(text, kind || 'info')),
      // v6.1: the coach's open_capture tool — open the camera sheet for a proof photo.
      busOn('openCapture', ({ category }) => {
        if (lockAlertRef.current || auditOpenRef.current) return;
        openCapture((category || undefined) as ProofCategory | undefined);
      }),
      // v7: a photo-proven habit was logged without its photo — offer the camera right away.
      busOn('proofPrompt', ({ category }) => {
        if (lockAlertRef.current || auditOpenRef.current) return;
        if (dataRef.current.settings.photoPrompts === false) return;
        showToast(`No photo for ${category} yet — add one now`, 'info');
        window.setTimeout(() => openCapture(category as ProofCategory), 900);
      }),
      // v6: the coach's open_modal(alarm_test) — a 3-second sample of the wake alarm.
      busOn('voiceStart', () => {
        getCoachBridge()?.startTalk();
      }),
      // v9: scripts play from anywhere through the one global player (no page has to be open).
      busOn('playScript', ({ scriptId }) => {
        const script = dataRef.current.scripts?.find((x) => x.id === scriptId);
        if (!script) return;
        playScriptEverywhere(script, dataRef.current.settings, { via: 'agent' });
        store.recordScriptPlayed(script.id);
      }),
      busOn('openSchedule', ({ date }) => {
        scheduleFocusDateRef.current = date || null;
      }),
      busOn('alarmTest', () => {
        startAlarmSound();
        window.setTimeout(() => stopAlarmSound(), 3000);
        showToast('Alarm test — this is your wake-up sound', 'info');
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [navigate, showToast]);

  // ---- v3: Quick Settings tiles — a tap opens the check-in card or the panic reset ----
  useEffect(() => {
    if (!isNativeApp()) return;
    const handle = () => {
      void takeLaunchAction().then((action) => {
        if (action === 'checkin') setCheckInOpen({ prompt: 'Quick check-in from the shade — what are you doing right now?' });
        else if (action === 'panic') openPanic();
        else if (action === 'coach') navigate('ai'); // v4 launcher shortcuts
        else if (action === 'today') navigate('today');
        // v7: the native wake-up alarm opened Core over the lock screen — start ringing now.
        else if (action === 'alarm') triggerAlarmRef.current();
      });
    };
    const t = window.setTimeout(handle, 800);
    const offResume = onAppResume(() => handle());
    return () => {
      window.clearTimeout(t);
      offResume();
    };
  }, []);

  // ---- v3: Ctrl / Cmd + K opens the command palette ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ---- v3: PIN lock — on launch and after a minute in the background ----
  useEffect(() => {
    if (!hasPin() || !data.settings.pinLockEnabled) setLocked(false);
  }, [data.settings.pinLockEnabled]);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') hiddenAtRef.current = realNowMs();
    };
    const offResume = onAppResume(() => {
      if (hiddenAtRef.current && realNowMs() - hiddenAtRef.current > 60 * 1000 && hasPin() && dataRef.current.settings.pinLockEnabled) setLocked(true);
      hiddenAtRef.current = 0;
    });
    document.addEventListener('visibilitychange', onHide);
    return () => {
      offResume();
      document.removeEventListener('visibilitychange', onHide);
    };
  }, []);

  // ---- v3: one automatic snapshot per day + low-memory hint ----
  useEffect(() => {
    const hint = liteSuggestion();
    if (hint) window.setTimeout(() => showToast(hint, 'info'), 4000);
    const stamp = toDateKey();
    const t = window.setTimeout(async () => {
      if (snapshotRef.current === stamp) return;
      snapshotRef.current = stamp;
      await saveSnapshot(dataRef.current);
    }, 12000);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Android back button: close overlays first, then return Home, then exit.
  useEffect(() => {
    return onBackButton(() => {
      if (locked) return true; // v3: the PIN gate cannot be dismissed
      if (lockAlertRef.current) return true; // lock modals are non-dismissable via back
      if (paletteOpen) { setPaletteOpen(false); return true; }
      if (capture.open) { closeCapture(); return true; }
      if (showPlanner) { setShowPlanner(false); return true; }
      if (auditOpenRef.current) return true; // surprise audit: photo or admit
      if (drawerOpen) { setDrawerOpen(false); return true; }
      if (checkInOpen) { setCheckInOpen(null); return true; }
      if (showBedEscapeModal) { setShowBedEscapeModal(false); return true; }
      if (showPanicModal) { setShowPanicModal(false); return true; }
      if (showPagesHub) { setShowPagesHub(false); return true; }
      if (showInstallModal) { setShowInstallModal(false); return true; }
      if (activeAlert) { setActiveAlert(null); return true; }
      if (activeTab !== 'today') { navigate('today'); return true; }
      return false;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, checkInOpen, showBedEscapeModal, showPanicModal, showPagesHub, showInstallModal, activeAlert, navigate, locked, paletteOpen, showPlanner, capture.open, closeCapture]);

  // Roll the selected day forward at midnight so nothing is logged to "yesterday" by accident.
  const knownTodayRef = useRef(toDateKey());
  useEffect(() => {
    const id = window.setInterval(() => {
      const todayKey = toDateKey();
      if (knownTodayRef.current !== todayKey) {
        const previous = knownTodayRef.current;
        knownTodayRef.current = todayKey;
        setSelectedDate((prev) => (prev === previous ? todayKey : prev));
      }
    }, 30 * 1000);
    return () => window.clearInterval(id);
  }, []);

  const handleInstallButton = async () => {
    if (isInstallable) {
      const ok = await install();
      if (!ok) setShowInstallModal(true);
    } else {
      setShowInstallModal(true);
    }
  };

  const handleCheckInSubmit = useCallback(
    (activity: string, verdict?: 'good' | 'neutral' | 'bad' | 'unclear') => {
      const now = wall();
      store.addActivitySample({ at: clockNow().toISOString(), date: toDateKey(now), hour: now.getHours(), activity, verdict: verdict || 'neutral', source: 'user' });
      lastCheckInRef.current = realNowMs();
    },
    [store]
  );

  const memoMore = useMemo(() => {
    const base = {
      data,
      isInstallable,
      isInstalled,
      isIOS,
      onInstallApp: install,
      onOpenInstallModal: () => setShowInstallModal(true),
      onNavigate: navigate,
      onToggleTheme: store.toggleTheme,
      onUpdateSettings: store.updateSettings,
      onToggleModule: store.toggleModule,
      onLogFocus: store.logFocusSession,
      onAddJournal: store.addJournalEntry,
      onDeleteJournal: store.deleteJournalEntry,
      onExport: store.exportData,
      onImport: store.importData,
      onResetEmpty: store.resetToEmpty,
      onRestoreSample: store.restoreSampleData,
    };
    const settings = {
      ...base,
      forcedSection: 'settings' as const,
      onRemember: store.rememberFact,
      onForget: store.forgetFact,
      onRestoreSnapshot: (raw: unknown) => store.importData(JSON.stringify(raw)),
      onRemovePrebuilt: store.removePrebuiltItems,
      onToast: showToast,
      onExportEncrypted: store.exportEncrypted,
      onRemoveTrack: store.deleteMusicTrack,
      onDeleteProof: store.deleteProofPhoto,
      onClearAiLines: store.clearAiLines,
      onRunWizard: () => {
        store.updateSettings({ onboarded: false });
        setWizardOpen(true);
      },
    };
    return { focus: { ...base, forcedSection: 'focus' as const }, journal: { ...base, forcedSection: 'journal' as const }, settings };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, isInstallable, isInstalled, isIOS, navigate, showToast, store]);

  return (
    <CoachProvider data={data} store={store} weather={weather} battery={{ level: battery.level, charging: battery.charging }} activeTab={activeTab} onNavigate={navigate} onToast={showToast}>
    <div className="min-h-screen bg-[#F5F7FA] dark:bg-[#0B0F14] text-slate-900 dark:text-slate-100 flex flex-col md:flex-row">
      {/* v5 desktop sidebar — collapsible (icons only ↔ full), groups fold individually */}
      <aside className={`${sidebarCollapsed ? 'md:w-[76px]' : 'md:w-[262px]'} hidden md:flex md:flex-col md:shrink-0 md:sticky md:top-0 md:h-screen bg-white dark:bg-[#0F151D] border-r border-slate-200 dark:border-slate-800/90 px-3 py-5 justify-between transition-[width] duration-200`}>
        <div className="flex flex-col min-h-0 flex-1 gap-4">
          <div className={`flex items-center shrink-0 ${sidebarCollapsed ? 'flex-col gap-2' : 'justify-between px-2'}`}>
            <button type="button" onClick={() => navigate('today')} className={`flex items-center text-left ${sidebarCollapsed ? 'flex-col gap-1' : 'gap-2.5'}`} aria-label="Core — Home">
              <svg width={sidebarCollapsed ? 30 : 28} height={sidebarCollapsed ? 30 : 28} viewBox="0 0 32 32" aria-hidden="true" className="shrink-0">
                <rect width="32" height="32" rx="8" className="fill-slate-900 dark:fill-slate-800" />
                <circle cx="16" cy="16" r="9" fill="none" stroke="#14B8A6" strokeWidth="2.8" strokeDasharray="42 57" strokeLinecap="round" transform="rotate(-90 16 16)" />
                <circle cx="16" cy="16" r="3.4" fill="#14B8A6" />
              </svg>
              {!sidebarCollapsed && (
                <div className="leading-tight">
                  <span className="block text-lg font-bold tracking-tight font-[var(--font-display)] text-slate-900 dark:text-white whitespace-nowrap">Core</span>
                  <HeaderClock />
                </div>
              )}
            </button>
            {!sidebarCollapsed && battery.supported && battery.level !== null && (
              <span className={`text-[11px] font-mono tabular-nums inline-flex items-center gap-1 ${battery.low ? 'text-rose-500 font-semibold' : 'text-slate-400'}`}>
                {battery.charging ? <BatteryCharging className="w-3.5 h-3.5 text-emerald-500" /> : battery.low ? <BatteryLow className="w-3.5 h-3.5" /> : null}
                {battery.level}%
              </span>
            )}
          </div>
          {!sidebarCollapsed && (
            <button type="button" onClick={() => navigate('settings')} className="shrink-0 -mt-2 px-2 text-left text-[10px] text-slate-400 dark:text-slate-500 flex items-center gap-1 whitespace-nowrap overflow-hidden" title={`${zoneLabel(clockStatus.zone)} — ${clockStatusLine} — open Settings`}>
              <MapPin className="w-3 h-3 shrink-0" />
              <span className="truncate">{clockShortLabel(clockStatus)}</span>
            </button>
          )}
          <SidebarNav activeTab={activeTab} collapsed={sidebarCollapsed} onNavigate={navigate} openGroups={openGroups} toggleGroup={toggleGroup} badges={navBadgeValues} />
        </div>
        <div className={`space-y-2 pt-4 border-t border-slate-100 dark:border-slate-800/80 shrink-0 ${sidebarCollapsed ? 'flex flex-col items-center' : ''}`}>
          <button type="button" onClick={handleInstallButton} title={isInstalled ? 'App Info' : 'Download / Install'} className={`${sidebarCollapsed ? 'w-11 h-11' : 'w-full h-10'} rounded-xl bg-teal-600 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 hover:bg-teal-700 active:scale-95 transition whitespace-nowrap`}>
            <Download className="w-3.5 h-3.5" />
            {!sidebarCollapsed && (isInstalled ? 'App Info' : 'Install App')}
          </button>
          {!sidebarCollapsed && (
            <>
              <button type="button" onClick={store.toggleTheme} className="w-full h-10 px-3 rounded-xl flex items-center gap-2.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors whitespace-nowrap">
                {data.settings.theme === 'dark' ? (<><Sun className="w-4 h-4" />Light Mode</>) : (<><Moon className="w-4 h-4" />Dark Mode</>)}
              </button>
              <button type="button" onClick={() => setPaletteOpen(true)} aria-label="Search Core (Ctrl K)" className="w-full h-10 px-3 rounded-xl flex items-center gap-2.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors whitespace-nowrap">
                <Search className="w-4 h-4" /> Search
                <kbd className="ml-auto text-[9px] font-mono text-slate-400 border border-slate-200 dark:border-slate-700 rounded px-1">Ctrl K</kbd>
              </button>
            </>
          )}
          <button type="button" onClick={() => setSidebarCollapsed((v) => !v)} aria-label={sidebarCollapsed ? 'Show sidebar labels' : 'Hide sidebar labels'} aria-expanded={!sidebarCollapsed} title={sidebarCollapsed ? 'Show labels' : 'Hide labels'} className={`${sidebarCollapsed ? 'w-11 h-11' : 'w-full h-9 px-3'} rounded-xl flex items-center justify-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors`}>
            {sidebarCollapsed ? <ChevronRight className="w-4 h-4" /> : <><ChevronLeft className="w-4 h-4" /><span>Hide labels</span></>}
          </button>
        </div>
      </aside>

      {/* v5 mobile top bar: ☰ opens the side drawer (hide / reopen any time) */}
      <header className="md:hidden sticky top-0 z-30 h-[54px] pl-2 pr-3 bg-white/95 dark:bg-[#0F151D]/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 pt-safe overflow-hidden">
        <div className="flex items-center gap-1 min-w-0">
          <button type="button" onClick={() => setDrawerOpen(true)} aria-label="Open menu" aria-expanded={drawerOpen} className="h-10 w-10 rounded-xl flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-95 transition shrink-0">
            <Menu className="w-5 h-5" />
          </button>
          <button type="button" onClick={() => navigate('today')} className="flex items-center gap-2 whitespace-nowrap shrink-0" aria-label="Core — Home">
            <svg width="24" height="24" viewBox="0 0 32 32" aria-hidden="true">
              <rect width="32" height="32" rx="8" className="fill-slate-900 dark:fill-slate-800" />
              <circle cx="16" cy="16" r="9" fill="none" stroke="#14B8A6" strokeWidth="2.8" strokeDasharray="42 57" strokeLinecap="round" transform="rotate(-90 16 16)" />
              <circle cx="16" cy="16" r="3.4" fill="#14B8A6" />
            </svg>
            <span className="text-base font-bold tracking-tight font-[var(--font-display)] text-slate-900 dark:text-white">Core</span>
          </button>
          <HeaderClock className="ml-2 text-[11px] font-mono text-slate-400 tabular-nums min-w-0 truncate" />
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {focusTimer.running && (
            <button type="button" onClick={() => navigate('focus')} aria-label="Focus session in progress — open Focus timer" className="h-9 px-2.5 rounded-lg bg-teal-50 dark:bg-teal-500/15 text-teal-700 dark:text-teal-300 text-xs font-mono tabular-nums inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 active:scale-95 transition">
              <span className="w-1.5 h-1.5 rounded-full bg-teal-500 animate-pulse" />
              {formatFocusClock(focusTimer.secondsLeft)}
            </button>
          )}
          {!isInstalled && !isNativeApp() && (
            <button type="button" onClick={handleInstallButton} aria-label="Install Core on your phone" title="Install Core" className="h-9 px-2.5 min-[430px]:px-3 rounded-lg bg-teal-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 active:scale-95 transition">
              <Download className="w-3.5 h-3.5" />
              <span className="hidden min-[430px]:inline">Install</span>
            </button>
          )}
          <button type="button" onClick={() => setPaletteOpen(true)} aria-label="Search Core" className="h-9 w-9 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800">
            <Search className="w-4 h-4" />
          </button>
          <button type="button" onClick={store.toggleTheme} aria-label="Toggle theme" className="h-9 w-9 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800">
            {data.settings.theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* v5 phone side drawer — swipe or tap the backdrop to hide, ☰ to reopen */}
      <div
        className={`md:hidden fixed inset-0 z-[70] ${drawerOpen ? '' : 'pointer-events-none'}`}
        aria-hidden={!drawerOpen}
      >
        <div
          className={`absolute inset-0 bg-slate-950/55 backdrop-blur-[2px] transition-opacity duration-200 ${drawerOpen ? 'opacity-100' : 'opacity-0'}`}
          onClick={() => setDrawerOpen(false)}
        />
        <aside
          role="dialog"
          aria-modal="true"
          aria-label="Menu"
          className={`absolute top-0 left-0 bottom-0 w-[86vw] max-w-[330px] bg-white dark:bg-[#0F151D] border-r border-slate-200 dark:border-slate-800/90 shadow-2xl flex flex-col px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] transition-transform duration-200 ease-out ${drawerOpen ? 'translate-x-0' : '-translate-x-full'}`}
          {...drawerSwipe}
        >
          <div className="flex items-center justify-between px-2 pb-3 shrink-0">
            <div className="flex items-center gap-2.5">
              <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true" className="shrink-0">
                <rect width="32" height="32" rx="8" className="fill-slate-900 dark:fill-slate-800" />
                <circle cx="16" cy="16" r="9" fill="none" stroke="#14B8A6" strokeWidth="2.8" strokeDasharray="42 57" strokeLinecap="round" transform="rotate(-90 16 16)" />
                <circle cx="16" cy="16" r="3.4" fill="#14B8A6" />
              </svg>
              <div className="leading-tight">
                <span className="text-lg font-bold tracking-tight font-[var(--font-display)] text-slate-900 dark:text-white">Core</span>
                <HeaderClock />
              </div>
            </div>
            <button type="button" onClick={() => setDrawerOpen(false)} aria-label="Close menu" className="h-10 w-10 rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-95">
              <X className="w-5 h-5" />
            </button>
          </div>
          <button type="button" onClick={() => { setDrawerOpen(false); navigate('settings'); }} className="mb-3 shrink-0 w-full text-left px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 flex items-center gap-2" title={zoneLabel(clockStatus.zone)}>
            <MapPin className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
            <span className="min-w-0">
              <span className="block text-[11px] font-semibold text-slate-800 dark:text-slate-100 truncate">{clockShortLabel(clockStatus)}</span>
              <span className="block text-[10px] text-slate-500 dark:text-slate-400 truncate">{clockStatusLine}</span>
            </span>
          </button>
          <SidebarNav activeTab={activeTab} collapsed={false} onNavigate={(tab) => { setDrawerOpen(false); navigate(tab); }} openGroups={openGroups} toggleGroup={toggleGroup} badges={navBadgeValues} />
          <div className="space-y-2 pt-3 border-t border-slate-100 dark:border-slate-800/80 shrink-0">
            {!isInstalled && !isNativeApp() && (
              <button type="button" onClick={() => { setDrawerOpen(false); handleInstallButton(); }} className="w-full h-11 rounded-xl bg-teal-600 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 active:scale-95 transition">
                <Download className="w-4 h-4" /> Install App
              </button>
            )}
            <button type="button" onClick={() => setPaletteOpen(true)} className="w-full h-11 px-3 rounded-xl flex items-center gap-2.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70">
              <Search className="w-4 h-4" /> Search Core
            </button>
          </div>
        </aside>
      </div>

      {/* Main Content Area */}
      <main className="flex-1 min-w-0 px-4 sm:px-8 lg:px-12 py-6 sm:py-9 pb-24 md:pb-14">
        <div ref={pageRef} className="max-w-6xl mx-auto">
          <Suspense fallback={<PageFallback />}>
            {activeTab === 'today' && (
              <TodayView
                data={data}
                selectedDate={selectedDate}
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
                onUpdateRoutineStep={store.updateRoutineStep}
                onDeleteRoutineStep={store.deleteRoutineStep}
                onAddRoutineStep={store.addRoutineStep}
                onUpdateRoutine={store.updateRoutine}
                onRunRoutine={(id) => setRunningRoutineId(id)}
                onQuickAddTask={(title) => store.addTask({ title, priority: 'Medium', category: 'Personal', dueDate: selectedDate })}
                onAddJournalNote={(note) => store.addJournalEntry({ date: selectedDate, mood: data.dailyLogs[selectedDate]?.mood || 4, win: '', lesson: '', gratitude: '', note })}
                onNavigate={navigate}
                onSpeakBriefing={speakBriefing}
                onStopSpeaking={stopSpeaking}
                onRequestStoicAI={() => requestStoicAI('daily Stoic discipline drop')}
                onTestCheckIn={() => {
                  const waterRem = data.reminders.find((r) => r.category === 'Water') || data.reminders[0];
                  if (waterRem) pushLockAlert({ kind: 'reminder', title: waterRem.title, message: `It’s ${formatTime12h(wall())}. Check in to build relentless daily discipline.`, reminder: waterRem, quote: getRandomStoicQuote().text });
                }}
                onOpenPanic={openPanic}
                onToggleBooster={store.toggleBooster}
                onToggleCare={store.toggleCareCheck}
                onUndoCoachInitiative={store.undoCoachInitiative}
                onSetBedStatus={store.setBedStatus}
                onOpenBedEscape={() => setShowBedEscapeModal(true)}
                onOpenCheckIn={(prompt) => setCheckInOpen({ prompt })}
                onLogDose={store.logDose}
                onPlanDay={() => setShowPlanner(true)}
                onClearDayPlan={() => store.setDayPlan(toDateKey(), [])}
                onLogReminderOutcome={store.logReminderOutcome}
                onOpenCapture={openCapture}
                onCheckInChallenge={store.checkInChallengeDay}
                onRestChallenge={store.restChallengeDay}
                onSaveDayReview={(dateKey, review) => store.saveDayReview(dateKey, review)}
                onSetHabitDetail={store.setHabitDetail}
                onAddProof={store.addProofPhoto}
              />
            )}
            {activeTab === 'habits' && (
              <TrackersView forcedSection="habits" data={data} selectedDate={selectedDate} onAddHabit={store.addHabit} onUpdateHabit={store.updateHabit} onDeleteHabit={store.deleteHabit} onToggleHabit={store.toggleHabit} onSetHabitValue={store.setHabitValue} onAddCounter={store.addCounter} onStepCounter={store.stepCounter} onResetCounter={store.resetCounter} onDeleteCounter={store.deleteCounter} onAddWater={store.addWater} onUpdateDaily={store.updateDailyMetrics} />
            )}
            {activeTab === 'counters' && (
              <TrackersView forcedSection="counters" data={data} selectedDate={selectedDate} onAddHabit={store.addHabit} onUpdateHabit={store.updateHabit} onDeleteHabit={store.deleteHabit} onToggleHabit={store.toggleHabit} onSetHabitValue={store.setHabitValue} onAddCounter={store.addCounter} onStepCounter={store.stepCounter} onResetCounter={store.resetCounter} onDeleteCounter={store.deleteCounter} onAddWater={store.addWater} onUpdateDaily={store.updateDailyMetrics} />
            )}
            {['tasks', 'routines', 'goals'].includes(activeTab) && (
              <TasksView forcedSection={activeTab as 'tasks' | 'routines' | 'goals'} data={data} onAddTask={store.addTask} onToggleTask={store.toggleTask} onDeleteTask={store.deleteTask} onAddGoal={store.addGoal} onUpdateGoalProgress={store.updateGoalProgress} onToggleMilestone={store.toggleMilestone} onAddMilestone={store.addMilestone} onDeleteGoal={store.deleteGoal} onToggleRoutineStep={store.toggleRoutineStep} onUpdateRoutineStep={store.updateRoutineStep} onUpdateRoutine={store.updateRoutine} onResetRoutine={store.resetRoutine} onAddRoutineStep={store.addRoutineStep} onDeleteRoutineStep={store.deleteRoutineStep} onAddRoutine={store.addRoutine} />
            )}
            {activeTab === 'water' && (
              <WaterPage data={data} onAddWater={store.addWater} onResetWater={store.resetWater} onRemoveDrink={store.removeWaterDrink} onOpenReminders={() => navigate('reminders')} onToggleReminder={store.toggleReminder} onAddWaterReminder={() => store.addReminder({ title: 'Drink 250ml water', category: 'Water', time: '09:00', intervalMinutes: 60, enabled: true, strict: true })} />
            )}
            {activeTab === 'breathing' && <BreathingPage data={data} onOpenReminders={() => navigate('reminders')} />}
            {activeTab === 'discipline' && (
              <DisciplinePage data={data} onOpenPanic={openPanic} onToast={showToast}
                onAddStake={store.addStake} onSetStakeVerdict={store.setStakeVerdict} onToggleStake={(id: string, active: boolean) => store.updateStake(id, { active })} onDeleteStake={store.deleteStake} onLogPenalty={store.logPenalty}
                onAddReward={store.addReward} onClaimReward={store.claimReward} onDeleteReward={store.deleteReward}
                onSaveReview={(review: Omit<WeeklyReview, 'id' | 'createdAt'>) => {
                  // The review lands in the journal too (win / lesson / note) so it sits with the rest of the week.
                  const id = store.addWeeklyReview(review);
                  store.addJournalEntry({ date: toDateKey(), mood: 4, win: review.wins[0] || '', lesson: review.misses[0] || '', gratitude: '', note: `Weekly review (${review.weekKey}): ${review.summary}` });
                  return id;
                }}
                onDeleteReview={store.deleteWeeklyReview}
                onReadReview={(review: WeeklyReview) => {
                  const text = [review.summary, review.wins.length ? `Wins: ${review.wins.join('. ')}.` : '', review.misses.length ? `Misses: ${review.misses.join('. ')}.` : '', review.plan.length ? `Next week: ${review.plan.join('. ')}.` : ''].filter(Boolean).join('\n\n');
                  const scriptId = store.addScript({ title: `${review.title} (${review.weekKey})`, kind: 'custom', text, durationMin: Math.max(1, Math.round(text.length / 900)), source: 'ai', voiceStyle: 'calm, honest male mentor reading his weekly letter' });
                  store.setReviewScript(review.id, scriptId);
                  emitWhenReady('playScript', { scriptId });
                }}
                onSaveContract={store.saveMorningContract} onSaveNightAudit={store.saveNightAudit} onAddTrigger={store.addTriggerLog} onDeleteTrigger={store.deleteTriggerLog} onAddProof={store.addProofPhoto} onUpdateProofVerification={store.updateProofVerification} onDeleteProof={store.deleteProofPhoto} onAddExpense={store.addExpense} onDeleteExpense={store.deleteExpense} onToggleNoSpend={store.toggleNoSpendDay} onUpdateDailyMetrics={store.updateDailyMetrics} onToggleCareCheck={store.toggleCareCheck} onUpdateSettings={store.updateSettings} onAddMeasurement={store.addMeasurement} onDeleteMeasurement={store.deleteMeasurement} onStartChallenge={store.startChallenge} onCheckInChallenge={store.checkInChallengeDay} onRestChallenge={store.restChallengeDay} onRestartChallenge={store.restartChallenge} onAbandonChallenge={store.abandonChallenge} onDeleteChallenge={store.deleteChallenge} onLinkChallengePhoto={store.linkChallengePhoto} onAddBook={store.addBook} onLogBookPages={store.logBookPages} onDeleteBook={store.deleteBook} />
            )}
            {activeTab === 'quit' && (
              <AddictionPage data={data} onAddQuitHabit={store.addQuitHabit} onDeleteQuitHabit={store.deleteQuitHabit} onRecordCravingDefeated={store.recordCravingDefeated} onResetQuitHabit={store.resetQuitHabit} onToggleBooster={store.toggleBooster} onAddHealthBooster={store.addHealthBooster} onDeleteHealthBooster={store.deleteHealthBooster} onSetBedStatus={store.setBedStatus} onUpdateBedEscapeSettings={store.updateBedEscapeSettings} onOpenBedEscape={() => setShowBedEscapeModal(true)} onOpenPanicReset={() => setShowPanicModal(true)} onNavigate={navigate} onSetQuitPlan={store.setQuitPlan} onUpdateSettings={store.updateSettings} onAddReminder={store.addReminder} onRenewPledge={store.renewQuitPledge} onCelebrateMilestones={store.celebrateQuitMilestones} />
            )}
            {activeTab === 'gym' && (
              <GymPage data={data} onAddWorkoutMinutes={store.addWorkoutMinutes} onUpdateSettings={store.updateSettings} onOpenTimers={() => navigate('timers')} onRecordOverload={store.recordExerciseOverload} onAddProof={store.addProofPhoto} onRecordWorkoutSetLog={store.recordWorkoutSetLog} onDeleteWorkoutLog={store.deleteWorkoutLog} onSetWorkoutPlan={store.setWorkoutPlan} onToast={showToast} />
            )}
            {activeTab === 'sleep' && (
              <SleepPage data={data} onUpdateSettings={store.updateSettings} onUpdateDaily={store.updateDailyMetrics} onTestAlarm={() => void triggerAlarm()} onOpenBreathing={() => navigate('breathing')} onAddAlarm={store.addCustomAlarm} onUpdateAlarm={store.updateCustomAlarm} onDeleteAlarm={store.deleteCustomAlarm} onNavigate={navigate} />
            )}
            {activeTab === 'timers' && <TimersPage data={data} onAddWorkoutMinutes={store.addWorkoutMinutes} onToast={showToast} />}
            {activeTab === 'reminders' && (
              <RemindersPage data={data} onAddReminder={store.addReminder} onUpdateReminder={store.updateReminder} onLogOutcome={store.logReminderOutcome} onToggleReminder={store.toggleReminder} onDeleteReminder={store.deleteReminder} onUpdateSettings={store.updateSettings} onRestorePresets={store.restoreDefaultReminders} onTestReminder={(rem) => fireReminder(rem, { immediate: true })} onCoachCheck={() => void runAutopilot('manual')} />
            )}
            {activeTab === 'meals' && (
              <MealsPage meals={data.meals || []} calorieGoal={data.settings.calorieGoal ?? 2200} proteinGoalGrams={proteinGoalFor(data, data.settings)} fasting={data.fasting} fastLogs={data.fastLogs} onFasting={store.setFasting} onLogFast={store.logFast} onClearFast={store.clearFast} onAddMeal={store.addMeal} onDeleteMeal={store.deleteMeal} onOpenCapture={() => openCapture('Meal')} />
            )}
            {activeTab === 'medicines' && (
              <MedicinesPage data={data} onAdd={store.addMedicine} onUpdate={store.updateMedicine} onDelete={store.deleteMedicine} onLogDose={store.logDose} onNavigate={(tab) => navigate(tab as NavTab)} onAddShopping={store.addShoppingItem} onRemoveShopping={store.removeShoppingItem} onClearShopping={store.clearShopping} onToast={showToast} />
            )}
            {activeTab === 'music' && <MusicPage data={data} onAddTrack={store.addMusicTrack} onDeleteTrack={store.deleteMusicTrack} onUpdateTrack={store.updateMusicTrack} />}
            {activeTab === 'scripts' && <ScriptsPage data={data} settings={data.settings} onAdd={store.addScript} onDelete={store.deleteScript} onUpdate={store.updateScript} onRecordPlayed={store.recordScriptPlayed} />}
            {activeTab === 'ai' && (
              <AgentView data={data} weather={weather} onChangeVoice={(voiceName) => store.updateSettings({ voiceName, voicePicked: true })} onUpdateSettings={store.updateSettings} onToggleAutoSpeak={() => store.updateSettings({ autoSpeak: !data.settings.autoSpeak })} onToggleTalkative={() => store.updateSettings({ talkativeCoach: !(data.settings.talkativeCoach ?? true) })} onOpenCheckIn={(prompt) => setCheckInOpen({ prompt })} onRemember={store.rememberFact} onForget={store.forgetFact} onToast={showToast} />
            )}
            {activeTab === 'charts' && <ChartsView data={data} showTimeline />}
            {activeTab === 'schedule' && (
              <SchedulePage
                data={data}
                now={wall()}
                onAddEvent={store.addScheduleEvent}
                onUpdateEvent={store.updateScheduleEvent}
                onDeleteEvent={store.deleteScheduleEvent}
                onToggleDone={store.toggleScheduleDone}
                onApplyMoves={store.applyScheduleMoves}
                onToggleTask={store.toggleTask}
                onToggleRoutineStep={store.toggleRoutineStep}
                onToast={showToast}
                onAskCoach={(text) => emit('coachAsk', { text })}
                onNavigate={(tab) => navigate(tab as NavTab)}
              />
            )}
            {activeTab === 'avatar' && <AvatarPage data={data} onUpdateAvatar={store.setAvatar} onToast={showToast} onAskCoach={(text) => emit('coachAsk', { text })} />}
            {activeTab === 'books' && (
              <BookStudioPage
                data={data}
                now={wall()}
                onAddBook={store.addBook}
                onLogPages={store.logBookPages}
                onDeleteBook={store.deleteBook}
                onUpdateBook={store.updateBook}
                onAddPage={store.addBookPage}
                onUpdatePage={store.updateBookPage}
                onRemovePage={store.removeBookPage}
                onToast={showToast}
                onSpeak={(text) => void speakText(text)}
                onAskCoach={(text) => emit('coachAsk', { text })}
              />
            )}
            {activeTab === 'skincare' && (
              <SkincarePage
                data={data}
                now={wall()}
                onToggleStep={store.toggleSkincareStep}
                onAddStep={store.addSkincareStep}
                onUpdateStep={store.updateSkincareStep}
                onDeleteStep={store.deleteSkincareStep}
                onResetSteps={store.resetSkincareSteps}
                onOpenCapture={(category) => openCapture(category as ProofCategory)}
                onLogShampoo={() => store.logShampooWash()}
                onSetShampooCadence={store.setShampooCadence}
                weather={weather}
                onLogBath={() => { if (!data.dailyLogs[clockTodayKey()]?.dailyChecklist?.bath) store.toggleCareCheck(clockTodayKey(), 'bath'); }}
                onSpeakLine={(text) => void speakText(text)}
              />
            )}
            {runningRoutineId && data.routines.some((r) => r.id === runningRoutineId) && (
              <RunRoutineModal
                routine={data.routines.find((r) => r.id === runningRoutineId)!}
                settings={data.settings}
                voice={data.settings.autoSpeak !== false}
                onToggleStep={store.toggleRoutineStep}
                onClose={() => setRunningRoutineId(null)}
              />
            )}
            {activeTab === 'focus' && <MoreView {...memoMore.focus} />}
            {activeTab === 'journal' && <MoreView {...memoMore.journal} />}
            {activeTab === 'journey' && <JourneyView data={data} onOpenCapture={() => openCapture()} />}
            {activeTab === 'settings' && <MoreView {...memoMore.settings} />}
            <PageReady onReady={onPageReady} />
          </Suspense>
        </div>
      </main>

      {/* v3: Digital Sunset — the screen stays dimmed from 30 min before bedtime */}
      {dimmed && !locked && (
        <div className="fixed inset-0 z-[40] bg-[#1a0b00]/55 dark:bg-black/60 pointer-events-none transition-opacity" aria-hidden="true">
          <p className="absolute top-16 md:top-5 left-1/2 -translate-x-1/2 text-[11px] font-semibold text-amber-200/90 tracking-wide whitespace-nowrap">Digital Sunset · light is leaving — put the phone down</p>
        </div>
      )}

      <BottomDock activeTab={activeTab} onSelect={(tab) => { setShowPagesHub(false); navigate(tab); }} onOpenAllPages={() => setShowPagesHub(true)} onOpenPanic={openPanic} />

      {/* Global music mini player */}
      <MusicPlayerBar />
      {/* v9: global script player bar */}
      <ScriptMiniBar />

      {/* Toast */}
      {toast && (
        <div className={`fixed top-16 md:top-5 left-1/2 -translate-x-1/2 z-[65] max-w-[92vw] sm:max-w-md px-4 py-2.5 rounded-xl shadow-lg text-xs font-medium animate-slide-up ${toast.kind === 'success' ? 'bg-emerald-600 text-white' : toast.kind === 'warn' ? 'bg-amber-500 text-slate-950' : 'bg-slate-900 text-white dark:bg-teal-500 dark:text-slate-950'}`} role="status">
          {toast.text}
        </div>
      )}

      {/* Non-strict Toast Banner */}
      {activeAlert && (
        <div className="fixed top-16 md:top-5 right-4 left-4 sm:left-auto sm:w-96 z-50 bg-white dark:bg-[#121820] border border-teal-500/50 rounded-2xl p-4 shadow-2xl animate-slide-up space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Bell className="w-4 h-4 text-teal-600 dark:text-teal-400 mt-0.5 shrink-0" />
              <div>
                <p className="text-xs font-mono text-teal-700 dark:text-teal-300">{activeAlert.category} Reminder · {formatTime12h(activeAlertAt)}</p>
                <p className="text-sm font-semibold text-slate-900 dark:text-white">{activeAlert.title}</p>
              </div>
            </div>
            <button type="button" onClick={() => { if (!activeAlert.id.startsWith('slot_')) store.logReminderOutcome(activeAlert.id, 'skipped', 'toast'); setActiveAlert(null); }} aria-label="Skip reminder" className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white"><X className="w-4 h-4" /></button>
          </div>
          <div className="flex items-center gap-2">
            {activeAlert.category === 'Water' && (
              <button type="button" onClick={() => { store.addWater(toDateKey(), 250); if (!activeAlert.id.startsWith('slot_')) store.logReminderOutcome(activeAlert.id, 'done', 'toast'); setActiveAlert(null); }} className="flex-1 h-9 rounded-xl bg-sky-600 text-white text-xs font-medium">Log +250ml</button>
            )}
            <button type="button" onClick={() => { if (!activeAlert.id.startsWith('slot_')) store.logReminderOutcome(activeAlert.id, 'done', 'toast'); setActiveAlert(null); }} className="flex-1 h-9 rounded-xl bg-teal-600 text-white text-xs font-semibold">Done</button>
            <button type="button" onClick={() => { store.snoozeReminder(activeAlert.id, 10); setActiveAlert(null); }} className="px-3 h-9 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium">Snooze 10m</button>
          </div>
        </div>
      )}

      {/* v4: Urge shield — pre-warning before a risky hour */}
      {shield && (
        <div className="fixed top-16 md:top-5 right-4 left-4 sm:left-auto sm:w-96 z-50 bg-white dark:bg-[#121820] border border-amber-400/70 dark:border-amber-500/50 rounded-2xl p-4 shadow-2xl animate-slide-up space-y-3" role="alert">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 text-amber-500 mt-0.5 shrink-0" />
              <div>
                <p className="text-xs font-mono text-amber-700 dark:text-amber-300">Urge shield · {shield.window.count} logged slips</p>
                <p className="text-sm font-semibold text-slate-900 dark:text-white">Risky window {shield.window.label} opens in {shield.window.minutesUntil ?? 0} min</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Move away from the trigger now.{shield.why ? ` Your why: ${shield.why}` : ''}</p>
              </div>
            </div>
            <button type="button" onClick={() => setShield(null)} aria-label="Dismiss urge shield" className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white"><X className="w-4 h-4" /></button>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => { setShield(null); openPanic(); }} className="flex-1 h-9 rounded-xl bg-rose-600 text-white text-xs font-semibold">Open Panic Reset</button>
            <button type="button" onClick={() => setShield(null)} className="px-3 h-9 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium">I'm clear</button>
          </div>
        </div>
      )}

      {/* Strict Discipline Lock / Morning Alarm / Night Guard / Battery Alert Modal */}
      <LockModalHost
        alert={lockAlert}
        speaking={speakingStoic}
        frictionDelaySeconds={effectiveFrictionSeconds(data.settings)}
        snoozeAllowed={strictnessProfile(data.settings.strictness).snoozeAllowed}
        snoozeMinutes={strictnessProfile(data.settings.strictness).snoozeMinutes}
        onSpeakText={speakText}
        onComplete={() => {
          haptic('success', data.settings);
          stopAlarmSound();
          if (lockAlert?.kind === 'alarm') void stopAlarmRing();
          if (lockAlert?.kind === 'routineStep' && lockAlert.routineId && lockAlert.stepId) store.toggleRoutineStep(lockAlert.routineId, lockAlert.stepId);
          if (lockAlert?.kind === 'battery') batterySilencedRef.current = true;
          // v5: a solved check-in is logged as "done" (and a solved alarm counted).
          if (lockAlert?.kind === 'reminder' && lockAlert.reminder && !lockAlert.reminder.id.startsWith('dose_') && !lockAlert.reminder.id.startsWith('slot_')) {
            store.logReminderOutcome(lockAlert.reminder.id, 'done', 'checkin');
          }
          if (lockAlert?.kind === 'alarm' && lockAlert.alarmId) store.recordAlarmSolved(lockAlert.alarmId);
          if (lockAlert?.kind === 'alarm') store.recordScoreSample(true);
          // Dose alerts hand over to the Medicines page where the dose is logged.
          if (lockAlert?.reminder?.id.startsWith('dose_')) navigate('medicines');
          setLockAlert(null);
        }}
        onSnooze={(mins) => {
          stopAlarmSound();
          if (lockAlert?.kind === 'alarm') void snoozeAlarmRing(mins);
          if (lockAlert?.reminder && !lockAlert.reminder.id.startsWith('dose_')) store.snoozeReminder(lockAlert.reminder.id, mins);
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

      {/* v2: "What are you doing right now?" check-in */}
      <CoachCheckInModal open={Boolean(checkInOpen)} prompt={checkInOpen?.prompt} settings={data.settings} onSubmit={handleCheckInSubmit} onClose={() => setCheckInOpen(null)} />

      {/* ---- v3 overlays ---- */}
      {locked && <AppLockGate onUnlocked={() => setLocked(false)} />}

      <Suspense fallback={null}>
        {!locked && wizardOpen && !data.settings.onboarded && (
          <OnboardingWizard
            data={data}
            onUpdateSettings={store.updateSettings}
            onApplyData={store.replaceData}
            onAddAiProfile={addAiProfile}
            onRequestPermissions={requestCorePermissions}
            onDone={() => setWizardOpen(false)}
          />
        )}

        {!locked && <DayPlannerModal open={showPlanner} data={data} weatherText={weatherText} onClose={() => setShowPlanner(false)} onApply={applyPlan} />}

        {!locked && (
          <SurpriseAuditModal
            request={audit}
            settings={data.settings}
            onProof={store.addProofPhoto}
            onVerify={store.updateProofVerification}
            onClose={(outcome) => {
              store.bumpAudit(toDateKey());
              auditOpenRef.current = false;
              setAudit(null);
              if (outcome === 'miss') showToast('Audit missed — it counts against today', 'warn');
              else haptic('success', data.settings);
            }}
          />
        )}

        {!locked && <CommandPalette open={paletteOpen} data={data} onClose={() => setPaletteOpen(false)} onNavigate={navigate} onAction={handlePaletteAction} />}
      </Suspense>

      <Suspense fallback={null}>
        <PanicResetModal open={showPanicModal} settings={data.settings} onClose={() => setShowPanicModal(false)} onLogTrigger={(reason, kind, note) => store.addTriggerLog({ reason, kind, note })} />
        <BedEscapeModal open={showBedEscapeModal} settings={data.settings} onClose={() => setShowBedEscapeModal(false)} onComplete={() => store.recordBedEscape(toDateKey())} />
        {!isOnline && (
          <div className="fixed bottom-20 md:bottom-5 left-4 right-4 sm:right-auto z-50 px-3.5 py-2 rounded-xl bg-amber-600 text-white text-xs font-medium shadow-lg">Offline mode — all changes save on your device.</div>
        )}
        <PagesHubModal open={showPagesHub} activeTab={activeTab} data={data} onSelect={navigate} onClose={() => setShowPagesHub(false)} onOpenPanic={openPanic} />
        <InstallModal open={showInstallModal} onClose={() => setShowInstallModal(false)} isInstallable={isInstallable} isInstalled={isInstalled} isIOS={isIOS} onInstallNative={install} />
      </Suspense>
      {/* v5.5 Capture sheet — one photo flow for every part of the app */}
      <CaptureSheet
        open={capture.open}
        onClose={closeCapture}
        data={data}
        initialCategory={capture.category}
        initialLink={capture.link}
        onAddProof={store.addProofPhoto}
        onUpdateProofVerification={store.updateProofVerification}
        onToast={showToast}
      />
      {/* v6: the voice coach keeps running on every other page — this bar follows it */}
      {activeTab !== 'ai' && <FloatingVoiceBar onOpenCoach={() => navigate('ai')} />}
      {activeTab !== 'ai' && (
        <VoiceBubble
          hidden={data.settings.voiceBubble === false}
          onOpenCoach={() => navigate('ai')}
          onOpenSettings={() => navigate('settings')}
          scripts={data.settings.bubbleScripts === false ? [] : data.scripts || []}
          settings={data.settings}
          onRecordPlayed={store.recordScriptPlayed}
          onOpenScripts={() => navigate('scripts')}
        />
      )}
    </div>
    </CoachProvider>

  );
}

/** Compact progress text for a dynamic reminder request. */
function compactProgress(d: CoreData, today: string): string {
  const m = d.dailyLogs[today] || emptyDailyMetrics();
  const logs = d.workoutLogs || [];
  const push = logs.filter((w) => w.date === today && w.exerciseName.toLowerCase().includes('push')).reduce((s, w) => s + w.amount, 0);
  const push10 = logs.filter((w) => w.date === addDays(today, -10) && w.exerciseName.toLowerCase().includes('push')).reduce((s, w) => s + w.amount, 0);
  const care = m.dailyChecklist || {};
  return `Water ${m.waterMl}/${d.settings.waterGoalMl}ml | Push-ups today ${push} vs 10d ago ${push10} | Brush ${care.brushAm ? 'Y' : 'N'}/${care.brushEve ? 'Y' : 'N'}/${care.brushNight ? 'Y' : 'N'} | Pages ${m.pagesRead || 0} | Medicine doses due: ${dueWindow(dosesToday(d.medicines || [], d.medicationLogs, wall(), today)).next?.medicine.name || 'none'}`;
}
