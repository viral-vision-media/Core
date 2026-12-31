import React from 'react';
import type { AccentId } from '../../types/core';
import { ACCENTS, DEFAULT_ACCENT } from '../../utils/accents';

/** Swatch row — recolours every accent surface of the app instantly (stored in settings, part of backups). */
export function AccentPicker({ value, onChange }: { value?: AccentId; onChange: (accent: AccentId) => void }) {
  const current = value || DEFAULT_ACCENT;
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Accent colour">
      {ACCENTS.map((a) => {
        const active = current === a.id;
        return (
          <button
            key={a.id}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={`${a.label} accent`}
            onClick={() => onChange(a.id)}
            className={`h-9 px-3 rounded-full border inline-flex items-center gap-1.5 text-xs font-semibold transition active:scale-95 ${
              active
                ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-slate-400 dark:hover:border-slate-500'
            }`}
          >
            <span className="w-3.5 h-3.5 rounded-full" style={{ background: a.swatch }} />
            {a.label}
          </button>
        );
      })}
    </div>
  );
}
