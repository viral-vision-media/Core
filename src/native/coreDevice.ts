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
}

export const CoreDevice = registerPlugin<CoreDevicePlugin>('CoreDevice');
