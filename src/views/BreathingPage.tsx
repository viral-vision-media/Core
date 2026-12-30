import React, { useEffect, useState } from 'react';
import { Bell, Pause, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import { CoreData } from '../types/core';
import { playTone, speakWithGemini, stopActiveSpeech } from '../utils/audio';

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
      { label: 'Inhale', seconds: 4, scale: 1.24 },
      { label: 'Hold', seconds: 4, scale: 1.24 },
      { label: 'Exhale', seconds: 4, scale: 0.72 },
      { label: 'Hold', seconds: 4, scale: 0.72 },
    ],
  },
  {
    id: '478',
    name: '4-7-8 Sleep',
    subtitle: 'Wind down before bed',
    phases: [
      { label: 'Inhale', seconds: 4, scale: 1.24 },
      { label: 'Hold', seconds: 7, scale: 1.24 },
      { label: 'Exhale', seconds: 8, scale: 0.68 },
    ],
  },
  {
    id: 'energy',
    name: 'Energize',
    subtitle: 'Clean morning wake-up',
    phases: [
      { label: 'Inhale', seconds: 4, scale: 1.24 },
      { label: 'Hold', seconds: 2, scale: 1.24 },
      { label: 'Exhale', seconds: 4, scale: 0.72 },
      { label: 'Rest', seconds: 2, scale: 0.72 },
    ],
  },
  {
    id: 'sigh',
    name: 'Deep Sigh',
    subtitle: 'Fastest tension release',
    phases: [
      { label: 'Inhale', seconds: 3, scale: 1.15 },
      { label: 'Top up', seconds: 1, scale: 1.28 },
      { label: 'Exhale', seconds: 6, scale: 0.68 },
    ],
  },
];

export const BreathingPage: React.FC<BreathingPageProps> = ({ data, onOpenReminders }) => {
  const [patternIdx, setPatternIdx] = useState(0);
  const [running, setRunning] = useState(false);
  const [phaseIdx, setPhaseIdx] = useState(0);
  const [secLeft, setSecLeft] = useState(PATTERNS[0].phases[0].seconds);
  const [cycles, setCycles] = useState(0);
  const [targetCycles, setTargetCycles] = useState(6);
  const [voiceCue, setVoiceCue] = useState(false);
  const [doneMessage, setDoneMessage] = useState('');

  const pattern = PATTERNS[patternIdx];
  const currentPhase = pattern.phases[phaseIdx] || pattern.phases[0];

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      setSecLeft((prev) => {
        if (prev <= 1) {
          const nextIdx = (phaseIdx + 1) % pattern.phases.length;
          if (nextIdx === 0) {
            const nextCycles = cycles + 1;
            setCycles(nextCycles);
            if (nextCycles >= targetCycles) {
              setRunning(false);
              setDoneMessage(`Completed ${targetCycles} calm cycles of ${pattern.name}.`);
              if (data.settings.soundAlerts) playTone(523, 0.35, 0.06);
              return pattern.phases[0].seconds;
            }
          }
          setPhaseIdx(nextIdx);
          const nextPhase = pattern.phases[nextIdx];
          if (data.settings.soundAlerts) {
            playTone(nextPhase.label.includes('Inhale') ? 440 : nextPhase.label === 'Exhale' ? 329 : 392, 0.24, 0.05);
          }
          if (voiceCue) {
            speakWithGemini(nextPhase.label, data.settings.voiceName, 'Soft, calm breathing guide').catch(() => {});
          }
          return nextPhase.seconds;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [running, phaseIdx, cycles, targetCycles, pattern, data.settings.soundAlerts, data.settings.voiceName, voiceCue]);

  const toggle = () => {
    setDoneMessage('');
    if (!running) {
      if (cycles >= targetCycles) setCycles(0);
      if (data.settings.soundAlerts) playTone(440, 0.2, 0.05);
      if (voiceCue) {
        speakWithGemini(currentPhase.label, data.settings.voiceName, 'Soft, calm breathing guide').catch(() => {});
      }
      setRunning(true);
    } else {
      stopActiveSpeech();
      setRunning(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono text-teal-600 dark:text-teal-400">Breathing Sanctuary</p>
          <h1 className="mt-1 text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
            Guided Breathing
          </h1>
          <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
            Follow the expanding orb to lower stress and sharpen focus in two minutes.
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
                  setRunning(false);
                  stopActiveSpeech();
                  setDoneMessage('');
                  setPatternIdx(i);
                  setPhaseIdx(0);
                  setSecLeft(p.phases[0].seconds);
                  setCycles(0);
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

        {/* Centerpiece Breathing Orb Studio */}
        <section className="lg:col-span-8 bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-8 sm:p-10 flex flex-col items-center justify-center text-center gap-8">
          <div className="relative h-72 w-72 flex items-center justify-center">
            <div
              className="absolute h-56 w-56 rounded-full bg-teal-400/12 dark:bg-teal-400/12 transition-transform ease-in-out"
              style={{
                transform: `scale(${running ? currentPhase.scale * 1.15 : 0.92})`,
                transitionDuration: `${running ? currentPhase.seconds : 0.8}s`,
              }}
            />
            <div
              className="absolute h-48 w-48 rounded-full bg-teal-500/22 dark:bg-teal-400/20 transition-transform ease-in-out"
              style={{
                transform: `scale(${running ? currentPhase.scale * 1.02 : 0.88})`,
                transitionDuration: `${running ? currentPhase.seconds : 0.8}s`,
              }}
            />
            <div
              className="relative h-36 w-36 rounded-full bg-gradient-to-br from-teal-500 to-emerald-600 dark:from-teal-400 dark:to-emerald-500 shadow-2xl shadow-teal-500/30 flex flex-col items-center justify-center text-white dark:text-slate-950 transition-transform ease-in-out"
              style={{
                transform: `scale(${running ? currentPhase.scale * 0.92 : 0.96})`,
                transitionDuration: `${running ? currentPhase.seconds : 0.8}s`,
              }}
            >
              <span className="text-sm font-semibold">
                {running ? currentPhase.label : 'Ready'}
              </span>
              <span className="mt-0.5 text-4xl font-bold font-mono tabular-nums">
                {running ? secLeft : pattern.phases[0].seconds}
              </span>
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-sm font-mono tabular-nums text-slate-600 dark:text-slate-300">
              Cycle {cycles} / {targetCycles}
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
              onClick={() => {
                setRunning(false);
                stopActiveSpeech();
                setDoneMessage('');
                setPhaseIdx(0);
                setSecLeft(pattern.phases[0].seconds);
                setCycles(0);
              }}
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
              AI Voice Guide
            </button>
          </div>

          {doneMessage && (
            <p className="text-sm font-medium text-teal-700 dark:text-teal-300">{doneMessage}</p>
          )}
        </section>
      </div>
    </div>
  );
};
