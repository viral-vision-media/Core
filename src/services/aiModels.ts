// Model identifiers shared by the Express server and the in-app direct Gemini client.
// Changing a model here changes it everywhere at once.

export const AI_MODELS = {
  /**
   * Text + vision workhorse: agent chat, coaching lines, nutrition, proof judging, news.
   * v6: the ids below are the ones the product owner verified in a live session; the earlier
   * ids are mapped to them by `STALE_MODEL_IDS` / `migrateModelId` so existing installs follow.
   */
  text: 'gemini-helium',
  /** Neural text-to-speech used for the Core coach voice — the verified primary TTS model. */
  tts: 'gemini-3.8-flash-lite-tts',
  /** Full-quality TTS model used when the primary is unavailable or over quota. */
  ttsFallback: 'gemini-3.8-flash-tts',
  /** Speech-to-text: the dedicated transcription model. */
  transcribe: 'gemini-3.5-transcribe',
  /** Real-time bidirectional voice session for the Live Coach. */
  live: 'gemini-4-live',
} as const;

export type AiModelKey = keyof typeof AI_MODELS;

/**
 * Model ids from earlier releases and the `AI_MODELS` key each one becomes. `gemini-3.8-flash-tts`
 * is deliberately absent: it is still a current id (the TTS fallback), so a profile that uses it
 * as its primary voice keeps working and is not rewritten.
 */
export const STALE_MODEL_IDS: Record<string, AiModelKey> = {
  'gemini-flash-latest': 'text',
  'gemini-2.0-flash': 'text',
  'gemini-1.5-flash': 'text',
  'gemini-live-2.5-flash-preview': 'live',
};

/** True when `id` is a model id an earlier release used and this release replaced. */
export function isStaleModelId(id: string | undefined | null): boolean {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(STALE_MODEL_IDS, id);
}

/** The current model id for a stale one; any other input is returned unchanged. */
export function migrateModelId(id: string): string {
  const key = isStaleModelId(id) ? STALE_MODEL_IDS[id] : null;
  return key ? AI_MODELS[key] : id;
}

/** Male-only grounded coach voices the app is allowed to use. */
export const ALLOWED_VOICES = new Set(['Charon', 'Fenrir', 'Puck']);

export function isAllowedVoice(voice: string | undefined | null): voice is 'Charon' | 'Fenrir' | 'Puck' {
  return !!voice && ALLOWED_VOICES.has(voice);
}
