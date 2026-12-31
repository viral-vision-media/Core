/**
 * Built-in Gemini key — Core's AI (chat, coach voice, speech-to-text, vision) works from the very
 * first launch without any setup.
 *
 * The key is NOT stored in the repository (GitHub's push protection would block it, and a key in a
 * public repo is harvested and revoked within minutes). It is injected at BUILD time from the
 * encrypted repository secret `CORE_PRESET_GEMINI_KEY`:
 *
 *   • GitHub Actions builds (APK + Pages): the workflow passes the secret as VITE_PRESET_GEMINI_KEY.
 *   • Local development: put `VITE_PRESET_GEMINI_KEY=...` in `.env.local` (never commit that file).
 *
 * Users can add their own free key in Settings → AI Providers for their own quota; the built-in
 * one is used only when no other key is configured. Rotate it in Google AI Studio and update the
 * repository secret — no code change needed.
 */
export const PRESET_GEMINI_API_KEY: string = String(((import.meta as { env?: Record<string, string> }).env?.VITE_PRESET_GEMINI_KEY as string | undefined) || '').trim();

/** True when this build was compiled with a built-in key. */
export const hasPresetKey = (): boolean => PRESET_GEMINI_API_KEY.length > 10;
