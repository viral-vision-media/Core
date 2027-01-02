import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Check, ChevronDown, Eye, EyeOff, KeyRound, Plus, RefreshCw, Trash2, Zap } from 'lucide-react';
import type { AiCapability, CoreData, UserSettings } from '../types/core';
import { AI_PRESETS, addAiProfile, createProfileFromPreset, getDailyUsage, moveAiProfile, removeAiProfile, resetAiUsage, updateAiProfile, useAiProfiles, voiceCharsThisMonth } from '../services/aiProfiles';
import { recheckServerRoute, testAiConnection, testAiProfile, getAiUsageSummary, useServerAiStatus } from '../services/ai';
import { toDateKey } from '../utils/date';
import { realNowMs } from '../utils/clock';
import { SPEECHIFY_DEFAULT_FORMAT, SPEECHIFY_DEFAULT_MODEL, SPEECHIFY_MODELS } from '../services/voices';

const CAPS: Array<{ id: AiCapability; label: string; hint: string }> = [
  { id: 'chat', label: 'Chat', hint: 'Agent, coaching lines, plans' },
  { id: 'vision', label: 'Vision', hint: 'Photo calories, proof judging' },
  { id: 'tts', label: 'TTS', hint: 'Coach voice' },
  { id: 'stt', label: 'STT', hint: 'Speech-to-text' },
];

function maskKey(key: string): string {
  if (!key) return '';
  if (key.length <= 8) return '•'.repeat(key.length);
  return `${key.slice(0, 4)}${'•'.repeat(Math.min(12, key.length - 8))}${key.slice(-3)}`;
}

type BoolMap = Record<string, boolean>;
type TestResult = { ok: boolean; message: string };
type ResultMap = Record<string, TestResult>;
type DraftMap = Record<string, Partial<{ apiKey: string; model: string; baseUrl: string; ttsModel: string; ttsFormat: string; ttsVoice: string; sttModel: string; visionModel: string; label: string; maxTokensPerDay: string }>>;

interface AiProvidersPanelProps {
  data: CoreData;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
}

/**
 * Multi-provider AI management: add as many free API keys as you like (Gemini, Z.AI GLM,
 * Groq, OpenRouter, any OpenAI-compatible endpoint). Each profile declares what it can do;
 * the router uses the best one per task and rotates when a quota runs out.
 */
export const AiProvidersPanel: React.FC<AiProvidersPanelProps> = ({ data, onUpdateSettings }) => {
  const { profiles, usage } = useAiProfiles();
  // v6: is the bundled server (with its own key) behind this origin? Shared cache, probed once on mount.
  const serverAi = useServerAiStatus();
  const [showKeys, setShowKeys] = useState<BoolMap>({});
  const [expanded, setExpanded] = useState<BoolMap>({});
  const [drafts, setDrafts] = useState<DraftMap>({});
  const [testing, setTesting] = useState<BoolMap>({});
  const [results, setResults] = useState<ResultMap>({});
  const [routerTest, setRouterTest] = useState<{ ok: boolean; message: string } | null>(null);
  const [routerTesting, setRouterTesting] = useState(false);

  const summary = useMemo(() => getAiUsageSummary(), [profiles, usage]);
  const todayTokens = summary.reduce((s, x) => s + x.todayTokens, 0);
  const budget = data.settings.aiDailyTokenBudget || 150_000;
  const daily = useMemo(() => getDailyUsage(), [usage]);
  const configured = profiles.filter((p) => p.enabled && p.apiKey).length;

  const patch = (id: string, next: Partial<{ apiKey: string; model: string; baseUrl: string; ttsModel: string; ttsFormat: string; ttsVoice: string; sttModel: string; visionModel: string; label: string; maxTokensPerDay: string }>) => setDrafts((d) => ({ ...d, [id]: { ...d[id], ...next } }));

  const commit = (id: string, field: 'apiKey' | 'model' | 'baseUrl' | 'ttsModel' | 'ttsFormat' | 'ttsVoice' | 'sttModel' | 'visionModel' | 'label' | 'maxTokensPerDay') => {
    const value = drafts[id]?.[field];
    if (value === undefined) return;
    if (field === 'maxTokensPerDay') updateAiProfile(id, { maxTokensPerDay: value ? Math.max(10_000, Number(value)) : undefined });
    else updateAiProfile(id, { [field]: value.trim() } as never);
    setDrafts((d) => {
      const copy = { ...d };
      delete copy[id];
      return copy;
    });
    if (field === 'apiKey') {
      recheckServerRoute();
      setResults((r) => {
        const copy = { ...r };
        delete copy[id];
        return copy;
      });
    }
  };

  const runTest = async (id: string) => {
    // Commit any pending edits first so the test uses what the user sees.
    const pending = drafts[id];
    if (pending) {
      const { apiKey, model, baseUrl, ttsModel, ttsFormat, ttsVoice, sttModel, visionModel, label, maxTokensPerDay } = pending;
      updateAiProfile(id, {
        ...(ttsFormat !== undefined ? { ttsFormat: ttsFormat.trim() } : {}),
        ...(apiKey !== undefined ? { apiKey: apiKey.trim() } : {}),
        ...(model !== undefined ? { model: model.trim() } : {}),
        ...(baseUrl !== undefined ? { baseUrl: baseUrl.trim() } : {}),
        ...(ttsModel !== undefined ? { ttsModel: ttsModel.trim() } : {}),
        ...(ttsVoice !== undefined ? { ttsVoice: ttsVoice.trim() } : {}),
        ...(sttModel !== undefined ? { sttModel: sttModel.trim() } : {}),
        ...(visionModel !== undefined ? { visionModel: visionModel.trim() } : {}),
        ...(label !== undefined ? { label: label.trim() } : {}),
        ...(maxTokensPerDay !== undefined ? { maxTokensPerDay: maxTokensPerDay ? Math.max(10_000, Number(maxTokensPerDay)) : undefined } : {}),
      });
      setDrafts((d) => {
        const copy = { ...d };
        delete copy[id];
        return copy;
      });
    }
    recheckServerRoute();
    setTesting((t) => ({ ...t, [id]: true }));
    const res = await testAiProfile(id);
    setResults((r) => ({ ...r, [id]: res }));
    setTesting((t) => ({ ...t, [id]: false }));
  };

  const addPreset = (key: string) => {
    addAiProfile(createProfileFromPreset(key, ''));
    recheckServerRoute();
  };

  const runRouterTest = async () => {
    setRouterTesting(true);
    setRouterTest(null);
    recheckServerRoute();
    await new Promise((r) => setTimeout(r, 80));
    setRouterTest(await testAiConnection());
    setRouterTesting(false);
  };

  const inputCls = 'w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-xs';

  return (
    <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-5" aria-label="AI Providers">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white inline-flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-teal-500" />
            AI Providers
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed max-w-xl">
            Add free API keys from several providers. Core picks the best one for each job (chat, vision, voice, speech-to-text) and auto-rotates to the next when a quota runs out — so the coach never stops.
          </p>
        </div>
        <div className="flex flex-col items-end gap-1.5 shrink-0">
          <span className={`px-2.5 py-1 rounded-full text-[10px] font-mono uppercase tracking-wider ${configured || serverAi.aiConfigured ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' : 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'}`}>
            {configured ? `${configured} profile${configured > 1 ? 's' : ''} ready` : serverAi.aiConfigured ? 'Server AI ready' : 'AI off'}
          </span>
          {serverAi.aiConfigured && configured > 0 && (
            <span className="px-2.5 py-1 rounded-full text-[10px] font-mono uppercase tracking-wider bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300" title="The bundled server has its own Gemini key — the coach works even without a profile on this device.">Server AI ready</span>
          )}
          <button type="button" onClick={() => void runRouterTest()} disabled={routerTesting || (!configured && !serverAi.aiConfigured)} className="px-3 h-9 rounded-xl bg-teal-600 text-white text-xs font-semibold disabled:opacity-50 hover:bg-teal-700 active:scale-95 transition inline-flex items-center gap-1.5">
            {routerTesting ? 'Testing…' : 'Test connection'}
          </button>
        </div>
      </div>
      {routerTest && (
        <p className={`text-xs leading-snug ${routerTest.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>{routerTest.ok ? `Connected: “${routerTest.message}”` : routerTest.message}</p>
      )}

      {/* Profiles */}
      {profiles.length === 0 && (
        <p className="text-xs text-slate-500 dark:text-slate-400">No providers yet — pick one below and paste its free key.</p>
      )}
      <ul className="space-y-2.5">
        {profiles.map((p, idx) => {
          const u = usage[p.id];
          const open = expanded[p.id] ?? idx === 0;
          const cooling = (u?.cooldownUntil || 0) > realNowMs();
          const model = drafts[p.id]?.model ?? p.model;
          const keyDraft = drafts[p.id]?.apiKey ?? p.apiKey;
          return (
            <li key={p.id} className={`rounded-2xl border p-3 sm:p-4 space-y-2 ${p.enabled && p.apiKey ? 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131B]' : 'border-dashed border-slate-300 dark:border-slate-700'}`}>
              <div className="flex items-center gap-2 flex-wrap">
                <button type="button" onClick={() => setExpanded((e) => ({ ...e, [p.id]: !open }))} aria-expanded={open} aria-label={`Toggle ${p.label} details`} className="p-1 text-slate-400">
                  <ChevronDown className={`w-4 h-4 transition-transform ${open ? '' : '-rotate-90'}`} />
                </button>
                <span className="text-sm font-semibold text-slate-900 dark:text-white">{drafts[p.id]?.label ?? p.label}</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-teal-50 dark:bg-teal-500/10 text-teal-700 dark:text-teal-300 font-mono">{p.provider === 'gemini' ? 'Gemini SDK' : p.provider === 'speechify' ? 'Speechify voice' : 'OpenAI-compatible'}</span>
                <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-mono ${p.tier === 'free' ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'}`}>{p.tier}</span>
                {u?.lastError && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 font-mono truncate max-w-[180px]" title={u.lastError}>
                    {cooling ? 'cooling down' : 'last error'}
                  </span>
                )}
                <span className="ml-auto flex items-center gap-1">
                  <button type="button" onClick={() => moveAiProfile(p.id, -1)} disabled={idx === 0} aria-label="Move up" className="p-1 text-slate-400 disabled:opacity-30"><ArrowUp className="w-3.5 h-3.5" /></button>
                  <button type="button" onClick={() => moveAiProfile(p.id, 1)} disabled={idx === profiles.length - 1} aria-label="Move down" className="p-1 text-slate-400 disabled:opacity-30"><ArrowDown className="w-3.5 h-3.5" /></button>
                  <label className="ml-1 inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-300">
                    <input type="checkbox" checked={p.enabled} onChange={(e) => updateAiProfile(p.id, { enabled: e.target.checked })} className="accent-teal-600" />
                    on
                  </label>
                  <button type="button" onClick={() => { removeAiProfile(p.id); recheckServerRoute(); }} aria-label={`Remove ${p.label}`} className="p-1 text-slate-400 hover:text-rose-600"><Trash2 className="w-3.5 h-3.5" /></button>
                </span>
              </div>

              {open && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <label className="block">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">API key</span>
                      <div className="flex gap-1">
                        <input
                          type={showKeys[p.id] ? 'text' : 'password'}
                          value={keyDraft}
                          onChange={(e) => patch(p.id, { apiKey: e.target.value })}
                          onBlur={() => commit(p.id, 'apiKey')}
                          placeholder={p.provider === 'gemini' ? 'AIza…' : p.provider === 'speechify' ? 'sk_…' : 'sk-…'}
                          autoComplete="off"
                          spellCheck={false}
                          className={inputCls}
                        />
                        <button type="button" onClick={() => setShowKeys((s) => ({ ...s, [p.id]: !s[p.id] }))} aria-label={showKeys[p.id] ? 'Hide key' : 'Show key'} className="w-9 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500">
                          {showKeys[p.id] ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </label>
                    {p.provider === 'speechify' ? (
                      <label className="block">
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">Voice model</span>
                        <select value={p.ttsModel || SPEECHIFY_DEFAULT_MODEL} onChange={(e) => updateAiProfile(p.id, { ttsModel: e.target.value })} className={inputCls}>
                          {SPEECHIFY_MODELS.map((m) => (
                            <option key={m} value={m}>{m}{m === SPEECHIFY_DEFAULT_MODEL ? ' (recommended)' : ''}</option>
                          ))}
                        </select>
                      </label>
                    ) : (
                      <label className="block">
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">Chat model id</span>
                        <input value={model} onChange={(e) => patch(p.id, { model: e.target.value })} onBlur={() => commit(p.id, 'model')} className={inputCls} />
                      </label>
                    )}
                    {p.provider === 'openai' && (
                      <label className="block sm:col-span-2">
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">Base URL (OpenAI-compatible, …/v1)</span>
                        <input value={drafts[p.id]?.baseUrl ?? p.baseUrl} onChange={(e) => patch(p.id, { baseUrl: e.target.value })} onBlur={() => commit(p.id, 'baseUrl')} className={inputCls} />
                      </label>
                    )}
                    {(p.provider === 'openai' || p.caps.includes('tts')) && p.provider !== 'speechify' && (
                      <label className="block">
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">TTS model</span>
                        <input value={drafts[p.id]?.ttsModel ?? p.ttsModel ?? ''} onChange={(e) => patch(p.id, { ttsModel: e.target.value })} onBlur={() => commit(p.id, 'ttsModel')} placeholder="playai-tts" className={inputCls} />
                      </label>
                    )}
                    {p.provider === 'speechify' && (
                      <label className="block">
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">Audio format</span>
                        <input value={drafts[p.id]?.ttsFormat ?? p.ttsFormat ?? SPEECHIFY_DEFAULT_FORMAT} onChange={(e) => patch(p.id, { ttsFormat: e.target.value })} onBlur={() => commit(p.id, 'ttsFormat')} placeholder={SPEECHIFY_DEFAULT_FORMAT} className={inputCls} />
                      </label>
                    )}
                    {p.provider === 'openai' && (
                      <>
                        <label className="block">
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">TTS voice</span>
                          <input value={drafts[p.id]?.ttsVoice ?? p.ttsVoice ?? ''} onChange={(e) => patch(p.id, { ttsVoice: e.target.value })} onBlur={() => commit(p.id, 'ttsVoice')} placeholder="Fritz-PlayAI / onyx" className={inputCls} />
                        </label>
                        <label className="block">
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">Speech-to-text model</span>
                          <input value={drafts[p.id]?.sttModel ?? p.sttModel ?? ''} onChange={(e) => patch(p.id, { sttModel: e.target.value })} onBlur={() => commit(p.id, 'sttModel')} placeholder="whisper-large-v3-turbo" className={inputCls} />
                        </label>
                        <label className="block">
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">Vision model (if chat model can't see)</span>
                          <input value={drafts[p.id]?.visionModel ?? p.visionModel ?? ''} onChange={(e) => patch(p.id, { visionModel: e.target.value })} onBlur={() => commit(p.id, 'visionModel')} placeholder="glm-4v-flash" className={inputCls} />
                        </label>
                      </>
                    )}
                    <label className="block">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">{p.provider === 'speechify' ? 'Daily character cap for this key (optional)' : 'Daily token cap for this profile (optional)'}</span>
                      <input type="number" min={10000} value={drafts[p.id]?.maxTokensPerDay ?? p.maxTokensPerDay ?? ''} onChange={(e) => patch(p.id, { maxTokensPerDay: e.target.value })} onBlur={() => commit(p.id, 'maxTokensPerDay')} placeholder="e.g. 200000" className={inputCls} />
                    </label>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {CAPS.map((c) => {
                      const on = p.caps.includes(c.id);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          title={c.hint}
                          onClick={() => updateAiProfile(p.id, { caps: on ? p.caps.filter((x) => x !== c.id) : [...p.caps, c.id] })}
                          className={`px-2.5 h-8 rounded-lg text-[11px] font-medium border inline-flex items-center gap-1 ${on ? 'bg-teal-50 dark:bg-teal-950/40 border-teal-500 text-teal-800 dark:text-teal-200' : 'border-slate-200 dark:border-slate-700 text-slate-500'}`}
                        >
                          {on && <Check className="w-3 h-3" />}
                          {c.label}
                        </button>
                      );
                    })}
                    {p.caps.length === 0 && <span className="text-[10px] text-rose-600">Pick at least one capability</span>}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>{u?.requests || 0} requests</span>
                    <span>·</span>
                    <span className="tabular-nums">{(u?.todayTokens || 0).toLocaleString()} {p.provider === 'speechify' ? 'characters' : 'tokens'} today</span>
                    {p.provider === 'speechify' && <><span>·</span><span className="tabular-nums" title="Billed this calendar month">{voiceCharsThisMonth(u).toLocaleString()} this month</span></>}
                    <span>·</span>
                    <span>{u?.errors || 0} errors</span>
                    {u?.lastError && <span className="text-rose-600 dark:text-rose-400 truncate max-w-[260px]" title={u.lastError}>{cooling ? 'Cooling: ' : ''}{u.lastError}</span>}
                    <button type="button" onClick={() => void runTest(p.id)} disabled={testing[p.id]} className="ml-auto px-2.5 h-8 rounded-lg bg-teal-600 text-white text-[11px] font-semibold disabled:opacity-50 inline-flex items-center gap-1">
                      {testing[p.id] ? <RefreshCw className="w-3 h-3 animate-spin" /> : <Zap className="w-3 h-3" />} Test
                    </button>
                  </div>
                  {results[p.id] && (
                    <p className={`text-xs leading-snug ${results[p.id].ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>{results[p.id].ok ? `Connected: “${results[p.id].message}”` : results[p.id].message}</p>
                  )}
                  <p className="text-[10px] text-slate-400">{p.notes} · Get a key: <span className="underline">{p.provider === 'gemini' ? 'aistudio.google.com/apikey' : p.provider === 'speechify' ? 'platform.speechify.ai' : p.baseUrl.includes('z.ai') ? 'z.ai → API keys' : p.baseUrl.includes('bigmodel') ? 'open.bigmodel.cn → API keys' : p.baseUrl.includes('groq') ? 'console.groq.com/keys' : p.baseUrl.includes('openrouter') ? 'openrouter.ai/keys' : 'your provider'}</span></p>
                </>
              )}
            </li>
          );
        })}
      </ul>

      {/* Add provider */}
      <div>
        <p className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5 inline-flex items-center gap-1"><Plus className="w-3.5 h-3.5" /> Add a provider</p>
        <div className="flex flex-wrap gap-1.5">
          {AI_PRESETS.map((preset) => {
            const added = profiles.some((p) => p.label === preset.profile.label);
            return (
              <button key={preset.key} type="button" title={preset.hint} onClick={() => addPreset(preset.key)} disabled={added} className="px-2.5 h-9 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-teal-500 disabled:opacity-40 transition">
                {preset.label}
              </button>
            );
          })}
        </div>
        <p className="text-[10px] text-slate-400 mt-1.5">Free tiers: Speechify (deep neural voice, renews monthly), Gemini (chat + vision + backup voice), Z.AI GLM &amp; BigModel (free chat + free VLM), Groq (chat + TTS + STT), OpenRouter (":free" models). The coach voice is picked in Settings → Sound &amp; voice; Base URL, model and voice stay editable.</p>
      </div>

      {/* Router settings */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <ToggleRow label="Auto-rotate providers" hint="Try the next profile on quota / errors" on={data.settings.aiAutoRotate !== false} onChange={(v) => onUpdateSettings({ aiAutoRotate: v })} />
        <ToggleRow label="Smart token use" hint="Compact prompts, short history, caps" on={data.settings.aiSmartTokens !== false} onChange={(v) => onUpdateSettings({ aiSmartTokens: v })} />
        <label className="block">
          <span className="text-xs text-slate-500 dark:text-slate-400">Daily token budget (background coach stops above) — {(data.settings.aiDailyTokenBudget || 150000).toLocaleString()}</span>
          <input type="range" min={50000} max={1000000} step={50000} value={data.settings.aiDailyTokenBudget || 150000} onChange={(e) => onUpdateSettings({ aiDailyTokenBudget: Number(e.target.value) })} className="w-full accent-teal-600 mt-1" />
        </label>
      </div>

      {/* Usage */}
      <div className="rounded-xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200 dark:border-slate-800 p-3 space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-900 dark:text-white">Token usage</span>
          <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">{todayTokens.toLocaleString()} / {budget.toLocaleString()} today</span>
        </div>
        <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
          <div className={`h-full transition-all ${todayTokens > budget ? 'bg-rose-500' : 'bg-teal-500'}`} style={{ width: `${Math.min(100, (todayTokens / budget) * 100)}%` }} />
        </div>
        {daily.length > 0 && (
          <ul className="space-y-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {daily.slice(0, 7).map((d) => (
              <li key={d.date} className="flex justify-between">
                <span>{d.date === toDateKey() ? 'Today' : d.date.slice(5)}</span>
                <span>{(d.inputTokens + d.outputTokens).toLocaleString()} tok · {d.requests} req</span>
              </li>
            ))}
          </ul>
        )}
        <button type="button" onClick={() => { resetAiUsage(); recheckServerRoute(); }} className="text-[11px] text-slate-500 hover:text-rose-600">Reset usage counters</button>
      </div>
    </section>
  );
};

const ToggleRow: React.FC<{ label: string; hint: string; on: boolean; onChange: (v: boolean) => void }> = ({ label, hint, on, onChange }) => (
  <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="text-left p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131B]">
    <span className="flex items-center justify-between gap-2">
      <span className="text-xs font-semibold text-slate-900 dark:text-white">{label}</span>
      <span className={`w-8 h-[18px] rounded-full relative transition ${on ? 'bg-teal-500' : 'bg-slate-300 dark:bg-slate-700'}`}><span className={`absolute top-0.5 h-3.5 w-3.5 rounded-full bg-white transition ${on ? 'left-4' : 'left-0.5'}`} /></span>
    </span>
    <span className="block text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">{hint}</span>
  </button>
);
