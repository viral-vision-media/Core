import React, { useState } from 'react';
import { Camera, Check, Star, X } from 'lucide-react';
import type { CoreData, Habit, HabitCompletionDetail, ProofCategory } from '../types/core';
import { compressProofImage } from '../utils/discipline';
import { playSfx } from '../utils/sfx';
import { captureClock } from '../utils/captures';

export interface HabitDetailSheetProps {
  habit: Habit;
  dateKey: string;
  detail?: HabitCompletionDetail;
  photoUrl?: string;
  onClose: () => void;
  onSave: (dateKey: string, habitId: string, detail: Partial<HabitCompletionDetail> | null) => void;
  onAddProof: (dateKey: string, category: ProofCategory, dataUrl: string, note: string) => string;
}

const FEELINGS = ['Brutal', 'Hard', 'Okay', 'Good', 'Great'];

/**
 * v5.5 habit detail — what a completion was like: a note, a felt rating and a photo. Kept per day
 * per habit so the story of a habit survives, not just a tick.
 */
export const HabitDetailSheet: React.FC<HabitDetailSheetProps> = ({ habit, dateKey, detail, photoUrl, onClose, onSave, onAddProof }) => {
  const [note, setNote] = useState(detail?.note || '');
  const [rating, setRating] = useState(detail?.rating || 0);
  const [photoId, setPhotoId] = useState(detail?.photoId);
  const [newPhoto, setNewPhoto] = useState('');

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const save = () => {
    playSfx('pop');
    onSave(dateKey, habit.id, { note, rating: rating || undefined, photoId });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm p-3 sm:p-6" role="dialog" aria-modal="true" aria-label={`Details for ${habit.title}`} onClick={onClose}>
      <div className="w-full max-w-md rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl animate-slide-up" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-[11px] font-mono uppercase tracking-widest text-teal-600 dark:text-teal-400">{dateKey}</p>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">{habit.title}</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="h-9 w-9 rounded-xl text-slate-400 hover:text-rose-600 inline-flex items-center justify-center"><X className="w-4 h-4" /></button>
        </div>

        <div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-1.5">How did it feel?</p>
          <div className="flex gap-1.5" role="radiogroup" aria-label="Felt rating">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} type="button" role="radio" aria-checked={rating === n} onClick={() => { playSfx('tap'); setRating(n); }} className={`flex-1 h-9 rounded-xl text-[11px] font-semibold transition ${rating === n ? 'bg-teal-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-300'}`}>
                <span className="inline-flex items-center gap-1">{n === rating && <Star className="w-3 h-3 fill-current" />}{FEELINGS[n - 1]}</span>
              </button>
            ))}
          </div>
        </div>

        <label className="block">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">Note — what happened, what made it easier or harder</span>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={240} placeholder="Did it right after coffee. Knees felt fine." className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm" />
        </label>

        <div className="flex items-center gap-2">
          <label className="inline-flex items-center gap-1.5 h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
            <Camera className="w-3.5 h-3.5" />Photo of it
            <input type="file" accept="image/*" capture="environment" className="hidden" onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              try {
                const dataUrl = await compressProofImage(file);
                const id = onAddProof(dateKey, 'Habit', dataUrl, note.trim());
                setPhotoId(id);
                setNewPhoto(dataUrl);
                playSfx('capture');
              } catch {
                // unreadable image — ignore
              }
            }} />
          </label>
          {(photoUrl || newPhoto) && <img src={newPhoto || photoUrl} alt="Habit photo" className="h-10 w-10 rounded-lg object-cover" />}
          {photoId && <button type="button" onClick={() => { setPhotoId(undefined); setNewPhoto(''); }} className="text-[10px] text-rose-500">Remove photo</button>}
        </div>

        <div className="flex gap-2">
          <button type="button" onClick={save} disabled={!note.trim() && !rating && !photoId} className="flex-1 h-11 rounded-2xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-bold disabled:opacity-40 inline-flex items-center justify-center gap-1.5 active:scale-95 transition"><Check className="w-4 h-4" />Save details</button>
          {(detail?.note || detail?.rating || detail?.photoId) && <button type="button" onClick={() => { onSave(dateKey, habit.id, null); onClose(); }} className="h-11 px-3 rounded-2xl border border-slate-200 dark:border-slate-700 text-xs text-slate-500">Clear</button>}
        </div>
        {detail?.at && <p className="text-[10px] text-slate-400">Last saved {captureClock(detail.at)}</p>}
      </div>
    </div>
  );
};
