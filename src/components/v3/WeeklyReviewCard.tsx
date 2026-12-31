/**
 * v3 weekly deep review (Discipline page): the AI reads the last 7 days; the report is saved,
 * journalled and can be read aloud from the Script Library.
 */
import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, RefreshCw, Sparkles, Volume2 } from 'lucide-react';
import type { CoreData, WeeklyReview } from '../../types/core';
import { aiRequest } from '../../services/ai';
import { configuredProfileCount } from '../../services/aiProfiles';
import { toneInstruction } from '../../utils/strictness';
import { on as busOn, takePending } from '../../utils/appBus';
import { assessmentToText, isoWeekKey, weeklyAssessment } from '../../utils/weekly';
import { Btn, Chip, V3Card } from './v3ui';

export interface WeeklyReviewCardProps {
  data: CoreData;
  /** Returns the saved review id. */
  onSave: (review: Omit<WeeklyReview, 'id' | 'createdAt'>) => string;
  onReadAloud: (review: WeeklyReview) => void;
  onDelete: (id: string) => void;
  onToast: (text: string, kind?: 'info' | 'success' | 'warn') => void;
}

export const WeeklyReviewCard: React.FC<WeeklyReviewCardProps> = ({ data, onSave, onReadAloud, onDelete, onToast }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const reviews = data.weeklyReviews || [];
  const assessment = weeklyAssessment(data);
  const weekKey = isoWeekKey();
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
    try {
      const res = await aiRequest<{ title?: string; summary?: string; wins?: string[]; misses?: string[]; plan?: string[]; score?: number; provider?: string }>(
        '/api/coach/weekly-review',
        {
          name: data.settings.name,
          tone: data.settings.strictness || 'normal',
          memory: memoryText(data),
          assessment: assessmentToText(assessment),
          context: contextText(data),
        },
        60000
      );
      if (!res.summary) throw new Error('The review came back empty — try again.');
      onSave({
        weekKey,
        title: res.title || 'Weekly review',
        summary: res.summary,
        wins: res.wins || [],
        misses: res.misses || [],
        plan: res.plan || [],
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
  const quit = (data.quitHabits || []).slice(0, 4).map((q) => `${q.title}: ${Math.floor((Date.now() - new Date(q.startedAt).getTime()) / 86400000)}d clean, ${q.resets} resets`);
  if (quit.length) parts.push(`Quit clocks: ${quit.join('; ')}`);
  const expenses = (data.expenses || []).slice(0, 10).reduce((s, e) => s + (e.amount || 0), 0);
  parts.push(`Recent expenses (last 10 entries): ${expenses}`);
  const meds = (data.medicines || []).slice(0, 6).map((m) => m.name);
  if (meds.length) parts.push(`Medicines in use: ${meds.join(', ')}`);
  parts.push(`Coach tone: ${toneInstruction(data.settings.strictness)}`);
  return parts.join('\n');
}
