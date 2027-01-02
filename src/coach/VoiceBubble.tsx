import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronUp, Mic, MicOff, Play, Radio, ScrollText, Settings2, Square, Volume2, X } from 'lucide-react';
import type { Script, UserSettings } from '../types/core';
import { getNowPlaying, toggleScriptEverywhere, subscribeScriptPlayer } from '../utils/scriptPlayer';
import { useCoach } from './CoachProvider';
import { describeVoiceState } from './voiceState';
import { setVoiceBubbleState } from '../services/nativeDevice';
import { isNativeApp } from '../services/ai';

const POS_KEY = 'core_voice_bubble_pos_v1';
const SIZE = 58;

interface Pos {
  x: number;
  y: number;
}

function loadPos(): Pos | null {
  try {
    const raw = localStorage.getItem(POS_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Pos;
    return Number.isFinite(p.x) && Number.isFinite(p.y) ? p : null;
  } catch {
    return null;
  }
}

/**
 * v8: the Core bubble — a small, draggable orb on EVERY page that starts the voice coach with one
 * tap (like a picture-in-picture window). It shows what the coach is doing (idle / listening /
 * speaking), can be dragged anywhere and snaps to the nearest edge, and expands into a mini panel
 * with the mode switch, the live transcript and a stop button.
 *
 * On Android, Settings → "Voice bubble over other apps" adds a native twin of this orb that stays
 * on screen while other apps are open (VoiceBubbleService).
 */
export const VoiceBubble: React.FC<{ hidden: boolean; onOpenCoach: () => void; onOpenSettings?: () => void; scripts?: Script[]; settings?: Partial<UserSettings>; onRecordPlayed?: (id: string) => void; onOpenScripts?: () => void }> = ({ hidden, onOpenCoach, onOpenSettings, scripts = [], settings, onRecordPlayed, onOpenScripts }) => {
  const [nowPlayingId, setNowPlayingId] = useState<string | null>(getNowPlaying()?.scriptId ?? null);
  useEffect(() => subscribeScriptPlayer(() => setNowPlayingId(getNowPlaying()?.scriptId ?? null)), []);
  // Favorites first, then the newest — three is enough for a mini panel.
  const quickScripts = useMemo(() => [...scripts].sort((a, b) => Number(b.favorite || false) - Number(a.favorite || false) || b.createdAt.localeCompare(a.createdAt)).slice(0, 3), [scripts]);
  const playFromBubble = (script: Script) => {
    if (!settings) return;
    toggleScriptEverywhere(script, settings, 'bubble');
    if (getNowPlaying()?.scriptId === script.id) onRecordPlayed?.(script.id);
  };
  const c = useCoach();
  const [pos, setPos] = useState<Pos | null>(() => loadPos());
  const [dragging, setDragging] = useState(false);
  const [open, setOpen] = useState(false);
  const [vw, setVw] = useState(() => (typeof window === 'undefined' ? 390 : window.innerWidth));
  const [vh, setVh] = useState(() => (typeof window === 'undefined' ? 800 : window.innerHeight));
  const dragRef = useRef<{ startX: number; startY: number; originX: number; originY: number; moved: boolean } | null>(null);
  const heldRef = useRef<number | null>(null);

  const state = describeVoiceState(c);
  const listening = c.isLive ? !c.liveMicMuted : c.voiceTalk;
  const speaking = c.isLive ? c.liveStatus === 'speaking' : Boolean(c.speakingId);
  const level = c.isLive ? c.liveMicLevel : c.talkMicLevel;
  const transcript = (c.isLive ? c.liveModelText || c.liveUserText : c.heardText || '').trim();
  // v10: why Voice Talk stopped (no speech engine, no key, microphone off, a failed request). The
  // Coach page shows this in its error box; on every other page it used to vanish — the orb just
  // went back to idle and the user saw nothing but "listening" before that.
  const talkError = c.isLive ? '' : (c.voiceTalkError || '').trim();
  const talkErrorFixable = /settings/i.test(talkError);

  // Default position: the right edge at mid-screen (like a picture-in-picture window) — clear of
  // the dock and of the rows just above it. Dragging moves it; it snaps to the nearest edge.
  useEffect(() => {
    if (pos) return;
    setPos({ x: window.innerWidth - SIZE - 12, y: Math.round(window.innerHeight * 0.38) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onResize = () => {
      setVw(window.innerWidth);
      setVh(window.innerHeight);
      setPos((p) => (p ? { x: Math.min(p.x, window.innerWidth - SIZE - 8), y: Math.min(p.y, window.innerHeight - SIZE - 8) } : p));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const snap = useCallback((x: number) => (x + SIZE / 2 < vw / 2 ? 12 : vw - SIZE - 12), [vw]);

  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!pos) return;
    dragRef.current = { startX: e.clientX, startY: e.clientY, originX: pos.x, originY: pos.y, moved: false };
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    setDragging(true);
    setOpen(false);
    heldRef.current = window.setTimeout(() => setOpen(true), 650);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
      d.moved = true;
      if (heldRef.current) window.clearTimeout(heldRef.current);
    }
    if (!d.moved) return;
    const x = Math.max(4, Math.min(vw - SIZE - 4, d.originX + dx));
    const y = Math.max(60, Math.min(vh - SIZE - 4, d.originY + dy));
    setPos({ x, y });
  };
  const onPointerUp = () => {
    const d = dragRef.current;
    dragRef.current = null;
    setDragging(false);
    if (heldRef.current) window.clearTimeout(heldRef.current);
    if (!d) return;
    if (!d.moved) {
      // A tap: start / stop the voice session.
      if (c.voiceActive) {
        if (c.isLive) c.stopLive();
        if (c.voiceTalk) c.stopVoiceTalk();
        c.stopAISpeech();
      } else if (c.mode === 'live') {
        c.startLive({ id: 'coach' });
      } else {
        // v10: the same entry as the Coach page button (audio unlock, stale error / counters cleared,
        // a hung barge-in listener ended) — the bare startVoiceTalk skipped all of that.
        c.toggleVoiceTalk();
      }
      return;
    }
    const snapped = { x: snap(pos?.x ?? 0), y: pos?.y ?? 0 };
    setPos(snapped);
    try {
      localStorage.setItem(POS_KEY, JSON.stringify(snapped));
    } catch {
      // Position is a convenience; ignore storage failures.
    }
  };

  // v8: the native orb over other apps shows the same live badge (● listening, … speaking).
  const listeningOn = Boolean(listening);
  const speakingOn = Boolean(speaking);
  useEffect(() => {
    if (!isNativeApp()) return;
    void setVoiceBubbleState({ listening: listeningOn, speaking: speakingOn });
  }, [listeningOn, speakingOn]);

  const ring = listening ? 'bg-emerald-500' : speaking ? 'bg-teal-500' : c.voiceActive ? 'bg-amber-500 animate-pulse' : talkError ? 'bg-rose-500' : 'bg-slate-400 dark:bg-slate-600';
  const gradient = listening
    ? 'from-emerald-500 to-teal-600'
    : speaking
      ? 'from-teal-500 to-cyan-600'
      : c.voiceActive
        ? 'from-amber-500 to-orange-600'
        : 'from-teal-500 to-emerald-600';

  if (hidden) return null;
  if (c.voiceActive && !open) return null; // the full floating bar takes over while a session runs

  return (
    <div className="fixed z-[46] select-none" style={{ left: pos?.x ?? vw - SIZE - 12, top: pos?.y ?? Math.round(vh * 0.38), width: SIZE }} aria-live="polite">
      {/* v10: the reason the last Voice Talk stopped, on the orb itself (the floating bar is gone by then) */}
      {talkError && !open && (
        <div role="alert" className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 w-[min(80vw,270px)] rounded-xl bg-rose-950/95 text-rose-50 backdrop-blur border border-rose-400/40 shadow-[0_10px_30px_-10px_rgba(0,0,0,0.7)] px-2.5 py-2 text-[11px] leading-snug v2-fade-up">
          <p className="line-clamp-4">{talkError}</p>
          {onOpenSettings && talkErrorFixable && (
            <button type="button" onClick={onOpenSettings} className="mt-1.5 h-7 px-2.5 rounded-lg bg-rose-500/30 hover:bg-rose-500/40 active:scale-95 text-[11px] font-semibold">
              Open settings
            </button>
          )}
        </div>
      )}
      {open && (
        <div className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 w-[min(92vw,300px)] rounded-2xl bg-slate-900/95 dark:bg-[#121820]/95 text-white backdrop-blur-xl border border-teal-400/30 shadow-[0_14px_40px_-14px_rgba(0,0,0,0.7)] p-3 v2-fade-up" role="dialog" aria-label="Voice coach">
          <div className="flex items-center gap-2">
            <span className={`h-2 w-2 rounded-full ${ring}`} />
            <p className="text-[11px] font-semibold truncate flex-1">{state.label}</p>
            <button type="button" onClick={() => setOpen(false)} className="h-7 w-7 rounded-lg flex items-center justify-center text-white/70 hover:bg-white/10" aria-label="Close"><X className="h-4 w-4" /></button>
          </div>
          <p className="text-[11px] text-white/70 mt-1 line-clamp-3 min-h-[2.2em]">{talkError ? <span className="text-rose-200">{talkError}</span> : transcript || (listening ? (c.isLive && c.liveMicMuted ? 'Mic paused — tap the orb to resume' : 'Listening… speak naturally') : 'Tap the orb to talk to Core.')}</p>
          <div className="flex items-center gap-1.5 mt-2">
            <button type="button" onClick={() => c.switchMode(c.mode === 'live' ? 'talk' : 'live')} className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-medium flex items-center gap-1.5" title="Switch voice mode">
              {c.mode === 'live' ? <Mic className="h-3.5 w-3.5" /> : <Radio className="h-3.5 w-3.5" />} {c.mode === 'live' ? 'Voice Talk' : 'Live Call'}
            </button>
            {c.voiceActive && (c.isLive ? (
              <button type="button" onClick={c.toggleMute} className="h-8 w-8 rounded-lg bg-white/10 flex items-center justify-center" aria-label={c.liveMicMuted ? 'Unmute' : 'Pause mic'}>{c.liveMicMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}</button>
            ) : (
              <button type="button" onClick={() => { if (c.voiceTalk) c.stopVoiceTalk(); c.stopAISpeech(); }} className="h-8 w-8 rounded-lg bg-rose-600 flex items-center justify-center" aria-label="Stop"><Square className="h-4 w-4" /></button>
            ))}
            {onOpenSettings && <button type="button" onClick={onOpenSettings} className="h-8 w-8 rounded-lg bg-white/10 flex items-center justify-center" aria-label="Voice settings"><Settings2 className="h-4 w-4" /></button>}
            <button type="button" onClick={onOpenCoach} className="h-8 px-2.5 rounded-lg bg-teal-600 text-[11px] font-semibold ml-auto">Open Coach</button>
          </div>
          {/* v9: the latest scripts, playable from any page */}
          {quickScripts.length > 0 && (
            <div className="mt-2 pt-2 border-t border-white/10 space-y-1">
              <p className="text-[10px] font-semibold text-white/50 uppercase tracking-wider flex items-center justify-between">
                <span className="inline-flex items-center gap-1"><ScrollText className="w-3 h-3" /> Scripts</span>
                {onOpenScripts && <button type="button" onClick={onOpenScripts} className="text-teal-300 normal-case tracking-normal">All</button>}
              </p>
              {quickScripts.map((script) => {
                const playing = nowPlayingId === script.id;
                return (
                  <button key={script.id} type="button" onClick={() => playFromBubble(script)} className={`w-full h-8 px-2 rounded-lg flex items-center gap-2 text-[11px] ${playing ? 'bg-teal-600/30 text-teal-100' : 'bg-white/5 hover:bg-white/10 text-white/85'}`}>
                    {playing ? <Square className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                    <span className="truncate text-left flex-1">{script.title}</span>
                    {script.repeatEveryMin ? <span className="text-[9px] text-white/50">{script.repeatEveryMin}m</span> : null}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      <button
        type="button"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className={`relative rounded-full bg-gradient-to-br ${gradient} text-white shadow-[0_10px_28px_-8px_rgba(20,184,166,0.65)] flex items-center justify-center transition-all ${dragging ? 'scale-110 opacity-100' : c.voiceActive ? 'opacity-100 active:scale-95' : 'opacity-90 hover:opacity-100 active:scale-95'}`}
        style={{ width: SIZE, height: SIZE, touchAction: 'none' }}
        aria-label={c.voiceActive ? 'Stop voice coach' : talkError ? 'Voice Talk stopped — tap to try again' : 'Talk to Core'}
        title={c.voiceActive ? 'Tap to stop' : talkError ? 'Voice Talk stopped — tap to try again' : 'Tap to talk · hold for options'}
      >
        {/* pulsing rings while the mic is open */}
        {listening && <span className="absolute inset-0 rounded-full ring-2 ring-emerald-400/70 animate-ripple" />}
        {listening && <span className="absolute inset-0 rounded-full ring-2 ring-emerald-400/40 animate-ripple" style={{ animationDelay: '0.9s' }} />}
        {/* live mic level arc */}
        {listening && (
          <svg className="absolute inset-0 -rotate-90" viewBox="0 0 100 100" aria-hidden="true">
            <circle cx="50" cy="50" r="46" fill="none" stroke="rgba(255,255,255,0.25)" strokeWidth="4" />
            <circle cx="50" cy="50" r="46" fill="none" stroke="#a7f3d0" strokeWidth="4" strokeLinecap="round" strokeDasharray={`${Math.max(6, Math.min(100, level * 100 + 8))} 999`} />
          </svg>
        )}
        {speaking ? <Volume2 className="h-6 w-6 animate-pulse" /> : c.voiceActive && c.isLive && c.liveMicMuted ? <MicOff className="h-6 w-6" /> : <Mic className="h-6 w-6" />}
        <span className="absolute -top-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-white dark:border-[#121820] bg-slate-400 dark:bg-slate-600">
          <span className={`block h-full w-full rounded-full ${ring}`} />
        </span>
        <ChevronUp className="absolute -bottom-4 left-1/2 -translate-x-1/2 h-3.5 w-3.5 text-white/50" />
      </button>
    </div>
  );
};

export default VoiceBubble;
