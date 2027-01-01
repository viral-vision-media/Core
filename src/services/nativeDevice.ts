/**
 * v2 native hooks (Capacitor plugin `CoreDevice`, Java in android/app/.../CoreDevicePlugin.java).
 * Every function is a harmless no-op / null in a plain browser so callers never branch.
 * Loaded lazily so the web bundle never includes native code.
 */
import { isNativeApp } from './ai';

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
    scheduleWakeAlarm(o: { id: number; at: number; title: string; body: string }): Promise<{ scheduled: boolean; exact?: boolean }>;
    cancelWakeAlarm(o: { id: number }): Promise<void>;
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

/** v3: 'checkin' | 'panic' when a Quick Settings tile launched the app (null on web / after the first read). */
export function takeLaunchAction(): Promise<string | null> {
  return call(async (m) => {
    const r = await m.CoreDevice.getLaunchAction();
    const action = r && typeof r.action === 'string' ? r.action : null;
    return action === 'checkin' || action === 'panic' || action === 'coach' || action === 'today' || action === 'alarm' ? action : null;
  }, null);
}

/** v7: one wake-up alarm that opens Core over the lock screen (no-op on the web or without the native plugin). */
export async function scheduleWakeAlarm(alarm: { id: number; at: number; title: string; body: string }): Promise<boolean> {
  return call(async (m) => {
    const r = await m.CoreDevice.scheduleWakeAlarm(alarm);
    return Boolean(r && r.scheduled);
  }, false);
}

/** v7: remove a wake-up alarm (no-op on the web). */
export function cancelWakeAlarm(id: number): Promise<void> {
  return call(async (m) => {
    await m.CoreDevice.cancelWakeAlarm({ id });
  }, undefined);
}
