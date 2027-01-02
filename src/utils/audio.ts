import { aiRequest } from '../services/ai';
import { DEFAULT_VOICE_ID, isCoachVoice, isSpeechifyVoice, voiceById } from '../services/voices';
import type { SpeechUnit, TimedWord } from './voiceText';
import { countWords, evenWordTimings, pauseAfterUnit, splitSpeechUnits, wordIndexAt } from './voiceText';
import { cacheGet, cachePut, clipCacheKey } from './ttsCache';
import { realNowMs } from './clock';
import { duckMusic } from './music';
import { ScriptSection, TTSEngine, UserSettings, VoiceName } from '../types/core';

/**
 * v6: re-exported from the voice module. `duckMusic(on)` lives in music.ts — it is idempotent (a
 * no-op when the ducking state is already `on`) and restores the exact previous gain, because the
 * played gain is always derived from the untouched `volume` (`ducked ? volume * 0.22 : volume`).
 */
export { duckMusic };

// ---------------------------------------------------------------------------
// v5.3: central registry of every sound the APP itself is playing (coach voice, rep counts,
// script narration). Voice Talk consults it so the microphone never listens to our own voice —
// the echo that used to make the conversation collapse ("it thinks I always talk").
// ---------------------------------------------------------------------------
let appAudioPlays = 0;
let appAudioEndedAt = 0;

/** Must wrap every playback the app starts. Call the returned release exactly once. */
export function beginAppPlayback(): () => void {
  appAudioPlays++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    appAudioPlays = Math.max(0, appAudioPlays - 1);
    appAudioEndedAt = realNowMs();
  };
}

/** True while the coach (or any app audio) is speaking. */
export function isAppAudioPlaying(): boolean {
  return appAudioPlays > 0;
}

/** When the last app sound finished (ms timestamp; 0 when never). */
export function appAudioEndedAtMs(): number {
  return appAudioEndedAt;
}

/**
 * True when it is safe to open the microphone: nothing of ours is playing and the last sound has
 * been over for at least `settleMs` (the tail of "…good." must not be heard as the user talking).
 */
export function micSafeToOpen(settleMs = 450): boolean {
  return appAudioPlays === 0 && realNowMs() - appAudioEndedAt > settleMs;
}

// ---------------------------------------------------------------------------
// v7 voice arbiter — exactly ONE voice at a time
//
// Before v7 every voice path (cloud clips, the device voice, the rep counter, Gemini Live,
// reminders, cues) managed itself, so two of them could easily talk at once: a reminder over a
// coach reply, the rep counter over a coach line, the app's text-to-speech over the Live voice,
// three reminders cutting each other off. The arbiter gives every line a priority and decides
// here — once — what happens when something else is already speaking:
//
//   reply    the coach answering the user          → always takes over (as before)
//   announce reminders, warnings, pop-up scripts   → wait in a queue, spoken one after another
//   cue      short flavour lines (breathing, reps)  → play only when the voice is free; a cue
//                                                    replaces an older cue, never a reply
//
// And while a Gemini Live session is open the Live model owns the voice: nothing is played on top
// of it. Cues are skipped, everything else is handed to the model to say itself.
// ---------------------------------------------------------------------------

export type SpeechPriority = 'reply' | 'announce' | 'cue';

/** The Gemini Live session, as the coach provider sees it. */
export interface LiveVoiceGate {
  /** True while a Live session is open or being opened (the user asked for it). */
  active(): boolean;
  /** Hand a line to the live model so IT says it, in its own voice. */
  say(text: string): void;
}

let liveGate: LiveVoiceGate | null = null;

/** Registered by the coach provider; `null` when the provider unmounts. */
export function setLiveVoiceGate(gate: LiveVoiceGate | null): void {
  liveGate = gate;
}

/** True while a Gemini Live session owns the voice. */
export function liveVoiceActive(): boolean {
  try {
    return Boolean(liveGate?.active());
  } catch {
    return false;
  }
}

interface QueuedLine {
  text: string;
  settings: Partial<UserSettings>;
  style: string;
  opts: SpeakOptions;
  at: number;
}

const announceQueue: QueuedLine[] = [];
const ANNOUNCE_QUEUE_MAX = 4;
/** A reminder line nobody heard within this window is stale — it is dropped instead of spoken late. */
const ANNOUNCE_MAX_AGE_MS = 90_000;
/** A line that has owned the voice this long without finishing is treated as stuck. */
const SPEECH_STUCK_MS = 90_000;

let currentSpeech: { priority: SpeechPriority; token: number; at: number } | null = null;
let speechToken = 0;
let countRelease: (() => void) | null = null;

export function speechPriorityOf(opts: SpeakOptions): SpeechPriority {
  return opts.priority || (opts.isCue ? 'cue' : 'reply');
}

/** What owns the voice right now (null when it is free). */
export function currentSpeechPriority(): SpeechPriority | null {
  return currentSpeech?.priority ?? null;
}

/** Number of announce lines waiting for their turn. */
export function queuedAnnounceCount(): number {
  return announceQueue.length;
}

function enqueueAnnounce(line: QueuedLine): void {
  // The same line twice in a row (two reminders with one cached sentence) is said once.
  if (announceQueue.some((q) => q.text === line.text) || line.text === lastAnnounceText) {
    line.opts.onEnd?.();
    return;
  }
  while (announceQueue.length >= ANNOUNCE_QUEUE_MAX) {
    const dropped = announceQueue.shift();
    dropped?.opts.onEnd?.();
  }
  announceQueue.push(line);
}

let lastAnnounceText = '';

function dropQueuedLines(): void {
  const dropped = announceQueue.splice(0, announceQueue.length);
  dropped.forEach((q) => q.opts.onEnd?.());
}

function drainAnnounceQueue(): void {
  if (currentSpeech || !announceQueue.length) return;
  if (liveVoiceActive()) {
    dropQueuedLines();
    return;
  }
  const next = announceQueue.shift();
  if (!next) return;
  if (realNowMs() - next.at > ANNOUNCE_MAX_AGE_MS) {
    next.opts.onEnd?.();
    drainAnnounceQueue();
    return;
  }
  void speakCoachSpeech(next.text, next.settings, next.style, next.opts);
}

/** Forgets every announce line still waiting (nothing of it is spoken later). */
export function clearSpeechQueue(): void {
  dropQueuedLines();
}

const lineStartListeners = new Set<(text: string) => void>();

/**
 * v7: fires with the exact text of every line the moment it really starts (not when it was
 * requested). The coach provider uses it for the echo guard: a reminder that waited in the queue
 * must be known as "our own voice" when it is finally spoken, not when it was queued.
 */
export function onSpokenLineStart(listener: (text: string) => void): () => void {
  lineStartListeners.add(listener);
  return () => {
    lineStartListeners.delete(listener);
  };
}

function notifyLineStart(text: string): void {
  lineStartListeners.forEach((fn) => {
    try {
      fn(text);
    } catch {
      // A listener must never break the voice.
    }
  });
}

/**
 * The user stopped the voice (or a Live session is starting): stop what plays AND forget the
 * lines still waiting — otherwise the next reminder would start the moment they press stop.
 */
export function stopAllSpeech(): void {
  dropQueuedLines();
  stopActiveSpeech();
}

let sharedCtx: AudioContext | null = null;

function getSharedAudioCtx(): AudioContext | null {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedCtx || sharedCtx.state === 'closed') {
      sharedCtx = new AudioCtx();
    }
    if (sharedCtx.state === 'suspended') {
      sharedCtx.resume().catch(() => {});
    }
    return sharedCtx;
  } catch {
    return null;
  }
}

// Unlock Web Audio cleanly on first user interaction so alarms & pours play reliably on mobile
export function unlockAudio() {
  getSharedAudioCtx();
}

export function playTone(freq = 528, duration = 0.25, volume = 0.07) {
  try {
    const ctx = getSharedAudioCtx();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    gain.gain.setValueAtTime(volume, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + duration);
  } catch {
    // Ignore when blocked or unsupported
  }
}

// Crisp tactile studio metronome tick for fast workout reps
export function playRepTick(accent = false) {
  try {
    const ctx = getSharedAudioCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(accent ? 880 : 620, now);
    osc.frequency.exponentialRampToValueAtTime(accent ? 440 : 300, now + 0.055);
    gain.gain.setValueAtTime(accent ? 0.11 : 0.065, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.065);
  } catch {
    // Ignore
  }
}

// Realistic layered water pour + bubbling droplets + glass splash SFX
export function playWaterPourSfx(amountMl = 250) {
  try {
    const ctx = getSharedAudioCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const pourDur = amountMl >= 500 ? 0.85 : 0.58;

    const bufLen = Math.floor(ctx.sampleRate * pourDur);
    const buf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufLen; i++) {
      data[i] = (Math.random() * 2 - 1) * 0.6;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buf;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 2.4;
    filter.frequency.setValueAtTime(420, now);
    filter.frequency.exponentialRampToValueAtTime(1450, now + pourDur * 0.82);

    const streamGain = ctx.createGain();
    streamGain.gain.setValueAtTime(0.001, now);
    streamGain.gain.linearRampToValueAtTime(0.14, now + 0.08);
    streamGain.gain.exponentialRampToValueAtTime(0.001, now + pourDur);

    noise.connect(filter);
    filter.connect(streamGain);
    streamGain.connect(ctx.destination);
    noise.start(now);
    noise.stop(now + pourDur);

    const dropTimes = [0.06, 0.22, 0.39, amountMl >= 500 ? 0.58 : 0.48];
    dropTimes.forEach((offset, idx) => {
      const t = now + offset;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      const baseFreq = 520 + idx * 145;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(baseFreq * 0.65, t);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.38, t + 0.075);

      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.09, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);

      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.11);
    });
  } catch {
    playTone(620, 0.16, 0.04);
  }
}

export function playReminderChime() {
  playTone(523.25, 0.28, 0.075);
  window.setTimeout(() => playTone(659.25, 0.42, 0.065), 160);
}

export function playHourlyChime() {
  playTone(440, 0.35, 0.045);
  window.setTimeout(() => playTone(554.37, 0.55, 0.04), 220);
}

export function playBatteryAlertTone() {
  playTone(392, 0.2, 0.06);
  window.setTimeout(() => playTone(311.13, 0.32, 0.06), 210);
}

// Unstoppable Boosted Alarm Engine — uses Web Audio GainNode (up to 2.8x) + DynamicsCompressorNode maximizer
// so uploaded songs & alarm tones sound punchier and louder than default phone playback without clipping
let alarmIntervalId: number | null = null;
let alarmStartedAt = 0;
let alarmAudioEl: HTMLAudioElement | null = null;
let alarmAudioCtx: AudioContext | null = null;
let alarmAudioSource: MediaElementAudioSourceNode | null = null;
let alarmBufferSource: AudioBufferSourceNode | null = null;

export function startAlarmSound(customAudioDataUrl?: string, boostGain = 2.4) {
  stopAlarmSound();
  unlockAudio();
  alarmStartedAt = realNowMs();
  const safeBoost = Math.max(1, Math.min(2.8, boostGain || 2.4));

  if (customAudioDataUrl) {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

      const audio = new Audio(customAudioDataUrl);
      audio.loop = true;
      audio.volume = 1;
      alarmAudioEl = audio;

      if (AudioCtx) {
        const ctx = new AudioCtx();
        alarmAudioCtx = ctx;
        if (ctx.state === 'suspended') {
          ctx.resume().catch(() => {});
        }
        const source = ctx.createMediaElementSource(audio);
        alarmAudioSource = source;

        const gainNode = ctx.createGain();
        gainNode.gain.setValueAtTime(safeBoost, ctx.currentTime);

        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.setValueAtTime(-16, ctx.currentTime);
        compressor.knee.setValueAtTime(8, ctx.currentTime);
        compressor.ratio.setValueAtTime(12, ctx.currentTime);
        compressor.attack.setValueAtTime(0.002, ctx.currentTime);
        compressor.release.setValueAtTime(0.14, ctx.currentTime);

        source.connect(gainNode);
        gainNode.connect(compressor);
        compressor.connect(ctx.destination);
      }

      audio.play().catch(() => {
        // If custom track fails to autoplay, fall back immediately to boosted oscillator siren
        playSynthAlarmLoop(safeBoost);
      });
      return;
    } catch {
      // Fallback below
    }
  }

  playSynthAlarmLoop(safeBoost);
}

function playSynthAlarmLoop(boostMultiplier = 2.4) {
  const playBoostedBeep = (freq: number, dur: number, baseVol: number) => {
    try {
      const ctx = getSharedAudioCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.setValueAtTime(-14, now);
      comp.ratio.setValueAtTime(12, now);

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now);
      const effectiveVol = Math.min(0.95, baseVol * boostMultiplier);
      gain.gain.setValueAtTime(effectiveVol, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      osc.connect(gain);
      gain.connect(comp);
      comp.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + dur);
    } catch {
      playTone(freq, dur, 0.25);
    }
  };

  const ring = () => {
    const elapsedMin = (realNowMs() - alarmStartedAt) / 60000;
    const baseVol = Math.min(0.38, 0.24 + elapsedMin * 0.025);
    playBoostedBeep(587.33, 0.24, baseVol);
    window.setTimeout(() => playBoostedBeep(783.99, 0.24, baseVol), 190);
    window.setTimeout(() => playBoostedBeep(1046.5, 0.36, baseVol), 380);
    window.setTimeout(() => playBoostedBeep(1174.66, 0.28, baseVol * 0.92), 620);
    if (elapsedMin >= 0.5) {
      window.setTimeout(() => playBoostedBeep(880, 0.22, baseVol), 940);
      window.setTimeout(() => playBoostedBeep(1318.5, 0.34, baseVol), 1150);
    }
  };
  ring();
  alarmIntervalId = window.setInterval(ring, 1750);
}

export function stopAlarmSound() {
  if (alarmIntervalId !== null) {
    window.clearInterval(alarmIntervalId);
    alarmIntervalId = null;
  }
  if (alarmBufferSource) {
    try {
      alarmBufferSource.stop();
      alarmBufferSource.disconnect();
    } catch {
      // Ignore
    }
    alarmBufferSource = null;
  }
  if (alarmAudioSource) {
    try {
      alarmAudioSource.disconnect();
    } catch {
      // Ignore
    }
    alarmAudioSource = null;
  }
  if (alarmAudioEl) {
    try {
      alarmAudioEl.pause();
      alarmAudioEl.currentTime = 0;
    } catch {
      // Ignore
    }
    alarmAudioEl = null;
  }
  if (alarmAudioCtx) {
    alarmAudioCtx.close().catch(() => {});
    alarmAudioCtx = null;
  }
}

// ---------------------------------------------------------------------------
// Offline Web Audio Ambient Soundscapes — sleep, focus, calm (no audio files, no network)
//   v5.2: rain · ocean · brown noise · night drone
//   v5.5 "work sounds": fireplace, forest, café, summer night, city, 40 Hz deep-work pulse
// ---------------------------------------------------------------------------

export type AmbientSoundId =
  | 'none'
  | 'rain'
  | 'ocean'
  | 'brown'
  | 'drone'
  // ---- v5.5 ----
  | 'fire'
  | 'forest'
  | 'cafe'
  | 'night'
  | 'city'
  | 'gamma';

export interface AmbientSoundDef {
  id: Exclude<AmbientSoundId, 'none'>;
  label: string;
  desc: string;
  /** 'sleep' for wind-down, 'focus' for work, 'calm' for both. */
  mood: 'sleep' | 'focus' | 'calm';
}

/** Every soundscape, in the order the pickers show them. */
export const AMBIENT_SOUNDS: AmbientSoundDef[] = [
  { id: 'rain', label: 'Soft Rain', desc: 'Gentle steady rainfall', mood: 'calm' },
  { id: 'ocean', label: 'Ocean Waves', desc: 'Slow tidal swell', mood: 'sleep' },
  { id: 'brown', label: 'Brown Noise', desc: 'Deep warm focus blanket', mood: 'focus' },
  { id: 'drone', label: 'Night Drone', desc: '108 Hz calm meditation tone', mood: 'calm' },
  { id: 'fire', label: 'Fireplace', desc: 'Crackling logs, warm room', mood: 'calm' },
  { id: 'forest', label: 'Forest', desc: 'Birds, leaves and a light wind', mood: 'calm' },
  { id: 'cafe', label: 'Café', desc: 'Distant murmur, cups, quiet hiss', mood: 'focus' },
  { id: 'night', label: 'Summer Night', desc: 'Crickets and a soft breeze', mood: 'sleep' },
  { id: 'city', label: 'City Traffic', desc: 'A distant hum of the street', mood: 'focus' },
  { id: 'gamma', label: 'Deep Work Pulse', desc: '40 Hz focus rhythm over a soft pad', mood: 'focus' },
];

let ambientCtx: AudioContext | null = null;
let ambientNodes: AudioNode[] = [];
let ambientGain: GainNode | null = null;
let ambientTimers: number[] = [];
let ambientSource: AudioNode | null = null;

export function setAmbientVolume(volume: number) {
  if (ambientGain && ambientCtx) {
    ambientGain.gain.setTargetAtTime(
      Math.max(0, Math.min(1, volume)) * 0.28,
      ambientCtx.currentTime,
      0.15
    );
  }
}

export function stopAmbientSound() {
  for (const n of ambientNodes) {
    try {
      if ('stop' in n && typeof (n as OscillatorNode).stop === 'function') {
        (n as OscillatorNode).stop();
      }
      n.disconnect();
    } catch {
      // Ignore already stopped
    }
  }
  ambientNodes = [];
  ambientTimers.forEach((id) => {
    window.clearTimeout(id);
    window.clearInterval(id);
  });
  ambientTimers = [];
  ambientSource = null;
  ambientGain = null;
  if (ambientCtx) {
    ambientCtx.close().catch(() => {});
    ambientCtx = null;
  }
}

/** Schedules `fn` between minMs and maxMs from now, repeating until the soundscape stops. */
function every(minMs: number, maxMs: number, fn: () => void): void {
  const loop = () => {
    if (!ambientCtx) return;
    fn();
    ambientTimers.push(window.setTimeout(loop, minMs + Math.random() * (maxMs - minMs)));
  };
  ambientTimers.push(window.setTimeout(loop, minMs + Math.random() * (maxMs - minMs)));
}

/** Brown noise sample buffer (3 s) shared by the rumble-type soundscapes. */
function brownBuffer(ctx: AudioContext, seconds = 3, depth = 0.02): AudioBuffer {
  const bufferSize = ctx.sampleRate * seconds;
  const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
  const output = buffer.getChannelData(0);
  let lastOut = 0;
  for (let i = 0; i < bufferSize; i++) {
    const white = Math.random() * 2 - 1;
    output[i] = (lastOut + depth * white) / (1 + depth);
    lastOut = output[i];
    output[i] *= 3.2;
  }
  return buffer;
}

function loopingSource(ctx: AudioContext, buffer: AudioBuffer): AudioBufferSourceNode {
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.loop = true;
  src.start();
  ambientNodes.push(src);
  ambientSource = src;
  return src;
}

function lfoTo(ctx: AudioContext, target: AudioParam, rateHz: number, depth: number): void {
  const lfo = ctx.createOscillator();
  const gain = ctx.createGain();
  lfo.frequency.value = rateHz;
  gain.gain.value = depth;
  lfo.connect(gain);
  gain.connect(target);
  lfo.start();
  ambientNodes.push(lfo, gain);
}

/** A short chirp / clink / crackle. */
function blip(ctx: AudioContext, out: AudioNode, freq: number, at: number, dur: number, peak: number, glide?: number): void {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq, at);
  if (glide) osc.frequency.exponentialRampToValueAtTime(glide, at + dur);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.linearRampToValueAtTime(peak, at + dur * 0.2);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  osc.connect(g).connect(out);
  osc.start(at);
  osc.stop(at + dur + 0.05);
}

function pop(ctx: AudioContext, out: AudioNode, at: number, hz: number, dur: number, peak: number): void {
  const src = ctx.createBufferSource();
  const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) {
    const env = Math.exp((-6 * i) / data.length);
    data[i] = (Math.random() * 2 - 1) * env;
  }
  src.buffer = buf;
  const filt = ctx.createBiquadFilter();
  filt.type = 'bandpass';
  filt.frequency.value = hz;
  filt.Q.value = 1.2;
  const g = ctx.createGain();
  g.gain.value = peak;
  src.connect(filt).connect(g).connect(out);
  src.start(at);
  src.stop(at + dur + 0.02);
}

export function startAmbientSound(type: AmbientSoundId, volume = 0.55) {
  stopAmbientSound();
  if (type === 'none') return;

  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    ambientCtx = ctx;
    const master = ctx.createGain();
    master.gain.value = Math.max(0, Math.min(1, volume)) * 0.28;
    master.connect(ctx.destination);
    ambientGain = master;
    ambientNodes.push(master);

    // ---- v5.5 soundscapes ----
    if (type === 'fire') {
      // Low roar + random crackles baked into the loop and extra live pops.
      const src = loopingSource(ctx, brownBuffer(ctx, 4, 0.035));
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 420;
      src.connect(lp).connect(master);
      lfoTo(ctx, master.gain, 0.17, 0.02);
      every(90, 520, () => {
        if (!ambientCtx) return;
        const at = ctx.currentTime + 0.01;
        pop(ctx, master, at, 1800 + Math.random() * 2200, 0.05 + Math.random() * 0.06, 0.05 + Math.random() * 0.09);
        if (Math.random() < 0.18) pop(ctx, master, at + 0.06, 900, 0.09, 0.05);
      });
      return;
    }
    if (type === 'forest') {
      // Wind in the leaves + bird calls.
      const src = loopingSource(ctx, brownBuffer(ctx, 5, 0.05));
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 600;
      bp.Q.value = 0.6;
      src.connect(bp).connect(master);
      lfoTo(ctx, bp.frequency, 0.09, 260);
      lfoTo(ctx, master.gain, 0.05, 0.015);
      every(700, 2600, () => {
        if (!ambientCtx) return;
        const base = 2200 + Math.random() * 1500;
        const notes = 2 + Math.floor(Math.random() * 3);
        let at = ctx.currentTime + 0.02;
        for (let i = 0; i < notes; i++) {
          blip(ctx, master, base * (0.9 + Math.random() * 0.3), at, 0.08 + Math.random() * 0.1, 0.022, base * (1.1 + Math.random() * 0.4));
          at += 0.13 + Math.random() * 0.12;
        }
      });
      return;
    }
    if (type === 'cafe') {
      // Murmur, a hiss of the machine, cups.
      const src = loopingSource(ctx, brownBuffer(ctx, 5, 0.045));
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 520;
      bp.Q.value = 0.9;
      src.connect(bp).connect(master);
      lfoTo(ctx, master.gain, 0.4, 0.025);
      lfoTo(ctx, bp.frequency, 0.13, 180);
      const white = ctx.createBufferSource();
      white.buffer = (() => {
        const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
        const d = buf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        return buf;
      })();
      white.loop = true;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 5000;
      const hissGain = ctx.createGain();
      hissGain.gain.value = 0.012;
      white.connect(hp).connect(hissGain).connect(master);
      white.start();
      ambientNodes.push(white, hp, hissGain);
      every(2500, 9000, () => {
        if (!ambientCtx) return;
        const at = ctx.currentTime + 0.02;
        blip(ctx, master, 2400 + Math.random() * 900, at, 0.09, 0.02, 2600 + Math.random() * 600);
        if (Math.random() < 0.4) blip(ctx, master, 1800 + Math.random() * 700, at + 0.12, 0.07, 0.012);
      });
      return;
    }
    if (type === 'night') {
      // Crickets: pulsed high sine bursts, a faint breeze underneath.
      const src = loopingSource(ctx, brownBuffer(ctx, 5, 0.04));
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 300;
      src.connect(lp).connect(master);
      lfoTo(ctx, master.gain, 0.07, 0.02);
      const cricket = () => {
        if (!ambientCtx) return;
        const osc = ctx.createOscillator();
        osc.frequency.value = 4300 + Math.random() * 300;
        const g = ctx.createGain();
        g.gain.value = 0;
        osc.connect(g).connect(master);
        osc.start();
        let at = ctx.currentTime + 0.02;
        for (let i = 0; i < 3; i++) {
          g.gain.setValueAtTime(0, at);
          g.gain.linearRampToValueAtTime(0.018, at + 0.012);
          g.gain.linearRampToValueAtTime(0, at + 0.03);
          at += 0.05;
        }
        osc.stop(at + 0.05);
      };
      every(700, 1900, cricket);
      every(1100, 2300, () => {
        if (!ambientCtx) return;
        window.setTimeout(cricket, 180 + Math.random() * 200);
      });
      return;
    }
    if (type === 'city') {
      // Traffic rumble with the occasional passing car and a far-away horn.
      const src = loopingSource(ctx, brownBuffer(ctx, 5, 0.03));
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 260;
      src.connect(lp).connect(master);
      lfoTo(ctx, master.gain, 0.11, 0.03);
      every(4000, 11000, () => {
        if (!ambientCtx) return;
        const at = ctx.currentTime + 0.02;
        const n = ctx.createBufferSource();
        n.buffer = brownBuffer(ctx, 3, 0.05);
        const f = ctx.createBiquadFilter();
        f.type = 'bandpass';
        f.Q.value = 0.8;
        f.frequency.setValueAtTime(300, at);
        f.frequency.exponentialRampToValueAtTime(900, at + 1.4);
        f.frequency.exponentialRampToValueAtTime(260, at + 2.8);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, at);
        g.gain.linearRampToValueAtTime(0.06, at + 1.2);
        g.gain.exponentialRampToValueAtTime(0.0001, at + 2.9);
        n.connect(f).connect(g).connect(master);
        n.start(at);
        n.stop(at + 3);
      });
      every(14000, 32000, () => {
        if (!ambientCtx) return;
        blip(ctx, master, 330, ctx.currentTime + 0.02, 0.5, 0.012, 300);
      });
      return;
    }
    if (type === 'gamma') {
      // 40 Hz rhythm on a 200 Hz tone over a soft pad — the deep-work pulse.
      const carrier = ctx.createOscillator();
      carrier.frequency.value = 200;
      const pulse = ctx.createGain();
      pulse.gain.value = 0;
      carrier.connect(pulse).connect(master);
      carrier.start();
      ambientNodes.push(carrier, pulse);
      lfoTo(ctx, pulse.gain, 40, 0.045);
      [110, 165].forEach((f, i) => {
        const pad = ctx.createOscillator();
        pad.type = i === 0 ? 'sine' : 'triangle';
        pad.frequency.value = f;
        const g = ctx.createGain();
        g.gain.value = i === 0 ? 0.045 : 0.018;
        pad.connect(g).connect(master);
        pad.start();
        ambientNodes.push(pad, g);
      });
      lfoTo(ctx, master.gain, 0.08, 0.02);
      return;
    }

    // ---- v5.2 soundscapes ----
    if (type === 'drone') {
      const freqs = [108, 162, 216];
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.frequency.value = 0.08;
      lfoGain.gain.value = 0.08;
      lfo.connect(lfoGain);
      lfo.start();
      ambientNodes.push(lfo, lfoGain);

      freqs.forEach((f, idx) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = idx === 0 ? 'sine' : 'triangle';
        osc.frequency.value = f;
        g.gain.value = idx === 0 ? 0.35 : 0.12;
        osc.connect(g);
        g.connect(master);
        lfoGain.connect(g.gain);
        osc.start();
        ambientNodes.push(osc, g);
      });
      return;
    }

    const bufferSize = ctx.sampleRate * 3;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const output = buffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      if (type === 'brown' || type === 'ocean') {
        output[i] = (lastOut + 0.02 * white) / 1.02;
        lastOut = output[i];
        output[i] *= 3.2;
      } else {
        output[i] = white * 0.45;
      }
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;

    const filter = ctx.createBiquadFilter();
    if (type === 'rain') {
      filter.type = 'bandpass';
      filter.frequency.value = 1100;
      filter.Q.value = 0.55;
    } else if (type === 'ocean') {
      filter.type = 'lowpass';
      filter.frequency.value = 380;
      const waveLfo = ctx.createOscillator();
      const waveDepth = ctx.createGain();
      waveLfo.frequency.value = 0.12;
      waveDepth.gain.value = 260;
      waveLfo.connect(waveDepth);
      waveDepth.connect(filter.frequency);
      waveLfo.start();
      ambientNodes.push(waveLfo, waveDepth);
    } else {
      filter.type = 'lowpass';
      filter.frequency.value = 260;
    }

    noise.connect(filter);
    filter.connect(master);
    noise.start();
    ambientNodes.push(noise, filter);
    ambientSource = noise;
  } catch {
    stopAmbientSound();
  }
}

// =========================================================================
// Voice engine — on-device TTS + cloud TTS through the AI router
//   • local:   phone voices (male voices ranked first), chunked sentences so Android
//              never stalls on long text, rate / pitch / volume settings, music ducking
//   • cloud:   `/api/voice/speak` → routed to the best TTS profile (Speechify neural voice —
//              two built-in keys — then Gemini, Groq PlayAI, OpenAI…) with automatic rotation
//   • v5.4:    sentence pipelining (first sentence speaks in ~0.6 s while the rest synthesizes),
//              persistent clip cache (IndexedDB), word-level captions, pace, prefetch, and playback
//              promises that settle when the voice is interrupted
// =========================================================================

export interface LocalVoiceOption {
  voiceURI: string;
  name: string;
  lang: string;
  localService: boolean;
  score: number;
  label: string;
}

const KNOWN_MALE_PATTERNS = [
  'iom-local', // Google Android Neural Male US (offline compact)
  'tpd-local', // Google Android Deep Male US
  'gbd-local', // Google Android UK Male
  'rjs-local', // Google Android UK Rich Male
  'google uk english male',
  'microsoft guy',
  'microsoft ryan',
  'microsoft mark',
  'microsoft david',
  'microsoft george',
  'microsoft prabhat',
  'daniel',
  'aaron',
  'arthur',
  'alex',
  'fred',
  'rishi',
  'oliver',
  'thomas',
  'james',
  'male',
];

const KNOWN_FEMALE_PATTERNS = [
  'female',
  'samantha',
  'victoria',
  'karen',
  'moira',
  'tessa',
  'veena',
  'zira',
  'susan',
  'hazel',
  'libby',
  'sonia',
  'aria',
  'jenny',
  'iob-local',
  'iol-local',
  'tpf-local',
  'sfg-local',
  'gba-local',
  'gbc-local',
];

const DEFAULT_COACH_STYLE = 'Deep, calm, authoritative, grounded male Stoic mentor voice';

let activeAudio: HTMLAudioElement | null = null;
let localResumeTimer: number | null = null;
let activeLocalUtterance: SpeechSynthesisUtterance | null = null;
/** v5.4 L1: data URLs of recently played clips (L2 is the persistent IndexedDB cache). */
const ttsCache = new Map<string, LoadedClip>();
const MAX_TTS_CACHE = 48;
/** Bumped on every stop so a cancelled chunk sequence never continues. */
let speakSession = 0;
/**
 * v5.4: playback promises that must settle when the voice is stopped from outside. (v5.3 awaited
 * `onended`, which never fires on pause() — interrupting a reply left Voice Talk "busy" forever.)
 */
const stopListeners = new Set<() => void>();

function clearLocalResumeTimer() {
  if (localResumeTimer !== null) {
    window.clearInterval(localResumeTimer);
    localResumeTimer = null;
  }
}

export function stopActiveSpeech() {
  speakSession++;
  if (activeAudio) {
    try {
      activeAudio.pause();
      activeAudio.currentTime = 0;
    } catch {
      // Ignore
    }
    activeAudio = null;
  }
  clearLocalResumeTimer();
  activeLocalUtterance = null;
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore unsupported cancel
    }
  }
  stopCountAudio();
  duckMusic(false);
  const listeners = [...stopListeners];
  stopListeners.clear();
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // Ignore listener errors
    }
  });
}

/** v7: the spoken rep count has its own element — stop it like every other voice. */
function stopCountAudio(): void {
  if (countAudio) {
    try {
      countAudio.onended = null;
      countAudio.onerror = null;
      countAudio.pause();
      countAudio.currentTime = 0;
    } catch {
      // Ignore
    }
    countAudio = null;
  }
  if (countRelease) {
    countRelease();
    countRelease = null;
  }
}

/** Splits text into speakable chunks (sentence boundaries, ≤ ~190 chars) — Android WebViews stall on long utterances. */
export function chunkSpeech(text: string, maxChars = 190): string[] {
  return splitSpeechUnits(text, maxChars).map((u) => u.text);
}

function scoreLocalMaleVoice(v: SpeechSynthesisVoice): number {
  const n = `${v.name} ${v.voiceURI}`.toLowerCase();
  const lang = (v.lang || '').toLowerCase();
  let score = 0;
  // Prefer English local hardware / Google Speech Services voices
  if (lang.startsWith('en')) score += 40;
  if (v.localService) score += 32;
  if (KNOWN_MALE_PATTERNS.some((p) => n.includes(p))) score += 75;
  if (KNOWN_FEMALE_PATTERNS.some((p) => n.includes(p))) score -= 90;
  // Natural / neural packs over legacy robotic formant engines
  if (n.includes('natural') || n.includes('neural') || n.includes('google') || n.includes('enhanced')) score += 24;
  if (n.includes('espeak') || n.includes('pico')) score -= 55;
  return score;
}

function formatVoiceFriendlyName(v: SpeechSynthesisVoice): string {
  const clean = v.name.replace(/^(Microsoft|Apple|Google)\s+/i, '').replace(/\s*\(Natural\)/i, '').trim();
  const tag = v.localService ? 'Offline' : 'System';
  return `${clean} (${v.lang} · ${tag})`;
}

function listVoices(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  try {
    return window.speechSynthesis.getVoices() || [];
  } catch {
    return [];
  }
}

/** Male phone voices first (filters out clearly female entries when a male voice exists). */
export function getLocalMaleVoices(): LocalVoiceOption[] {
  const raw = listVoices();
  if (!raw.length) return [];
  const options: LocalVoiceOption[] = raw
    .filter((v) => (v.lang || '').toLowerCase().startsWith('en') || raw.length <= 6)
    .map((v) => ({ voiceURI: v.voiceURI, name: v.name, lang: v.lang, localService: Boolean(v.localService), score: scoreLocalMaleVoice(v), label: formatVoiceFriendlyName(v) }))
    .sort((a, b) => b.score - a.score);
  const nonFemale = options.filter((o) => {
    const hay = `${o.name} ${o.voiceURI}`.toLowerCase();
    return !KNOWN_FEMALE_PATTERNS.some((p) => hay.includes(p));
  });
  return nonFemale.length > 0 ? nonFemale : options;
}

/** Every phone voice (any language / gender), male + neural ranked on top. */
export function getAllLocalVoices(): LocalVoiceOption[] {
  return listVoices()
    .map((v) => ({ voiceURI: v.voiceURI, name: v.name, lang: v.lang, localService: Boolean(v.localService), score: scoreLocalMaleVoice(v), label: formatVoiceFriendlyName(v) }))
    .sort((a, b) => b.score - a.score);
}

export function onLocalVoicesChanged(cb: () => void): () => void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return () => {};
  const synth = window.speechSynthesis;
  const handler = () => cb();
  if (typeof synth.addEventListener === 'function') {
    synth.addEventListener('voiceschanged', handler);
    return () => synth.removeEventListener('voiceschanged', handler);
  }
  return () => {};
}

/** Asks the browser to load its voice list (Android loads them lazily). */
export function primeLocalVoices(): void {
  try {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.getVoices();
  } catch {
    // Ignore
  }
}

export function pickBestLocalMaleVoice(preferredURI?: string): SpeechSynthesisVoice | null {
  const raw = listVoices();
  if (raw.length === 0) return null;
  if (preferredURI) {
    const exact = raw.find((v) => v.voiceURI === preferredURI || v.name === preferredURI);
    if (exact) return exact;
  }
  const ranked = [...raw].sort((a, b) => scoreLocalMaleVoice(b) - scoreLocalMaleVoice(a));
  return ranked[0] || null;
}

export interface LocalSpeakOptions {
  voiceURI?: string;
  rate?: number;
  pitch?: number;
  volume?: number;
  chunk?: boolean;
  onStart?: () => void;
  onEnd?: () => void;
}

function speakChunk(text: string, opts: LocalSpeakOptions, session: number): Promise<void> {
  return new Promise((resolve) => {
    const clean = text.trim();
    if (!clean || session !== speakSession || typeof window === 'undefined' || !('speechSynthesis' in window)) {
      resolve();
      return;
    }
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearLocalResumeTimer();
      resolve();
    };
    try {
      const synth = window.speechSynthesis;
      const utter = new SpeechSynthesisUtterance(clean);
      activeLocalUtterance = utter;
      const chosen = pickBestLocalMaleVoice(opts.voiceURI);
      if (chosen) {
        utter.voice = chosen;
        utter.lang = chosen.lang || 'en-US';
      } else {
        utter.lang = 'en-US';
      }
      // Grounded masculine tone calibration even on generic Android/iOS system voices
      utter.rate = Math.max(0.75, Math.min(1.35, opts.rate ?? 0.98));
      utter.pitch = Math.max(0.72, Math.min(1.12, opts.pitch ?? 0.9));
      utter.volume = Math.max(0, Math.min(1, opts.volume ?? 1));
      utter.onstart = () => {
        if (session !== speakSession) {
          synth.cancel();
          finish();
          return;
        }
        opts.onStart?.();
      };
      utter.onend = finish;
      utter.onerror = finish;
      // Android Chrome workaround: keep long phrases from silently stalling after 12s
      clearLocalResumeTimer();
      localResumeTimer = window.setInterval(() => {
        try {
          if (synth.paused) synth.resume();
        } catch {
          clearLocalResumeTimer();
        }
      }, 4500);
      // Fallback safety timeout so promises never hang on buggy WebView drivers
      const maxMs = Math.max(5000, clean.length * 115);
      window.setTimeout(finish, maxMs);
      synth.speak(utter);
    } catch {
      finish();
    }
  });
}

let voicesPrimed = false;

/**
 * v5: Android / Chrome load the voice list lazily. The first thing the coach says used to fall
 * back to the system default voice (often the wrong gender / language). Wait briefly for the
 * list once per session so the chosen coach voice is used from the very first sentence.
 */
export async function waitForLocalVoices(maxMs = 900): Promise<void> {
  if (voicesPrimed || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  primeLocalVoices();
  if (listVoices().length > 0) {
    voicesPrimed = true;
    return;
  }
  await new Promise<void>((resolve) => {
    const synth = window.speechSynthesis;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (typeof synth.removeEventListener === 'function') synth.removeEventListener('voiceschanged', finish);
      voicesPrimed = listVoices().length > 0;
      resolve();
    };
    const timer = window.setTimeout(finish, maxMs);
    if (typeof synth.addEventListener === 'function') synth.addEventListener('voiceschanged', finish);
  });
}

/** Speaks with the phone voice; long texts are read sentence-chunk by sentence-chunk (no stalls). */
export async function speakLocalMale(text: string, opts: LocalSpeakOptions = {}): Promise<void> {
  const clean = text.replace(/[*_`#>]/g, '').trim();
  if (!clean || typeof window === 'undefined' || !('speechSynthesis' in window)) {
    opts.onEnd?.();
    return;
  }
  stopActiveSpeech();
  const release = beginAppPlayback();
  const session = speakSession;
  await waitForLocalVoices();
  if (session !== speakSession) {
    release();
    opts.onEnd?.();
    return;
  }
  const chunks = opts.chunk === false ? [clean] : chunkSpeech(clean);
  let started = false;
  for (const [i, chunk] of chunks.entries()) {
    if (session !== speakSession) break;
    await new Promise<void>((resolve) => {
      // 25ms settle delay after cancel() fixes Android Chrome skipping utterances
      window.setTimeout(resolve, i === 0 ? 25 : 60);
    });
    if (session !== speakSession) break;
    await speakChunk(chunk, { ...opts, onStart: started ? undefined : opts.onStart }, session);
    started = true;
  }
  clearLocalResumeTimer();
  release();
  if (activeLocalUtterance && session === speakSession) activeLocalUtterance = null;
  opts.onEnd?.();
}

// ---------------------------------------------------------------------------
// v5.4 voice engine — clips, cache and pipelined playback
// ---------------------------------------------------------------------------

export interface LoadedClip {
  dataUrl: string;
  words: TimedWord[];
  fromCache: boolean;
  /** Provider label / real voice when known (differs from the requested voice after a fallback). */
  provider?: string;
  voice?: string;
}

const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

function rememberClip(key: string, clip: LoadedClip): void {
  if (ttsCache.has(key)) ttsCache.delete(key);
  ttsCache.set(key, clip);
  if (ttsCache.size > MAX_TTS_CACHE) {
    const firstKey = ttsCache.keys().next().value;
    if (firstKey) ttsCache.delete(firstKey);
  }
}

/**
 * Memory cache → persistent cache → `/api/voice/speak` (routed: Speechify voice 1 → voice 2 →
 * Gemini → …). A clip is only persisted when the requested voice itself spoke (a fallback voice
 * would otherwise stick after the primary quota renews).
 */
async function loadClip(text: string, voice: string, style: string): Promise<LoadedClip> {
  const key = clipCacheKey(voice, isSpeechifyVoice(voice) ? '' : style, text);
  const hit = ttsCache.get(key);
  if (hit) {
    rememberClip(key, hit);
    return { ...hit, fromCache: true };
  }
  const persisted = await cacheGet(key);
  if (persisted) {
    const clip: LoadedClip = { dataUrl: `data:${persisted.mime};base64,${persisted.audio}`, words: persisted.words || [], fromCache: true };
    rememberClip(key, clip);
    return clip;
  }
  const res = await aiRequest<{ audioBase64: string; mimeType?: string; words?: TimedWord[] | number; voice?: string; provider?: string }>('/api/voice/speak', { text, voice, style });
  const mime = res.mimeType || 'audio/mpeg';
  // v6: `words` is a word-count number on engines without speech marks (Gemini, OpenAI voices) and an array of timings where there are marks.
  const marks: TimedWord[] = Array.isArray(res.words) ? res.words : [];
  const clip: LoadedClip = { dataUrl: `data:${mime};base64,${res.audioBase64}`, words: marks, fromCache: false, provider: res.provider, voice: res.voice };
  // v6: a clip is remembered under the voice (and provider) that ACTUALLY spoke it. A fallback voice
  // used to be cached under the requested voice's key, so it kept playing after the primary quota
  // renewed. Voice ids are provider-specific (rob = Speechify, Charon = Gemini, onyx = OpenAI),
  // so the producing voice's key carries the provider.
  const producedVoice = res.voice && res.voice !== voice ? res.voice : voice;
  const producedKey = clipCacheKey(producedVoice, isSpeechifyVoice(producedVoice) ? '' : style, text);
  rememberClip(producedKey, clip);
  // Only a clip the requested voice spoke itself is persisted (same rule as before); a fallback
  // clip lives in memory under its own voice so a later request for THAT voice can reuse it.
  if (producedVoice === voice) {
    void cachePut({ key: producedKey, audio: res.audioBase64, mime, words: marks, chars: text.length, savedAt: realNowMs(), usedAt: realNowMs() });
  }
  return clip;
}

async function fetchCloudAudioDataUrl(text: string, voice: VoiceName = DEFAULT_VOICE_ID, style = DEFAULT_COACH_STYLE): Promise<string> {
  return (await loadClip(text, voice, style)).dataUrl;
}

/** Pre-warms cloud TTS clips (breathing cues) — now persistent, so a second session pays nothing. */
export async function preloadGeminiSpeech(
  phrases: string[],
  voice: VoiceName = DEFAULT_VOICE_ID,
  style = 'Soft, warm, steady male breathing & mobility coach voice',
  engine: TTSEngine = 'local'
): Promise<void> {
  if (engine === 'local') return;
  let n = 0;
  for (const phrase of phrases) {
    try {
      const key = clipCacheKey(voice, isSpeechifyVoice(voice) ? '' : style, phrase);
      if (ttsCache.has(key)) continue;
      await loadClip(phrase, voice, style);
      n++;
      if (n % 6 === 0) await sleep(1050); // free plan: 1 request / s sustained after the burst
    } catch {
      return; // no provider / quota — stop pre-warming silently
    }
  }
}

/** Plays one synthesized clip (legacy single-shot path; the coach itself uses the pipelined engine below). */
export async function speakWithCloud(text: string, voice: VoiceName = DEFAULT_VOICE_ID, style = DEFAULT_COACH_STYLE): Promise<HTMLAudioElement> {
  stopActiveSpeech();
  const session = speakSession;
  const clip = await loadClip(text, voice, style);
  // v7: another voice started (or the user pressed stop) while this clip was loading — it owns
  // the voice now, so this one stays silent instead of talking over it.
  if (session !== speakSession) return new Audio();
  const audio = new Audio(clip.dataUrl);
  activeAudio = audio;
  const release = beginAppPlayback();
  audio.onended = () => {
    release();
    if (activeAudio === audio) activeAudio = null;
  };
  audio.onerror = () => audio.onended?.(new Event('error'));
  await audio.play();
  return audio;
}

/** @deprecated v1 name — kept for the Gym / Live coach imports. Routes through any TTS provider now. */
export const speakWithGemini = speakWithCloud;

export interface UnifiedSpeakOptions {
  isCue?: boolean;
  onStart?: () => void;
  onEnd?: () => void;
}

export interface SpeakOptions extends UnifiedSpeakOptions {
  /** v5.4 captions: the global word index (over the cleaned text) and the word being spoken right now. */
  onWord?: (wordIndex: number, word: string) => void;
  /** Called once playback begins, with the engine / voice that actually spoke the first sentence. */
  onProvider?: (info: { provider?: string; voice?: string; fromCache: boolean }) => void;
  /** How many sentences are synthesized ahead of playback (default 3 — enough to never run dry, few enough to waste nothing on an interrupt). */
  lookahead?: number;
  /**
   * v7: who this line is. 'reply' (default for everything that is not a cue) takes over the voice,
   * 'announce' (reminders, warnings, pop-up scripts) waits its turn, 'cue' (the default for
   * `isCue`) only plays when the voice is free. See the voice arbiter at the top of this file.
   */
  priority?: SpeechPriority;
  /** v7: play even while a Gemini Live session is open (only for a voice preview the user asked for). */
  ignoreLive?: boolean;
}

/** Plays one clip; resolves true when it finished, false when it was stopped from outside. */
function playClip(clip: LoadedClip, p: { pace: number; wordOffset: number; text: string; onWord?: (i: number, w: string) => void }): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    let raf = 0;
    let watchdog = 0;
    let stopListener: (() => void) | null = null;
    let words = clip.words;
    const audio = new Audio(clip.dataUrl);
    activeAudio = audio;
    const cleanup = () => {
      if (raf) cancelAnimationFrame(raf);
      window.clearTimeout(watchdog);
      if (stopListener) stopListeners.delete(stopListener);
      if (activeAudio === audio) activeAudio = null;
    };
    const finish = (completed: boolean) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(completed);
    };
    audio.playbackRate = p.pace;
    // Keep the pitch when the pace is changed (Chrome "preservesPitch", older WebKit "webkitPreservesPitch").
    const pitchy = audio as HTMLAudioElement & { preservesPitch?: boolean; webkitPreservesPitch?: boolean };
    if (typeof pitchy.preservesPitch === 'boolean') pitchy.preservesPitch = true;
    if (typeof pitchy.webkitPreservesPitch === 'boolean') pitchy.webkitPreservesPitch = true;
    audio.onended = () => finish(true);
    audio.onerror = () => finish(true); // a broken clip must not stall the reply — move to the next sentence
    audio.onpause = () => {
      // Paused by stopActiveSpeech() (it clears activeAudio); a user pause of a hidden clip never happens here.
      if (activeAudio !== audio) finish(false);
    };
    stopListener = () => finish(false);
    stopListeners.add(stopListener);
    audio.onloadedmetadata = () => {
      if (settled) return;
      // Engines without speech marks (Gemini, OpenAI voices) get even word timings so captions work everywhere.
      // currentTime is media time, so the pace does not change the timings.
      if (p.onWord && !words.length && Number.isFinite(audio.duration) && audio.duration > 0) words = evenWordTimings(p.text, audio.duration);
    };
    const tick = () => {
      if (settled) return;
      const idx = wordIndexAt(words, audio.currentTime * 1000);
      if (idx >= 0) p.onWord?.(p.wordOffset + idx, words[idx].value);
      raf = requestAnimationFrame(tick);
    };
    audio
      .play()
      .then(() => {
        if (p.onWord) raf = requestAnimationFrame(tick);
      })
      .catch(() => finish(true));
    // A stalled decoder must never hang the conversation (a 190-char sentence is ≈ 15 s).
    watchdog = window.setTimeout(() => finish(true), 45_000);
  });
}

/**
 * v5.4 pipelined playback. The text is cut at sentence boundaries; the first sentence is synthesized
 * and played as soon as it arrives (~0.6 s) while the next sentences are synthesized in parallel
 * (lookahead 3) and played back to back. Time-to-first-voice no longer depends on the length of the
 * reply, every sentence is cached, and word timings drive the captions.
 */
export async function speakPipelined(text: string, voice: string, style: string, settings: Partial<UserSettings>, opts: SpeakOptions): Promise<void> {
  const units = splitSpeechUnits(text);
  if (!units.length) {
    opts.onEnd?.();
    return;
  }
  const session = speakSession;
  const pace = Math.max(0.8, Math.min(1.2, Number(settings.coachPace) || 1));
  const lookahead = Math.max(1, Math.min(6, opts.lookahead ?? 3));
  const loads: Array<Promise<LoadedClip | null>> = [];
  const errors: unknown[] = [];
  const load = (i: number): Promise<LoadedClip | null> => {
    if (!loads[i]) {
      loads[i] = loadClip(units[i].text, voice, style).catch((err: unknown) => {
        errors.push(err);
        return null;
      });
    }
    return loads[i];
  };
  let release: (() => void) | null = null;
  let started = false;
  let playedAny = false;
  let wordOffset = 0;
  const onWord = opts.onWord;
  try {
    for (let i = 0; i < units.length; i++) {
      if (session !== speakSession) break;
      for (let j = i; j < Math.min(units.length, i + lookahead); j++) void load(j);
      const clip = await load(i);
      if (session !== speakSession) break;
      if (!clip) {
        if (!playedAny) throw errors[0] instanceof Error ? errors[0] : new Error('The voice is unavailable.');
        wordOffset += countWords(units[i].text);
        continue; // a later sentence failed → skip it, the rest of the reply is still spoken
      }
      if (!started) {
        started = true;
        release = beginAppPlayback();
        opts.onProvider?.({ provider: clip.provider, voice: clip.voice, fromCache: clip.fromCache });
        opts.onStart?.();
      }
      const completed = await playClip(clip, { pace, wordOffset, text: units[i].text, onWord });
      playedAny = true;
      wordOffset += countWords(units[i].text);
      if (!completed) break;
      if (i < units.length - 1) await sleep(pauseAfterUnit(units[i]));
    }
  } finally {
    if (release) release();
  }
}

// ---------------------------------------------------------------------------
// v5.5 stream-to-speak — the reply is spoken while the model is still writing it
// ---------------------------------------------------------------------------

export interface StreamSpeech {
  /** Queue more text; it is cut into sentence units here. */
  push(text: string): void;
  /** No more text. Waits until everything queued has been spoken; rejects when nothing could be synthesized. */
  finish(): Promise<void>;
  /** Stop right now (same as stopActiveSpeech, scoped to this stream). */
  stop(): void;
  /** True once at least one unit has actually started playing. */
  started(): boolean;
}

/**
 * A speak queue that is fed incrementally (from an LLM stream). Each pushed sentence is synthesized
 * immediately and played in order, so the first sentence is heard as soon as it exists.
 */
export function startStreamSpeech(settings: Partial<UserSettings>, style: string, opts: SpeakOptions = {}): StreamSpeech {
  stopActiveSpeech();
  const session = speakSession;
  const voice: VoiceName = isCoachVoice(settings.voiceName) ? settings.voiceName : DEFAULT_VOICE_ID;
  const pace = Math.max(0.8, Math.min(1.2, Number(settings.coachPace) || 1));
  const units: SpeechUnit[] = [];
  const queue: Array<Promise<LoadedClip | null>> = [];
  const errors: unknown[] = [];
  let closed = false;
  let started = false;
  let playedAny = false;
  let release: (() => void) | null = null;
  let wordOffset = 0;
  let done: Promise<void> | null = null;
  // v6: `onEnd` fires exactly once per stream — when the last unit was spoken, when playback was
  // stopped from outside, or when nothing could be synthesized — never more, never less.
  let ended = false;
  // v7: a stream is a reply — it owns the voice from its first word, so announcements wait for it.
  const token = ++speechToken;
  currentSpeech = { priority: 'reply', token, at: realNowMs() };
  const end = () => {
    if (ended) return;
    ended = true;
    if (currentSpeech?.token === token) {
      currentSpeech = null;
      drainAnnounceQueue();
    }
    opts.onEnd?.();
  };

  const consume = async (): Promise<void> => {
    try {
      for (let i = 0; ; i++) {
        if (session !== speakSession) break;
        while (i >= queue.length && !closed && session === speakSession) await sleep(30);
        if (i >= queue.length) break;
        const clip = await queue[i];
        if (session !== speakSession) break;
        if (!clip) {
          if (!playedAny) throw errors[0] instanceof Error ? errors[0] : new Error('The voice is unavailable.');
          wordOffset += countWords(units[i].text);
          continue;
        }
        if (!started) {
          started = true;
          release = beginAppPlayback();
          opts.onProvider?.({ provider: clip.provider, voice: clip.voice, fromCache: clip.fromCache });
          opts.onStart?.();
        }
        const completed = await playClip(clip, { pace, wordOffset, text: units[i].text, onWord: opts.onWord });
        playedAny = true;
        wordOffset += countWords(units[i].text);
        if (!completed) break;
        await sleep(pauseAfterUnit(units[i]));
      }
    } finally {
      if (release) release();
      end();
    }
  };
  const ensure = () => {
    if (!done) done = consume();
  };

  return {
    push(text) {
      for (const unit of splitSpeechUnits(text)) {
        units.push(unit);
        queue.push(loadClip(unit.text, voice, style).catch((err: unknown) => {
          errors.push(err);
          return null;
        }));
      }
      ensure();
    },
    async finish() {
      closed = true;
      ensure();
      await done;
    },
    stop() {
      closed = true;
      stopActiveSpeech();
    },
    started: () => started,
  };
}

/** Hands a line to the Live model; a session that is already gone simply means it is not spoken. */
function safeLiveSay(text: string): void {
  try {
    liveGate?.say(text);
  } catch {
    // The live session went away between the check and the call — nothing to do.
  }
}

/**
 * Unified coach voice router:
 * - 'gemini' (default): the AI voice (Speechify first, Gemini as backup) with a seamless local
 *   fallback when offline / no provider
 * - 'hybrid': device voice for instant cues, AI voice for coaching
 * - 'local': 100% on-device TTS
 * Music ducks while the coach speaks (Settings → coachDucksMusic).
 * The returned promise always settles — also when the voice is interrupted with stopActiveSpeech().
 *
 * v7: this is the ONE door every spoken line goes through (see the voice arbiter at the top of the
 * file). The arbiter decides before anything is synthesized whether the line plays now, waits in
 * the announcement queue, is handed to the Live model, or is skipped — so two voices never overlap.
 */
export async function speakCoachSpeech(
  text: string,
  settings: Partial<UserSettings>,
  style = DEFAULT_COACH_STYLE,
  opts: SpeakOptions = {}
): Promise<void> {
  const clean = text.trim();
  if (!clean) {
    opts.onEnd?.();
    return;
  }
  const priority = speechPriorityOf(opts);

  // ---- v7 arbiter ----
  if (!opts.ignoreLive && liveVoiceActive()) {
    // The Live model owns the voice: nothing is played on top of it. Short cues are skipped;
    // anything important is handed to the model, which says it in its own voice.
    if (priority !== 'cue') safeLiveSay(clean);
    opts.onEnd?.();
    return;
  }
  if (currentSpeech && realNowMs() - currentSpeech.at > SPEECH_STUCK_MS) currentSpeech = null;
  const busy = currentSpeech;
  if (busy) {
    if (priority === 'cue') {
      // A cue is only right at its moment: when a reply or an announcement owns the voice (or is
      // waiting) it is skipped; while another cue plays, the newer cue replaces it.
      if (busy.priority !== 'cue' || announceQueue.length) {
        opts.onEnd?.();
        return;
      }
    } else if (priority === 'announce' && busy.priority !== 'cue') {
      enqueueAnnounce({ text: clean, settings, style, opts, at: realNowMs() });
      return;
    }
    // A reply always takes over; an announcement takes over from a cue; a cue replaces a cue.
  }

  if (settings.coachDucksMusic !== false) duckMusic(true);
  const token = ++speechToken;
  currentSpeech = { priority, token, at: realNowMs() };
  if (priority === 'announce') lastAnnounceText = clean;
  notifyLineStart(clean);
  const restore = () => {
    // Only the line that owns the voice lifts the ducking — an interrupted line must not bring
    // the music back up while its successor is already speaking.
    if (!currentSpeech || currentSpeech.token === token) duckMusic(false);
    opts.onEnd?.();
    if (currentSpeech?.token === token) {
      currentSpeech = null;
      drainAnnounceQueue();
    }
  };

  const engine: TTSEngine = settings.ttsEngine || 'gemini';
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  const allowLocal = engine === 'local' || settings.localVoiceFallback === true;

  const localFallback = () =>
    speakLocalMale(clean, {
      voiceURI: settings.localVoiceURI,
      rate: settings.localVoiceRate ?? 0.98,
      pitch: settings.localVoicePitch ?? 0.9,
      volume: settings.localVoiceVolume ?? 1,
      chunk: settings.localVoiceChunking !== false,
      onStart: opts.onStart,
      onEnd: restore,
    });

  if (engine === 'local') {
    await localFallback();
    return;
  }
  // v5.4: "hybrid" finally means what its label says — instant on-device cues, AI voice for coaching.
  if (engine === 'hybrid' && opts.isCue) {
    await localFallback();
    return;
  }
  if (offline) {
    if (allowLocal) {
      await localFallback();
      return;
    }
    notifyTtsFailure('The coach voice needs a connection — you are offline. Turn on "device voice as fallback" in Settings to hear a phone voice offline.');
    restore();
    return;
  }

  try {
    stopActiveSpeech();
    const voice: VoiceName = isCoachVoice(settings.voiceName) ? settings.voiceName : DEFAULT_VOICE_ID;
    await speakPipelined(clean, voice, style || voiceById(voice).style, settings, opts);
  } catch (err) {
    if (allowLocal) {
      await localFallback();
      return;
    }
    // v7: the route's own error often already ends with the same advice — never say it twice.
    const raw = err instanceof Error ? err.message : String(err || '');
    const message = raw.replace(/\s*(Add a free (voice|AI) key|Add an AI key)[^.]*\.?\s*$/i, '').trim();
    notifyTtsFailure(`Coach voice unavailable${message ? ` — ${message}` : ''}. Add a free voice or AI key in Settings → AI Providers.`);
  }
  restore();
}

let lastTtsFailureNotice = 0;
const ttsFailureListeners = new Set<(message: string) => void>();
/** Subscribe to "the AI voice could not speak" messages (the UI shows them once in a while). */
export function onTtsFailure(listener: (message: string) => void): () => void {
  ttsFailureListeners.add(listener);
  return () => {
    ttsFailureListeners.delete(listener);
  };
}
function notifyTtsFailure(message: string): void {
  const now = realNowMs();
  if (now - lastTtsFailureNotice < 20_000) return; // one notice per 20 s is enough
  lastTtsFailureNotice = now;
  ttsFailureListeners.forEach((fn) => {
    try {
      fn(message);
    } catch {
      // Ignore listener errors
    }
  });
}

// ---------------------------------------------------------------------------
// v5.4 prefetch — clips are made before they are needed
// ---------------------------------------------------------------------------

export interface PrefetchHandle {
  done: Promise<void>;
  cancel: () => void;
}

/**
 * Synthesizes texts into the persistent cache in the background (AI-written reminder lines, the
 * next script section, rep numbers). Paced for the free tier (burst, then ~1 request / s) and
 * stops quietly on the first error — no provider, over quota or offline.
 */
export function prefetchSpeech(
  texts: string[],
  settings: Partial<UserSettings> = {},
  opts: { voice?: VoiceName; voiceStyle?: string; onProgress?: (loaded: number) => void } = {}
): PrefetchHandle {
  const voice: VoiceName = isCoachVoice(opts.voice ?? settings.voiceName) ? ((opts.voice ?? settings.voiceName) as VoiceName) : DEFAULT_VOICE_ID;
  const style = opts.voiceStyle || voiceById(voice).style;
  const styleKey = isSpeechifyVoice(voice) ? '' : style;
  let cancelled = false;
  let loaded = 0;
  const done = (async () => {
    for (const t of texts) {
      for (const unit of splitSpeechUnits(t)) {
        if (cancelled) return;
        const key = clipCacheKey(voice, styleKey, unit.text);
        if (ttsCache.has(key)) continue;
        const persisted = await cacheGet(key);
        if (persisted) {
          rememberClip(key, { dataUrl: `data:${persisted.mime};base64,${persisted.audio}`, words: persisted.words || [], fromCache: true });
          continue;
        }
        if (cancelled) return;
        try {
          await loadClip(unit.text, voice, style);
        } catch {
          return;
        }
        loaded++;
        opts.onProgress?.(loaded);
        if (cancelled) return;
        if (loaded % 6 === 0) await sleep(1050);
      }
    }
  })();
  return { done, cancel: () => {
    cancelled = true;
  } };
}

// ---- v2 Script narration (Script Library, play_script tool, bedtime wind-down) ----

export interface ScriptPlayback {
  stop: () => void;
  done: Promise<void>;
}

/** Reads sections aloud one by one with pauses; calls `onSection` before each so the UI can highlight it. */
export function narrateScript(
  sections: ScriptSection[],
  settings: Partial<UserSettings>,
  opts: { voiceStyle?: string; onSection?: (index: number, label: string) => void; maxSeconds?: number } = {}
): ScriptPlayback {
  let cancelled = false;
  let prefetch: PrefetchHandle | null = null;
  const done = (async () => {
    const startedAt = realNowMs();
    for (const [i, section] of sections.entries()) {
      if (cancelled) break;
      if (opts.maxSeconds && realNowMs() - startedAt > opts.maxSeconds * 1000) break;
      opts.onSection?.(i, section.label || '');
      // v5.4 lookahead: the next section is synthesized while this one plays → no gap between sections.
      const next = sections[i + 1];
      if (next) {
        prefetch?.cancel();
        prefetch = prefetchSpeech([next.text], settings, { voiceStyle: opts.voiceStyle, voice: settings.voiceName });
      }
      await speakCoachSpeech(section.text, settings, opts.voiceStyle || DEFAULT_COACH_STYLE, { isCue: false });
      if (cancelled) break;
      await new Promise<void>((r) => window.setTimeout(r, Math.max(0.5, section.pauseAfterSec ?? 1.5) * 1000));
    }
  })();
  return {
    stop: () => {
      cancelled = true;
      prefetch?.cancel();
      stopActiveSpeech();
    },
    done,
  };
}

// =========================================================================
// Organic Real-Time Breath Wave Soundscape (100% Offline Web Audio)
// Gently swells warm filtered pink-brown air noise in sync with breathing
// =========================================================================
let activeBreathSource: AudioBufferSourceNode | null = null;
let activeBreathGain: GainNode | null = null;

export function stopBreathWave() {
  if (activeBreathGain && sharedCtx) {
    try {
      const now = sharedCtx.currentTime;
      activeBreathGain.gain.cancelScheduledValues(now);
      activeBreathGain.gain.setTargetAtTime(0.0001, now, 0.08);
    } catch {
      // Ignore
    }
  }
  const src = activeBreathSource;
  activeBreathSource = null;
  activeBreathGain = null;
  if (src) {
    window.setTimeout(() => {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already stopped
      }
    }, 260);
  }
}

export function playBreathWave(kind: 'inhale' | 'exhale' | 'hold', durationSec: number) {
  stopBreathWave();
  try {
    const ctx = getSharedAudioCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const dur = Math.max(0.8, durationSec);

    if (kind === 'hold') {
      // Soft grounding harmonic pulse on hold
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(196, now);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.025, now + 0.25);
      g.gain.exponentialRampToValueAtTime(0.0001, now + Math.min(dur, 1.4));
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + Math.min(dur, 1.5));
      return;
    }

    const bufLen = Math.floor(ctx.sampleRate * (dur + 0.2));
    const buf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
    const channel = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < bufLen; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.06 * white) / 1.06;
      channel[i] = last * 2.8;
    }

    const src = ctx.createBufferSource();
    src.buffer = buf;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = kind === 'inhale' ? 1.15 : 0.85;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);

    if (kind === 'inhale') {
      filter.frequency.setValueAtTime(220, now);
      filter.frequency.exponentialRampToValueAtTime(680, now + dur * 0.9);
      gain.gain.linearRampToValueAtTime(0.095, now + dur * 0.65);
      gain.gain.linearRampToValueAtTime(0.045, now + dur);
    } else {
      filter.frequency.setValueAtTime(580, now);
      filter.frequency.exponentialRampToValueAtTime(160, now + dur * 0.95);
      gain.gain.linearRampToValueAtTime(0.09, now + Math.min(0.45, dur * 0.18));
      gain.gain.exponentialRampToValueAtTime(0.0008, now + dur);
    }

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    src.start(now);
    src.stop(now + dur + 0.08);
    activeBreathSource = src;
    activeBreathGain = gain;
  } catch {
    // Ignore when audio is blocked
  }
}

// ---------------------------------------------------------------------------
// v5 AI rep counter — the coach voice counts your reps out loud
// ---------------------------------------------------------------------------

const countClipCache = new Map<string, string>();
let countPriming: Promise<void> | null = null;
let countAudio: HTMLAudioElement | null = null;

/** Styles for the spoken count: crisp for numbers, energetic for milestones. */
export const COUNT_STYLE = 'Confident, energetic male personal trainer speaking clearly and rhythmically, close mic, no background music';

/**
 * Generates "1"…"max" once per session in the background (the AI voice, so every number sounds
 * like the coach). Numbers already cached are reused, so the count is instant from rep one on.
 */
export function primeRepCountVoice(max = 20, voice: VoiceName = DEFAULT_VOICE_ID): Promise<void> {
  if (countPriming) return countPriming;
  countPriming = (async () => {
    for (let n = 1; n <= max; n++) {
      const key = `${voice}:count:${n}`; // in-memory index; the clip itself is persisted by loadClip
      if (countClipCache.has(key)) continue;
      try {
        countClipCache.set(key, await fetchCloudAudioDataUrl(String(n), voice, COUNT_STYLE));
      } catch {
        return; // no key / over quota — stop quietly
      }
      // Free plan: burst 10, then 1 request / s sustained — pace the numbers after the burst.
      if (n % 2 === 0 && n >= 8) await new Promise((r) => setTimeout(r, 1050));
    }
  })();
  return countPriming;
}

/** Plays the spoken count for `n` right away. If the clip is not generated yet, generates it now. */
export async function speakRepCount(n: number, voice: VoiceName = DEFAULT_VOICE_ID): Promise<void> {
  if (n < 1) return;
  // v7: the count is the lowest voice. A coach line that is loading or playing wins — the number
  // is skipped rather than spoken over the coach.
  if (currentSpeech) return;
  const key = `${voice}:count:${n}`;
  try {
    let url = countClipCache.get(key);
    if (!url) {
      url = await fetchCloudAudioDataUrl(String(n), voice, COUNT_STYLE);
      countClipCache.set(key, url);
    }
    if (currentSpeech) return; // a coach line started while the number was being made
    stopCountAudio();
    const session = speakSession;
    const audio = new Audio(url);
    audio.volume = Math.min(1, Math.max(0, 1));
    countAudio = audio;
    const release = beginAppPlayback();
    countRelease = release;
    audio.onended = () => {
      release();
      if (countRelease === release) countRelease = null;
      if (countAudio === audio) countAudio = null;
    };
    audio.onerror = () => audio.onended?.(new Event('error'));
    if (session !== speakSession) {
      audio.onended?.(new Event('stopped'));
      return;
    }
    await audio.play();
  } catch {
    // Silent — the visual counter still updates
  }
}

/** Spoken encouragement for a milestone ("Five!", "Halfway there!", "Last three — go!"). */
export function repMilestone(n: number, target: number): string | null {
  if (target >= 4 && n === target) return 'All reps. Perfect set!';
  if (target >= 6 && n === target - 3) return 'Last three. Finish strong!';
  if (target >= 6 && n === Math.ceil(target / 2)) return 'Halfway. Keep that form tight!';
  if (n > 0 && n % 5 === 0 && n < target) return `${n}! Keep going!`;
  return null;
}
