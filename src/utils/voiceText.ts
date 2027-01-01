/**
 * v5.4 voice text helpers — pure functions (no DOM) shared by the voice engine, the captions UI and
 * the barge-in echo check. Kept DOM-free so they are unit-tested in tests/v6-voice.test.ts.
 */

/** Removes markdown noise and collapses whitespace — the text the coach actually says. */
export function cleanSpeechText(text: string): string {
  return String(text || '').replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim();
}

export interface SpeechUnit {
  text: string;
  /** True when the unit ends a sentence (the engine inserts a natural pause after it). */
  sentenceEnd: boolean;
}

/**
 * Splits text into speakable units at sentence boundaries, each ≤ `maxChars`. Over-long sentences are
 * hard-split at word boundaries (`sentenceEnd: false`, so they are played back without a pause).
 */
export function splitSpeechUnits(text: string, maxChars = 190): SpeechUnit[] {
  const clean = cleanSpeechText(text);
  if (!clean) return [];
  if (clean.length <= maxChars) return [{ text: clean, sentenceEnd: true }];
  const out: SpeechUnit[] = [];
  let buffer = '';
  const sentences = clean.split(/(?<=[.!?।])\s+/);
  const pushHard = (part: string) => {
    const words = part.split(' ');
    let piece = '';
    const pieces: string[] = [];
    for (const w of words) {
      if ((piece + ' ' + w).trim().length > maxChars) {
        if (piece) pieces.push(piece.trim());
        piece = w;
      } else piece = (piece ? piece + ' ' : '') + w;
    }
    if (piece) pieces.push(piece.trim());
    pieces.forEach((p, i) => out.push({ text: p, sentenceEnd: i === pieces.length - 1 }));
  };
  for (const sentence of sentences) {
    const part = sentence.trim();
    if (!part) continue;
    if (part.length > maxChars) {
      if (buffer) {
        out.push({ text: buffer.trim(), sentenceEnd: true });
        buffer = '';
      }
      pushHard(part);
      continue;
    }
    if ((buffer + ' ' + part).trim().length <= maxChars) buffer = (buffer ? buffer + ' ' : '') + part;
    else {
      if (buffer) out.push({ text: buffer.trim(), sentenceEnd: true });
      buffer = part;
    }
  }
  if (buffer) out.push({ text: buffer.trim(), sentenceEnd: true });
  return out;
}

/** Whitespace-separated word count of the spoken text (used to keep caption indices aligned). */
export function countWords(text: string): number {
  const clean = cleanSpeechText(text);
  return clean ? clean.split(' ').length : 0;
}

export interface TimedWord {
  value: string;
  start: number;
  end: number;
}

/** Index of the word being spoken at `timeMs`, or −1 before the first word. */
export function wordIndexAt(words: TimedWord[], timeMs: number): number {
  if (!words.length) return -1;
  let lo = 0;
  let hi = words.length - 1;
  if (timeMs < words[0].start) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (words[mid].start <= timeMs) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * Evenly spaced word timings for engines that return no speech marks (Gemini, OpenAI voices),
 * so captions work with every voice.
 */
export function evenWordTimings(text: string, durationSec: number, leadIn = 0.08): TimedWord[] {
  const clean = cleanSpeechText(text);
  if (!clean || !(durationSec > 0)) return [];
  const parts = clean.split(' ');
  const usable = Math.max(0.2, durationSec - leadIn - 0.12);
  const step = (usable * 1000) / parts.length;
  return parts.map((value, i) => ({ value, start: Math.round(leadIn * 1000 + i * step), end: Math.round(leadIn * 1000 + (i + 1) * step) }));
}

const meaningful = (t: string): string[] =>
  t
    .toLowerCase()
    .replace(/[^a-z\s'’]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1);

/**
 * Barge-in echo test: is this transcript just the coach's own words coming back through the
 * microphone? True when the transcript shares ≥ `maxOverlap` of its words with the coach's recent
 * text. Transcripts shorter than `minWords` are treated as echo (not enough evidence to interrupt).
 */
export function isEchoOf(transcript: string, coachText: string, minWords = 3, maxOverlap = 0.4): boolean {
  const heard = meaningful(transcript);
  if (heard.length < minWords) return true;
  const said = new Set(meaningful(coachText));
  if (!said.size) return false;
  let overlap = 0;
  for (const w of heard) if (said.has(w)) overlap++;
  return overlap / heard.length >= maxOverlap;
}

/** The pause the voice engine leaves after a unit (sentence → natural pause, hard split → none). */
export function pauseAfterUnit(unit: SpeechUnit): number {
  if (unit.sentenceEnd || /[.!?।…]["'”’)]*$/.test(unit.text)) return 180;
  if (/[,;:—–-]["'”’)]*$/.test(unit.text)) return 90;
  return 15;
}

/** Human label for a pace value ("Normal", "Slower", "Faster"). */
export function paceLabel(pace: number | undefined | null): string {
  const p = Number(pace) || 1;
  if (p <= 0.89) return 'Slower';
  if (p >= 1.11) return 'Faster';
  return 'Normal';
}
