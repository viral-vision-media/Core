import React, { useState } from 'react';
import { AlertTriangle, Flame, LoaderCircle, ShieldCheck, Sparkles, Target } from 'lucide-react';
import type { CoreData, QuitHabit, Reminder } from '../types/core';
import { aiRequest } from '../services/ai';
import { QUIT_MILESTONES, cleanDays, riskHours, riskWindowLabel } from '../utils/quitEngine';
import { RISK_LEAD_MINUTES, formatMinutesAway, shieldReminderTime, topRiskWindow } from '../utils/urgeRisk';

interface QuitPlanCardProps {
  habit: QuitHabit;
  data: CoreData;
  onSetPlan: (id: string, plan: { protocol?: string[]; commitment?: string; recoveryPlan?: string; dailyLimitMinutes?: number }) => void;
  onOpenPanic: () => void;
  /** v4: arm a reminder 15 min before the learned risky window (system notification, works with the app closed). */
  onAddShield?: (reminder: Omit<Reminder, 'id'>) => void;
}

interface QuitReview {
  summary: string;
  riskTimes: string[];
  advice: string[];
  protocol: string[];
  commitment: string;
}

/** v2: per-habit recovery plan — milestones, urge protocol, daily commitment, AI review. */
export const QuitPlanCard: React.FC<QuitPlanCardProps> = ({ habit, data, onSetPlan, onOpenPanic, onAddShield }) => {
  const days = cleanDays(habit.startedAt);
  const [review, setReview] = useState<QuitReview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [protocolText, setProtocolText] = useState((habit.protocol || []).join('\n'));
  const [commitment, setCommitment] = useState(habit.commitment || '');
  const [recovery, setRecovery] = useState(habit.recoveryPlan || '');

  const runReview = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await aiRequest<QuitReview>('/api/coach/quit-review', {
        summary: `${habit.title} [${habit.category}]: ${days}d clean (best ${habit.bestStreak ?? days}d), ${habit.cravingsDefeated} urges beaten, ${habit.resets} resets. Why: "${habit.why}". Replacement: ${habit.replacement}. Current protocol: ${(habit.protocol || []).join(' → ') || 'none'}. Commitment: ${habit.commitment || 'none'}. Recovery plan: ${habit.recoveryPlan || 'none'}. Triggers logged: ${(data.triggers || []).slice(0, 12).map((t) => `${t.kind} ${t.reason} @${String(t.hour).padStart(2, '0')} ${t.note}`).join('; ') || 'none'}`,
      });
      setReview(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Coach unavailable.');
    } finally {
      setBusy(false);
    }
  };

  const applyReview = () => {
    if (!review) return;
    onSetPlan(habit.id, {
      protocol: review.protocol.length ? review.protocol : undefined,
      commitment: review.commitment || undefined,
      recoveryPlan: (review.advice || []).slice(0, 3).join(' ') || undefined,
    });
    setProtocolText(review.protocol.join('\n'));
    setCommitment(review.commitment);
    setRecovery((review.advice || []).slice(0, 3).join(' '));
    setReview(null);
  };

  const hours = riskHours(data.triggers, 3);
  const [armed, setArmed] = useState(false);
  const window = topRiskWindow(data.triggers);

  return (
    <div className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-mono text-teal-600 dark:text-teal-400 uppercase tracking-wider">Recovery plan</p>
          <h3 className="text-lg font-bold text-slate-900 dark:text-white truncate">{habit.title}</h3>
        </div>
        <button type="button" onClick={() => void runReview()} disabled={busy} className="h-9 px-3 rounded-xl bg-teal-600 text-white text-xs font-semibold disabled:opacity-50 inline-flex items-center gap-1.5 shrink-0 active:scale-95 transition">
          {busy ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />} {busy ? 'Reviewing…' : 'AI review'}
        </button>
      </div>

      {/* Milestones */}
      <div>
        <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-1.5 flex items-center gap-1"><Target className="w-3 h-3" /> Milestones · best streak {habit.bestStreak ?? days}d</p>
        <div className="flex flex-wrap gap-1">
          {QUIT_MILESTONES.map((m) => {
            const hit = days >= m;
            return (
              <span key={m} title={`${m} day${m > 1 ? 's' : ''} clean`} className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold ${hit ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-slate-100 dark:bg-slate-800 text-slate-400'}`}>{m}d</span>
            );
          })}
        </div>
      </div>

      {/* Risk hours + v4 forecast */}
      <div className="rounded-2xl border border-amber-200/70 dark:border-amber-500/25 bg-amber-50/60 dark:bg-amber-950/20 p-3 space-y-1.5">
        <p className="text-[11px] text-slate-600 dark:text-slate-300 flex items-center gap-1"><AlertTriangle className="w-3 h-3 text-amber-500" /> {riskWindowLabel(hours)}</p>
        {window && (
          <>
            <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
              Next risky window {window.label} — {formatMinutesAway(window.minutesUntil ?? 0)}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {window.count} logged slips in this window. The coach warns you {RISK_LEAD_MINUTES} minutes before it opens while the app is open.
            </p>
            {onAddShield && (
              <button
                type="button"
                disabled={armed}
                onClick={() => {
                  onAddShield({
                    title: `Urge shield — ${habit.title}`,
                    category: 'General',
                    time: shieldReminderTime(window.hour),
                    intervalMinutes: 0,
                    enabled: true,
                    strict: false,
                    speakAI: false,
                    repeatDays: window.weekday === null ? undefined : [window.weekday],
                    aiNote: `Risky window ${window.label}. Move away from the trigger now.${habit.why ? ` Your why: ${habit.why}` : ''}`,
                  });
                  setArmed(true);
                }}
                className="h-9 px-3 rounded-xl bg-amber-500 text-slate-950 text-xs font-semibold disabled:opacity-60 inline-flex items-center gap-1.5 active:scale-95 transition"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                {armed ? 'Shield reminder armed' : 'Arm a shield reminder'}
              </button>
            )}
          </>
        )}
      </div>

      {editing ? (
        <div className="space-y-2">
          <label className="block">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">Urge protocol — one step per line (what to do the second a craving hits)</span>
            <textarea value={protocolText} onChange={(e) => setProtocolText(e.target.value)} rows={5} className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131B] text-xs" placeholder={'Stand up\nDrink a glass of water\n10 slow breaths\nRead your why aloud\nStart the replacement'} />
          </label>
          <label className="block">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">Daily commitment — “I will not … because …”</span>
            <input value={commitment} onChange={(e) => setCommitment(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131B] text-xs" />
          </label>
          <label className="block">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">First 24 hours after a slip</span>
            <textarea value={recovery} onChange={(e) => setRecovery(e.target.value)} rows={2} className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131B] text-xs" />
          </label>
          <div className="flex gap-2">
            <button type="button" onClick={() => { onSetPlan(habit.id, { protocol: protocolText.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 8), commitment: commitment.trim() || undefined, recoveryPlan: recovery.trim() || undefined }); setEditing(false); }} className="h-9 px-3 rounded-xl bg-teal-600 text-white text-xs font-semibold">Save plan</button>
            <button type="button" onClick={() => setEditing(false)} className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs">Cancel</button>
          </div>
        </div>
      ) : (
        <>
          {habit.protocol?.length ? (
            <ol className="space-y-1">
              {habit.protocol.map((step, i) => (
                <li key={i} className="text-xs text-slate-700 dark:text-slate-200 flex gap-2"><span className="font-mono text-teal-500 w-4 shrink-0">{i + 1}.</span><span>{step}</span></li>
              ))}
            </ol>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">No urge protocol yet — write the steps you take the second a craving hits, or ask the AI coach: “build a quit plan for {habit.title}”.</p>
          )}
          {habit.commitment && <p className="text-xs italic text-slate-600 dark:text-slate-300">“{habit.commitment}”</p>}
          {habit.recoveryPlan && <p className="text-[11px] text-slate-500 dark:text-slate-400"><ShieldCheck className="w-3 h-3 inline mr-1" />{habit.recoveryPlan}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setEditing(true)} className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium">Edit plan</button>
            <button type="button" onClick={onOpenPanic} className="h-9 px-3 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5"><Flame className="w-3.5 h-3.5" /> Urge? 90s reset</button>
          </div>
        </>
      )}

      {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}
      {review && (
        <div className="rounded-2xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200 dark:border-slate-800 p-3 space-y-2">
          <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-200">{review.summary}</p>
          {review.riskTimes.length > 0 && <p className="text-[11px] text-amber-700 dark:text-amber-300">Risky windows: {review.riskTimes.join(', ')}</p>}
          <div className="space-y-1">
            {review.advice.map((a, i) => <p key={i} className="text-xs text-slate-600 dark:text-slate-300">• {a}</p>)}
          </div>
          <div className="rounded-xl bg-teal-50 dark:bg-teal-500/10 p-2 space-y-1">
            <p className="text-[11px] font-semibold text-teal-800 dark:text-teal-200">New urge protocol</p>
            {review.protocol.map((s, i) => <p key={i} className="text-[11px] text-teal-800 dark:text-teal-200">{i + 1}. {s}</p>)}
            {review.commitment && <p className="text-[11px] italic text-teal-800 dark:text-teal-200">“{review.commitment}”</p>}
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={applyReview} className="h-9 px-3 rounded-xl bg-teal-600 text-white text-xs font-semibold">Use this plan</button>
            <button type="button" onClick={() => setReview(null)} className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs">Dismiss</button>
          </div>
        </div>
      )}
    </div>
  );
}
