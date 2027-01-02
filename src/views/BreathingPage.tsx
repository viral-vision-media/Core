import React, { useEffect, useRef, useState } from 'react';
import { Bell, Pause, Play, RotateCcw, Sparkles, Volume2, VolumeX, Waves } from 'lucide-react';
import { CoreData } from '../types/core';
import {
  playBreathWave,
  playTone,
  preloadGeminiSpeech,
  speakCoachSpeech,
  stopActiveSpeech,
  stopBreathWave,
  unlockAudio,
} from '../utils/audio';
import { playSfx } from '../utils/sfx';
import { toDateKey } from '../utils/date';
import { on as busOn, onOrTakePending } from '../utils/appBus';
import { playByRequest, playProcedural, playTrack, stopMusic, tracksForScope, useMusicPlayer, getMusicState } from '../utils/music';

interface BreathingPageProps {
  data: CoreData;
  onOpenReminders: () => void;
}

interface BreathPhase {
  label: string;
  cue: string;
  kind: 'inhale' | 'exhale' | 'hold';
  seconds: number;
  fromScale: number;
  toScale: number;
}

interface BreathPattern {
  id: string;
  name: string;
  subtitle: string;
  accent: string;
  phases: BreathPhase[];
}

const PATTERNS: BreathPattern[] = [
  {
    id: 'box',
    name: 'Box Breathing',
    subtitle: 'Steady focus & calm nerves',
    accent: 'from-teal-500 to-emerald-600 dark:from-teal-400 dark:to-emerald-500',
    phases: [
      { label: 'Inhale', cue: 'Slowly through your nose', kind: 'inhale', seconds: 4, fromScale: 0.72, toScale: 1.24 },
      { label: 'Hold', cue: 'Relax shoulders & jaw', kind: 'hold', seconds: 4, fromScale: 1.24, toScale: 1.24 },
      { label: 'Exhale', cue: 'Smoothly through your mouth', kind: 'exhale', seconds: 4, fromScale: 1.24, toScale: 0.72 },
      { label: 'Hold', cue: 'Still & empty lungs', kind: 'hold', seconds: 4, fromScale: 0.72, toScale: 0.72 },
    ],
  },
  {
    id: '478',
    name: '4-7-8 Sleep',
    subtitle: 'Drop heart rate before bed',
    accent: 'from-indigo-500 to-cyan-600 dark:from-indigo-400 dark:to-cyan-500',
    phases: [
      { label: 'Inhale', cue: 'Quiet breath through nose', kind: 'inhale', seconds: 4, fromScale: 0.7, toScale: 1.24 },
      { label: 'Hold', cue: 'Soften eyes & forehead', kind: 'hold', seconds: 7, fromScale: 1.24, toScale: 1.24 },
      { label: 'Exhale', cue: 'Long whoosh out mouth', kind: 'exhale', seconds: 8, fromScale: 1.24, toScale: 0.7 },
    ],
  },
  {
    id: 'sigh',
    name: 'Deep Sigh',
    subtitle: 'Fastest stress & urge reset',
    accent: 'from-sky-500 to-teal-500 dark:from-sky-400 dark:to-teal-400',
    phases: [
      { label: 'Inhale', cue: 'Deep nasal inhale', kind: 'inhale', seconds: 3, fromScale: 0.7, toScale: 1.12 },
      { label: 'Top up', cue: 'Second sip of air', kind: 'inhale', seconds: 1, fromScale: 1.12, toScale: 1.28 },
      { label: 'Exhale', cue: 'Release everything slow', kind: 'exhale', seconds: 6, fromScale: 1.28, toScale: 0.68 },
    ],
  },
  {
    id: 'coherent',
    name: 'Coherent 5.5',
    subtitle: 'Heart-brain resonance flow',
    accent: 'from-emerald-500 to-teal-600 dark:from-emerald-400 dark:to-teal-500',
    phases: [
      { label: 'Inhale', cue: 'Expand belly gently', kind: 'inhale', seconds: 5.5, fromScale: 0.72, toScale: 1.25 },
      { label: 'Exhale', cue: 'Let ribs melt down', kind: 'exhale', seconds: 5.5, fromScale: 1.25, toScale: 0.72 },
    ],
  },
  {
    id: 'energy',
    name: 'Energize',
    subtitle: 'Clean morning wake-up',
    accent: 'from-amber-500 to-orange-500 dark:from-amber-400 dark:to-orange-400',
    phases: [
      { label: 'Inhale', cue: 'Crisp full chest lift', kind: 'inhale', seconds: 4, fromScale: 0.74, toScale: 1.26 },
      { label: 'Hold', cue: 'Feel alert & upright', kind: 'hold', seconds: 2, fromScale: 1.26, toScale: 1.26 },
      { label: 'Exhale', cue: 'Clear out grogginess', kind: 'exhale', seconds: 4, fromScale: 1.26, toScale: 0.74 },
      { label: 'Rest', cue: 'Reset posture', kind: 'hold', seconds: 2, fromScale: 0.74, toScale: 0.74 },
    ],
  },
  {
    id: 'bedrest',
    name: 'Bed Release',
    subtitle: 'Unwind anxiety off phone',
    accent: 'from-slate-600 to-teal-600 dark:from-slate-500 dark:to-teal-500',
    phases: [
      { label: 'Inhale', cue: 'Breathe into lower ribs', kind: 'inhale', seconds: 4, fromScale: 0.72, toScale: 1.22 },
      { label: 'Hold', cue: 'Unclench hands & neck', kind: 'hold', seconds: 2, fromScale: 1.22, toScale: 1.22 },
      { label: 'Exhale', cue: 'Let thoughts drift off', kind: 'exhale', seconds: 6, fromScale: 1.22, toScale: 0.7 },
    ],
  },
];

const MeditationMusicBar: React.FC<{ data: CoreData }> = ({ data }) => {
  const player = useMusicPlayer();
  // v7: yoga and breathing share the yoga section (yoga stations + meditation tracks).
  const queue = [...tracksForScope(data.musicTracks, 'yoga'), ...tracksForScope(data.musicTracks, 'meditation').filter((t) => t.scope === 'meditation')];
  const playingCalm = player.source === 'procedural' && player.kind === 'calm';
  return (
    <div className="rounded-2xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-3 flex flex-wrap items-center gap-2">
      <div className="mr-auto min-w-0">
        <p className="text-sm font-bold text-slate-900 dark:text-white">Meditation music</p>
        <p className="text-[11px] text-slate-500 dark:text-slate-400">{player.source === 'none' ? 'Starts with the session.' : player.source === 'track' ? `Playing "${player.trackName}"` : 'Calm Mind procedural mix'}</p>
      </div>
      <button type="button" onClick={() => (playingCalm ? stopMusic() : playProcedural('calm'))} className={`h-9 px-3 rounded-xl text-[11px] font-semibold transition ${playingCalm ? 'bg-teal-600 text-white' : 'bg-slate-900 text-white dark:bg-teal-500 dark:text-slate-950'}`}>{playingCalm ? 'Stop Calm Mind' : 'Calm Mind mix'}</button>
      {queue.slice(0, 3).map((t) => {
        const on = player.source === 'track' && player.trackId === t.id;
        return (
          <button key={t.id} type="button" onClick={() => void playTrack(t, queue)} className={`h-9 max-w-[140px] truncate px-2.5 rounded-xl border text-[11px] font-medium transition ${on ? 'border-teal-500 text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/40' : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'}`}>{t.name}</button>
        );
      })}
    </div>
  );
};

function easeInOutSine(t: number): number {
  return -(Math.cos(Math.PI * t) - 1) / 2;
}

export const BreathingPage: React.FC<BreathingPageProps> = ({ data, onOpenReminders }) => {
  const [patternIdx, setPatternIdx] = useState(0);
  const [running, setRunning] = useState(false);
  const [phaseIdx, setPhaseIdx] = useState(0);
  const [secLeft, setSecLeft] = useState(PATTERNS[0].phases[0].seconds);
  const [phaseProgress, setPhaseProgress] = useState(0);
  const [orbScale, setOrbScale] = useState(0.9);
  const [cycles, setCycles] = useState(0);
  const [targetCycles, setTargetCycles] = useState(6);
  const [voiceCue, setVoiceCue] = useState(true);
  const [waveSound, setWaveSound] = useState(true);
  const [voiceReady, setVoiceReady] = useState(false);
  const [doneMessage, setDoneMessage] = useState('');

  const todayKey = toDateKey();
  const [todayStats, setTodayStats] = useState<{ cycles: number; seconds: number }>(() => {
    try {
      const raw = localStorage.getItem(`core_breath_${toDateKey()}`);
      if (raw) {
        const parsed = JSON.parse(raw) as { cycles?: number; seconds?: number };
        return { cycles: Number(parsed.cycles) || 0, seconds: Number(parsed.seconds) || 0 };
      }
    } catch {
      // Ignore storage read errors
    }
    return { cycles: 0, seconds: 0 };
  });

  const phaseIdxRef = useRef(0);
  const cyclesRef = useRef(0);
  const phaseStartMsRef = useRef<number>(0);

  const pattern = PATTERNS[patternIdx];
  const currentPhase = pattern.phases[phaseIdx] || pattern.phases[0];

  useEffect(() => {
    try {
      localStorage.setItem(`core_breath_${todayKey}`, JSON.stringify(todayStats));
    } catch {
      // Ignore storage write errors
    }
  }, [todayKey, todayStats]);

  useEffect(() => {
    if (!voiceCue) return;
    if ((data.settings.ttsEngine || 'local') === 'local') {
      setVoiceReady(true);
      return;
    }
    let cancelled = false;
    const phrases = Array.from(
      new Set([
        ...pattern.phases.map((p) => p.label),
        'Session complete. Well done.',
      ])
    );
    preloadGeminiSpeech(
      phrases,
      data.settings.voiceName,
      'Soft, grounded, calm male breathing instructor',
      data.settings.ttsEngine || 'local'
    )
      .then(() => {
        if (!cancelled) setVoiceReady(true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pattern, voiceCue, data.settings.voiceName, data.settings.ttsEngine]);

  useEffect(() => {
    return () => {
      stopActiveSpeech();
      stopBreathWave();
    };
  }, []);

  // 60fps real-time requestAnimationFrame loop synced to organic breath waves
  useEffect(() => {
    if (!running) return;
    let rafId = 0;

    const tick = () => {
      const activePattern = PATTERNS[patternIdx];
      let idx = phaseIdxRef.current;
      let phase = activePattern.phases[idx] || activePattern.phases[0];
      const now = performance.now();
      let elapsedSec = (now - phaseStartMsRef.current) / 1000;

      if (elapsedSec >= phase.seconds) {
        const nextIdx = (idx + 1) % activePattern.phases.length;
        if (nextIdx === 0) {
          const cycleSec = activePattern.phases.reduce((sum, p) => sum + p.seconds, 0);
          setTodayStats((s) => ({ cycles: s.cycles + 1, seconds: s.seconds + Math.round(cycleSec) }));
          const nextCycles = cyclesRef.current + 1;
          cyclesRef.current = nextCycles;
          setCycles(nextCycles);

          if (nextCycles >= targetCycles) {
            setRunning(false);
            stopBreathWave();
            phaseIdxRef.current = 0;
            setPhaseIdx(0);
            setSecLeft(activePattern.phases[0].seconds);
            setPhaseProgress(0);
            setOrbScale(0.92);
            setDoneMessage(`Completed ${targetCycles} calm cycles of ${activePattern.name}.`);
            if (data.settings.soundAlerts) playTone(523, 0.38, 0.06);
            if (voiceCue) {
              speakCoachSpeech(
                'Session complete. Notice how calm your chest feels now.',
                data.settings,
                'Soft, grounded, calm male breathing instructor',
                { isCue: true }
              ).catch(() => {});
            }
            return;
          }
        }

        idx = nextIdx;
        phaseIdxRef.current = nextIdx;
        setPhaseIdx(nextIdx);
        phase = activePattern.phases[nextIdx];
        phaseStartMsRef.current = now;
        elapsedSec = 0;

        if (waveSound) {
          playBreathWave(phase.kind, phase.seconds);
          if (phase.kind === 'inhale') playSfx('breathIn');
          else if (phase.kind === 'exhale') playSfx('breathOut');
        } else if (data.settings.soundAlerts) {
          playTone(
            phase.kind === 'inhale' ? 440 : phase.kind === 'exhale' ? 329 : 392,
            0.22,
            0.045
          );
        }
        if (voiceCue) {
          speakCoachSpeech(
            phase.label,
            data.settings,
            'Soft, grounded, calm male breathing instructor',
            { isCue: true }
          ).catch(() => {});
        }
      }

      const rawProg = Math.min(1, Math.max(0, elapsedSec / phase.seconds));
      const eased = easeInOutSine(rawProg);
      const nextScale = phase.fromScale + (phase.toScale - phase.fromScale) * eased;
      const nextSecLeft = Math.max(1, Math.ceil(phase.seconds - elapsedSec));

      setPhaseProgress(rawProg);
      setOrbScale(nextScale);
      setSecLeft((prev) => (prev === nextSecLeft ? prev : nextSecLeft));

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [running, patternIdx, targetCycles, data.settings, voiceCue, waveSound]);

  const resetSession = (newPatternIdx = patternIdx) => {
    setRunning(false);
    stopActiveSpeech();
    stopBreathWave();
    setDoneMessage('');
    phaseIdxRef.current = 0;
    cyclesRef.current = 0;
    setPhaseIdx(0);
    setCycles(0);
    setPhaseProgress(0);
    setOrbScale(0.9);
    setSecLeft(PATTERNS[newPatternIdx].phases[0].seconds);
  };

  const toggle = () => {
    unlockAudio();
    setDoneMessage('');
    if (!running) {
      if (cyclesRef.current >= targetCycles) {
        cyclesRef.current = 0;
        setCycles(0);
      }
      phaseIdxRef.current = phaseIdx;
      const current = pattern.phases[phaseIdx] || pattern.phases[0];
      const remaining = current.seconds * (1 - phaseProgress);
      phaseStartMsRef.current = performance.now() - phaseProgress * current.seconds * 1000;
      if (waveSound) {
        playBreathWave(current.kind, remaining);
      } else if (data.settings.soundAlerts) {
        playTone(440, 0.2, 0.05);
      }
      if (voiceCue) {
        speakCoachSpeech(
          current.label,
          data.settings,
          'Soft, grounded, calm male breathing instructor',
          { isCue: true }
        ).catch(() => {});
      }
      // v2: meditation-scope music starts with the session (uploaded track, else the Calm Mind mix).
      if (data.settings.autoWorkoutMusic !== false && getMusicState().source === 'none') {
        playByRequest({ scope: 'yoga' }, data.musicTracks);
      }
      setRunning(true);
    } else {
      stopActiveSpeech();
      stopBreathWave();
      setRunning(false);
    }
  };
  // Latest toggle for the replayed launch event (kept in a ref so the effect never holds a stale closure).
  const toggleRef = useRef(toggle);
  toggleRef.current = toggle;

  // v2: the agent's start_breathing tool selects a pattern and cycle count here.
  useEffect(() => {
    const off = onOrTakePending('breathingLaunch', ({ patternIdx, cycles, autoStart }) => {
      const idx = patternIdx === null ? 0 : Math.max(0, Math.min(PATTERNS.length - 1, patternIdx));
      setPatternIdx(idx);
      resetSession(idx);
      if (cycles) setTargetCycles(cycles);
      setDoneMessage(`Coach picked ${PATTERNS[idx].name}${cycles ? ` · ${cycles} cycles` : ''}.${autoStart ? '' : ' Tap start when ready.'}`);
      // v9: "Start 2m Breath" on Home really starts the session.
      if (autoStart) window.setTimeout(() => toggleRef.current(), 350);
    });
    return off;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ringRadius = 122;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringDashOffset = ringCircumference * (1 - phaseProgress);
  const angleRad = phaseProgress * Math.PI * 2 - Math.PI / 2;
  const dotX = 148 + ringRadius * Math.cos(angleRad);
  const dotY = 148 + ringRadius * Math.sin(angleRad);
  const breathDepthPct = Math.round(Math.min(100, Math.max(0, ((orbScale - 0.68) / 0.6) * 100)));

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono text-teal-600 dark:text-teal-400">
            Breathing Sanctuary · Real-Time Sound Waves
          </p>
          <h1 className="mt-1 text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
            Guided Breathing
          </h1>
          <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
            Organic 60fps expansion paired with synthesized airflow waves and calm local male voice cues.
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenReminders}
          className="inline-flex items-center gap-2 px-4 h-11 rounded-2xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 self-start whitespace-nowrap shrink-0"
        >
          <Bell className="w-4 h-4 text-teal-500" />
          Breath Reminders
        </button>
      </div>

      <MeditationMusicBar data={data} />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Pattern Library */}
        <div className="lg:col-span-4 grid grid-cols-2 lg:grid-cols-1 gap-2.5">
          {PATTERNS.map((p, i) => {
            const active = i === patternIdx;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setPatternIdx(i);
                  resetSession(i);
                }}
                className={`text-left p-4 rounded-2xl border transition-all ${
                  active
                    ? 'bg-teal-600 border-teal-600 text-white shadow-lg shadow-teal-600/20'
                    : 'bg-white dark:bg-[#121820] border-slate-200 dark:border-slate-800 hover:border-teal-500/50'
                }`}
              >
                <p className={`text-[11px] font-mono tabular-nums ${active ? 'text-teal-100' : 'text-slate-400'}`}>
                  {p.phases.map((ph) => ph.seconds).join(' · ')}s
                </p>
                <h2 className="mt-0.5 text-sm sm:text-base font-semibold">{p.name}</h2>
                <p className={`mt-0.5 text-xs ${active ? 'text-teal-100/90' : 'text-slate-500 dark:text-slate-400'}`}>
                  {p.subtitle}
                </p>
              </button>
            );
          })}
        </div>

        {/* Centerpiece Realistic Organic Breathing Studio */}
        <section className="lg:col-span-8 bg-white dark:bg-[#0E151E] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-10 flex flex-col items-center justify-center text-center gap-6 relative overflow-hidden">
          {/* Subtle Ambient Radial Mood Glow */}
          <div
            className="pointer-events-none absolute inset-0 transition-opacity duration-500"
            style={{
              background:
                'radial-gradient(circle at 50% 42%, rgba(20, 184, 166, 0.14), transparent 62%)',
              opacity: running ? 0.45 + (breathDepthPct / 100) * 0.55 : 0.35,
            }}
          />

          <div className="relative h-74 w-74 flex items-center justify-center">
            {/* Precision SVG Phase Arc + Moving Breath Beacon */}
            <svg
              className="absolute inset-0 w-full h-full pointer-events-none"
              viewBox="0 0 296 296"
            >
              <g className="-rotate-90 origin-center">
                <circle
                  cx="148"
                  cy="148"
                  r={ringRadius}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  className="text-slate-200/80 dark:text-slate-800"
                />
                <circle
                  cx="148"
                  cy="148"
                  r={ringRadius}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="5"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringDashOffset}
                  className="text-teal-500 dark:text-teal-400"
                />
              </g>
              {running && (
                <circle
                  cx={dotX}
                  cy={dotY}
                  r="6"
                  className="fill-teal-500 dark:fill-teal-300"
                />
              )}
            </svg>

            {/* v5 airflow — specks that stream in as you inhale and drift out as you exhale */}
            <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 296 296" aria-hidden="true">
              {Array.from({ length: 28 }).map((_, i) => {
                const angle = (i / 28) * Math.PI * 2 + (i % 3) * 0.17;
                const kind = running ? currentPhase.kind : 'exhale';
                // 0 = far edge, 1 = at the orb. Inhale pulls specks in; exhale pushes them out.
                const t = kind === 'inhale' ? 1 - phaseProgress : kind === 'exhale' ? phaseProgress : 0.5 + Math.sin(phaseProgress * Math.PI * 2) * 0.08;
                const stagger = ((i * 37) % 100) / 100; // per-speck offset so the stream is not a ring
                const tt = Math.min(1, Math.max(0, t * 0.85 + stagger * 0.15));
                const r = 148 + 138 - tt * 112;
                const x = 148 + Math.cos(angle) * r;
                const y = 148 + Math.sin(angle) * r;
                const opacity = running ? (kind === 'hold' ? 0.5 : 0.15 + 0.75 * Math.sin(tt * Math.PI)) : 0.12;
                const size = 1.6 + ((i * 13) % 5) * 0.5;
                return <circle key={i} cx={x} cy={y} r={size} className="fill-teal-400 dark:fill-cyan-300" style={{ opacity }} />;
              })}
            </svg>

            {/* Layered Organic Lung / Lotus Petals */}
            {[0, 30, 60].map((deg) => (
              <div
                key={deg}
                className="absolute h-44 w-44 rounded-[42%_58%_54%_46%/48%_44%_56%_52%] bg-teal-400/12 dark:bg-teal-400/10 border border-teal-400/20 will-change-transform"
                style={{
                  transform: `rotate(${deg + phaseProgress * 18}deg) scale(${orbScale * (1.02 + deg * 0.002)})`,
                }}
              />
            ))}

            {/* Soft Outer Mist Halo */}
            <div
              className="absolute h-52 w-52 rounded-full bg-teal-400/14 dark:bg-cyan-400/10 blur-xl will-change-transform"
              style={{ transform: `scale(${orbScale * 1.15})` }}
            />

            {/* Mid Fluid Ring */}
            <div
              className="absolute h-42 w-42 rounded-full bg-teal-500/22 dark:bg-teal-400/18 will-change-transform"
              style={{ transform: `scale(${orbScale * 1.0})` }}
            />

            {/* Core Breathing Sphere */}
            <div
              className={`relative h-36 w-36 rounded-full bg-gradient-to-br ${pattern.accent} shadow-2xl shadow-teal-500/30 flex flex-col items-center justify-center text-white dark:text-slate-950 will-change-transform`}
              style={{ transform: `scale(${orbScale * 0.9})` }}
            >
              <span className="text-xs font-semibold tracking-wider uppercase">
                {running ? currentPhase.label : 'Ready'}
              </span>
              <span className="mt-0.5 text-4xl font-bold font-mono tabular-nums leading-none">
                {running ? Math.ceil(secLeft) : Math.ceil(pattern.phases[0].seconds)}
              </span>
            </div>
          </div>

          {/* Live Technique Cue & Lung Capacity Gauge */}
          <div className="relative z-10 max-w-sm space-y-2">
            <p className="text-base font-semibold text-slate-900 dark:text-white">
              {running ? currentPhase.cue : 'Sit tall, drop your shoulders, and unclench your jaw.'}
            </p>
            <div className="flex items-center justify-center gap-3 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              <span>Lung fill {running ? breathDepthPct : 0}%</span>
              <span>·</span>
              <span>Cycle {cycles} / {targetCycles}</span>
              {todayStats.cycles > 0 && (
                <>
                  <span>·</span>
                  <span>{Math.max(1, Math.round(todayStats.seconds / 60))}m today</span>
                </>
              )}
            </div>
          </div>

          {/* Phase Sequence */}
          <div className="relative z-10 flex flex-wrap items-center justify-center gap-2 text-xs font-mono">
            {pattern.phases.map((ph, idx) => (
              <span
                key={`${ph.label}-${idx}`}
                className={`px-3 py-1 rounded-xl transition-colors ${
                  running && idx === phaseIdx
                    ? 'bg-teal-600 text-white font-semibold'
                    : 'bg-slate-100 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400'
                }`}
              >
                {ph.label} {ph.seconds}s
              </span>
            ))}
          </div>

          {/* Target Cycles Selector */}
          <div className="relative z-10 flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>Cycles:</span>
            {[4, 6, 10, 15].map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setTargetCycles(c)}
                className={`h-8 px-3 rounded-lg font-mono tabular-nums ${
                  targetCycles === c
                    ? 'bg-slate-900 text-white dark:bg-teal-500 dark:text-slate-950 font-semibold'
                    : 'bg-slate-100 dark:bg-slate-800'
                }`}
              >
                {c}
              </button>
            ))}
          </div>

          {/* Studio Controls */}
          <div className="relative z-10 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={toggle}
              className="h-12 px-7 rounded-2xl bg-teal-600 text-white text-sm font-semibold inline-flex items-center gap-2 hover:bg-teal-700 active:scale-95 transition whitespace-nowrap shrink-0"
            >
              {running ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              {running ? 'Pause' : 'Begin Session'}
            </button>
            <button
              type="button"
              onClick={() => resetSession(patternIdx)}
              aria-label="Reset session"
              className="h-12 w-12 rounded-2xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setWaveSound((w) => {
                  if (w) stopBreathWave();
                  return !w;
                });
              }}
              className={`h-12 px-4 rounded-2xl border text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                waveSound
                  ? 'border-cyan-500 bg-cyan-50 text-cyan-800 dark:bg-cyan-950/40 dark:text-cyan-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Waves className="w-4 h-4" />
              Air Waves {waveSound ? 'ON' : 'OFF'}
            </button>
            <button
              type="button"
              onClick={() => setVoiceCue((v) => !v)}
              className={`h-12 px-4 rounded-2xl border text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                voiceCue
                  ? 'border-teal-600 bg-teal-50 text-teal-800 dark:bg-teal-950/40 dark:text-teal-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              {voiceCue ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              Voice {voiceCue && voiceReady ? 'ON' : 'OFF'}
            </button>
          </div>

          {doneMessage && (
            <p className="relative z-10 inline-flex items-center gap-1.5 text-sm font-medium text-teal-700 dark:text-teal-300">
              <Sparkles className="w-4 h-4" /> {doneMessage}
            </p>
          )}
        </section>
      </div>
    </div>
  );
};
