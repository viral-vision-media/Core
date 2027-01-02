import React, { useMemo, useRef, useState } from 'react';
import { Brain, Camera, Check, Clock, Dumbbell, Flame, Footprints, Heart, ListChecks, Play, Plus, RotateCcw, Smartphone, Star, Trash2, Trophy, X } from 'lucide-react';
import type { Challenge, ChallengeCategory, CoreData, ProofCategory } from '../../types/core';
import { SinceTimer } from '../v5/SinceTimer';
import {
  activeChallenges,
  challengeCalendar,
  challengeCoachLine,
  CHALLENGE_CATEGORIES,
  CHALLENGE_TEMPLATES,
  evaluateChallenge,
  FLEX_GRACE_DAYS,
  MAX_ACTIVE_CHALLENGES,
  MAX_CHALLENGE_DAYS,
  MIN_CHALLENGE_DAYS,
  NewChallengeInput,
  type CalendarCellStatus,
  type ChallengeProgress,
} from '../../utils/challengeEngine';
import { compressProofImage } from '../../utils/discipline';
import { toDateKey } from '../../utils/date';
import { getProofImagesMap } from '../../utils/mediaDb';
import { speakCoachSpeech, stopActiveSpeech } from '../../utils/audio';
import { playSfx } from '../../utils/sfx';
import { AiError } from '../../services/ai';
import { aiRequestOrLocal } from '../../services/aiResilient';
import { requestCoachCue } from '../../utils/coachCue';

export interface ChallengeHubProps {
  data: CoreData;
  onStart: (input: NewChallengeInput) => void;
  onCheckIn: (id: string, dateKey: string) => void;
  onRest: (id: string, dateKey: string) => void;
  onRestart: (id: string) => void;
  onAbandon: (id: string) => void;
  onDelete: (id: string) => void;
  onLinkPhoto: (id: string, dateKey: string, proofId: string) => void;
  onAddProof: (dateKey: string, category: ProofCategory, dataUrl: string, note: string, aiResult?: { verified?: boolean; score?: number; verdict?: string; coachComment?: string }, capture?: { link?: { kind: 'habit' | 'challenge' | 'review' | 'journal' | 'day'; id?: string; label?: string } }) => string;
  onUpdateProofVerification?: (id: string, result: { verified?: boolean; score?: number; verdict?: string; coachComment?: string; caption?: string }) => void;
  onToast?: (text: string, kind?: 'info' | 'success' | 'warn') => void;
}

type Tab = 'active' | 'start' | 'history';
const CATEGORY_ICON: Record<ChallengeCategory, typeof Flame> = { discipline: Flame, health: Heart, fitness: Dumbbell, mind: Brain, digital: Smartphone, custom: Star };

const DOT: Record<CalendarCellStatus, string> = {
  done: 'bg-emerald-500',
  rest: 'bg-sky-400',
  free: 'bg-slate-300 dark:bg-slate-600 ring-2 ring-slate-400/40',
  missed: 'bg-rose-400/80',
  today: 'bg-teal-500 ring-2 ring-teal-300 animate-pulse',
  future: 'bg-slate-200 dark:bg-slate-700/70',
};

function daysOptions(): number[] {
  return [7, 10, 14, 21, 30, 45, 60, 75, 90, 120, 180, 365];
}

type ChallengePhotoVerdict = { caption?: string; coachComment?: string };

/**
 * v10: the day's photo when no AI key can describe it (busy, offline, no key) — the challenge's own
 * words become the caption and nothing is claimed about a photo nobody saw. Same shape as the AI
 * answer, so the proof record and the toast need no special case.
 */
export function localChallengePhoto(calendarDay: number, title: string): ChallengePhotoVerdict {
  return { caption: `Day ${calendarDay} photo — ${title}` };
}

/**
 * v5.5 Challenge Hub — start a challenge today (the timer starts now), check in every day, strict or
 * flexible runs, a photo per day, a coach line per state, templates and your own.
 */
export const ChallengeHub: React.FC<ChallengeHubProps> = ({ data, onStart, onCheckIn, onRest, onRestart, onAbandon, onDelete, onLinkPhoto, onAddProof, onUpdateProofVerification, onToast }) => {
  const today = toDateKey();
  const [tab, setTab] = useState<Tab>('active');
  const [catFilter, setCatFilter] = useState<ChallengeCategory | 'all'>('all');
  const [custom, setCustom] = useState({ title: '', days: 30, mode: 'flexible' as 'strict' | 'flexible', rules: '' });
  const [status, setStatus] = useState('');
  const [photoTarget, setPhotoTarget] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const name = data.settings.name;

  const list = data.challenges || [];
  const active = useMemo(() => list.filter((c) => c.status === 'active').map((c) => ({ ch: c, p: evaluateChallenge(c, today) })), [list, today]);
  const finished = useMemo(() => list.filter((c) => c.status !== 'active').sort((a, b) => (b.endedAt || '').localeCompare(a.endedAt || '')), [list]);
  const canStart = active.length < MAX_ACTIVE_CHALLENGES;
  const templates = useMemo(() => (catFilter === 'all' ? CHALLENGE_TEMPLATES : CHALLENGE_TEMPLATES.filter((t) => t.category === catFilter)), [catFilter]);

  // thumbnails of the day photos
  const photoIds = useMemo(() => list.flatMap((c) => Object.values(c.photos || {})), [list]);
  React.useEffect(() => {
    const missing = photoIds.map((id) => `media_${id}`).filter((id) => !thumbs[id]);
    if (!missing.length) return;
    void getProofImagesMap(missing).then((loaded) => {
      if (Object.keys(loaded).length) setThumbs((prev) => ({ ...prev, ...loaded }));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photoIds.join('|')]);

  const speak = (line: string) => {
    playSfx('tap');
    void speakCoachSpeech(line, data.settings, undefined, { isCue: false }).catch(() => undefined);
  };

  /** Takes the day's photo: saved as a capture linked to the challenge, described by the AI. */
  const takePhoto = async (e: React.ChangeEvent<HTMLInputElement>, ch: Challenge, p: ChallengeProgress) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    setPhotoTarget(null);
    if (!file) return;
    try {
      const dataUrl = await compressProofImage(file);
      const id = onAddProof(today, 'Challenge', dataUrl, '', undefined, { link: { kind: 'challenge', id: ch.id, label: `Day ${p.daysDone + (p.todayKept ? 0 : 1)} of ${ch.title}` } });
      onLinkPhoto(ch.id, today, id);
      playSfx('capture');
      setThumbs((prev) => ({ ...prev, [`media_${id}`]: dataUrl }));
      try {
        const base64 = dataUrl.split(',')[1] || '';
        const mimeType = dataUrl.match(/^data:([^;]+);/)?.[1] || 'image/jpeg';
        const res = await aiRequestOrLocal<ChallengePhotoVerdict>('/api/proof/verify', { imageBase64: base64, mimeType, category: 'Challenge', note: ch.title, name }, () => localChallengePhoto(p.calendarDay, ch.title));
        const r = res.value;
        onUpdateProofVerification?.(id, { caption: r.caption, coachComment: r.coachComment, verdict: 'Captured' });
        // v10: when the photo could not be described, the toast says so instead of a bare "saved".
        if (res.local) onToast?.(`Day ${p.calendarDay} photo saved. ${res.note || ''}`.trim(), 'success');
        else if (r.caption) onToast?.(`Day ${p.calendarDay} photo: ${r.caption}`, 'success');
      } catch (err) {
        // Only an input error (an unreadable photo) still lands here — the photo itself is already saved.
        const reason = err instanceof AiError && err.code === 'no-key' ? ' (add a Gemini key for the AI caption)' : '';
        onToast?.(`Day ${p.calendarDay} photo saved${reason}.`, 'success');
      }
    } catch {
      onToast?.('Could not read that photo — try another one.', 'warn');
    }
  };

  const startCustom = () => {
    const rules = custom.rules.split(/\n|;/).map((r) => r.trim()).filter(Boolean).slice(0, 8);
    if (!custom.title.trim() || !rules.length) {
      setStatus('Give it a title and at least one rule.');
      return;
    }
    onStart({ title: custom.title, days: custom.days, rules, mode: custom.mode, category: 'custom' });
    setStatus('');
    setCustom({ title: '', days: 30, mode: 'flexible', rules: '' });
    setTab('active');
    onToast?.('Challenge started — the timer is running.', 'success');
  };

  return (
    <div className="space-y-4">
      <section className="rounded-3xl bg-[#0B111A] text-white p-6 sm:p-7 border border-slate-800/90 shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-[11px] font-mono uppercase tracking-widest text-amber-300 inline-flex items-center gap-1.5"><Flame className="w-3.5 h-3.5" />Challenges</p>
          <h2 className="text-2xl font-bold mt-1">Start one today. The clock starts now.</h2>
          <p className="text-xs text-slate-400 mt-1 max-w-xl">Pick a protocol, press start, check in every day. Most allow {FLEX_GRACE_DAYS} free days — life happens. One day never erases the work.</p>
        </div>
        <div className="flex gap-2 shrink-0">
          {(['active', 'start', 'history'] as Tab[]).map((t) => (
            <button key={t} type="button" onClick={() => setTab(t)} className={`h-9 px-3 rounded-xl text-xs font-semibold transition ${tab === t ? 'bg-teal-500 text-slate-950' : 'bg-white/10 text-white hover:bg-white/15'}`}>
              {t === 'active' ? `Active${active.length ? ` (${active.length})` : ''}` : t === 'start' ? 'Start a challenge' : `History (${finished.length})`}
            </button>
          ))}
        </div>
      </section>

      {status && <p className="text-xs text-rose-600 dark:text-rose-400">{status}</p>}

      {tab === 'active' && (
        <div className="space-y-4">
          {active.length === 0 && (
            <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-6 text-center">
              <Footprints className="w-8 h-8 mx-auto text-teal-500" />
              <p className="mt-2 text-sm font-semibold text-slate-900 dark:text-white">No challenge running.</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Start with a 7-day protocol — small enough to win, long enough to matter.</p>
              <button type="button" onClick={() => setTab('start')} className="mt-4 h-10 px-4 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5"><Plus className="w-3.5 h-3.5" />Choose a challenge</button>
            </section>
          )}
          {active.map(({ ch, p }) => {
            const Icon = CATEGORY_ICON[ch.category] || Flame;
            const cells = challengeCalendar(ch, p, today);
            const todayThumb = ch.photos?.[today] ? thumbs[`media_${ch.photos[today]}`] : undefined;
            return (
              <section key={ch.id} className={`rounded-3xl bg-white dark:bg-[#121820] border p-5 sm:p-6 space-y-4 ${p.failed ? 'border-rose-300 dark:border-rose-900' : 'border-slate-200 dark:border-slate-800'}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[11px] font-mono uppercase tracking-widest text-teal-600 dark:text-teal-400 inline-flex items-center gap-1.5"><Icon className="w-3.5 h-3.5" />{CHALLENGE_CATEGORIES.find((c) => c.id === ch.category)?.label} · {ch.mode === 'strict' ? 'Hard mode' : `${FLEX_GRACE_DAYS} free days`}</p>
                    <h3 className="text-xl font-bold text-slate-900 dark:text-white truncate">{ch.title}</h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Day {p.calendarDay} of the calendar · started {ch.startDate} · ends {p.projectedEnd}{ch.resets ? ` · ${ch.resets} restart${ch.resets === 1 ? '' : 's'}` : ''}</p>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">running for</span>
                    <SinceTimer sinceIso={ch.startedAt} label="running" tone="amber" size="md" />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="rounded-2xl bg-slate-50 dark:bg-[#0D131B] p-3 flex items-center gap-3">
                    <div className="relative h-16 w-16 shrink-0">
                      <svg viewBox="0 0 36 36" className="h-16 w-16 -rotate-90">
                        <circle cx="18" cy="18" r="15.5" fill="none" className="stroke-slate-200 dark:stroke-slate-800" strokeWidth="3.5" />
                        <circle cx="18" cy="18" r="15.5" fill="none" className={p.failed ? 'stroke-rose-500' : 'stroke-emerald-500'} strokeWidth="3.5" strokeDasharray={`${(p.progressPct / 100) * 97.4} 97.4`} strokeLinecap="round" />
                      </svg>
                      <span className="absolute inset-0 flex items-center justify-center text-sm font-bold tabular-nums text-slate-900 dark:text-white">{p.daysDone}<span className="text-[10px] text-slate-400">/{ch.days}</span></span>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">days earned</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">{p.progressPct}% · run {p.run}d</p>
                    </div>
                  </div>
                  <div className="rounded-2xl bg-slate-50 dark:bg-[#0D131B] p-3 flex items-center gap-3">
                    <Clock className="w-5 h-5 text-amber-500 shrink-0" />
                    <div>
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 tabular-nums">{p.daysUntilEnd} days left</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">{ch.mode === 'strict' ? 'One miss restarts the run' : `${p.freeLeft} free day${p.freeLeft === 1 ? '' : 's'} left · ${p.missed} missed`}</p>
                    </div>
                  </div>
                  <div className="rounded-2xl bg-slate-50 dark:bg-[#0D131B] p-3 flex items-center gap-3">
                    {todayThumb ? <img src={todayThumb} alt="Today's challenge photo" className="h-12 w-12 rounded-xl object-cover" /> : <Camera className="w-5 h-5 text-teal-500 shrink-0" />}
                    <div>
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">Today's photo</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">{ch.photos?.[today] ? 'Saved to your journey' : 'Optional proof of the day'}</p>
                    </div>
                  </div>
                </div>

                {/* day dots */}
                <div className="rounded-2xl p-3 bg-slate-50 dark:bg-[#0D131B] space-y-2">
                  <div className="flex flex-wrap gap-1">
                    {cells.map((c) => (
                      <span key={c.date} title={`${c.n} · ${c.status}`} className={`h-2.5 w-2.5 rounded-full ${DOT[c.status]}`} />
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-3 text-[10px] text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-emerald-500" />done</span>
                    <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-slate-300 dark:bg-slate-600" />free day</span>
                    {ch.mode === 'strict' && <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-rose-400/80" />missed (restart)</span>}
                    {ch.mode === 'flexible' && <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-sky-400" />rest</span>}
                    <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-teal-500" />today</span>
                  </div>
                </div>

                <ul className="space-y-1.5">
                  {ch.rules.map((r, i) => (
                    <li key={i} className={`text-xs flex items-start gap-2 ${p.todayKept ? 'text-teal-700 dark:text-teal-300' : 'text-slate-700 dark:text-slate-200'}`}>
                      {p.todayKept ? <Check className="w-3.5 h-3.5 text-teal-500 mt-0.5 shrink-0" /> : <span className="mt-[7px] h-1 w-1 rounded-full bg-slate-400 dark:bg-slate-500 shrink-0" aria-hidden="true" />}
                      {r}
                    </li>
                  ))}
                </ul>

                {p.failed ? (
                  <div className="rounded-2xl bg-rose-50 dark:bg-rose-500/10 p-3 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-rose-700 dark:text-rose-300">The run used more than {FLEX_GRACE_DAYS} free days. No guilt — restart today.</p>
                    <button type="button" onClick={() => { onRestart(ch.id); requestCoachCue(`${ch.title} restarted — the clock runs again, and day one is today.`); onToast?.('Restarted — the timer runs again.', 'success'); }} className="h-9 px-3 rounded-xl bg-rose-600 text-white text-xs font-semibold inline-flex items-center gap-1.5"><RotateCcw className="w-3.5 h-3.5" />Restart today</button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" disabled={p.todayKept} onClick={() => { onCheckIn(ch.id, today); if (!p.todayKept) requestCoachCue(challengeCoachLine(evaluateChallenge({ ...ch, status: 'active', log: { ...ch.log, [today]: 'done' } }, today), ch.title)); }} className={`h-11 px-4 rounded-2xl text-xs font-bold inline-flex items-center gap-2 transition ${p.todayKept ? 'bg-emerald-600 text-white cursor-default' : 'bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 active:scale-95'}`}>
                      <Check className="w-4 h-4" />
                      {p.todayIsRest ? 'Rest day taken' : p.todayKept ? `Day ${p.daysDone} checked in` : `Check in day ${p.daysDone + 1}`}
                    </button>
                    <button type="button" onClick={() => { setPhotoTarget(ch.id); fileRef.current?.click(); }} className="h-11 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200"><Camera className="w-3.5 h-3.5" />Photo of the day</button>
                    {p.canRest && <button type="button" onClick={() => { onRest(ch.id, today); requestCoachCue(challengeCoachLine(evaluateChallenge({ ...ch, status: 'active', log: { ...ch.log, [today]: 'rest' } }, today), ch.title)); onToast?.('Rest day taken on purpose. Tomorrow you go again.'); }} className="h-11 px-4 rounded-2xl border border-sky-300 dark:border-sky-800 text-xs font-semibold text-sky-700 dark:text-sky-300">Rest day</button>}
                    <button type="button" onClick={() => speak(challengeCoachLine(p, ch.title))} className="h-11 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200"><Play className="w-3.5 h-3.5" />Hear coach</button>
                    <button type="button" onClick={() => { stopActiveSpeech(); onAbandon(ch.id); }} title="End without restarting" className="ml-auto h-9 w-9 rounded-xl text-slate-400 hover:text-rose-600 inline-flex items-center justify-center"><X className="w-4 h-4" /></button>
                  </div>
                )}
                <input ref={fileRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => photoTarget && takePhoto(e, ch, p)} />
              </section>
            );
          })}
        </div>
      )}

      {tab === 'start' && (
        <div className="space-y-4">
          {!canStart && (
            <div className="rounded-2xl bg-amber-50 dark:bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">You already run {MAX_ACTIVE_CHALLENGES} challenges — that is the most a person keeps consistent. Finish or end one first.</div>
          )}
          <div className="flex flex-wrap gap-1.5">
            {(['all', ...CHALLENGE_CATEGORIES.filter((c) => c.id !== 'custom').map((c) => c.id)] as Array<ChallengeCategory | 'all'>).map((c) => (
              <button key={c} type="button" onClick={() => setCatFilter(c)} className={`px-3 h-9 rounded-xl text-xs font-semibold border ${catFilter === c ? 'border-teal-500 bg-teal-50 text-teal-800 dark:bg-teal-500/15 dark:text-teal-200' : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'}`}>{c === 'all' ? 'All' : CHALLENGE_CATEGORIES.find((x) => x.id === c)?.label}</button>
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
            {templates.map((t) => {
              const Icon = CATEGORY_ICON[t.category] || Flame;
              return (
                <div key={t.id} className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between gap-3">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <p className="text-[11px] font-mono uppercase tracking-widest text-teal-600 dark:text-teal-400 inline-flex items-center gap-1"><Icon className="w-3.5 h-3.5" />{t.days} days</p>
                      <span className="text-[10px] font-semibold tracking-wide text-slate-500 dark:text-slate-400">{'◆'.repeat(t.hardness)}{'◇'.repeat(3 - t.hardness)} {t.mode === 'strict' ? 'hard' : 'flexible'}</span>
                    </div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">{t.title}</h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{t.tagline}</p>
                  </div>
                  <ul className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                    {t.rules.map((r, i) => <li key={i}>· {r}</li>)}
                  </ul>
                  <button type="button" disabled={!canStart} onClick={() => { if (!canStart) return; onStart({ title: t.title, days: t.days, rules: t.rules, mode: t.mode, category: t.category, templateId: t.id }); setTab('active'); onToast?.(`${t.title} started — the timer is running.`, 'success'); }} className="w-full h-10 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-semibold disabled:opacity-40 active:scale-95 transition">Start today</button>
                </div>
              );
            })}
          </div>

          <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-3">
            <p className="text-[11px] font-mono uppercase tracking-widest text-teal-600 dark:text-teal-400 inline-flex items-center gap-1"><Star className="w-3.5 h-3.5" />Build your own</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="block sm:col-span-2">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">Title</span>
                <input value={custom.title} onChange={(e) => setCustom({ ...custom, title: e.target.value })} placeholder="30-Day No Caffeine After Noon" className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm" />
              </label>
              <label className="block">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">Length (days)</span>
                <select value={custom.days} onChange={(e) => setCustom({ ...custom, days: Math.max(MIN_CHALLENGE_DAYS, Math.min(MAX_CHALLENGE_DAYS, Number(e.target.value))) })} className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm">
                  {daysOptions().map((d) => <option key={d} value={d}>{d} days</option>)}
                </select>
              </label>
              <label className="block sm:col-span-3">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">Daily rules — one per line</span>
                <textarea value={custom.rules} onChange={(e) => setCustom({ ...custom, rules: e.target.value })} rows={3} placeholder={'No coffee after 12:00\nLog every craving\n20-minute walk instead'} className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm" />
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex gap-2" role="radiogroup" aria-label="Mode">
                {(['flexible', 'strict'] as const).map((m) => (
                  <button key={m} type="button" role="radio" aria-checked={custom.mode === m} onClick={() => setCustom({ ...custom, mode: m })} className={`px-3 h-9 rounded-xl text-xs font-semibold border ${custom.mode === m ? 'border-teal-500 bg-teal-50 text-teal-800 dark:bg-teal-500/15 dark:text-teal-200' : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'}`}>{m === 'flexible' ? `Flexible (${FLEX_GRACE_DAYS} free days)` : 'Strict (one miss restarts)'}</button>
                ))}
              </div>
              <button type="button" onClick={startCustom} disabled={!canStart} className="ml-auto h-10 px-4 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-semibold disabled:opacity-40 inline-flex items-center gap-1.5"><Play className="w-3.5 h-3.5" />Start the timer</button>
            </div>
          </section>
        </div>
      )}

      {tab === 'history' && (
        <div className="space-y-2.5">
          {finished.length === 0 && <p className="text-xs text-slate-500 dark:text-slate-400">Finished challenges will appear here.</p>}
          {finished.map((ch) => {
            const days = ch.finalDays ?? 0;
            return (
              <div key={ch.id} className="rounded-2xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap items-center gap-3">
                <span className={`h-9 w-9 rounded-xl flex items-center justify-center ${ch.status === 'completed' ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300' : ch.status === 'failed' ? 'bg-rose-50 text-rose-600 dark:bg-rose-500/15' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'}`}>
                  {ch.status === 'completed' ? <Trophy className="w-4 h-4" /> : ch.status === 'failed' ? <X className="w-4 h-4" /> : <ListChecks className="w-4 h-4" />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">{ch.title}</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">{ch.status === 'completed' ? `Completed · ${days}/${ch.days} days` : ch.status === 'failed' ? `Ended after ${days} days · ${ch.resets} restart${ch.resets === 1 ? '' : 's'}` : `Stopped · ${days}/${ch.days} days`} · {ch.startDate}</p>
                </div>
                <button type="button" disabled={!canStart} onClick={() => { onRestart(ch.id); setTab('active'); }} className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-40 inline-flex items-center gap-1"><RotateCcw className="w-3.5 h-3.5" />Run again</button>
                <button type="button" onClick={() => onDelete(ch.id)} aria-label={`Delete ${ch.title}`} className="h-9 w-9 rounded-xl text-slate-400 hover:text-rose-600 inline-flex items-center justify-center"><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
