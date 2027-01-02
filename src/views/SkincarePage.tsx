import React, { useMemo, useState } from 'react';
import { Camera, Flame, Plus, RotateCcw, ShowerHead, Sun, Moon, Pencil, Trash2, X, Check } from 'lucide-react';
import type { CoreData, SkincarePeriod, SkincareStep } from '../types/core';
import { morningRoutineEnd, skincareDoneCount, skincareStreak, skincareBestStreak, skincareTimes, skincareWeek, stepsForPeriod } from '../utils/skincare';
import { formatMinutes12h, formatRange, parseHm } from '../utils/routineTimeline';
import { formatShortDate, toDateKey } from '../utils/date';
import { StepTile, TONE_CLASSES } from '../components/v8/StepIcon';
import { STEP_ICON_TONES } from '../utils/routineIcons';
import { ShowerAdvisorCard } from '../components/v9/ShowerAdvisorCard';
import type { WeatherState } from '../hooks/useWeather';

export interface SkincarePageProps {
  data: CoreData;
  now: Date;
  onToggleStep: (stepId: string, dateKey?: string) => void;
  onAddStep: (step: Omit<SkincareStep, 'id'>) => void;
  onUpdateStep: (stepId: string, patch: Partial<SkincareStep>) => void;
  onDeleteStep: (stepId: string) => void;
  onResetSteps: () => void;
  onOpenCapture: (category: string) => void;
  /** v9: hourly forecast for the shower advisor. */
  weather?: WeatherState;
  onLogBath?: () => void;
  onLogShampoo: () => void;
  onSetShampooCadence: (days: number) => void;
  onSpeakLine?: (text: string) => void;
}

const ICON_OPTIONS: Array<{ value: NonNullable<SkincareStep['icon']>; label: string }> = [
  { value: 'skincare', label: '🧴 Care' }, { value: 'brush', label: '🪥 Brush' }, { value: 'shower', label: '🚿 Shower' }, { value: 'water', label: '💧 Water' },
  { value: 'sunlight', label: '☀️ Sun' }, { value: 'vitamins', label: '💊 Serum' }, { value: 'sleep', label: '🌙 Night' },
];

/**
 * v8: skincare as a real routine — ordered AM / PM steps, each with a picture, a how-to and a clock
 * time (AM follows the wake-up, PM leads up to bedtime), a streak, a week strip and photo proofs.
 * The hygiene items that used to sit on the Meals page (brush, face wash, shampoo) live here.
 */
export const SkincarePage: React.FC<SkincarePageProps> = ({ data, now, onToggleStep, onAddStep, onUpdateStep, onDeleteStep, onResetSteps, onOpenCapture, onLogShampoo, onSetShampooCadence, weather, onLogBath, onSpeakLine }) => {
  const todayKey = toDateKey(now);
  const state = data.skincare;
  const [period, setPeriod] = useState<SkincarePeriod>(() => (now.getHours() >= 17 ? 'PM' : 'AM'));
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const steps = useMemo(() => stepsForPeriod(state, period), [state, period]);
  const morningEnd = useMemo(() => morningRoutineEnd(data.routines, data.settings.wakeTime), [data.routines, data.settings.wakeTime]);
  const times = useMemo(() => skincareTimes(steps, period, data.settings.wakeTime, data.settings.bedTime, morningEnd), [steps, period, data.settings.wakeTime, data.settings.bedTime, morningEnd]);
  const { done, total } = skincareDoneCount(state, todayKey, period);
  const streak = skincareStreak(state, todayKey);
  const best = skincareBestStreak(state, todayKey);
  const week = skincareWeek(state, todayKey);
  const ratio = total ? done / total : 0;
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const liveIdx = times.findIndex((t) => !state?.logs?.[todayKey]?.[t.step.id] && nowMin >= t.start && nowMin < t.end);
  const PeriodIcon = period === 'PM' ? Moon : Sun;
  const shampoo = data.shampoo;
  const shampooDue = shampoo && shampoo.washDates.length ? shampoo.targetEveryDays - Math.round((now.getTime() - new Date(`${shampoo.washDates[0]}T12:00:00`).getTime()) / 86400000) <= 0 : true;

  const toggle = (step: SkincareStep) => {
    const wasDone = Boolean(state?.logs?.[todayKey]?.[step.id]);
    onToggleStep(step.id, todayKey);
    if (!wasDone && step.photo) window.setTimeout(() => onOpenCapture('Face Wash'), 350);
  };

  return (
    <div className="page-in space-y-4">
      <header>
        <p className="text-xs font-mono text-rose-600 dark:text-rose-400 uppercase tracking-wider">Skincare & hygiene</p>
        <h1 className="mt-1 text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">Skin, step by step</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">A real AM / PM regimen with pictures, times and a streak — brush and face wash included.</p>
      </header>
      {weather && weather.hourly.length > 0 && !data.dailyLogs[todayKey]?.dailyChecklist?.bath && <ShowerAdvisorCard data={data} weather={weather} onLogBath={onLogBath} onAskCoach={(text) => onSpeakLine?.(text)} />}

      {/* Streak / week / ring */}
      <section className="grid grid-cols-[1fr_auto] gap-3">
        <div className="rounded-3xl bg-gradient-to-br from-rose-500 to-pink-600 text-white p-4 shadow-lg shadow-rose-500/20">
          <div className="flex items-center gap-2">
            <Flame className="h-5 w-5" />
            <p className="text-2xl font-bold font-mono tabular-nums">{streak}<span className="text-sm font-medium ml-1">day{streak === 1 ? '' : 's'}</span></p>
          </div>
          <p className="text-[11px] text-white/80 mt-0.5">both routines done · best {best}</p>
          <div className="flex gap-1.5 mt-3">
            {week.map((d) => (
              <span key={d.dateKey} title={formatShortDate(d.dateKey)} className={`h-2 flex-1 rounded-full ${d.ratio === 1 ? 'bg-white' : d.ratio === 0.5 ? 'bg-white/50' : 'bg-white/20'}`} />
            ))}
          </div>
        </div>
        <div className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-3 flex flex-col items-center justify-center min-w-[116px]">
          <ProgressRing ratio={ratio} size={84} label={`${done}/${total}`} />
          <p className="text-[10px] text-slate-500 mt-1 font-mono uppercase tracking-wider">{period} routine</p>
        </div>
      </section>

      {/* AM / PM switch */}
      <div className="inline-flex p-1 rounded-2xl bg-slate-200/70 dark:bg-slate-800/80 w-full">
        {(['AM', 'PM'] as SkincarePeriod[]).map((p) => {
          const Icon = p === 'PM' ? Moon : Sun;
          const c = skincareDoneCount(state, todayKey, p);
          return (
            <button key={p} type="button" onClick={() => setPeriod(p)} className={`flex-1 h-10 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 ${period === p ? 'bg-white dark:bg-[#121820] text-slate-900 dark:text-white shadow-xs' : 'text-slate-500'}`}>
              <Icon className="h-4 w-4" /> {p} · {c.done}/{c.total}
            </button>
          );
        })}
      </div>

      {/* Steps */}
      <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-3 sm:p-4">
        <div className="flex items-center justify-between px-1 pb-2">
          <p className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2"><PeriodIcon className="h-4 w-4 text-rose-500" /> {period === 'AM' ? 'Morning' : 'Evening'} routine</p>
          <p className="text-[11px] text-slate-500 font-mono">{times.length ? `${formatMinutes12h(times[0].start)} – ${formatMinutes12h(times[times.length - 1].end)}` : ''}</p>
        </div>
        {steps.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">No steps. Add one or reset the defaults.</p>
        ) : (
          <ol className="space-y-2">
            {times.map(({ step, start, end }, i) => {
              const isDone = Boolean(state?.logs?.[todayKey]?.[step.id]);
              const live = i === liveIdx;
              const tone = TONE_CLASSES[STEP_ICON_TONES[step.icon || 'skincare']];
              return (
                <li key={step.id} className={`rounded-2xl border transition-all ${live ? `${tone.soft} ring-1 ${tone.ring} shadow-sm` : isDone ? 'bg-slate-50 dark:bg-slate-900/40 border-slate-100 dark:border-slate-800/60' : 'bg-slate-50/60 dark:bg-slate-900/30 border-slate-100 dark:border-slate-800/60'}`}>
                  <div className="flex items-center gap-3 p-3">
                    <button type="button" onClick={() => toggle(step)} className="flex items-center gap-3 min-w-0 flex-1 text-left" aria-label={`${isDone ? 'Undo' : 'Done'}: ${step.title}`}>
                      <StepTile icon={step.icon || 'skincare'} size="lg" live={live} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className={`text-sm font-bold truncate ${isDone ? 'line-through text-slate-400' : 'text-slate-900 dark:text-white'}`}>{step.title}</p>
                          <span className="text-[10px] font-mono text-slate-400 shrink-0">{formatRange(start, end)}</span>
                        </div>
                        {step.hint && <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">{step.hint}</p>}
                        <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                          <span className="text-[10px] font-mono px-1.5 py-px rounded-md bg-white dark:bg-slate-800 text-slate-500">{Math.round((step.seconds || 30))}s</span>
                          {step.product && <span className="text-[10px] px-1.5 py-px rounded-md bg-rose-500/10 text-rose-600 dark:text-rose-300">{step.product}</span>}
                          {live && <span className="text-[10px] font-bold px-1.5 py-px rounded-md bg-rose-500 text-white animate-pulse">NOW</span>}
                          {isDone && <span className="text-[10px] text-emerald-600 font-semibold">✓ done</span>}
                          {step.photo && !isDone && <span className="text-[10px] text-slate-400 inline-flex items-center gap-0.5"><Camera className="h-3 w-3" /> photo</span>}
                        </div>
                      </div>
                    </button>
                    <span className="flex flex-col gap-1 shrink-0">
                      <button type="button" onClick={() => setEditing(editing === step.id ? null : step.id)} className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label={`Edit ${step.title}`}><Pencil className="h-3.5 w-3.5" /></button>
                      <button type="button" onClick={() => toggle(step)} className={`h-7 w-7 rounded-lg border flex items-center justify-center ${isDone ? 'bg-emerald-500 border-emerald-500 text-white' : 'border-slate-300 dark:border-slate-600 text-transparent'}`} aria-label={isDone ? 'Mark not done' : 'Mark done'}><Check className="h-4 w-4 stroke-[3]" /></button>
                    </span>
                  </div>
                  {editing === step.id && (
                    <StepEditor step={step} onSave={(patch) => { onUpdateStep(step.id, patch); setEditing(null); }} onCancel={() => setEditing(null)} onDelete={() => { onDeleteStep(step.id); setEditing(null); }} />
                  )}
                </li>
              );
            })}
          </ol>
        )}
        <div className="flex items-center gap-2 mt-3 px-1">
          {editing === 'new' ? (
            <StepEditor step={{ id: '', title: '', period, seconds: 30, icon: 'skincare' }} isNew onSave={(patch) => { onAddStep({ title: patch.title || 'Step', period, seconds: patch.seconds || 30, hint: patch.hint, icon: patch.icon, photo: patch.photo, product: patch.product }); setEditing(null); }} onCancel={() => setEditing(null)} />
          ) : (
            <>
              <button type="button" onClick={() => setEditing('new')} className="h-9 px-3 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500 flex items-center gap-1.5"><Plus className="h-4 w-4" /> Add step</button>
              <span className="flex-1" />
              <button type="button" onClick={onResetSteps} className="h-9 px-3 rounded-xl text-[11px] text-slate-500 flex items-center gap-1.5 hover:bg-slate-100 dark:hover:bg-slate-800" title="Bring back hidden default steps"><RotateCcw className="h-3.5 w-3.5" /> Reset</button>
            </>
          )}
        </div>
      </section>

      {/* Hygiene: shampoo (moved here from Meals) */}
      {shampoo && (
        <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-4">
          <div className="flex items-center gap-2">
            <span className="h-9 w-9 rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-300 flex items-center justify-center"><ShowerHead className="h-5 w-5" /></span>
            <div className="flex-1">
              <p className="text-sm font-bold text-slate-900 dark:text-white">Shampoo</p>
              <p className="text-[11px] text-slate-500">{shampoo.washDates.length ? `Last wash ${formatShortDate(shampoo.washDates[0])}` : 'No wash logged yet'} · every {shampoo.targetEveryDays} days</p>
            </div>
            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${shampooDue ? 'bg-sky-500 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'}`}>{shampooDue ? 'DUE TODAY' : 'ON TRACK'}</span>
          </div>
          <div className="flex items-center gap-1.5 mt-3">
            {[2, 3, 4, 7].map((d) => (
              <button key={d} type="button" onClick={() => onSetShampooCadence(d)} className={`h-7 px-2 rounded-lg text-[10px] font-semibold ${shampoo.targetEveryDays === d ? 'bg-sky-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'}`}>{d}d</button>
            ))}
            <span className="flex-1" />
            <button type="button" onClick={onLogShampoo} className="h-8 px-3 rounded-lg bg-sky-600 text-white text-[11px] font-semibold active:scale-95">Log wash</button>
          </div>
        </section>
      )}

      <p className="text-[11px] text-slate-400 text-center">Times follow your {formatMinutes12h(parseHm(data.settings.wakeTime, 360))} wake-up and {formatMinutes12h(parseHm(data.settings.bedTime, 1350))} bedtime. Ask the coach to log or edit steps by voice.</p>
    </div>
  );
};

const ProgressRing: React.FC<{ ratio: number; size: number; label: string }> = ({ ratio, size, label }) => {
  const r = (size - 10) / 2;
  const c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="currentColor" className="text-slate-100 dark:text-slate-800" strokeWidth="8" />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="url(#skring)" strokeWidth="8" strokeLinecap="round" strokeDasharray={`${c * Math.max(0, Math.min(1, ratio))} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} className="transition-[stroke-dasharray] duration-700" />
      <defs><linearGradient id="skring" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stopColor="#f43f5e" /><stop offset="100%" stopColor="#ec4899" /></linearGradient></defs>
      <text x={size / 2} y={size / 2 + 4} textAnchor="middle" className="fill-slate-900 dark:fill-white" fontSize="14" fontWeight="700">{label}</text>
    </svg>
  );
};

const StepEditor: React.FC<{ step: SkincareStep; isNew?: boolean; onSave: (patch: Partial<SkincareStep>) => void; onCancel: () => void; onDelete?: () => void }> = ({ step, isNew, onSave, onCancel, onDelete }) => {
  const [title, setTitle] = useState(step.title);
  const [hint, setHint] = useState(step.hint || '');
  const [seconds, setSeconds] = useState(String(step.seconds || 30));
  const [product, setProduct] = useState(step.product || '');
  const [icon, setIcon] = useState<NonNullable<SkincareStep['icon']>>(step.icon || 'skincare');
  const [photo, setPhoto] = useState(Boolean(step.photo));
  return (
    <div className="mx-3 mb-3 rounded-2xl bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 p-3 space-y-2 v2-fade-up">
      <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Step name" className="h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs w-full" autoFocus />
      <input value={hint} onChange={(e) => setHint(e.target.value)} placeholder="How-to (one line)" className="h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs w-full" />
      <div className="grid grid-cols-2 gap-2">
        <input value={seconds} onChange={(e) => setSeconds(e.target.value)} inputMode="numeric" placeholder="Seconds" className="h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs" />
        <input value={product} onChange={(e) => setProduct(e.target.value)} placeholder="Product (optional)" className="h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs" />
      </div>
      <div className="flex gap-1 flex-wrap">
        {ICON_OPTIONS.map((o) => (
          <button key={o.value} type="button" onClick={() => setIcon(o.value)} className={`h-7 px-2 rounded-lg text-[11px] ${icon === o.value ? 'bg-rose-500 text-white' : 'bg-slate-100 dark:bg-slate-800'}`}>{o.label}</button>
        ))}
      </div>
      <label className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
        <input type="checkbox" checked={photo} onChange={(e) => setPhoto(e.target.checked)} /> Offer a photo proof when ticked
      </label>
      <div className="flex gap-2 pt-1">
        <button type="button" onClick={() => onSave({ title: title.trim(), hint: hint.trim() || undefined, seconds: Math.max(10, Math.round(Number(seconds) || 30)), product: product.trim() || undefined, icon, photo })} className="h-8 px-3 rounded-lg bg-rose-500 text-white text-[11px] font-semibold">{isNew ? 'Add' : 'Save'}</button>
        <button type="button" onClick={onCancel} className="h-8 px-3 rounded-lg text-[11px] text-slate-500 flex items-center gap-1"><X className="h-3.5 w-3.5" /> Cancel</button>
        {onDelete && !isNew && <button type="button" onClick={onDelete} className="h-8 px-3 rounded-lg text-[11px] text-rose-600 flex items-center gap-1 ml-auto"><Trash2 className="h-3.5 w-3.5" /> Remove</button>}
      </div>
    </div>
  );
};

export default SkincarePage;
