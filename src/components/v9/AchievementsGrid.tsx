import React, { useEffect, useMemo, useState } from 'react';
import { Award, Lock, Sparkles } from 'lucide-react';
import type { CoreData } from '../../types/core';
import { ACHIEVEMENT_CATEGORY_LABEL, evaluateAchievements, newlyUnlocked, type Achievement } from '../../utils/achievements';
import { speakCoachSpeech, stopActiveSpeech } from '../../utils/audio';
import { AvatarRenderer } from '../../utils/avatar/renderer';

const SEEN_KEY = 'core_gym_achievements_seen_v2';
const TIER_GLOW: Record<1 | 2 | 3, string> = {
  1: 'from-amber-400 to-orange-500',
  2: 'from-sky-400 to-indigo-500',
  3: 'from-fuchsia-500 to-rose-500',
};

/**
 * v9: gym achievements — the badges that unlock as the athlete trains more, sets personal records,
 * trains every day and beats old limits by 20%. Newly unlocked badges are announced once.
 */
export const AchievementsGrid: React.FC<{ data: CoreData; onToast?: (text: string, kind?: 'info' | 'success' | 'warn') => void; compact?: boolean }> = ({ data, onToast, compact }) => {
  const all = useMemo(() => evaluateAchievements(data), [data]);
  const [seen, setSeen] = useState<string[]>([]);
  useEffect(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(SEEN_KEY) || '[]') as string[];
      setSeen(raw);
    } catch {
      setSeen([]);
    }
  }, []);
  useEffect(() => {
    if (!seen.length && !all.some((a) => a.unlocked)) return;
    const { fresh, seen: next } = newlyUnlocked(all, seen);
    if (fresh.length) {
      try {
        localStorage.setItem(SEEN_KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      setSeen(next);
      const names = fresh.map((a) => a.title).join(', ');
      onToast?.(`Achievement unlocked: ${names}`, 'success');
      // v10: the avatar nods and smiles (only when a 3D view is on screen).
      if (AvatarRenderer.shared().isMounted()) AvatarRenderer.shared().celebrate();
      const line = fresh.length === 1 ? `Achievement unlocked: ${fresh[0].title}. ${fresh[0].description}` : `Three achievements unlocked: ${names}. Keep pushing.`;
      stopActiveSpeech();
      void speakCoachSpeech(line, data.settings, undefined, { isCue: true }).catch(() => undefined);
    } else if (next.length !== seen.length) {
      try {
        localStorage.setItem(SEEN_KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      setSeen(next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all]);
  const unlocked = all.filter((a) => a.unlocked).length;
  const byCategory = (Object.keys(ACHIEVEMENT_CATEGORY_LABEL) as Array<keyof typeof ACHIEVEMENT_CATEGORY_LABEL>).map((c) => ({ c, items: all.filter((a) => a.category === c) }));
  const nextUp = [...all].filter((a) => !a.unlocked).sort((a, b) => b.value / b.target - a.value / a.target).slice(0, 3);
  const [open, setOpen] = useState(!compact);

  return (
    <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
      <button type="button" onClick={() => setOpen((v) => !v)} className="w-full flex items-center justify-between gap-3 text-left">
        <div>
          <p className="text-[11px] font-mono uppercase tracking-widest text-amber-600 dark:text-amber-400 inline-flex items-center gap-1.5">
            <Award className="w-3.5 h-3.5" /> Achievements
          </p>
          <h2 className="mt-0.5 text-lg font-bold text-slate-900 dark:text-white">{unlocked} of {all.length} unlocked</h2>
        </div>
        <div className="w-16 h-16 rounded-full bg-gradient-to-br from-amber-400 to-orange-500 text-white flex items-center justify-center font-black text-lg shadow-lg shadow-amber-500/20">
          {Math.round((unlocked / Math.max(1, all.length)) * 100)}%
        </div>
      </button>

      {nextUp.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {nextUp.map((a) => (
            <div key={a.id} className="rounded-2xl bg-slate-50 dark:bg-[#0D131B] p-3">
              <p className="text-xs font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1"><Sparkles className="w-3 h-3 text-amber-500" /> {a.title}</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{a.description}</p>
              <div className="mt-2 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div className="h-full bg-amber-500" style={{ width: `${Math.round((a.value / a.target) * 100)}%` }} />
              </div>
              <p className="mt-1 text-[11px] font-mono text-slate-500 dark:text-slate-400">{a.value} / {a.target} {a.unit}</p>
            </div>
          ))}
        </div>
      )}

      {open &&
        byCategory.map(({ c, items }) => (
          <div key={c} className="space-y-2">
            <p className="text-[11px] font-mono uppercase tracking-widest text-slate-400">{ACHIEVEMENT_CATEGORY_LABEL[c]}</p>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
              {items.map((a) => (
                <AchievementTile key={a.id} a={a} />
              ))}
            </div>
          </div>
        ))}
    </section>
  );
};

const AchievementTile: React.FC<{ a: Achievement }> = ({ a }) => {
  const pct = Math.min(100, Math.round((a.value / Math.max(1, a.target)) * 100));
  return (
    <div className={`relative rounded-2xl p-3 border ${a.unlocked ? 'border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/20' : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131B] opacity-80'}`} title={`${a.description} (${a.value}/${a.target} ${a.unit})`}>
      <div className="flex items-start justify-between gap-2">
        <span className={`w-9 h-9 rounded-xl flex items-center justify-center text-white ${a.unlocked ? `bg-gradient-to-br ${TIER_GLOW[a.tier]}` : 'bg-slate-300 dark:bg-slate-700'}`}>
          {a.unlocked ? <Award className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
        </span>
        <span className="text-[10px] font-mono text-slate-400">{pct}%</span>
      </div>
      <p className="mt-2 text-xs font-bold text-slate-900 dark:text-white leading-tight">{a.title}</p>
      <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 leading-snug">{a.description}</p>
      <div className="mt-2 h-1 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
        <div className={`h-full ${a.unlocked ? 'bg-amber-500' : 'bg-slate-400'}`} style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-1 text-[10px] font-mono text-slate-500 dark:text-slate-400">
        {a.unlocked && a.unlockedOn ? `unlocked ${a.unlockedOn}` : `${a.value} / ${a.target} ${a.unit}`}
      </p>
    </div>
  );
};
