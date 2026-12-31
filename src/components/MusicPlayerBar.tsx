import React, { useEffect, useState } from 'react';
import { Music2, Pause, Play, SkipBack, SkipForward, Volume1, Volume2, X } from 'lucide-react';
import { duckMusic, next, previous, setMusicVolume, stopMusic, toggleMusic, useMusicPlayer } from '../utils/music';

const SCOPE_LABEL: Record<string, string> = {
  workout: 'Workout mix',
  meditation: 'Meditation',
  focus: 'Focus',
  sleep: 'Sleep',
  general: 'Music',
};

/** Global mini player — sits above the bottom dock; only this bar re-renders on music changes. */
export const MusicPlayerBar: React.FC = () => {
  const m = useMusicPlayer();
  const [showVolume, setShowVolume] = useState(false);
  useEffect(() => {
    if (!m.error) return;
    const t = window.setTimeout(() => undefined, 10);
    return () => window.clearTimeout(t);
  }, [m.error]);
  if (m.source === 'none') return null;
  const isTrack = m.source === 'track';
  const title = isTrack ? m.trackName || 'Track' : m.kind || 'Music';
  return (
    <div
      role="region"
      aria-label="Music player"
      className="md:hidden fixed left-0 right-0 z-30 px-2.5 pointer-events-none"
      style={{ bottom: 'calc(76px + env(safe-area-inset-bottom))' }}
    >
      <div className="pointer-events-auto mx-auto max-w-lg rounded-2xl bg-slate-900/95 text-white backdrop-blur-xl border border-teal-400/30 shadow-[0_12px_36px_-12px_rgba(0,0,0,0.6)] px-3 py-2 flex items-center gap-2 animate-slide-up">
        <button
          type="button"
          onClick={toggleMusic}
          aria-label={m.playing ? 'Pause music' : 'Play music'}
          className="h-9 w-9 shrink-0 rounded-xl bg-teal-500 text-slate-950 flex items-center justify-center active:scale-95 transition"
        >
          {m.playing ? <Pause className="w-4 h-4 fill-current" /> : <Music2 className="w-4 h-4" />}
        </button>
        <div className="flex-1 min-w-0">
          <p className="text-xs font-semibold truncate">{title}</p>
          <p className="text-[10px] text-slate-300 truncate">
            {SCOPE_LABEL[m.scope] || 'Music'}
            {!isTrack && ' · procedural'}
            {m.ducked && ' · coach speaking'}
          </p>
          {m.error && <p className="text-[10px] text-rose-300 truncate">{m.error}</p>}
        </div>
        <button
          type="button"
          onClick={() => setShowVolume((v) => !v)}
          aria-label="Music volume"
          className="h-9 w-9 rounded-xl flex items-center justify-center hover:bg-white/10"
        >
          {m.volume > 0.5 ? <Volume2 className="w-4 h-4" /> : <Volume1 className="w-4 h-4" />}
        </button>
        {isTrack && (
          <>
            <button type="button" onClick={() => previous()} aria-label="Previous track" className="h-9 w-9 rounded-xl flex items-center justify-center hover:bg-white/10">
              <SkipBack className="w-4 h-4 fill-current" />
            </button>
            <button type="button" onClick={() => next()} aria-label="Next track" className="h-9 w-9 rounded-xl flex items-center justify-center hover:bg-white/10">
              <SkipForward className="w-4 h-4 fill-current" />
            </button>
          </>
        )}
        <button type="button" onClick={stopMusic} aria-label="Stop music" className="h-9 w-9 rounded-xl flex items-center justify-center hover:bg-white/10">
          <X className="w-4 h-4" />
        </button>
      </div>
      {showVolume && (
        <div className="pointer-events-auto mx-auto max-w-lg mt-1.5 rounded-xl bg-slate-900/95 px-3 py-2 flex items-center gap-2">
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={m.volume}
            aria-label="Music volume"
            onChange={(e) => setMusicVolume(Number(e.target.value))}
            className="flex-1 accent-teal-400"
          />
          <button
            type="button"
            onClick={() => duckMusic(!m.ducked)}
            className="text-[10px] px-2 py-1 rounded-lg bg-white/10 text-slate-200"
          >
            {m.ducked ? 'Ducked' : 'Duck'}
          </button>
        </div>
      )}
    </div>
  );
};

/** Compact "now playing" strip for pages that own a scope (Workout / Breathing). */
export const ScopeMusicStrip: React.FC<{ scope: 'workout' | 'meditation' | 'focus' | 'sleep' }> = ({ scope }) => {
  const m = useMusicPlayer();
  if (m.source === 'none' || m.scope !== scope) return null;
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-1.5 h-1.5 rounded-full bg-teal-500 animate-pulse" />
      <span className="truncate max-w-[160px]">{m.source === 'track' ? m.trackName : m.kind}</span>
      <button type="button" onClick={toggleMusic} aria-label={m.playing ? 'Pause music' : 'Play music'} className="text-teal-600 dark:text-teal-300">
        {m.playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
      </button>
    </div>
  );
};
