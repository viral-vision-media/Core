// Model identifiers shared by the Express server and the in-app direct Gemini client.
// Changing a model here changes it everywhere at once.

export const AI_MODELS = {
  /**
   * Text + vision workhorse: agent chat, coaching lines, nutrition, proof judging, news.
   * `gemini-flash-latest` is the SDK's own alias for the current Flash model, so it keeps working
   * when Google ships a new Flash generation. (v1–v5 used a model id that never existed — every
   * chat call failed with "model not found".)
   */
  text: 'gemini-flash-latest',
  /** Neural text-to-speech used for the Core coach voice — the full-quality TTS model. */
  tts: 'gemini-3.8-flash-tts',
  /** Cheaper / faster TTS model used when the full one is unavailable or over quota. */
  ttsFallback: 'gemini-3.8-flash-lite-tts',
  /** Speech-to-text: Gemini reads audio with the text model (there is no separate transcribe model). */
  transcribe: 'gemini-flash-latest',
  /** Real-time bidirectional voice session for the Live Coach (the SDK's documented Live model). */
  live: 'gemini-live-2.5-flash-preview',
} as const;

/** Male-only grounded coach voices the app is allowed to use. */
export const ALLOWED_VOICES = new Set(['Charon', 'Fenrir', 'Puck']);

export function isAllowedVoice(voice: string | undefined | null): voice is 'Charon' | 'Fenrir' | 'Puck' {
  return !!voice && ALLOWED_VOICES.has(voice);
}
