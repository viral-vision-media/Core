/**
 * v2 AI profile store — every AI provider the app may talk to.
 *
 * Profiles (keys included) live in their own localStorage key so the gateway can read them
 * synchronously without depending on React, and so backups never contain API keys.
 * The pure routing helpers (`rankProfiles`, `cooldownMsFor`) are unit-tested.
 */
import { useSyncExternalStore } from 'react';
import {
  SPEECHIFY_FREE_MONTH_CHARS,
  type AiCapability,
  AiDailyUsage,
  AiProfile,
  AiProfileUsage,
  AiRouterSettings,
} from '../types/core';
import { AI_MODELS, isStaleModelId, type AiModelKey } from './aiModels';
import { PRESET_GEMINI_KEYS, PRESET_SPEECHIFY_KEYS, presetGeminiSignature, presetSpeechifySignature } from './presetKey';
import { SPEECHIFY_API_BASE, SPEECHIFY_DEFAULT_FORMAT, SPEECHIFY_DEFAULT_MODEL } from './voices';
import { toDateKey } from '../utils/date';
import { now as clockNow, realNowMs, wall, wallOf } from '../utils/clock';

const STORE_KEY = 'core_ai_profiles_v2';
const DAILY_KEY = 'core_ai_daily_usage_v2';
const DAILY_KEEP_DAYS = 30;

export interface AiProfileStore {
  profiles: AiProfile[];
  usage: Record<string, AiProfileUsage>;
  /** Set once the v1 `settings.geminiApiKey` has been copied into a Gemini profile. */
  migrated: boolean;
  /** v5: set once the built-in key was added as a profile (so removing it is respected). */
  presetApplied?: boolean;
  /** v9: signature of the built-in Gemini keys applied as chat profiles (a new key set applies again). */
  geminiPresetSig?: string;
  /** v9: key signatures the user removed by hand - never re-added. */
  geminiPresetRemoved?: string[];
  /**
   * v5.4: signature of the built-in Speechify keys that were applied as voice profiles. A different
   * signature (a rotated key) applies again; the same signature never re-adds a profile the user removed.
   */
  ttsPresetSig?: string;
}

// ---------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------

export interface AiPreset {
  key: string;
  label: string;
  profile: Omit<AiProfile, 'id' | 'apiKey'>;
  hint: string;
  keyUrl: string;
}

/** Gemini model ids — the real ids from the installed SDK's model list (shared via aiModels). */
const GEMINI_TEXT = AI_MODELS.text;
const GEMINI_TTS = AI_MODELS.tts;

export const AI_PRESETS: AiPreset[] = [
  {
    key: 'speechify',
    label: 'Speechify (voice)',
    profile: {
      label: 'Speechify',
      provider: 'speechify',
      baseUrl: SPEECHIFY_API_BASE,
      model: SPEECHIFY_DEFAULT_MODEL,
      ttsModel: SPEECHIFY_DEFAULT_MODEL,
      ttsFormat: SPEECHIFY_DEFAULT_FORMAT,
      caps: ['tts'],
      enabled: true,
      priority: 0,
      tier: 'free',
      notes: 'Free tier · the deepest, most natural coach voice (simba-3.5, 48 languages)',
    },
    hint: 'Neural voice only: 250k–500k free characters a month, renewed every month.',
    keyUrl: 'https://platform.speechify.ai',
  },
  {
    key: 'gemini',
    label: 'Google Gemini',
    profile: {
      label: 'Gemini',
      provider: 'gemini',
      baseUrl: '',
      model: GEMINI_TEXT,
      ttsModel: GEMINI_TTS,
      sttModel: AI_MODELS.transcribe,
      caps: ['chat', 'vision', 'tts', 'stt'],
      enabled: true,
      priority: 2,
      tier: 'free',
      notes: 'Free tier · tools, vision, neural TTS + live voice',
    },
    hint: 'Everything in one key: chat, vision, coach voice and live voice.',
    keyUrl: 'https://aistudio.google.com/apikey',
  },
  {
    key: 'mistral',
    label: 'Mistral',
    profile: {
      label: 'Mistral',
      provider: 'openai',
      baseUrl: 'https://api.mistral.ai/v1',
      model: 'mistral-small-latest',
      visionModel: 'mistral-medium-latest',
      caps: ['chat', 'vision'],
      enabled: true,
      priority: 3,
      tier: 'free',
      notes: 'Free experiment tier · fast European models',
    },
    hint: 'Mistral chat (free tier on la Plateforme). OpenAI-compatible.',
    keyUrl: 'https://console.mistral.ai/api-keys',
  },
  {
    key: 'cerebras',
    label: 'Cerebras (fastest)',
    profile: {
      label: 'Cerebras',
      provider: 'openai',
      baseUrl: 'https://api.cerebras.ai/v1',
      model: 'llama-3.3-70b',
      caps: ['chat'],
      enabled: true,
      priority: 2,
      tier: 'free',
      notes: 'Free tier · extremely fast replies',
    },
    hint: 'Cerebras runs Llama with huge speed — great as a chat fallback.',
    keyUrl: 'https://cloud.cerebras.ai',
  },
  {
    key: 'deepseek',
    label: 'DeepSeek',
    profile: {
      label: 'DeepSeek',
      provider: 'openai',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      caps: ['chat'],
      enabled: true,
      priority: 4,
      tier: 'paid',
      notes: 'Cheap, strong reasoning',
    },
    hint: 'DeepSeek chat (very cheap credits). OpenAI-compatible.',
    keyUrl: 'https://platform.deepseek.com/api_keys',
  },
  {
    key: 'zai',
    label: 'Z.AI · GLM',
    profile: {
      label: 'Z.AI GLM',
      provider: 'openai',
      baseUrl: 'https://api.z.ai/api/paas/v4',
      model: 'glm-4.5-flash',
      caps: ['chat', 'vision'],
      enabled: true,
      priority: 1,
      tier: 'free',
      notes: 'Free chat · edit the model to the one your plan lists',
    },
    hint: 'GLM chat model (free tier). OpenAI-compatible endpoint.',
    keyUrl: 'https://z.ai/manage-apikey/apikey-list',
  },
  {
    key: 'bigmodel',
    label: 'GLM · BigModel (CN)',
    profile: {
      label: 'BigModel GLM',
      provider: 'openai',
      baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
      model: 'glm-4-flash',
      visionModel: 'glm-4v-flash',
      caps: ['chat', 'vision'],
      enabled: true,
      priority: 1,
      tier: 'free',
      notes: 'Free chat + free vision (VLM)',
    },
    hint: 'glm-4-flash (chat) + glm-4v-flash (vision) — both free on BigModel.',
    keyUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
  },
  {
    key: 'groq',
    label: 'Groq',
    profile: {
      label: 'Groq',
      provider: 'openai',
      baseUrl: 'https://api.groq.com/openai/v1',
      model: 'llama-3.1-8b-instant',
      ttsModel: 'playai-tts',
      ttsVoice: 'Fritz-PlayAI',
      sttModel: 'whisper-large-v3-turbo',
      caps: ['chat', 'tts', 'stt'],
      enabled: true,
      priority: 1,
      tier: 'free',
      notes: 'Free chat, PlayAI TTS voice and Whisper transcription',
    },
    hint: 'Fast free chat, a natural TTS voice and speech-to-text.',
    keyUrl: 'https://console.groq.com/keys',
  },
  {
    key: 'openrouter',
    label: 'OpenRouter',
    profile: {
      label: 'OpenRouter',
      provider: 'openai',
      baseUrl: 'https://openrouter.ai/openai/v1',
      model: 'meta-llama/llama-3.3-70b-instruct:free',
      caps: ['chat'],
      enabled: true,
      priority: 3,
      tier: 'free',
      notes: 'Many free models · pick any ":free" model id',
    },
    hint: 'One key, hundreds of models. Use a ":free" model id.',
    keyUrl: 'https://openrouter.ai/keys',
  },
  {
    key: 'openai',
    label: 'OpenAI-compatible (custom)',
    profile: {
      label: 'Custom API',
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      ttsModel: 'tts-1',
      ttsVoice: 'onyx',
      sttModel: 'whisper-1',
      caps: ['chat', 'vision', 'tts', 'stt'],
      enabled: true,
      priority: 5,
      tier: 'paid',
      notes: 'Any OpenAI-compatible endpoint (base URL + model)',
    },
    hint: 'Any provider speaking the OpenAI protocol: base URL, key, models.',
    keyUrl: 'https://platform.openai.com/api-keys',
  },
];

export function createProfileFromPreset(key: string, apiKey = ''): AiProfile {
  const preset = AI_PRESETS.find((p) => p.key === key) || AI_PRESETS[0];
  return { ...preset.profile, id: createProfileId(preset.profile.provider), apiKey: apiKey.trim() };
}

export function createProfileId(prefix: string): string {
  return `${prefix}_${realNowMs().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export const EMPTY_STORE: AiProfileStore = { profiles: [], usage: {}, migrated: false };

function safeParse(raw: string | null): AiProfileStore {
  if (!raw) return EMPTY_STORE;
  try {
    const parsed = JSON.parse(raw) as Partial<AiProfileStore>;
    const profiles = Array.isArray(parsed.profiles) ? parsed.profiles.filter(isProfileShape) : [];
    return {
      profiles,
      usage: parsed.usage && typeof parsed.usage === 'object' ? parsed.usage : {},
      migrated: Boolean(parsed.migrated),
      ...(parsed.presetApplied !== undefined ? { presetApplied: Boolean(parsed.presetApplied) } : {}),
      ...(typeof parsed.geminiPresetSig === 'string' ? { geminiPresetSig: parsed.geminiPresetSig } : {}),
      ...(Array.isArray(parsed.geminiPresetRemoved) ? { geminiPresetRemoved: parsed.geminiPresetRemoved.filter((x): x is string => typeof x === 'string') } : {}),
      ...(typeof parsed.ttsPresetSig === 'string' ? { ttsPresetSig: parsed.ttsPresetSig } : {}),
    };
  } catch {
    return EMPTY_STORE;
  }
}

function isProfileShape(p: unknown): p is AiProfile {
  const x = p as Partial<AiProfile> | null;
  return !!x && typeof x === 'object' && typeof x.id === 'string' && typeof x.label === 'string';
}

function normalizeProfile(p: AiProfile): AiProfile {
  const caps = Array.isArray(p.caps) ? p.caps.filter((c) => ['chat', 'vision', 'tts', 'stt'].includes(c)) : [];
  return {
    ...p,
    provider: p.provider === 'gemini' || p.provider === 'speechify' ? p.provider : 'openai',
    baseUrl: String(p.baseUrl || '').trim().replace(/\/+$/, ''),
    apiKey: String(p.apiKey || '').trim(),
    model: String(p.model || '').trim(),
    ...(p.ttsFormat ? { ttsFormat: String(p.ttsFormat).trim() } : {}),
    caps: (caps.length > 0 ? caps : ['chat']) as AiCapability[],
    priority: Number.isFinite(p.priority) ? p.priority : 5,
    tier: p.tier === 'paid' ? 'paid' : 'free',
    enabled: p.enabled !== false,
  };
}

// ---------------------------------------------------------------------------
// v6 model-id migration (pure — unit-tested)
// ---------------------------------------------------------------------------

/** Profile fields that hold a Gemini model id, and the `AI_MODELS` key a stale value becomes. */
const PROFILE_MODEL_FIELDS: ReadonlyArray<{ field: 'model' | 'ttsModel' | 'sttModel'; target: AiModelKey }> = [
  { field: 'model', target: 'text' },
  { field: 'ttsModel', target: 'tts' },
  { field: 'sttModel', target: 'transcribe' },
];

/**
 * Rewrites every Gemini profile whose model id came from an earlier release (`STALE_MODEL_IDS`) to
 * the current id — the chat model to `AI_MODELS.text`, speech-to-text to `AI_MODELS.transcribe`,
 * TTS to `AI_MODELS.tts`. Profiles of other providers are never touched. Returns the SAME object
 * when nothing needed changing, so callers can cheaply tell whether to persist.
 */
export function migrateProfileModels(store: AiProfileStore): AiProfileStore {
  let changed = false;
  const profiles = store.profiles.map((p) => {
    if (p.provider !== 'gemini') return p;
    let next: AiProfile | null = null;
    for (const { field, target } of PROFILE_MODEL_FIELDS) {
      const value = p[field];
      if (!isStaleModelId(value)) continue;
      next = next ?? { ...p };
      next[field] = AI_MODELS[target];
    }
    if (next) changed = true;
    return next ?? p;
  });
  return changed ? { ...store, profiles } : store;
}

/**
 * Applies `migrateProfileModels` to the stored profiles and persists the result. Idempotent: once
 * an id has been rewritten it is no longer stale, so this runs exactly once per stale id per install.
 */
export function ensureProfileModelsMigrated(): boolean {
  const store = load();
  const next = migrateProfileModels(store);
  if (next === store) return false;
  persist(next);
  return true;
}

// ---------------------------------------------------------------------------
// Persistence + subscription
// ---------------------------------------------------------------------------

let cache: AiProfileStore | null = null;
const listeners = new Set<() => void>();

function writeStorage(next: AiProfileStore): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(next));
  } catch {
    // Storage unavailable — keep the in-memory copy for this session.
  }
}

function load(): AiProfileStore {
  if (cache) return cache;
  let store = EMPTY_STORE;
  try {
    store = safeParse(typeof localStorage === 'undefined' ? null : localStorage.getItem(STORE_KEY));
  } catch {
    store = EMPTY_STORE;
  }
  // v6: profiles saved by an earlier release carry replaced model ids — rewrite them on the way in
  // and persist at once, so every existing install is fixed on its first launch after the update.
  const migrated = migrateProfileModels(store);
  if (migrated !== store) {
    store = migrated;
    writeStorage(store);
  }
  // v10: the built-in keys are applied on the very FIRST read of the store, not only from the
  // React effect that runs after the first render. Until that effect ran, a request made during
  // app start (a reminder line, a restored chat, the health chip) saw "no key". The same compare
  // also brings a key added by an app update to installs whose migration effect already ran.
  const withPresets = applyBuiltInPresets(store);
  if (withPresets !== store) {
    store = withPresets;
    writeStorage(store);
  }
  cache = store;
  return store;
}

function persist(next: AiProfileStore): void {
  cache = next;
  writeStorage(next);
  listeners.forEach((l) => l());
  // v9: the AI health chip (Home, sidebar, coach) re-reads the cooldowns after every recorded call.
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') window.dispatchEvent(new Event('core-ai-usage'));
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** React access to the profile list and usage counters. */
export function useAiProfiles(): AiProfileStore {
  return useSyncExternalStore(subscribe, load, load);
}

/**
 * v5: makes sure the app has a working AI key on first launch. Adds the built-in Gemini profile when
 * the user has no keyed profile of their own. Never re-adds it once the user removed it.
 * v5.4: a voice-only profile (Speechify) does not count as "a key of their own" — chat needs a chat profile.
 * v10: the same rule already runs on the first store read (`load`), so this normally finds nothing
 * to do; it stays the explicit entry point for the store effect and "Restore built-in keys".
 */
export function ensurePresetProfile(): boolean {
  const store = load();
  const next = applyGeminiPresets(store, PRESET_GEMINI_KEYS, presetGeminiSignature());
  if (next === store) return false;
  persist(next);
  return next.profiles.length > store.profiles.length;
}

/**
 * Pure: the store with the built-in Gemini keys applied. The same key set is never applied twice
 * (the signature is remembered); a key the user removed by hand is never added back; a rotated
 * key set applies again. Returns the SAME object when nothing needed changing.
 */
export function applyGeminiPresets(store: AiProfileStore, keys: string[], sig: string): AiProfileStore {
  if (!keys.length) {
    if (store.presetApplied && store.geminiPresetSig === '') return store;
    return { ...store, presetApplied: true, geminiPresetSig: '' };
  }
  if (store.geminiPresetSig === sig) return store;
  const profiles = [...store.profiles];
  const removed = new Set(store.geminiPresetRemoved || []);
  const ownChat = profiles.some((p) => p.enabled && p.apiKey.trim() && p.caps.includes('chat') && !String(p.label).includes('built-in'));
  keys.forEach((key, i) => {
    if (removed.has(key.slice(-6))) return;
    if (profiles.some((p) => p.apiKey === key)) return;
    const preset = createProfileFromPreset('gemini', key);
    preset.label = keys.length > 1 ? `Gemini (built-in key ${i + 1})` : 'Gemini (built-in key)';
    // The user's own key stays first; the built-in ones are the safety net behind it.
    preset.priority = (ownChat ? 5 : 0) + i;
    preset.notes = i === 0
      ? 'Works out of the box. Add your own free Google AI Studio key in Settings -> AI Providers for your own quota.'
      : 'A second built-in key with its own free daily quota - the coach moves to it automatically when the first key is rate limited.';
    profiles.push(preset);
  });
  return { ...store, profiles, presetApplied: true, geminiPresetSig: sig };
}

/** Pure: the store with every built-in key set (Gemini chat keys, Speechify voice keys) applied. */
export function applyBuiltInPresets(store: AiProfileStore): AiProfileStore {
  return applyTtsPresets(applyGeminiPresets(store, PRESET_GEMINI_KEYS, presetGeminiSignature()), PRESET_SPEECHIFY_KEYS, presetSpeechifySignature());
}

/** Labels of the built-in voice profiles (so the UI can mark them as "built-in"). */
export const BUILT_IN_VOICE_LABEL = 'Speechify voice (built-in';

/**
 * v5.4: adds the built-in Speechify voice profiles (one per built-in key) once. Voice-only profiles
 * (`caps: ['tts']`), priority 0 so the router always tries the real coach voice before Gemini TTS.
 * The same key set is never re-added after the user removed a profile; a rotated key set applies again.
 */
export function ensureTtsPresets(): boolean {
  const store = load();
  const next = applyTtsPresets(store, PRESET_SPEECHIFY_KEYS, presetSpeechifySignature());
  if (next === store) return false;
  persist(next);
  return next.profiles.length > store.profiles.length;
}

/** Pure: the store with the built-in Speechify voice profiles applied (see `ensureTtsPresets`). */
export function applyTtsPresets(store: AiProfileStore, keys: string[], sig: string): AiProfileStore {
  if (!keys.length) {
    if (store.ttsPresetSig === '') return store;
    return { ...store, ttsPresetSig: '' };
  }
  if (store.ttsPresetSig === sig) return store;
  const profiles = [...store.profiles];
  const existing = profiles.filter((p) => p.provider === 'speechify');
  keys.forEach((key, i) => {
    if (existing.some((p) => p.apiKey === key)) return;
    const profile = createProfileFromPreset('speechify', key);
    profile.label = keys.length > 1 ? `${BUILT_IN_VOICE_LABEL} ${i + 1})` : `${BUILT_IN_VOICE_LABEL})`;
    profile.notes = i === 0
      ? 'The coach voice. Free monthly characters renew every month; the second built-in key takes over when this one is used up.'
      : 'Second built-in voice key — its own monthly free quota, used when the first is rate or quota limited.';
    profiles.push(profile);
  });
  return { ...store, profiles, ttsPresetSig: sig };
}

/**
 * v10: True when an enabled profile holds a key for `cap` — cooldowns do NOT count. Use this for
 * "is the AI set up?" gates: `hasAnyProvider` also answers "no" while every key rests for one
 * minute after a rate limit, which made features give up during a normal, short pause.
 */
export function hasKeyedProvider(cap: AiCapability = 'chat'): boolean {
  return load().profiles.some((p) => p.enabled && Boolean(p.apiKey) && p.caps.includes(cap));
}

/** True when at least one keyed voice profile is ready to speak right now. */
export function hasVoiceProvider(): boolean {
  return rankProfiles(load().profiles, load().usage, 'tts').length > 0;
}

export function getAiProfiles(): AiProfile[] {
  return load().profiles;
}

export function getAiUsage(): Record<string, AiProfileUsage> {
  return load().usage;
}

export function setAiProfiles(profiles: AiProfile[]): void {
  persist({ ...load(), profiles: profiles.map(normalizeProfile) });
}

export function addAiProfile(profile: Omit<AiProfile, 'id'>): AiProfile {
  const next = normalizeProfile({ ...profile, id: createProfileId(profile.provider) } as AiProfile);
  setAiProfiles([...load().profiles, next]);
  return next;
}

export function updateAiProfile(id: string, patch: Partial<AiProfile>): void {
  setAiProfiles(load().profiles.map((p) => (p.id === id ? normalizeProfile({ ...p, ...patch }) : p)));
}

export function removeAiProfile(id: string): void {
  const { usage, ...rest } = load();
  delete usage[id];
  const removed = rest.profiles.find((p) => p.id === id);
  // v9: a built-in Gemini key the user removed on purpose is never added back.
  const isPreset = Boolean(removed && PRESET_GEMINI_KEYS.includes(removed.apiKey));
  persist({
    ...rest,
    usage,
    profiles: rest.profiles.filter((p) => p.id !== id),
    ...(isPreset && removed ? { geminiPresetRemoved: [...new Set([...(rest.geminiPresetRemoved || []), removed.apiKey.slice(-6)])] } : {}),
  });
}

/** v9: forgets every "removed by hand" mark, so the built-in keys come back (Settings -> Restore built-in keys). */
export function restorePresetProfiles(): boolean {
  const store = load();
  persist({ ...store, geminiPresetRemoved: [], geminiPresetSig: '' });
  return ensurePresetProfile();
}

/** v9: lifts every cooldown at once (the "Try again now" button). */
export function clearAllAiCooldowns(): void {
  const store = load();
  const usage: Record<string, AiProfileUsage> = {};
  for (const [id, u] of Object.entries(store.usage)) usage[id] = { ...u, cooldownUntil: undefined, cooldownStartedAt: undefined, cooldownDaily: undefined, lastError: undefined };
  persist({ ...store, usage });
}

/**
 * v9: reads Google's own hint out of a Gemini rate-limit message - how long to wait, and whether
 * the DAY quota (not the minute window) is used up. Without a hint the per-minute window is assumed.
 */
export function parseGeminiRetry(message: string): { retryMs: number | null; daily: boolean } {
  const m = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)([smh])"/i.exec(message) || /retry(?:ing|\s+after)?\s+in\s+(\d+(?:\.\d+)?)\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|h)\b/i.exec(message);
  let retryMs: number | null = null;
  if (m) {
    const n = Number(m[1]);
    const unit = m[2].toLowerCase();
    const mult = unit.startsWith('h') ? 3600_000 : unit.startsWith('m') ? 60_000 : 1000;
    retryMs = Math.round(n * mult);
  }
  const daily = /per[-_ ]?day|PerDay|daily|request limit per day|current quota|reset at/i.test(message) || (retryMs !== null && retryMs >= 3600_000);
  return { retryMs, daily };
}

export function moveAiProfile(id: string, direction: -1 | 1): void {
  const profiles = [...load().profiles];
  const idx = profiles.findIndex((p) => p.id === id);
  const target = idx + direction;
  if (idx === -1 || target < 0 || target >= profiles.length) return;
  [profiles[idx], profiles[target]] = [profiles[target], profiles[idx]];
  setAiProfiles(profiles);
}

export function getAiProfile(id: string | undefined | null): AiProfile | null {
  if (!id) return null;
  return load().profiles.find((p) => p.id === id) || null;
}

/**
 * Copies the v1 single Gemini key into a Gemini profile once. Returns true when a migration
 * happened (the caller may then clear the legacy field).
 */
export function migrateLegacyGeminiKey(key: string | undefined): boolean {
  const store = load();
  if (store.migrated) return false;
  const clean = String(key || '').trim();
  const profiles = [...store.profiles];
  if (clean && !profiles.some((p) => p.provider === 'gemini' && p.apiKey === clean)) {
    profiles.unshift(createProfileFromPreset('gemini', clean));
  }
  persist({ ...store, profiles, migrated: true });
  return clean.length > 0;
}

// ---------------------------------------------------------------------------
// Usage accounting
// ---------------------------------------------------------------------------

function rollUsage(u: AiProfileUsage | undefined, today: string): AiProfileUsage {
  const base: AiProfileUsage = u && typeof u === 'object' ? { ...u } : { requests: 0, errors: 0, inputTokens: 0, outputTokens: 0 };
  if (base.day !== today) {
    base.day = today;
    base.todayTokens = 0;
    base.todayRequests = 0;
  }
  return base;
}

export interface TokenCount {
  input: number;
  output: number;
  /** v5.6: characters a Speechify voice key billed for this call (counted per month). */
  voiceChars?: number;
}

/** YYYY-MM of the user's calendar month — the unit the voice pools renew on (the provider's own renewal day is not published). `now` is the location wall clock. */
export function monthKey(now: Date = wall()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

/** Characters a voice key billed in the current calendar month (0 when none or when the month rolled). `now` is the location wall clock. */
export function voiceCharsThisMonth(u: AiProfileUsage | undefined, now: Date = wall()): number {
  if (!u || u.voiceMonth !== monthKey(now)) return 0;
  return Math.max(0, u.voiceChars || 0);
}

export function recordAiSuccess(id: string, tokens: TokenCount): void {
  const today = toDateKey();
  const store = load();
  const u = rollUsage(store.usage[id], today);
  u.requests += 1;
  u.todayRequests = (u.todayRequests || 0) + 1;
  u.inputTokens += Math.max(0, tokens.input || 0);
  u.outputTokens += Math.max(0, tokens.output || 0);
  u.todayTokens = (u.todayTokens || 0) + Math.max(0, tokens.input || 0) + Math.max(0, tokens.output || 0);
  // v5.6: a voice key's monthly character pool (Speechify bills per character)
  if (tokens.voiceChars) {
    if (u.voiceMonth !== monthKey()) {
      u.voiceMonth = monthKey();
      u.voiceChars = 0;
    }
    u.voiceChars = (u.voiceChars || 0) + Math.max(0, tokens.voiceChars);
  }
  u.lastUsedAt = clockNow().toISOString();
  u.cooldownUntil = undefined;
  persist({ ...store, usage: { ...store.usage, [id]: u } });
  addDailyUsage(today, tokens);
}

export function recordAiFailure(id: string, code: string, message: string, cooldownMs: number, daily = false): void {
  const store = load();
  const u = rollUsage(store.usage[id], toDateKey());
  u.errors += 1;
  u.lastError = `${code}: ${message}`.slice(0, 240);
  u.lastErrorAt = clockNow().toISOString();
  if (cooldownMs > 0) {
    const startedAt = realNowMs();
    u.cooldownUntil = startedAt + cooldownMs;
    u.cooldownStartedAt = startedAt;
    u.cooldownDaily = daily;
  }
  persist({ ...store, usage: { ...store.usage, [id]: u } });
}

export function clearAiCooldown(id: string): void {
  const store = load();
  const u = store.usage[id];
  if (!u) return;
  persist({ ...store, usage: { ...store.usage, [id]: { ...u, cooldownUntil: undefined, cooldownStartedAt: undefined, cooldownDaily: undefined, lastError: undefined } } });
}

/** v5.6: how long an exhausted Speechify key is skipped (retried at most four times a day). */
export const SPEECHIFY_MONTH_COOLDOWN_MS = 6 * 60 * 60 * 1000;

export interface VoicePoolEntry {
  id: string;
  label: string;
  chars: number;
  /** Free characters of the month (only known for the built-in keys; undefined for a user's own key). */
  freeChars?: number;
  cooling: boolean;
  builtIn: boolean;
}

/** v5.6: what the voice keys billed this month — the "voice pool" meter in Settings. `now` is a REAL instant (cooldowns are real time). */
export function voicePool(now: Date = clockNow()): VoicePoolEntry[] {
  const store = load();
  const presets = PRESET_SPEECHIFY_KEYS;
  const wallNow = wallOf(now);
  return store.profiles
    .filter((p) => p.provider === 'speechify' && p.apiKey)
    .map((p) => {
      const u = store.usage[p.id];
      const builtIn = presets.includes(p.apiKey);
      return { id: p.id, label: p.label, chars: voiceCharsThisMonth(u, wallNow), freeChars: builtIn ? SPEECHIFY_FREE_MONTH_CHARS : undefined, cooling: Boolean(u?.cooldownUntil && u.cooldownUntil > now.getTime()), builtIn };
    });
}

export function resetAiUsage(): void {
  const store = load();
  const usage: Record<string, AiProfileUsage> = {};
  store.profiles.forEach((p) => {
    usage[p.id] = { requests: 0, errors: 0, inputTokens: 0, outputTokens: 0, day: toDateKey() };
  });
  try {
    localStorage.removeItem(DAILY_KEY);
  } catch {
    // Ignore
  }
  persist({ ...store, usage });
}

function readDaily(): AiDailyUsage[] {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(DAILY_KEY);
    const parsed = raw ? (JSON.parse(raw) as AiDailyUsage[]) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function addDailyUsage(date: string, tokens: TokenCount): void {
  try {
    const list = readDaily();
    const existing = list.find((d) => d.date === date);
    const input = Math.max(0, tokens.input || 0);
    const output = Math.max(0, tokens.output || 0);
    if (existing) {
      existing.requests += 1;
      existing.inputTokens += input;
      existing.outputTokens += output;
    } else {
      list.push({ date, requests: 1, inputTokens: input, outputTokens: output });
    }
    const sorted = list.sort((a, b) => b.date.localeCompare(a.date)).slice(0, DAILY_KEEP_DAYS);
    localStorage.setItem(DAILY_KEY, JSON.stringify(sorted));
  } catch {
    // Usage history is informational — ignore storage failures.
  }
}

export function getDailyUsage(): AiDailyUsage[] {
  return readDaily();
}

/** Tokens used today across every profile (input + output). */
export function todayTokens(): number {
  const today = toDateKey();
  const { usage } = load();
  return Object.values(usage).reduce(
    (sum, u) => sum + (u.day === today ? u.todayTokens || 0 : 0),
    0
  );
}

// ---------------------------------------------------------------------------
// Routing (pure — unit-tested)
// ---------------------------------------------------------------------------

export interface RouteOptions {
  /** Background/proactive coaching prefers free tiers and skips paid ones unless nothing else exists. */
  background?: boolean;
  now?: number;
}

/**
 * Ordered list of profiles that may serve `cap` right now: enabled, with a key, with the
 * capability, not in cooldown. Free tiers first for background calls; otherwise by priority.
 */
export function rankProfiles(
  profiles: AiProfile[],
  usage: Record<string, AiProfileUsage>,
  cap: AiCapability,
  options: RouteOptions = {}
): AiProfile[] {
  const now = options.now ?? realNowMs();
  const today = toDateKey(wallOf(new Date(now)));
  const ready = profiles.filter((p) => {
    if (!p.enabled || !p.apiKey) return false;
    if (!p.caps.includes(cap)) return false;
    const u = usage[p.id];
    if (u?.cooldownUntil && u.cooldownUntil > now) return false;
    if (u?.day === today && p.maxTokensPerDay && (u.todayTokens || 0) >= p.maxTokensPerDay) return false;
    return true;
  });
  const tierRank = (p: AiProfile) => (p.tier === 'paid' ? 1 : 0);
  const capRank = (p: AiProfile) => (cap === 'vision' ? 0 : 0); // same model serves chat; keep stable sort
  return ready.sort((a, b) => {
    if (options.background) {
      const t = tierRank(a) - tierRank(b);
      if (t !== 0) return t;
    }
    const pr = a.priority - b.priority;
    if (pr !== 0) return pr;
    // v5.6: with two voice keys of the same priority, start from the one that billed fewer characters
    // this month — both free pools drain evenly and an exhausted key is never tried first.
    if (cap === 'tts' && a.provider === 'speechify' && b.provider === 'speechify') {
      const used = voiceCharsThisMonth(usage[a.id], options.now ? wallOf(new Date(options.now)) : undefined) - voiceCharsThisMonth(usage[b.id], options.now ? wallOf(new Date(options.now)) : undefined);
      if (used !== 0) return used;
    }
    return capRank(a) - capRank(b) || a.label.localeCompare(b.label);
  });
}

/** How long the router skips a profile after a failure of this kind. */
export function cooldownMsFor(code: string, status = 0, provider?: string, retry?: { retryMs: number | null; daily: boolean } | null): number {
  // v10: a malformed answer is the model's fault, not the key's — the key stays in rotation.
  // (A parse error used to bench the key for two minutes, so three odd answers emptied the pool.)
  if (code === 'parse') return 0;
  if (code === 'rate-limit' || status === 429) {
    // v9: Google says how long to wait. The per-minute window (10 requests) clears in about a
    // minute - waiting ten minutes for it is what made the coach say "finished" when it was not.
    if (retry?.daily) return Math.min(retry.retryMs ?? 30 * 60 * 1000, 6 * 60 * 60 * 1000);
    if (retry?.retryMs) return Math.max(60_000, retry.retryMs + 5_000);
    return 90_000;
  }
  if (code === 'bad-key' || status === 401 || status === 403) return 60 * 60 * 1000;
  // v5.6: a voice key whose MONTHLY free characters are used up stays out of the way for hours,
  // not half an hour — every earlier retry cost a failed request and a slow first sentence.
  if (code === 'quota' || status === 402) return provider === 'speechify' ? SPEECHIFY_MONTH_COOLDOWN_MS : 30 * 60 * 1000;
  if (code === 'server' || status >= 500) return 2 * 60 * 1000;
  if (code === 'network' || code === 'offline') return 60 * 1000;
  if (code === 'model') return 30 * 60 * 1000;
  return 0;
}

/** Errors that make the router try the next profile. */
export function isRotatable(code: string): boolean {
  return ['rate-limit', 'bad-key', 'quota', 'server', 'network', 'model', 'cors', 'timeout'].includes(code);
}

export function hasAnyProvider(cap: AiCapability = 'chat'): boolean {
  const { profiles, usage } = load();
  return rankProfiles(profiles, usage, cap).length > 0;
}

/** Number of enabled profiles that hold a key (for the settings status pill). */
export function configuredProfileCount(): number {
  return load().profiles.filter((p) => p.enabled && p.apiKey).length;
}

export function readRouterSettings(settings: Partial<AiRouterSettings> | undefined): Required<AiRouterSettings> {
  return {
    aiAutoRotate: settings?.aiAutoRotate !== false,
    aiDailyTokenBudget: Math.max(10_000, Number(settings?.aiDailyTokenBudget) || 150_000),
    aiSmartTokens: settings?.aiSmartTokens !== false,
  };
}
