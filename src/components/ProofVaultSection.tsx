import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  FolderArchive,
  HardDrive,
  Loader2,
  ShieldAlert,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import { ProofCategory, ProofPhoto, UserSettings } from '../types/core';
import { speakCoachSpeech } from '../utils/audio';
import { addDays, toDateKey } from '../utils/date';
import { compressProofImage, PROOF_CATEGORIES } from '../utils/discipline';
import { getPhoneStorageStats, getProofImagesMap } from '../utils/mediaDb';
import { AiError, aiRequest } from '../services/ai';

interface ProofVaultSectionProps {
  proofs: ProofPhoto[];
  settings: UserSettings;
  defaultCategory?: ProofCategory;
  onAddProof: (
    dateKey: string,
    category: ProofCategory,
    dataUrl: string,
    note: string,
    aiResult?: { verified?: boolean; score?: number; verdict?: string; coachComment?: string }
  ) => string;
  onUpdateProofVerification?: (
    id: string,
    result: { verified: boolean; score: number; verdict: string; coachComment: string }
  ) => void;
  onDeleteProof: (id: string) => void;
}

type RangeFilter = 'today' | '10d' | '30d' | '100d' | 'all';

export const ProofVaultSection: React.FC<ProofVaultSectionProps> = ({
  proofs,
  settings,
  defaultCategory = 'Make Bed',
  onAddProof,
  onUpdateProofVerification,
  onDeleteProof,
}) => {
  const today = toDateKey();
  const [proofCat, setProofCat] = useState<ProofCategory>(defaultCategory);
  const [proofNote, setProofNote] = useState('');
  // Default to the last 30 days so 100+ days of photos are not all decoded at once on a phone.
  const [range, setRange] = useState<RangeFilter>('30d');
  const [catFilter, setCatFilter] = useState<ProofCategory | 'All'>('All');
  const [status, setStatus] = useState<string | null>(null);
  const [judging, setJudging] = useState(false);
  const [imageMap, setImageMap] = useState<Record<string, string>>({});
  const [storageStats, setStorageStats] = useState<{
    proofCount: number;
    songCount: number;
    usedMb: number;
    quotaMb: number;
  }>({ proofCount: 0, songCount: 0, usedMb: 0, quotaMb: 0 });
  const cameraRef = useRef<HTMLInputElement | null>(null);
  const galleryRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setProofCat(defaultCategory);
  }, [defaultCategory]);

  const filteredProofs = useMemo(() => {
    // "-9" = today + 9 earlier days = exactly 10 days.
    const minDate =
      range === 'today'
        ? today
        : range === '10d'
        ? addDays(today, -9)
        : range === '30d'
        ? addDays(today, -29)
        : range === '100d'
        ? addDays(today, -99)
        : '';

    return proofs.filter((p) => {
      if (minDate && p.date < minDate) return false;
      if (catFilter !== 'All' && p.category !== catFilter) return false;
      return true;
    });
  }, [proofs, range, catFilter, today]);
  // Hydrate binary proof photos from IndexedDB — only for the rows currently visible.
  useEffect(() => {
    let active = true;
    const missingIds = filteredProofs
      .map((p) => p.mediaId)
      .filter((id): id is string => Boolean(id))
      .filter((id) => !imageMap[id]);
    if (missingIds.length > 0) {
      void getProofImagesMap(missingIds).then((loaded) => {
        if (active && Object.keys(loaded).length > 0) {
          setImageMap((prev) => ({ ...prev, ...loaded }));
        }
      });
    }
    void getPhoneStorageStats().then((stats) => {
      if (active) setStorageStats(stats);
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredProofs]);


  const verifiedCount = useMemo(
    () => proofs.filter((p) => p.aiVerified === true).length,
    [proofs]
  );

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setJudging(true);
    setStatus('Saving to phone vault & asking AI Judge to verify…');
    try {
      const dataUrl = await compressProofImage(file);
      const createdId = onAddProof(today, proofCat, dataUrl, proofNote);
      setImageMap((prev) => ({ ...prev, [`media_${createdId}`]: dataUrl }));

      // Send compressed image to AI Vision Judge so AI actually verifies completion
      const base64 = dataUrl.split(',')[1] || '';
      const mimeType = dataUrl.match(/^data:([^;]+);/)?.[1] || 'image/jpeg';

      try {
        const verdict = await aiRequest<{
          verified: boolean;
          score: number;
          verdict: string;
          coachComment: string;
        }>('/api/proof/verify', {
          imageBase64: base64,
          mimeType,
          category: proofCat,
          note: proofNote.trim(),
          name: settings.name,
        });
        onUpdateProofVerification?.(createdId, verdict);
        setStatus(
          `${verdict.verified ? 'Verified' : 'Needs Check'} (${verdict.score}/100): ${verdict.verdict}`
        );
        if (settings.stoicAutoVoice || settings.autoSpeak) {
          speakCoachSpeech(verdict.coachComment || verdict.verdict, settings, undefined, {
            isCue: true,
          }).catch(() => {});
        }
      } catch (err) {
        // Photo is already saved locally — the AI judge is optional.
        const reason = err instanceof AiError && err.code === 'no-key' ? 'AI Judge needs a Gemini API key (Settings → AI Coach).' : '';
        setStatus(reason ? `Saved to your vault. ${reason}` : 'Saved in your vault (AI Judge offline right now).');
      }

      setProofNote('');
      window.setTimeout(() => setStatus(null), 5000);
    } catch {
      setStatus('Could not read that image. Try another photo.');
    } finally {
      setJudging(false);
    }
  };

  return (
    <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-mono uppercase tracking-widest text-teal-600 dark:text-teal-400 inline-flex items-center gap-1.5">
            <HardDrive className="w-3.5 h-3.5" />
            100+ Day Phone Vault · AI Proof Judge
          </p>
          <h2 className="mt-1 text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            Photo Proof & AI Verification
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
            {proofs.length} saved · {verifiedCount} AI-verified · Keeps images 100+ days on phone storage (
            {storageStats.usedMb} MB used)
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handleFile}
            className="hidden"
          />
          <input
            ref={galleryRef}
            type="file"
            accept="image/*"
            onChange={handleFile}
            className="hidden"
          />
          <button
            type="button"
            disabled={judging}
            onClick={() => cameraRef.current?.click()}
            className="h-11 px-4 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            {judging ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4" />}
            {judging ? 'Judging…' : 'Open Camera'}
          </button>
          <button
            type="button"
            disabled={judging}
            onClick={() => galleryRef.current?.click()}
            className="h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold whitespace-nowrap shrink-0 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Pick Image
          </button>
        </div>
      </div>

      {/* Category picker for next proof snap */}
      <div className="space-y-2">
        <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
          Select task to prove before taking photo:
        </p>
        <div className="flex flex-wrap gap-1.5">
          {PROOF_CATEGORIES.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setProofCat(c)}
              className={`h-9 px-3 rounded-xl text-xs font-semibold border transition whitespace-nowrap shrink-0 ${
                proofCat === c
                  ? 'bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 border-slate-900 dark:border-teal-500'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      <input
        type="text"
        value={proofNote}
        onChange={(e) => setProofNote(e.target.value)}
        placeholder={`Optional note for ${proofCat} proof (e.g., "Done at 6:05 AM, sheets tight")…`}
        className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-white"
      />

      {status && (
        <div className="rounded-xl bg-teal-500/10 border border-teal-500/30 px-3.5 py-2.5 text-xs font-medium text-teal-800 dark:text-teal-200 flex items-center gap-2">
          <Sparkles className="w-4 h-4 shrink-0" />
          <span>{status}</span>
        </div>
      )}

      {/* Time-range & category archive filters */}
      {proofs.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {(
              [
                ['today', 'Today'],
                ['10d', 'Last 10D'],
                ['30d', 'Last 30D'],
                ['100d', '100+ Days'],
                ['all', 'All Saved'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setRange(id)}
                className={`h-8 px-2.5 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 transition ${
                  range === id
                    ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950'
                    : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <select
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value as ProofCategory | 'All')}
            aria-label="Filter proof photos by category"
            className="h-8 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200"
          >
            <option value="All">All Tasks ({proofs.length})</option>
            {PROOF_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
      )}

      {filteredProofs.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 p-6 text-center space-y-1.5">
          <FolderArchive className="w-6 h-6 mx-auto text-slate-400" />
          <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
            No proof photos stored for this filter yet.
          </p>
          <p className="text-[11px] text-slate-400">
            Snap your made bed, wake-up selfie, clean desk, book page, or workout — AI verifies it and archives it on your device for 100+ days.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {filteredProofs.map((p) => {
            const imgSrc = (p.mediaId ? imageMap[p.mediaId] : undefined) || p.dataUrl || '';
            return (
              <div
                key={p.id}
                className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131B] flex flex-col"
              >
                {imgSrc ? (
                  <img
                    src={imgSrc}
                    alt={`${p.category} proof on ${p.date}`}
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    decoding="async"
                    className="h-36 w-full object-cover"
                  />
                ) : (
                  <div className="h-36 w-full flex items-center justify-center bg-slate-200/50 dark:bg-slate-800/50 text-xs text-slate-400 font-mono">
                    Archived Image
                  </div>
                )}

                <div className="p-3 space-y-1.5 flex-1 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {p.category}
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                        {p.date}
                      </span>
                    </div>

                    {p.aiVerdict ? (
                      <div className="mt-1.5 flex items-start gap-1.5 text-[11px]">
                        {p.aiVerified ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          <span
                            className={`font-semibold ${
                              p.aiVerified
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            AI {p.aiScore ?? 0}/100 · {p.aiVerdict}
                          </span>
                          {p.aiFeedback && (
                            <p className="text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                              {p.aiFeedback}
                            </p>
                          )}
                        </div>
                      </div>
                    ) : (
                      <p className="mt-1 text-[11px] text-slate-400 inline-flex items-center gap-1">
                        <ShieldAlert className="w-3 h-3" /> Stored locally
                      </p>
                    )}

                    {p.note && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 truncate">
                        Note: {p.note}
                      </p>
                    )}
                  </div>

                  <div className="pt-1.5 flex justify-end border-t border-slate-200/70 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => onDeleteProof(p.id)}
                      className="text-[11px] font-medium text-slate-400 hover:text-rose-500 inline-flex items-center gap-1 py-1 px-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Delete
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
