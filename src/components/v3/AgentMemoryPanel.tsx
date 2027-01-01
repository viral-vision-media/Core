/**
 * v3 "what the coach knows" — facts the agent remembered with remember_fact (or the user typed).
 */
import React, { useMemo, useState } from 'react';
import { Brain, Plus, Trash2 } from 'lucide-react';
import type { AgentMemoryCategory, AgentMemoryEntry, CoreData } from '../../types/core';
import { MEMORY_CATEGORY_LABEL, sortMemory } from '../../utils/agentMemory';
import { Btn, Chip, inputCls, V3Card } from './v3ui';

export interface AgentMemoryPanelProps {
  data: CoreData;
  compact?: boolean;
  onRemember: (fact: string, category: AgentMemoryCategory, source: AgentMemoryEntry['source']) => void;
  onForget: (id: string) => void;
}

const CATEGORIES: AgentMemoryCategory[] = ['goal', 'struggle', 'preference', 'health', 'routine', 'other'];
const CAT_COLOR: Record<AgentMemoryCategory, 'teal' | 'rose' | 'sky' | 'amber' | 'violet' | 'slate'> = { goal: 'teal', struggle: 'rose', preference: 'sky', health: 'amber', routine: 'violet', other: 'slate' };

export const AgentMemoryPanel: React.FC<AgentMemoryPanelProps> = ({ data, compact, onRemember, onForget }) => {
  const [fact, setFact] = useState('');
  const [category, setCategory] = useState<AgentMemoryCategory>('goal');
  const [showAll, setShowAll] = useState(false);
  const entries = useMemo(() => sortMemory(data.agentMemory), [data.agentMemory]);
  const shown = compact && !showAll ? entries.slice(0, 4) : entries;

  return (
    <V3Card title="What the coach knows" icon={<Brain className="w-4 h-4 text-violet-500" />} action={<span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">{entries.length}</span>}>
      <p className="text-xs text-slate-500 dark:text-slate-400">Facts the coach keeps to personalise advice. Nothing here leaves your device except inside a prompt.</p>
      {entries.length === 0 ? (
        <p className="text-xs text-slate-400 dark:text-slate-500">Nothing yet — tell the coach something worth remembering, or add it here.</p>
      ) : (
        <ul className="space-y-1.5">
          {shown.map((e) => (
            <li key={e.id} className="flex items-start gap-2 rounded-xl bg-slate-50 dark:bg-[#0D131B] px-3 py-2">
              <Chip color={CAT_COLOR[e.category]}>{MEMORY_CATEGORY_LABEL[e.category]}</Chip>
              <span className="flex-1 text-xs text-slate-800 dark:text-slate-100 leading-snug">{e.fact}</span>
              <button type="button" onClick={() => onForget(e.id)} title="Forget" className="p-1 text-slate-400 hover:text-rose-500 shrink-0"><Trash2 className="w-3.5 h-3.5" /></button>
            </li>
          ))}
        </ul>
      )}
      {compact && entries.length > shown.length && (
        <button type="button" onClick={() => setShowAll(true)} className="text-[11px] text-teal-600 dark:text-teal-300">Show all {entries.length}</button>
      )}
      <form onSubmit={(e) => { e.preventDefault(); if (fact.trim().length >= 4) { onRemember(fact, category, 'user'); setFact(''); } }} className="flex flex-wrap items-center gap-2">
        <input value={fact} onChange={(e) => setFact(e.target.value)} maxLength={200} placeholder="e.g. My knee hurts on long runs" aria-label="Fact to remember" className={`${inputCls} flex-1`} />
        <select value={category} onChange={(e) => setCategory(e.target.value as AgentMemoryCategory)} aria-label="Category" className={`${inputCls} shrink-0 max-w-[46%]`}>
          {CATEGORIES.map((c) => (<option key={c} value={c}>{MEMORY_CATEGORY_LABEL[c]}</option>))}
        </select>
        <Btn type="submit" tone="ghost" disabled={fact.trim().length < 4} ariaLabel="Remember this fact" className="shrink-0"><Plus className="w-3.5 h-3.5" /></Btn>
      </form>
    </V3Card>
  );
};
