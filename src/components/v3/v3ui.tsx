/**
 * Small shared building blocks for the v3 screens — same card language as the Home widgets.
 */
import React from 'react';

export function V3Card({ title, icon, action, children, className }: { title: string; icon: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3 ${className || ''}`}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-bold text-slate-900 dark:text-white inline-flex items-center gap-2">{icon}{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Btn({ children, onClick, disabled, tone = 'primary', small, type, title, className, ariaLabel }: { children: React.ReactNode; onClick?: () => void; disabled?: boolean; tone?: 'primary' | 'ghost' | 'danger' | 'warn'; small?: boolean; type?: 'button' | 'submit'; title?: string; className?: string; ariaLabel?: string }) {
  const tones = {
    primary: 'bg-teal-600 text-white hover:bg-teal-700 disabled:hover:bg-teal-600',
    ghost: 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800',
    danger: 'bg-rose-600 text-white hover:bg-rose-700',
    warn: 'bg-amber-500 text-slate-950 hover:bg-amber-400',
  };
  return (
    <button
      type={type || 'button'}
      title={title}
      aria-label={ariaLabel}
      onClick={onClick}
      disabled={disabled}
      className={`${small ? 'h-8 px-2.5 text-[11px]' : 'h-10 px-4 text-xs'} rounded-xl font-semibold inline-flex items-center justify-center gap-1.5 active:scale-95 transition disabled:opacity-40 disabled:active:scale-100 whitespace-nowrap ${tones[tone]} ${className || ''}`}
    >
      {children}
    </button>
  );
}

export const inputCls = 'h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500/40';

export function Label({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={`text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 ${className || ''}`}>{children}</span>;
}

/** Inline bar (0..1). */
export function Meter({ ratio, tone = 'teal', className }: { ratio: number; tone?: 'teal' | 'amber' | 'rose' | 'sky' | 'indigo'; className?: string }) {
  const colors = { teal: 'bg-teal-500', amber: 'bg-amber-500', rose: 'bg-rose-500', sky: 'bg-sky-500', indigo: 'bg-indigo-500' };
  return (
    <div className={`h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden ${className || ''}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min(1, Math.max(0, ratio)) * 100)}>
      <div className={`h-full rounded-full ${colors[tone]} transition-[width] duration-500`} style={{ width: `${Math.round(Math.min(1, Math.max(0, ratio)) * 100)}%` }} />
    </div>
  );
}

export function Chip({ children, color = 'slate' }: { children: React.ReactNode; color?: 'slate' | 'teal' | 'amber' | 'rose' | 'sky' | 'violet' | 'emerald' | 'indigo' }) {
  const colors = {
    slate: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
    teal: 'bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-300',
    amber: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
    rose: 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300',
    sky: 'bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
    violet: 'bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300',
    emerald: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
    indigo: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300',
  };
  return <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-semibold whitespace-nowrap ${colors[color]}`}>{children}</span>;
}

export const KIND_COLORS = {
  focus: 'bg-teal-500',
  phone: 'bg-rose-500',
  workout: 'bg-emerald-500',
  meal: 'bg-amber-500',
  sleep: 'bg-indigo-500',
  study: 'bg-sky-500',
  other: 'bg-slate-400',
};
