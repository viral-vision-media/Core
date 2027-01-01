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

export type ProceduralKind = 'epic' | 'beast' | 'champion' | 'hustle' | 'cardio' | 'yoga' | 'calm' | 'motivation' | 'focus' | 'sleep';

export const PROCEDURAL_META: Record<ProceduralKind, { label: string; scope: MusicScope; blurb: string }> = {
  epic: { label: 'Epic Drive', scope: 'workout', blurb: 'Pulsing bass, kick and arpeggio — for hard sets.' },
  beast: { label: 'Beast Mode', scope: 'workout', blurb: 'Faster, heavier, all minor — for the last reps.' },
  champion: { label: 'Champion', scope: 'workout', blurb: 'Bright major fanfare — for PRs and finishers.' },
  hustle: { label: 'Hustle', scope: 'cardio', blurb: 'Quick plucked 16ths with offbeat hats — HIIT and intervals.' },
  // ---- v7 stations ----
  cardio: { label: 'Cardio Run', scope: 'cardio', blurb: 'A steady 128 BPM pulse that keeps your feet moving.' },
  yoga: { label: 'Slow Flow', scope: 'yoga', blurb: 'Warm 66 BPM pads and a soft plucked line — yoga, stretching, mobility.' },
  calm: { label: 'Calm Mind', scope: 'meditation', blurb: 'Slow major-7 pads and a distant bell.' },
  motivation: { label: 'Motivation', scope: 'general', blurb: 'An uplifting 104 BPM theme for chores, deep work and grey mornings — plays anywhere.' },
  focus: { label: 'Deep Focus', scope: 'focus', blurb: 'Soft 16th-note triangle arpeggio over brown noise.' },
  sleep: { label: 'Drift Off', scope: 'sleep', blurb: 'Very slow pads and a low drone for lights-out.' },
};

export const MUSIC_SCOPES: Array<{ id: MusicScope; label: string; hint: string }> = [
  { id: 'workout', label: 'Gym', hint: 'Gym music — shows only in the Gym / Workout studio' },
  { id: 'cardio', label: 'Cardio', hint: 'Cardio music — shows only during cardio, running and HIIT' },
  { id: 'yoga', label: 'Yoga', hint: 'Yoga music — shows only in yoga, breathing and stretching' },
  { id: 'meditation', label: 'Meditation', hint: 'Breathing & meditation only' },
  { id: 'focus', label: 'Focus', hint: 'Focus timer sessions' },
  { id: 'sleep', label: 'Sleep', hint: 'Wind-down & sleep soundscape page' },
  { id: 'general', label: 'Anywhere', hint: 'Every section' },
];

/** Music section for a page / activity, so each place only ever offers its own music. */
export function scopeForContext(ctx: string | undefined | null): MusicScope {
  const c = String(ctx || '').toLowerCase();
  if (/cardio|run|hiit|interval|burpee|jump|rope/.test(c)) return 'cardio';
  if (/yoga|stretch|mobility|breath|meditat|calm/.test(c)) return 'yoga';
  if (/gym|workout|strength|lift|push|pull|squat|set|rep/.test(c)) return 'workout';
  if (/focus|study|work|deep/.test(c)) return 'focus';
  if (/sleep|night|bed|wind/.test(c)) return 'sleep';
  return 'general';
}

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
  if (typeof window === 'undefined') return null; // tests / server-side rendering
  const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  try {
    return new AC();
  } catch {
    return null; // too many contexts, or audio blocked — the caller reports "Audio is not available"
  }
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
const YOGA_CHORDS = [
  [48, 55, 59, 62],
  [45, 52, 57, 60],
  [50, 57, 59, 64],
  [43, 50, 55, 59],
];
const MOTIVATION_CHORDS = [
  [48, 52, 55, 60],
  [55, 59, 62, 67],
  [57, 60, 64, 69],
  [53, 57, 60, 65],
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
    case 'cardio': {
      // Steady 128 BPM: kick on every beat, an uplifting plucked arpeggio, clap on 2 and 4.
      const bar = Math.floor(p.step / 8) % 4;
      const beat8 = p.step % 8;
      const root = EPIC_ROOTS[bar] + 12;
      const minor = bar === 3;
      const third = root + (minor ? 3 : 4);
      const arp = [root, third, root + 7, third + 12, root + 12, third + 12, root + 7, third];
      tone(ctx, out, midiHz(arp[beat8]), at, stepDur * 0.6, 0.06, 'triangle', 0.004, 2400);
      if (beat8 % 2 === 0) kick(ctx, out, at, 0.5);
      if (beat8 === 2 || beat8 === 6) hat(ctx, out, at, 0.07);
      if (beat8 === 0) {
        tone(ctx, out, midiHz(root - 12), at, stepDur * 4, 0.14, 'sawtooth', 0.02, 380);
        padChord(ctx, out, [root, third, root + 7], at, stepDur * 8, 0.025, 'sine', 0.25);
      }
      break;
    }
    case 'yoga': {
      // 66 BPM: long warm pads that breathe, a soft plucked line every other bar, air underneath.
      const chord = YOGA_CHORDS[Math.floor(p.step / 4) % 4];
      if (p.step % 4 === 0) padChord(ctx, out, chord, at, stepDur * 4.2, 0.05, 'sine', 1.4);
      if (p.step % 8 === 2 || p.step % 8 === 5) tone(ctx, out, midiHz(chord[(p.step >> 2) % 4] + 12), at + stepDur * 0.1, stepDur * 1.6, 0.035, 'triangle', 0.03, 1500);
      if (p.step % 8 === 6) tone(ctx, out, midiHz(chord[1] + 24), at + stepDur * 0.2, stepDur * 1.2, 0.02, 'sine', 0.05);
      break;
    }
    case 'motivation': {
      // 104 BPM in bright C major: an arpeggio that keeps climbing, a soft kick and a clap.
      const bar = Math.floor(p.step / 8) % 4;
      const beat8 = p.step % 8;
      const chord = MOTIVATION_CHORDS[bar];
      const arp = [0, 1, 2, 3, 2, 1, 3, 2];
      tone(ctx, out, midiHz(chord[arp[beat8]] + 12), at, stepDur * 0.85, 0.06, 'triangle', 0.005, 2000);
      if (beat8 === 0) padChord(ctx, out, chord, at, stepDur * 8, 0.035, 'sine', 0.2);
      if (beat8 % 2 === 0) kick(ctx, out, at, 0.32);
      if (beat8 === 2 || beat8 === 6) hat(ctx, out, at, 0.055);
      if (bar === 3 && beat8 === 7) tone(ctx, out, midiHz(chord[3] + 24), at, stepDur * 1.2, 0.05, 'sine', 0.01);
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

const PROC_STEP: Record<ProceduralKind, number> = { epic: 0.3, beast: 0.235, champion: 0.3, hustle: 0.19, cardio: 0.234, yoga: 0.909, calm: 3.2, motivation: 0.288, focus: 0.1667, sleep: 3.6 };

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
// v7 stings — short one-shot pieces for the moments between: a failure, a win, a level-up.
// They play on their own context so the voice ducking never touches them.
// ---------------------------------------------------------------------------

export type StingKind = 'failure' | 'victory' | 'levelup';

const STING_META: Record<StingKind, { label: string; seconds: number }> = {
  failure: { label: 'Reset', seconds: 6.5 },
  victory: { label: 'Victory', seconds: 4 },
  levelup: { label: 'Level up', seconds: 2 },
};

let stingCtx: AudioContext | null = null;

/**
 * Plays a short musical moment: `failure` when something was missed or a streak broke (a slow
 * falling minor motif that resolves — acknowledgement, not punishment), `victory` when a
 * challenge or a hard block was completed, `levelup` for a rank-up or a badge.
 */
export function playSting(kind: StingKind, volume = 0.55): void {
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    if (stingCtx && stingCtx.state === 'closed') stingCtx = null;
    const ctx = stingCtx || new AC();
    stingCtx = ctx;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const master = ctx.createGain();
    master.gain.value = Math.max(0, Math.min(1, volume));
    master.connect(ctx.destination);
    const t = ctx.currentTime + 0.03;
    const notes = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
    if (kind === 'failure') {
      // A minor descent (A → F → D → low A) over a dark pad, ending on a quiet, resolved fifth.
      const seq = [69, 65, 62, 57];
      seq.forEach((m, i) => {
        tone(ctx, master, notes(m), t + i * 0.42, 0.9, 0.09, 'triangle', 0.02, 1200);
        tone(ctx, master, notes(m - 12), t + i * 0.42, 1.1, 0.05, 'sine', 0.02);
      });
      padChord(ctx, master, [45, 48, 52], t + 1.6, 4.6, 0.045, 'sine', 1.2);
      kick(ctx, master, t + 0.02, 0.22);
    } else if (kind === 'victory') {
      const seq = [60, 64, 67, 72];
      seq.forEach((m, i) => {
        tone(ctx, master, notes(m), t + i * 0.16, 0.5, 0.09, 'square', 0.005, 2600);
        tone(ctx, master, notes(m - 12), t + i * 0.16, 0.5, 0.05, 'sawtooth', 0.01, 900);
      });
      padChord(ctx, master, [60, 64, 67, 72], t + 0.66, 2.8, 0.06, 'triangle', 0.05);
      kick(ctx, master, t + 0.64, 0.5);
      kick(ctx, master, t + 0.96, 0.3);
    } else {
      [72, 76, 79, 84].forEach((m, i) => tone(ctx, master, notes(m), t + i * 0.07, 0.35, 0.06, 'sine', 0.004));
      bell(ctx, master, notes(84), t + 0.28, 0.05);
    }
    window.setTimeout(() => {
      try {
        master.disconnect();
      } catch {
        // Ignore
      }
    }, STING_META[kind].seconds * 1000 + 600);
  } catch {
    // Audio blocked — the moment simply has no music.
  }
}

/** Human label of a sting (for logs and the action feed). */
export function stingLabel(kind: StingKind): string {
  return STING_META[kind]?.label || kind;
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
  const kind: ProceduralKind | undefined = opts.procedural || stationForMood(needle, opts.scope);
  if (kind) {
    playProcedural(kind);
    return `No uploaded track for that scope yet — playing ${PROCEDURAL_META[kind].label} (procedural)`;
  }
  return 'No music found for that scope. Upload a track in Music or ask for a station: epic, beast, champion (gym), hustle, cardio (cardio), yoga, calm (yoga / meditation), motivation, focus, sleep.';
}

/** The station that matches what the user said ("something calm", "cardio", "yoga music") and where they are. */
export function stationForMood(needle: string, scope?: MusicScope): ProceduralKind | undefined {
  const n = (needle || '').toLowerCase();
  if (PROCEDURAL_META[n as ProceduralKind]) return n as ProceduralKind;
  if (/beast|heavy|hard/.test(n)) return 'beast';
  if (/champion|victory|win|pr|record/.test(n)) return 'champion';
  if (/hustle|hiit|interval|sprint/.test(n)) return 'hustle';
  if (/cardio|run|running|jog|endurance/.test(n)) return 'cardio';
  if (/yoga|flow|stretch|mobility/.test(n)) return 'yoga';
  if (/motivat|inspir|hype|pump|energy|drive/.test(n)) return 'motivation';
  if (/calm|relax|peace|meditat|breath/.test(n)) return 'calm';
  if (/sleep|drift|night|wind/.test(n)) return 'sleep';
  if (/focus|study|deep|work/.test(n)) return 'focus';
  if (/epic/.test(n)) return 'epic';
  return scope === 'workout' ? 'epic' : scope === 'cardio' ? 'cardio' : scope === 'yoga' ? 'yoga' : scope === 'meditation' ? 'calm' : scope === 'focus' ? 'focus' : scope === 'sleep' ? 'sleep' : undefined;
}

/**
 * v7 `search_music`: finds the best match for "play something for legs day", "the lofi one",
 * "cardio" — an uploaded track by name or tag first, otherwise the station that fits the words.
 * Returns what to play and a human label; never plays by itself.
 */
export function searchMusic(query: string, tracks: MusicTrack[] | undefined, scope?: MusicScope): { opts: { scope?: MusicScope; trackName?: string; procedural?: ProceduralKind }; label: string } | null {
  const needle = (query || '').trim().toLowerCase();
  if (!needle) return null;
  const pool = scope ? tracksForScope(tracks, scope) : tracks || [];
  const byName = pool.find((t) => t.name.toLowerCase().includes(needle));
  if (byName) return { opts: { scope: byName.scope, trackName: byName.name }, label: `"${byName.name}"` };
  const byTag = pool.find((t) => (t.tags || []).some((tag) => needle.includes(tag.toLowerCase()) || tag.toLowerCase().includes(needle)));
  if (byTag) return { opts: { scope: byTag.scope, trackName: byTag.name }, label: `"${byTag.name}" (${(byTag.tags || []).join(', ')})` };
  const station = stationForMood(needle, scope);
  if (station) return { opts: { procedural: station }, label: PROCEDURAL_META[station].label };
  return null;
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
