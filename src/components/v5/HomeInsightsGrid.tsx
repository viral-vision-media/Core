import React, { useEffect, useMemo, useState } from 'react';
import { BarChart3, Camera, Check, Flame, Footprints, Headphones, Timer, Trophy } from 'lucide-react';
import type { CaptureLink, CoreData, DayReview, NavTab, ProofCategory } from '../../types/core';
import { calculateDisciplineScore } from '../../utils/discipline';
import { addDays, toDateKey, weekStartKey } from '../../utils/date';
import { getProofImagesMap } from '../../utils/mediaDb';
import { captureLabel, latestCaptures } from '../../utils/captures';
import { activeChallenges, challengeCoachLine, evaluateChallenge } from '../../utils/challengeEngine';
import { consistencyPct, identityPhrase, strongestIdentity, totalIdentityVotes } from '../../utils/habitIntent';
import { RATING_HINTS, ratingLabel, reviewStreak, tonightLine } from '../../utils/dayReview';
import { requestCoachCue } from '../../utils/coachCue';
import { AMBIENT_SOUNDS, type AmbientSoundId } from '../../utils/audio';
import { focusActions, formatFocusClock, useFocusTimerState } from '../../utils/focusTimer';
import { SinceTimer } from './SinceTimer';
import { playSfx } from '../../utils/sfx';

export interface HomeInsightsGridProps {
  data: CoreData;
  onNavigate: (tab: NavTab) => void;
  onOpenCapture: (category?: ProofCategory, link?: CaptureLink) => void;
  onCheckInChallenge: (id: string, dateKey: string) => void;
  onSaveDayReview: (dateKey: string, review: Omit<DayReview, 'date' | 'createdAt'>) => void;
  onSpeak: (line: string) => void;
}

const Card: React.FC<{ title: string; icon: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; className?: string }> = ({ title, icon, action, children, className }) => (
  <section className={`rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-4 sm:p-5 flex flex-col gap-3 ${className?.includes('min-h-') ? '' : 'min-h-[220px]'} ${className || ''}`}>
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-sm font-bold text-slate-900 dark:text-white inline-flex items-center gap-2">{icon}{title}</h2>
      {action}
    </div>
    {children}
  </section>
);

const linkBtn = 'text-[11px] text-teal-600 dark:text-teal-300 font-semibold';

/** GitHub-style discipline heatmap: 26 weeks × 7 days, intensity = the day's discipline score. */
const Heatmap: React.FC<{ data: CoreData }> = ({ data }) => {
  const today = toDateKey();
  const { weeks, monthLabels, stats } = useMemo(() => {
    const end = weekStartKey(today); // Monday of the current week
    const cols: Array<Array<{ date: string; score: number; tracked: boolean }>> = [];
    const labels: Array<{ col: number; label: string }> = [];
    let tracked = 0;
    let total = 0;
    let best = 0;
    let lastLabel = '';
    for (let w = 0; w < 26; w++) {
      const start = addDays(end, -7 * (25 - w));
      const col: Array<{ date: string; score: number; tracked: boolean }> = [];
      for (let d = 0; d < 7; d++) {
        const date = addDays(start, d);
        if (date > today) {
          col.push({ date, score: 0, tracked: false });
          continue;
        }
        const r = calculateDisciplineScore(data, date);
        if (r.tracked) tracked++;
        total++;
        best = Math.max(best, r.score);
        col.push({ date, score: r.score, tracked: r.tracked });
      }
      cols.push(col);
      const label = new Date(`${start}T12:00:00`).toLocaleDateString('en-US', { month: 'short' });
      if (label !== lastLabel) {
        labels.push({ col: w, label });
        lastLabel = label;
      }
    }
    return { weeks: cols, monthLabels: labels, stats: { tracked, total, best } };
  }, [data, today]);

  const level = (c: { score: number; tracked: boolean }) => (!c.tracked ? 'bg-slate-100 dark:bg-slate-800/60' : c.score >= 80 ? 'bg-teal-600' : c.score >= 60 ? 'bg-teal-500' : c.score >= 40 ? 'bg-teal-400' : c.score >= 20 ? 'bg-teal-300 dark:bg-teal-500/40' : 'bg-teal-200 dark:bg-teal-500/20');
  const avg = stats.tracked ? Math.round((stats.tracked / stats.total) * 100) : 0;

  return (
    <Card title="Consistency map" icon={<BarChart3 className="w-4 h-4 text-teal-500" />} className="xl:col-span-8" action={<span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">{stats.tracked}/{stats.total} days tracked · {avg}%</span>}>
      <div className="overflow-x-auto no-scrollbar -mr-1 pr-1">
        <div className="inline-grid gap-x-1.5" style={{ gridTemplateColumns: `auto repeat(26, 11px)` }}>
          <span />
          {Array.from({ length: 26 }, (_, w) => (
            <span key={w} className="text-[9px] font-mono text-slate-400 h-3 text-center">{monthLabels.find((m) => m.col === w)?.label || ''}</span>
          ))}
          {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, row) => (
            <React.Fragment key={row}>
              <span className="text-[9px] font-mono text-slate-400 pr-1 leading-none">{row % 2 === 0 ? d : ''}</span>
              {weeks.map((col, ci) => (
                <span key={ci} title={col[row].date > today ? '' : `${col[row].date}: ${col[row].tracked ? `${col[row].score}/100` : 'not tracked'}`} className={`h-[11px] w-[11px] rounded-[3px] ${col[row].date > today ? 'bg-transparent' : level(col[row])}`} />
              ))}
            </React.Fragment>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-[10px] text-slate-500 dark:text-slate-400">
        <span>Less</span>
        <span className="h-[11px] w-[11px] rounded-[3px] bg-teal-200 dark:bg-teal-500/20" />
        <span className="h-[11px] w-[11px] rounded-[3px] bg-teal-300 dark:bg-teal-500/40" />
        <span className="h-[11px] w-[11px] rounded-[3px] bg-teal-400" />
        <span className="h-[11px] w-[11px] rounded-[3px] bg-teal-500" />
        <span className="h-[11px] w-[11px] rounded-[3px] bg-teal-600" />
        <span>More</span>
        {stats.best > 0 && <span className="ml-auto font-mono">Best day {stats.best}/100</span>}
      </div>
    </Card>
  );
};

/** The active challenge: progress, live timer since the start, today's check-in. */
const ChallengeWidget: React.FC<{ data: CoreData; onCheckIn: (id: string, dateKey: string) => void; onNavigate: (t: NavTab) => void; onSpeak: (l: string) => void }> = ({ data, onCheckIn, onNavigate, onSpeak }) => {
  const today = toDateKey();
  const active = activeChallenges(data.challenges);
  const first = active[0];
  if (!first) {
    return (
      <Card title="Challenge" icon={<Flame className="w-4 h-4 text-amber-500" />} className="xl:col-span-4">
        <div className="flex-1 flex flex-col items-center justify-center text-center gap-2 py-2">
          <Flame className="w-7 h-7 text-amber-400" />
          <p className="text-xs text-slate-500 dark:text-slate-400">Nothing running. Start one today — the timer starts the moment you press start.</p>
          <button type="button" onClick={() => onNavigate('discipline')} className="h-9 px-3 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-semibold">Choose a challenge</button>
        </div>
      </Card>
    );
  }
  const p = evaluateChallenge(first, today);
  return (
    <Card title={first.title} icon={<Flame className="w-4 h-4 text-amber-500" />} className="xl:col-span-4" action={<button type="button" onClick={() => onNavigate('discipline')} className={linkBtn}>Hub</button>}>
      <div className="flex items-center gap-4">
        <div className="relative h-20 w-20 shrink-0">
          <svg viewBox="0 0 36 36" className="h-20 w-20 -rotate-90">
            <circle cx="18" cy="18" r="15.5" fill="none" className="stroke-slate-200 dark:stroke-slate-800" strokeWidth="3.5" />
            <circle cx="18" cy="18" r="15.5" fill="none" className={p.failed ? 'stroke-rose-500' : 'stroke-amber-500'} strokeWidth="3.5" strokeDasharray={`${(p.progressPct / 100) * 97.4} 97.4`} strokeLinecap="round" />
          </svg>
          <span className="absolute inset-0 flex items-center justify-center text-base font-bold tabular-nums text-slate-900 dark:text-white">{p.daysDone}<span className="text-[10px] text-slate-400">/{first.days}</span></span>
        </div>
        <div className="min-w-0 space-y-1">
          <SinceTimer sinceIso={first.startedAt} label="running" tone="amber" size="sm" />
          <p className="text-[11px] text-slate-500 dark:text-slate-400">{p.todayKept ? (p.todayIsRest ? 'Rest day today' : 'Today checked in') : `Day ${p.daysDone + 1} is open`} · {p.daysUntilEnd} to go{first.mode === 'flexible' ? ` · ${p.freeLeft} free day${p.freeLeft === 1 ? '' : 's'} left` : ' · hard mode'}</p>
        </div>
      </div>
      <p className="text-[11px] text-slate-600 dark:text-slate-300 line-clamp-2">{challengeCoachLine(p, first.title)}</p>
      <div className="mt-auto flex gap-2">
        <button type="button" disabled={p.todayKept || p.failed} onClick={() => { onCheckIn(first.id, today); onSpeak(challengeCoachLine(evaluateChallenge({ ...first, status: 'active', log: { ...first.log, [today]: 'done' } }, today), first.title)); }} className={`flex-1 h-10 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition active:scale-95 ${p.todayKept ? 'bg-emerald-600 text-white cursor-default' : 'bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950'}`}>
          <Check className="w-3.5 h-3.5" />{p.todayKept ? 'Checked in' : `Check in day ${p.daysDone + 1}`}
        </button>
        <button type="button" onClick={() => onSpeak(challengeCoachLine(p, first.title))} aria-label="Hear the coach" className="h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200">Hear</button>
      </div>
      {active.length > 1 && <p className="text-[10px] text-slate-400">+{active.length - 1} more challenge{active.length > 2 ? 's' : ''} in the hub</p>}
    </Card>
  );
};

/** Journey: the latest captures with their time and what they belong to. */
const JourneyWidget: React.FC<{ data: CoreData; onOpenCapture: () => void; onNavigate: (t: NavTab) => void }> = ({ data, onOpenCapture, onNavigate }) => {
  const latest = useMemo(() => latestCaptures(data.proofs, 6), [data.proofs]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const key = latest.map((p) => p.mediaId || p.id).join('|');
  useEffect(() => {
    const missing = latest.map((p) => p.mediaId).filter((id): id is string => Boolean(id)).filter((id) => !thumbs[id]);
    if (!missing.length) return;
    void getProofImagesMap(missing).then((loaded) => {
      if (Object.keys(loaded).length) setThumbs((prev) => ({ ...prev, ...loaded }));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return (
    <Card title="Journey" icon={<Camera className="w-4 h-4 text-teal-500" />} className="xl:col-span-4" action={<><button type="button" onClick={() => onNavigate('journey')} className={linkBtn} title="Open the full Journey timeline">Open</button><button type="button" onClick={onOpenCapture} className={`${linkBtn} inline-flex items-center gap-1 ml-1`}><Camera className="w-3 h-3" />Capture</button></>}>
      {latest.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center gap-2">
          <Camera className="w-7 h-7 text-teal-400" />
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-[220px]">No photos yet. Capture a memory, a meal, a set, a challenge day — every detail is kept.</p>
          <button type="button" onClick={onOpenCapture} className="h-9 px-3 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-semibold">Take the first photo</button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-1.5">
            {latest.map((p) => {
              const src = (p.mediaId ? thumbs[p.mediaId] : undefined) || p.dataUrl;
              return (
                <button key={p.id} type="button" onClick={() => onNavigate('journey')} className="aspect-square rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800" title={captureLabel(p, data)}>
                  {src ? <img src={src} alt={captureLabel(p, data)} className="w-full h-full object-cover hover:opacity-90 transition" loading="lazy" /> : <span className="block w-full h-full" />}
                </button>
              );
            })}
          </div>
          <ul className="space-y-0.5">
            {latest.slice(0, 3).map((p) => (
              <li key={p.id} className="text-[10px] text-slate-500 dark:text-slate-400 truncate">{captureLabel(p, data)}{p.caption ? ` — ${p.caption}` : ''}</li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
};

/** Identity: every completion is a vote for the person you are becoming. */
const IdentityWidget: React.FC<{ data: CoreData; onNavigate: (t: NavTab) => void }> = ({ data, onNavigate }) => {
  const today = toDateKey();
  const { total, best, top } = useMemo(() => {
    const votes = data.habits.map((h) => ({ h, votes: Object.values(data.habitLogs || {}).filter((log) => (log[h.id] || 0) >= (h.type === 'boolean' ? 1 : h.target)).length }));
    const sorted = votes.sort((a, b) => b.votes - a.votes).slice(0, 3);
    return { total: totalIdentityVotes(data.habits, data.habitLogs), best: strongestIdentity(data.habits, data.habitLogs, today), top: sorted };
  }, [data, today]);
  const noVotes = !best;
  return (
    <Card title="Identity votes" icon={<Footprints className="w-4 h-4 text-violet-500" />} className="xl:col-span-4" action={<button type="button" onClick={() => onNavigate('habits')} className={linkBtn}>Habits</button>}>
      <p className="text-2xl font-bold tabular-nums text-slate-900 dark:text-white leading-none">{total}<span className="text-xs font-semibold text-slate-400 ml-1">{total === 1 ? 'vote cast' : 'votes cast'}</span></p>
      <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">{noVotes ? 'Every completion is a vote for the person you are becoming. Cast the first one today.' : <><span className="font-semibold">{best!.votes}× {best!.habit.title.toLowerCase()}</span> — {best!.votes} vote{best!.votes === 1 ? '' : 's'} as <span className="font-semibold">{identityPhrase(best!.habit)}</span>.</>}</p>
      <ul className="space-y-1.5">
        {top.map(({ h, votes }) => {
          const pct = consistencyPct(h, data.habitLogs, today);
          return (
            <li key={h.id}>
              <div className="flex justify-between text-[10px] text-slate-600 dark:text-slate-300"><span className="truncate">{h.title}</span><span className="font-mono tabular-nums shrink-0 ml-2">{votes}× · {pct}%</span></div>
              <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden"><div className="h-full bg-violet-500" style={{ width: `${pct}%` }} /></div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
};

/** Day review: rate the day, name the win, keep a photo. */
const DayReviewWidget: React.FC<{ data: CoreData; onSave: (dateKey: string, r: Omit<DayReview, 'date' | 'createdAt'>) => void; onOpenCapture: () => void }> = ({ data, onSave, onOpenCapture }) => {
  const today = toDateKey();
  const saved = data.dayReviews?.[today];
  const [rating, setRating] = useState(saved?.rating || 0);
  const [win, setWin] = useState(saved?.win || '');
  const [photoId, setPhotoId] = useState(saved?.photoId);
  const todayPhotos = useMemo(() => (data.proofs || []).filter((p) => p.date === today).slice(0, 4), [data.proofs, today]);
  const streak = reviewStreak(data.dayReviews, today);
  const name = data.settings.name;

  const save = () => {
    if (!rating) return;
    playSfx('stamp');
    onSave(today, { rating, win: win.trim(), ...(photoId ? { photoId } : {}) });
    // v5.6: the coach closes the day out loud
    requestCoachCue(tonightLine({ date: today, rating, win: win.trim(), createdAt: '' }, data.settings.name));
  };
  return (
    <Card title={saved ? `Today · ${ratingLabel(saved.rating)}` : 'Rate your day'} icon={<Trophy className="w-4 h-4 text-amber-500" />} className="xl:col-span-4" action={<span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">{streak ? `${streak} night${streak === 1 ? '' : 's'} in a row` : 'first review'}</span>}>
      <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Day rating">
        {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
          <button key={n} type="button" role="radio" aria-checked={rating === n} onClick={() => { playSfx('tap'); setRating(n); }} className={`h-8 w-8 rounded-lg text-xs font-bold tabular-nums transition ${rating === n ? 'bg-amber-500 text-white scale-105' : rating && n < rating ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'}`}>{n}</button>
        ))}
      </div>
      <p className="text-[10px] text-slate-500 dark:text-slate-400 min-h-[14px]">{rating ? RATING_HINTS[rating] : 'Ten honest seconds: how was it?'}</p>
      <input value={win} onChange={(e) => setWin(e.target.value)} maxLength={120} placeholder="The one thing you did today that mattered…" className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-xs" />
      <div className="flex items-center gap-1.5">
        {todayPhotos.map((p) => {
          const on = photoId === p.id;
          return (
            <button key={p.id} type="button" onClick={() => { playSfx('tap'); setPhotoId(on ? undefined : p.id); }} aria-label="Use this photo as photo of the day" aria-pressed={on} className={`relative h-9 w-9 rounded-lg overflow-hidden border-2 ${on ? 'border-teal-500' : 'border-transparent'}`}>
              {p.dataUrl ? <img src={p.dataUrl} alt="" className="w-full h-full object-cover" /> : <Camera className="w-4 h-4 m-2 text-slate-400" />}
              {on && <Check className="absolute inset-0 m-auto w-4 h-4 text-white drop-shadow" />}
            </button>
          );
        })}
        <button type="button" onClick={onOpenCapture} className="ml-auto h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[10px] font-semibold text-slate-600 dark:text-slate-300 inline-flex items-center gap-1"><Camera className="w-3 h-3" />Photo of the day</button>
      </div>
      <button type="button" disabled={!rating} onClick={save} className="mt-auto h-10 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-bold disabled:opacity-40 active:scale-95 transition">{saved ? 'Update review' : 'Save review'}</button>
      <p className="text-[10px] text-slate-400">{tonightLine(saved, name)}</p>
    </Card>
  );
};

/** Focus launcher: a 25-minute deep block from the home screen, with a work soundscape. */
const FocusWidget: React.FC<{ onNavigate: (t: NavTab) => void }> = ({ onNavigate }) => {
  const f = useFocusTimerState();
  return (
    <Card title="Deep work" icon={<Timer className="w-4 h-4 text-sky-500" />} className="xl:col-span-12 min-h-0" action={<button type="button" onClick={() => onNavigate('timers')} className={linkBtn}>Timer studio</button>}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-mono text-3xl font-bold tabular-nums text-slate-900 dark:text-white">{f.running || f.secondsLeft ? formatFocusClock(f.secondsLeft) : '25:00'}</span>
        {f.running ? (
          <button type="button" onClick={() => { playSfx('focusEnd'); focusActions.toggle(); }} className="h-10 px-4 rounded-xl bg-rose-600 text-white text-xs font-semibold">Pause</button>
        ) : f.secondsLeft ? (
          <>
            <button type="button" onClick={() => { playSfx('focusStart'); focusActions.toggle(); }} className="h-10 px-4 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-semibold">Resume</button>
            <button type="button" onClick={() => focusActions.reset()} className="h-10 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300">Reset</button>
          </>
        ) : (
          [25, 50].map((m) => (
            <button key={m} type="button" onClick={() => { playSfx('focusStart'); focusActions.startCustom(m, 'Deep work'); }} className="h-10 px-4 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-semibold active:scale-95 transition">Start {m} min</button>
          ))
        )}
        {f.task && <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[200px] ml-auto">{f.task}</span>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Soundscape">
        <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1 inline-flex items-center gap-1"><Headphones className="w-3.5 h-3.5 text-sky-500" />Soundscape</span>
        {[{ id: 'none' as AmbientSoundId, label: 'Off' }, ...AMBIENT_SOUNDS].map((s) => {
          const on = f.ambient === s.id;
          return (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={on}
              title={'desc' in s ? `${s.desc} — ${s.mood}` : 'Silence'}
              onClick={() => { playSfx('tap'); focusActions.setAmbient(s.id); }}
              className={`h-8 px-2.5 rounded-lg border text-[11px] font-medium transition ${on ? 'bg-sky-600 border-sky-600 text-white' : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-sky-400'}`}
            >
              {s.label}
            </button>
          );
        })}
      </div>
    </Card>
  );
};

/** v5.5 bento grid for the Home screen: heatmap, challenge, journey, identity, day review, focus. */
export const HomeInsightsGrid: React.FC<HomeInsightsGridProps> = ({ data, onNavigate, onOpenCapture, onCheckInChallenge, onSaveDayReview, onSpeak }) => (
  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-12 gap-5 items-stretch">
    <Heatmap data={data} />
    <ChallengeWidget data={data} onCheckIn={onCheckInChallenge} onNavigate={onNavigate} onSpeak={onSpeak} />
    <JourneyWidget data={data} onOpenCapture={() => onOpenCapture()} onNavigate={onNavigate} />
    <IdentityWidget data={data} onNavigate={onNavigate} />
    <DayReviewWidget data={data} onSave={onSaveDayReview} onOpenCapture={() => onOpenCapture('Memory')} />
    <FocusWidget onNavigate={onNavigate} />
  </div>
);

