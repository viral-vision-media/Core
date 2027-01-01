/**
 * Built-in API keys — Core's AI (chat, coach voice, speech-to-text, vision) works from the very
 * first launch without any setup.
 *
 * Keys are NOT stored in the repository (GitHub's push protection would block them, and a key in a
 * public repo is harvested and revoked within minutes). They are injected at BUILD time from the
 * encrypted repository secrets:
 *
 *   • `CORE_PRESET_GEMINI_KEY`            → VITE_PRESET_GEMINI_KEY       (chat, vision, backup voice, STT)
 *   • `CORE_PRESET_SPEECHIFY_KEY_1`       → VITE_PRESET_SPEECHIFY_KEY_1  (primary coach voice)
 *   • `CORE_PRESET_SPEECHIFY_KEY_2`       → VITE_PRESET_SPEECHIFY_KEY_2  (second voice account: doubles the
 *                                                                         monthly free quota; the router uses it
 *                                                                         when the first is rate / quota limited)
 *
 *   • GitHub Actions builds (APK + Pages): the workflow passes the secrets as VITE_* variables.
 *   • Local development: put them in `.env.local` (never commit that file).
 *
 * Users can add their own free keys in Settings → AI Providers for their own quota; the built-in
 * ones are used only when no other key is configured. Rotate a key at the provider and update the
 * repository secret — no code change needed.
 */
const buildEnv: Record<string, string | undefined> = ((import.meta as { env?: Record<string, string> }).env || {}) as Record<string, string | undefined>;

export const PRESET_GEMINI_API_KEY: string = String(buildEnv.VITE_PRESET_GEMINI_KEY || '').trim();

/** True when this build was compiled with a built-in key. */
export const hasPresetKey = (): boolean => PRESET_GEMINI_API_KEY.length > 10;

/**
 * v5.4: the built-in Speechify voice keys, in priority order. Two separate free accounts → two
 * independent monthly character pools; the router rotates between them.
 */
export const PRESET_SPEECHIFY_KEYS: string[] = ([
  String(buildEnv.VITE_PRESET_SPEECHIFY_KEY_1 || ''),
  String(buildEnv.VITE_PRESET_SPEECHIFY_KEY_2 || ''),
]
  .map((k) => k.trim())
  .filter((k, i, all) => k.length > 10 && all.indexOf(k) === i));

export const hasPresetSpeechifyKey = (): boolean => PRESET_SPEECHIFY_KEYS.length > 0;

/** Short stable signature of the built-in keys (so re-applying profiles after a rotation is possible). */
export function presetSpeechifySignature(): string {
  return PRESET_SPEECHIFY_KEYS.map((k) => k.slice(-6)).join(',');
}
