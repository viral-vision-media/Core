/**
 * v9: one script player for the whole app. A script (AI-written or yours) can be played from the
 * Script Library, from the voice bubble's panel on any page, by the agent's play_script tool, or on
 * a repeat interval — and the same small bar shows what is playing with a stop button.
 * The synthesized audio is cached on the device, so the second play of any script is instant.
 */
import type { Script, UserSettings } from '../types/core';
import { narrateScript, stopActiveSpeech, type ScriptPlayback } from './audio';
import type { ScriptSection } from '../types/core';

function splitSections(text: string): ScriptSection[] {
  return text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => ({ label: '', text: p, pauseAfterSec: 1.5 }));
}

export interface NowPlaying {
  scriptId: string;
  title: string;
  section: number;
  sections: number;
  /** Where the play came from (shown in the log / used by the interval runner). */
  via: 'library' | 'bubble' | 'agent' | 'interval';
}

let playback: ScriptPlayback | null = null;
let nowPlaying: NowPlaying | null = null;
const listeners = new Set<() => void>();

export function getNowPlaying(): NowPlaying | null {
  return nowPlaying;
}

export function subscribeScriptPlayer(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function playScriptEverywhere(script: Script, settings: Partial<UserSettings>, opts: { via?: NowPlaying['via']; maxSeconds?: number; onSection?: (i: number) => void } = {}): void {
  stopScriptEverywhere();
  const sections = script.sections?.length ? script.sections : splitSections(script.text);
  if (!sections.length) return;
  const via = opts.via || 'library';
  nowPlaying = { scriptId: script.id, title: script.title, section: 0, sections: sections.length, via };
  listeners.forEach((l) => l());
  const handle = narrateScript(sections, settings, {
    voiceStyle: script.voiceStyle,
    maxSeconds: opts.maxSeconds,
    onSection: (i) => {
      if (nowPlaying && nowPlaying.scriptId === script.id) {
        nowPlaying.section = i;
        listeners.forEach((l) => l());
      }
      opts.onSection?.(i);
    },
  });
  playback = handle;
  void handle.done.finally(() => {
    if (playback === handle) {
      playback = null;
      nowPlaying = null;
      listeners.forEach((l) => l());
    }
  });
}

export function stopScriptEverywhere(): void {
  playback?.stop();
  playback = null;
  if (nowPlaying) {
    nowPlaying = null;
    listeners.forEach((l) => l());
  }
  stopActiveSpeech();
}

export function toggleScriptEverywhere(script: Script, settings: Partial<UserSettings>, via?: NowPlaying['via']): void {
  if (nowPlaying?.scriptId === script.id) stopScriptEverywhere();
  else playScriptEverywhere(script, settings, { via });
}

// ---- repeat intervals ("play this every 30 minutes while the app is open") ----

const INTERVAL_KEY = 'core_script_intervals_v1';

type IntervalStorage = Pick<Storage, 'getItem' | 'setItem'>;

function intervalStorage(): IntervalStorage | null {
  return typeof localStorage !== 'undefined' ? localStorage : null;
}

function lastPlays(storage: IntervalStorage | null): Record<string, number> {
  try {
    return JSON.parse(storage?.getItem(INTERVAL_KEY) || '{}') as Record<string, number>;
  } catch {
    return {};
  }
}

/** Scripts whose interval has elapsed right now (called once a minute by the shell). */
export function dueIntervalScripts(scripts: Script[], nowMs: number, activeIds: string[] = [], storage: IntervalStorage | null = intervalStorage()): Script[] {
  const last = lastPlays(storage);
  return scripts.filter((s) => {
    const raw = Math.round(s.repeatEveryMin || 0);
    if (!raw || activeIds.includes(s.id)) return false;
    const every = Math.max(5, raw);
    return nowMs - (last[s.id] || 0) >= every * 60_000;
  });
}

export function markIntervalPlayed(scriptId: string, nowMs: number, storage: IntervalStorage | null = intervalStorage()): void {
  if (!storage) return;
  try {
    const last = lastPlays(storage);
    last[scriptId] = nowMs;
    storage.setItem(INTERVAL_KEY, JSON.stringify(last));
  } catch {
    /* ignore */
  }
}

export const REPEAT_OPTIONS = [0, 15, 30, 45, 60, 120] as const;
