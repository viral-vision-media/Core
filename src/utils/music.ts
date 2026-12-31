/**
 * v2 Music engine — two sources behind one tiny global player:
 *
 *  1. **Uploaded tracks** (IndexedDB, scope-aware: a workout track only shows in the workout
 *     studio, a meditation track only in meditation / breathing, etc.) played by an
 *     <audio> element so they keep playing while the phone screen is off.
 *  2. **Procedural mixes** generated live with Web Audio (epic drive, calm, focus, sleep) —
 *     0 MB, no key, no download; they play while the app is open and pause when it is
 *     hidden so nothing wastes battery.
 *
 * The coach voice "ducks" the music (lowers it while speaking). State lives outside React and
 * is consumed with `useMusicPlayer()` (useSyncExternalStore).
 */
import { useSyncExternalStore } from 'react';
import type { MusicScope, MusicTrack } from '../types/core';
import { getMusicAudio } from './mediaDb';

export type ProceduralKind = 'epic' | 'beast' | 'champion' | 'hustle' | 'calm' | 'focus' | 'sleep';

export const PROCEDURAL_META: Record<ProceduralKind, { label: string; scope: MusicScope; blurb: string }> = {
  epic: { label: 'Epic Drive', scope: 'workout', blurb: 'Pulsing bass, kick and arpeggio — for hard sets.' },
  beast: { label: 'Beast Mode', scope: 'workout', blurb: 'Faster, heavier, all minor — for the last reps.' },
  champion: { label: 'Champion', scope: 'workout', blurb: 'Bright major fanfare — for PRs and finishers.' },
  hustle: { label: 'Hustle', scope: 'workout', blurb: 'Quick plucked 16ths with offbeat hats — cardio and HIIT.' },
  calm: { label: 'Calm Mind', scope: 'meditation', blurb: 'Slow major-7 pads and a distant bell.' },
  focus: { label: 'Deep Focus', scope: 'focus', blurb: 'Soft 16th-note triangle arpeggio over brown noise.' },
  sleep: { label: 'Drift Off', scope: 'sleep', blurb: 'Very slow pads and a low drone for lights-out.' },
};

export const MUSIC_SCOPES: Array<{ id: MusicScope; label: string; hint: string }> = [
  { id: 'workout', label: 'Workout', hint: 'Shows only in the Workout studio' },
  { id: 'meditation', label: 'Meditation', hint: 'Breathing & meditation only' },
  { id: 'focus', label: 'Focus', hint: 'Focus timer sessions' },
  { id: 'sleep', label: 'Sleep', hint: 'Wind-down & sleep soundscape page' },
  { id: 'general', label: 'Anywhere', hint: 'Every section' },
];

export type MusicSource = 'none' | 'track' | 'procedural';

export interface MusicPlayerState {
  source: MusicSource;
  kind?: ProceduralKind;
  trackId?: string;
  trackName?: string;
  scope: MusicScope;
  playing: boolean;
  volume: number; // 0..1
  ducked: boolean;
  queue: MusicTrack[];
  queueIndex: number;
  /** Set when a track failed to load / decode. */
  error?: string;
}

export const MUSIC_PERSIST_KEY = 'core_music_v2';

let state: MusicPlayerState = { source: 'none', scope: 'general', playing: false, volume: 0.7, ducked: false, queue: [], queueIndex: 0 };

const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((l) => l());
}

function set(patch: Partial<MusicPlayerState>): void {
  state = { ...state, ...patch };
  emit();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

function getSnapshot(): MusicPlayerState {
  return state;
}

export function getMusicState(): MusicPlayerState {
  return state;
}

export function useMusicPlayer(): MusicPlayerState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

// Persisted volume only (what plays is a session decision).
function loadVolume(): number {
  try {
    const v = Number(localStorage.getItem(MUSIC_PERSIST_KEY));
    return Number.isFinite(v) && v >= 0 && v <= 1 ? v : 0.7;
  } catch {
    return 0.7;
  }
}

function saveVolume(v: number): void {
  try {
    localStorage.setItem(MUSIC_PERSIST_KEY, String(v));
  } catch {
    // Ignore
  }
}

export function setMusicVolume(volume: number): void {
  const v = Math.max(0, Math.min(1, volume));
  saveVolume(v);
  set({ volume: v });
  applyGain();
}

/** Tracks visible in a section: own scope + "general" tracks. */
export function tracksForScope(tracks: MusicTrack[] | undefined, scope: MusicScope): MusicTrack[] {
  return (tracks || []).filter((t) => t.scope === scope || t.scope === 'general');
}

export function proceduralForScope(scope: MusicScope): ProceduralKind[] {
  return (Object.keys(PROCEDURAL_META) as ProceduralKind[]).filter((k) => PROCEDURAL_META[k].scope === scope);
}

// ---------------------------------------------------------------------------
// Track playback (HTMLAudioElement)
// ---------------------------------------------------------------------------

let audioEl: HTMLAudioElement | null = null;
let audioLoadToken = 0;

function stopTrack(): void {
  if (audioEl) {
    try {
      audioEl.pause();
      audioEl.removeAttribute('src');
      audioEl.load();
    } catch {
      // Ignore
    }
    audioEl = null;
  }
}

async function startTrack(track: MusicTrack): Promise<boolean> {
  const token = ++audioLoadToken;
  let dataUrl: string | null = null;
  try {
    dataUrl = await getMusicAudio(track.mediaId);
  } catch {
    dataUrl = null;
  }
  if (token !== audioLoadToken) return false; // a newer request superseded this one
  if (!dataUrl) {
    set({ error: `"${track.name}" could not be loaded from storage.`, source: 'none', playing: false });
    return false;
  }
  stopTrack();
  const el = new Audio(dataUrl);
  el.loop = true;
  el.volume = 1;
  audioEl = el;
  el.onended = () => {
    // loop=true keeps single tracks playing; if a browser ends anyway, move to the next.
    if (state.source === 'track' && !el.loop) next();
  };
  try {
    await el.play();
  } catch {
    set({ playing: false });
    return false;
  }
  if (token !== audioLoadToken) return false;
  set({ source: 'track', trackId: track.id, trackName: track.name, scope: track.scope, playing: true, error: undefined });
  applyGain();
  return true;
}

// ---------------------------------------------------------------------------
// Procedural engine (Web Audio)
// ---------------------------------------------------------------------------

interface ProceduralCtx {
  ctx: AudioContext;
  master: GainNode;
  out: GainNode;
  timer: number;
  step: number;
  nextTime: number;
  stepDur: number;
  kind: ProceduralKind;
}

let proc: ProceduralCtx | null = null;

function sharedAudioCtx(): AudioContext | null {
  const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  return new AC();
}

function midiHz(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12);
}

function noiseBuffer(ctx: AudioContext, seconds: number, brown: boolean): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    const white = Math.random() * 2 - 1;
    if (brown) {
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.5;
    } else data[i] = white * 0.5;
  }
  return buf;
}

function tone(ctx: AudioContext, out: AudioNode, freq: number, at: number, dur: number, gain: number, type: OscillatorType, attack = 0.01, filterHz?: number, detune = 0): void {
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.value = freq;
  osc.detune.value = detune;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.linearRampToValueAtTime(gain, at + attack);
  g.gain.setValueAtTime(gain, Math.max(at + attack, at + dur - 0.05));
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  if (filterHz) {
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = filterHz;
    osc.connect(f).connect(g).connect(out);
  } else {
    osc.connect(g).connect(out);
  }
  osc.start(at);
  osc.stop(at + dur + 0.05);
}

function kick(ctx: AudioContext, out: AudioNode, at: number, gain: number): void {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(120, at);
  osc.frequency.exponentialRampToValueAtTime(45, at + 0.14);
  g.gain.setValueAtTime(gain, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + 0.24);
  osc.connect(g).connect(out);
  osc.start(at);
  osc.stop(at + 0.26);
}

function hat(ctx: AudioContext, out: AudioNode, at: number, gain: number): void {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(ctx, 0.05, false);
  const f = ctx.createBiquadFilter();
  f.type = 'highpass';
  f.frequency.value = 7000;
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);
  src.connect(f).connect(g).connect(out);
  src.start(at);
  src.stop(at + 0.06);
}

function bell(ctx: AudioContext, out: AudioNode, freq: number, at: number, gain: number): void {
  tone(ctx, out, freq, at, 2.2, gain, 'sine', 0.01);
  tone(ctx, out, freq * 2.01, at, 1.3, gain * 0.35, 'sine', 0.01);
  tone(ctx, out, freq * 2.99, at, 0.8, gain * 0.18, 'sine', 0.01);
}

const EPIC_ROOTS = [45, 41, 48, 43]; // A2 F2 C3 G2
const CALM_CHORDS = [
  [48, 52, 55, 59],
  [45, 49, 52, 55],
  [41, 45, 48, 52],
  [43, 47, 50, 54],
];
const FOCUS_CHORDS = [
  [50, 53, 57, 60],
  [48, 52, 55, 59],
  [45, 48, 52, 55],
  [43, 47, 50, 55],
];
const SLEEP_CHORDS = [
  [45, 52, 57, 64],
  [41, 48, 53, 60],
  [43, 50, 55, 62],
  [40, 47, 52, 59],
];

function padChord(ctx: AudioContext, out: AudioNode, chord: number[], at: number, dur: number, gain: number, type: OscillatorType, attack: number): void {
  chord.forEach((m, i) => {
    tone(ctx, out, midiHz(m), at, dur, gain * (i === 0 ? 1.4 : 0.8), type, attack, 900, (i % 2 ? 4 : -4));
    tone(ctx, out, midiHz(m), at, dur, gain * 0.45, 'sine', attack, undefined, (i % 2 ? -7 : 7));
  });
}

function playStep(p: ProceduralCtx, at: number): void {
  const { ctx, out } = p;
  const stepDur = p.stepDur;
  switch (p.kind) {
    case 'epic': {
      const bar = Math.floor(p.step / 8) % 4;
      const beat8 = p.step % 8;
      const root = EPIC_ROOTS[bar];
      const minor = bar !== 2;
      const third = root + (minor ? 3 : 4);
      const arpNotes = [root + 12, third + 12, root + 19, third + 12, root + 24, root + 19, third + 12, root + 12];
      tone(ctx, out, midiHz(arpNotes[beat8]), at, stepDur * 0.9, 0.07, 'sawtooth', 0.005, 1400);
      if (beat8 === 0) {
        tone(ctx, out, midiHz(root), at, stepDur * 8, 0.16, 'sawtooth', 0.05, 320);
        tone(ctx, out, midiHz(root), at, stepDur * 8, 0.12, 'sine', 0.05);
      }
      if (beat8 === 0 || beat8 === 4) kick(ctx, out, at, 0.5);
      if (beat8 === 6) kick(ctx, out, at, 0.3);
      if (beat8 % 2 === 1) hat(ctx, out, at, 0.035);
      break;
    }
    case 'beast': {
      // Faster and heavier than Epic Drive: every bar minor, kick on every beat, low roots.
      const bar = Math.floor(p.step / 8) % 4;
      const beat8 = p.step % 8;
      const root = EPIC_ROOTS[bar] - 2;
      const third = root + 3;
      const arpNotes = [root + 12, third + 12, root + 19, third + 12, root + 24, root + 19, third + 12, root + 15];
      tone(ctx, out, midiHz(arpNotes[beat8]), at, stepDur * 0.9, 0.085, 'sawtooth', 0.004, 1100);
      if (beat8 % 2 === 0) {
        tone(ctx, out, midiHz(root), at, stepDur * 2, 0.2, 'sawtooth', 0.03, 260);
        tone(ctx, out, midiHz(root), at, stepDur * 2, 0.14, 'sine', 0.03);
        kick(ctx, out, at, 0.6);
      }
      if (beat8 === 7) kick(ctx, out, at, 0.35);
      if (beat8 % 2 === 1) hat(ctx, out, at, 0.05);
      break;
    }
    case 'champion': {
      // Triumphant major progression with a bright square lead and a clap on 2 and 4.
      const bar = Math.floor(p.step / 8) % 4;
      const beat8 = p.step % 8;
      const root = EPIC_ROOTS[bar] + (bar === 1 ? 5 : 0);
      const third = root + 4;
      const arpNotes = [root + 12, third + 12, root + 19, root + 24, root + 19, third + 12, root + 16, third + 12];
      tone(ctx, out, midiHz(arpNotes[beat8]), at, stepDur * 0.95, 0.06, 'square', 0.006, 2200);
      if (beat8 === 0) {
        tone(ctx, out, midiHz(root), at, stepDur * 8, 0.15, 'sawtooth', 0.05, 420);
        padChord(ctx, out, [root + 12, third + 12, root + 19], at, stepDur * 8, 0.03, 'triangle', 0.3);
      }
      if (beat8 === 0 || beat8 === 4) kick(ctx, out, at, 0.5);
      if (beat8 === 2 || beat8 === 6) hat(ctx, out, at, 0.09);
      if (beat8 % 2 === 1) hat(ctx, out, at, 0.03);
      break;
    }
    case 'hustle': {
      // Quick plucked 16ths over a bouncing bass — cardio pace.
      const bar = Math.floor(p.step / 8) % 4;
      const beat8 = p.step % 8;
      const root = EPIC_ROOTS[bar];
      const minor = bar !== 2;
      const third = root + (minor ? 3 : 4);
      const pluck = [root + 24, third + 24, root + 31, third + 24, root + 19, third + 24, root + 24, third + 24];
      tone(ctx, out, midiHz(pluck[beat8]), at, stepDur * 0.7, 0.055, 'triangle', 0.003, 2600);
      if (beat8 % 2 === 0) tone(ctx, out, midiHz(root + (beat8 === 4 ? 7 : 0)), at, stepDur * 1.8, 0.16, 'sawtooth', 0.02, 300);
      if (beat8 === 0 || beat8 === 3 || beat8 === 4) kick(ctx, out, at, 0.45);
      if (beat8 % 2 === 1) hat(ctx, out, at, 0.055);
      break;
    }
    case 'calm': {
      const chord = CALM_CHORDS[p.step % 4];
      padChord(ctx, out, chord, at, stepDur * 1.1, 0.055, 'triangle', 0.9);
      if (p.step % 2 === 1) bell(ctx, out, midiHz(chord[2] + 12), at + stepDur * 0.25, 0.045);
      break;
    }
    case 'focus': {
      const bar = Math.floor(p.step / 16) % 4;
      const chord = FOCUS_CHORDS[bar];
      const note = chord[[0, 2, 1, 3, 2, 1, 3, 0][p.step % 8]] + 12 + (p.step % 16 >= 8 ? 0 : 0);
      tone(ctx, out, midiHz(note), at, stepDur * 1.6, 0.045, 'triangle', 0.004, 1800);
      if (p.step % 16 === 0) tone(ctx, out, midiHz(chord[0] - 12), at, stepDur * 16, 0.1, 'sine', 0.6);
      break;
    }
    case 'sleep': {
      const chord = SLEEP_CHORDS[Math.floor(p.step / 2) % 4];
      padChord(ctx, out, chord, at, stepDur * 2.1, 0.05, 'sine', 2.2);
      if (p.step % 2 === 0) tone(ctx, out, midiHz(chord[0] - 12), at, stepDur * 4, 0.09, 'sine', 1.5);
      break;
    }
  }
}

const PROC_STEP: Record<ProceduralKind, number> = { epic: 0.3, beast: 0.235, champion: 0.3, hustle: 0.19, calm: 3.2, focus: 0.1667, sleep: 3.6 };

function schedule(p: ProceduralCtx): void {
  if (p.ctx.state !== 'running') return;
  const horizon = p.ctx.currentTime + 0.35;
  let guard = 0;
  while (p.nextTime < horizon && guard++ < 64) {
    playStep(p, p.nextTime);
    p.nextTime += p.stepDur;
    p.step += 1;
  }
}

function startProcedural(kind: ProceduralKind): void {
  stopProcedural();
  stopTrack();
  const ctx = sharedAudioCtx();
  if (!ctx) {
    set({ error: 'Audio is not available on this device.', playing: false });
    return;
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  const master = ctx.createGain();
  master.gain.value = gainFor(state);
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -18;
  comp.ratio.value = 4;
  master.connect(comp).connect(ctx.destination);
  const out = ctx.createGain();
  out.gain.value = 1;
  out.connect(master);
  // Brown-noise air for focus, very low; none elsewhere.
  if (kind === 'focus' || kind === 'sleep') {
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer(ctx, 3, true);
    noise.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = kind === 'focus' ? 380 : 240;
    const g = ctx.createGain();
    g.gain.value = kind === 'focus' ? 0.035 : 0.02;
    noise.connect(f).connect(g).connect(master);
    noise.start();
    (master as GainNode & { __noise?: AudioBufferSourceNode }).__noise = noise;
  }
  const p: ProceduralCtx = { ctx, master, out, timer: 0, step: 0, nextTime: ctx.currentTime + 0.1, stepDur: PROC_STEP[kind], kind };
  p.timer = window.setInterval(() => schedule(p), 120);
  proc = p;
  schedule(p);
  set({ source: 'procedural', kind, trackId: undefined, trackName: undefined, scope: PROCEDURAL_META[kind].scope, playing: true, error: undefined });
}

function stopProcedural(): void {
  if (!proc) return;
  const p = proc;
  proc = null;
  window.clearInterval(p.timer);
  try {
    p.master.gain.setTargetAtTime(0.0001, p.ctx.currentTime, 0.08);
    const noise = (p.master as GainNode & { __noise?: AudioBufferSourceNode }).__noise;
    noise?.stop();
    window.setTimeout(() => p.ctx.close().catch(() => {}), 400);
  } catch {
    // Ignore
  }
}

function gainFor(s: MusicPlayerState): number {
  return s.ducked ? s.volume * 0.22 : s.volume;
}

function applyGain(): void {
  const g = gainFor(state);
  if (proc && proc.ctx.state === 'running') {
    proc.master.gain.setTargetAtTime(g, proc.ctx.currentTime, 0.15);
  }
  if (audioEl) audioEl.volume = g;
}

/** Called by the coach voice: lowers the music while speaking, restores when done. */
export function duckMusic(on: boolean): void {
  if (state.ducked === on) return;
  set({ ducked: on });
  applyGain();
}

// ---------------------------------------------------------------------------
// Public controls
// ---------------------------------------------------------------------------

/** Play an uploaded track with the rest of its scope as the queue. */
export async function playTrack(track: MusicTrack, queue?: MusicTrack[]): Promise<void> {
  stopProcedural();
  const q = queue && queue.length ? queue : [track];
  set({ queue: q, queueIndex: Math.max(0, q.findIndex((t) => t.id === track.id)) });
  await startTrack(track);
}

export function playProcedural(kind: ProceduralKind): void {
  startProcedural(kind);
}

/** Best match for a user/AI request like "play my workout track" or "play something calm". */
export function playByRequest(
  opts: { scope?: MusicScope; trackName?: string; procedural?: ProceduralKind },
  tracks: MusicTrack[] | undefined
): string {
  if (opts.procedural) {
    playProcedural(opts.procedural);
    return `Playing ${PROCEDURAL_META[opts.procedural].label}`;
  }
  const pool = opts.scope ? tracksForScope(tracks, opts.scope) : tracks || [];
  const needle = (opts.trackName || '').trim().toLowerCase();
  const match = needle ? pool.find((t) => t.name.toLowerCase().includes(needle) || (t.tags || []).some((tag) => needle.includes(tag))) : undefined;
  const chosen = match || pool[0];
  if (chosen) {
    void playTrack(chosen, pool);
    return `Playing "${chosen.name}"`;
  }
  const kind: ProceduralKind | undefined =
    opts.procedural || (needle.includes('beast') ? 'beast' : needle.includes('champion') || needle.includes('victory') ? 'champion' : needle.includes('hustle') || needle.includes('cardio') || needle.includes('hiit') ? 'hustle' : opts.scope === 'workout' ? 'epic' :  opts.scope === 'meditation' ? 'calm' : opts.scope === 'focus' ? 'focus' : opts.scope === 'sleep' ? 'sleep' : needle.includes('calm') ? 'calm' : needle.includes('epic') || needle.includes('hype') ? 'epic' : undefined);
  if (kind) {
    playProcedural(kind);
    return `No uploaded track for that scope yet — playing ${PROCEDURAL_META[kind].label} (procedural)`;
  }
  return 'No music found for that scope. Upload a track in Music or ask for epic / beast / champion / hustle / calm / focus / sleep.';
}

export function toggleMusic(): void {
  if (state.source === 'track' && audioEl) {
    if (audioEl.paused) {
      audioEl.play().catch(() => set({ playing: false }));
      set({ playing: true });
    } else {
      audioEl.pause();
      set({ playing: false });
    }
    return;
  }
  if (state.source === 'procedural') {
    if (state.playing) {
      if (proc) proc.master.gain.setTargetAtTime(0.0001, proc.ctx.currentTime, 0.05);
      set({ playing: false });
    } else {
      if (proc && proc.ctx.state === 'suspended') proc.ctx.resume().catch(() => {});
      applyGain();
      set({ playing: true });
    }
  }
}

export function stopMusic(): void {
  audioLoadToken++;
  stopProcedural();
  stopTrack();
  set({ source: 'none', playing: false, kind: undefined, trackId: undefined, trackName: undefined, error: undefined });
}

export function next(track: number | null = null): void {
  const q = state.queue;
  if (!q.length) return;
  const idx = track === null ? (state.queueIndex + 1) % q.length : track;
  set({ queueIndex: idx });
  void startTrack(q[idx]);
}

export function previous(): void {
  const q = state.queue;
  if (!q.length) return;
  const idx = (state.queueIndex - 1 + q.length) % q.length;
  set({ queueIndex: idx });
  void startTrack(q[idx]);
}

/** Pause procedural mixes whenever the page is hidden (timers are throttled → stutter, battery). */
export function installMusicVisibilityGuard(): () => void {
  const onVis = () => {
    if (!proc) return;
    if (document.visibilityState === 'hidden') {
      window.clearInterval(proc.timer);
      proc.timer = 0;
      proc.master.gain.setTargetAtTime(0.0001, proc.ctx.currentTime, 0.05);
    } else {
      if (!proc.timer) {
        proc.nextTime = proc.ctx.currentTime + 0.1;
        proc.timer = window.setInterval(() => schedule(proc as ProceduralCtx), 120);
      }
      if (state.playing) applyGain();
    }
  };
  document.addEventListener('visibilitychange', onVis);
  return () => document.removeEventListener('visibilitychange', onVis);
}

state = { ...state, volume: loadVolume() };
