/**
 * Capacitor binding for the v2 `CoreDevice` plugin
 * (android/app/src/main/java/com/core/discipline/CoreDevicePlugin.java, registered in MainActivity).
 */
import { registerPlugin } from '@capacitor/core';

export interface CoreDevicePlugin {
  isIgnoringBatteryOptimizations(): Promise<{ ignoring: boolean }>;
  requestIgnoreBatteryOptimization(): Promise<void>;
  hasUsageAccess(): Promise<{ granted: boolean }>;
  requestUsageAccess(): Promise<void>;
  queryAppUsage(): Promise<{ totalMinutes: number; apps: Array<{ package: string; name: string; minutes: number }> }>;
  canScheduleExactAlarms(): Promise<{ can: boolean }>;
  requestExactAlarms(): Promise<void>;
  openNotificationSettings(): Promise<void>;
  openAppSettings(): Promise<void>;
  /** v3: Quick Settings tile tap that launched / resumed the app (consumed once). */
  getLaunchAction(): Promise<{ action: string | null }>;
  /** v7: alarm-clock alarm that opens Core over the lock screen at the given epoch milliseconds. */
  scheduleWakeAlarm(o: { id: number; at: number; title: string; body: string }): Promise<{ scheduled: boolean; exact?: boolean }>;
  /** v7: remove a wake-up alarm scheduled with scheduleWakeAlarm. */
  cancelWakeAlarm(o: { id: number }): Promise<void>;
}

export const CoreDevice = registerPlugin<CoreDevicePlugin>('CoreDevice');
