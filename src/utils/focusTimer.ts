/**
 * Persistent Focus/Pomodoro timer.
 *
 * Lives outside React on purpose: a running session must keep counting (and keep its
 * soundscape playing) while the user browses other pages, survive tab switches, and still
 * log itself on completion. React components subscribe with `useFocusTimer()`.
 */
import { useSyncExternalStore } from 'react';
import {
  AmbientSoundId,
  playTone,
  startAmbientSound,
  stopAmbientSound,
} from './audio';
import { toDateKey } from './date';
import { realNowMs } from './clock';
import type { FocusSession } from '../types/core';

export const TIMER_MODES = [
  { id: 'Focus' as const, label: 'Focus', minutes: 25 },
  { id: 'Deep' as const, label: 'Deep', minutes: 50 },
  { id: 'Short Break' as const, label: 'Short Break', minutes: 5 },
  { id: 'Long Break' as const, label: 'Long Break', minutes: 15 },
];

export type FocusModeId = (typeof TIMER_MODES)[number]['id'];

export interface FocusTimerState {
  modeId: FocusModeId;
  running: boolean;
  /** Whole seconds remaining (paused value when not running). */
  secondsLeft: number;
  /** Wall-clock deadline while running — keeps the countdown accurate when timers are throttled. */
  endsAt: number;
  task: string;
  deepLock: boolean;
  ambient: AmbientSoundId;
  message: string;
  /** Unix ms when the current/last session ends or ended (for the header pill). */
  sessionStartedAt: number;
}

export const focusMode = (id: FocusModeId) => TIMER_MODES.find((m) => m.id === id) || TIMER_MODES[0];

let state: FocusTimerState = {
  modeId: 'Focus',
  running: false,
  secondsLeft: TIMER_MODES[0].minutes * 60,
  endsAt: 0,
  task: '',
  deepLock: false,
  ambient: 'none',
  message: '',
  sessionStartedAt: 0,
};

const listeners = new Set<() => void>();
let ticker = 0;
let completeHandler: ((session: Omit<FocusSession, 'id' | 'completedAt'>) => void) | null = null;
let lockWarnHandler: ((message: string) => void) | null = null;

function emit() {
  listeners.forEach((l) => l());
}

function getSnapshot(): FocusTimerState {
  return state;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** React binding. Pass handlers that are kept in refs so they never go stale. */
export function useFocusTimer(handlers: {
  onLogSession: (session: Omit<FocusSession, 'id' | 'completedAt'>) => void;
  /** Called when the commitment lock blocks an action (e.g. to speak a warning). */
  onLockWarning?: (message: string) => void;
}): FocusTimerState {
  completeHandler = handlers.onLogSession;
  lockWarnHandler = handlers.onLockWarning || null;
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function getFocusTimer(): FocusTimerState {
  return state;
}

/** Read-only React binding (for indicators like the header pill). Never overrides handlers. */
export function useFocusTimerState(): FocusTimerState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

function ensureTicker() {
  if (ticker || typeof window === 'undefined') return;
  ticker = window.setInterval(() => {
    if (!state.running) return;
    const remaining = Math.max(0, Math.ceil((state.endsAt - realNowMs()) / 1000));
    if (remaining !== state.secondsLeft) {
      state = { ...state, secondsLeft: remaining };
    }
    if (remaining <= 0) {
      complete();
      return;
    }
    emit();
  }, 250);
}

function complete() {
  const mode = focusMode(state.modeId);
  const minutes = mode.minutes;
  const task = state.task.trim() || `${mode.label} session`;
  state = {
    ...state,
    running: false,
    secondsLeft: minutes * 60,
    endsAt: 0,
    sessionStartedAt: 0,
    message: `Saved ${minutes} min ${mode.label.toLowerCase()} session.`,
  };
  if (state.ambient !== 'none') {
    stopAmbientSound();
    state = { ...state, ambient: 'none' };
  }
  try {
    playTone(528, 1.2, 0.08);
  } catch {
    // Ignore muted devices
  }
  try {
    completeHandler?.({ date: toDateKey(), minutes, mode: mode.id, taskTitle: task });
  } catch {
    // Logging must never break the timer.
  }
  emit();
}

/** Snapshot of the live focus state for non-React callers (the agent's stop_focus tool). */
export function getFocusState(): FocusTimerState {
  return state;
}

export const focusActions = {
  setTask(task: string) {
    state = { ...state, task };
    emit();
  },

  setMode(modeId: FocusModeId) {
    if (state.running && state.deepLock && state.secondsLeft > 0) {
      state = { ...state, message: 'Turn off Commitment Lock before switching modes.' };
      lockWarnHandler?.('Do not switch modes mid-block. Finish what you started.');
      emit();
      return;
    }
    const mode = focusMode(modeId);
    state = { ...state, modeId, running: false, secondsLeft: mode.minutes * 60, endsAt: 0, message: '', sessionStartedAt: 0 };
    emit();
  },

  toggle() {
    if (state.running && state.deepLock && state.secondsLeft > 0) {
      state = { ...state, message: 'Deep-Work Lock active — stay until the bell or toggle lock off.' };
      lockWarnHandler?.('Commitment lock is active. Hold your ground and stay with the mission until the bell rings.');
      emit();
      return;
    }
    if (state.running) {
      state = { ...state, running: false, endsAt: 0, message: '' };
    } else {
      if (state.secondsLeft <= 0) state = { ...state, secondsLeft: focusMode(state.modeId).minutes * 60 };
      state = { ...state, running: true, message: '', sessionStartedAt: state.sessionStartedAt || realNowMs(), endsAt: realNowMs() + state.secondsLeft * 1000 };
      ensureTicker();
    }
    emit();
  },

  reset() {
    if (state.running && state.deepLock && state.secondsLeft > 0) {
      state = { ...state, message: 'Turn off Commitment Lock before resetting early.' };
      lockWarnHandler?.('Do not reset mid-block. Finish what you started.');
      emit();
      return;
    }
    state = { ...state, running: false, secondsLeft: focusMode(state.modeId).minutes * 60, endsAt: 0, message: '', sessionStartedAt: 0 };
    emit();
  },

  /** v2: start a Focus block with a custom length (agent `start_focus`). */
  startCustom(minutes: number, task?: string) {
    if (state.running && state.deepLock && state.secondsLeft > 0) {
      state = { ...state, message: 'Turn off Commitment Lock before starting a new block.' };
      lockWarnHandler?.('Finish the locked block first, then start a new one.');
      emit();
      return;
    }
    const mins = Math.max(5, Math.min(180, Math.round(minutes) || 25));
    const now = realNowMs();
    state = {
      ...state,
      modeId: 'Focus',
      secondsLeft: mins * 60,
      running: true,
      message: '',
      task: task?.trim() || state.task,
      sessionStartedAt: now,
      endsAt: now + mins * 60 * 1000,
    };
    ensureTicker();
    emit();
  },

  setDeepLock(on: boolean) {
    state = { ...state, deepLock: on };
    emit();
  },

  setAmbient(id: AmbientSoundId) {
    state = { ...state, ambient: id };
    if (id === 'none') stopAmbientSound();
    else startAmbientSound(id, 0.45);
    emit();
  },

  setMessage(message: string) {
    state = { ...state, message };
    emit();
  },

  clearMessage() {
    if (state.message) {
      state = { ...state, message: '' };
      emit();
    }
  },
};

export function formatFocusClock(seconds: number): string {
  const s = Math.max(0, seconds);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
