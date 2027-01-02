/**
 * v3 weekly deep review (Discipline page): the AI reads the last 7 days; the report is saved,
 * journalled and can be read aloud from the Script Library.
 */
import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, RefreshCw, Sparkles, Volume2 } from 'lucide-react';
import type { CoreData, WeeklyReview } from '../../types/core';
import { aiRequestOrLocal } from '../../services/aiResilient';
import { configuredProfileCount } from '../../services/aiProfiles';
import { toneInstruction } from '../../utils/strictness';
import { on as busOn, takePending } from '../../utils/appBus';
import { assessmentToText, isoWeekKey, weeklyAssessment, type WeeklyAssessment } from '../../utils/weekly';
import { realNowMs, wall } from '../../utils/clock';
import { Btn, Chip, V3Card } from './v3ui';

export interface WeeklyReviewCardProps {
  data: CoreData;
  /** Returns the saved review id. */
  onSave: (review: Omit<WeeklyReview, 'id' | 'createdAt'>) => string;
  onReadAloud: (review: WeeklyReview) => void;
  onDelete: (id: string) => void;
  onToast: (text: string, kind?: 'info' | 'success' | 'warn') => void;
}

type WeeklyAiReview = { title?: string; summary?: string; wins?: string[]; misses?: string[]; plan?: string[]; score?: number; provider?: string };

/**
 * v10: the weekly review the app writes by itself when no AI key can read the week (busy, offline,
 * no key) — the same title / summary / wins / misses / plan the AI returns, built from the week's
 * own numbers (the same assessment the AI is given), so the journal entry and the read-aloud
 * script need no special case.
 */
export function localWeeklyReview(a: WeeklyAssessment, name: string, waterGoalMl = 3000): WeeklyAiReview {
  const who = name?.trim() || 'Champion';
  const pct = Math.round(a.habitCompletion * 100);
  const habits = [...a.habits].sort((x, y) => y.ratio - x.ratio);
  const best = habits[0];
  const worst = habits[habits.length - 1];
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

  const wins: string[] = [];
  if (a.loggedDays > 0) wins.push(`${a.loggedDays} of 7 days logged`);
  if (a.avgScore > 0) wins.push(`average discipline score ${a.avgScore} (best ${a.bestScore})`);
  if (best && best.done > 0) wins.push(`"${best.title}" kept ${best.done}/${best.total} days`);
  if (a.workoutMinutes > 0) wins.push(`${a.workoutMinutes} minutes of training`);
  if (a.focusMinutes > 0) wins.push(`${a.focusMinutes} focus minutes`);
  if (a.stakesKept > 0) wins.push(`${plural(a.stakesKept, 'stake')} kept`);

  const misses: string[] = [];
  if (a.loggedDays < 7) misses.push(`${plural(7 - a.loggedDays, 'day')} not logged`);
  if (worst && worst.done < worst.total) misses.push(`"${worst.title}" missed ${worst.total - worst.done} of ${worst.total} days`);
  if (a.loggedDays > 0 && a.waterAvgMl < 0.6 * waterGoalMl) misses.push(`water averaged only ${Math.round(a.waterAvgMl).toLocaleString('en-US')} ml a day`);
  if (a.stakesBroke > 0) misses.push(`${plural(a.stakesBroke, 'stake')} broke`);
  if (a.sleepAvgHours > 0 && a.sleepAvgHours < 7) misses.push(`sleep averaged ${a.sleepAvgHours}h a night`);

  const plan = [
    worst && worst.done < worst.total
      ? `Do "${worst.title}" first every day this week — it is the habit holding the rest back.`
      : 'Log every day this week, even the bad ones — a logged miss beats a blank day.',
    'Close each evening with the two-minute log before the phone goes away.',
    a.workoutMinutes < 90 ? 'Put three 30-minute training slots in the calendar before the week starts.' : 'Keep the training slots, and add one easy walk on a rest day.',
  ];

  return {
    title: 'Weekly review',
    summary: [
      `${who}, ${a.loggedDays} of 7 days logged, habits at ${pct}%, average score ${a.avgScore}.`,
      wins.length ? `What worked: ${wins.join(', ')}.` : 'Nothing was logged this week, so the first win is simply starting again.',
      misses.length ? `What slipped: ${misses.join(', ')}.` : 'Nothing slipped that the logs can see.',
    ].join(' '),
    wins: wins.length ? wins : ['The week was reviewed — that is where every streak starts'],
    misses,
    plan,
  };
}

export const WeeklyReviewCard: React.FC<WeeklyReviewCardProps> = ({ data, onSave, onReadAloud, onDelete, onToast }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /** v10: one calm line when the review on screen was written from the week's own numbers, not the AI. */
  const [note, setNote] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const reviews = data.weeklyReviews || [];
  const assessment = weeklyAssessment(data);
  const weekKey = isoWeekKey(wall());
  const hasCurrent = reviews.some((r) => r.weekKey === weekKey);

  const runRef = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    runRef.current = run;
  });

  // The agent's weekly_review tool and the command palette trigger a run (buffered until mounted).
  useEffect(() => {
    const pending = takePending('runReview');
    if (pending) window.setTimeout(() => void runRef.current(), 400);
    return busOn('runReview', () => void runRef.current());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const run = async () => {
    setBusy(true);
    setError('');
    setNote('');
    try {
      const res = await aiRequestOrLocal<WeeklyAiReview>(
        '/api/coach/weekly-review',
        {
          name: data.settings.name,
          tone: data.settings.strictness || 'normal',
          memory: memoryText(data),
          assessment: assessmentToText(assessment),
          context: contextText(data),
        },
        () => localWeeklyReview(assessment, data.settings.name, data.settings.waterGoalMl),
        { timeoutMs: 60000 }
      );
      if (res.local) setNote(res.note || '');
      const r = res.value;
      if (!r?.summary) throw new Error('The review came back empty — try again.');
      onSave({
        weekKey,
        title: r.title || 'Weekly review',
        summary: r.summary,
        wins: r.wins || [],
        misses: r.misses || [],
        plan: r.plan || [],
      });
      onToast('Weekly review saved to your journal', 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not write the review.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <V3Card title="Weekly deep review" icon={<BookOpen className="w-4 h-4 text-violet-500" />} action={<Chip color="violet">avg {assessment.avgScore}</Chip>}>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        7 days · {assessment.loggedDays} logged · habits {Math.round(assessment.habitCompletion * 100)}% · training {assessment.workoutMinutes}m · focus {assessment.focusMinutes}m · stakes {assessment.stakesKept}/{assessment.stakesBroke}.
      </p>
      <div className="flex flex-wrap gap-2">
        <Btn onClick={() => void run()} disabled={busy || configuredProfileCount() === 0}>
          {busy ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
          {busy ? 'Reviewing the week…' : hasCurrent ? 'Review again' : 'Review my week'}
        </Btn>
      </div>
      {configuredProfileCount() === 0 && <p className="text-[11px] text-amber-600 dark:text-amber-400">Add an AI key in Settings → AI Providers for the review.</p>}
      {note && <p className="text-[11px] text-slate-400 dark:text-slate-500">{note}</p>}
      {error && <p className="text-[11px] text-rose-600 dark:text-rose-400">{error}</p>}

      {reviews.length > 0 && (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
          {[...reviews].sort((a, b) => b.weekKey.localeCompare(a.weekKey)).slice(0, 8).map((r) => {
            const open = expanded === r.id;
            return (
              <li key={r.id} className="py-2 space-y-1.5">
                <button type="button" onClick={() => setExpanded(open ? null : r.id)} className="w-full flex items-center justify-between gap-2 text-left">
                  <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">{r.title} <span className="font-mono text-[10px] text-slate-400">· {r.weekKey}</span></span>
                  <span className="text-[10px] text-slate-400">{open ? 'hide' : 'open'}</span>
                </button>
                {open && (
                  <div className="space-y-2 pl-1">
                    <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">{r.summary}</p>
                    {r.wins.length > 0 && <p className="text-[11px] text-emerald-700 dark:text-emerald-300"><span className="font-semibold">Wins:</span> {r.wins.join(' · ')}</p>}
                    {r.misses.length > 0 && <p className="text-[11px] text-amber-700 dark:text-amber-300"><span className="font-semibold">Misses:</span> {r.misses.join(' · ')}</p>}
                    {r.plan.length > 0 && (
                      <ol className="text-[11px] text-slate-600 dark:text-slate-300 list-decimal pl-4 space-y-0.5">
                        {r.plan.map((p, i) => (<li key={i}>{p}</li>))}
                      </ol>
                    )}
                    <div className="flex gap-2">
                      <Btn small tone="ghost" onClick={() => onReadAloud(r)}><Volume2 className="w-3.5 h-3.5" /> {r.scriptId ? 'Read again' : 'Read aloud'}</Btn>
                      <Btn small tone="ghost" onClick={() => onDelete(r.id)}>Delete</Btn>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </V3Card>
  );
};

function memoryText(data: CoreData): string {
  const entries = data.agentMemory || [];
  return entries.length ? entries.slice(0, 10).map((e) => `- ${e.fact}`).join('\n') : '';
}

function contextText(data: CoreData): string {
  const parts: string[] = [];
  const quit = (data.quitHabits || []).slice(0, 4).map((q) => `${q.title}: ${Math.floor((realNowMs() - new Date(q.startedAt).getTime()) / 86400000)}d clean, ${q.resets} resets`);
  if (quit.length) parts.push(`Quit clocks: ${quit.join('; ')}`);
  const expenses = (data.expenses || []).slice(0, 10).reduce((s, e) => s + (e.amount || 0), 0);
  parts.push(`Recent expenses (last 10 entries): ${expenses}`);
  const meds = (data.medicines || []).slice(0, 6).map((m) => m.name);
  if (meds.length) parts.push(`Medicines in use: ${meds.join(', ')}`);
  parts.push(`Coach tone: ${toneInstruction(data.settings.strictness)}`);
  return parts.join('\n');
}
