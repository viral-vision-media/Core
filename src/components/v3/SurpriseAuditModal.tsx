/**
 * v3 surprise audit — a strict, unpredictable check-in that demands photo proof.
 * Non-dismissable: the user submits a photo or admits the miss (both are logged).
 */
import React, { useRef, useState } from 'react';
import { Camera, CheckCircle2, LoaderCircle, XCircle } from 'lucide-react';
import type { ProofCategory, UserSettings } from '../../types/core';
import { aiRequestBackground } from '../../services/ai';
import { compressProofImage } from '../../utils/discipline';
import { toDateKey } from '../../utils/date';
import { haptic } from '../../utils/haptics';
import { speakCoachSpeech } from '../../utils/audio';

export interface AuditRequest {
  title: string;
  prompt: string;
  demand: string;
  category: ProofCategory;
}

export interface SurpriseAuditModalProps {
  request: AuditRequest | null;
  settings: UserSettings;
  /** Saves the proof and returns its id. */
  onProof: (dateKey: string, category: ProofCategory, dataUrl: string, note: string) => string;
  onVerify: (id: string, result: { verified: boolean; score: number; verdict: string; coachComment: string }) => void;
  /** Called with 'pass' (photo submitted) or 'miss' (admitted). */
  onClose: (outcome: 'pass' | 'miss') => void;
}

export const SurpriseAuditModal: React.FC<SurpriseAuditModalProps> = ({ request, settings, onProof, onVerify, onClose }) => {
  const [preview, setPreview] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  if (!request) return null;

  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setStatus('');
    try {
      setPreview(await compressProofImage(file));
    } catch {
      setStatus('Could not read that photo — try again.');
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    if (!preview) return;
    setBusy(true);
    setStatus('Saved. The AI judge is looking…');
    const today = toDateKey();
    const id = onProof(today, request.category, preview, `Surprise audit: ${request.title}`);
    haptic('success', settings);
    const base64 = preview.split(',')[1] || '';
    const mimeType = preview.match(/^data:([^;]+);/)?.[1] || 'image/jpeg';
    const verdict = await aiRequestBackground<{ verified?: boolean; score?: number; verdict?: string; coachComment?: string }>('/api/proof/verify', {
      imageBase64: base64,
      mimeType,
      category: request.category,
      note: `Surprise audit — ${request.title}. ${request.demand}`,
      name: settings.name,
    }, 25000);
    if (verdict && typeof verdict.verdict === 'string') {
      const clean = { verified: Boolean(verdict.verified), score: Number(verdict.score) || 0, verdict: verdict.verdict, coachComment: String(verdict.coachComment || '') };
      onVerify(id, clean);
      if (settings.stoicAutoVoice || settings.autoSpeak) {
        speakCoachSpeech(clean.coachComment || clean.verdict, settings, undefined, { isCue: true }).catch(() => {});
      }
    }
    onClose('pass');
  };

  return (
    <div className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/85 backdrop-blur-sm p-4" role="alertdialog" aria-modal="true" aria-label="Surprise audit">
      <div className="w-full max-w-sm rounded-3xl bg-white dark:bg-[#121820] border border-rose-300 dark:border-rose-500/40 shadow-2xl p-5 space-y-4 animate-slide-up">
        <div className="flex items-center gap-3">
          <span className="h-11 w-11 rounded-2xl bg-rose-500 text-white flex items-center justify-center shrink-0"><Camera className="w-5 h-5" /></span>
          <div className="min-w-0">
            <p className="text-[10px] font-mono font-semibold uppercase tracking-wider text-rose-600 dark:text-rose-400">Surprise audit</p>
            <p className="text-sm font-bold text-slate-900 dark:text-white truncate">{request.title}</p>
          </div>
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{request.prompt} <span className="font-semibold text-slate-900 dark:text-white">{request.demand}</span></p>

        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 aspect-[4/3] overflow-hidden bg-slate-50 dark:bg-[#0D131B] flex items-center justify-center">
          {preview ? (
            <img src={preview} alt="Audit proof" className="w-full h-full object-cover" />
          ) : busy ? (
            <LoaderCircle className="w-6 h-6 text-slate-400 animate-spin" />
          ) : (
            <p className="text-[11px] text-slate-400 dark:text-slate-500 px-6 text-center">Take a photo now. It is saved to your Proof Vault and judged by the AI.</p>
          )}
        </div>

        <input ref={fileRef} type="file" accept="image/*" capture="environment" onChange={(e) => void pick(e)} className="hidden" />

        {status && <p className="text-[11px] text-slate-500 dark:text-slate-400">{status}</p>}

        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => fileRef.current?.click()} disabled={busy} className="h-11 rounded-xl bg-teal-600 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 active:scale-95 disabled:opacity-50">
            <Camera className="w-4 h-4" /> {preview ? 'Retake' : 'Take photo'}
          </button>
          <button type="button" onClick={() => void submit()} disabled={!preview || busy} className="h-11 rounded-xl bg-emerald-600 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 active:scale-95 disabled:opacity-40">
            <CheckCircle2 className="w-4 h-4" /> Submit proof
          </button>
        </div>
        <button type="button" onClick={() => { haptic('warn', settings); onClose('miss'); }} disabled={busy} className="w-full h-9 text-[11px] text-slate-500 dark:text-slate-400 hover:text-rose-600 inline-flex items-center justify-center gap-1">
          <XCircle className="w-3.5 h-3.5" /> I can't right now (counts as a miss)
        </button>
      </div>
    </div>
  );
};
