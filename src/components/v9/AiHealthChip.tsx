import React, { useEffect, useState } from 'react';
import { clearAllAiCooldowns } from '../../services/aiProfiles';
import { getAiHealth, type AiHealth } from '../../services/ai';

/**
 * v9: the honest state of the AI keys — "AI ready", "rate limit · retry in 42s", "key resting · 12 min",
 * "no key", "offline" — with a one-tap way to lift a cooldown that no longer applies.
 */
export const AiHealthChip: React.FC<{ compact?: boolean; onRetry?: () => void; className?: string }> = ({ compact, onRetry, className = '' }) => {
  const [health, setHealth] = useState<AiHealth | null>(null);
  useEffect(() => {
    const update = () => setHealth(getAiHealth());
    update();
    const id = window.setInterval(update, 5000);
    window.addEventListener('core-ai-usage', update);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('core-ai-usage', update);
    };
  }, []);
  if (!health) return null;
  const tone =
    health.reason === 'ready'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900'
      : health.reason === 'cooling'
      ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900'
      : 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900';
  const dot = health.reason === 'ready' ? 'bg-emerald-500' : health.reason === 'cooling' ? 'bg-amber-500' : 'bg-rose-500';
  const onlyMinuteLimits = health.reason === 'cooling' && health.cooling.every((c) => c.code === 'rate-limit');
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold ${tone} ${className}`} title={`${health.keys} chat key${health.keys === 1 ? '' : 's'} · ${health.requestsToday} requests today · background ${health.backgroundUsed}/${health.backgroundBudget}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${dot} ${health.reason === 'cooling' ? 'animate-pulse' : ''}`} />
      {health.label}
      {!compact && health.backgroundUsed >= health.backgroundBudget && <span className="opacity-70">· background budget used</span>}
      {onlyMinuteLimits && (
        <button
          type="button"
          onClick={() => {
            clearAllAiCooldowns();
            setHealth(getAiHealth());
            onRetry?.();
          }}
          className="ml-1 underline underline-offset-2 font-bold"
        >
          try now
        </button>
      )}
    </span>
  );
};
