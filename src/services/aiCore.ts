/**
 * Shared AI primitives — tiny module imported by both the gateway (ai.ts, eager) and the lazy
 * transports (aiTransport.ts) so neither depends on the other.
 */
import { realNowMs, wallOf } from '../utils/clock';

export type Json = Record<string, unknown>;

export type AiRoute = 'server' | 'direct';

export type AiErrorCode =
  | 'no-key'
  | 'bad-key'
  | 'rate-limit'
  | 'network'
  | 'server'
  | 'parse'
  | 'offline'
  | 'budget'
  | 'model'
  | 'cors'
  | 'timeout'
  | 'quota'
  | 'unsupported';

export class AiError extends Error {
  status: number;
  code: AiErrorCode;
  /** Id of the profile that produced the error (when known). */
  profileId?: string;
  /** True when every candidate was skipped because the daily token budget is spent. */
  budget?: boolean;
  /** v9: for a rate limit — how long the provider asked us to wait (null when it did not say). */
  retryMs?: number | null;
  /** v9: true when the DAY quota is used up (not just the per-minute window). */
  daily?: boolean;

  constructor(message: string, code: AiErrorCode, status = 500) {
    super(message);
    this.name = 'AiError';
    this.code = code;
    this.status = status;
  }
}

export const NO_KEY_MESSAGE =
  'No AI provider is connected yet. Open Settings → AI Providers and add a free API key (Gemini, Z.AI GLM, Groq or OpenRouter).';

// ---------------------------------------------------------------------------
// v10: the AI is never "finished" — it is busy for a moment, and the app waits for it
// ---------------------------------------------------------------------------

/**
 * The longest a USER request may wait for a rate-limited key before it gives up with a calm
 * message. Google's per-minute window (10 requests) clears within a minute, so one minute of
 * waiting covers nearly every "busy" moment; background requests never wait.
 */
export const RETRY_WAIT_CAP_MS = 70_000;
/** While waiting, the keys are re-read this often — a key that becomes usable is used at once. */
export const RETRY_POLL_MS = 3_000;
/**
 * A per-minute limit is over this long after it started, whatever the provider's cooldown says
 * (the same rule v9 uses to let a user request retry a key after one minute).
 */
export const MINUTE_LIMIT_MS = 60_000;

/** A key in cooldown: when it may be used again, when the cooldown started, and whether the whole day's quota is gone. */
export interface CoolingKey {
  until: number;
  /** When the cooldown started (ms). A per-minute limit counts from here, not from `until`. */
  since?: number;
  daily?: boolean;
}

/** When a cooling key is worth trying again: a daily quota at `until`, a per-minute limit one minute after it started. */
export function usableAt(c: CoolingKey): number {
  if (c.daily || !c.since) return c.until;
  return Math.min(c.until, c.since + MINUTE_LIMIT_MS);
}

/**
 * Pure retry-queue decision for a user-facing request.
 *
 *  - `0`   → at least one key is usable right now: retry immediately.
 *  - `> 0` → every key is cooling; this is how long to wait (never more than `capMs`) before
 *            the earliest cooldown ends. Sleep in `RETRY_POLL_MS` steps so a key that becomes
 *            usable in the meantime (a cooldown lifted, a key added) is picked up at once.
 *  - `null` → nothing to wait for: no key exists, or the earliest cooldown ends after `capMs`
 *            (a daily quota) — waiting would not help, so the caller explains instead.
 */
export function planRetry(nowMs: number, cooling: CoolingKey[], capMs = RETRY_WAIT_CAP_MS): number | null {
  if (!cooling.length) return null;
  const ends = cooling.map(usableAt);
  if (ends.some((end) => end <= nowMs)) return 0;
  const wait = Math.min(...ends) - nowMs;
  if (!Number.isFinite(wait) || wait <= 0) return 0;
  return wait > Math.max(0, capMs) ? null : wait;
}

/** Clock time ("3:42 PM") of an instant on the user's wall clock — used to say when a resting key is tried again. */
export function clockTime(ms: number): string {
  const d = wallOf(new Date(ms));
  let h = d.getHours();
  const period = h >= 12 ? 'PM' : 'AM';
  h = h % 12 === 0 ? 12 : h % 12;
  return `${h}:${String(d.getMinutes()).padStart(2, '0')} ${period}`;
}

/**
 * The calm explanation shown when every key is still rate-limited after the automatic wait.
 * A per-minute limit is "busy this minute"; a spent daily quota is "resting until <time>".
 * Never says the AI is finished — it says what happens next.
 */
export function rateLimitMessage(cooling: CoolingKey[], nowMs: number = realNowMs()): string {
  const active = cooling.filter((c) => usableAt(c) > nowMs);
  const dailyOnly = active.length > 0 && active.every((c) => c.daily);
  if (dailyOnly) {
    const backAt = clockTime(Math.min(...active.map((c) => usableAt(c))));
    return `Every AI key is resting after using up today's free requests. Nothing is broken — Core tries the keys again by itself and answers as soon as one is free (first retry around ${backAt}).`;
  }
  return 'All AI keys are busy this minute — Core will answer in a moment.';
}

/**
 * True for a 4xx answer that blames the REQUEST (an empty message, an unreadable or oversized
 * photo, a malformed body). Retrying or falling back to another key cannot fix it, so callers
 * surface it instead of papering over it. Quota / key / connectivity answers are never "input"
 * errors even when they carry a 4xx status.
 */
const NOT_INPUT_CODES: ReadonlySet<string> = new Set(['rate-limit', 'bad-key', 'quota', 'cors', 'timeout', 'offline', 'budget', 'no-key']);

export function isInputError(err: unknown): boolean {
  if (!(err instanceof AiError)) return false;
  return err.status >= 400 && err.status < 500 && !NOT_INPUT_CODES.has(err.code);
}

export async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

export function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}
