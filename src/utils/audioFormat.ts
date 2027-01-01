/**
 * Pure audio-container helpers shared by the Express server (server.ts) and the in-app Gemini
 * transport (aiTransport.ts). No `window` dependency, so they run in Node and in the browser.
 *
 * Gemini TTS hands back either raw 16-bit little-endian PCM (`models.generateContent`, mime
 * `audio/L16;codec=pcm;rate=24000`) or a real container (Interactions API with
 * `response_format: { type: 'audio', mime_type: 'audio/wav' | 'audio/mp3' }`). Only raw PCM may be
 * wrapped in a WAV header — the earlier code wrapped unconditionally, so a WAV came back as a WAV
 * inside a WAV and browsers played silence.
 */

export type AudioContainer = 'wav' | 'mp3' | 'ogg' | 'webm' | 'aiff' | 'pcm';

function ascii(bytes: Uint8Array, from: number, length: number): string {
  let out = '';
  for (let i = from; i < from + length && i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
  return out;
}

/** What the first bytes of an audio payload say it is. Unknown headers count as raw PCM. */
export function detectAudioContainer(bytes: Uint8Array): AudioContainer {
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WAVE') return 'wav';
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'FORM' && ascii(bytes, 8, 4) === 'AIFF') return 'aiff';
  if (bytes.length >= 3 && ascii(bytes, 0, 3) === 'ID3') return 'mp3';
  // MPEG audio frame sync (0xFFFB, 0xFFF3, 0xFFFA, 0xFFF2 …): 11 set bits, a layer that is not "reserved" and a bitrate that is not "free".
  if (bytes.length >= 4 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 0x18) !== 0x08 && (bytes[1] & 0x06) !== 0x00) return 'mp3';
  if (bytes.length >= 4 && ascii(bytes, 0, 4) === 'OggS') return 'ogg';
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'webm'; // EBML / Matroska
  return 'pcm';
}

/** The container a mime type announces ('' when it says nothing useful). */
export function containerFromMime(mime: string | undefined | null): AudioContainer | '' {
  const m = String(mime || '').toLowerCase();
  if (m.includes('wav')) return 'wav';
  if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
  if (m.includes('ogg') || m.includes('opus')) return 'ogg';
  if (m.includes('webm')) return 'webm';
  if (m.includes('aiff')) return 'aiff';
  if (m.includes('pcm') || m.includes('l16') || m.includes('s16')) return 'pcm';
  return '';
}

/** The IANA mime type a container is served with. */
export function mimeForContainer(container: AudioContainer): string {
  switch (container) {
    case 'wav':
      return 'audio/wav';
    case 'mp3':
      return 'audio/mpeg';
    case 'ogg':
      return 'audio/ogg';
    case 'webm':
      return 'audio/webm';
    case 'aiff':
      return 'audio/aiff';
    default:
      return 'audio/wav';
  }
}

/** Sample rate announced by a mime type ("audio/L16;codec=pcm;rate=24000"), else the fallback. */
export function sampleRateFromMime(mime: string | undefined | null, fallback = 24000): number {
  const rate = Number(/rate=(\d+)/i.exec(String(mime || ''))?.[1]);
  return Number.isFinite(rate) && rate >= 8000 && rate <= 192000 ? rate : fallback;
}

/** Decodes base64 to bytes without Node's Buffer (works in the browser and in Node ≥ 16). */
export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Encodes bytes as base64 in chunks (one long `String.fromCharCode` call overflows the stack). */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary);
}

/** Wraps raw 16-bit little-endian mono PCM in a 44-byte canonical WAV header. */
export function pcmToWavBytes(pcm: Uint8Array, sampleRate: number): Uint8Array {
  const out = new Uint8Array(44 + pcm.length);
  const view = new DataView(out.buffer);
  const write = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) out[offset + i] = text.charCodeAt(i);
  };
  const rate = Math.max(8000, Math.round(sampleRate) || 24000);
  write(0, 'RIFF');
  view.setUint32(4, 36 + pcm.length, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true); // byte rate (16-bit mono)
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  write(36, 'data');
  view.setUint32(40, pcm.length, true);
  out.set(pcm, 44);
  return out;
}

/** Raw PCM (base64) → a WAV file (base64). */
export function pcmBase64ToWavBase64(pcmBase64: string, sampleRate: number): string {
  return bytesToBase64(pcmToWavBytes(base64ToBytes(pcmBase64), sampleRate));
}

export interface PlayableAudio {
  audioBase64: string;
  mimeType: string;
  /** What the payload was on arrival. */
  container: AudioContainer;
  /** True when a WAV header was added (the payload was raw PCM). */
  wrapped: boolean;
}

/**
 * Makes any Gemini audio payload playable in a browser: a real container (RIFF/WAVE, MP3/ID3,
 * OGG, WebM) passes through untouched with its own mime type; only raw PCM gets a WAV header.
 * `mimeHint` is the mime type the API announced for the payload.
 */
export function ensurePlayableAudio(audioBase64: string, mimeHint?: string | null, fallbackRate = 24000): PlayableAudio {
  const bytes = base64ToBytes(audioBase64);
  const announced = containerFromMime(mimeHint);
  const detected = detectAudioContainer(bytes);
  // A mime that promises raw PCM wins over a header that raw samples might imitate by chance.
  const container: AudioContainer = announced === 'pcm' ? 'pcm' : detected !== 'pcm' ? detected : announced || 'pcm';
  if (container !== 'pcm') return { audioBase64, mimeType: mimeForContainer(container), container, wrapped: false };
  return {
    audioBase64: pcmBase64ToWavBase64(audioBase64, sampleRateFromMime(mimeHint, fallbackRate)),
    mimeType: 'audio/wav',
    container: 'pcm',
    wrapped: true,
  };
}
