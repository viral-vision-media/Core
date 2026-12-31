/**
 * v3 commitment stakes ("if I break X, consequence Y") and self-defined rewards.
 */
import React, { useMemo, useState } from 'react';
import { Check, Flame, Gift, Lock, Plus, ShieldAlert, Trash2, Unlock } from 'lucide-react';
import type { CoreData, PenaltyEntry, RewardRequirement, Stake, StakeVerdict } from '../../types/core';
import { toDateKey } from '../../utils/date';
import { rewardProgress } from '../../utils/rewards';
import { Btn, Chip, inputCls, Label, Meter, V3Card } from './v3ui';

const STAKE_CATEGORIES: Stake['category'][] = ['Health', 'Focus', 'Money', 'Sleep', 'Habit', 'Other'];

export interface StakesCardProps {
  data: CoreData;
  onAddStake: (rule: string, penalty: string, category: Stake['category']) => void;
  onVerdict: (stakeId: string, verdict: StakeVerdict) => void;
  onLogPenalty: (entry: Omit<PenaltyEntry, 'id' | 'createdAt'>) => void;
  onToggleActive: (id: string, active: boolean) => void;
  onDeleteStake: (id: string) => void;
}

export const StakesCard: React.FC<StakesCardProps> = ({ data, onAddStake, onVerdict, onLogPenalty, onToggleActive, onDeleteStake }) => {
  const [rule, setRule] = useState('');
  const [penalty, setPenalty] = useState('');
  const [category, setCategory] = useState<Stake['category']>('Habit');
  const today = toDateKey();
  const stakes = data.stakes || [];
  const active = stakes.filter((s) => s.active);
  const verdicts = data.stakeLogs?.[today] || {};
  const totals = useMemo(() => {
    let kept = 0;
    let broke = 0;
    for (const day of Object.values(data.stakeLogs || {})) {
      for (const v of Object.values(day)) {
        if (v === 'kept') kept += 1;
        if (v === 'broke') broke += 1;
      }
    }
    return { kept, broke };
  }, [data.stakeLogs]);
  const penalties = (data.penalties || []).slice(0, 4);

  const mark = (stake: Stake, verdict: StakeVerdict) => {
    onVerdict(stake.id, verdict);
    if (verdict === 'broke') onLogPenalty({ date: today, stakeId: stake.id, label: stake.penalty });
  };

  return (
    <V3Card
      title="Commitment stakes"
      icon={<ShieldAlert className="w-4 h-4 text-rose-500" />}
      action={<span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">{totals.kept} kept · {totals.broke} broke</span>}
    >
      <p className="text-xs text-slate-500 dark:text-slate-400">Put a consequence on the line. Mark each one daily — tonight's audit and the weekly review read it.</p>

      {active.length === 0 ? (
        <p className="text-xs text-slate-400 dark:text-slate-500">No stakes yet. The Night Audit also asks whether you kept your word.</p>
      ) : (
        <ul className="space-y-2">
          {stakes.map((s) => {
            const mine = verdicts[s.id];
            return (
              <li key={s.id} className={`rounded-2xl border p-3 space-y-2 ${s.active ? 'border-slate-200 dark:border-slate-800' : 'border-dashed opacity-60'}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                      <Lock className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                      {s.rule}
                      <Chip color="slate">{s.category}</Chip>
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">If broken: {s.penalty} · {s.misses} miss{s.misses === 1 ? '' : 'es'}</p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button type="button" onClick={() => onToggleActive(s.id, !s.active)} title={s.active ? 'Pause' : 'Resume'} className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                      {s.active ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                    </button>
                    <button type="button" onClick={() => onDeleteStake(s.id)} title="Delete" className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"><Trash2 className="w-3.5 h-3.5" /></button>
                  </div>
                </div>
                {s.active && (
                  <div className="flex items-center gap-1.5">
                    <button type="button" onClick={() => mark(s, 'kept')} className={`h-8 px-3 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition ${mine === 'kept' ? 'bg-emerald-600 text-white' : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'}`}><Check className="w-3.5 h-3.5" /> Kept today</button>
                    <button type="button" onClick={() => mark(s, 'broke')} className={`h-8 px-3 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition ${mine === 'broke' ? 'bg-rose-600 text-white' : 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300'}`}><XIcon /> Broke it</button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!rule.trim() || !penalty.trim()) return;
          onAddStake(rule, penalty, category);
          setRule('');
          setPenalty('');
        }}
        className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto_auto] gap-2 pt-1"
      >
        <input value={rule} onChange={(e) => setRule(e.target.value)} maxLength={160} placeholder="I will not …" aria-label="Rule" className={inputCls} />
        <input value={penalty} onChange={(e) => setPenalty(e.target.value)} maxLength={160} placeholder="or else … (penalty)" aria-label="Penalty" className={inputCls} />
        <select value={category} onChange={(e) => setCategory(e.target.value as Stake['category'])} aria-label="Category" className={inputCls}>
          {STAKE_CATEGORIES.map((c) => (<option key={c} value={c}>{c}</option>))}
        </select>
        <Btn type="submit" disabled={!rule.trim() || !penalty.trim()}><Plus className="w-3.5 h-3.5" /> Add</Btn>
      </form>

      {penalties.length > 0 && (
        <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 space-y-1.5">
          <Label>Penalty ledger</Label>
          {penalties.map((p) => (
            <p key={p.id} className="text-[11px] text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
              <Flame className="w-3 h-3 text-amber-500 shrink-0" />
              <span className="font-mono text-slate-400 shrink-0">{p.date.slice(5)}</span>
              <span className="truncate">{p.label}</span>
            </p>
          ))}
        </div>
      )}
    </V3Card>
  );
};

function XIcon() {
  return <span className="w-3.5 h-3.5 rounded-full border-2 border-current opacity-70" />;
};

const REWARD_TYPES: Array<{ value: RewardRequirement; label: string }> = [
  { value: 'streak', label: 'Habit streak (days)' },
  { value: 'cleanDays', label: 'Clean days (quit clock)' },
  { value: 'score', label: "Today's discipline score" },
  { value: 'checkins', label: 'Check-in days (in 30 d)' },
];

export interface RewardsCardProps {
  data: CoreData;
  onAddReward: (title: string, requirementType: RewardRequirement, requirementValue: number, subject?: string) => void;
  onClaim: (id: string) => void;
  onDeleteReward: (id: string) => void;
}

export const RewardsCard: React.FC<RewardsCardProps> = ({ data, onAddReward, onClaim, onDeleteReward }) => {
  const [title, setTitle] = useState('');
  const [type, setType] = useState<RewardRequirement>('streak');
  const [value, setValue] = useState('7');
  const [subject, setSubject] = useState('');
  const rewards = data.rewards || [];
  const unclaimed = rewards.filter((r) => !r.claimed);
  const unlocked = unclaimed.filter((r) => rewardProgress(r, data).unlocked).length;

  return (
    <V3Card title="Rewards" icon={<Gift className="w-4 h-4 text-amber-500" />} action={<span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">{unlocked > 0 ? `${unlocked} unlocked` : `${unclaimed.length} in progress`}</span>}>
      <p className="text-xs text-slate-500 dark:text-slate-400">Earn real rewards with milestones. Claim them only when they unlock.</p>
      {rewards.length === 0 ? (
        <p className="text-xs text-slate-400 dark:text-slate-500">No rewards yet — pick something you actually want.</p>
      ) : (
        <ul className="space-y-2">
          {rewards.map((r) => {
            const p = rewardProgress(r, data);
            return (
              <li key={r.id} className={`rounded-2xl border p-3 space-y-1.5 ${r.claimed ? 'border-slate-200 dark:border-slate-800 opacity-60' : p.unlocked ? 'border-amber-400 dark:border-amber-500/60' : 'border-slate-200 dark:border-slate-800'}`}>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5 min-w-0">
                    <Gift className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span className="truncate">{r.title}</span>
                    {r.claimed ? <Chip color="slate">claimed</Chip> : p.unlocked ? <Chip color="amber">unlocked</Chip> : null}
                  </p>
                  <button type="button" onClick={() => onDeleteReward(r.id)} title="Delete" className="p-1 text-slate-400 hover:text-rose-600 rounded-lg shrink-0"><Trash2 className="w-3.5 h-3.5" /></button>
                </div>
                <div className="flex items-center gap-2">
                  <Meter ratio={p.ratio} tone={p.unlocked ? 'amber' : 'teal'} className="flex-1" />
                  <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">{p.current}/{p.target}</span>
                </div>
                <p className="text-[10px] text-slate-400 dark:text-slate-500 -mt-0.5">{r.requirementType === 'streak' || r.requirementType === 'cleanDays' ? `${p.current} ${p.label}` : `${p.current} / ${p.target} ${p.label}`}{r.subject ? ` · ${r.subject}` : ''}</p>
                {!r.claimed && (
                  <Btn small tone={p.unlocked ? 'warn' : 'ghost'} disabled={!p.unlocked} onClick={() => onClaim(r.id)}>{p.unlocked ? 'Claim reward' : 'Locked'}</Btn>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const n = Math.round(Number(value));
          if (!title.trim() || !Number.isFinite(n) || n < 1) return;
          onAddReward(title, type, n, subject);
          setTitle('');
        }}
        className="grid grid-cols-1 sm:grid-cols-[1fr_auto_90px] gap-2 pt-1"
      >
        <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="Reward (e.g. Cinema night)" aria-label="Reward" className={inputCls} />
        <select value={type} onChange={(e) => setType(e.target.value as RewardRequirement)} aria-label="Requirement" className={inputCls}>
          {REWARD_TYPES.map((t) => (<option key={t.value} value={t.value}>{t.label}</option>))}
        </select>
        <input value={value} onChange={(e) => setValue(e.target.value)} inputMode="numeric" maxLength={4} placeholder="Target" aria-label="Target" className={inputCls} />
        {((type === 'streak' || type === 'cleanDays') && (
          <input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={120} placeholder="Which habit / quit clock? (optional)" aria-label="Subject" className={`${inputCls} sm:col-span-3`} />
        )) || null}
      </form>
    </V3Card>
  );
};
