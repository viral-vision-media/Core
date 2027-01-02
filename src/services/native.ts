/**
 * Thin, defensive wrapper around the Capacitor plugins Core uses on Android.
 *
 * Every function is a no-op (or returns a harmless default) when running in a plain browser,
 * so callers never need to branch on platform. Plugin modules are loaded lazily so the web
 * bundle does not include them unless the app actually runs natively.
 */
import { isNativeApp } from './ai';
import { realNowMs, toDeviceClockDate } from '../utils/clock';

export interface ScheduledNotification {
  /** Stable numeric id (Capacitor requires numbers). */
  id: number;
  title: string;
  body: string;
  at: Date;
  extra?: Record<string, string>;
}

export type NotificationTap = { id: string; extra?: Record<string, string> };

let permissionAsked = false;

async function loadLocalNotifications() {
  if (!isNativeApp()) return null;
  try {
    return await import('@capacitor/local-notifications');
  } catch {
    return null;
  }
}

/** Requests POST_NOTIFICATIONS (+ exact alarm on Android 12+) once. Returns true if notifications may be posted. */
export async function ensureNotificationPermission(): Promise<boolean> {
  if (!isNativeApp() || permissionAsked) return isNativeApp();
  permissionAsked = true;
  const mod = await loadLocalNotifications();
  if (!mod) return false;
  try {
    const { LocalNotifications } = mod;
    const current = await LocalNotifications.checkPermissions().catch(() => null);
    if (current && (current.display === 'granted' || current.display === 'prompt')) {
      const req = await LocalNotifications.requestPermissions().catch(() => null);
      return req?.display === 'granted' || current.display === 'granted';
    }
    return current?.display === 'granted';
  } catch {
    return false;
  }
}

/** Always re-asks (Settings → Permissions Center); returns true if notifications may be posted. */
export async function requestNotificationPermission(): Promise<boolean> {
  if (!isNativeApp()) return typeof Notification !== 'undefined' && Notification.permission === 'granted';
  const mod = await loadLocalNotifications();
  if (!mod) return false;
  try {
    const req = await mod.LocalNotifications.requestPermissions().catch(() => null);
    return req?.display === 'granted';
  } catch {
    return false;
  }
}

/** Current notification permission without prompting ('granted' | 'denied' | 'prompt' | 'unsupported'). */
export async function getNotificationPermission(): Promise<string> {
  if (!isNativeApp()) {
    return typeof Notification !== 'undefined' && Notification.permission ? Notification.permission : 'unsupported';
  }
  const mod = await loadLocalNotifications();
  if (!mod) return 'unsupported';
  try {
    const cur = await mod.LocalNotifications.checkPermissions().catch(() => null);
    return cur?.display || 'unsupported';
  } catch {
    return 'unsupported';
  }
}

function hashId(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 2000000000;
}

/**
 * Replaces all previously scheduled Core notifications with the given list (max ~500 on Android).
 * Call whenever alarms/reminders change.
 */
export async function syncScheduledNotifications(items: ScheduledNotification[]): Promise<void> {
  if (!isNativeApp()) return;
  const mod = await loadLocalNotifications();
  if (!mod) return;
  const { LocalNotifications } = mod;
  try {
    const pending = await LocalNotifications.getPending().catch(() => ({ notifications: [] }));
    const stale = pending.notifications
      .map((n) => ({ id: n.id }))
      .filter((n) => !items.some((i) => i.id === n.id));
    if (stale.length) await LocalNotifications.cancel({ notifications: stale }).catch(() => undefined);

    const existing = new Set(pending.notifications.map((n) => n.id));
    const toSchedule = items
      .filter((i) => i.at.getTime() > realNowMs() + 5000 && !existing.has(i.id))
      .slice(0, 480)
      .map((i) => ({
        id: i.id,
        title: i.title,
        body: i.body,
        // v10: the OS schedules local notifications on the device clock — convert the real instant.
        schedule: { at: toDeviceClockDate(i.at), allowWhileIdle: true },
        extra: i.extra,
      }));
    if (toSchedule.length) {
      await LocalNotifications.schedule({ notifications: toSchedule });
    }
  } catch {
    // Notifications are a convenience layer — the in-app scheduler still works without them.
  }
}

/** Registers a handler for the user tapping a posted notification. Returns an unsubscribe function. */
export function onNotificationTap(handler: (tap: NotificationTap) => void): () => void {
  if (!isNativeApp()) return () => undefined;
  let removed = false;
  let remove: (() => void) | null = null;
  void (async () => {
    const mod = await loadLocalNotifications();
    if (!mod || removed) return;
    try {
      const listener = await mod.LocalNotifications.addListener(
        'localNotificationActionPerformed',
        (evt) => handler({ id: String(evt.notification.id), extra: evt.notification.extra })
      );
      remove = () => void listener.remove();
    } catch {
      // Ignore
    }
  })();
  return () => {
    removed = true;
    remove?.();
  };
}

/** Fires when the app comes back to the foreground (or the tab becomes visible on the web). */
export function onAppResume(handler: () => void): () => void {
  const cleanups: Array<() => void> = [];
  const onVisibility = () => {
    if (document.visibilityState === 'visible') handler();
  };
  document.addEventListener('visibilitychange', onVisibility);
  cleanups.push(() => document.removeEventListener('visibilitychange', onVisibility));
  if (isNativeApp()) {
    let removed = false;
    void (async () => {
      try {
        const mod = await import('@capacitor/app');
        if (removed) return;
        const listener = await mod.App.addListener('appStateChange', (state) => {
          if (state.isActive) handler();
        });
        cleanups.push(() => void listener.remove());
      } catch {
        // Ignore
      }
    })();
    cleanups.push(() => {
      removed = true;
    });
  }
  return () => cleanups.forEach((c) => c());
}

/** Android hardware back button. Without a listener Capacitor exits the app immediately. */
export function onBackButton(handler: (canGoBack: boolean) => boolean | void): () => void {
  if (!isNativeApp()) return () => undefined;
  let removed = false;
  let remove: (() => void) | null = null;
  void (async () => {
    try {
      const mod = await import('@capacitor/app');
      if (removed) return;
      const listener = await mod.App.addListener('backButton', (state) => {
        const handled = handler(state.canGoBack);
        if (!handled) void mod.App.exitApp();
      });
      remove = () => void listener.remove();
    } catch {
      // Ignore
    }
  })();
  return () => {
    removed = true;
    remove?.();
  };
}

export { hashId };
