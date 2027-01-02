import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Mic, Send, Sparkles, X } from 'lucide-react';
import type { ActivityVerdict, UserSettings } from '../types/core';
import { aiRequestOrLocal } from '../services/aiResilient';
import { CHECKIN_QUESTIONS } from '../services/agentPrompt';
import { speakCoachSpeech } from '../utils/audio';
import { listenWithFallback } from '../utils/speech';
import { wall } from '../utils/clock';

const QUICK_ANSWERS = ['Working / studying', 'Training', 'Scrolling', 'Watching videos', 'Eating', 'Resting', 'Chores', 'In bed'];

interface CheckInReply {
  verdict: ActivityVerdict;
  category: string;
  reply: string;
  nudge: string | null;
}

/**
 * v10: the coach's own reading of an answer when no AI key can classify it (busy, offline, no
 * key) — the same four fields the AI returns, so the ledger entry and the spoken line are unchanged.
 */
export function localCheckIn(activity: string): CheckInReply {
  const lower = activity.toLowerCase();
  const bad = /scroll|reel|tiktok|youtube|watch|instagram|facebook|procrastinat|nothing|wast|idle|lying|bed/.test(lower);
  const verdict: ActivityVerdict = bad ? 'bad' : 'neutral';
  return {
    verdict,
    category: 'other',
    reply: bad ? 'Noted. Close it now and give the next 10 minutes to something real.' : 'Logged. Keep it useful.',
    nudge: bad ? 'Pick one task and start it now.' : null,
  };
}

const VERDICT_STYLE: Record<ActivityVerdict, { label: string; cls: string }> = {
  good: { label: 'On track', cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' },
  neutral: { label: 'Neutral', cls: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300' },
  bad: { label: 'Off track', cls: 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300' },
  unclear: { label: 'Unclear', cls: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300' },
};

interface CoachCheckInModalProps {
  open: boolean;
  prompt?: string;
  settings: UserSettings;
  onSubmit: (activity: string, verdict?: ActivityVerdict) => void;
  onClose: () => void;
}

/**
 * "What are you doing right now?" — the coach's time-aware check-in. The answer is saved to
 * the activity ledger, classified by the AI (verdict + short reply + nudge) and read aloud
 * when voice check-ins are on.
 */
export const CoachCheckInModal: React.FC<CoachCheckInModalProps> = ({ open, prompt, settings, onSubmit, onClose }) => {
  const [text, setText] = useState('');
  const [reply, setReply] = useState<CheckInReply | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /** v10: one calm line when the verdict on screen came from the app's own rules, not the AI. */
  const [note, setNote] = useState('');
  const [listening, setListening] = useState(false);
  const recoRef = useRef<{ stop: () => void } | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const question = useMemo(() => {
    if (prompt) return prompt;
    const idx = Math.floor(Math.random() * CHECKIN_QUESTIONS.length);
    return CHECKIN_QUESTIONS[idx];
  }, [prompt, open]);

  useEffect(() => {
    if (!open) return;
    setText('');
    setReply(null);
    setError('');
    setNote('');
    setBusy(false);
    const t = window.setTimeout(() => inputRef.current?.focus(), 250);
    if (settings.activityCheckinVoice) {
      void speakCoachSpeech(question, settings, 'Calm, direct male coach asking a quick check-in question', { isCue: true });
    }
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const submit = async (activity: string) => {
    const clean = activity.trim();
    if (!clean || busy) return;
    setBusy(true);
    setError('');
    setNote('');
    try {
      const res = await aiRequestOrLocal<CheckInReply>('/api/coach/checkin', {
        activity: clean,
        name: settings.name,
        timeText: wall().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }),
        place: settings.placeMode,
      }, () => localCheckIn(clean));
      // v10: no key free → the sample is still logged and the coach reacts from its own rules.
      if (res.local) setNote(res.note || '');
      setReply(res.value);
      onSubmit(clean, res.value.verdict);
      if (settings.activityCheckinVoice) {
        void speakCoachSpeech(res.value.reply, settings, 'Deep, calm, authoritative, grounded male Stoic mentor voice', { isCue: false });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Coach offline — logged locally.');
    } finally {
      setBusy(false);
    }
  };

  const toggleListen = () => {
    if (listening) {
      recoRef.current?.stop();
      setListening(false);
      return;
    }
    // v6: the browser's recognizer when it exists, otherwise a recording transcribed by the AI
    // provider — the same onFinal / onEnd contract either way.
    const session = listenWithFallback(
      'en-US',
      {
        onFinal: (t) => {
          setText(t);
          setListening(false);
          void submit(t);
        },
        onError: (message) => setError(message),
        onEnd: () => setListening(false),
        onStart: () => {
          setError('');
          setListening(true);
        },
      },
      { silenceMs: 1400, maxMs: 20_000 }
    );
    if (!session) {
      setError('Voice typing is not available in this browser — type your answer.');
      return;
    }
    recoRef.current = session;
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Coach check-in">
      <div className="w-full sm:max-w-md bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-3xl p-5 sm:p-6 space-y-4 animate-slide-up pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <span className="h-9 w-9 rounded-xl bg-teal-500/15 text-teal-600 dark:text-teal-300 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <p className="text-[10px] font-mono uppercase tracking-wider text-teal-600 dark:text-teal-300">Core Coach · check-in</p>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white leading-snug">{question}</h2>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close check-in" className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        {!reply ? (
          <>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submit(text);
              }}
              className="flex items-center gap-2"
            >
              <input
                ref={inputRef}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="I'm doing…"
                className="flex-1 min-w-0 h-12 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131B] text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/40"
              />
              <button type="button" onClick={toggleListen} aria-label={listening ? 'Stop listening' : 'Answer by voice'} className={`h-12 w-12 rounded-2xl flex items-center justify-center border transition ${listening ? 'border-rose-400 text-rose-600 animate-pulse' : 'border-slate-200 dark:border-slate-700 text-slate-500'}`}>
                <Mic className="w-4 h-4" />
              </button>
              <button type="submit" disabled={!text.trim() || busy} aria-label="Send answer" className="h-12 w-12 rounded-2xl bg-teal-600 text-white flex items-center justify-center disabled:opacity-40 active:scale-95 transition">
                <Send className="w-4 h-4" />
              </button>
            </form>
            {listening && <p className="text-[11px] text-teal-600 dark:text-teal-300 -mt-2">Listening… speak naturally</p>}
            <div className="flex flex-wrap gap-1.5">
              {QUICK_ANSWERS.map((q) => (
                <button key={q} type="button" disabled={busy} onClick={() => void submit(q)} className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300 hover:border-teal-500/60 disabled:opacity-40 transition">
                  {q}
                </button>
              ))}
            </div>
            {busy && <p className="text-xs text-slate-500">Coach is reading your answer…</p>}
          </>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${VERDICT_STYLE[reply.verdict].cls}`}>{VERDICT_STYLE[reply.verdict].label}</span>
              {reply.category && <span className="text-[10px] text-slate-400 uppercase tracking-wider">{reply.category}</span>}
            </div>
            <p className="text-sm leading-relaxed text-slate-800 dark:text-slate-100">{reply.reply}</p>
            {reply.nudge && (
              <p className="text-xs text-teal-700 dark:text-teal-300">→ {reply.nudge}</p>
            )}
            {note && <p className="text-[11px] text-slate-400 dark:text-slate-500">{note}</p>}
            {error && <p className="text-[11px] text-amber-600 dark:text-amber-400">{error}</p>}
            <button type="button" onClick={onClose} className="w-full h-11 rounded-xl bg-slate-900 text-white dark:bg-teal-500 dark:text-slate-950 text-xs font-semibold active:scale-[0.99] transition">
              Back to it
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

