/**
 * v3 haptics — vibration feedback that respects the user's toggle (Settings → Haptics).
 */
import type { UserSettings } from '../types/core';

const LITE_HINT_KEY = 'core_lite_hint_v1';

export function haptic(kind: 'tap' | 'success' | 'warn' | 'error' = 'tap', settings?: Pick<UserSettings, 'haptics'> | null): void {
  if (settings && settings.haptics === false) return;
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  try {
    navigator.vibrate(kind === 'tap' ? 12 : kind === 'success' ? [0, 18, 40, 18] : kind === 'warn' ? [0, 30, 40, 30] : [0, 70]);
  } catch {
    // Vibration is a nicety.
  }
}

/** Low-memory phones get a one-time hint to switch on Lite mode. */
export function liteSuggestion(): string | null {
  try {
    const nav = navigator as Navigator & { deviceMemory?: number };
    const memoryGb = nav.deviceMemory;
    if (!memoryGb || memoryGb > 2) return null;
    if (localStorage.getItem(LITE_HINT_KEY)) return null;
    localStorage.setItem(LITE_HINT_KEY, '1');
    return 'This phone has limited memory — switch on Lite mode in Settings for a smoother Core.';
  } catch {
    return null;
  }
}
