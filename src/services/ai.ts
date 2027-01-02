/**
 * Core AI gateway (v2 — multi-provider).
 *
 * Every AI feature goes through `aiRequest()`. The router picks the best **profile** for the
 * capability a path needs (chat / vision / TTS / STT), tries it, and on a quota / bad-key /
 * network failure automatically rotates to the next enabled profile. Tokens are counted per
 * profile and per day so the Settings screen can show real usage, and proactive "background"
 * coaching stops once the daily budget is spent (user-initiated requests always go through).
 *
 * Transports (see aiTransport.ts, loaded lazily on the first AI call):
 *  - `server`   — bundled Express server with GEMINI_API_KEY (Google AI Studio / Cloud Run).
 *  - `direct`   — profiles stored on the device: Gemini (native SDK) or any OpenAI-compatible
 *                 endpoint (Z.AI GLM, BigModel, Groq, OpenRouter, OpenAI, custom). Keys never
 *                 leave the device except to the chosen provider.
 *
 * Errors are thrown as `AiError` with a human-readable message.
 */
import { useEffect, useState } from 'react';
import type { AiCapability, AiProfile, AiRouterSettings } from '../types/core';
import {
  clearAiCooldown,
  cooldownMsFor,
  getAiProfile,
  getAiProfiles,
  getAiUsage,
  hasAnyProvider,
  isRotatable,
  rankProfiles,
  readRouterSettings,
  recordAiFailure,
  recordAiSuccess,
  parseGeminiRetry,
  todayTokens,
  type TokenCount,
} from './aiProfiles';

// ---------------------------------------------------------------------------
// v9: the daily request budget for BACKGROUND features, and the AI status chip
// ---------------------------------------------------------------------------

const BG_KEY = 'core_ai_bg_requests_v1';
/** Google's free tier allows 250 requests a day per key; background coaching may use at most this many of them. */
export const BACKGROUND_REQUESTS_PER_DAY = 60;
/** A per-minute rate limit is over after this long; a user's own request may retry after it. */
const MINUTE_WINDOW_MS = 60_000;

function bgCounter(): { day: string; count: number } {
  try {
    const raw = localStorage.getItem(BG_KEY);
    const parsed = raw ? (JSON.parse(raw) as { day?: string; count?: number }) : null;
    const today = new Date().toISOString().slice(0, 10);
    if (parsed && parsed.day === today && typeof parsed.count === 'number') return { day: today, count: parsed.count };
  } catch {
    // ignore
  }
  return { day: new Date().toISOString().slice(0, 10), count: 0 };
}

export function backgroundRequestsToday(): number {
  return bgCounter().count;
}

function countBackgroundRequest(): void {
  try {
    const c = bgCounter();
    localStorage.setItem(BG_KEY, JSON.stringify({ day: c.day, count: c.count + 1 }));
  } catch {
    // ignore
  }
}

export interface AiHealth {
  /** A chat provider can serve a request right now. */
  ready: boolean;
  /** Short human line for the chip ("AI ready", "Rate limit · retry in 42s"). */
  label: string;
  reason: 'ready' | 'no-key' | 'offline' | 'cooling' | 'budget';
  /** Requests the first chat key made today (Google's free tier: 250 a day). */
  requestsToday: number;
  /** Chat providers currently in cooldown. */
  cooling: Array<{ id: string; label: string; until: number; secondsLeft: number; code: string }>;
  /** Background requests used today out of the budget. */
  backgroundUsed: number;
  backgroundBudget: number;
  /** Number of built-in / own chat keys. */
  keys: number;
}

/** v9: what the AI chip on Home and the Coach page shows. */
export function getAiHealth(now: number = Date.now()): AiHealth {
  const profiles = getAiProfiles();
  const usage = getAiUsage();
  const chat = profiles.filter((p) => p.enabled && p.apiKey && p.caps.includes('chat'));
  const cooling = chat
    .filter((p) => (usage[p.id]?.cooldownUntil || 0) > now)
    .map((p) => ({ id: p.id, label: p.label, until: usage[p.id].cooldownUntil || 0, secondsLeft: Math.max(0, Math.ceil(((usage[p.id].cooldownUntil || 0) - now) / 1000)), code: (usage[p.id].lastError || '').split(':')[0] || 'rate-limit' }))
    .sort((a, b) => a.until - b.until);
  const today = new Date(now).toISOString().slice(0, 10);
  const requestsToday = chat.reduce((sum, p) => (usage[p.id]?.day === today ? sum + (usage[p.id].todayRequests || 0) : sum), 0);
  const backgroundUsed = backgroundRequestsToday();
  const base = { requestsToday, cooling, backgroundUsed, backgroundBudget: BACKGROUND_REQUESTS_PER_DAY, keys: chat.length };
  if (isOffline()) return { ...base, ready: false, reason: 'offline', label: 'Offline' };
  if (!chat.length) return { ...base, ready: false, reason: 'no-key', label: 'No AI key' };
  // A per-minute cooldown that started over a minute ago does not block a user's own request.
  const blocking = cooling.filter((c) => !(c.code === 'rate-limit' && c.secondsLeft <= 0));
  const shortOnly = cooling.length > 0 && cooling.every((c) => c.code === 'rate-limit');
  if (!blocking.length && cooling.length) return { ...base, ready: true, reason: 'ready', label: 'AI ready' };
  if (shortOnly) {
    const s = cooling[0].secondsLeft;
    return { ...base, ready: false, reason: 'cooling', label: s > 0 ? `Rate limit · retry in ${s < 60 ? `${s}s` : `${Math.ceil(s / 60)} min`}` : 'AI ready' };
  }
  if (cooling.length) {
    const s = cooling[0].secondsLeft;
    return { ...base, ready: false, reason: 'cooling', label: `Key resting · ${Math.ceil(s / 60)} min` };
  }
  return { ...base, ready: true, reason: 'ready', label: 'AI ready' };
}

import { AiError, fetchWithTimeout, isOffline, NO_KEY_MESSAGE, type AiErrorCode, type AiRoute, type Json } from './aiCore';
import { isTransientError, withRetry } from '../utils/retry';

export { AiError, NO_KEY_MESSAGE };
export type { AiErrorCode, AiRoute };

export interface AiRequestOptions {
  /** Proactive / background coaching: prefers free tiers and is skipped over the daily budget. */
  background?: boolean;
  /** Force one profile (Settings → "Test" button). */
  profileId?: string;
  /** Called for each provider attempt (Settings → live test log). */
  onAttempt?: (label: string) => void;
  /** v5.5 stream-to-speak: receives the partial reply text as it streams (when the provider streams). */
  onDelta?: (partial: string) => void;
}

/**
 * v6: the route cache is `{ route, at }` (v1 stored the bare route). A cached `'direct'` is only
 * trusted for `DIRECT_ROUTE_REPROBE_MS` — the server may simply have been down — so a host that
 * does have a server is probed again instead of staying on direct mode forever.
 */
const ROUTE_CACHE_KEY = 'core_ai_route_v2';
const LEGACY_ROUTE_CACHE_KEY = 'core_ai_route_v1';
const DIRECT_ROUTE_REPROBE_MS = 10 * 60 * 1000;
const STORE_KEY = 'core_self_improvement_v1';
const DEFAULT_TIMEOUT_MS = 45000;

// ---------------------------------------------------------------------------
// Environment + persisted settings helpers
// ---------------------------------------------------------------------------

let cachedNative: boolean | null = null;

export function isNativeApp(): boolean {
  if (cachedNative !== null) return cachedNative;
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  const byBridge = Boolean(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
  // Capacitor's injected bridge is authoritative; fall back to the Android WebView UA signature.
  const byUa = typeof navigator !== 'undefined' && /; wv\)|Capacitor\/|cordova/i.test(navigator.userAgent);
  cachedNative = byBridge || byUa;
  return cachedNative;
}

interface PersistedSettings {
  geminiApiKey?: string;
  talkativeCoach?: boolean;
  aiAutoRotate?: boolean;
  aiDailyTokenBudget?: number;
  aiSmartTokens?: boolean;
  name?: string;
  placeMode?: string;
}

let settingsCache: { raw: string; settings: Partial<PersistedSettings> } | null = null;

/** Reads a few settings straight from persisted storage (no React needed). */
function readSettings(): Partial<PersistedSettings> {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return {};
    if (settingsCache && settingsCache.raw === raw) return settingsCache.settings;
    const parsed = JSON.parse(raw) as { settings?: PersistedSettings };
    settingsCache = { raw, settings: parsed?.settings || {} };
    return settingsCache.settings;
  } catch {
    return {};
  }
}

/** Returns the API key of the best Gemini profile (live voice still uses the Gemini Live API). */
export function getGeminiKey(): string {
  const gemini = getAiProfiles().find((p) => p.provider === 'gemini' && p.apiKey);
  return gemini?.apiKey || '';
}

export function hasGeminiKey(): boolean {
  return getGeminiKey().length > 0;
}

// ---------------------------------------------------------------------------
// Server AI status (v6) — does THIS host run the bundled Express server with a key?
// ---------------------------------------------------------------------------

export interface ServerAiStatus {
  /** False until the first health probe finished (or on native, where there is no server to ask). */
  checked: boolean;
  aiConfigured: boolean;
  speechifyConfigured: boolean;
  ttsAvailable: boolean;
  sttAvailable: boolean;
  liveAvailable: boolean;
}

export type ServerAiStatusKey = Exclude<keyof ServerAiStatus, 'checked'>;

/** How long a health answer is reused across mounts. */
export const SERVER_AI_STATUS_TTL_MS = 60_000;
/** A probe that got no HTTP answer at all (offline, DNS) is believed for far less time. */
const SERVER_AI_STATUS_ERROR_TTL_MS = 5_000;
const SERVER_AI_STATUS_KEYS: ServerAiStatusKey[] = ['aiConfigured', 'speechifyConfigured', 'ttsAvailable', 'sttAvailable', 'liveAvailable'];

function allFalseStatus(checked: boolean): ServerAiStatus {
  return { checked, aiConfigured: false, speechifyConfigured: false, ttsAvailable: false, sttAvailable: false, liveAvailable: false };
}

/** Native apps never have a server — "checked, nothing there" is the final answer. */
const SERVER_AI_STATUS_NATIVE: ServerAiStatus = allFalseStatus(true);

/** Normalises a `/api/health` body. Anything missing or non-boolean is false; `ttsAvailable` etc. fall back to `aiConfigured` for servers that predate the fields. */
export function parseServerAiStatus(payload: unknown): ServerAiStatus {
  const p = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  const flag = (v: unknown) => v === true || v === 1 || v === 'true';
  const aiConfigured = flag(p.aiConfigured);
  const speechifyConfigured = flag(p.speechifyConfigured);
  return {
    checked: true,
    aiConfigured,
    speechifyConfigured,
    ttsAvailable: flag(p.ttsAvailable) || aiConfigured || speechifyConfigured,
    sttAvailable: flag(p.sttAvailable) || aiConfigured,
    liveAvailable: flag(p.liveAvailable) || aiConfigured,
  };
}

interface CachedServerAiStatus {
  data: ServerAiStatus;
  at: number;
  ttl: number;
}

let serverAiStatusCache: CachedServerAiStatus | null = null;
let serverAiStatusInflight: Promise<ServerAiStatus> | null = null;

/** The last known server status (synchronous, cache only). `checked: false` means "not probed yet". */
export function serverAiAvailable(): ServerAiStatus {
  if (isNativeApp()) return SERVER_AI_STATUS_NATIVE;
  const c = serverAiStatusCache;
  if (!c || Date.now() - c.at > c.ttl) return allFalseStatus(false);
  return c.data;
}

/** Forgets the cached health answer (after a route reset, so the next read probes again). */
export function resetServerAiStatus(): void {
  serverAiStatusCache = null;
}

/**
 * GET /api/health (8 s timeout). A static host answers 404 or an HTML page — that is a definite
 * "no server here", not an error. Successful answers are shared for `SERVER_AI_STATUS_TTL_MS`;
 * concurrent callers share one request.
 */
export async function refreshServerAiStatus(opts: { force?: boolean } = {}): Promise<ServerAiStatus> {
  if (isNativeApp()) return SERVER_AI_STATUS_NATIVE;
  const cached = serverAiStatusCache;
  if (!opts.force && cached && Date.now() - cached.at <= cached.ttl) return cached.data;
  if (serverAiStatusInflight) return serverAiStatusInflight;
  serverAiStatusInflight = (async () => {
    let data: ServerAiStatus;
    let ttl = SERVER_AI_STATUS_TTL_MS;
    try {
      const res = await fetchWithTimeout('/api/health', { method: 'GET', headers: { Accept: 'application/json' } }, 8000);
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('json')) {
        // A JSON answer is definitive, whatever the status says.
        data = parseServerAiStatus(res.ok ? await res.json() : null);
      } else {
        // HTML (SPA fallback) or any other body: no API behind this origin.
        try {
          await res.text();
        } catch {
          // Ignore unreadable bodies
        }
        data = allFalseStatus(true);
      }
    } catch {
      // No HTTP answer at all (offline, DNS, timeout) — remember "nothing" only briefly.
      data = allFalseStatus(true);
      ttl = SERVER_AI_STATUS_ERROR_TTL_MS;
    }
    serverAiStatusCache = { data, at: Date.now(), ttl };
    return data;
  })().finally(() => {
    serverAiStatusInflight = null;
  });
  return serverAiStatusInflight;
}

/**
 * React access to the server AI status: starts from the shared cache, probes `/api/health` once on
 * mount when the cache is stale. Native apps never fetch.
 */
export function useServerAiStatus(): ServerAiStatus {
  const [status, setStatus] = useState<ServerAiStatus>(serverAiAvailable);
  useEffect(() => {
    if (isNativeApp()) return;
    let alive = true;
    void refreshServerAiStatus().then(
      (next) => {
        if (alive) setStatus(next);
      },
      () => {
        // refreshServerAiStatus never rejects — kept for safety
      }
    );
    return () => {
      alive = false;
    };
  }, []);
  return status;
}

/** Kicks off a background probe when nothing is known yet, so the next synchronous read is informed. */
function warmServerAiStatus(): void {
  if (isNativeApp()) return;
  const c = serverAiStatusCache;
  if (c && Date.now() - c.at <= c.ttl) return;
  void refreshServerAiStatus().catch(() => undefined);
}

/**
 * True when the app can chat right now: an enabled chat profile with a key on this device, OR a
 * bundled server with a Gemini key. Synchronous — reads the last health answer; the first call on a
 * web host starts a background probe so the answer is complete from the next call on.
 */
export function hasAnyChatAvailable(): boolean {
  const status = serverAiAvailable();
  if (!status.checked) warmServerAiStatus();
  return status.aiConfigured || hasAnyProvider('chat');
}

/**
 * True when the Live voice coach can run: a Gemini key on this device, OR a bundled server whose
 * health reports `liveAvailable` (the relay then holds the key). Synchronous by design.
 */
export function hasGeminiLive(): boolean {
  const status = serverAiAvailable();
  if (!status.checked) warmServerAiStatus();
  return status.liveAvailable || getAiProfiles().some((p) => p.provider === 'gemini' && Boolean(p.apiKey));
}

// ---------------------------------------------------------------------------
// Route detection
// ---------------------------------------------------------------------------

interface CachedRoute {
  route: AiRoute;
  at: number;
}

function getCachedRoute(): AiRoute | null {
  try {
    const raw = localStorage.getItem(ROUTE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedRoute>;
    if (parsed.route !== 'server' && parsed.route !== 'direct') return null;
    // A cached "no server here" expires: the server may come back (deploy, network).
    if (parsed.route === 'direct' && Date.now() - (Number(parsed.at) || 0) > DIRECT_ROUTE_REPROBE_MS) return null;
    return parsed.route;
  } catch {
    return null;
  }
}

function cacheRoute(route: AiRoute): void {
  try {
    localStorage.setItem(ROUTE_CACHE_KEY, JSON.stringify({ route, at: Date.now() } satisfies CachedRoute));
    // v1 cached a bare route forever — make sure it never comes back.
    localStorage.removeItem(LEGACY_ROUTE_CACHE_KEY);
  } catch {
    // Storage unavailable — route detection simply runs again next time.
  }
}

/** Call after the user adds/removes profiles so the route is re-evaluated. */
export function resetAiRouteCache(): void {
  settingsCache = null;
  try {
    localStorage.removeItem(ROUTE_CACHE_KEY);
    localStorage.removeItem(LEGACY_ROUTE_CACHE_KEY);
  } catch {
    // Ignore
  }
}

/**
 * v6: forces the next AI call to probe the server again instead of trusting a cached `'direct'`
 * (a static host answered "no server" up to ten minutes ago). Also drops the stale health answer.
 */
export function recheckServerRoute(): void {
  resetAiRouteCache();
  resetServerAiStatus();
}

/** Resolves which transport the next call should try first. */
export function resolveAiRoute(): AiRoute {
  if (isNativeApp()) return 'direct';
  const cached = getCachedRoute();
  if (cached) return cached;
  return 'server';
}

/** Snapshot for the Settings screen. */
export function getAiStatus(): {
  route: AiRoute;
  hasKey: boolean;
  native: boolean;
  profiles: number;
  ready: boolean;
} {
  const configured = getAiProfiles().filter((p) => p.enabled && p.apiKey).length;
  return {
    route: resolveAiRoute(),
    hasKey: configured > 0,
    native: isNativeApp(),
    profiles: configured,
    ready: hasAnyChatAvailable(),
  };
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Server transport (legacy Express relay — keeps Google AI Studio deployments working)
// ---------------------------------------------------------------------------

type ServerOutcome<T> = { ok: true; data: T } | { ok: false; fallback: boolean; error: AiError };

/** One server attempt. Never caches the route — that is the caller's decision. */
async function callServerOnce<T>(path: string, body: unknown, timeoutMs: number): Promise<ServerOutcome<T>> {
  const isGet = body === undefined;
  try {
    const res = await fetchWithTimeout(
      path,
      isGet
        ? { method: 'GET', headers: { Accept: 'application/json' } }
        : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) },
      timeoutMs
    );
    if (res.status === 404 || res.status === 405 || res.status === 502 || res.status === 503) {
      let message = '';
      try {
        const json = (await res.json()) as { error?: string };
        message = String(json?.error || '');
      } catch {
        // HTML body — not a JSON API response.
      }
      return { ok: false, fallback: true, error: new AiError(message || 'AI server unavailable.', 'server', res.status) };
    }
    let data: unknown;
    try {
      data = await res.json();
    } catch {
      return { ok: false, fallback: true, error: new AiError('AI server returned an invalid response.', 'parse', 502) };
    }
    if (!res.ok) {
      const message = String((data as { error?: string })?.error || `AI request failed (${res.status}).`);
      const code: AiErrorCode = res.status === 401 || res.status === 403 ? 'bad-key' : res.status === 429 ? 'rate-limit' : 'server';
      return { ok: false, fallback: false, error: new AiError(message, code, res.status) };
    }
    return { ok: true, data: data as T };
  } catch (err) {
    if (isOffline()) {
      return { ok: false, fallback: false, error: new AiError('You are offline. AI features need a connection.', 'offline') };
    }
    const aborted = err instanceof DOMException && err.name === 'AbortError';
    return {
      ok: false,
      fallback: !aborted,
      error: new AiError(
        aborted ? 'AI server took too long.' : 'Could not reach the AI server.',
        aborted ? 'timeout' : 'network'
      ),
    };
  }
}

/** Marks an attempt worth repeating: the connection dropped or the server hiccuped (500/502) — never a timeout, a 404/405/503 ("no server / not configured") or an auth/quota answer. */
function isTransientServerOutcome<T>(outcome: ServerOutcome<T>): outcome is { ok: false; fallback: boolean; error: AiError } {
  if (outcome.ok || !outcome.fallback) return false;
  const { code, status } = outcome.error;
  return code === 'network' || status === 500 || status === 502;
}

/**
 * Calls the bundled server. v6: a transient failure (network blip, 500/502) gets ONE retry with a
 * short backoff before the request falls back to direct mode.
 */
async function callServer<T>(path: string, body: unknown, timeoutMs: number): Promise<ServerOutcome<T>> {
  try {
    const outcome = await withRetry(
      async (): Promise<ServerOutcome<T>> => {
        const attempt = await callServerOnce<T>(path, body, timeoutMs);
        if (isTransientServerOutcome(attempt) && !isOffline()) throw attempt.error;
        return attempt;
      },
      { retries: 1, baseMs: 400, shouldRetry: isTransientError }
    );
    if (outcome.ok) cacheRoute('server');
    return outcome;
  } catch (err) {
    // The retried attempt failed too — report it as the original kind of outcome.
    if (err instanceof AiError) {
      const fallback = err.code === 'network' || err.status === 500 || err.status === 502;
      return { ok: false, fallback, error: err };
    }
    return { ok: false, fallback: true, error: new AiError('Could not reach the AI server.', 'network') };
  }
}

// ---------------------------------------------------------------------------
// Capability routing
// ---------------------------------------------------------------------------

/** Capability a request needs. A photo in the agent chat needs a vision-capable profile. */
export function capabilityFor(path: string, body?: Json): AiCapability {
  if (path === '/api/voice/speak') return 'tts';
  if (path === '/api/voice/transcribe') return 'stt';
  if (path === '/api/nutrition/analyze' || path === '/api/proof/verify') return 'vision';
  if (path === '/api/agent' && body && typeof body.imageBase64 === 'string' && body.imageBase64) return 'vision';
  return 'chat';
}

// v6: every `/api/*` path goes through the server first — the Express server implements the
// v2/v3 JSON endpoints too (see server.ts runServerJson), so there is no "device-only" list any more.

let transportPromise: Promise<typeof import('./aiTransport')> | null = null;
function loadTransport(): Promise<typeof import('./aiTransport')> {
  if (!transportPromise) transportPromise = import('./aiTransport');
  return transportPromise;
}

async function callDirect<T>(path: string, body: Json, opts: AiRequestOptions): Promise<T> {
  const settings = readRouterSettings(readSettings());
  const { handleDirect } = await loadTransport();
  const profiles = getAiProfiles();
  const usage = getAiUsage();
  const cap = capabilityFor(path, body);
  const background = Boolean(opts.background);
  let candidates = opts.profileId ? profiles.filter((p) => p.id === opts.profileId) : rankProfiles(profiles, usage, cap, { background });
  // v9: a USER's own request may retry a key whose per-minute rate limit started over a minute ago -
  // the window has passed, and "cooling down" used to hide a key that would have worked.
  if (!opts.profileId && !background) {
    const now = Date.now();
    const relaxed = profiles.filter((p) => {
      if (!p.enabled || !p.apiKey || !p.caps.includes(cap) || candidates.includes(p)) return false;
      const u = usage[p.id];
      if (!u?.cooldownUntil || u.cooldownUntil <= now) return false;
      const code = (u.lastError || '').split(':')[0];
      return code === 'rate-limit' && now - (u.cooldownStartedAt || 0) >= MINUTE_WINDOW_MS && !u.cooldownDaily;
    });
    if (relaxed.length) candidates = [...candidates, ...relaxed];
  }
  if (path === '/api/news') candidates = candidates.filter((p) => p.provider === 'gemini');
  if (opts.profileId && candidates[0]) {
    // A forced test must run even while the profile is cooling down.
    clearAiCooldown(candidates[0].id);
    candidates[0] = { ...candidates[0], enabled: true };
  }
  if (candidates.length === 0) {
    const cooling = profiles.filter((p) => p.enabled && p.apiKey && p.caps.includes(cap) && (usage[p.id]?.cooldownUntil || 0) > Date.now());
    if (cooling.length) {
      throw new AiError(
        `Every ${cap === 'chat' ? 'AI provider' : cap.toUpperCase() + ' provider'} is cooling down after a quota or network error. Next free in ${Math.ceil((Math.min(...cooling.map((p) => usage[p.id].cooldownUntil || 0)) - Date.now()) / 60000)} min. Add another free API key in Settings → AI Providers to keep the coach alive.`,
        'rate-limit',
        429
      );
    }
    throw new AiError(cap === 'tts' ? 'No AI voice provider is connected. Add a profile with TTS (Gemini or Groq) in Settings → AI Providers.' : NO_KEY_MESSAGE, 'no-key', 503);
  }
  if (background && todayTokens() >= settings.aiDailyTokenBudget) {
    throw new AiError('Today\'s AI token budget is spent — background coaching pauses until tomorrow. User requests still work.', 'budget', 402);
  }
  // v9: Google limits REQUESTS a day, not tokens. Background coaching gets its own, smaller share so
  // it can never use up the free daily requests the user needs for the coach, scripts and photos.
  if (background && backgroundRequestsToday() >= BACKGROUND_REQUESTS_PER_DAY) {
    throw new AiError('Background coaching used its share of today\'s AI requests — your own requests still work.', 'budget', 402);
  }
  if (background) countBackgroundRequest();
  if (!settings.aiAutoRotate || opts.profileId) candidates = candidates.slice(0, 1);

  let lastError: AiError | null = null;
  for (const profile of candidates) {
    opts.onAttempt?.(profile.label);
    try {
      const result = await handleDirect(path, body, profile, settings.aiSmartTokens, readSettings(), { onDelta: opts.onDelta });
      recordAiSuccess(profile.id, (result as { tokens?: TokenCount } | undefined)?.tokens || { input: 0, output: 0 });
      if (profile.provider === 'gemini' && cap === 'chat') clearAiCooldown(profile.id);
      const { tokens: _tokens, ...clean } = (result ?? {}) as Record<string, unknown>;
      return clean as T;
    } catch (err) {
      const e =
        err instanceof AiError
          ? err
          : new AiError(err instanceof Error ? err.message : 'Unexpected AI error.', 'server');
      e.profileId = profile.id;
      const retry = e.code === 'rate-limit' ? { retryMs: e.retryMs ?? null, daily: Boolean(e.daily) } : null;
      recordAiFailure(profile.id, e.code, e.message, cooldownMsFor(e.code, e.status, profile.provider, retry), Boolean(retry?.daily));
      lastError = e;
      if (!isRotatable(e.code)) throw e;
      // Rotatable → try the next provider.
    }
  }
  throw lastError || new AiError(NO_KEY_MESSAGE, 'no-key', 503);
}

// ---------------------------------------------------------------------------
// Weather (no AI key needed — Open-Meteo is free and CORS-enabled)
// ---------------------------------------------------------------------------

function describeWeatherCode(code: number): string {
  if (code === 0) return 'Clear Sky';
  if (code <= 2) return 'Partly Cloudy';
  if (code === 3) return 'Overcast';
  if (code >= 45 && code <= 48) return 'Foggy';
  if (code >= 51 && code <= 57) return 'Light Drizzle';
  if (code >= 61 && code <= 67) return 'Rainy';
  if (code >= 71 && code <= 77) return 'Snow';
  if (code >= 80 && code <= 82) return 'Rain Showers';
  if (code >= 95) return 'Thunderstorm';
  return 'Fair';
}

export interface WeatherPayload {
  tempC: number;
  humidity: number;
  windKmh: number;
  code: number;
  condition: string;
  /** v9: raw Open-Meteo arrays for the hourly / daily forecast (parsed by `parseOpenMeteoForecast`). */
  hourly?: Record<string, unknown>;
  daily?: Record<string, unknown>;
}

const WEATHER_QUERY = 'current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m&hourly=temperature_2m,precipitation_probability,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,uv_index_max,precipitation_probability_max&timezone=auto&forecast_days=2';

export async function fetchWeather(lat: number, lon: number): Promise<WeatherPayload> {
  // Try the bundled server first on the web (it may be caching / proxying), otherwise hit Open-Meteo directly.
  if (resolveAiRoute() === 'server') {
    // v9: an older server without the forecast arrays still answers the "now" part; the client
    // fills the forecast itself in that case.
    const server = await callServer<WeatherPayload>(`/api/weather?lat=${lat}&lon=${lon}`, undefined, 8000);
    if (server.ok && server.data.hourly && server.data.daily) return server.data;
    if (server.ok) {
      const extra = await fetchForecastArrays(lat, lon).catch(() => null);
      if (extra) return { ...server.data, ...extra };
      return server.data;
    }
  }
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&${WEATHER_QUERY}`;
  const res = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, 10000);
  if (!res.ok) throw new AiError('Weather service unavailable.', 'server', 502);
  const payload = (await res.json()) as {
    current?: { temperature_2m?: number; relative_humidity_2m?: number; weather_code?: number; wind_speed_10m?: number };
    hourly?: Record<string, unknown>;
    daily?: Record<string, unknown>;
  };
  const cur = payload.current || {};
  const code = Number(cur.weather_code ?? 0);
  return {
    tempC: Number(cur.temperature_2m ?? 0),
    humidity: Number(cur.relative_humidity_2m ?? 0),
    windKmh: Number(cur.wind_speed_10m ?? 0),
    code,
    condition: describeWeatherCode(code),
    hourly: payload.hourly,
    daily: payload.daily,
  };
}

async function fetchForecastArrays(lat: number, lon: number): Promise<{ hourly: Record<string, unknown>; daily: Record<string, unknown> } | null> {
  const res = await fetchWithTimeout(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&${WEATHER_QUERY}`, { headers: { Accept: 'application/json' } }, 10000);
  if (!res.ok) return null;
  const payload = (await res.json()) as { hourly?: Record<string, unknown>; daily?: Record<string, unknown> };
  return payload.hourly && payload.daily ? { hourly: payload.hourly, daily: payload.daily } : null;
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

/**
 * Perform an AI request by `/api/*` path. Picks the best profile per capability and rotates
 * to the next one on quota / key / network failures. Throws `AiError` with a user-facing
 * message when no provider can serve the request.
 */
export async function aiRequest<T = Json>(path: string, body?: Json, timeoutMs = DEFAULT_TIMEOUT_MS, opts: AiRequestOptions = {}): Promise<T> {
  const payload = body || {};
  if (resolveAiRoute() === 'server') {
    const outcome = await callServer<T>(path, payload, timeoutMs);
    if (outcome.ok) return outcome.data;
    if (outcome.fallback) {
      // No usable server behind this origin right now: go direct, and remember that — but only
      // for DIRECT_ROUTE_REPROBE_MS, after which the server is probed again.
      cacheRoute('direct');
    } else {
      throw outcome.error;
    }
  }
  return callDirect<T>(path, payload, opts);
}

/** Background variant: never throws budget errors as hard failures (callers treat null as "skip"). */
export async function aiRequestBackground<T = Json>(path: string, body?: Json, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T | null> {
  try {
    return await aiRequest<T>(path, body, timeoutMs, { background: true });
  } catch (err) {
    if (err instanceof AiError && (err.code === 'budget' || err.code === 'no-key' || err.code === 'offline')) return null;
    throw err;
  }
}

/** Lightweight connectivity test used by the Settings screen (routes through the normal rotation). */
export async function testAiConnection(): Promise<{ ok: boolean; message: string; route: AiRoute }> {
  // A manual test re-probes the server instead of trusting a cached "no server" answer.
  recheckServerRoute();
  const route = resolveAiRoute();
  try {
    const res = await aiRequest<{ text?: string; provider?: string }>(
      '/api/voice/stoic',
      { occasion: 'connection test', timeText: '', name: 'Champ', battery: null, summary: 'testing' },
      20000
    );
    return { ok: true, message: `${res.provider ? res.provider + ': ' : ''}${res.text?.trim() || 'Connected.'}`, route };
  } catch (err) {
    const message = err instanceof AiError ? err.message : 'Connection failed.';
    return { ok: false, message, route };
  }
}

/** Tests one specific profile (Settings → "Test"). Never rotates. */
export async function testAiProfile(id: string): Promise<{ ok: boolean; message: string; tokens?: TokenCount }> {
  const profile = getAiProfile(id);
  if (!profile) return { ok: false, message: 'Profile not found.' };
  // v5.4: a voice-only profile (Speechify) proves itself by speaking, not by chatting.
  if (profile.caps.includes('tts') && !profile.caps.includes('chat')) {
    try {
      const res = await callDirect<{ audioBase64?: string; voice?: string; chars?: number; tokens?: TokenCount }>('/api/voice/speak', { text: 'Locked in and ready.', voice: 'rob' }, { profileId: id });
      if (!res.audioBase64) return { ok: false, message: `${profile.label} returned no audio.` };
      return { ok: true, message: `${profile.label}${res.voice ? ` (${res.voice})` : ''} spoke ${res.chars || 17} characters.`, tokens: res.tokens };
    } catch (err) {
      return { ok: false, message: err instanceof AiError ? err.message : 'Voice test failed.' };
    }
  }
  try {
    const res = await callDirect<{ text?: string; tokens?: TokenCount }>('/api/voice/stoic', { occasion: 'connection test', name: 'Champ', summary: 'testing' }, { profileId: id });
    return { ok: true, message: res.text?.trim() || 'Connected.', tokens: res.tokens };
  } catch (err) {
    const message = err instanceof AiError ? err.message : 'Connection failed.';
    return { ok: false, message };
  }
}

/** Live router state for the Settings "token usage" panel. */
export function getAiUsageSummary(): Array<{ profile: AiProfile; todayTokens: number; requests: number; errors: number; lastError?: string; cooldownUntil?: number; maxTokensPerDay?: number }> {
  const usage = getAiUsage();
  return getAiProfiles().map((p) => {
    const u = usage[p.id];
    return {
      profile: p,
      todayTokens: u?.todayTokens || 0,
      requests: u?.requests || 0,
      errors: u?.errors || 0,
      lastError: u?.lastError,
      cooldownUntil: u?.cooldownUntil,
      maxTokensPerDay: p.maxTokensPerDay,
    };
  });
}

export type { AiRouterSettings };
