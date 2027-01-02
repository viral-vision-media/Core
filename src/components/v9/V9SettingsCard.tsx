import React, { useEffect, useState } from 'react';
import { Bell, BookOpen, RefreshCw, ScrollText, Sparkles, Volume2 } from 'lucide-react';
import type { CoreData, UserSettings } from '../../types/core';
import { getAiHealth, type AiHealth } from '../../services/ai';
import { restorePresetProfiles } from '../../services/aiProfiles';
import { clearAllAiCooldowns } from '../../services/aiProfiles';

interface V9SettingsCardProps {
  data: CoreData;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  onToast?: (text: string, kind?: 'info' | 'success' | 'warn') => void;
}

const Row: React.FC<{ icon: React.ReactNode; title: string; hint: string; right: React.ReactNode }> = ({ icon, title, hint, right }) => (
  <div className="flex items-start gap-3 py-3">
    <span className="mt-0.5 h-8 w-8 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 flex items-center justify-center shrink-0">{icon}</span>
    <div className="min-w-0 flex-1">
      <p className="text-sm font-semibold text-slate-900 dark:text-white">{title}</p>
      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">{hint}</p>
    </div>
    <div className="shrink-0">{right}</div>
  </div>
);

const Toggle: React.FC<{ on: boolean; onChange: (v: boolean) => void; label: string }> = ({ on, onChange, label }) => (
  <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} className={`relative h-7 w-12 rounded-full transition-colors ${on ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-600'}`}>
    <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : 'translate-x-0.5'}`} />
  </button>
);

/** v9: the coach's autonomy, fresh reminder lines, scripts on repeat, and the live AI-key health. */
export const V9SettingsCard: React.FC<V9SettingsCardProps> = ({ data, onUpdateSettings, onToast }) => {
  const s = data.settings;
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
  return (
    <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-1">
      <div className="flex items-center justify-between gap-3 pb-1">
        <div>
          <p className="text-[11px] font-mono uppercase tracking-widest text-indigo-600 dark:text-indigo-400 inline-flex items-center gap-1.5"><Sparkles className="w-3.5 h-3.5" /> Coach intelligence</p>
          <h2 className="mt-1 text-lg font-bold text-slate-900 dark:text-white">Autopilot, live lines & AI keys</h2>
        </div>
        {health && (
          <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${health.reason === 'ready' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300' : health.reason === 'cooling' ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300' : 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'}`}>
            {health.label} · {health.keys} key{health.keys === 1 ? '' : 's'}
          </span>
        )}
      </div>

      <Row icon={<Sparkles className="h-4 w-4" />} title="Coach autopilot" hint="Without being asked, the coach checks your water gaps, the rain, your reading goal, short sleep, overdue tasks and streaks at risk — schedules what is missing and speaks up. Every action is logged on Home and can be undone." right={<Toggle on={s.coachAutopilot !== false} onChange={(v) => onUpdateSettings({ coachAutopilot: v })} label="Coach autopilot" />} />
      <Row icon={<Bell className="h-4 w-4" />} title="Fresh AI line when a reminder fires" hint="Hydration, breathing and coaching reminders get a new sentence written at the moment they fire (time, weather, progress) instead of repeating yesterday's. Up to 40 a day." right={<Toggle on={s.aiReminderLines !== false} onChange={(v) => onUpdateSettings({ aiReminderLines: v })} label="Fresh AI reminder lines" />} />
      <Row icon={<ScrollText className="h-4 w-4" />} title="Scripts on repeat" hint="A script with a repeat interval plays every N minutes while Core is open (never during sleep or a focus session)." right={<Toggle on={s.scriptIntervals !== false} onChange={(v) => onUpdateSettings({ scriptIntervals: v })} label="Script intervals" />} />
      <Row icon={<Volume2 className="h-4 w-4" />} title="Scripts in the voice bubble" hint="The bubble's mini panel lists your latest scripts so they play from any page." right={<Toggle on={s.bubbleScripts !== false} onChange={(v) => onUpdateSettings({ bubbleScripts: v })} label="Bubble scripts" />} />
      <Row icon={<BookOpen className="h-4 w-4" />} title="Reading goal" hint="Pages per day. The coach schedules an evening reading slot when the goal is behind." right={<input type="number" min={0} max={200} value={s.readingGoalPages || 0} onChange={(e) => onUpdateSettings({ readingGoalPages: Math.max(0, Math.round(Number(e.target.value) || 0)) })} className="w-20 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F151D] px-3 py-2 text-sm text-center" aria-label="Reading goal pages" />} />

      <div className="rounded-2xl bg-slate-50 dark:bg-[#0D131B] p-4 space-y-2">
        <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">AI keys</p>
        {health && (
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {health.requestsToday} chat requests today · background features used {health.backgroundUsed} of {health.backgroundBudget}
            {health.cooling.length > 0 && ` · resting: ${health.cooling.map((c) => `${c.label} (${c.code})`).join(', ')}`}
          </p>
        )}
        <p className="text-[11px] text-slate-500 dark:text-slate-400">More built-in Gemini keys can be added by the app owner (CORE_PRESET_GEMINI_KEY_2 / _3). Every key is used in turn; a per-minute limit only pauses that key for about a minute.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => { clearAllAiCooldowns(); onToast?.('Cooldowns lifted — the coach will try the keys again now', 'success'); }} className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-2 text-xs font-bold active:scale-95 transition">
            <RefreshCw className="w-3.5 h-3.5" /> Try all keys again now
          </button>
          <button type="button" onClick={() => { const n = restorePresetProfiles(); onToast?.(n ? 'Built-in keys restored' : 'All built-in keys are already present', 'info'); }} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-200">
            Restore built-in keys
          </button>
        </div>
      </div>
    </section>
  );
};
