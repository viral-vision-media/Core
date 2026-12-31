/**
 * v3 command palette — search every page, habit, task, alert, medicine, script, stake and quick
 * action. Opens with the search button or Ctrl / Cmd + K.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Search } from 'lucide-react';
import type { CoreData, NavTab } from '../../types/core';
import { buildSearchIndex, searchItems, type SearchItem } from '../../utils/searchIndex';
import { haptic } from '../../utils/haptics';

export interface CommandPaletteProps {
  open: boolean;
  data: CoreData;
  onClose: () => void;
  onNavigate: (tab: NavTab) => void;
  /** Quick action ids: checkin, water, focus, plan, review, share, panic, lock. */
  onAction: (id: string) => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({ open, data, onClose, onNavigate, onAction }) => {
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const items = useMemo(() => buildSearchIndex(data), [data]);
  const results = useMemo(() => searchItems(items, query, 12), [items, query]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setCursor(0);
    const t = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.clearTimeout(t);
  }, [open]);

  useEffect(() => setCursor(0), [query]);

  const choose = (item: SearchItem) => {
    haptic('tap', data.settings);
    onClose();
    if (item.action) onAction(item.action);
    else if (item.tab) onNavigate(item.tab);
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[80] flex items-start justify-center bg-slate-950/70 backdrop-blur-sm p-4 pt-[12vh]" role="dialog" aria-modal="true" aria-label="Search Core" onClick={onClose}>
      <div className="w-full max-w-xl rounded-2xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden animate-slide-up" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 px-4 h-12 border-b border-slate-100 dark:border-slate-800/80">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setCursor((c) => Math.min(results.length - 1, c + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setCursor((c) => Math.max(0, c - 1));
              } else if (e.key === 'Enter' && results[cursor]) {
                choose(results[cursor]);
              } else if (e.key === 'Escape') {
                onClose();
              }
            }}
            placeholder="Search pages, habits, tasks, actions… (Esc to close)"
            aria-label="Search"
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
          />
          <kbd className="hidden sm:inline-flex text-[10px] font-mono text-slate-400 border border-slate-200 dark:border-slate-700 rounded px-1.5 py-0.5">Esc</kbd>
        </div>
        <ul className="max-h-[55vh] overflow-y-auto p-2 space-y-0.5" role="listbox">
          {results.length === 0 && <li className="px-3 py-6 text-center text-xs text-slate-400 dark:text-slate-500">Nothing matches “{query}”.</li>}
          {results.map((item, i) => (
            <li key={item.id} role="option" aria-selected={i === cursor}>
              <button
                type="button"
                onMouseEnter={() => setCursor(i)}
                onClick={() => choose(item)}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl text-left transition-colors ${i === cursor ? 'bg-teal-50 dark:bg-teal-500/15' : ''}`}
              >
                <span className="flex-1 min-w-0">
                  <span className="block text-xs font-semibold text-slate-900 dark:text-white truncate">{item.title}</span>
                  <span className="block text-[10px] text-slate-500 dark:text-slate-400 truncate">{item.subtitle}</span>
                </span>
                <span className="text-[9px] font-mono uppercase tracking-wider text-slate-400 shrink-0">{item.kind}</span>
                {i === cursor && <CornerDownLeft className="w-3 h-3 text-teal-500 shrink-0" />}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};
