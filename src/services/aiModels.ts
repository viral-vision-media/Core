// Model identifiers shared by the Express server and the in-app direct Gemini client.
// Changing a model here changes it everywhere at once.

export const AI_MODELS = {
  /** Text + vision workhorse: agent chat, coaching lines, nutrition, proof judging, news. */
  text: 'gemini-helium',
  /** Neural text-to-speech used for the Core coach voice. */
  tts: 'gemini-3.8-flash-lite-tts',
  /** Speech-to-text for voice notes. */
  transcribe: 'gemini-3.5-transcribe',
  /** Real-time bidirectional voice session for the Live Coach. */
  live: 'gemini-4-live',
} as const;

/** Male-only grounded coach voices the app is allowed to use. */
export const ALLOWED_VOICES = new Set(['Charon', 'Fenrir', 'Puck']);

export function isAllowedVoice(voice: string | undefined | null): voice is 'Charon' | 'Fenrir' | 'Puck' {
  return !!voice && ALLOWED_VOICES.has(voice);
}
