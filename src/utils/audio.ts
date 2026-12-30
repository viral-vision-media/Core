import { VoiceName } from '../types/core';

export function playTone(freq = 528, duration = 0.25, volume = 0.07) {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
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
    window.setTimeout(() => ctx.close().catch(() => {}), duration * 1000 + 200);
  } catch {
    // Ignore when blocked or unsupported
  }
}

export function playReminderChime() {
  playTone(523.25, 0.28, 0.07);
  window.setTimeout(() => playTone(659.25, 0.4, 0.06), 160);
}

export function playHourlyChime() {
  playTone(440, 0.35, 0.045);
  window.setTimeout(() => playTone(554.37, 0.55, 0.04), 220);
}

export function playBatteryAlertTone() {
  playTone(392, 0.2, 0.06);
  window.setTimeout(() => playTone(311.13, 0.32, 0.06), 210);
}

// Unstoppable Morning Alarm loop — escalates slightly in tempo and volume over time
let alarmIntervalId: number | null = null;
let alarmStartedAt = 0;

export function startAlarmSound() {
  stopAlarmSound();
  alarmStartedAt = Date.now();
  const ring = () => {
    const elapsedMin = (Date.now() - alarmStartedAt) / 60000;
    const boost = Math.min(0.14, elapsedMin * 0.015);
    const vol = Math.min(0.28, 0.14 + boost);
    playTone(587.33, 0.25, vol);
    window.setTimeout(() => playTone(783.99, 0.25, vol), 210);
    window.setTimeout(() => playTone(1046.5, 0.36, vol), 420);
    if (elapsedMin >= 2) {
      window.setTimeout(() => playTone(880, 0.22, vol), 820);
      window.setTimeout(() => playTone(1174.66, 0.32, vol), 1040);
    }
  };
  ring();
  alarmIntervalId = window.setInterval(ring, 1900);
}

export function stopAlarmSound() {
  if (alarmIntervalId !== null) {
    window.clearInterval(alarmIntervalId);
    alarmIntervalId = null;
  }
}

// Offline Web Audio Ambient Soundscapes for Sleep & Meditation Zone
export type AmbientSoundId = 'none' | 'rain' | 'ocean' | 'brown' | 'drone';

let ambientCtx: AudioContext | null = null;
let ambientNodes: AudioNode[] = [];
let ambientGain: GainNode | null = null;

export function setAmbientVolume(volume: number) {
  if (ambientGain && ambientCtx) {
    ambientGain.gain.setTargetAtTime(Math.max(0, Math.min(1, volume)) * 0.28, ambientCtx.currentTime, 0.15);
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
      // Warm harmonic meditation chord (108 Hz + 162 Hz + 216 Hz)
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

    // Generate 3s looping noise buffer for rain, ocean, or brown noise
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
      // Slow wave swell LFO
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

let activeAudio: HTMLAudioElement | null = null;

export function stopActiveSpeech() {
  if (activeAudio) {
    activeAudio.pause();
    activeAudio.currentTime = 0;
    activeAudio = null;
  }
}

export async function speakWithGemini(
  text: string,
  voice: VoiceName = 'Charon',
  style = 'Deep, calm, authoritative, grounded male Stoic mentor voice'
): Promise<HTMLAudioElement> {
  stopActiveSpeech();
  const res = await fetch('/api/voice/speak', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, voice, style }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Voice playback failed.' }));
    throw new Error(err.error || 'Voice playback failed.');
  }

  const data = (await res.json()) as { audioBase64: string; mimeType?: string };
  const audio = new Audio(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
  activeAudio = audio;
  audio.onended = () => {
    if (activeAudio === audio) activeAudio = null;
  };
  await audio.play();
  return audio;
}

// Instant ZERO-TOKEN local male voice cue for live rep counting (1, 2, 3, Hold, Finish)
export function stopCoachCue() {
  try {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  } catch {
    // Ignore
  }
}

export function speakCoachCue(text: string, rate = 1.04, pitch = 0.86) {
  try {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'en-US';
    utter.rate = rate;
    utter.pitch = pitch;
    const voices = window.speechSynthesis.getVoices();
    const maleHint = /(david|mark|george|daniel|ryan|guy|alex|fred|matt|james|male|aaron|oliver)/i;
    const picked =
      voices.find((v) => v.lang.startsWith('en') && maleHint.test(v.name)) ||
      voices.find((v) => v.lang.startsWith('en-US')) ||
      voices.find((v) => v.lang.startsWith('en'));
    if (picked) utter.voice = picked;
    window.speechSynthesis.speak(utter);
  } catch {
    // Ignore when blocked
  }
}
