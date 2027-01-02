/**
 * Shared AI primitives — tiny module imported by both the gateway (ai.ts, eager) and the lazy
 * transports (aiTransport.ts) so neither depends on the other.
 */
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
