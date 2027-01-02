/**
 * v2 native hooks (Capacitor plugin `CoreDevice`, Java in android/app/.../CoreDevicePlugin.java).
 * Every function is a harmless no-op / null in a plain browser so callers never branch.
 * Loaded lazily so the web bundle never includes native code.
 */
import { isNativeApp } from './ai';
import { networkOffsetMs, toDeviceClockMs } from '../utils/clock';
import { currentZone } from '../utils/clock';

interface CoreDeviceModule {
  CoreDevice: {
    isIgnoringBatteryOptimizations(): Promise<{ ignoring: boolean }>;
    requestIgnoreBatteryOptimization(): Promise<void>;
    hasUsageAccess(): Promise<{ granted: boolean }>;
    requestUsageAccess(): Promise<void>;
    queryAppUsage(): Promise<{ totalMinutes: number; apps: Array<{ package: string; name: string; minutes: number }> }>;
    canScheduleExactAlarms(): Promise<{ can: boolean }>;
    requestExactAlarms(): Promise<void>;
    openNotificationSettings(): Promise<void>;
    openAppSettings(): Promise<void>;
    getLaunchAction(): Promise<{ action: string | null }>;
    scheduleWakeAlarm(o: { id: number; at: number; clockOffset?: number; zoneId?: string | null; title: string; body: string; time?: string | null; repeatDays?: string | null }): Promise<{ scheduled: boolean; exact?: boolean }>;
    cancelWakeAlarm(o: { id: number }): Promise<void>;
    isAlarmRinging(): Promise<{ ringing: boolean }>;
    stopAlarmRing(o?: { id?: number }): Promise<void>;
    snoozeAlarmRing(o: { id?: number; minutes?: number }): Promise<void>;
    canUseFullScreenIntent(): Promise<{ can: boolean }>;
    requestFullScreenIntent(): Promise<void>;
    hasOverlayPermission(): Promise<{ granted: boolean }>;
    requestOverlayPermission(): Promise<void>;
    showVoiceBubble(): Promise<void>;
    hideVoiceBubble(): Promise<void>;
    setVoiceBubbleState(o: { listening?: boolean; speaking?: boolean }): Promise<void>;
    isVoiceBubbleShowing(): Promise<{ showing: boolean }>;
  };
}

let modPromise: Promise<CoreDeviceModule | null> | null = null;

async function load(): Promise<CoreDeviceModule | null> {
  if (!isNativeApp()) return null;
  if (!modPromise) {
    modPromise = import('../native/coreDevice').catch(() => null);
  }
  return modPromise;
}

export interface OtherAppUsage {
  package: string;
  name: string;
  minutes: number;
}

async function call<T>(fn: (m: CoreDeviceModule) => Promise<T>, fallback: T): Promise<T> {
  const mod = await load();
  if (!mod) return fallback;
  try {
    return await fn(mod);
  } catch {
    return fallback;
  }
}

/** True when Android lets Core run unthrottled with the screen off. */
export function isIgnoringBatteryOptimizations(): Promise<boolean> {
  return call((m) => m.CoreDevice.isIgnoringBatteryOptimizations().then((r) => Boolean(r?.ignoring)), false);
}

/** Opens the system "Allow battery optimization?" dialog. Resolves after launching it. */
export function requestIgnoreBatteryOptimization(): Promise<boolean> {
  return call(async (m) => {
    await m.CoreDevice.requestIgnoreBatteryOptimization();
    return true;
  }, false);
}

export function hasUsageAccess(): Promise<boolean> {
  return call((m) => m.CoreDevice.hasUsageAccess().then((r) => Boolean(r?.granted)), false);
}

/** Opens Android Settings → Usage access. */
export function requestUsageAccess(): Promise<boolean> {
  return call(async (m) => {
    await m.CoreDevice.requestUsageAccess();
    return true;
  }, false);
}

/** Foreground minutes of other apps since midnight (null off Android / without access). */
export function queryOtherAppUsageToday(): Promise<{ totalMinutes: number; apps: OtherAppUsage[] } | null> {
  return call(async (m) => {
    const r = await m.CoreDevice.queryAppUsage();
    if (!r || !Array.isArray(r.apps)) return null;
    return { totalMinutes: Number(r.totalMinutes) || 0, apps: r.apps.filter((a) => a && a.package && a.minutes > 0) };
  }, null);
}

export function canScheduleExactAlarms(): Promise<boolean> {
  return call((m) => m.CoreDevice.canScheduleExactAlarms().then((r) => Boolean(r?.can)), true);
}

export function requestExactAlarms(): Promise<boolean> {
  return call(async (m) => {
    await m.CoreDevice.requestExactAlarms();
    return true;
  }, false);
}

export function openNotificationSettings(): Promise<void> {
  return call(async (m) => {
    await m.CoreDevice.openNotificationSettings();
  }, undefined);
}

export function openAppSettings(): Promise<void> {
  return call(async (m) => {
    await m.CoreDevice.openAppSettings();
  }, undefined);
}

/** v3: 'checkin' | 'panic' | 'voice' when a Quick Settings tile / the bubble launched the app (null on web / after the first read). */
export function takeLaunchAction(): Promise<string | null> {
  return call(async (m) => {
    const r = await m.CoreDevice.getLaunchAction();
    const action = r && typeof r.action === 'string' ? r.action : null;
    return action === 'checkin' || action === 'panic' || action === 'coach' || action === 'today' || action === 'alarm' || action === 'voice' ? action : null;
  }, null);
}

export interface NativeAlarmSpec {
  id: number;
  /** Epoch milliseconds of the next occurrence. */
  at: number;
  title: string;
  body: string;
  /** HH:MM — turns the alarm into a repeating one that advances itself after ringing. */
  time?: string;
  /** Weekdays 0 (Sun) … 6 (Sat). Empty = every day. */
  repeatDays?: number[];
}

/**
 * v7/v8: schedule a native alarm that rings on the alarm stream at full volume and opens Core
 * over the lock screen. Repeating alarms carry their time + weekdays so the native side can move
 * them to the next day after they ring and restore them after a reboot. No-op on the web.
 */
export async function scheduleWakeAlarm(alarm: NativeAlarmSpec): Promise<boolean> {
  return call(async (m) => {
    // v10: the alarm manager counts on the DEVICE clock, which may be wrong. Hand it the device
    // reading of the real instant (`toDeviceClockMs`) plus the offset/zone, so the receiver can
    // compute the next day's occurrence in real time again after the alarm rings.
    const r = await m.CoreDevice.scheduleWakeAlarm({
      id: alarm.id,
      at: toDeviceClockMs(alarm.at),
      clockOffset: networkOffsetMs(),
      zoneId: currentZone(),
      title: alarm.title,
      body: alarm.body,
      time: alarm.time ?? null,
      repeatDays: alarm.repeatDays && alarm.repeatDays.length ? alarm.repeatDays.join(',') : null,
    });
    return Boolean(r && r.scheduled);
  }, false);
}

/** v7: remove a wake-up alarm (no-op on the web). */
export function cancelWakeAlarm(id: number): Promise<void> {
  return call(async (m) => {
    await m.CoreDevice.cancelWakeAlarm({ id });
  }, undefined);
}

/** v8: true while the native alarm is ringing. */
export function isAlarmRinging(): Promise<boolean> {
  return call((m) => m.CoreDevice.isAlarmRinging().then((r) => Boolean(r?.ringing)), false);
}

/** v8: silence the native ring — called when the user solves the challenge in the app. */
export function stopAlarmRing(id?: number): Promise<void> {
  return call(async (m) => {
    await m.CoreDevice.stopAlarmRing(id === undefined ? {} : { id });
  }, undefined);
}

/** v8: silence now, ring again in `minutes`. */
export function snoozeAlarmRing(minutes: number, id?: number): Promise<void> {
  return call(async (m) => {
    await m.CoreDevice.snoozeAlarmRing({ id, minutes });
  }, undefined);
}

/** v8: Android 14+ only lets alarm / calling apps show over the lock screen by default. */
export function canUseFullScreenIntent(): Promise<boolean> {
  return call((m) => m.CoreDevice.canUseFullScreenIntent().then((r) => Boolean(r?.can)), true);
}

export function requestFullScreenIntent(): Promise<void> {
  return call(async (m) => {
    await m.CoreDevice.requestFullScreenIntent();
  }, undefined);
}

// ---- v8: the voice bubble over other apps ----

export function hasOverlayPermission(): Promise<boolean> {
  return call((m) => m.CoreDevice.hasOverlayPermission().then((r) => Boolean(r?.granted)), false);
}

/** Opens Settings → "Display over other apps" for Core. */
export function requestOverlayPermission(): Promise<boolean> {
  return call(async (m) => {
    await m.CoreDevice.requestOverlayPermission();
    return true;
  }, false);
}

export function showVoiceBubble(): Promise<boolean> {
  return call(async (m) => {
    await m.CoreDevice.showVoiceBubble();
    return true;
  }, false);
}

export function hideVoiceBubble(): Promise<void> {
  return call(async (m) => {
    await m.CoreDevice.hideVoiceBubble();
  }, undefined);
}

export function isVoiceBubbleShowing(): Promise<boolean> {
  return call((m) => m.CoreDevice.isVoiceBubbleShowing().then((r) => Boolean(r?.showing)), false);
}

/** The orb shows a live badge while the mic is open or the coach is speaking. */
export function setVoiceBubbleState(state: { listening?: boolean; speaking?: boolean }): Promise<void> {
  return call(async (m) => {
    await m.CoreDevice.setVoiceBubbleState({ listening: Boolean(state.listening), speaking: Boolean(state.speaking) });
  }, undefined);
}
