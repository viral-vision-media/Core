/**
 * v3 command palette index — pure.
 * Every page, habit, task, goal, alert, medicine, script, stake and quick action becomes one
 * searchable item; selecting it navigates or runs the action.
 * Unit-tested in tests/v3.test.ts.
 */
import type { CoreData, NavTab } from '../types/core';

export type SearchKind = 'page' | 'habit' | 'task' | 'goal' | 'reminder' | 'medicine' | 'script' | 'reward' | 'stake' | 'action';

export interface SearchItem {
  id: string;
  kind: SearchKind;
  title: string;
  subtitle: string;
  /** Tab to navigate to. */
  tab?: NavTab;
  /** Quick action id handled by the palette host. */
  action?: string;
  keywords: string;
}

export const PAGE_LABELS: Array<{ tab: NavTab; label: string; keywords: string }> = [
  { tab: 'today', label: 'Today', keywords: 'home dashboard' },
  { tab: 'ai', label: 'AI Coach chat', keywords: 'agent chat talk voice' },
  { tab: 'discipline', label: 'Discipline score', keywords: 'score rank proof' },
  { tab: 'quit', label: 'Quit habits', keywords: 'addiction cravings urge' },
  { tab: 'gym', label: 'Training', keywords: 'gym workout exercise plan' },
  { tab: 'water', label: 'Water', keywords: 'hydrate drink' },
  { tab: 'breathing', label: 'Breathing', keywords: 'meditate calm breathe' },
  { tab: 'meals', label: 'Fuel / meals', keywords: 'food nutrition protein fasting' },
  { tab: 'habits', label: 'Habits', keywords: 'streak checklist' },
  { tab: 'tasks', label: 'Tasks', keywords: 'todo goals breakdown' },
  { tab: 'routines', label: 'Routines', keywords: 'morning evening checklist' },
  { tab: 'sleep', label: 'Sleep', keywords: 'nap alarm bedtime debt' },
  { tab: 'medicines', label: 'Medicines', keywords: 'pills dose refill medication' },
  { tab: 'music', label: 'Music', keywords: 'tracks upload workout meditation' },
  { tab: 'scripts', label: 'Script library', keywords: 'read aloud tts story' },
  { tab: 'timers', label: 'Timers', keywords: 'countdown nap stopwatch' },
  { tab: 'reminders', label: 'Alerts', keywords: 'reminders notifications' },
  { tab: 'schedule', label: 'Smart schedule', keywords: 'day timeline agenda planner calendar meetings events outside away' },
  { tab: 'skincare', label: 'Skincare & hygiene', keywords: 'skin care face wash cleanser serum sunscreen spf brush teeth shampoo grooming routine' },
  { tab: 'goals', label: 'Goals', keywords: 'targets milestones' },
  { tab: 'counters', label: 'Counters', keywords: 'tally pages' },
  { tab: 'focus', label: 'Focus', keywords: 'pomodoro deep work timer' },
  { tab: 'charts', label: 'Charts', keywords: 'stats growth timeline graph' },
  { tab: 'journal', label: 'Journal', keywords: 'notes diary review' },
  { tab: 'journey', label: 'Journey', keywords: 'photos memories timeline captures gallery proof life' },
  { tab: 'settings', label: 'Settings', keywords: 'options providers backup' },
];

export const QUICK_ACTIONS: Array<{ action: string; title: string; subtitle: string }> = [
  { action: 'checkin', title: 'Check in now', subtitle: 'Tell the coach what you are doing' },
  { action: 'capture', title: 'Capture a photo', subtitle: 'Memory, meal, workout, journal, habit…' },
  { action: 'water', title: 'Log a glass of water', subtitle: '+250 ml' },
  { action: 'focus', title: 'Start a focus block', subtitle: '25-minute timer' },
  { action: 'plan', title: 'Plan my day', subtitle: 'AI proposes a schedule' },
  { action: 'review', title: 'Weekly review', subtitle: '7-day assessment from the AI' },
  { action: 'share', title: 'Share progress card', subtitle: "Today's score as an image" },
  { action: 'panic', title: 'Panic reset', subtitle: 'Urge / craving rescue' },
  { action: 'lock', title: 'Lock the app', subtitle: 'Require the PIN again' },
];

function norm(text: string): string {
  return text.toLowerCase();
}

export function buildSearchIndex(data: CoreData): SearchItem[] {
  const items: SearchItem[] = [];
  for (const p of PAGE_LABELS) {
    items.push({ id: `page:${p.tab}`, kind: 'page', title: p.label, subtitle: 'Page', tab: p.tab, keywords: norm(`${p.label} ${p.keywords}`) });
  }
  for (const a of QUICK_ACTIONS) {
    items.push({ id: `action:${a.action}`, kind: 'action', title: a.title, subtitle: a.subtitle, action: a.action, keywords: norm(a.title) });
  }
  for (const h of data.habits || []) {
    items.push({ id: `habit:${h.id}`, kind: 'habit', title: h.title, subtitle: 'Habit', tab: 'habits', keywords: norm(`habit ${h.title}`) });
  }
  for (const t of data.tasks || []) {
    if (t.completed) continue;
    items.push({ id: `task:${t.id}`, kind: 'task', title: t.title, subtitle: t.dueDate ? `Task · due ${t.dueDate}` : 'Task', tab: 'tasks', keywords: norm(`task ${t.title} ${t.category}`) });
  }
  for (const g of data.goals || []) {
    items.push({ id: `goal:${g.id}`, kind: 'goal', title: g.title, subtitle: `Goal ${g.current}/${g.target} ${g.unit}`, tab: 'goals', keywords: norm(`goal ${g.title} ${g.category}`) });
  }
  for (const r of data.reminders || []) {
    items.push({ id: `reminder:${r.id}`, kind: 'reminder', title: r.title, subtitle: `Alert · ${r.time}`, tab: 'reminders', keywords: norm(`alert reminder ${r.title} ${r.category}`) });
  }
  for (const m of data.medicines || []) {
    items.push({ id: `med:${m.id}`, kind: 'medicine', title: m.name, subtitle: `Medicine · ${m.times.join(', ')}`, tab: 'medicines', keywords: norm(`medicine pill dose ${m.name}`) });
  }
  for (const s of data.scripts || []) {
    items.push({ id: `script:${s.id}`, kind: 'script', title: s.title, subtitle: 'Script', tab: 'scripts', keywords: norm(`script ${s.title} ${s.kind}`) });
  }
  for (const r of data.rewards || []) {
    if (!r.claimed) items.push({ id: `reward:${r.id}`, kind: 'reward', title: r.title, subtitle: 'Reward', tab: 'discipline', keywords: norm(`reward ${r.title}`) });
  }
  for (const s of data.stakes || []) {
    if (s.active) items.push({ id: `stake:${s.id}`, kind: 'stake', title: s.rule, subtitle: 'Stake', tab: 'discipline', keywords: norm(`stake commitment rule ${s.rule}`) });
  }
  return items;
}

/** Every query token must appear in the item's title, subtitle or keywords. */
export function searchItems(items: SearchItem[], query: string, limit = 12): SearchItem[] {
  const tokens = norm(query.trim()).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return items.filter((i) => i.kind === 'action' || i.kind === 'page').slice(0, limit);
  return items
    .filter((item) => {
      const hay = `${norm(item.title)} ${norm(item.subtitle)} ${item.keywords}`;
      return tokens.every((t) => hay.includes(t));
    })
    .sort((a, b) => kindRank(a.kind) - kindRank(b.kind) || a.title.localeCompare(b.title))
    .slice(0, limit);
}

function kindRank(kind: SearchKind): number {
  return kind === 'action' || kind === 'page' ? 0 : kind === 'habit' || kind === 'task' ? 1 : 2;
}
