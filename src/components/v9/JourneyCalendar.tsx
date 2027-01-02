import React, { useMemo, useState } from 'react';
import { BookOpen, ChevronLeft, ChevronRight, Dumbbell, Droplets, Image as ImageIcon, NotebookPen, Star, Zap } from 'lucide-react';
import type { CoreData } from '../../types/core';
import { dayActivity, monthGrid, type ActivityKind } from '../../utils/journeyCalendar';
import { toDateKey } from '../../utils/date';

const KIND_META: Record<ActivityKind, { icon: typeof Dumbbell; classes: string; label: string }> = {
  photo: { icon: ImageIcon, classes: 'bg-teal-500', label: 'photo' },
  workout: { icon: Dumbbell, classes: 'bg-emerald-500', label: 'training' },
  journal: { icon: NotebookPen, classes: 'bg-violet-500', label: 'journal' },
  review: { icon: Star, classes: 'bg-amber-500', label: 'review' },
  habits: { icon: Star, classes: 'bg-slate-400', label: 'habits' },
  reading: { icon: BookOpen, classes: 'bg-indigo-500', label: 'reading' },
  hydration: { icon: Droplets, classes: 'bg-sky-500', label: 'water goal' },
  focus: { icon: Zap, classes: 'bg-rose-500', label: 'focus' },
};

const LOAD_BG = ['bg-slate-100 dark:bg-slate-800/60', 'bg-teal-100 dark:bg-teal-500/20', 'bg-teal-200 dark:bg-teal-500/35', 'bg-teal-300 dark:bg-teal-500/50', 'bg-teal-400 dark:bg-teal-400/60'];

/**
 * v9: the Journey calendar — every day of the month at a glance, coloured by how full it was and
 * dotted by what happened (training, photos, journal, review, reading, water, focus). Tap a day
 * to see exactly what was done.
 */
export const JourneyCalendar: React.FC<{ data: CoreData; onSelectDay?: (date: string) => void; images?: Record<string, string> }> = ({ data, onSelectDay, images = {} }) => {
  const today = toDateKey();
  const [cursor, setCursor] = useState(() => `${today.slice(0, 7)}`);
  const [selected, setSelected] = useState<string>(today);
  const [year, month1] = cursor.split('-').map(Number);
  const grid = useMemo(() => monthGrid(year, month1), [year, month1]);
  const activities = useMemo(() => {
    const out: Record<string, ReturnType<typeof dayActivity>> = {};
    for (const week of grid) for (const key of week) if (key) out[key] = dayActivity(data, key);
    return out;
  }, [grid, data]);
  const day = activities[selected] || dayActivity(data, selected);
  const label = new Date(year, month1 - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const move = (dir: 1 | -1) => {
    const d = new Date(year, month1 - 1 + dir, 1);
    setCursor(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  };
  const monthHas = Object.values(activities).filter((a) => a.kinds.length).length;

  return (
    <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-[11px] font-mono uppercase tracking-widest text-teal-600 dark:text-teal-400">Calendar</p>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">{label}</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">{monthHas} active {monthHas === 1 ? 'day' : 'days'} this month</p>
        </div>
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => move(-1)} className="w-9 h-9 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center hover:border-teal-500/60" aria-label="Previous month">
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button type="button" onClick={() => { setCursor(today.slice(0, 7)); setSelected(today); }} className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold hover:border-teal-500/60">Today</button>
          <button type="button" onClick={() => move(1)} className="w-9 h-9 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center hover:border-teal-500/60" aria-label="Next month">
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-semibold text-slate-400 dark:text-slate-500">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <span key={d}>{d}</span>)}
      </div>
      <div className="space-y-1">
        {grid.map((week, wi) => (
          <div key={wi} className="grid grid-cols-7 gap-1">
            {week.map((key, ci) => {
              if (!key) return <span key={ci} />;
              const a = activities[key];
              const isToday = key === today;
              const isSelected = key === selected;
              const future = key > today;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setSelected(key);
                    onSelectDay?.(key);
                  }}
                  aria-label={`${key}: ${a.kinds.length ? a.kinds.map((k) => KIND_META[k].label).join(', ') : 'nothing logged'}`}
                  className={`relative h-12 rounded-xl flex flex-col items-center justify-center gap-0.5 transition active:scale-95 ${LOAD_BG[a.load]} ${isSelected ? 'ring-2 ring-teal-500' : ''} ${isToday ? 'font-black text-teal-700 dark:text-teal-300' : 'text-slate-700 dark:text-slate-200'} ${future ? 'opacity-40' : ''}`}
                >
                  <span className="text-sm leading-none">{Number(key.slice(8))}</span>
                  <span className="flex gap-0.5 h-1.5">
                    {a.kinds.filter((k) => k !== 'habits').slice(0, 4).map((k) => (
                      <span key={k} className={`w-1.5 h-1.5 rounded-full ${KIND_META[k].classes}`} />
                    ))}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
        {(Object.keys(KIND_META) as ActivityKind[]).map((k) => {
          const m = KIND_META[k];
          return (
            <span key={k} className="inline-flex items-center gap-1">
              <span className={`w-2 h-2 rounded-full ${m.classes}`} /> {m.label}
            </span>
          );
        })}
      </div>

      <div className="rounded-2xl bg-slate-50 dark:bg-[#0D131B] p-4 space-y-2">
        <div className="flex items-center justify-between">
          <p className="text-sm font-bold text-slate-900 dark:text-white">{selected === today ? 'Today' : new Date(`${selected}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">{day.kinds.length ? `${day.kinds.length} kinds of activity` : 'nothing logged'}</p>
        </div>
        {day.kinds.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">Train, read, drink, write or take a photo — it shows up here.</p>
        ) : (
          <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
            {day.workouts.length > 0 && <span className="rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 px-2 py-0.5">{day.workouts.length} set log{day.workouts.length === 1 ? '' : 's'} · {day.volume} reps{day.workoutMinutes ? ` · ${day.workoutMinutes} min` : ''}</span>}
            {day.pages > 0 && <span className="rounded-full bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300 px-2 py-0.5">{day.pages} pages</span>}
            {day.waterMl > 0 && <span className="rounded-full bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300 px-2 py-0.5">{Math.round(day.waterMl / 100) / 10} L water</span>}
            {day.focusMinutes > 0 && <span className="rounded-full bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300 px-2 py-0.5">{day.focusMinutes} min focus</span>}
            {day.sleepHours > 0 && <span className="rounded-full bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 px-2 py-0.5">{day.sleepHours} h sleep</span>}
            {day.tasksDone > 0 && <span className="rounded-full bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 px-2 py-0.5">{day.tasksDone} task{day.tasksDone === 1 ? '' : 's'} done</span>}
            {day.photos.length > 0 && <span className="rounded-full bg-teal-50 text-teal-700 dark:bg-teal-950/40 dark:text-teal-300 px-2 py-0.5">{day.photos.length} photo{day.photos.length === 1 ? '' : 's'}</span>}
          </div>
        )}
        {day.photos.length > 0 && (
          <div className="flex gap-2 overflow-x-auto no-scrollbar pt-1">
            {day.photos.slice(0, 6).map((p) => (
              <img key={p.id} src={images[p.mediaId || ''] || p.dataUrl || ''} alt={p.note || p.category} className="w-14 h-14 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0" />
            ))}
          </div>
        )}
      </div>
      <div className="flex gap-1.5 text-[11px] text-slate-400 dark:text-slate-500">
        <span>Quiet</span>
        {LOAD_BG.map((c, i) => <span key={c} className={`w-4 h-4 rounded ${c}`} />)}
        <span>Full</span>
      </div>
    </section>
  );
};
