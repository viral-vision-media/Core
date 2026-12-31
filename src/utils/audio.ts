import { aiRequest } from '../services/ai';
import { duckMusic } from './music';
import { ScriptSection, TTSEngine, UserSettings, VoiceName } from '../types/core';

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
    appAudioEndedAt = Date.now();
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
  return appAudioPlays === 0 && Date.now() - appAudioEndedAt > settleMs;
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
  alarmStartedAt = Date.now();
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
    const elapsedMin = (Date.now() - alarmStartedAt) / 60000;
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

// Offline Web Audio Ambient Soundscapes for Sleep & Focus
export type AmbientSoundId = 'none' | 'rain' | 'ocean' | 'brown' | 'drone';

let ambientCtx: AudioContext | null = null;
let ambientNodes: AudioNode[] = [];
let ambientGain: GainNode | null = null;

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
  ambientGain = null;
  if (ambientCtx) {
    ambientCtx.close().catch(() => {});
    ambientCtx = null;
  }
}

export function startAmbientSound(type: AmbientSoundId, volume = 0.55) {
  stopAmbientSound();
  if (type === 'none') return;

  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    ambientCtx = ctx;
    const master = ctx.createGain();
    master.gain.value = Math.max(0, Math.min(1, volume)) * 0.28;
    master.connect(ctx.destination);
    ambientGain = master;
    ambientNodes.push(master);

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
  } catch {
    stopAmbientSound();
  }
}

// =========================================================================
// v2 Voice engine — on-device TTS + cloud TTS through the AI router
//   • local:   phone voices (male voices ranked first), chunked sentences so Android
//              never stalls on long text, rate / pitch / volume settings, music ducking
//   • cloud:   `/api/voice/speak` → routed to the best TTS profile (Gemini neural voice,
//              Groq PlayAI, OpenAI…, with automatic rotation) and a local fallback offline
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
const ttsCache = new Map<string, string>();
const MAX_TTS_CACHE = 48;
/** Bumped on every stop so a cancelled chunk sequence never continues. */
let speakSession = 0;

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
  duckMusic(false);
}

/** Splits text into speakable chunks (sentence boundaries, ≤ ~190 chars) — Android WebViews stall on long utterances. */
export function chunkSpeech(text: string, maxChars = 190): string[] {
  const clean = text.replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];
  const out: string[] = [];
  let buffer = '';
  const sentences = clean.split(/(?<=[.!?।])\s+/);
  for (const sentence of sentences) {
    const part = sentence.trim();
    if (!part) continue;
    if (part.length > maxChars) {
      // Hard-split an over-long sentence at word boundaries.
      const words = part.split(' ');
      let piece = '';
      for (const w of words) {
        if ((piece + ' ' + w).trim().length > maxChars) {
          if (piece) out.push(piece.trim());
          piece = w;
        } else piece = (piece ? piece + ' ' : '') + w;
      }
      if (piece) out.push(piece.trim());
      continue;
    }
    if ((buffer + ' ' + part).trim().length <= maxChars) buffer = (buffer ? buffer + ' ' : '') + part;
    else {
      if (buffer) out.push(buffer.trim());
      buffer = part;
    }
  }
  if (buffer) out.push(buffer.trim());
  return out;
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
    opts.onEnd?.();
    return;
  }
  const chunks = opts.chunk === false ? [clean] : chunkSpeech(clean);
  let started = false;
  for (const [i, chunk] of chunks.entries()) {
    if (session !== speakSession) {
      release();
      opts.onEnd?.();
      return;
    }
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
  if (session === speakSession) opts.onEnd?.();
}

async function fetchCloudAudioDataUrl(text: string, voice: VoiceName = 'Charon', style = DEFAULT_COACH_STYLE): Promise<string> {
  const key = `${voice}::${style}::${text}`;
  const cached = ttsCache.get(key);
  if (cached) return cached;
  const res = await aiRequest<{ audioBase64: string; mimeType?: string }>('/api/voice/speak', { text, voice, style });
  const dataUrl = `data:${res.mimeType || 'audio/wav'};base64,${res.audioBase64}`;
  if (ttsCache.size >= MAX_TTS_CACHE) {
    const firstKey = ttsCache.keys().next().value;
    if (firstKey) ttsCache.delete(firstKey);
  }
  ttsCache.set(key, dataUrl);
  return dataUrl;
}

// Pre-warm cloud TTS clips ONLY when a cloud engine is selected so local mode stays 0-request
export async function preloadGeminiSpeech(
  phrases: string[],
  voice: VoiceName = 'Charon',
  style = 'Soft, warm, steady male breathing & mobility coach voice',
  engine: TTSEngine = 'local'
): Promise<void> {
  if (engine === 'local') return;
  for (const phrase of phrases) {
    try {
      await fetchCloudAudioDataUrl(phrase, voice, style);
    } catch {
      return; // no provider / quota — stop pre-warming silently
    }
  }
}

/** Plays cloud TTS (any provider with TTS) through the router; `session` lets callers stay cancellable. */
export async function speakWithCloud(text: string, voice: VoiceName = 'Charon', style = DEFAULT_COACH_STYLE): Promise<HTMLAudioElement> {
  stopActiveSpeech();
  const dataUrl = await fetchCloudAudioDataUrl(text, voice, style);
  const audio = new Audio(dataUrl);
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

/**
 * Unified coach voice router:
 * - 'local' (default): 100% on-device TTS (instant, offline, ~0 MB — ideal for budget phones)
 * - 'hybrid': Local voice for fast workout/breathing cues, cloud voice for coaching
 * - 'gemini': Cloud voice with a seamless local fallback when offline / no provider
 * Music ducks while the coach speaks (Settings → coachDucksMusic).
 */
export async function speakCoachSpeech(
  text: string,
  settings: Partial<UserSettings>,
  style = DEFAULT_COACH_STYLE,
  opts: UnifiedSpeakOptions = {}
): Promise<void> {
  const clean = text.trim();
  if (!clean) {
    opts.onEnd?.();
    return;
  }
  if (settings.coachDucksMusic !== false) duckMusic(true);
  const restore = () => {
    duckMusic(false);
    opts.onEnd?.();
  };

  // v5: the AI voice is the only default. The device's built-in voice is used only when the user
  // explicitly chose it, or switched on "device voice as fallback".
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
    opts.onStart?.();
    const audio = await speakWithCloud(clean, settings.voiceName || 'Charon', style);
    await new Promise<void>((resolve) => {
      const done = () => {
        restore();
        resolve();
      };
      audio.onended = () => {
        if (activeAudio === audio) activeAudio = null;
        done();
      };
      audio.onerror = done;
    });
  } catch (err) {
    if (allowLocal) {
      await localFallback();
      return;
    }
    const message = err instanceof Error ? err.message : String(err || '');
    notifyTtsFailure(`Coach voice unavailable${message ? ` — ${message}` : ''}. Add your own free Google AI Studio key in Settings → AI Providers.`);
    restore();
  }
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
  const now = Date.now();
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
  const done = (async () => {
    const startedAt = Date.now();
    for (const [i, section] of sections.entries()) {
      if (cancelled) break;
      if (opts.maxSeconds && Date.now() - startedAt > opts.maxSeconds * 1000) break;
      opts.onSection?.(i, section.label || '');
      await speakCoachSpeech(section.text, settings, opts.voiceStyle || DEFAULT_COACH_STYLE, { isCue: false });
      if (cancelled) break;
      await new Promise<void>((r) => window.setTimeout(r, Math.max(0.5, section.pauseAfterSec ?? 1.5) * 1000));
    }
  })();
  return { stop: () => { cancelled = true; stopActiveSpeech(); }, done };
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
export function primeRepCountVoice(max = 20, voice: VoiceName = 'Charon'): Promise<void> {
  if (countPriming) return countPriming;
  countPriming = (async () => {
    for (let n = 1; n <= max; n++) {
      const key = `${voice}:count:${n}`;
      if (countClipCache.has(key)) continue;
      try {
        countClipCache.set(key, await fetchCloudAudioDataUrl(String(n), voice, COUNT_STYLE));
      } catch {
        return; // no key / over quota — stop quietly
      }
      if (n % 5 === 0) await new Promise((r) => setTimeout(r, 150)); // do not hammer the API
    }
  })();
  return countPriming;
}

/** Plays the spoken count for `n` right away. If the clip is not generated yet, generates it now. */
export async function speakRepCount(n: number, voice: VoiceName = 'Charon'): Promise<void> {
  if (n < 1) return;
  const key = `${voice}:count:${n}`;
  try {
    const url = countClipCache.get(key) || (countClipCache.set(key, await fetchCloudAudioDataUrl(String(n), voice, COUNT_STYLE)), countClipCache.get(key)!);
    if (countAudio) {
      countAudio.pause();
      countAudio = null;
    }
    const audio = new Audio(url);
    audio.volume = Math.min(1, Math.max(0, 1));
    countAudio = audio;
    const release = beginAppPlayback();
    audio.onended = () => {
      release();
      if (countAudio === audio) countAudio = null;
    };
    audio.onerror = () => audio.onended?.(new Event('error'));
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
