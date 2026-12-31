/**
 * v3 shopping list (Medicines page) — low-stock refills land here automatically.
 */
import React, { useState } from 'react';
import { Plus, ShoppingCart, X } from 'lucide-react';
import { Btn, inputCls, V3Card } from './v3ui';

export interface ShoppingCardProps {
  items: string[];
  onAdd: (item: string) => void;
  onRemove: (item: string) => void;
  onClear: () => void;
}

export const ShoppingCard: React.FC<ShoppingCardProps> = ({ items, onAdd, onRemove, onClear }) => {
  const [draft, setDraft] = useState('');
  return (
    <V3Card title="Shopping list" icon={<ShoppingCart className="w-4 h-4 text-sky-500" />} action={items.length > 1 ? <button type="button" onClick={onClear} className="text-[11px] text-slate-400 hover:text-rose-500">Clear</button> : undefined}>
      <p className="text-xs text-slate-500 dark:text-slate-400">Medicines running low are added here automatically.</p>
      {items.length === 0 ? (
        <p className="text-xs text-slate-400 dark:text-slate-500">Nothing to buy.</p>
      ) : (
        <ul className="space-y-1.5">
          {items.map((item) => (
            <li key={item} className="flex items-center gap-2 rounded-xl bg-slate-50 dark:bg-[#0D131B] px-3 py-2">
              <span className="flex-1 text-xs text-slate-800 dark:text-slate-100 truncate">{item}</span>
              <button type="button" onClick={() => onRemove(item)} aria-label={`Remove ${item}`} className="p-1 text-slate-400 hover:text-rose-500"><X className="w-3.5 h-3.5" /></button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={(e) => { e.preventDefault(); if (draft.trim()) { onAdd(draft); setDraft(''); } }} className="flex items-center gap-2">
        <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={120} placeholder="Add an item" aria-label="Add shopping item" className={`${inputCls} flex-1`} />
        <Btn type="submit" tone="ghost" disabled={!draft.trim()}><Plus className="w-3.5 h-3.5" /> Add</Btn>
      </form>
    </V3Card>
  );
};
