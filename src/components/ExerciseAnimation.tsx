import React, { useEffect, useState } from 'react';
import { Columns2, Dumbbell, PlayCircle } from 'lucide-react';
import { EXERCISES, type ExerciseCategory, type ExerciseId, type ExerciseSpec } from '../data/exercises';
import { assetUrl } from '../utils/assetUrl';

// Re-exported for the many call sites that import the exercise list from this component module.
export { EXERCISES };
export type { ExerciseSpec };


interface ExerciseAnimationProps {
  spec: ExerciseSpec;
  paused?: boolean;
  speed?: 'slow' | 'normal' | 'fast';
}

export const ExerciseAnimation: React.FC<ExerciseAnimationProps> = ({
  spec,
  paused = false,
  speed = 'normal',
}) => {
  const [phase, setPhase] = useState<0 | 1>(0);
  const [viewMode, setViewMode] = useState<'animate' | 'split'>('animate');
  const [imgFailed, setImgFailed] = useState(false);

  const multiplier = speed === 'slow' ? 1.55 : speed === 'fast' ? 0.68 : 1;
  const intervalMs = Math.max(380, Math.round(spec.cycleMs * multiplier * 0.5));

  useEffect(() => {
    setPhase(0);
    setImgFailed(false);
  }, [spec.id, spec.image]);

  useEffect(() => {
    if (paused || viewMode === 'split') return;
    const id = window.setInterval(() => {
      setPhase((p) => (p === 0 ? 1 : 0));
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [paused, viewMode, intervalMs]);

  return (
    <div className="space-y-3">
      {/* Studio Viewport — 100% Real-Human Core-Branded Studio Renders */}
      {/* Each image is a 2-frame strip (start | peak, 1024x572). Frames are sized by HEIGHT so the whole figure fits; translateX centres the left (19.7%) or right (-30.3%) frame in a 16:10 box. */}
      <div className="relative w-full aspect-[16/10] rounded-3xl overflow-hidden bg-[#0f172a] border border-slate-800 shadow-lg select-none">
        {imgFailed ? (
          <div className="w-full h-full bg-gradient-to-br from-[#0F172A] via-[#132238] to-[#0B1120] flex flex-col items-center justify-center p-6 text-center gap-2">
            <Dumbbell className="w-10 h-10 text-teal-400" />
            <p className="text-sm font-bold text-white">{spec.name}</p>
            <p className="text-xs font-mono text-teal-300">
              {phase === 0 ? spec.phaseALabel : spec.phaseBLabel}
            </p>
          </div>
        ) : viewMode === 'animate' ? (
          <>
            <div
              className="absolute inset-0 overflow-hidden transition-opacity ease-out"
              style={{
                opacity: phase === 0 ? 1 : 0,
                transitionDuration: spec.id === 'plank' ? '520ms' : '180ms',
              }}
            >
              <img
                src={assetUrl(spec.image)}
                alt={`${spec.name} starting position`}
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="h-full w-auto max-w-none"
                style={{ transform: 'translateX(19.7%)' }}
                draggable={false}
              />
            </div>

            <div
              className="absolute inset-0 overflow-hidden transition-opacity ease-out"
              style={{
                opacity: phase === 1 ? 1 : 0,
                transitionDuration: spec.id === 'plank' ? '520ms' : '180ms',
              }}
            >
              <img
                src={assetUrl(spec.image)}
                alt={`${spec.name} peak position`}
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="h-full w-auto max-w-none"
                style={{ transform: 'translateX(-30.3%)' }}
                draggable={false}
              />
            </div>

            <div className="absolute top-3.5 left-3.5 right-3.5 flex items-center justify-between pointer-events-none">
              <span className="px-3 py-1 rounded-full bg-slate-950/75 backdrop-blur-md text-[11px] font-mono text-teal-300 border border-teal-500/30">
                {phase === 0 ? spec.phaseALabel : spec.phaseBLabel}
              </span>
              <span className="px-2.5 py-1 rounded-full bg-slate-950/70 backdrop-blur-md text-[10px] font-mono text-slate-300">
                {paused ? 'Paused' : `${((intervalMs * 2) / 1000).toFixed(1)}s / rep`}
              </span>
            </div>

            <div className="absolute bottom-0 left-0 right-0 h-1 bg-slate-800/80">
              <div
                className="h-full bg-gradient-to-r from-teal-400 to-emerald-400 transition-all"
                style={{
                  width: phase === 0 ? '28%' : '100%',
                  transitionDuration: `${intervalMs}ms`,
                  transitionTimingFunction: 'linear',
                }}
              />
            </div>
          </>
        ) : (
          <div className="w-full h-full relative">
            <img
              src={assetUrl(spec.image)}
              alt={`${spec.name} start and peak form guide`}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover"
              draggable={false}
            />
            <div className="absolute bottom-3 left-3 right-3 flex justify-between pointer-events-none">
              <span className="px-2.5 py-1 rounded-lg bg-slate-950/80 text-[10px] font-mono text-teal-300">
                1. {spec.phaseALabel}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-slate-950/80 text-[10px] font-mono text-teal-300">
                2. {spec.phaseBLabel}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Mode Switcher Bar */}
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80">
          <button
            type="button"
            onClick={() => setViewMode('animate')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
              viewMode === 'animate'
                ? 'bg-white dark:bg-[#121820] text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <PlayCircle className="w-3.5 h-3.5" />
            Animated Loop
          </button>
          <button
            type="button"
            onClick={() => setViewMode('split')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
              viewMode === 'split'
                ? 'bg-white dark:bg-[#121820] text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" />
            Form Guide
          </button>
        </div>

        <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 hidden sm:block">
          Studio form guide · {spec.tempoLabel}
        </p>
      </div>
    </div>
  );
};

