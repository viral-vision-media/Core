import React, { useMemo, useRef, useState } from 'react';
import { Camera, Check, Image as ImageIcon, X } from 'lucide-react';
import type { CaptureLink, CoreData, ProofCategory } from '../types/core';
import { CAPTURE_OPTIONS, isJudgedCategory } from '../utils/captures';
import { compressProofImage } from '../utils/discipline';
import { activeChallenges, evaluateChallenge } from '../utils/challengeEngine';
import { toDateKey } from '../utils/date';
import { playSfx } from '../utils/sfx';
import { stopActiveSpeech, speakCoachSpeech } from '../utils/audio';
import { AiError } from '../services/ai';
import { aiRequestOrLocal } from '../services/aiResilient';

export interface CaptureSheetProps {
  open: boolean;
  onClose: () => void;
  data: CoreData;
  /** Pre-selected category (e.g. 'Memory' from the day review, 'Challenge' from a challenge). */
  initialCategory?: ProofCategory;
  /** Pre-set link (e.g. the active challenge or the habit being detailed). */
  initialLink?: CaptureLink;
  onAddProof: (dateKey: string, category: ProofCategory, dataUrl: string, note: string, aiResult?: { verified?: boolean; score?: number; verdict?: string; coachComment?: string }, capture?: { link?: CaptureLink }) => string;
  onUpdateProofVerification?: (id: string, result: { verified?: boolean; score?: number; verdict?: string; coachComment?: string; caption?: string }) => void;
  /** The saved capture's id — callers link it to a review / habit / challenge. */
  onSaved?: (proofId: string, category: ProofCategory) => void;
  onToast?: (text: string, kind?: 'info' | 'success' | 'warn') => void;
}

type ProofVerdict = { verified?: boolean; score?: number; verdict?: string; coachComment?: string; caption?: string };

/**
 * v10: what the app keeps from a capture when no AI key can look at the photo (busy, offline, no
 * key): the user's own note becomes the description, and nothing is claimed about a photo nobody
 * judged — `verified` / `score` / `verdict` / `coachComment` stay unset, exactly as before the AI
 * answered. Same shape as the AI answer, so the gallery and the toast need no special case.
 */
export function localCapture(note: string): ProofVerdict {
  return { caption: note.trim() };
}

/**
 * v5.5 Capture sheet — "a photo for everything": pick what the photo is about, take it, keep the
 * moment. The AI describes what it sees (or judges the ten task categories) and the capture lands
 * in the Journey gallery with its note, time and link.
 */
export const CaptureSheet: React.FC<CaptureSheetProps> = ({ open, onClose, data, initialCategory, initialLink, onAddProof, onUpdateProofVerification, onSaved, onToast }) => {
  const [category, setCategory] = useState<ProofCategory>(initialCategory || 'Memory');
  const [habitId, setHabitId] = useState(initialLink?.kind === 'habit' ? initialLink.id || '' : '');
  const [challengeId, setChallengeId] = useState(initialLink?.kind === 'challenge' ? initialLink.id || '' : '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const camRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);

  // v5.6: Escape closes the sheet (desktop keyboards)
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  React.useEffect(() => {
    if (open) {
      setCategory(initialCategory || 'Memory');
      setHabitId(initialLink?.kind === 'habit' ? initialLink.id || '' : '');
      setChallengeId(initialLink?.kind === 'challenge' ? initialLink.id || '' : '');
      setNote('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialCategory, initialLink?.id, initialLink?.kind]);

  const challenges = useMemo(() => activeChallenges(data.challenges), [data.challenges]);
  const today = toDateKey();

  const linkFor = (): CaptureLink | undefined => {
    if (category === 'Habit') {
      const h = data.habits.find((x) => x.id === habitId);
      return h ? { kind: 'habit', id: h.id, label: h.title } : undefined;
    }
    if (category === 'Challenge') {
      const ch = challenges.find((c) => c.id === challengeId) || challenges[0];
      if (!ch) return undefined;
      const p = evaluateChallenge(ch, today);
      return { kind: 'challenge', id: ch.id, label: `Day ${p.daysDone + (p.todayKept ? 0 : 1)} of ${ch.title}` };
    }
    if (category === 'Journal') return { kind: 'journal', label: 'Journal' };
    if (category === 'Memory') return { kind: 'day', label: 'Memory of the day' };
    return undefined;
  };

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      const dataUrl = await compressProofImage(file);
      const link = linkFor();
      const id = onAddProof(today, category, dataUrl, note.trim(), undefined, { link });
      playSfx('capture');
      onClose();
      let caption = '';
      try {
        const base64 = dataUrl.split(',')[1] || '';
        const mimeType = dataUrl.match(/^data:([^;]+);/)?.[1] || 'image/jpeg';
        const res = await aiRequestOrLocal<ProofVerdict>('/api/proof/verify', {
          imageBase64: base64,
          mimeType,
          category,
          note: note.trim(),
          name: data.settings.name,
        }, () => localCapture(note));
        const r = res.value;
        caption = r.caption || '';
        onUpdateProofVerification?.(id, { verified: r.verified, score: r.score, verdict: r.verdict, coachComment: r.coachComment, caption: r.caption });
        const saved = isJudgedCategory(category) ? `${r.verdict || 'Saved'}${r.score !== undefined ? ` · ${r.score}/100` : ''}` : caption ? caption : 'Saved to your journey.';
        // v10: when the photo could not be looked at, the toast says so (the note is the only place
        // left — the sheet is already closed) instead of silently showing a bare "Saved".
        onToast?.(res.local ? `Saved to your journey. ${res.note || ''}`.trim() : saved, 'success');
        if ((data.settings.autoSpeak || data.settings.stoicAutoVoice) && r.coachComment) {
          stopActiveSpeech();
          void speakCoachSpeech(r.coachComment, data.settings, undefined, { isCue: true }).catch(() => undefined);
        }
      } catch (err) {
        // Only an input error (an unreadable photo) still lands here — the photo itself is already saved.
        const reason = err instanceof AiError && err.code === 'no-key' ? ' Add a Gemini key for the AI caption.' : '';
        onToast?.(`Saved to your journey.${reason}`, 'success');
      }
      onSaved?.(id, category);
    } catch {
      onToast?.('Could not read that image. Try another one.', 'warn');
    } finally {
      setBusy(false);
    }
  };

  if (!open) return null;

  const needsHabit = category === 'Habit';
  const needsChallenge = category === 'Challenge';

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm p-3 sm:p-6" role="dialog" aria-modal="true" aria-label="Capture a photo" onClick={onClose}>
      <div className="w-full max-w-lg rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4 shadow-2xl animate-slide-up" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-mono uppercase tracking-widest text-teal-600 dark:text-teal-400 inline-flex items-center gap-1"><Camera className="w-3.5 h-3.5" />Capture</p>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">A photo for everything</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="h-9 w-9 rounded-xl text-slate-400 hover:text-rose-600 inline-flex items-center justify-center"><X className="w-4 h-4" /></button>
        </div>

        <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5" role="radiogroup" aria-label="What is this photo about?">
          {CAPTURE_OPTIONS.map((o) => {
            const on = o.category === category;
            const disabled = (o.category === 'Habit' && data.habits.length === 0) || (o.category === 'Challenge' && challenges.length === 0);
            return (
              <button key={o.category} type="button" role="radio" aria-checked={on} disabled={disabled} onClick={() => { playSfx('tap'); setCategory(o.category); }} className={`p-2 rounded-xl border text-left transition min-h-[64px] ${on ? 'border-teal-500 bg-teal-50 dark:bg-teal-500/10' : 'border-slate-200 dark:border-slate-700 hover:border-teal-500/50'} ${disabled ? 'opacity-40' : ''}`} title={o.hint}>
                <span className="block text-[11px] font-semibold text-slate-900 dark:text-white truncate">{o.label}</span>
                <span className="block text-[9px] leading-[13px] text-slate-500 dark:text-slate-400 line-clamp-2">{o.hint}</span>
              </button>
            );
          })}
        </div>

        {needsHabit && (
          <label className="block">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">Habit</span>
            <select value={habitId || data.habits[0]?.id || ''} onChange={(e) => setHabitId(e.target.value)} className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm">
              {data.habits.map((h) => <option key={h.id} value={h.id}>{h.title}</option>)}
            </select>
          </label>
        )}
        {needsChallenge && challenges.length > 0 && (
          <label className="block">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">Challenge</span>
            <select value={challengeId || challenges[0].id} onChange={(e) => setChallengeId(e.target.value)} className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm">
              {challenges.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select>
          </label>
        )}

        <label className="block">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">Note (optional — what was this moment?)</span>
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={160} placeholder="First morning run in weeks — 6:12 am" className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm" />
        </label>

        <div className="flex gap-2">
          <button type="button" disabled={busy} onClick={() => camRef.current?.click()} className="flex-1 h-12 rounded-2xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50 active:scale-95 transition"><Camera className="w-4 h-4" />{busy ? 'Saving…' : 'Take photo'}</button>
          <button type="button" disabled={busy} onClick={() => galleryRef.current?.click()} className="flex-1 h-12 rounded-2xl border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-2 text-slate-700 dark:text-slate-200 disabled:opacity-50 active:scale-95 transition"><ImageIcon className="w-4 h-4" />From gallery</button>
        </div>
        <p className="text-[10px] text-slate-500 dark:text-slate-400 inline-flex items-center gap-1"><Check className="w-3 h-3 text-teal-500" />Saved on your device with the time, the note and an AI description.</p>
        <input ref={camRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => void handleFile(e)} />
        <input ref={galleryRef} type="file" accept="image/*" className="hidden" onChange={(e) => void handleFile(e)} />
      </div>
    </div>
  );
};
