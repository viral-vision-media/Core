import React, { useState } from 'react';
import { Hourglass, Flame } from 'lucide-react';
import { formatSinceShort, sinceParts } from '../../utils/timeSince';
import { realNowMs } from '../../utils/clock';

/**
 * v5.3 SinceTimer — a live "20 days 2 h 25 m" counter that ticks every minute. Used for the
 * time since installing Core, since a challenge started, and since a quit clock started:
 * the longer it runs, the more expensive quitting becomes.
 */
export const SinceTimer: React.FC<{
  sinceIso: string | undefined | null;
  /** Small heading, e.g. "Building with Core for" / "Challenge running for". */
  label: string;
  /** Icon variant. */
  tone?: 'teal' | 'amber' | 'rose' | 'emerald';
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}> = ({ sinceIso, label, tone = 'teal', size = 'md', className = '' }) => {
  const [now, setNow] = useState(() => realNowMs());
  // A 30 s tick keeps "minutes" fresh without a re-render every second.
  React.useEffect(() => {
    const id = window.setInterval(() => setNow(realNowMs()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  if (!sinceIso) return null;
  const start = new Date(sinceIso).getTime();
  if (!Number.isFinite(start)) return null;
  const elapsed = Math.max(0, now - start);
  const parts = sinceParts(elapsed, sinceIso);
  const toneCls = {
    teal: 'text-teal-600 dark:text-teal-300',
    amber: 'text-amber-600 dark:text-amber-300',
    rose: 'text-rose-600 dark:text-rose-300',
    emerald: 'text-emerald-600 dark:text-emerald-300',
  }[tone];
  const sizeCls = { sm: 'text-lg', md: 'text-2xl', lg: 'text-3xl sm:text-4xl' }[size];

  return (
    <div className={`flex items-center gap-3 ${className}`} role="timer" aria-label={`${label} ${formatSinceShort(elapsed, sinceIso)}`}>
      <span className={`h-10 w-10 shrink-0 rounded-2xl flex items-center justify-center ${tone === 'rose' ? 'bg-rose-50 dark:bg-rose-500/15' : tone === 'amber' ? 'bg-amber-50 dark:bg-amber-500/15' : tone === 'emerald' ? 'bg-emerald-50 dark:bg-emerald-500/15' : 'bg-teal-50 dark:bg-teal-500/15'}`}>
        {tone === 'rose' || tone === 'amber' ? <Flame className={`w-5 h-5 ${toneCls}`} /> : <Hourglass className={`w-5 h-5 ${toneCls}`} />}
      </span>
      <div className="min-w-0">
        <p className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">{label}</p>
        <p className={`${sizeCls} font-bold font-mono tabular-nums leading-tight ${toneCls}`}>
          {formatSinceShort(elapsed, sinceIso)}
        </p>
        {parts.totalDays >= 1 && (
          <p className="text-[10px] text-slate-500 dark:text-slate-400">day {parts.totalDays + 1} · don't break the chain</p>
        )}
      </div>
    </div>
  );
};
