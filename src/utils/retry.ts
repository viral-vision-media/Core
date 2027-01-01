/**
 * Retry with exponential backoff + jitter.
 *
 * Shared by the Express server (every Gemini call) and the in-app gateway (transient server
 * failures). Pure — no `window` dependency — so it runs in Node and in the browser, and the delay
 * of every attempt is computed by `backoffDelayMs` (unit-tested without timers).
 */

export interface RetryOptions {
  /** Extra attempts after the first one (default 2). */
  retries?: number;
  /** Delay before the first retry; doubles for every further attempt (default 400 ms). */
  baseMs?: number;
  /** Only errors that pass this test are retried (default: every error). */
  shouldRetry?: (error: unknown) => boolean;
}

/** HTTP statuses that are worth another attempt: rate limits and server-side hiccups. */
export const TRANSIENT_HTTP_STATUSES: ReadonlySet<number> = new Set([408, 429, 500, 502, 503, 504]);

const TRANSIENT_ERROR_CODES: ReadonlySet<string> = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
  'ESOCKETTIMEDOUT',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  /** The in-app gateway's own code for "fetch() threw". */
  'network',
]);

/** Codes that mean "do not even think about retrying" (deliberate aborts, no key, offline, budget). */
const NEVER_RETRY_CODES: ReadonlySet<string> = new Set(['offline', 'budget', 'no-key', 'bad-key', 'timeout', 'cors', 'parse', 'unsupported']);

const TRANSIENT_MESSAGE = /\b(econnreset|econnrefused|etimedout|enotfound|eai_again|ehostunreach|enetunreach|epipe|esockettimedout|socket hang up|fetch failed|network error|other side closed|und_err_[a-z_]+)\b/i;

/** HTTP status of an error object (0 when it carries none): SDK `ApiError.status`, fetch `statusCode`, AiError.status … */
export function httpStatusOf(error: unknown): number {
  if (!error || typeof error !== 'object') return 0;
  const e = error as { status?: unknown; statusCode?: unknown };
  const status = Number(e.status ?? e.statusCode);
  return Number.isFinite(status) && status > 0 ? Math.round(status) : 0;
}

/**
 * True for failures another attempt can fix: network drops, 408 / 429 / 5xx. False for everything
 * deliberate — an abort, a client-side timeout, a missing or rejected key, a spent budget, a parse
 * error — so a retry never doubles the wait for a request that was never going to work.
 */
export function isTransientError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { code?: unknown; name?: unknown; message?: unknown };
  const name = typeof e.name === 'string' ? e.name : '';
  const code = typeof e.code === 'string' ? e.code : '';
  // A deliberate abort, a client-side timeout or a final router verdict is never retried.
  if (name === 'AbortError' || name === 'TimeoutError' || NEVER_RETRY_CODES.has(code)) return false;
  const status = httpStatusOf(error);
  if (status) return TRANSIENT_HTTP_STATUSES.has(status);
  if (TRANSIENT_ERROR_CODES.has(code)) return true;
  return TRANSIENT_MESSAGE.test(String(e.message ?? ''));
}

/** Delay before retry number `attempt + 1`: `baseMs · 2^attempt`, randomly cut by up to half (jitter). */
export function backoffDelayMs(attempt: number, baseMs: number, random: () => number = Math.random): number {
  const step = Math.max(0, baseMs) * 2 ** Math.max(0, attempt);
  const jitter = Math.min(1, Math.max(0, random()));
  return Math.round(step * (0.5 + 0.5 * jitter));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Runs `fn`; when it rejects with a retryable error, waits (exponential backoff + jitter) and tries
 * again, at most `retries` times. Resolves with the first success; rejects with the last error.
 */
export async function withRetry<T>(fn: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const retries = Math.max(0, Math.floor(opts.retries ?? 2));
  const baseMs = Math.max(0, opts.baseMs ?? 400);
  const shouldRetry = opts.shouldRetry;
  let attempt = 0;
  for (;;) {
    try {
      return await fn();
    } catch (error) {
      if (attempt >= retries || (shouldRetry && !shouldRetry(error))) throw error;
      await sleep(backoffDelayMs(attempt, baseMs));
      attempt += 1;
    }
  }
}
