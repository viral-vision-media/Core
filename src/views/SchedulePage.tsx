import React, { useMemo, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Clock3, DoorOpen, MapPin, Plus, Sparkles, Trash2, Wand2, X, Check } from 'lucide-react';
import type { CoreData, ScheduleCategory, ScheduleEvent, SchedulePlace } from '../types/core';
import { buildDayTimeline, describeAbsence, eventDuration, findConflicts, flexibleTasksForDay, freeSlots, nowOrNext, replanAroundAbsence, type TimelineItem } from '../utils/schedule';
import { formatMinutes12h, formatRange, parseHm, toHm } from '../utils/routineTimeline';
import { SCHEDULE_VISUALS } from '../utils/routineIcons';
import { addDays, formatFullDate, toDateKey } from '../utils/date';
import { StepTile, TONE_CLASSES } from '../components/v8/StepIcon';

export interface SchedulePageProps {
  data: CoreData;
  now: Date;
  onAddEvent: (event: Omit<ScheduleEvent, 'id' | 'createdAt'> & { id?: string }) => string;
  onUpdateEvent: (id: string, patch: Partial<ScheduleEvent>) => void;
  onDeleteEvent: (id: string) => void;
  onToggleDone: (id: string, dateKey?: string) => void;
  onApplyMoves: (moves: Array<{ id: string; start: string; end?: string; reason?: string }>) => void;
  /** v8: complete an open task straight from the flexible pool. */
  onToggleTask?: (id: string) => void;
  onToggleRoutineStep?: (routineId: string, stepId: string) => void;
  onToast: (text: string, kind?: 'info' | 'success' | 'warn') => void;
  onAskCoach: (text: string) => void;
  onNavigate: (tab: string) => void;
}

const CATEGORIES: ScheduleCategory[] = ['Work', 'Meeting', 'Study', 'Training', 'Meal', 'Errand', 'Personal', 'Care', 'Medicine', 'Other'];
const PLACES: Array<{ id: SchedulePlace; label: string }> = [
  { id: 'anywhere', label: 'Anywhere' },
  { id: 'home', label: 'Home' },
  { id: 'gym', label: 'Gym' },
  { id: 'office', label: 'Office' },
  { id: 'school', label: 'School' },
];

function hm(min: number): string {
  return toHm(min);
}

function fmtDur(min: number): string {
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/**
 * v8: the smart schedule. One ordered picture of the day built from every part of Core, plus the
 * two things a plain list cannot do: "plan my open tasks into the gaps" and "I'm going out — move
 * what needs home". The coach can do both by voice (tools `plan_my_day`, `im_away`).
 */
export const SchedulePage: React.FC<SchedulePageProps> = ({ data, now, onAddEvent, onUpdateEvent, onDeleteEvent, onToggleDone, onApplyMoves, onToggleTask, onToggleRoutineStep, onToast, onAskCoach, onNavigate }) => {
  const todayKey = toDateKey(now);
  const [dateKey, setDateKey] = useState(todayKey);
  const isToday = dateKey === todayKey;
  const dayDate = new Date(`${dateKey}T12:00:00`);
  const [editor, setEditor] = useState<{ id: string | null; preset?: string } | null>(null);
  const [awayOpen, setAwayOpen] = useState(false);

  const items = useMemo(() => buildDayTimeline(data, dateKey, dayDate), [data, dateKey, dayDate]);
  const conflicts = useMemo(() => findConflicts(items), [items]);
  const tasks = useMemo(() => flexibleTasksForDay(data, dateKey), [data, dateKey]);
  const nowMin = isToday ? now.getHours() * 60 + now.getMinutes() : -1;
  const { current, next } = isToday ? nowOrNext(items, nowMin) : { current: null, next: null };

  const wake = parseHm(data.settings.wakeTime, 6 * 60);
  const bed = parseHm(data.settings.bedTime, 22 * 60 + 30);
  const slots = freeSlots(items, wake + 15, bed, 30);
  const freeMinutes = slots.reduce((s, x) => s + (x.end - x.start), 0);
  const doneCount = items.filter((i) => i.done).length;

  const go = (delta: number) => setDateKey((k) => addDays(k, delta));

  // ---- "I'm away" --------------------------------------------------------------------
  const [awayFrom, setAwayFrom] = useState(toHm(Math.max(wake, Math.min(bed - 60, nowMin >= 0 ? nowMin + 15 : 14 * 60))));
  const [awayTo, setAwayTo] = useState(toHm(Math.max(wake + 60, Math.min(bed, nowMin >= 0 ? nowMin + 4 * 60 : 18 * 60))));
  const [awayPlace, setAwayPlace] = useState<SchedulePlace>('anywhere');
  const [awayReason, setAwayReason] = useState('outside');
  const preview = useMemo(() => {
    if (!awayOpen || !isToday) return null;
    const events = (data.schedule || []).filter((e) => e.date <= dateKey && (!e.endDate || e.endDate >= dateKey));
    return replanAroundAbsence(events, items, { from: parseHm(awayFrom, 0), to: parseHm(awayTo, 0), place: awayPlace, reason: awayReason });
  }, [awayOpen, isToday, data.schedule, items, awayFrom, awayTo, awayPlace, awayReason, dateKey]);

  const applyAway = () => {
    if (!preview) return;
    onApplyMoves(preview.moves.map((m) => ({ id: m.event.id, start: m.to, reason: 'moved while you are away' })));
    onToast(describeAbsence(preview).replace(/^./, (c) => c.toUpperCase()), preview.moves.length ? 'success' : 'info');
    setAwayOpen(false);
  };

  const planWithCoach = () => onAskCoach(`Plan my day for ${isToday ? 'today' : formatFullDate(dateKey)}. Put my open tasks (${tasks.map((t) => `"${t.title}"`).join(', ') || 'none'}) into the free gaps between my fixed events, keep my routines and meals, and tell me the plan in one short list.`);

  const Item: React.FC<{ item: TimelineItem }> = ({ item }) => {
    const visual = SCHEDULE_VISUALS[item.category];
    const tone = TONE_CLASSES[visual.tone];
    const isEvent = item.source === 'event';
    const isRoutine = item.source === 'routine';
    const live = isToday && !item.done && item.start <= nowMin && item.end > nowMin;
    return (
      <li className={`relative flex gap-3 ${item.moved ? 'pl-0' : ''}`}>
        <div className={`w-[62px] shrink-0 text-right pt-2.5 font-mono tabular-nums ${live ? 'text-teal-700 dark:text-teal-300' : 'text-slate-500 dark:text-slate-400'}`}>
          <div className={`text-[13px] font-semibold ${item.done ? 'line-through text-slate-400' : ''}`}>{formatMinutes12h(item.start)}</div>
          <div className="text-[10px] opacity-70">{formatMinutes12h(item.end)}</div>
        </div>
        <div className="relative shrink-0 flex flex-col items-center w-6">
          <span className={`absolute top-0 bottom-0 w-px ${live ? 'bg-teal-400' : 'bg-slate-200 dark:bg-slate-800'}`} />
          <span className={`relative mt-3 h-3.5 w-3.5 rounded-full border-2 ${item.done ? 'bg-emerald-500 border-emerald-500' : live ? `bg-teal-400 border-teal-300 animate-pulse` : 'bg-white dark:bg-[#121820] border-slate-300 dark:border-slate-600'}`} />
        </div>
        <button
          type="button"
          onClick={() => {
            if (isEvent) setEditor({ id: item.event!.id });
            else if (isRoutine && onToggleRoutineStep && item.routineId && item.stepId) onToggleRoutineStep(item.routineId, item.stepId);
            else if (item.source === 'reminder' || item.source === 'training') onNavigate('reminders');
            else if (item.source === 'medicine') onNavigate('medicines');
            else if (item.source === 'alarm' || item.source === 'wake') onNavigate('sleep');
          }}
          className={`flex-1 min-w-0 mb-1.5 text-left rounded-2xl border px-3 py-2 flex items-center gap-3 transition-all ${live ? `${tone.soft} border-transparent ring-1 ${tone.ring} shadow-sm` : item.done ? 'bg-slate-50 dark:bg-slate-900/40 border-slate-100 dark:border-slate-800/60 opacity-75' : 'bg-slate-50/60 dark:bg-slate-900/30 border-slate-100 dark:border-slate-800/60 hover:border-slate-200 dark:hover:border-slate-700'}`}
        >
          <StepTile icon={visual.icon} size="sm" live={live} />
          <div className="min-w-0 flex-1">
            <p className={`text-sm font-semibold truncate ${item.done ? 'line-through text-slate-400' : 'text-slate-900 dark:text-white'}`}>{item.title}</p>
            <div className="flex items-center gap-1.5 mt-0.5 flex-wrap text-[10px] text-slate-500 dark:text-slate-400">
              <span className="font-mono">{fmtDur(item.end - item.start)}</span>
              {isEvent && item.event?.place && item.event.place !== 'anywhere' && (
                <span className="inline-flex items-center gap-0.5 px-1.5 py-px rounded-md bg-slate-200/70 dark:bg-slate-800"><MapPin className="h-2.5 w-2.5" /> {item.event.place}</span>
              )}
              {isEvent && item.event?.flexible === false && <span className="px-1.5 py-px rounded-md bg-violet-500/15 text-violet-600 dark:text-violet-300">fixed</span>}
              {isEvent && item.event?.alarm && <span className="px-1.5 py-px rounded-md bg-rose-500/15 text-rose-600 dark:text-rose-300">alarm</span>}
              {live && <span className="font-bold text-teal-600 dark:text-teal-300 animate-pulse">NOW · {Math.max(0, Math.ceil(item.end - nowMin))} min left</span>}
              {isEvent && item.event?.movedFrom && <span className="text-amber-600 dark:text-amber-300" title={`Was ${item.event.movedFrom.start}`}>moved from {formatMinutes12h(parseHm(item.event.movedFrom.start, 0))}</span>}
              {item.note && <span className="truncate max-w-[45%]">· {item.note}</span>}
            </div>
          </div>
          {isEvent && (
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => { e.stopPropagation(); onToggleDone(item.event!.id, dateKey); }}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggleDone(item.event!.id, dateKey); } }}
              className={`h-7 w-7 rounded-lg border flex items-center justify-center shrink-0 ${item.done ? 'bg-emerald-500 border-emerald-500 text-white' : 'border-slate-300 dark:border-slate-600 text-transparent'}`}
              aria-label={item.done ? 'Mark not done' : 'Mark done'}
            >
              <Check className="h-4 w-4 stroke-[3]" />
            </span>
          )}
          {conflicts.some((c) => c.a.id === item.id || c.b.id === item.id) && (
            <span className="h-2 w-2 rounded-full bg-rose-500 shrink-0" title="Overlaps another item" />
          )}
        </button>
      </li>
    );
  };

  return (
    <div className="page-in space-y-4">
      {/* Header */}
      <header className="space-y-3">
        <div>
          <p className="text-xs font-mono text-teal-600 dark:text-teal-400 uppercase tracking-wider">Smart schedule</p>
          <h1 className="mt-1 text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">Your day, on one line</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">Routines, events, reminders, medicines and training — together. Tell the coach when plans change and it moves what needs moving.</p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => go(-1)} className="h-9 w-9 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500" aria-label="Previous day"><ChevronLeft className="h-4 w-4" /></button>
          <div className="flex-1 text-center">
            <p className="text-sm font-semibold text-slate-900 dark:text-white flex items-center justify-center gap-1.5"><CalendarDays className="h-4 w-4 text-teal-600" /> {isToday ? 'Today' : formatFullDate(dateKey)}</p>
            <p className="text-[11px] text-slate-500 font-mono">{doneCount}/{items.length} done · {freeMinutes > 0 ? `${fmtDur(freeMinutes)} free` : 'no free time'}{conflicts.length ? ` · ${conflicts.length} overlap${conflicts.length > 1 ? 's' : ''}` : ''}</p>
          </div>
          <button type="button" onClick={() => go(1)} className="h-9 w-9 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500" aria-label="Next day"><ChevronRight className="h-4 w-4" /></button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => setEditor({ id: null, preset: hm(Math.max(wake, nowMin >= 0 ? nowMin + 30 : 9 * 60)) })} className="h-11 rounded-2xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold flex items-center justify-center gap-2 active:scale-[0.98] transition">
            <Plus className="h-4 w-4" /> Add event
          </button>
          <button type="button" onClick={() => setAwayOpen((v) => !v)} className={`h-11 rounded-2xl text-xs font-semibold flex items-center justify-center gap-2 border active:scale-[0.98] transition ${awayOpen ? 'bg-amber-500 border-amber-500 text-white' : 'bg-amber-500/10 border-amber-500/40 text-amber-700 dark:text-amber-300'}`}>
            <DoorOpen className="h-4 w-4" /> I'm away
          </button>
          <button type="button" onClick={planWithCoach} className="h-11 rounded-2xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition">
            <Sparkles className="h-4 w-4" /> Plan my day with AI
          </button>
          <button type="button" onClick={() => onAskCoach(`What is on my schedule ${isToday ? 'today' : 'on ' + formatFullDate(dateKey)}, what is free, and what should I do right now? Answer in three short lines.`)} className="h-11 rounded-2xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-2 active:scale-[0.98] transition">
            <Wand2 className="h-4 w-4 text-teal-600" /> Ask the coach
          </button>
        </div>
      </header>

      {/* Now / next */}
      {isToday && (current || next) && (
        <section className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div className={`rounded-2xl p-3 border ${current ? 'bg-teal-50 dark:bg-teal-500/10 border-teal-200 dark:border-teal-500/30' : 'bg-white dark:bg-[#121820] border-slate-200 dark:border-slate-800'}`}>
            <p className="text-[10px] font-mono uppercase tracking-wider text-teal-700 dark:text-teal-300">Now</p>
            {current ? (
              <>
                <p className="text-sm font-bold text-slate-900 dark:text-white truncate mt-0.5">{current.title}</p>
                <p className="text-[11px] text-slate-500 font-mono">{formatRange(current.start, current.end)} · {Math.max(0, Math.ceil(current.end - nowMin))} min left</p>
              </>
            ) : <p className="text-sm text-slate-500 mt-0.5">Free time — nothing is due right now.</p>}
          </div>
          <div className="rounded-2xl p-3 bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800">
            <p className="text-[10px] font-mono uppercase tracking-wider text-slate-500">Next</p>
            {next ? (
              <>
                <p className="text-sm font-bold text-slate-900 dark:text-white truncate mt-0.5">{next.title}</p>
                <p className="text-[11px] text-slate-500 font-mono">{formatRange(next.start, next.end)} · in {fmtDur(Math.max(0, next.start - nowMin))}</p>
              </>
            ) : <p className="text-sm text-slate-500 mt-0.5">Nothing else scheduled today.</p>}
          </div>
        </section>
      )}

      {/* Day bar: 24 h at a glance with the now line */}
      <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-4">
        <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 mb-2">
          <span>{formatMinutes12h(wake)}</span><span>{formatMinutes12h((wake + bed) / 2)}</span><span>{formatMinutes12h(bed)}</span>
        </div>
        <div className="relative h-9 rounded-xl bg-slate-100 dark:bg-slate-900 overflow-hidden">
          {items.map((item) => {
            const left = ((item.start - wake) / Math.max(1, bed - wake)) * 100;
            const width = Math.max(1.5, ((item.end - item.start) / Math.max(1, bed - wake)) * 100);
            const tone = TONE_CLASSES[SCHEDULE_VISUALS[item.category].tone];
            return (
              <span key={item.id} title={`${item.title} ${formatRange(item.start, item.end)}`} className={`absolute top-1 bottom-1 rounded-md ${item.done ? 'bg-emerald-400/70' : `bg-gradient-to-b ${tone.bar}`} ${item.source === 'routine' ? 'opacity-60' : ''}`} style={{ left: `${Math.max(0, left)}%`, width: `${Math.min(100 - Math.max(0, left), width)}%` }} />
            );
          })}
          {isToday && nowMin >= wake && nowMin <= bed && (
            <span className="absolute top-0 bottom-0 w-0.5 bg-rose-500 shadow-[0_0_0_2px_rgba(255,255,255,0.6)]" style={{ left: `${((nowMin - wake) / Math.max(1, bed - wake)) * 100}%` }}>
              <span className="absolute -top-0.5 left-1/2 -translate-x-1/2 h-2 w-2 rounded-full bg-rose-500" />
            </span>
          )}
          {isToday && nowMin >= 0 && nowMin < wake && <span className="absolute inset-y-0 left-0 bg-slate-900/40 dark:bg-black/50" style={{ width: `${Math.min(100, ((wake - nowMin) / Math.max(1, bed - wake)) * 100)}%` }} />}
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-1 mt-2 text-[10px] text-slate-500">
          {(['Routine', 'Meal', 'Work', 'Training', 'Care'] as ScheduleCategory[]).map((c) => (
            <span key={c} className="inline-flex items-center gap-1"><span className={`h-2 w-2 rounded-sm bg-gradient-to-b ${TONE_CLASSES[SCHEDULE_VISUALS[c].tone].bar}`} />{c}</span>
          ))}
          <span className="inline-flex items-center gap-1 ml-auto"><span className="h-2 w-0.5 bg-rose-500 inline-block" /> now</span>
        </div>
      </section>

      {/* Away planner */}
      {awayOpen && (
        <section className="rounded-3xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 p-4 space-y-3 v2-fade-up">
          <div className="flex items-center justify-between">
            <p className="text-sm font-bold text-amber-900 dark:text-amber-200 flex items-center gap-2"><DoorOpen className="h-4 w-4" /> I'm away — what should move?</p>
            <button type="button" onClick={() => setAwayOpen(false)} className="h-7 w-7 rounded-lg flex items-center justify-center text-amber-700" aria-label="Close"><X className="h-4 w-4" /></button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-[11px] text-amber-800 dark:text-amber-200 flex flex-col gap-1">From
              <input type="time" value={awayFrom} onChange={(e) => setAwayFrom(e.target.value)} className="h-10 px-3 rounded-xl bg-white dark:bg-slate-900 border border-amber-200 dark:border-slate-700 text-sm" />
            </label>
            <label className="text-[11px] text-amber-800 dark:text-amber-200 flex flex-col gap-1">Until
              <input type="time" value={awayTo} onChange={(e) => setAwayTo(e.target.value)} className="h-10 px-3 rounded-xl bg-white dark:bg-slate-900 border border-amber-200 dark:border-slate-700 text-sm" />
            </label>
          </div>
          <div className="flex gap-1.5 flex-wrap">
            {PLACES.map((p) => (
              <button key={p.id} type="button" onClick={() => { setAwayPlace(p.id); setAwayReason(p.id === 'anywhere' ? 'outside' : p.id === 'office' ? 'at the office' : p.id === 'gym' ? 'at the gym' : p.id === 'school' ? 'at school' : 'at home'); }} className={`h-8 px-3 rounded-lg text-[11px] font-semibold ${awayPlace === p.id ? 'bg-amber-500 text-white' : 'bg-amber-100 dark:bg-slate-800 text-amber-800 dark:text-amber-200'}`}>{p.label}</button>
            ))}
          </div>
          <input value={awayReason} onChange={(e) => setAwayReason(e.target.value)} placeholder="Where are you going? (outside, meeting, …)" className="h-10 px-3 rounded-xl bg-white dark:bg-slate-900 border border-amber-200 dark:border-slate-700 text-xs w-full" />
          {preview && (
            <div className="text-xs text-amber-900 dark:text-amber-100 space-y-1">
              {preview.moves.map((m) => <p key={m.event.id}>↪ <b>{m.event.title}</b> {m.from} → <b>{m.to}</b> <span className="opacity-70">({m.why})</span></p>)}
              {preview.conflicts.map((e) => <p key={e.id}>⚠ <b>{e.title}</b> {e.start} stays — it is fixed and falls while you are away</p>)}
              {preview.kept.map((e) => <p key={e.id}>✓ <b>{e.title}</b> {e.start} can be done where you are</p>)}
              {!preview.moves.length && !preview.conflicts.length && !preview.kept.length && <p>Nothing on the schedule in that window.</p>}
            </div>
          )}
          <div className="flex gap-2">
            <button type="button" onClick={applyAway} disabled={!preview?.moves.length} className="h-10 px-4 rounded-xl bg-amber-500 text-white text-xs font-bold disabled:opacity-50 active:scale-[0.98]">Move {preview?.moves.length || 0} item{preview?.moves.length === 1 ? '' : 's'}</button>
            <button type="button" onClick={() => onAskCoach(`I'm going ${awayReason || 'out'} from ${awayFrom} to ${awayTo}. Look at my schedule and move whatever I can't do there; tell me what you moved and what I should do before I leave.`)} className="h-10 px-4 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-bold flex items-center gap-1.5 active:scale-[0.98]"><Sparkles className="h-3.5 w-3.5" /> Let the coach handle it</button>
          </div>
        </section>
      )}

      {/* Timeline list with free gaps */}
      <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-3 sm:p-4">
        {items.length === 0 ? (
          <div className="py-10 text-center">
            <Clock3 className="h-8 w-8 mx-auto text-slate-300 dark:text-slate-600" />
            <p className="text-sm text-slate-500 mt-2">Nothing scheduled {isToday ? 'today' : 'on this day'}.</p>
            <button type="button" onClick={planWithCoach} className="mt-3 h-9 px-3 rounded-xl bg-teal-600 text-white text-xs font-semibold">Plan it with the coach</button>
          </div>
        ) : (
          <ol className="space-y-0">
            {items.map((item, i) => {
              const prev = items[i - 1];
              const gap = prev ? item.start - prev.end : item.start - wake;
              return (
                <React.Fragment key={item.id}>
                  {gap >= 30 && (
                    <li className="flex items-center gap-3 py-1 text-[10px] font-mono text-emerald-600 dark:text-emerald-400">
                      <span className="w-[62px] shrink-0" />
                      <span className="w-6 shrink-0 flex justify-center"><span className="h-px w-3 bg-emerald-400" /></span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-500/10">free · {fmtDur(gap)}</span>
                    </li>
                  )}
                  <Item item={item} />
                </React.Fragment>
              );
            })}
          </ol>
        )}
      </section>

      {/* Flexible pool: open tasks without a time */}
      {tasks.length > 0 && (
        <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-4 space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-sm font-bold text-slate-900 dark:text-white">Open tasks · {tasks.length}</p>
            <button type="button" onClick={planWithCoach} className="text-[11px] font-semibold text-teal-600 dark:text-teal-300 flex items-center gap-1"><Sparkles className="h-3.5 w-3.5" /> Fit into gaps</button>
          </div>
          {tasks.slice(0, 8).map((t) => (
            <div key={t.id} className="flex items-center gap-2 text-sm">
              <button type="button" onClick={() => onToggleTask?.(t.id)} className="h-5 w-5 rounded border border-slate-300 dark:border-slate-600 flex items-center justify-center text-transparent hover:text-white hover:bg-emerald-500 hover:border-emerald-500" aria-label={`Complete ${t.title}`}><Check className="h-3 w-3 stroke-[3]" /></button>
              <span className="flex-1 truncate text-slate-800 dark:text-slate-100">{t.title}</span>
              <button type="button" onClick={() => setEditor({ id: null, preset: hm(Math.max(wake, next ? next.end : nowMin >= 0 ? nowMin + 15 : 9 * 60)) })} className="text-[10px] text-slate-400 hover:text-teal-600 flex items-center gap-0.5"><Plus className="h-3 w-3" /> time</button>
            </div>
          ))}
          {tasks.length > 0 && (
            <p className="text-[10px] text-slate-400">Tasks with no time live here. "Plan my day with AI" places them into the free gaps.</p>
          )}
        </section>
      )}

      {editor && (
        <EventEditor
          initial={editor.id ? (data.schedule || []).find((e) => e.id === editor.id) || null : null}
          presetStart={editor.preset}
          dateKey={dateKey}
          onClose={() => setEditor(null)}
          onSave={(ev) => {
            if (editor.id) onUpdateEvent(editor.id, ev);
            else onAddEvent({ ...ev, date: dateKey } as Omit<ScheduleEvent, 'id' | 'createdAt'>);
            setEditor(null);
          }}
          onDelete={editor.id ? () => { onDeleteEvent(editor.id!); setEditor(null); } : undefined}
        />
      )}
    </div>
  );
};

const EventEditor: React.FC<{
  initial: ScheduleEvent | null;
  presetStart?: string;
  dateKey: string;
  onClose: () => void;
  onSave: (patch: Partial<ScheduleEvent> & Pick<ScheduleEvent, 'title' | 'start' | 'category' | 'place'>) => void;
  onDelete?: () => void;
}> = ({ initial, presetStart, dateKey, onClose, onSave, onDelete }) => {
  const [title, setTitle] = useState(initial?.title || '');
  const [start, setStart] = useState(initial?.start || presetStart || '09:00');
  const [end, setEnd] = useState(initial?.end || toHm(parseHm(initial?.start || presetStart || '09:00', 540) + (initial ? eventDuration(initial) : 30)));
  const [category, setCategory] = useState<ScheduleCategory>(initial?.category || 'Other');
  const [place, setPlace] = useState<SchedulePlace>(initial?.place || 'anywhere');
  const [notes, setNotes] = useState(initial?.notes || '');
  const [alarm, setAlarm] = useState(Boolean(initial?.alarm));
  const [flexible, setFlexible] = useState(initial?.flexible !== false);
  const [repeat, setRepeat] = useState<string>(initial?.repeatDays?.join(',') || '');
  const endMin = parseHm(end, 0) <= parseHm(start, 0) ? parseHm(start, 0) + 30 : parseHm(end, 0);

  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm p-2" role="dialog" aria-modal="true" aria-label={initial ? 'Edit event' : 'New event'}>
      <div className="w-full max-w-md rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-4 space-y-3 v2-fade-up max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <p className="text-sm font-bold text-slate-900 dark:text-white">{initial ? 'Edit event' : 'New event'} · {formatFullDate(dateKey)}</p>
          <button type="button" onClick={onClose} className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-500" aria-label="Close"><X className="h-4 w-4" /></button>
        </div>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What? (Team meeting, Dentist, Grocery run)" className="h-11 px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm w-full" autoFocus />
        <div className="grid grid-cols-2 gap-2">
          <label className="text-[11px] text-slate-500 flex flex-col gap-1">Starts<input type="time" value={start} onChange={(e) => setStart(e.target.value)} className="h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm" /></label>
          <label className="text-[11px] text-slate-500 flex flex-col gap-1">Ends<input type="time" value={toHm(endMin)} onChange={(e) => setEnd(e.target.value)} className="h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm" /></label>
        </div>
        <div>
          <p className="text-[11px] text-slate-500 mb-1">Type</p>
          <div className="flex gap-1.5 flex-wrap">
            {CATEGORIES.map((c) => (
              <button key={c} type="button" onClick={() => { setCategory(c); if (place === 'anywhere' || !initial) setPlace(c === 'Training' ? 'gym' : c === 'Work' ? 'office' : c === 'Study' ? 'school' : c === 'Care' ? 'home' : 'anywhere'); }} className={`h-8 px-2.5 rounded-lg text-[11px] font-semibold ${category === c ? 'bg-teal-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>{c}</button>
            ))}
          </div>
        </div>
        <div>
          <p className="text-[11px] text-slate-500 mb-1">Where</p>
          <div className="flex gap-1.5 flex-wrap">
            {PLACES.map((p) => (
              <button key={p.id} type="button" onClick={() => setPlace(p.id)} className={`h-8 px-2.5 rounded-lg text-[11px] font-semibold ${place === p.id ? 'bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>{p.label}</button>
            ))}
          </div>
        </div>
        <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notes (optional)" className="h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs w-full" />
        <div className="flex items-center gap-2 flex-wrap text-[11px]">
          <button type="button" onClick={() => setAlarm((v) => !v)} className={`h-8 px-2.5 rounded-lg font-semibold ${alarm ? 'bg-rose-500 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>⏰ Ring like an alarm</button>
          <button type="button" onClick={() => setFlexible((v) => !v)} className={`h-8 px-2.5 rounded-lg font-semibold ${flexible ? 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300' : 'bg-violet-500 text-white'}`}>{flexible ? 'Coach may move it' : 'Fixed — never move'}</button>
          <input value={repeat} onChange={(e) => setRepeat(e.target.value)} placeholder="Repeat weekdays (e.g. 1,3,5)" className="h-8 px-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] flex-1 min-w-[120px]" />
        </div>
        <div className="flex gap-2 pt-1">
          <button type="button" onClick={() => onSave({ title: title.trim() || 'Event', start, end: toHm(endMin), category, place, notes: notes.trim() || undefined, alarm, flexible, repeatDays: repeat.trim() ? repeat.split(',').map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n >= 0 && n <= 6) : undefined })} className="h-11 flex-1 rounded-xl bg-teal-600 text-white text-xs font-bold">{initial ? 'Save' : 'Add to schedule'}</button>
          {onDelete && <button type="button" onClick={onDelete} className="h-11 px-3 rounded-xl bg-rose-500/10 text-rose-600 text-xs font-semibold flex items-center gap-1"><Trash2 className="h-4 w-4" /> Remove</button>}
        </div>
      </div>
    </div>
  );
};

export default SchedulePage;
