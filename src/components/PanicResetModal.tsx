import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Droplets, Flame, ShieldAlert, Volume2, Wind, X } from 'lucide-react';
import { TriggerReason, UserSettings } from '../types/core';
import { speakCoachSpeech, stopActiveSpeech } from '../utils/audio';

interface PanicResetModalProps {
  open: boolean;
  settings: UserSettings;
  onClose: () => void;
  onLogTrigger: (reason: TriggerReason, kind: 'defeated' | 'relapse', note: string) => void;
}

const TOTAL_SECONDS = 90;

const STEPS: Array<{
  start: number;
  end: number;
  title: string;
  action: string;
  cue: string;
  icon: typeof Wind;
}> = [
  {
    start: 0,
    end: 25,
    title: 'Box Breathe & Freeze',
    action: 'Inhale 4s · Hold 4s · Exhale 4s. Keep hands off the impulse.',
    cue: 'Freeze. Drop your shoulders and breathe in slowly for four seconds. Hold it. Now exhale long and steady. You control this moment.',
    icon: Wind,
  },
  {
    start: 25,
    end: 45,
    title: 'Stand Up & Cold Water',
    action: 'Leave the bed or chair immediately. Splash cold water on your face or drink 1 glass.',
    cue: 'Stand up right now. Change rooms, splash cold water on your face, or drink a full glass. Break the physical loop.',
    icon: Droplets,
  },
  {
    start: 45,
    end: 75,
    title: '10 Sharp Push-Ups',
    action: 'Burn the urge with movement. Drop down and knock out 10 clean reps.',
    cue: 'Drop to the floor and knock out ten clean push-ups or squats. Turn restless energy into strength.',
    icon: Flame,
  },
  {
    start: 75,
    end: 90,
    title: 'Protect Your Streak',
    action: 'Remember who you are building. One weak decision costs tomorrow’s pride.',
    cue: 'Look at yourself. The urge is fading already. Protect your streak and walk back into your day stronger than before.',
    icon: ShieldAlert,
  },
];

const REASONS: TriggerReason[] = ['Bored', 'Tired', 'Stressed', 'Late Night', 'Social'];

export const PanicResetModal: React.FC<PanicResetModalProps> = ({
  open,
  settings,
  onClose,
  onLogTrigger,
}) => {
  const [elapsed, setElapsed] = useState(0);
  const [running, setRunning] = useState(true);
  const [reason, setReason] = useState<TriggerReason>('Bored');
  const [note, setNote] = useState('');
  const [logged, setLogged] = useState(false);
  const spokenStepRef = useRef<number>(-1);

  const currentStepIdx = Math.min(
    STEPS.length - 1,
    Math.max(
      0,
      STEPS.findIndex((s) => elapsed >= s.start && elapsed < s.end) === -1
        ? STEPS.length - 1
        : STEPS.findIndex((s) => elapsed >= s.start && elapsed < s.end)
    )
  );
  const step = STEPS[currentStepIdx];
  const remaining = Math.max(0, TOTAL_SECONDS - elapsed);
  const finished = elapsed >= TOTAL_SECONDS;
  const pct = Math.min(100, Math.round((elapsed / TOTAL_SECONDS) * 100));

  useEffect(() => {
    if (!open) {
      stopActiveSpeech();
      return;
    }
    setElapsed(0);
    setRunning(true);
    setLogged(false);
    setNote('');
    spokenStepRef.current = -1;
  }, [open]);

  useEffect(() => {
    if (!open || !running || finished) return;
    const id = window.setInterval(() => {
      setElapsed((prev) => Math.min(TOTAL_SECONDS, prev + 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [open, running, finished]);

  // Speak male coach grounding cues automatically as each phase begins
  useEffect(() => {
    if (!open || !running || finished) return;
    if (spokenStepRef.current === currentStepIdx) return;
    spokenStepRef.current = currentStepIdx;
    speakCoachSpeech(step.cue, settings, 'Deep, calm, commanding male discipline coach voice', {
      isCue: true,
    }).catch(() => {});
  }, [open, running, finished, currentStepIdx, step.cue, settings]);

  if (!open) return null;

  const StepIcon = step.icon;
  const ringCircumference = 2 * Math.PI * 68;
  const dashOffset = ringCircumference * (1 - pct / 100);

  const handleSave = (kind: 'defeated' | 'relapse') => {
    onLogTrigger(reason, kind, note.trim() || `${step.title} reset (${elapsed}s)`);
    setLogged(true);
    stopActiveSpeech();
    if (kind === 'defeated') {
      speakCoachSpeech('Crisis defeated. Respect earned. Back to the mission.', settings, undefined, {
        isCue: true,
      }).catch(() => {});
    }
    window.setTimeout(onClose, 750);
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/92"
      role="dialog"
      aria-modal="true"
      aria-label="90-Second Panic Reset"
    >
      <div className="w-full max-w-md rounded-3xl overflow-hidden bg-white dark:bg-[#0F151D] border border-slate-200 dark:border-slate-700 shadow-2xl">
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-mono uppercase tracking-widest text-rose-400">
              Emergency Grounding · 90s Reset
            </p>
            <h2 className="text-base font-bold truncate">Hold the Line</h2>
          </div>
          <button
            type="button"
            onClick={() => {
              stopActiveSpeech();
              onClose();
            }}
            className="h-9 w-9 shrink-0 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center"
            aria-label="Close panic reset"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-5">
          {/* Countdown Ring */}
          <div className="flex flex-col items-center text-center gap-3">
            <div className="relative h-40 w-40 flex items-center justify-center">
              <svg className="h-40 w-40 -rotate-90" viewBox="0 0 160 160">
                <circle
                  cx="80"
                  cy="80"
                  r="68"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="8"
                  className="text-slate-200 dark:text-slate-800"
                />
                <circle
                  cx="80"
                  cy="80"
                  r="68"
                  fill="none"
                  stroke={finished ? '#10B981' : '#E11D48'}
                  strokeWidth="8"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={dashOffset}
                  className="transition-all duration-300"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <StepIcon
                  className={`w-5 h-5 mb-1 ${finished ? 'text-emerald-500' : 'text-rose-500'}`}
                />
                <span className="text-4xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {finished ? '0' : remaining}
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {finished ? 'Complete' : `Step ${currentStepIdx + 1} / ${STEPS.length}`}
                </span>
              </div>
            </div>

            <div className="space-y-1 max-w-xs">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                {finished ? 'Urge Window Cleared' : step.title}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {finished
                  ? 'You outlasted the craving spike. Log the trigger below so you spot your pattern early next time.'
                  : step.action}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setRunning((r) => !r)}
                className="px-4 h-10 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {finished ? 'Done' : running ? 'Pause Timer' : 'Resume Timer'}
              </button>
              <button
                type="button"
                onClick={() =>
                  speakCoachSpeech(step.cue, settings, undefined, { isCue: true }).catch(() => {})
                }
                className="px-4 h-10 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Volume2 className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                Hear Cue
              </button>
            </div>
          </div>

          {/* Step strip */}
          <div className="grid grid-cols-4 gap-1.5">
            {STEPS.map((s, idx) => (
              <div
                key={s.title}
                className={`h-1.5 rounded-full transition-colors ${
                  idx < currentStepIdx || finished
                    ? 'bg-emerald-500'
                    : idx === currentStepIdx
                    ? 'bg-rose-500'
                    : 'bg-slate-200 dark:bg-slate-800'
                }`}
              />
            ))}
          </div>

          {/* Trigger reason log */}
          <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              What triggered this urge?
            </p>
            <div className="flex flex-wrap gap-1.5">
              {REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setReason(r)}
                  className={`px-3 h-9 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 border transition ${
                    reason === r
                      ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950 border-slate-900 dark:border-white'
                      : 'bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Quick note (optional)…"
              className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>

          {logged ? (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 text-xs font-semibold text-emerald-700 dark:text-emerald-300 flex items-center justify-center gap-2">
              <CheckCircle2 className="w-4 h-4" />
              Logged. Returning to mission…
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => handleSave('defeated')}
                className="h-12 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 active:scale-[0.98] transition"
              >
                <CheckCircle2 className="w-4 h-4" />
                Crisis Defeated
              </button>
              <button
                type="button"
                onClick={() => handleSave('relapse')}
                className="h-12 rounded-2xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                Log Slip & Reset
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
