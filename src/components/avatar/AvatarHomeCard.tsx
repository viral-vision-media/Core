import React, { useEffect, useRef, useState } from 'react';
import { ChevronRight, Sparkles } from 'lucide-react';
import type { CoreData, NavTab } from '../../types/core';
import { AvatarView, useAvatarState } from './AvatarView';

/**
 * v10: the avatar on Home — the same live 3D renderer as the Avatar page (the canvas moves between
 * them), with the form score and the one reason that matters most today.
 */
export const AvatarHomeCard: React.FC<{ data: CoreData; onOpen: () => void; onNavigate?: (tab: NavTab) => void }> = ({ data, onOpen }) => {
  const state = useAvatarState(data);
  const top = state.reasons[0];
  // The 3D engine (~0.6 MB, lazy chunk) only loads once the card is actually on screen and the
  // app has settled — Home itself never waits for it.
  const host = useRef<HTMLElement>(null);
  const [load3d, setLoad3d] = useState(false);
  useEffect(() => {
    const el = host.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      const t = window.setTimeout(() => setLoad3d(true), 2500);
      return () => window.clearTimeout(t);
    }
    let timer = 0;
    const obs = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        timer = window.setTimeout(() => setLoad3d(true), 900);
        obs.disconnect();
      }
    }, { rootMargin: '200px' });
    obs.observe(el);
    return () => {
      obs.disconnect();
      window.clearTimeout(timer);
    };
  }, []);
  return (
    <section ref={host} className="rounded-3xl bg-gradient-to-br from-[#0f1b2d] via-[#13263d] to-[#0b1626] text-white overflow-hidden border border-slate-800/80 shadow-xl">
      <div className="flex items-start justify-between gap-3 px-5 pt-4">
        <div className="min-w-0">
          <p className="text-[11px] font-mono uppercase tracking-widest text-teal-300 inline-flex items-center gap-1.5"><Sparkles className="w-3.5 h-3.5" /> My Avatar</p>
          <h2 className="mt-1 text-xl font-black tracking-tight">The body your discipline builds</h2>
          <p className="mt-0.5 text-sm text-slate-300">{top ? `${top.label} — ${top.effect}.` : 'A steady day. Train, eat, drink, sleep — and watch it answer.'}</p>
        </div>
        <div className="text-right shrink-0">
          <p className={`text-3xl font-black tabular-nums ${state.score >= 70 ? 'text-emerald-300' : state.score >= 45 ? 'text-amber-300' : 'text-rose-300'}`}>{state.score}</p>
          <p className="text-[11px] text-slate-400">form / 100</p>
        </div>
      </div>
      <button type="button" onClick={onOpen} className="block w-full text-left cursor-pointer" aria-label="Open my avatar">
        <div className="h-64 sm:h-72 relative">
          {load3d ? (
            <AvatarView data={data} state={state} camera="home" />
          ) : (
            <div className="absolute inset-0 flex items-end justify-center" aria-hidden="true">
              <svg viewBox="0 0 120 200" className="h-56 text-white/15">
                <circle cx="60" cy="30" r="20" fill="currentColor" />
                <rect x="36" y="54" width="48" height="70" rx="16" fill="currentColor" />
                <rect x="14" y="56" width="16" height="66" rx="8" fill="currentColor" />
                <rect x="90" y="56" width="16" height="66" rx="8" fill="currentColor" />
                <rect x="40" y="126" width="18" height="70" rx="9" fill="currentColor" />
                <rect x="62" y="126" width="18" height="70" rx="9" fill="currentColor" />
              </svg>
            </div>
          )}
        </div>
      </button>
      <div className="flex items-center justify-between px-5 pb-4 -mt-2">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-semibold">
          <span className={`w-1.5 h-1.5 rounded-full ${state.mood === 'happy' ? 'bg-emerald-400' : state.mood === 'sad' || state.mood === 'tired' ? 'bg-rose-400' : 'bg-teal-300'}`} />
          {state.mood === 'happy' ? 'Content' : state.mood === 'tired' ? 'Running on empty' : state.mood === 'sad' ? 'A hard day' : state.mood === 'determined' ? 'Determined' : state.mood === 'focused' ? 'Focused' : 'Steady'}
        </span>
        <button type="button" onClick={onOpen} className="inline-flex items-center gap-1 rounded-2xl bg-white text-slate-900 px-3.5 py-2 text-xs font-bold active:scale-95 transition">
          Open avatar <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </section>
  );
};
