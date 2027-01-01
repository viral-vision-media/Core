/**
 * v5.4 — the coach voice catalog.
 *
 * Every voice Core may speak with. Speechify ids were chosen from the 61 male English voices of the
 * Speechify catalog by measuring real synthesized coach lines (median F0 + spectral centroid of the
 * simba-3.5 output): `rob` is both deep (≈86 Hz) and dark (≈1.0 kHz centroid) — the "deep, calm,
 * authoritative, grounded" coach the app asks for — so it is the default. The Gemini voices stay in
 * the list as the backup voice set when the Speechify keys are over quota.
 *
 * A voice id in Settings is provider-independent: when the router falls back to another provider the
 * id is mapped to that provider's closest voice (`speechifyVoiceFor` / `geminiVoiceFor`).
 */
import type { AiProfile, GeminiVoiceName, SpeechifyVoiceName, VoiceName } from '../types/core';

export type VoiceProvider = 'speechify' | 'gemini';

export interface CoachVoice {
  id: VoiceName;
  /** Short label shown in pickers. */
  label: string;
  /** One-line character description. */
  tagline: string;
  /** Natural-language style for engines that steer tone in text (Gemini). Ignored by Speechify. */
  style: string;
  provider: VoiceProvider;
  accent: 'US' | 'UK' | 'IN';
  /** Measured median pitch (Hz) of a synthesized coach line — for the picker's "depth" bars. */
  f0: number;
  /** Free CDN sample of the voice (played without an API call). */
  preview?: string;
}

export const DEFAULT_COACH_STYLE = 'Deep, calm, authoritative, grounded male Stoic mentor voice';

export const COACH_VOICES: CoachVoice[] = [
  { id: 'rob', label: 'Rob · Deep Stoic', tagline: 'Deep, dark, grounded — the default mentor', style: DEFAULT_COACH_STYLE, provider: 'speechify', accent: 'US', f0: 86, preview: 'https://vms.cdn.speechify.com/previews/cvl-rob/en.mp3' },
  { id: 'benjamin', label: 'Benjamin · British Mentor', tagline: 'Resonant, low, classic British', style: DEFAULT_COACH_STYLE, provider: 'speechify', accent: 'UK', f0: 86, preview: 'https://vms.cdn.speechify.com/previews/fc8a9f73-4620-411e-aaaa-e6a2b1db29e9.mp3' },
  { id: 'oliver', label: 'Oliver · Deepest', tagline: 'The lowest voice in the catalog, resonant', style: DEFAULT_COACH_STYLE, provider: 'speechify', accent: 'US', f0: 70, preview: 'https://vms.cdn.speechify.com/previews/b89a17bf-9b32-4408-9426-d6a1851b7cae.mp3' },
  { id: 'ken', label: 'Ken · Calm Anchor', tagline: 'Deep, warm, steady newsroom calm', style: DEFAULT_COACH_STYLE, provider: 'speechify', accent: 'US', f0: 87, preview: 'https://vms.cdn.speechify.com/previews/634b4435-39f8-4f9c-9d2e-115eb375fd01.mp3' },
  { id: 'phil', label: 'Phil · British Deep', tagline: 'Middle-aged, deep, measured', style: DEFAULT_COACH_STYLE, provider: 'speechify', accent: 'UK', f0: 85, preview: 'https://vms.cdn.speechify.com/previews/2c87f447-cdc4-439e-8cc2-04b01820fff3.mp3' },
  { id: 'jesse', label: 'Jesse · Warm Deep', tagline: 'Deep and warm, encouraging', style: DEFAULT_COACH_STYLE, provider: 'speechify', accent: 'US', f0: 91, preview: 'https://vms.cdn.speechify.com/previews/6e4c9c14-f93b-4f68-861b-fd21f12796fe.mp3' },
  { id: 'mark', label: 'Mark · Young Deep', tagline: 'Young adult, deep, direct', style: DEFAULT_COACH_STYLE, provider: 'speechify', accent: 'US', f0: 92, preview: 'https://vms.cdn.speechify.com/previews/4a4ce191-0201-4281-80ac-3868e9cd1330.mp3' },
  { id: 'arun', label: 'Arun · Deep Mentor (Indian English)', tagline: 'Deep middle-aged mentor, Indian English', style: DEFAULT_COACH_STYLE, provider: 'speechify', accent: 'IN', f0: 77, preview: 'https://vms.cdn.speechify.com/previews/cvl-arun/en.mp3' },
  { id: 'george', label: 'George · Warm Assured', tagline: 'Warm, assured, softer delivery', style: DEFAULT_COACH_STYLE, provider: 'speechify', accent: 'US', f0: 112, preview: 'https://vms.cdn.speechify.com/previews/76b8f633-b5d7-4c0c-888e-e10c3adb784c.mp3' },
  // ---- backup voices (Gemini neural TTS) ----
  { id: 'Charon', label: 'Charon · Deep Stoic (Gemini)', tagline: 'Backup voice — used when Speechify is over quota', style: DEFAULT_COACH_STYLE, provider: 'gemini', accent: 'US', f0: 0 },
  { id: 'Fenrir', label: 'Fenrir · Bold Mentor (Gemini)', tagline: 'Backup voice — strong, firm coach', style: 'Strong, resonant, motivating, firm male coach voice', provider: 'gemini', accent: 'US', f0: 0 },
  { id: 'Puck', label: 'Puck · Crisp Coach (Gemini)', tagline: 'Backup voice — clear and energetic', style: 'Clear, energetic, direct, supportive male coach voice', provider: 'gemini', accent: 'US', f0: 0 },
];

export const DEFAULT_VOICE_ID: SpeechifyVoiceName = 'rob';

const BY_ID = new Map<string, CoachVoice>(COACH_VOICES.map((v) => [v.id, v]));
const SPEECHIFY_IDS = new Set<string>(COACH_VOICES.filter((v) => v.provider === 'speechify').map((v) => v.id));
const GEMINI_IDS = new Set<string>(COACH_VOICES.filter((v) => v.provider === 'gemini').map((v) => v.id));

export function isCoachVoice(id: unknown): id is VoiceName {
  return typeof id === 'string' && BY_ID.has(id);
}

export function isSpeechifyVoice(id: unknown): id is SpeechifyVoiceName {
  return typeof id === 'string' && SPEECHIFY_IDS.has(id);
}

export function isGeminiVoice(id: unknown): id is GeminiVoiceName {
  return typeof id === 'string' && GEMINI_IDS.has(id);
}

export function voiceById(id: string | undefined | null): CoachVoice {
  return BY_ID.get(String(id || '')) || BY_ID.get(DEFAULT_VOICE_ID)!;
}

/** Every voice id of the catalog (persisted settings are validated against this list). */
export function coachVoiceIds(): VoiceName[] {
  return COACH_VOICES.map((v) => v.id);
}

/** Voices that are spoken by the given provider (pickers show the right group first). */
export function voicesForProvider(provider: VoiceProvider): CoachVoice[] {
  return COACH_VOICES.filter((v) => v.provider === provider);
}

/** The voice a Speechify request should use for a requested id (unknown / Gemini ids → the default). */
export function speechifyVoiceFor(id: string | undefined | null): SpeechifyVoiceName {
  return isSpeechifyVoice(id) ? id : DEFAULT_VOICE_ID;
}

/** The Gemini prebuilt voice for a requested id (Speechify ids → Charon). */
export function geminiVoiceFor(id: string | undefined | null): GeminiVoiceName {
  return isGeminiVoice(id) ? id : 'Charon';
}

/** v5.4: the style line that matches the requested voice (Gemini steers tone with text). */
export function styleForVoice(id: string | undefined | null, fallback = DEFAULT_COACH_STYLE): string {
  const v = BY_ID.get(String(id || ''));
  return (v ? v.style : '') || fallback;
}

/**
 * The voice id a profile will really use for a requested voice — used by the UI to show
 * "spoken as <voice>" when the router fell back to another provider.
 */
export function resolvedVoiceFor(profile: Pick<AiProfile, 'provider'>, requested: string | undefined | null): string {
  return profile.provider === 'speechify' ? speechifyVoiceFor(requested) : profile.provider === 'gemini' ? geminiVoiceFor(requested) : requested || '';
}

/** Speechify model ids the API accepts (checked against the live validation error on 2027-01-01). */
export const SPEECHIFY_MODELS = ['simba-3.5', 'simba-3.2', 'simba-3.0'] as const;
export const SPEECHIFY_DEFAULT_MODEL = 'simba-3.5';
/** 24 kHz mono MP3 at 64 kbps: a fifth of the default 128 kbps payload for the same quality on a phone speaker. */
export const SPEECHIFY_DEFAULT_FORMAT = 'mp3_24000_64';
export const SPEECHIFY_API_BASE = 'https://api.speechify.ai';
/** Free plan: 3 concurrent requests per account. Two keys in flight each leaves room for a retry. */
export const SPEECHIFY_MAX_INFLIGHT_PER_KEY = 2;
