import React, { useEffect, useMemo, useState } from 'react';
import { Camera, ChevronLeft, ChevronRight, Dumbbell, Flame, Images, Mic, NotebookPen, Star, Trophy, X } from 'lucide-react';
import type { CoreData, ProofCategory, ProofPhoto } from '../types/core';
import { addDays, formatWeekdayShort, toDateKey } from '../utils/date';
import { captureClock, captureLabel } from '../utils/captures';
import { daySpeech, journeyDays, journeyStats, photoSpeech, JourneyDay } from '../utils/journey';
import { ratingLabel } from '../utils/dayReview';
import { JourneyCalendar } from '../components/v9/JourneyCalendar';
import { dayActivity, gymDay, gymDayLine } from '../utils/journeyCalendar';
import { getProofImage, getProofImagesMap } from '../utils/mediaDb';
import { speakCoachSpeech, stopActiveSpeech } from '../utils/audio';
import { playSfx } from '../utils/sfx';

interface JourneyViewProps {
  data: CoreData;
  onOpenCapture?: () => void;
}

const FEELINGS = ['', 'Brutal', 'Hard', 'Okay', 'Good', 'Great'];

function dateOf(key: string): Date {
  return new Date(`${key}T12:00:00`);
}

function dayLabel(key: string, today: string): string {
  if (key === today) return 'Today';
  if (key === addDays(today, -1)) return 'Yesterday';
  return `${formatWeekdayShort(key)} · ${dateOf(key).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}${key.slice(0, 4) !== today.slice(0, 4) ? `, ${key.slice(0, 4)}` : ''}`;
}

/** "January 15th" — what the coach says. */
function spokenDate(key: string): string {
  return dateOf(key).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
}

function monthLabel(key: string): string {
  return dateOf(key).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

/**
 * v5.6 Journey — the life timeline of everything that was kept: photos, the evening review, the
 * notes on habits, the challenge days held, the journal — day by day, newest first, spoken on tap.
 */
export const JourneyView: React.FC<JourneyViewProps> = ({ data, onOpenCapture }) => {
  const today = toDateKey();
  const days = useMemo(() => journeyDays(data), [data]);
  const stats = useMemo(() => journeyStats(days, today), [days, today]);
  const categories = useMemo(() => [...new Set(days.flatMap((d) => d.photos.map((p) => p.category)))], [days]);
  const [filter, setFilter] = useState<ProofCategory | 'All'>('All');
  const [images, setImages] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<{ day: number; index: number } | null>(null);

  // Hydrate the photos kept in IndexedDB (thumbnails stay usable until then).
  useEffect(() => {
    let active = true;
    const missing = days.flatMap((d) => d.photos.map((p) => p.mediaId)).filter((id): id is string => Boolean(id));
    if (missing.length) {
      void getProofImagesMap(missing).then((loaded) => {
        if (active) setImages((prev) => ({ ...prev, ...loaded }));
      });
    }
    return () => {
      active = false;
    };
  }, [days]);

  // The photo opened in the lightbox at full size.
  const [full, setFull] = useState<string | null>(null);
  const opened = open ? days[open.day]?.photos[open.index] : null;
  useEffect(() => {
    let active = true;
    setFull(null);
    const p = opened;
    if (!p?.mediaId || images[p.mediaId]) return;
    void getProofImage(p.mediaId).then((url) => {
      if (active && url) setFull(url);
    });
    return () => {
      active = false;
    };
  }, [opened?.id, images]);

  // Arrow keys walk the lightbox, Escape closes it.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(null);
      if (e.key === 'ArrowRight') step(1);
      if (e.key === 'ArrowLeft') step(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, days]);

  const speak = (line: string) => {
    if (!line.trim()) return;
    stopActiveSpeech();
    void speakCoachSpeech(line, data.settings, undefined).catch(() => undefined);
  };

  /** Next / previous photo in the list order of the timeline. */
  const step = (dir: 1 | -1) => {
    if (!open) return;
    playSfx('tap');
    const flat = days.flatMap((d, di) => d.photos.map((p, pi) => ({ day: di, index: pi })));
    const at = flat.findIndex((x) => x.day === open.day && x.index === open.index);
    const next = flat[at + dir];
    if (next) setOpen(next);
  };

  const visible = days.map((d) => ({ d, photos: filter === 'All' ? d.photos : d.photos.filter((p) => p.category === filter) })).filter((x) => (filter === 'All' ? true : x.photos.length > 0));
  let lastMonth = '';
  const gym = useMemo(() => gymDay(data, today), [data, today]);
  const speakGym = () => {
    const line = gymDayLine(gym);
    speak(`${today === toDateKey() ? 'Today' : 'That day'}: ${line}${gym.exercises.length ? `. ${gym.exercises.map((e) => `${e.name}, ${e.sets} sets of ${e.amount}${e.unit === 'sec' ? ' seconds' : ''}`).join('; ')}.` : ''}`);
  };

  return (
    <div className="space-y-5 pb-24 md:pb-8 animate-page">
      <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[11px] font-mono uppercase tracking-widest text-teal-600 dark:text-teal-400 inline-flex items-center gap-1.5">
            <Images className="w-3.5 h-3.5" />Journey
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">Your days, kept.</h1>
          <p className="mt-1 max-w-xl text-sm text-slate-600 dark:text-slate-300">Every photo with its note and AI description, every evening review, what each habit felt like, the challenge days you held. Tap a day to hear it.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Stat value={String(stats.photos)} label={stats.photos === 1 ? 'moment' : 'moments'} />
          <Stat value={String(stats.days)} label={stats.days === 1 ? 'day' : 'days'} />
          <Stat value={String(stats.photoStreak)} label={stats.photoStreak === 1 ? 'day photo streak' : 'days of photos'} accent={stats.photoStreak >= 3} />
          {onOpenCapture && (
            <button type="button" onClick={onOpenCapture} className="h-11 px-4 rounded-2xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-bold inline-flex items-center gap-2 active:scale-95 transition">
              <Camera className="w-4 h-4" />Capture
            </button>
          )}
        </div>
      </section>

      {/* v9: the month at a glance + today's training as one smart block */}
      <JourneyCalendar data={data} images={images} />
      {gym.active && (
        <section className="rounded-3xl bg-gradient-to-br from-emerald-600 to-teal-700 text-white p-5 shadow-lg shadow-emerald-600/20 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[11px] font-mono uppercase tracking-widest text-emerald-100 inline-flex items-center gap-1.5"><Dumbbell className="w-3.5 h-3.5" /> Smart gym today</p>
              <h2 className="mt-1 text-xl font-black tracking-tight">{gymDayLine(gym)}</h2>
            </div>
            <button type="button" onClick={() => speakGym()} className="rounded-2xl bg-white/15 hover:bg-white/25 px-3 py-2 text-xs font-bold">Hear it</button>
          </div>
          {gym.exercises.length > 0 && (
            <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
              {gym.exercises.map((e) => (
                <span key={e.name} className="rounded-full bg-white/15 px-2.5 py-1">{e.name} · {e.sets} × {e.amount}{e.unit === 'sec' ? ' s' : ''}</span>
              ))}
            </div>
          )}
          {gym.photos.length > 0 && (
            <div className="flex gap-2 overflow-x-auto no-scrollbar">
              {gym.photos.map((p) => (
                <img key={p.id} src={images[p.mediaId || ''] || p.dataUrl || ''} alt={p.note || 'gym'} onClick={() => { const di = days.findIndex((d) => d.date === p.date); const pi = days[di]?.photos.findIndex((x) => x.id === p.id) ?? -1; if (di >= 0 && pi >= 0) setOpen({ day: di, index: pi }); }} className="w-20 h-20 rounded-2xl object-cover border border-white/30 shrink-0 cursor-zoom-in" />
              ))}
            </div>
          )}
          <p className="text-[11px] text-emerald-100">{data.dailyLogs[today]?.workoutMinutes ? `Workout logged: ${data.dailyLogs[today]?.workoutType || 'training'}` : 'Log your minutes after the session and the day fills in.'}</p>
        </section>
      )}

      {days.length === 0 ? (
        <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-10 text-center space-y-3">
          <Images className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-600" />
          <p className="text-sm font-semibold text-slate-900 dark:text-white">Nothing kept yet</p>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">Take the first photo, rate your day tonight, or leave a note on a habit — it all lands here, with the moment it happened.</p>
          {onOpenCapture && (
            <button type="button" onClick={onOpenCapture} className="h-11 px-5 rounded-2xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-bold inline-flex items-center gap-2 active:scale-95 transition">
              <Camera className="w-4 h-4" />Take the first photo
            </button>
          )}
        </section>
      ) : (
        <>
          <div className="flex flex-wrap gap-1.5 sticky top-0 z-20 py-2 bg-slate-100/85 dark:bg-[#0b1017]/85 backdrop-blur" role="radiogroup" aria-label="Filter the journey">
            {['All', ...categories].map((c) => {
              const on = filter === c;
              return (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => { playSfx('tap'); setFilter(c as ProofCategory | 'All'); }}
                  className={`h-8 px-3 rounded-xl border text-xs font-medium transition ${on ? 'bg-teal-600 border-teal-600 text-white' : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#121820] text-slate-600 dark:text-slate-300 hover:border-teal-500/60'}`}
                >
                  {c === 'All' ? 'Everything' : c}
                </button>
              );
            })}
          </div>

          {visible.length === 0 && <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-10">No photo of that kind yet.</p>}

          <div className="space-y-4">
            {visible.map(({ d, photos }) => {
              const month = monthLabel(d.date);
              const showMonth = month !== lastMonth;
              lastMonth = month;
              return (
                <React.Fragment key={d.date}>
                  {showMonth && <h2 className="pt-5 first:pt-2 text-xs font-mono uppercase tracking-widest text-slate-500 dark:text-slate-400">{month}</h2>}
                  <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3" aria-label={`Journey of ${d.date}`}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                          {dayLabel(d.date, today)}
                          <span className="ml-2 font-mono text-[11px] font-normal text-slate-500 dark:text-slate-400">{d.date}</span>
                        </h3>
                        {d.review?.win && <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300 truncate">“{d.review.win}”</p>}
                        {(() => {
                          const act = dayActivity(data, d.date);
                          const bits: string[] = [];
                          if (act.workouts.length) bits.push(`${act.workouts.length} set logs · ${act.volume} reps`);
                          if (act.workoutMinutes) bits.push(`${act.workoutMinutes} min training`);
                          if (act.pages) bits.push(`${act.pages} pages`);
                          if (act.focusMinutes) bits.push(`${act.focusMinutes} min focus`);
                          if (act.waterMl) bits.push(`${Math.round(act.waterMl / 100) / 10} L water`);
                          if (act.tasksDone) bits.push(`${act.tasksDone} tasks done`);
                          return bits.length ? <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">{bits.join(' · ')}</p> : null;
                        })()}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {d.review?.rating ? (
                          <span className="inline-flex items-center gap-1 h-7 px-2 rounded-lg bg-amber-50 dark:bg-amber-500/10 text-[11px] font-semibold text-amber-700 dark:text-amber-300" title={`Rated ${d.review.rating} of 10`}>
                            <Trophy className="w-3 h-3" />{d.review.rating} · {ratingLabel(d.review.rating)}
                          </span>
                        ) : null}
                        {d.challengeDays.length > 0 && (
                          <span className="inline-flex items-center gap-1 h-7 px-2 rounded-lg bg-teal-50 dark:bg-teal-500/10 text-[11px] font-semibold text-teal-700 dark:text-teal-300" title={d.challengeDays.map((c) => `${c.title}: ${c.status === 'done' ? 'kept' : 'rest day'}`).join(' · ')}>
                            <Flame className="w-3 h-3" />
                            {d.challengeDays.filter((c) => c.status === 'done').length || d.challengeDays.length}{d.challengeDays.some((c) => c.status === 'done') ? ' kept' : ' rest'}
                          </span>
                        )}
                        {d.habitNotes.length > 0 && (
                          <span className="inline-flex items-center gap-1 h-7 px-2 rounded-lg bg-violet-50 dark:bg-violet-500/10 text-[11px] font-semibold text-violet-700 dark:text-violet-300" title={d.habitNotes.map((h) => h.title).join(' · ')}>
                            <NotebookPen className="w-3 h-3" />{d.habitNotes.length}
                          </span>
                        )}
                        {d.journals.length > 0 && (
                          <span className="inline-flex items-center gap-1 h-7 px-2 rounded-lg bg-sky-50 dark:bg-sky-500/10 text-[11px] font-semibold text-sky-700 dark:text-sky-300">Journal</span>
                        )}
                        <button
                          type="button"
                          onClick={() => { playSfx('pop'); speak(daySpeech({ ...d, photos }, spokenDate(d.date))); }}
                          aria-label={`Hear the summary of ${d.date}`}
                          title="Hear this day"
                          className="h-8 w-8 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-teal-500/60 hover:text-teal-600 inline-flex items-center justify-center active:scale-95 transition"
                        >
                          <Mic className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {photos.length > 0 && (
                      <div className={`grid gap-2 ${photos.length === 1 ? 'grid-cols-1 sm:grid-cols-2' : photos.length === 2 ? 'grid-cols-2' : photos.length === 3 ? 'grid-cols-3' : 'grid-cols-3 sm:grid-cols-4 lg:grid-cols-6'}`}>
                        {photos.map((p) => {
                          const at = d.photos.indexOf(p);
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => { playSfx('tap'); setOpen({ day: days.indexOf(d), index: at }); }}
                              className={`relative group overflow-hidden rounded-2xl bg-slate-100 dark:bg-slate-800 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 ${photos.length <= 2 ? 'aspect-[4/3]' : 'aspect-square'}`}
                              aria-label={`Open ${captureLabel(p, data)}`}
                            >
                              {(images[p.mediaId || ''] || p.dataUrl) ? (
                                <img src={images[p.mediaId || ''] || p.dataUrl} alt={p.caption || `${p.category} photo`} loading="lazy" className="absolute inset-0 w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300" />
                              ) : (
                                <span className="absolute inset-0 grid place-items-center text-slate-400"><Images className="w-5 h-5" /></span>
                              )}
                              <span className="absolute left-1.5 bottom-1.5 max-w-[calc(100%-12px)] rounded-md bg-slate-950/65 text-white text-[9px] font-semibold px-1.5 py-0.5 truncate backdrop-blur-sm">
                                {p.category}{p.timeOfDay || captureClock(p.createdAt) ? ` · ${p.timeOfDay || captureClock(p.createdAt)}` : ''}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {(d.habitNotes.length > 0 || d.challengeDays.length > 0 || d.journals.length > 0) && (
                      <ul className="space-y-1.5 pt-1 border-t border-slate-100 dark:border-slate-800/70 text-xs text-slate-700 dark:text-slate-200">
                        {d.challengeDays.map((c) => (
                          <li key={c.id} className="flex items-start gap-2">
                            <Flame className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${c.status === 'done' ? 'text-teal-500' : 'text-sky-500'}`} />
                            <span><span className="font-semibold">{c.title}</span>{c.status === 'done' ? ' — day kept' : ' — rest day, taken on purpose'}</span>
                          </li>
                        ))}
                        {d.habitNotes.map((h) => (
                          <li key={h.habitId} className="flex items-start gap-2">
                            <NotebookPen className="w-3.5 h-3.5 mt-0.5 shrink-0 text-violet-500" />
                            <span>
                              <span className="font-semibold">{h.title}</span>
                              {h.detail.rating ? <span className="ml-1.5 inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-300"><Star className="w-3 h-3 fill-current" />{FEELINGS[h.detail.rating] || h.detail.rating}</span> : null}
                              {h.detail.note ? <span className="text-slate-600 dark:text-slate-300"> — {h.detail.note}</span> : null}
                            </span>
                          </li>
                        ))}
                        {d.journals.map((j) => (
                          <li key={j.id} className="flex items-start gap-2">
                            <span className="mt-0.5 inline-flex h-3.5 w-3.5 items-center justify-center rounded bg-sky-100 dark:bg-sky-500/20 text-sky-700 dark:text-sky-300 text-[9px] font-bold shrink-0">J</span>
                            <span>
                              {j.win ? <span>Win: {j.win} </span> : null}
                              {j.lesson ? <span>Lesson: {j.lesson} </span> : null}
                              {j.gratitude ? <span>Grateful: {j.gratitude} </span> : null}
                              {j.note ? <span className="text-slate-600 dark:text-slate-300">{j.note}</span> : null}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                </React.Fragment>
              );
            })}
          </div>
        </>
      )}

      {opened && (
        <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6" role="dialog" aria-modal="true" aria-label={`${opened.category} photo`} onClick={() => setOpen(null)}>
          <div className="relative w-full max-w-5xl max-h-full grid lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-center min-h-0">
              <img src={full || images[opened.mediaId || ''] || opened.dataUrl} alt={opened.caption || `${opened.category} photo`} className="max-h-[70vh] lg:max-h-[82vh] w-auto max-w-full rounded-2xl object-contain bg-slate-900" />
            </div>
            <div className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 space-y-3 self-center max-h-[70vh] overflow-y-auto">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[11px] font-mono uppercase tracking-widest text-teal-600 dark:text-teal-400">{captureLabel(opened, data)}</p>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{dayLabel(opened.date, today)} · {opened.date}</p>
                </div>
                <button type="button" onClick={() => setOpen(null)} aria-label="Close" className="h-9 w-9 rounded-xl text-slate-400 hover:text-rose-600 inline-flex items-center justify-center shrink-0"><X className="w-4 h-4" /></button>
              </div>

              {opened.aiVerdict && (
                <p className="inline-flex flex-wrap items-center gap-1.5 rounded-xl bg-teal-50 dark:bg-teal-500/10 px-2.5 py-1.5 text-xs font-semibold text-teal-700 dark:text-teal-300">
                  {opened.aiVerdict}{opened.aiScore !== undefined ? ` · ${opened.aiScore}/100` : ''}
                </p>
              )}
              {opened.note && <p className="text-sm text-slate-900 dark:text-white">“{opened.note}”</p>}
              {opened.caption && (
                <div>
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">What the AI saw</p>
                  <p className="mt-0.5 text-sm text-slate-700 dark:text-slate-200">{opened.caption}</p>
                </div>
              )}
              {opened.aiFeedback && (
                <div>
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Coach</p>
                  <p className="mt-0.5 text-sm text-slate-700 dark:text-slate-200">{opened.aiFeedback}</p>
                </div>
              )}
              {!opened.caption && !opened.aiFeedback && !opened.note && <p className="text-xs text-slate-500 dark:text-slate-400">No description yet — with a Gemini key connected the AI describes each photo.</p>}

              <button type="button" onClick={() => speak(photoSpeech(opened))} className="w-full h-11 rounded-2xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-2 active:scale-95 transition">
                <Mic className="w-4 h-4" />Hear this moment
              </button>
              <div className="flex items-center justify-between">
                <button type="button" onClick={() => step(-1)} className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 inline-flex items-center gap-1 active:scale-95"><ChevronLeft className="w-4 h-4" />Previous</button>
                <span className="text-[11px] font-mono text-slate-400">{days[open?.day ?? 0].photos.indexOf(opened) + 1} / {days[open?.day ?? 0].photos.length}</span>
                <button type="button" onClick={() => step(1)} className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 inline-flex items-center gap-1 active:scale-95">Next<ChevronRight className="w-4 h-4" /></button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const Stat: React.FC<{ value: string; label: string; accent?: boolean }> = ({ value, label, accent }) => (
  <div className="rounded-2xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-center min-w-[92px]">
    <p className={`text-xl font-bold tabular-nums leading-none ${accent ? 'text-teal-600 dark:text-teal-400' : 'text-slate-900 dark:text-white'}`}>{value}</p>
    <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">{label}</p>
  </div>
);
