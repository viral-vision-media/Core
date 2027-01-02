import React, { useEffect, useMemo } from 'react';
import { AlertCircle, ArrowRight, Mic, MicOff, Radio, Square, Undo2, Volume2 } from 'lucide-react';
import { useCoach } from './CoachProvider';
import { describeVoiceState, type VoiceTone } from './voiceState';
import { useMusicPlayer } from '../utils/music';

const TONE_DOT: Record<VoiceTone, string> = {
  live: 'bg-emerald-500',
  talk: 'bg-teal-500',
  busy: 'bg-amber-500 animate-pulse',
  muted: 'bg-slate-400',
  warn: 'bg-rose-500 animate-pulse',
  idle: 'bg-slate-300 dark:bg-slate-600',
};

const TONE_RING: Record<VoiceTone, string> = {
  live: 'from-emerald-500 to-teal-600',
  talk: 'from-teal-500 to-cyan-600',
  busy: 'from-amber-500 to-orange-600',
  muted: 'from-slate-500 to-slate-700',
  warn: 'from-rose-500 to-rose-700',
  idle: 'from-slate-700 to-slate-900',
};

/** Compact level meter: 12 bars, the lit height follows the mic level. */
const Meter: React.FC<{ level: number; muted: boolean }> = ({ level, muted }) => {
  const bars = useMemo(() => Array.from({ length: 12 }, (_, i) => (Math.sin(i * 1.7) + 1) / 2), []);
  const h = muted ? 0 : Math.max(0, Math.min(1, level));
  return (
    <div className="flex items-end gap-[2px] h-5" aria-hidden="true">
      {bars.map((b, i) => {
        const lit = h > 0.04 && b <= Math.max(0.15, h);
        return <span key={i} className={`w-[3px] rounded-full transition-[height] duration-75 ${lit ? 'bg-emerald-400' : 'bg-white/25'}`} style={{ height: `${Math.max(18, Math.round(b * 100))}%` }} />;
      })}
    </div>
  );
};

/**
 * v6: the always-on voice bar. Renders on every page except the Coach page while a Live session,
 * Voice Talk, or a spoken reply is running — status, mic level, live subtitle, mute, interrupt,
 * mode switch, undo and stop. Tapping the bar returns to the Coach page.
 */
export const FloatingVoiceBar: React.FC<{ onOpenCoach: () => void }> = ({ onOpenCoach }) => {
  const c = useCoach();
  // v7: while the bar is visible the pages get extra bottom padding (body.core-voice-bar in
  // index.css), so the last card can always scroll clear of the bar.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.body.classList.add('core-voice-bar');
    return () => document.body.classList.remove('core-voice-bar');
  }, []);
  const music = useMusicPlayer();
  const state = describeVoiceState(c);
  const level = c.isLive ? c.liveMicLevel : c.talkMicLevel;
  const subtitle = (c.isLive ? c.liveModelText || c.liveUserText : c.heardText || '').trim();
  const lastUndoable = [...c.actionLog].reverse().find((e) => e.ok && e.undoId);
  const pending = c.pendingConfirmation;
  const musicUp = music.source !== 'none';
  // v10: "Listening…" only while something really listens — the bar also shows for a spoken reply,
  // a pending confirmation or a barge-in listener, where that word was a lie.
  const talkSubtitle = c.voiceTalk
    ? subtitle || (c.voiceTalkError ? 'Voice Talk needs attention' : 'Listening…')
    : c.textThinking
      ? 'Thinking…'
      : c.speakingId
        ? 'Speaking… tap the square to stop'
        : '';

  if (!c.voiceActive && !pending) return null;

  const btn = 'h-9 w-9 rounded-xl flex items-center justify-center text-white/90 hover:bg-white/15 active:scale-95 transition shrink-0';
  const icon = 'w-4 h-4';

  return (
    <div
      className="fixed left-2 right-2 md:left-auto md:right-5 md:w-[380px] z-[45] animate-slide-up"
      style={{ bottom: `calc(${musicUp ? 134 : 76}px + env(safe-area-inset-bottom))` }}
      role="region"
      aria-label="Voice coach"
      aria-live="polite"
    >
      <div className="rounded-2xl bg-slate-900/95 dark:bg-[#121820]/95 text-white backdrop-blur-xl border border-teal-400/30 shadow-[0_14px_40px_-14px_rgba(0,0,0,0.7)] px-3 py-2">
        <div className="flex items-center gap-2.5">
          <button type="button" onClick={onOpenCoach} className={`h-10 w-10 rounded-full bg-gradient-to-br shrink-0 flex items-center justify-center shadow-lg active:scale-95 transition ${TONE_RING[state.tone]}`} aria-label="Open Coach" title="Open Coach">
            {c.isLive ? <Radio className={`${icon} ${c.liveStatus === 'speaking' ? 'animate-pulse' : ''}`} /> : <Mic className={icon} />}
          </button>

          <button type="button" onClick={onOpenCoach} className="min-w-0 flex-1 text-left" title="Open the Coach page">
            <div className="flex items-center gap-2">
              <span className={`h-2 w-2 rounded-full shrink-0 ${TONE_DOT[state.tone]}`} />
              <span className="text-[11px] font-semibold tracking-wide truncate">
                {c.mode === 'live' ? 'Live Call' : c.mode === 'talk' ? 'Voice Talk' : 'Coach'} · {state.label.replace(/^Voice Talk — /, '')}
              </span>
            </div>
            <p className="text-[11px] text-white/70 truncate mt-0.5">{c.isLive ? (c.liveMicMuted ? 'Mic paused — unmute to talk' : 'Speak naturally…') : talkSubtitle}</p>
          </button>

          <Meter level={level} muted={c.isLive && c.liveMicMuted} />

          <div className="flex items-center gap-0.5 shrink-0">
            {c.isLive && (
              <button type="button" onClick={c.toggleMute} className={btn} aria-pressed={c.liveMicMuted} aria-label={c.liveMicMuted ? 'Unmute microphone' : 'Pause microphone'} title={c.liveMicMuted ? 'Unmute mic' : 'Pause mic (session stays open)'}>
                {c.liveMicMuted ? <MicOff className={icon} /> : <Mic className={icon} />}
              </button>
            )}
            {(c.liveStatus === 'speaking' || c.speakingId) && (
              <button type="button" onClick={c.isLive ? c.interrupt : c.stopAISpeech} className={btn} aria-label="Interrupt the coach" title="Interrupt the coach">
                <Square className={`${icon} fill-current`} />
              </button>
            )}
            {lastUndoable && (
              <button type="button" onClick={() => void c.undoLast()} className={btn} aria-label={`Undo ${lastUndoable.label}`} title={`Undo: ${lastUndoable.label}`}>
                <Undo2 className={icon} />
              </button>
            )}
            {c.mode !== 'off' && (
              <button
                type="button"
                onClick={() => c.switchMode(c.mode === 'live' ? 'talk' : 'live')}
                className={`${btn} ${c.mode === 'talk' ? '' : ''}`}
                aria-label={c.mode === 'live' ? 'Switch to Voice Talk' : 'Switch to Live Call'}
                title={c.mode === 'live' ? 'Switch to Voice Talk (turn-based, any provider)' : 'Switch to Live Call (real-time Gemini)'}
              >
                {c.mode === 'live' ? <Mic className={icon} /> : <Radio className={icon} />}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (c.isLive) c.stopLive();
                if (c.voiceTalk) c.stopVoiceTalk();
                c.stopAISpeech();
              }}
              className={`${btn} bg-rose-600 hover:bg-rose-700`}
              aria-label="End voice session"
              title="End voice session"
            >
              <Square className={icon} />
            </button>
          </div>
        </div>

        {pending && (
          <div className="mt-2 rounded-xl bg-amber-500/15 border border-amber-400/40 px-3 py-2 flex items-center gap-2">
            <p className="text-[11px] text-amber-100 flex-1 min-w-0">{pending.summary}</p>
            <button type="button" onClick={() => void c.confirmPending()} className="h-8 px-3 rounded-lg bg-amber-500 text-slate-950 text-[11px] font-semibold active:scale-95">Confirm</button>
            <button type="button" onClick={c.cancelPending} className="h-8 px-3 rounded-lg border border-white/20 text-[11px] font-medium text-white/90 active:scale-95">Cancel</button>
          </div>
        )}

        {c.liveError && (
          <p className="mt-1.5 text-[11px] text-rose-300 flex items-center gap-1.5">
            <Volume2 className="w-3 h-3 shrink-0" /> <span className="truncate">{c.liveError}</span>
          </p>
        )}

        {/* v10: Voice Talk's own errors used to be shown on the Coach page only — everywhere else the
            session just went quiet. The bar repeats it while a session is still on screen. */}
        {c.voiceTalkError && (
          <p className="mt-1.5 text-[11px] text-rose-300 flex items-start gap-1.5" role="alert">
            <AlertCircle className="w-3 h-3 shrink-0 mt-0.5" /> <span className="min-w-0">{c.voiceTalkError}</span>
          </p>
        )}

        {c.actionLog.length > 0 && (
          <button type="button" onClick={onOpenCoach} className="mt-1.5 w-full flex items-center gap-1.5 text-[10px] text-white/60 hover:text-white/90">
            <span className="truncate">{c.actionLog[c.actionLog.length - 1].label}</span>
            <ArrowRight className="w-3 h-3 shrink-0 ml-auto" />
          </button>
        )}
      </div>
    </div>
  );
};
