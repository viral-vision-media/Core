/**
 * v5 sound effects — every sound is synthesised with Web Audio at the moment it plays, so the
 * app ships no audio files (the APK stays small) and every effect is crisp at any device speed.
 *
 * Use `sfx.play('success')` anywhere. A document-level listener adds a soft tick to every button
 * tap (like a phone UI), so the whole app feels alive without touching every component.
 */
type SfxName =
  | 'tap'
  | 'tick'
  | 'pop'
  | 'toggleOn'
  | 'toggleOff'
  | 'back'
  | 'open'
  | 'close'
  | 'swipe'
  | 'success'
  | 'complete'
  | 'streak'
  | 'levelUp'
  | 'reward'
  | 'error'
  | 'warn'
  | 'missed'
  | 'notify'
  | 'bell'
  | 'countdown'
  | 'rep'
  | 'repPr'
  | 'water'
  | 'bubble'
  | 'breathIn'
  | 'breathOut'
  | 'unlock'
  | 'send'
  | 'receive'
  | 'shutter'
  | 'panic'
  | 'navHome'
  | 'navTrain'
  | 'navMind'
  | 'navData'
  | 'navBody'
  | 'contract'
  | 'goal'
  // ---- v5.5 ----
  | 'challengeStart'
  | 'challengeDay'
  | 'challengeComplete'
  | 'challengeFail'
  | 'milestone'
  | 'rest'
  | 'stamp'
  | 'capture'
  | 'focusStart'
  | 'focusEnd'
  | 'ignite'
  // ---- v7 ----
  | 'verified'
  | 'coin'
  | 'reminder'
  | 'check'
  | 'whoosh'
  | 'drumroll';

let ctx: AudioContext | null = null;
/** v5.2: every play gets a slightly different pitch so repeated sounds never feel robotic. */
let detune = 1;
let master: GainNode | null = null;
let enabled = true;
let volume = 0.6;
let tapListenerInstalled = false;
let noiseBuffer: AudioBuffer | null = null;

function ensure(): { ctx: AudioContext; master: GainNode } | null {
  if (typeof window === 'undefined') return null;
  try {
    if (!ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = volume;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    return { ctx, master: master! };
  } catch {
    return null;
  }
}

/** Call once on first user interaction so mobile browsers allow audio. */
export function unlockSfx(): void {
  ensure();
}

export function setSfxEnabled(on: boolean): void {
  enabled = on;
}
export function setSfxVolume(v: number): void {
  volume = Math.max(0, Math.min(1, v));
  if (master) master.gain.value = volume;
}
export function isSfxEnabled(): boolean {
  return enabled;
}

function getNoise(c: AudioContext): AudioBuffer {
  if (noiseBuffer) return noiseBuffer;
  const len = c.sampleRate * 1.2;
  const buf = c.createBuffer(1, len, c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  noiseBuffer = buf;
  return buf;
}

/** A single tone with a soft attack and exponential decay (pitch shifted by the per-play detune). */
function tone(c: AudioContext, out: GainNode, freq: number, start: number, dur: number, peak: number, type: OscillatorType = 'sine', glideTo?: number): void {
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq * detune, start);
  if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo * detune, start + dur);
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(peak, start + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(g).connect(out);
  osc.start(start);
  osc.stop(start + dur + 0.05);
}

/** Filtered noise burst for whooshes, water and breath. */
function noise(c: AudioContext, out: GainNode, start: number, dur: number, peak: number, filterHz: number, filterTo?: number, q = 1): void {
  const src = c.createBufferSource();
  src.buffer = getNoise(c);
  const filt = c.createBiquadFilter();
  filt.type = 'bandpass';
  filt.frequency.setValueAtTime(filterHz, start);
  if (filterTo) filt.frequency.exponentialRampToValueAtTime(filterTo, start + dur);
  filt.Q.value = q;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(peak, start + dur * 0.3);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  src.connect(filt).connect(g).connect(out);
  src.start(start);
  src.stop(start + dur + 0.05);
}

function chord(c: AudioContext, out: GainNode, notes: number[], start: number, step: number, dur: number, peak: number, type: OscillatorType = 'triangle'): void {
  notes.forEach((f, i) => tone(c, out, f, start + i * step, dur, peak, type));
}

/** A soft water-like blip (used by navBody). */
function bubble2(c: AudioContext, out: GainNode, freq: number, at: number, peak: number): void {
  tone(c, out, freq, at, 0.1, peak, 'sine', freq * 2.6);
}

/** Short drum-style kick (used by navTrain / panic). */
function kick(c: AudioContext, out: GainNode, at: number, peak: number): void {
  tone(c, out, 150, at, 0.12, peak, 'sine', 46);
  noise(c, out, at, 0.04, peak * 0.25, 90, 40, 0.7);
}

/** Bright bell shimmer. */
function bell(c: AudioContext, out: GainNode, freq: number, at: number, peak: number): void {
  tone(c, out, freq, at, 0.6, peak, 'sine');
  tone(c, out, freq * 2.76, at, 0.25, peak * 0.4, 'sine');
}

const RECIPES: Record<SfxName, (c: AudioContext, out: GainNode, t: number) => void> = {
  // Very soft click for every tap — short, low, almost subliminal.
  tap: (c, o, t) => {
    tone(c, o, 1800, t, 0.045, 0.05, 'square', 900);
    noise(c, o, t, 0.03, 0.03, 3000, 1500, 0.8);
  },
  tick: (c, o, t) => tone(c, o, 1200, t, 0.06, 0.08, 'sine', 900),
  pop: (c, o, t) => tone(c, o, 420, t, 0.09, 0.14, 'sine', 760),
  toggleOn: (c, o, t) => {
    tone(c, o, 660, t, 0.08, 0.12);
    tone(c, o, 990, t + 0.06, 0.12, 0.12);
  },
  toggleOff: (c, o, t) => {
    tone(c, o, 660, t, 0.08, 0.1);
    tone(c, o, 440, t + 0.06, 0.12, 0.1);
  },
  back: (c, o, t) => tone(c, o, 500, t, 0.1, 0.1, 'sine', 300),
  open: (c, o, t) => noise(c, o, t, 0.18, 0.08, 500, 2400, 0.9),
  close: (c, o, t) => noise(c, o, t, 0.16, 0.07, 2400, 500, 0.9),
  swipe: (c, o, t) => noise(c, o, t, 0.12, 0.05, 1800, 600, 1.2),
  // A task / habit is done: two quick rising notes.
  success: (c, o, t) => {
    tone(c, o, 784, t, 0.12, 0.16, 'triangle');
    tone(c, o, 1175, t + 0.09, 0.22, 0.16, 'triangle');
  },
  // A set / routine / reminder is completed: a bright three-note arpeggio.
  complete: (c, o, t) => chord(c, o, [523, 659, 784, 1047], t, 0.07, 0.3, 0.14),
  // Streak kept: a longer fanfare.
  streak: (c, o, t) => {
    chord(c, o, [523, 659, 784], t, 0.08, 0.25, 0.14);
    chord(c, o, [1047, 1319, 1568], t + 0.26, 0.07, 0.5, 0.12);
  },
  levelUp: (c, o, t) => {
    chord(c, o, [392, 523, 659, 784], t, 0.06, 0.22, 0.14);
    chord(c, o, [784, 1047, 1319, 1568], t + 0.3, 0.06, 0.7, 0.12);
    noise(c, o, t + 0.3, 0.5, 0.05, 4000, 8000, 1.5);
  },
  reward: (c, o, t) => {
    tone(c, o, 1319, t, 0.08, 0.12, 'square');
    tone(c, o, 1760, t + 0.07, 0.3, 0.12, 'square');
  },
  error: (c, o, t) => {
    tone(c, o, 220, t, 0.18, 0.14, 'sawtooth', 180);
  },
  warn: (c, o, t) => {
    tone(c, o, 523, t, 0.12, 0.1, 'triangle');
    tone(c, o, 523, t + 0.18, 0.12, 0.1, 'triangle');
  },
  missed: (c, o, t) => {
    tone(c, o, 330, t, 0.16, 0.12, 'sine');
    tone(c, o, 262, t + 0.14, 0.28, 0.12, 'sine');
  },
  // A reminder arrives: a friendly two-tone chime.
  notify: (c, o, t) => {
    tone(c, o, 880, t, 0.25, 0.14, 'sine');
    tone(c, o, 1320, t + 0.12, 0.4, 0.12, 'sine');
  },
  bell: (c, o, t) => {
    tone(c, o, 1047, t, 0.9, 0.12, 'sine');
    tone(c, o, 2093, t, 0.5, 0.05, 'sine');
    tone(c, o, 2637, t, 0.3, 0.03, 'sine');
  },
  countdown: (c, o, t) => tone(c, o, 740, t, 0.1, 0.12, 'square', 700),
  rep: (c, o, t) => {
    tone(c, o, 900, t, 0.05, 0.1, 'square', 1200);
    noise(c, o, t, 0.04, 0.04, 2500);
  },
  repPr: (c, o, t) => chord(c, o, [784, 1047, 1319], t, 0.05, 0.3, 0.14),
  water: (c, o, t) => {
    noise(c, o, t, 0.35, 0.08, 900, 2600, 1.4);
    tone(c, o, 520, t + 0.05, 0.2, 0.05, 'sine', 880);
  },
  bubble: (c, o, t) => tone(c, o, 300, t, 0.12, 0.1, 'sine', 900),
  breathIn: (c, o, t) => noise(c, o, t, 0.9, 0.05, 300, 1200, 0.8),
  breathOut: (c, o, t) => noise(c, o, t, 1.1, 0.05, 1200, 250, 0.8),
  // v5.3: camera shutter — the mechanical double click.
  shutter: (c, o, t) => {
    noise(c, o, t, 0.03, 0.16, 4500, 2000, 2.2);
    noise(c, o, t + 0.06, 0.05, 0.12, 3200, 900, 2.0);
  },
  // v5.2: panic reset — its own urgent, descending alarm; completely different from every other sound.
  panic: (c, o, t) => {
    for (let i = 0; i < 6; i++) {
      tone(c, o, 1568 - i * 110, t + i * 0.16, 0.14, 0.16, 'sawtooth', 880 - i * 60);
      tone(c, o, 784 - i * 55, t + i * 0.16, 0.16, 0.12, 'square');
    }
    noise(c, o, t, 1.1, 0.06, 900, 200, 0.7);
    tone(c, o, 523, t + 1.0, 0.7, 0.14, 'sine', 262);
  },
  // Per-page navigation accents — different pages sound different.
  navHome: (c, o, t) => {
    tone(c, o, 392, t, 0.09, 0.12, 'triangle');
    tone(c, o, 587, t + 0.07, 0.22, 0.12, 'triangle');
  },
  navTrain: (c, o, t) => {
    tone(c, o, 220, t, 0.16, 0.16, 'sawtooth', 330);
    kick(c, o, t + 0.02, 0.5);
  },
  navMind: (c, o, t) => {
    tone(c, o, 528, t, 0.5, 0.08, 'sine', 396);
    bell(c, o, 792, t + 0.1, 0.05);
  },
  navData: (c, o, t) => {
    tone(c, o, 1200, t, 0.05, 0.1, 'square', 900);
    tone(c, o, 1500, t + 0.06, 0.05, 0.08, 'square', 1100);
    tone(c, o, 1800, t + 0.12, 0.08, 0.08, 'square', 1300);
  },
  navBody: (c, o, t) => {
    bubble2(c, o, t, 420, 0.14);
    bubble2(c, o, t + 0.1, 560, 0.12);
    bubble2(c, o, t + 0.2, 700, 0.1);
  },
  contract: (c, o, t) => {
    tone(c, o, 262, t, 0.3, 0.14, 'triangle');
    tone(c, o, 392, t + 0.18, 0.3, 0.14, 'triangle');
    tone(c, o, 523, t + 0.36, 0.7, 0.14, 'triangle');
  },
  goal: (c, o, t) => {
    tone(c, o, 659, t, 0.1, 0.14, 'triangle');
    tone(c, o, 880, t + 0.1, 0.1, 0.14, 'triangle');
    tone(c, o, 1319, t + 0.2, 0.6, 0.14, 'triangle');
    noise(c, o, t + 0.2, 0.5, 0.04, 5000, 8000, 1.5);
  },
  unlock: (c, o, t) => {
    noise(c, o, t, 0.08, 0.06, 2000);
    tone(c, o, 1200, t + 0.06, 0.2, 0.1, 'sine', 1800);
  },
  send: (c, o, t) => tone(c, o, 600, t, 0.18, 0.1, 'sine', 1400),
  receive: (c, o, t) => tone(c, o, 1400, t, 0.18, 0.1, 'sine', 600),
  // ---- v5.5 ----
  // A challenge begins: ignition sweep + three rising notes.
  challengeStart: (c, o, t) => {
    kick(c, o, t, 0.6);
    noise(c, o, t, 0.35, 0.07, 300, 3200, 0.8);
    tone(c, o, 196, t, 0.5, 0.12, 'sawtooth', 392);
    [392, 523, 784].forEach((f, i) => tone(c, o, f, t + 0.14 + i * 0.11, 0.3, 0.14, 'triangle'));
  },
  // One more day banked: a crisp two-note check.
  challengeDay: (c, o, t) => {
    tone(c, o, 880, t, 0.08, 0.12, 'triangle');
    tone(c, o, 1319, t + 0.08, 0.3, 0.12, 'triangle');
    noise(c, o, t + 0.02, 0.12, 0.04, 6000, 8000, 1.5);
  },
  // The challenge is done: a full fanfare with bell shimmer.
  challengeComplete: (c, o, t) => {
    chord(c, o, [523, 659, 784], t, 0.08, 0.28, 0.13);
    chord(c, o, [587, 740, 880], t + 0.28, 0.08, 0.28, 0.13);
    chord(c, o, [659, 784, 988], t + 0.56, 0.08, 0.3, 0.13);
    chord(c, o, [784, 988, 1175, 1568], t + 0.86, 0.12, 1.4, 0.14);
    bell(c, o, 1568, t + 0.86, 0.07);
    bell(c, o, 2093, t + 1.05, 0.05);
    kick(c, o, t + 0.86, 0.7);
    noise(c, o, t + 0.9, 0.9, 0.04, 5000, 9000, 1.5);
  },
  // A run ended: low, soft, never harsh.
  challengeFail: (c, o, t) => {
    tone(c, o, 392, t, 0.35, 0.1, 'sine', 330);
    tone(c, o, 294, t + 0.3, 0.6, 0.1, 'sine', 220);
  },
  // Milestone reached (3, 7, 14, 21, 30 … days).
  milestone: (c, o, t) => {
    bell(c, o, 1047, t, 0.09);
    bell(c, o, 1319, t + 0.12, 0.08);
    bell(c, o, 1568, t + 0.24, 0.08);
    chord(c, o, [784, 1047, 1319], t + 0.4, 0.08, 0.9, 0.12);
  },
  // A rest day, taken on purpose: a soft exhale.
  rest: (c, o, t) => {
    noise(c, o, t, 0.6, 0.06, 1400, 300, 0.7);
    tone(c, o, 392, t + 0.1, 0.5, 0.07, 'sine', 330);
  },
  // The day review is saved: a paper stamp.
  stamp: (c, o, t) => {
    noise(c, o, t, 0.06, 0.14, 900, 300, 0.9);
    kick(c, o, t, 0.4);
    tone(c, o, 1047, t + 0.07, 0.14, 0.07, 'triangle');
  },
  // Capture anywhere: camera snap + sparkle.
  capture: (c, o, t) => {
    noise(c, o, t, 0.03, 0.12, 4000, 2500, 1);
    noise(c, o, t + 0.07, 0.04, 0.08, 2000, 3500, 1);
    tone(c, o, 1568, t + 0.12, 0.12, 0.07, 'sine', 2093);
    tone(c, o, 2093, t + 0.22, 0.2, 0.06, 'sine', 2637);
  },
  // A focus block begins: a gong with a chime.
  focusStart: (c, o, t) => {
    bell(c, o, 196, t, 0.1);
    tone(c, o, 392, t + 0.05, 0.9, 0.08, 'sine', 370);
    tone(c, o, 1175, t + 0.1, 0.4, 0.06, 'sine');
  },
  // The block ends: two gentle notes.
  focusEnd: (c, o, t) => {
    tone(c, o, 1047, t, 0.25, 0.1, 'sine');
    tone(c, o, 784, t + 0.2, 0.45, 0.1, 'sine');
  },
  // "Start the day" ignition sweep.
  ignite: (c, o, t) => {
    noise(c, o, t, 0.25, 0.06, 400, 2600, 0.9);
    tone(c, o, 262, t, 0.25, 0.1, 'sawtooth', 784);
    tone(c, o, 784, t + 0.22, 0.3, 0.1, 'triangle', 1047);
  },
  // ---- v7 ----
  /** A photo was AI-verified: two rising notes and a sparkle. */
  verified: (c, o, t) => {
    tone(c, o, 660, t, 0.12, 0.09, 'sine');
    tone(c, o, 990, t + 0.1, 0.16, 0.09, 'sine');
    bell(c, o, 1980, t + 0.18, 0.05);
  },
  /** A reward / money saved: the classic two-pitch coin. */
  coin: (c, o, t) => {
    tone(c, o, 988, t, 0.07, 0.1, 'square');
    tone(c, o, 1319, t + 0.07, 0.32, 0.1, 'square');
  },
  /** A gentle, unmistakable "this is a reminder" two-tone (softer than the chime). */
  reminder: (c, o, t) => {
    tone(c, o, 880, t, 0.18, 0.07, 'sine');
    tone(c, o, 1175, t + 0.16, 0.26, 0.06, 'sine');
  },
  /** A soft checkbox / item done. */
  check: (c, o, t) => {
    noise(c, o, t, 0.03, 0.05, 1800, 2600, 1);
    tone(c, o, 1047, t + 0.02, 0.08, 0.06, 'sine');
  },
  /** A fast airy whoosh for sheets and page changes. */
  whoosh: (c, o, t) => noise(c, o, t, 0.22, 0.07, 500, 3200, 1.4),
  /** A short snare roll for the last seconds before a challenge / timer starts. */
  drumroll: (c, o, t) => {
    for (let i = 0; i < 8; i++) noise(c, o, t + i * 0.045, 0.035, 0.05 + i * 0.006, 900, 2200, 1);
    tone(c, o, 196, t + 0.36, 0.18, 0.1, 'triangle', 98);
  },
};

/** Plays a sound effect. Never throws; silent when effects are off or audio is unavailable. */
export function playSfx(name: SfxName, delayMs = 0): void {
  if (!enabled) return;
  const audio = ensure();
  if (!audio) return;
  try {
    detune = 0.96 + Math.random() * 0.08; // never the exact same pitch twice in a row
    const t = audio.ctx.currentTime + delayMs / 1000;
    RECIPES[name](audio.ctx, audio.master, t);
  } catch {
    // Audio is decoration — never let it break an action
  }
}

const sfx = { play: playSfx };

/** Installs the global soft tap on every button-like element (once). */
export function installSfxTaps(): void {
  if (tapListenerInstalled || typeof document === 'undefined') return;
  tapListenerInstalled = true;
  document.addEventListener(
    'pointerdown',
    (e) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const control = target.closest('button, [role="button"], [role="tab"], [role="switch"], [role="radio"], a, input[type="checkbox"], input[type="radio"], select');
      if (!control) return;
      const isSwitch = control.getAttribute('role') === 'switch' || (control as HTMLInputElement).type === 'checkbox';
      if (isSwitch) {
        const on = control.getAttribute('role') === 'switch' ? control.getAttribute('aria-checked') === 'true' : (control as HTMLInputElement).checked;
        playSfx(on ? 'toggleOff' : 'toggleOn');
        return;
      }
      const isTab = control.getAttribute('role') === 'tab' || control.getAttribute('role') === 'radio';
      playSfx(isTab ? 'pop' : 'tap');
    },
    { passive: true }
  );
}

export default sfx;
export type { SfxName };
