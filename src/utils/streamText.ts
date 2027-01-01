/**
 * v5.5 stream-to-speak — turns a growing LLM reply into speakable sentences as it arrives.
 *
 * The agent call streams partial text; this feed hands out each sentence the moment it is complete
 * so the voice engine can synthesize it while the model is still writing the rest. Pure (no DOM).
 */

/** Cut position for an over-long sentence: the last space before the cap, or -1. */
function hardCut(text: string, from: number): number {
  const space = text.lastIndexOf(' ', from + MAX_UNIT);
  return space > from + 60 ? space + 1 : -1;
}

export interface SentenceFeed {
  /** Feed the latest full partial text. Returns the sentences that became complete since the last call. */
  push(partial: string): string[];
  /** Whatever is left once the reply is complete (a sentence without a terminator). */
  flush(): string;
  /** True once the tool-call block was seen (nothing after it is ever spoken). */
  readonly stopped: boolean;
  /** Characters already handed out. */
  readonly consumed: number;
}

export const ACTION_MARKER = '<<ACTIONS>>';
/** TTS units are capped by the sentence engine at ~190 chars; cut longer at the last space. */
const MAX_UNIT = 200;
/** Words that are abbreviations, never sentence ends ("Mr. Smith", "6 p.m.", "No. 5"). */
const ABBREVIATIONS = new Set(['mr', 'mrs', 'ms', 'mstr', 'dr', 'prof', 'sr', 'jr', 'st', 'mt', 'no', 'nos', 'vs', 'etc', 'e.g', 'i.e', 'a.m', 'p.m', 'am', 'pm', 'approx', 'dept', 'est', 'fig', 'figs', 'inc', 'ltd', 'capt', 'col', 'gen', 'rev', 'sen', 'rep', 'min', 'max', 'sec']);

/**
 * Index just after the first complete sentence end at or after `from`, or -1. A terminator counts
 * only when whitespace follows it (the very end of a partial may still grow: "3" → "3.5"), the token
 * before it is not an abbreviation, a decimal or an initial.
 */
export function nextSentenceEnd(text: string, from = 0): number {
  for (let i = from; i < text.length - 1; i++) {
    const ch = text[i];
    if (ch !== '.' && ch !== '?' && ch !== '!' && ch !== '।') continue;
    if (!/\s/.test(text[i + 1])) continue;
    const prev = text[i - 1] || ' ';
    // decimals ("3.5") never end a sentence
    if (/[0-9]/.test(prev) && ch === '.') continue;
    if (ch === '.') {
      let j = i - 1;
      while (j >= from && /[A-Za-z]/.test(text[j])) j--;
      const token = text.slice(j + 1, i);
      // "p.m." / "U.S." — the token itself follows a dot
      if (text[j] === '.') continue;
      if (ABBREVIATIONS.has(token.toLowerCase())) continue;
      // a lone initial ("J. K. Rowling")
      if (token.length === 1 && /[A-Z]/.test(token) && /[A-Z]/.test(text[i + 2] || '')) continue;
    }
    return i + 1;
  }
  return -1;
}

export function createSentenceFeed(): SentenceFeed {
  let consumed = 0;
  let stopped = false;
  let last = '';

  const take = (partial: string): string[] => {
    const out: string[] = [];
    if (stopped) return out;
    // the model restarted or shrank the text → start over from the new text
    if (partial.length < consumed) consumed = 0;
    const marker = partial.indexOf(ACTION_MARKER);
    let body = partial;
    if (marker !== -1) {
      body = partial.slice(0, marker);
      stopped = true;
    }
    for (;;) {
      // cut at the next sentence end; an over-long sentence is cut at a space so the voice starts
      const end = nextSentenceEnd(body, consumed);
      const cut = end === -1 ? (body.length - consumed >= MAX_UNIT ? hardCut(body, consumed) : -1) : end;
      if (cut === -1) break;
      const sentence = body.slice(consumed, cut).trim();
      consumed = cut;
      if (sentence) out.push(sentence);
    }
    last = body;
    return out;
  };

  return {
    push: (partial) => take(partial),
    flush: () => {
      if (stopped) return '';
      const rest = last.slice(consumed).trim();
      consumed = last.length;
      return rest;
    },
    get stopped() {
      return stopped;
    },
    get consumed() {
      return consumed;
    },
  };
}

/** Removes markdown noise the voice should not say. */
export function cleanSpoken(text: string): string {
  return String(text || '').replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim();
}

