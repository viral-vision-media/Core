import React, { useEffect, useState } from 'react';
import { BedDouble, CheckCircle2, Droplets, Footprints, Play, Sun, Volume2, X } from 'lucide-react';
import { UserSettings } from '../types/core';
import { playTone, speakCoachSpeech, stopActiveSpeech, unlockAudio } from '../utils/audio';

interface BedEscapeModalProps {
  open: boolean;
  settings: UserSettings;
  onClose: () => void;
  onComplete: () => void;
}

const STEPS = [
  {
    start: 0,
    end: 15,
    title: 'Feet flat on the floor',
    detail: 'Do not negotiate with the pillow. Drop both feet onto the cold floor right now.',
    voice: 'Put the phone down and put both feet flat on the floor right now. No negotiating.',
    icon: Footprints,
  },
  {
    start: 15,
    end: 30,
    title: 'Stand up & open a window',
    detail: 'Open curtains or a window wide. Let bright daylight and fresh air hit your face.',
    voice: 'Stand straight up. Open the curtain or window and let real daylight hit your face.',
    icon: Sun,
  },
  {
    start: 30,
    end: 45,
    title: 'Splash cold water on face',
    detail: 'Walk to the sink or bathroom. Rinse your eyes and wrists with cool water.',
    voice: 'Walk out of reach of the bed. Splash cold water on your face to wake your nervous system.',
    icon: Droplets,
  },
  {
    start: 45,
    end: 60,
    title: 'Leave the bed zone',
    detail: 'Pull the blanket straight in 5 seconds and step into another area. You broke the loop.',
    voice: 'Straighten the blanket and step away from the bed. You just broke the loop. Keep moving.',
    icon: CheckCircle2,
  },
];

export const BedEscapeModal: React.FC<BedEscapeModalProps> = ({
  open,
  settings,
  onClose,
  onComplete,
}) => {
  const [elapsed, setElapsed] = useState(0);
  const [running, setRunning] = useState(false);
  const [lastSpokenStep, setLastSpokenStep] = useState(-1);

  const stepIdx = Math.min(STEPS.length - 1, Math.floor(elapsed / 15));
  const activeStep = STEPS[stepIdx];
  const remaining = Math.max(0, 60 - elapsed);
  const done = elapsed >= 60;

  useEffect(() => {
    if (!open) {
      setElapsed(0);
      setRunning(false);
      setLastSpokenStep(-1);
      stopActiveSpeech();
      return;
    }
    unlockAudio();
    setElapsed(0);
    setRunning(true);
    setLastSpokenStep(-1);
  }, [open]);

  useEffect(() => {
    if (!open || !running || done) return;
    const id = window.setInterval(() => {
      setElapsed((prev) => {
        const next = Math.min(60, prev + 1);
        if (next === 60) {
          setRunning(false);
          if (settings.soundAlerts) playTone(587.33, 0.35, 0.08);
        }
        return next;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [open, running, done, settings.soundAlerts]);

  useEffect(() => {
    if (!open || stepIdx === lastSpokenStep) return;
    setLastSpokenStep(stepIdx);
    if (settings.soundAlerts) playTone(440 + stepIdx * 65, 0.2, 0.05);
    speakCoachSpeech(
      activeStep.voice,
      settings,
      'Firm, energizing, direct male discipline coach voice',
      { isCue: true }
    ).catch(() => {});
  }, [open, stepIdx, lastSpokenStep, activeStep.voice, settings]);

  if (!open) return null;

  const Icon = activeStep.icon;
  const pct = Math.min(100, Math.round((elapsed / 60) * 100));

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/88 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-3xl bg-white dark:bg-[#0E151E] border border-slate-200 dark:border-slate-800 shadow-2xl p-6 sm:p-8 space-y-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-mono text-amber-600 dark:text-amber-400 inline-flex items-center gap-1.5">
              <BedDouble className="w-3.5 h-3.5" /> 60-Second Bed Escape Mission
            </p>
            <h2 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
              {done ? 'Loop Broken' : 'Get Out of Bed NOW'}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              stopActiveSpeech();
              onClose();
            }}
            aria-label="Close bed escape mission"
            className="h-10 w-10 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Countdown & Progress */}
        <div className="rounded-3xl bg-slate-50 dark:bg-[#090F17] border border-slate-200 dark:border-slate-800 p-6 text-center space-y-4">
          <div className="mx-auto h-16 w-16 rounded-2xl bg-amber-500 text-slate-950 flex items-center justify-center shadow-lg shadow-amber-500/20">
            <Icon className="w-8 h-8" />
          </div>
          <div className="space-y-1">
            <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
              Step {stepIdx + 1} of 4 · {done ? 'Ready to claim win' : `${remaining}s left`}
            </p>
            <h3 className="text-xl font-bold text-slate-900 dark:text-white">{activeStep.title}</h3>
            <p className="text-sm text-slate-600 dark:text-slate-300 max-w-sm mx-auto leading-relaxed">
              {activeStep.detail}
            </p>
          </div>
          <div className="h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-amber-500 to-emerald-500 transition-all duration-700"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>

        {/* Step Strip */}
        <div className="grid grid-cols-4 gap-2 text-[11px] font-mono text-center">
          {STEPS.map((st, idx) => {
            const passed = elapsed >= st.end;
            const current = idx === stepIdx && !done;
            return (
              <div
                key={st.title}
                className={`py-2 px-1 rounded-xl border ${
                  passed
                    ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-400/60 text-emerald-700 dark:text-emerald-300'
                    : current
                    ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-400 text-amber-800 dark:text-amber-300 font-bold'
                    : 'bg-slate-50 dark:bg-slate-900/50 border-slate-200 dark:border-slate-800 text-slate-400'
                }`}
              >
                {idx + 1}. {st.start}s
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              stopActiveSpeech();
              onComplete();
              onClose();
            }}
            className="flex-1 h-12 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold inline-flex items-center justify-center gap-2 active:scale-95 transition whitespace-nowrap"
          >
            <CheckCircle2 className="w-4 h-4" /> I&apos;m Out of Bed (+1 Win)
          </button>
          <button
            type="button"
            onClick={() => {
              unlockAudio();
              speakCoachSpeech(
                activeStep.voice,
                settings,
                'Firm, energizing, direct male discipline coach voice',
                { isCue: true }
              ).catch(() => {});
            }}
            className="h-12 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Volume2 className="w-4 h-4 text-amber-500" /> Repeat
          </button>
          {!running && !done && (
            <button
              type="button"
              onClick={() => setRunning(true)}
              className="h-12 px-4 rounded-2xl bg-amber-500 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Play className="w-4 h-4" /> Resume
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
