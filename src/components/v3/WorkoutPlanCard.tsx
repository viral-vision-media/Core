/**
 * v3 AI workout plan (Training page): goal + level → a 7-day plan; today's session launches.
 * The exercise catalogue lives in this page's lazy chunk, so the main bundle stays lean.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Dumbbell, Play, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import type { CoreData, WorkoutPlan } from '../../types/core';
import { BANGLA_WEEKDAYS_SHORT, formatWeekdayBangla } from '../../utils/date';
import { wall } from '../../utils/clock';
import { aiRequestOrLocal } from '../../services/aiResilient';
import { configuredProfileCount } from '../../services/aiProfiles';
import { WORKOUT_GOALS, WORKOUT_LEVELS, todaySession, validateWorkoutPlan, type WorkoutGoal, type WorkoutLevel } from '../../utils/workoutPlan';
import { emit, on as busOn, takePending } from '../../utils/appBus';
import { Btn, Chip, inputCls, Label, V3Card } from './v3ui';
// Static import: this component is only rendered from the lazy Training page.
import { EXERCISES, type ExerciseSpec } from '../../data/exercises';

const EXERCISES_BY_ID = new Map<string, ExerciseSpec>(EXERCISES.map((e) => [e.id, e]));

export interface WorkoutPlanCardProps {
  data: CoreData;
  /** Launches today's session; defaults to the gymLaunch event the Training page listens to. */
  onStart?: (exerciseId: string, sets: number, reps: number) => void;
  onSetPlan: (plan: WorkoutPlan | null) => void;
  onToast: (text: string, kind?: 'info' | 'success' | 'warn') => void;
}

const MUSCLE_COLOR: Record<string, 'teal' | 'sky' | 'amber' | 'rose' | 'violet' | 'indigo' | 'emerald' | 'slate'> = {
  Upper: 'sky', Lower: 'amber', Core: 'rose', Cardio: 'emerald', Bed: 'indigo', Yoga: 'violet', Stretch: 'teal', Mind: 'slate',
};

type LocalPlanDay = { title: string; exerciseIds: string[]; sets: number; reps: number };

/**
 * v10: a 7-day plan the app builds by itself when no AI key can write one (busy, offline, no key) —
 * the same `{ days, notes }` the AI returns and the same validator afterwards, so the week grid and
 * today's session need no special case. Each training day uses one kind of unit (reps or holds) so
 * a single reps number is honest for the whole day; the days come straight from the exercise
 * catalogue this app can run, and a beginner never gets an intermediate exercise.
 */
export function localWorkoutPlan(goal: WorkoutGoal, level: WorkoutLevel, catalog: ExerciseSpec[] = EXERCISES): { days: Record<string, LocalPlanDay | null>; notes: string } {
  const sets = level === 'advanced' ? 4 : level === 'intermediate' ? 3 : 2;
  const reps = level === 'advanced' ? 15 : level === 'intermediate' ? 12 : 10;
  const holds = level === 'advanced' ? 45 : level === 'intermediate' ? 40 : 30;
  const take = (sub: ExerciseSpec['subGroup'], unit: ExerciseSpec['unit'], n: number, offset = 0) =>
    catalog.filter((e) => e.subGroup === sub && e.unit === unit && (level !== 'beginner' || e.difficulty !== 'Intermediate')).slice(offset, offset + n).map((e) => e.id);
  const uniq = (ids: string[]) => Array.from(new Set(ids));
  const cardio = (n: number, offset = 0) => take('Cardio', 'reps', n, offset);
  const upper = (n: number, offset = 0) => take('Upper', 'reps', n, offset);
  const lower = (n: number, offset = 0) => take('Lower', 'reps', n, offset);
  const yoga = (n: number, offset = 0) => take('Yoga', 'sec', n, offset);
  const coreHolds = ['plank', 'wall_sit'].filter((id) => catalog.some((e) => e.id === id));
  const day = (title: string, ids: string[], count: number): LocalPlanDay => ({ title, exerciseIds: uniq(ids).filter((id) => catalog.some((e) => e.id === id)).slice(0, 6), sets, reps: count });

  const byGoal: Record<WorkoutGoal, LocalPlanDay[]> = {
    strength: [day('Push', upper(3), reps), day('Legs & core', [...lower(3), 'crunches'], reps), day('Core holds', coreHolds, holds)],
    fatloss: [day('Full-body circuit', [...upper(2), ...lower(2), 'crunches'], reps), day('Cardio intervals', cardio(4), reps), day('Circuit B', [...upper(2, 2), ...lower(2, 2), 'crunches'], reps)],
    flexibility: [day('Yoga flow', yoga(3), holds), day('Deep stretch', [...take('Stretch', 'sec', 1), ...yoga(2, 3)], holds), day('Mobility & holds', [...yoga(3), ...coreHolds], holds)],
    endurance: [day('Cardio base', cardio(2), reps), day('Cardio & legs', [...cardio(2, 2), ...lower(2)], reps), day('Core holds', coreHolds, holds)],
  };
  const finisher: Record<WorkoutGoal, LocalPlanDay> = {
    strength: day('Cardio finisher', cardio(3), reps),
    fatloss: day('Yoga recovery', yoga(3), holds),
    flexibility: day('Easy cardio', cardio(2), reps),
    endurance: day('Cardio intervals', cardio(3), reps),
  };
  const slots = level === 'advanced' ? [1, 2, 4, 5, 6] : level === 'intermediate' ? [1, 3, 5, 6] : [1, 3, 5];
  const sessions = [...byGoal[goal], finisher[goal]];
  const days: Record<string, LocalPlanDay | null> = {};
  for (let d = 0; d < 7; d++) days[String(d)] = null;
  slots.forEach((slot, i) => {
    const session = sessions[i % sessions.length];
    if (session.exerciseIds.length) days[String(slot)] = session;
  });
  const labelOf = <T extends string>(list: Array<{ value: T; label: string }>, value: T) => list.find((x) => x.value === value)?.label || String(value);
  return { days, notes: `Built by Core for ${labelOf(WORKOUT_GOALS, goal).toLowerCase()} at ${labelOf(WORKOUT_LEVELS, level).toLowerCase()} level — adjust any day to how you feel.` };
}

export const WorkoutPlanCard: React.FC<WorkoutPlanCardProps> = ({ data, onStart, onSetPlan, onToast }) => {
  const generateRef = useRef<(g?: WorkoutGoal, l?: WorkoutLevel) => Promise<void>>(async () => {});
  useEffect(() => {
    generateRef.current = generate;
  });

  // The agent's build_workout_plan tool lands here (buffered until the Training page mounts).
  useEffect(() => {
    const pending = takePending('planWorkout');
    if (pending) {
      setGoal((pending as { goal: WorkoutGoal }).goal as WorkoutGoal);
      setLevel((pending as { level: WorkoutLevel }).level as WorkoutLevel);
      window.setTimeout(() => void generateRef.current((pending as { goal: WorkoutGoal }).goal, (pending as { level: WorkoutLevel }).level), 500);
    }
    return busOn('planWorkout', (req) => {
      const r = req as { goal: WorkoutGoal; level: WorkoutLevel };
      setGoal(r.goal);
      setLevel(r.level);
      void generateRef.current(r.goal, r.level);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const plan = data.workoutPlan || null;
  const [goal, setGoal] = useState<WorkoutGoal>('strength');
  const [level, setLevel] = useState<WorkoutLevel>('beginner');
  const [minutes, setMinutes] = useState('30');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /** v10: one calm line when the plan on screen was built by the app itself, not the AI. */
  const [note, setNote] = useState('');

  const exercises = useMemo(() => EXERCISES_BY_ID, []);
  const nameOf = (id: string) => exercises.get(id)?.name || id.replace(/_/g, ' ');
  const todayIdx = wall().getDay();
  const session = todaySession(plan, wall());
  const startToday = () => {
    if (!session || !session.exerciseIds.length) return;
    if (onStart) onStart(session.exerciseIds[0], session.sets, session.reps);
    else emit('gymLaunch', { exerciseId: session.exerciseIds[0], sets: session.sets, reps: session.reps });
  };

  const generate = async (g: WorkoutGoal = goal, l: WorkoutLevel = level) => {
    setBusy(true);
    setError('');
    setNote('');
    try {
      const catalog = Array.from(exercises.values())
        .map((e) => `${e.id}: ${e.name} (${e.subGroup}, ${e.difficulty})`)
        .join('; ');
      const res = await aiRequestOrLocal<{ days?: unknown; notes?: string; provider?: string }>('/api/workout/plan', {
        goal: g, level: l, minutes: Number(minutes) || 30, restDays: 7 - Math.min(5, Math.max(3, Math.round((Number(minutes) || 30) > 45 ? 4 : 3))),
        notes: notes.trim() || 'none',
        catalog,
      }, () => localWorkoutPlan(g, l, Array.from(exercises.values())), { timeoutMs: 60000 });
      const valid = validateWorkoutPlan(res.value, Array.from(exercises.keys()), g, l);
      if (!valid) {
        setError('The plan came back incomplete — try again or pick another level.');
        return;
      }
      if (res.local) setNote(res.note || '');
      onSetPlan(valid);
      onToast('7-day plan ready — today\'s session is on the Training page', 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not build a plan.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <V3Card
      title="AI workout plan"
      icon={<Dumbbell className="w-4 h-4 text-emerald-500" />}
      action={plan ? <button type="button" onClick={() => onSetPlan(null)} title="Remove plan" className="p-1.5 text-slate-400 hover:text-rose-500"><Trash2 className="w-3.5 h-3.5" /></button> : undefined}
    >
      {plan && (
        <>
          <div className="rounded-2xl bg-slate-50 dark:bg-[#0D131B] p-3 flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">Today · {formatWeekdayBangla(wall())}</p>
              <p className="text-sm font-bold text-slate-900 dark:text-white">{session ? session.title : 'Rest day'}</p>
              {session && <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{session.exerciseIds.map(nameOf).join(' · ')} — {session.sets} × {session.reps}{session.sets > 1 ? ' sets' : ''}</p>}
              {!session && <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">Recovery is training too — walk, stretch, sleep.</p>}
            </div>
            {session && (
              <Btn onClick={startToday} small><Play className="w-3.5 h-3.5" /> Start</Btn>
            )}
          </div>

          <div className="grid grid-cols-7 gap-1.5">
            {Array.from({ length: 7 }, (_, d) => {
              const day = plan.days[String(d)];
              const today = d === todayIdx;
              return (
                <div key={d} className={`rounded-xl p-1.5 text-center border ${today ? 'border-teal-500 bg-teal-50 dark:bg-teal-500/10' : 'border-slate-200 dark:border-slate-800'}`} title={day ? `${day.title}: ${day.exerciseIds.map(nameOf).join(', ')}` : 'Rest'}>
                  <p className="text-[9px] font-mono text-slate-400 dark:text-slate-500">{BANGLA_WEEKDAYS_SHORT[d]}</p>
                  <p className={`mt-1 h-2 w-2 mx-auto rounded-full ${day ? 'bg-emerald-500' : 'bg-slate-200 dark:bg-slate-700'}`} />
                </div>
              );
            })}
          </div>
          <div className="space-y-1.5">
            {Object.keys(plan.days).sort().map((d) => {
              const day = plan.days[d];
              if (!day) return null;
              return (
                <div key={d} className="flex items-start gap-2 text-[11px]">
                  <span className="font-mono text-slate-400 dark:text-slate-500 w-12 shrink-0">{BANGLA_WEEKDAYS_SHORT[Number(d)]} · {day.title}</span>
                  <span className="flex flex-wrap gap-1">
                    {day.exerciseIds.map((id) => (
                      <Chip key={id} color={MUSCLE_COLOR[exercises.get(id)?.subGroup || ''] || 'slate'}>{nameOf(id)} {day.sets}×{day.reps}</Chip>
                    ))}
                  </span>
                </div>
              );
            })}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400"><span className="font-semibold text-slate-700 dark:text-slate-200">Goal:</span> {plan.goal} · <span className="font-semibold text-slate-700 dark:text-slate-200">Level:</span> {plan.level}{plan.notes ? ` · ${plan.notes}` : ''}</p>
        </>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-[1fr_1fr_90px] gap-2 pt-1">
        <select value={goal} onChange={(e) => setGoal(e.target.value as WorkoutGoal)} aria-label="Goal" className={inputCls}>{WORKOUT_GOALS.map((g) => (<option key={g.value} value={g.value}>{g.label}</option>))}</select>
        <select value={level} onChange={(e) => setLevel(e.target.value as WorkoutLevel)} aria-label="Level" className={inputCls}>{WORKOUT_LEVELS.map((l) => (<option key={l.value} value={l.value}>{l.label}</option>))}</select>
        <input value={minutes} onChange={(e) => setMinutes(e.target.value)} inputMode="numeric" maxLength={3} aria-label="Minutes per session" className={`${inputCls} col-span-2 sm:col-span-1`} />
      </div>
      <input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={200} placeholder="Anything the coach should know (injury, equipment…)" aria-label="Notes" className={`${inputCls} w-full`} />
      <Label className="block">Minutes per session · the coach picks only exercises this app can run</Label>
      <Btn onClick={() => void generate()} disabled={busy || configuredProfileCount() === 0}>
        {busy ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
        {busy ? 'Building…' : plan ? 'Regenerate plan' : 'Generate 7-day plan'}
      </Btn>
      {configuredProfileCount() === 0 && <p className="text-[11px] text-amber-600 dark:text-amber-400">Add an AI key in Settings → AI Providers to generate a plan.</p>}
      {note && <p className="text-[11px] text-slate-400 dark:text-slate-500">{note}</p>}
      {error && <p className="text-[11px] text-rose-600 dark:text-rose-400">{error}</p>}
      <p className="text-[10px] text-slate-400 dark:text-slate-500">The plan is general training guidance, not medical advice — stop anything that hurts.</p>
    </V3Card>
  );
};
