/**
 * v3 first-day onboarding wizard — name, sleep times, goals, starter pack, strictness, an AI key and
 * permissions. Two minutes to a complete plan; skippable at any point.
 */
import React, { useMemo, useState } from 'react';
import { ArrowLeft, Check, ChevronRight, Lock, Sparkles } from 'lucide-react';
import type { CoreData, HabitCategory, Strictness, UserSettings } from '../../types/core';
import { createProfileFromPreset } from '../../services/aiProfiles';
import { mergeStarterPack, STARTER_PACKS, type StarterPack } from '../../utils/starterPacks';
import { STRICTNESS_ORDER, strictnessProfile } from '../../utils/strictness';
import { isNativeApp } from '../../services/ai';
import { now as clockNow } from '../../utils/clock';
import { Btn } from './v3ui';

export interface OnboardingWizardProps {
  data: CoreData;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  onApplyData: (next: CoreData) => void;
  onAddAiProfile: (profile: ReturnType<typeof createProfileFromPreset>) => void;
  onRequestPermissions: () => Promise<void>;
  onDone: () => void;
}

interface GoalOption {
  title: string;
  category: HabitCategory;
  emoji: string;
}

const GOALS: GoalOption[] = [
  { title: 'Wake up on time, no snooze', category: 'Health', emoji: '⏰' },
  { title: 'Drink 3 litres of water', category: 'Health', emoji: '💧' },
  { title: 'Train every day', category: 'Health', emoji: '💪' },
  { title: 'Meditate 10 minutes', category: 'Mind', emoji: '🧘' },
  { title: 'Read 10 pages', category: 'Growth', emoji: '📖' },
  { title: 'Sleep on time', category: 'Health', emoji: '🌙' },
  { title: 'Quit endless scrolling', category: 'Health', emoji: '📵' },
  { title: 'Study / deep work 2 hours', category: 'Work', emoji: '🎓' },
  { title: 'No sugar after 8pm', category: 'Health', emoji: '🚫' },
  { title: 'Journal the day', category: 'Mind', emoji: '📝' },
  { title: 'Practice a skill', category: 'Growth', emoji: '🎸' },
  { title: 'Keep screen time under 3h', category: 'Health', emoji: '📱' },
];

const PRESETS = [
  { key: 'gemini', label: 'Google Gemini', hint: 'Free · chat, vision, voice' },
  { key: 'zai', label: 'Z.AI · GLM', hint: 'Free · chat + vision' },
  { key: 'bigmodel', label: 'GLM · BigModel', hint: 'Free · chat + vision' },
  { key: 'groq', label: 'Groq', hint: 'Free · chat, voice, STT' },
];

const STEPS = ['Welcome', 'Sleep', 'Goals', 'Pack', 'Strictness', 'AI key', 'Ready'];

export const OnboardingWizard: React.FC<OnboardingWizardProps> = ({ data, onUpdateSettings, onApplyData, onAddAiProfile, onRequestPermissions, onDone }) => {
  const [step, setStep] = useState(0);
  const [name, setName] = useState(data.settings.name && data.settings.name !== 'Friend' ? data.settings.name : '');
  const [wake, setWake] = useState(data.settings.wakeTime || '06:00');
  const [bed, setBed] = useState(data.settings.bedTime || '22:30');
  const [goals, setGoals] = useState<string[]>([]);
  const [packKey, setPackKey] = useState<string>('none');
  const [strictness, setStrictness] = useState<Strictness>(data.settings.strictness || 'normal');
  const [preset, setPreset] = useState('gemini');
  const [apiKey, setApiKey] = useState('');
  const [providers, setProviders] = useState(0);
  const [permDone, setPermDone] = useState(false);

  const pack = useMemo(() => STARTER_PACKS.find((p) => p.key === packKey) || null, [packKey]);
  /** Everything the user chose in the wizard beats a pack's defaults. */
  const finish = () => {
    // "Skip" only counts the steps the user actually walked through.
    const reached = Math.min(step, 6);
    const patch: Partial<UserSettings> = { onboarded: true };
    if (name.trim()) patch.name = name.trim().slice(0, 40);
    if (reached >= 1) {
      patch.wakeTime = wake;
      patch.bedTime = bed;
      patch.alarmEnabled = true;
    }
    if (reached >= 4) {
      patch.strictness = strictness;
      patch.surpriseAudits = strictness === 'hard' || strictness === 'extreme';
    }
    onUpdateSettings(patch);
    const goalHabits = goals.map((g) => ({ title: g, category: (GOALS.find((x) => x.title === g)?.category || 'Health') as HabitCategory, type: 'boolean' as const, target: 1, unit: 'time' }));
    if (reached >= 2 && (pack || goalHabits.length)) {
      const merged = mergeStarterPack(
        data,
        pack
          ? { ...pack, habits: [...pack.habits, ...goalHabits.filter((g) => !pack.habits.some((h) => h.title.toLowerCase() === g.title.toLowerCase()))] }
          : { key: 'goals', title: 'Goals', tagline: '', emoji: '', habits: goalHabits, reminders: [], routines: [] },
        clockNow()
      );
      onApplyData({ ...merged, settings: { ...merged.settings, ...patch } });
    }
    onDone();
  };

  const addProvider = () => {
    if (!apiKey.trim()) return;
    onAddAiProfile(createProfileFromPreset(preset, apiKey));
    setProviders((n) => n + 1);
    setApiKey('');
  };

  const next = () => (step === STEPS.length - 1 ? finish() : setStep((s) => s + 1));
  const toggleGoal = (t: string) => setGoals((g) => (g.includes(t) ? g.filter((x) => x !== t) : [...g, t]));

  return (
    <div className="fixed inset-0 z-[90] overflow-y-auto bg-[#0B1F1C] text-white" role="dialog" aria-modal="true" aria-label="Welcome to Core">
      <div className="max-w-xl mx-auto min-h-full flex flex-col px-5 py-6 sm:py-10">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#14B8A6" /><circle cx="16" cy="16" r="9" fill="none" stroke="#0B1F1C" strokeWidth="2.8" strokeDasharray="42 57" strokeLinecap="round" transform="rotate(-90 16 16)" /><circle cx="16" cy="16" r="3.4" fill="#0B1F1C" /></svg>
            <span className="text-lg font-bold tracking-tight">Core</span>
          </div>
          <div className="flex items-center gap-1" aria-label={`Step ${step + 1} of ${STEPS.length}`}>
            {STEPS.map((_, i) => (<span key={i} className={`h-1.5 rounded-full transition-all ${i === step ? 'w-6 bg-teal-300' : i < step ? 'w-1.5 bg-teal-500/70' : 'w-1.5 bg-white/20'}`} />))}
          </div>
          <button type="button" onClick={finish} className="text-[11px] text-white/60 hover:text-white">Skip</button>
        </div>

        <div className="flex-1 py-8 space-y-5">
          <p className="text-[10px] font-mono uppercase tracking-[0.25em] text-teal-300">Step {step + 1} · {STEPS[step]}</p>

          {step === 0 && (
            <>
              <h1 className="text-3xl sm:text-4xl font-bold tracking-tight leading-tight">A coach that actually runs 24/7.</h1>
              <p className="text-sm text-white/70 leading-relaxed">Core nudges, checks in on what you are doing, tracks your habits, sleep, training, medicines and focus — and turns your AI keys into a coach that talks, plans and remembers. Two minutes of setup and the plan is live.</p>
              <label className="block space-y-2">
                <span className="text-xs font-semibold text-white/80">What should the coach call you?</span>
                <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoFocus placeholder="Your name" className="h-12 px-4 rounded-2xl bg-white/10 border border-white/15 text-base placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-teal-300/50 w-full" />
              </label>
            </>
          )}

          {step === 1 && (
            <>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">When does your day start and end?</h1>
              <p className="text-sm text-white/70">Your sleep window, the wake alarm and Digital Sunset all build on these two times. You can change them any time by talking to the coach.</p>
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-2 block"><span className="text-xs font-semibold text-white/80">Wake up</span><input type="time" value={wake} onChange={(e) => setWake(e.target.value || wake)} className="h-14 px-4 rounded-2xl bg-white/10 border border-white/15 text-lg font-mono w-full text-white" /></label>
                <label className="space-y-2 block"><span className="text-xs font-semibold text-white/80">Bedtime</span><input type="time" value={bed} onChange={(e) => setBed(e.target.value || bed)} className="h-14 px-4 rounded-2xl bg-white/10 border border-white/15 text-lg font-mono w-full text-white" /></label>
              </div>
              <p className="text-[11px] text-white/50">Sleep goal: {data.settings.sleepGoalHours}h · wake alarm {data.settings.alarmEnabled ? 'on' : 'off'}.</p>
            </>
          )}

          {step === 2 && (
            <>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">What do you want to become?</h1>
              <p className="text-sm text-white/70">Pick what matters right now — each becomes a daily habit.</p>
              <div className="flex flex-wrap gap-2">
                {GOALS.map((g) => {
                  const on = goals.includes(g.title);
                  return (
                    <button key={g.title} type="button" onClick={() => toggleGoal(g.title)} aria-pressed={on} className={`px-3 py-2 rounded-xl text-xs font-medium border transition active:scale-95 ${on ? 'bg-teal-400 text-[#0B1F1C] border-teal-300' : 'bg-white/5 border-white/15 text-white/80 hover:bg-white/10'}`}>
                      <span className="mr-1">{g.emoji}</span>{g.title}{on && <Check className="w-3 h-3 inline ml-1" />}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-white/50">{goals.length} selected — you can add more later.</p>
            </>
          )}

          {step === 3 && (
            <>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">Start from a plan?</h1>
              <p className="text-sm text-white/70">A starter pack adds habits, alerts and routines in one tap. Nothing you already have is replaced.</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button type="button" onClick={() => setPackKey('none')} aria-pressed={packKey === 'none'} className={`text-left rounded-2xl border p-3 transition ${packKey === 'none' ? 'border-teal-300 bg-teal-400/10' : 'border-white/15 bg-white/5'}`}>
                  <p className="text-xs font-bold">No pack</p><p className="text-[10px] text-white/60 mt-0.5">Just the goals I picked.</p>
                </button>
                {STARTER_PACKS.map((p: StarterPack) => (
                  <button key={p.key} type="button" onClick={() => setPackKey(p.key)} aria-pressed={packKey === p.key} className={`text-left rounded-2xl border p-3 transition ${packKey === p.key ? 'border-teal-300 bg-teal-400/10' : 'border-white/15 bg-white/5 hover:bg-white/10'}`}>
                    <p className="text-xs font-bold">{p.emoji} {p.title}{packKey === p.key && <Check className="w-3 h-3 inline ml-1 text-teal-300" />}</p>
                    <p className="text-[10px] text-white/60 mt-0.5 leading-snug">{p.tagline}</p>
                  </button>
                ))}
              </div>
            </>
          )}

          {step === 4 && (
            <>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">How hard should it push?</h1>
              <p className="text-sm text-white/70">You can soften or harden this later in Settings.</p>
              <div className="grid grid-cols-2 gap-2.5">
                {STRICTNESS_ORDER.map((l) => {
                  const p = strictnessProfile(l);
                  const on = strictness === l;
                  return (
                    <button key={l} type="button" onClick={() => setStrictness(l)} aria-pressed={on} className={`text-left rounded-2xl border p-3 transition ${on ? 'border-teal-300 bg-teal-400/15' : 'border-white/15 bg-white/5 hover:bg-white/10'}`}>
                      <p className="text-xs font-bold">{p.label}{on && <Check className="w-3 h-3 inline ml-1 text-teal-300" />}</p>
                      <p className="text-[10px] text-white/60 mt-0.5 leading-snug">{p.tagline}</p>
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {step === 5 && (
            <>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight inline-flex items-center gap-2"><Sparkles className="w-6 h-6 text-teal-300" /> Connect a free AI</h1>
              <p className="text-sm text-white/70">Keys stay on this device. Add one now or skip — Settings → AI Providers lets you add more any time, and the coach rotates between them automatically.</p>
              {providers > 0 && <p className="text-[11px] text-teal-200">{providers} provider{providers === 1 ? '' : 's'} connected.</p>}
              <div className="grid grid-cols-2 gap-2">
                {PRESETS.map((p) => (
                  <button key={p.key} type="button" onClick={() => setPreset(p.key)} aria-pressed={preset === p.key} className={`text-left rounded-xl border p-2.5 transition ${preset === p.key ? 'border-teal-300 bg-teal-400/15' : 'border-white/15 bg-white/5'}`}>
                    <p className="text-xs font-semibold">{p.label}</p><p className="text-[10px] text-white/60">{p.hint}</p>
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                <input value={apiKey} onChange={(e) => setApiKey(e.target.value)} type="password" autoCapitalize="none" autoCorrect="off" placeholder="API key" aria-label="API key" className="flex-1 h-12 px-4 rounded-2xl bg-white/10 border border-white/15 text-sm placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-teal-300/50" />
                <Btn onClick={addProvider} disabled={!apiKey.trim()}>Add</Btn>
              </div>
            </>
          )}

          {step === 6 && (
            <>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">Everything's set{providers > 0 ? ' — and the coach is connected' : ''}.</h1>
              <ul className="space-y-2 text-sm text-white/80">
                <li className="flex items-start gap-2"><Check className="w-4 h-4 text-teal-300 mt-0.5 shrink-0" /> Wake <span className="font-mono">{wake}</span> · bedtime <span className="font-mono">{bed}</span> · sleep window guard</li>
                <li className="flex items-start gap-2"><Check className="w-4 h-4 text-teal-300 mt-0.5 shrink-0" /> {goals.length} goal habit{goals.length === 1 ? '' : 's'}{pack ? ` + ${pack.title} pack` : ''}</li>
                <li className="flex items-start gap-2"><Check className="w-4 h-4 text-teal-300 mt-0.5 shrink-0" /> Strictness: {strictnessProfile(strictness).label}</li>
                <li className="flex items-start gap-2"><Check className="w-4 h-4 text-teal-300 mt-0.5 shrink-0" /> {providers > 0 ? `${providers} AI provider${providers === 1 ? '' : 's'} — auto-rotation and token budget on` : 'Running with the built-in zero-token coach (add an AI key later in Settings)'}</li>
              </ul>
              {isNativeApp() && (
                <div className="rounded-2xl bg-white/5 border border-white/15 p-3 space-y-2">
                  <p className="text-xs font-semibold inline-flex items-center gap-1.5"><Lock className="w-3.5 h-3.5 text-teal-300" /> Notifications, exact alarms and battery optimisation</p>
                  <p className="text-[11px] text-white/60">Core needs these so the 24/7 coach works while the app is closed. They are asked once.</p>
                  <Btn small tone="ghost" onClick={() => void onRequestPermissions().then(() => setPermDone(true))} disabled={permDone}>{permDone ? 'Permissions requested' : 'Allow'}</Btn>
                </div>
              )}
            </>
          )}
        </div>

        <div className="sticky bottom-0 -mx-5 px-5 py-4 bg-[#0B1F1C]/95 backdrop-blur flex items-center justify-between gap-3 border-t border-white/10">
          {step === 0 ? (
            <span className="text-[11px] text-white/40">~2 minutes</span>
          ) : (
            <button type="button" onClick={() => setStep((s) => Math.max(0, s - 1))} className="text-xs text-white/60 hover:text-white inline-flex items-center gap-1"><ArrowLeft className="w-3.5 h-3.5" /> Back</button>
          )}
          <button type="button" onClick={next} className="h-11 px-5 rounded-2xl bg-teal-400 text-[#0B1F1C] text-xs font-bold inline-flex items-center gap-1.5 active:scale-95 transition">
            {step === STEPS.length - 1 ? 'Start Core' : step === 5 ? (providers > 0 ? 'Continue' : 'Skip for now') : 'Next'} <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
