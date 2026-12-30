import React, { useEffect, useRef, useState } from 'react';
import { Bell, Pause, Play, RotateCcw, Sparkles, Volume2, VolumeX } from 'lucide-react';
import { CoreData } from '../types/core';
import {
  playTone,
  preloadGeminiSpeech,
  speakCoachSpeech,
  stopActiveSpeech,
  unlockAudio,
} from '../utils/audio';
import { toDateKey } from '../utils/date';

interface BreathingPageProps {
  data: CoreData;
  onOpenReminders: () => void;
}

const PATTERNS = [
  {
    id: 'box',
    name: 'Box Breathing',
    subtitle: 'Steady focus & calm nerves',
    phases: [
      { label: 'Inhale', seconds: 4, fromScale: 0.74, toScale: 1.24 },
      { label: 'Hold', seconds: 4, fromScale: 1.24, toScale: 1.24 },
      { label: 'Exhale', seconds: 4, fromScale: 1.24, toScale: 0.74 },
      { label: 'Hold', seconds: 4, fromScale: 0.74, toScale: 0.74 },
    ],
  },
  {
    id: '478',
    name: '4-7-8 Sleep',
    subtitle: 'Wind down before bed',
    phases: [
      { label: 'Inhale', seconds: 4, fromScale: 0.72, toScale: 1.24 },
      { label: 'Hold', seconds: 7, fromScale: 1.24, toScale: 1.24 },
      { label: 'Exhale', seconds: 8, fromScale: 1.24, toScale: 0.72 },
    ],
  },
  {
    id: 'energy',
    name: 'Energize',
    subtitle: 'Clean morning wake-up',
    phases: [
      { label: 'Inhale', seconds: 4, fromScale: 0.74, toScale: 1.25 },
      { label: 'Hold', seconds: 2, fromScale: 1.25, toScale: 1.25 },
      { label: 'Exhale', seconds: 4, fromScale: 1.25, toScale: 0.74 },
      { label: 'Rest', seconds: 2, fromScale: 0.74, toScale: 0.74 },
    ],
  },
  {
    id: 'sigh',
    name: 'Deep Sigh',
    subtitle: 'Fastest tension release',
    phases: [
      { label: 'Inhale', seconds: 3, fromScale: 0.72, toScale: 1.12 },
      { label: 'Top up', seconds: 1, fromScale: 1.12, toScale: 1.28 },
      { label: 'Exhale', seconds: 6, fromScale: 1.28, toScale: 0.7 },
    ],
  },
];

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

  // Local phone TTS fires instantly with zero preload; pre-warm cloud clips only when Gemini cloud mode is active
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
    };
  }, []);

  // 60fps real-time requestAnimationFrame loop for buttery orb scaling & SVG ring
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
          setTodayStats((s) => ({ cycles: s.cycles + 1, seconds: s.seconds + cycleSec }));
          const nextCycles = cyclesRef.current + 1;
          cyclesRef.current = nextCycles;
          setCycles(nextCycles);

          if (nextCycles >= targetCycles) {
            setRunning(false);
            phaseIdxRef.current = 0;
            setPhaseIdx(0);
            setSecLeft(activePattern.phases[0].seconds);
            setPhaseProgress(0);
            setOrbScale(0.92);
            setDoneMessage(`Completed ${targetCycles} calm cycles of ${activePattern.name}.`);
            if (data.settings.soundAlerts) playTone(523, 0.35, 0.06);
            if (voiceCue) {
              speakCoachSpeech(
                'Session complete. Well done.',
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

        if (data.settings.soundAlerts) {
          playTone(
            phase.label.includes('Inhale') || phase.label === 'Top up'
              ? 440
              : phase.label === 'Exhale'
              ? 329
              : 392,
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
  }, [running, patternIdx, targetCycles, data.settings, voiceCue]);

  const resetSession = (newPatternIdx = patternIdx) => {
    setRunning(false);
    stopActiveSpeech();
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
      // Start smoothly from the current progress point if paused mid-phase
      phaseStartMsRef.current = performance.now() - phaseProgress * current.seconds * 1000;
      if (data.settings.soundAlerts) playTone(440, 0.2, 0.05);
      if (voiceCue) {
        speakCoachSpeech(
          current.label,
          data.settings,
          'Soft, grounded, calm male breathing instructor',
          { isCue: true }
        ).catch(() => {});
      }
      setRunning(true);
    } else {
      stopActiveSpeech();
      setRunning(false);
    }
  };

  const ringRadius = 114;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringDashOffset = ringCircumference * (1 - phaseProgress);

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono text-teal-600 dark:text-teal-400">Breathing Sanctuary</p>
          <h1 className="mt-1 text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
            Guided Breathing
          </h1>
          <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
            60fps fluid breathing cadence synced in real time with lightweight male voice cues.
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenReminders}
          className="inline-flex items-center gap-2 px-4 h-11 rounded-2xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 self-start"
        >
          <Bell className="w-4 h-4 text-teal-500" />
          Schedule Breath Reminders
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Pattern Library */}
        <div className="lg:col-span-4 grid grid-cols-2 lg:grid-cols-1 gap-3">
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
                className={`text-left p-5 rounded-3xl border transition-all ${
                  active
                    ? 'bg-teal-600 border-teal-600 text-white shadow-lg shadow-teal-600/20'
                    : 'bg-white dark:bg-[#121820] border-slate-200 dark:border-slate-800 hover:border-teal-500/50'
                }`}
              >
                <p className={`text-xs font-mono tabular-nums ${active ? 'text-teal-100' : 'text-slate-400'}`}>
                  {p.phases.map((ph) => ph.seconds).join(' · ')} sec
                </p>
                <h2 className="mt-1 text-base font-semibold">{p.name}</h2>
                <p className={`mt-0.5 text-xs ${active ? 'text-teal-100/90' : 'text-slate-500 dark:text-slate-400'}`}>
                  {p.subtitle}
                </p>
              </button>
            );
          })}
        </div>

        {/* Centerpiece 60fps Breathing Orb Studio */}
        <section className="lg:col-span-8 bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-8 sm:p-10 flex flex-col items-center justify-center text-center gap-7">
          <div className="relative h-72 w-72 flex items-center justify-center">
            {/* Precision SVG Phase Arc */}
            <svg
              className="absolute inset-0 w-72 h-72 -rotate-90 pointer-events-none"
              viewBox="0 0 288 288"
            >
              <circle
                cx="144"
                cy="144"
                r={ringRadius}
                fill="none"
                stroke="currentColor"
                strokeWidth="3"
                className="text-slate-200/70 dark:text-slate-800"
              />
              <circle
                cx="144"
                cy="144"
                r={ringRadius}
                fill="none"
                stroke="currentColor"
                strokeWidth="5"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringDashOffset}
                className="text-teal-500 dark:text-teal-400"
              />
            </svg>

            {/* Outer Halo */}
            <div
              className="absolute h-52 w-52 rounded-full bg-teal-400/12 dark:bg-teal-400/12 will-change-transform"
              style={{ transform: `scale(${orbScale * 1.12})` }}
            />
            {/* Mid Aura */}
            <div
              className="absolute h-44 w-44 rounded-full bg-teal-500/22 dark:bg-teal-400/20 will-change-transform"
              style={{ transform: `scale(${orbScale * 1.0})` }}
            />
            {/* Core Breathing Sphere */}
            <div
              className="relative h-36 w-36 rounded-full bg-gradient-to-br from-teal-500 to-emerald-600 dark:from-teal-400 dark:to-emerald-500 shadow-2xl shadow-teal-500/30 flex flex-col items-center justify-center text-white dark:text-slate-950 will-change-transform"
              style={{ transform: `scale(${orbScale * 0.9})` }}
            >
              <span className="text-sm font-semibold tracking-wide">
                {running ? currentPhase.label : 'Ready'}
              </span>
              <span className="mt-0.5 text-4xl font-bold font-mono tabular-nums">
                {running ? secLeft : pattern.phases[0].seconds}
              </span>
            </div>
          </div>

          {/* Phase Sequence Breadcrumb */}
          <div className="flex flex-wrap items-center justify-center gap-2">
            {pattern.phases.map((ph, idx) => (
              <span
                key={`${ph.label}-${idx}`}
                className={`px-3 py-1 rounded-xl text-[11px] font-mono transition-colors ${
                  running && idx === phaseIdx
                    ? 'bg-teal-600 text-white font-semibold'
                    : 'bg-slate-100 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400'
                }`}
              >
                {ph.label} · {ph.seconds}s
              </span>
            ))}
          </div>

          <div className="space-y-2">
            <p className="text-sm font-mono tabular-nums text-slate-600 dark:text-slate-300">
              Cycle {cycles} / {targetCycles}
              {todayStats.cycles > 0 && (
                <span className="text-slate-400">
                  {' · '}
                  {todayStats.cycles} cycles ({Math.max(1, Math.round(todayStats.seconds / 60))}m) today
                </span>
              )}
            </p>
            <div className="flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>Cycles target:</span>
              {[4, 6, 10].map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setTargetCycles(c)}
                  className={`px-2.5 py-1 rounded-lg font-mono ${
                    targetCycles === c
                      ? 'bg-slate-900 text-white dark:bg-teal-500 dark:text-slate-950'
                      : 'bg-slate-100 dark:bg-slate-800'
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={toggle}
              className="h-13 px-8 rounded-2xl bg-teal-600 text-white text-sm font-semibold inline-flex items-center gap-2 hover:bg-teal-700 active:scale-95 transition"
            >
              {running ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              {running ? 'Pause' : 'Begin Session'}
            </button>
            <button
              type="button"
              onClick={() => resetSession(patternIdx)}
              aria-label="Reset session"
              className="h-13 w-13 rounded-2xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setVoiceCue((v) => !v)}
              className={`h-13 px-4 rounded-2xl border text-xs font-medium inline-flex items-center gap-2 transition-colors ${
                voiceCue
                  ? 'border-teal-600 bg-teal-50 text-teal-800 dark:bg-teal-950/40 dark:text-teal-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              {voiceCue ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              Male Coach Voice {voiceCue && voiceReady ? 'Ready' : ''}
            </button>
          </div>

          {doneMessage && (
            <p className="inline-flex items-center gap-1.5 text-sm font-medium text-teal-700 dark:text-teal-300">
              <Sparkles className="w-4 h-4" /> {doneMessage}
            </p>
          )}
        </section>
      </div>
    </div>
  );
};
