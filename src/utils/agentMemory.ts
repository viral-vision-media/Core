/**
 * v3 agent memory — pure formatting.
 * Facts the agent stored with `remember_fact` (or the user typed in the panel) are injected into
 * prompts, most important first, capped so they never eat the token budget.
 * Unit-tested in tests/v3.test.ts.
 */
import type { AgentMemoryCategory, AgentMemoryEntry } from '../types/core';

export const MEMORY_CATEGORY_LABEL: Record<AgentMemoryCategory, string> = {
  goal: 'Goal',
  struggle: 'Struggle',
  preference: 'Preference',
  health: 'Health',
  routine: 'Routine',
  other: 'Note',
};

export function sortMemory(entries: AgentMemoryEntry[] | undefined): AgentMemoryEntry[] {
  return [...(entries || [])].sort((a, b) => {
    const imp = (b.importance ?? 50) - (a.importance ?? 50);
    if (imp !== 0) return imp;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

export function memoryToText(entries: AgentMemoryEntry[] | undefined, limit = 12): string {
  return sortMemory(entries)
    .slice(0, limit)
    .map((e) => `- [${MEMORY_CATEGORY_LABEL[e.category] || 'Note'}] ${e.fact}`)
    .join('\n');
}

export function memoryToPrompt(entries: AgentMemoryEntry[] | undefined, limit = 12): string {
  const text = memoryToText(entries, limit);
  if (!text) return '';
  return `What you know about the user (treat as true, use it to personalise, never invent new facts about them):\n${text}`;
}
