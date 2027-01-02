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
  /**
   * v7/v8: a native alarm that rings (AlarmRingService) and opens Core over the lock screen.
   * `time` (HH:MM) + `repeatDays` ("1,3,5") make it repeating — it advances itself after ringing.
   */
  scheduleWakeAlarm(o: { id: number; at: number; title: string; body: string; time?: string | null; repeatDays?: string | null }): Promise<{ scheduled: boolean; exact?: boolean }>;
  /** v7: remove a scheduled wake-up alarm (and its backup + persisted copy). */
  cancelWakeAlarm(o: { id: number }): Promise<void>;
  /** v8: true while the native alarm is ringing. */
  isAlarmRinging(): Promise<{ ringing: boolean }>;
  /** v8: stop the ring (the user solved the challenge). */
  stopAlarmRing(o?: { id?: number }): Promise<void>;
  /** v8: stop now and ring again in `minutes`. */
  snoozeAlarmRing(o: { id?: number; minutes?: number }): Promise<void>;
  /** v8: Android 14+ — whether Core may show the alarm over the lock screen. */
  canUseFullScreenIntent(): Promise<{ can: boolean }>;
  requestFullScreenIntent(): Promise<void>;
  /** v8: the voice bubble over other apps ("Display over other apps"). */
  hasOverlayPermission(): Promise<{ granted: boolean }>;
  requestOverlayPermission(): Promise<void>;
  showVoiceBubble(): Promise<void>;
  hideVoiceBubble(): Promise<void>;
  setVoiceBubbleState(o: { listening?: boolean; speaking?: boolean }): Promise<void>;
  isVoiceBubbleShowing(): Promise<{ showing: boolean }>;
}

export const CoreDevice = registerPlugin<CoreDevicePlugin>('CoreDevice');
