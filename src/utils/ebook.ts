/**
 * v9: e-book import — pure parsing for TXT / Markdown / HTML / EPUB, no dependencies.
 *
 * EPUB is a ZIP of XHTML files. Instead of a zip library this reads the central directory by hand
 * and inflates entries with the browser's `DecompressionStream` (Chromium 103+, Safari 16.4+).
 * Every format ends up as the same shape: a title, an author and a list of chapters with text.
 */

export interface ParsedChapter {
  title: string;
  text: string;
}

export interface ParsedEbook {
  title: string;
  author?: string;
  chapters: ParsedChapter[];
  /** Where the title came from — EPUB metadata beats the file name. */
  source: 'epub' | 'text' | 'html';
}

const MAX_CHAPTER_CHARS = 60_000;
/** Text files without headings are cut into sections of roughly this size. */
const SECTION_CHARS = 5_500;

const HEADING_RE = /^\s*(?:(chapter|part|book|section|prologue|epilogue|introduction|preface|appendix)\b[^\n]{0,90}|(\d{1,3})\s*[.:)\-–—]\s+\S[^\n]{0,90}|[IVXLC]+[.:)\-–—]\s+\S[^\n]{0,90})\s*$/i;

function cleanText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Split running text at chapter headings; heading-less text becomes numbered sections. */
export function splitChapters(text: string, fallbackTitle = 'Text'): ParsedChapter[] {
  const lines = cleanText(text).split('\n');
  const chapters: ParsedChapter[] = [];
  let title = '';
  let body: string[] = [];
  const flush = () => {
    const t = body.join('\n').trim();
    if (t || title) chapters.push({ title: title || fallbackTitle, text: t });
    title = '';
    body = [];
  };
  for (const line of lines) {
    if (line.length <= 120 && HEADING_RE.test(line)) {
      flush();
      title = line.trim();
    } else {
      body.push(line);
    }
  }
  flush();
  const real = chapters.filter((c) => c.text.length > 200 || chapters.length <= 2);
  // Two or more real chapters, or a single one that carries a heading of its own.
  if (real.length >= 2 || (real.length === 1 && real[0].title !== fallbackTitle)) {
    return real.map((c) => ({ title: c.title.slice(0, 100), text: c.text.slice(0, MAX_CHAPTER_CHARS) }));
  }
  return sections(cleanText(text), fallbackTitle);
}

/** Heading-less text → the book title, then "Section 2", "Section 3"… cut at paragraph breaks. */
export function sections(text: string, fallbackTitle: string): ParsedChapter[] {
  const paragraphs = text.split(/\n{2,}/);
  const out: string[] = [];
  let buf: string[] = [];
  let size = 0;
  for (const p of paragraphs) {
    if (size + p.length > SECTION_CHARS && buf.length) {
      out.push(buf.join('\n\n').trim());
      buf = [];
      size = 0;
    }
    buf.push(p);
    size += p.length + 2;
  }
  const last = buf.join('\n\n').trim();
  if (last) out.push(last);
  if (!out.length) out.push('');
  return out.map((t, i) => ({ title: i === 0 ? fallbackTitle : `Section ${i + 1}`, text: t.slice(0, MAX_CHAPTER_CHARS) }));
}

/** HTML / XHTML → readable text. Headings become their own line so `splitChapters` can find them. */
export function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, _l, inner: string) => `\n\n${inner.replace(/<[^>]+>/g, '').trim()}\n\n`)
    .replace(/<(?:p|div|br|li|tr|section|article|blockquote)[^>]*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&[a-z]+;/gi, '');
}

export function parseTextBook(text: string, fileName: string): ParsedEbook {
  const base = fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'My book';
  return { title: base, chapters: splitChapters(text, base), source: 'text' };
}

export function parseHtmlBook(html: string, fileName: string): ParsedEbook {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const base = (titleMatch?.[1] || '').replace(/<[^>]+>/g, '').trim() || fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'My book';
  return { title: base, chapters: splitChapters(htmlToText(html), base), source: 'html' };
}

// ---------- minimal ZIP ----------

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  localOffset: number;
}

function readZipEntries(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // End of central directory record: search backwards for the signature (comment may follow).
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Not a ZIP file');
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder('utf-8');
  const entries: ZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (view.getUint32(offset, true) !== 0x02014b50) break;
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLen));
    entries.push({ name, method, compressedSize, localOffset });
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function extract(bytes: Uint8Array, entry: ZipEntry): Promise<Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(entry.localOffset, true) !== 0x04034b50) throw new Error('Corrupt ZIP entry');
  const nameLen = view.getUint16(entry.localOffset + 26, true);
  const extraLen = view.getUint16(entry.localOffset + 28, true);
  const start = entry.localOffset + 30 + nameLen + extraLen;
  const data = bytes.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return data;
  if (entry.method !== 8) throw new Error('Unsupported ZIP compression');
  if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot inflate EPUB files');
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const decode = (b: Uint8Array) => new TextDecoder('utf-8').decode(b);

/** EPUB (any valid ZIP container with an OPF package) → chapters in spine order. */
export async function parseEpub(bytes: Uint8Array, fileName = 'book.epub'): Promise<ParsedEbook> {
  const entries = readZipEntries(bytes);
  const byName = new Map(entries.map((e) => [e.name, e]));
  const find = (re: RegExp) => entries.find((e) => re.test(e.name));
  const container = find(/(^|\/)META-INF\/container\.xml$/);
  let opfPath = find(/(^|\/)[^/]+\.opf$/)?.name;
  if (container) {
    const xml = decode(await extract(bytes, container));
    const m = /full-path\s*=\s*["']([^"']+)["']/i.exec(xml);
    if (m) opfPath = m[1];
  }
  if (!opfPath || !byName.has(opfPath)) throw new Error('EPUB package not found');
  const opf = decode(await extract(bytes, byName.get(opfPath)!));
  const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
  const title = (/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i.exec(opf)?.[1] || '').replace(/<[^>]+>/g, '').trim();
  const author = (/<dc:creator[^>]*>([\s\S]*?)<\/dc:creator>/i.exec(opf)?.[1] || '').replace(/<[^>]+>/g, '').trim();
  const manifest = new Map<string, string>();
  const itemRe = /<item\b([^>]*)\/?>/gi;
  let im: RegExpExecArray | null;
  while ((im = itemRe.exec(opf))) {
    const id = /\bid\s*=\s*["']([^"']+)["']/i.exec(im[1])?.[1];
    const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(im[1])?.[1];
    if (id && href) manifest.set(id, decodeURIComponent(href));
  }
  const spineIds = Array.from(opf.matchAll(/<itemref\b[^>]*\bidref\s*=\s*["']([^"']+)["']/gi)).map((m) => m[1]);
  const order = spineIds.length ? spineIds.map((id) => manifest.get(id)).filter((h): h is string => Boolean(h)) : [...manifest.values()].filter((h) => /\.x?html?$/i.test(h));
  const chapters: ParsedChapter[] = [];
  for (const href of order) {
    const entry = byName.get(opfDir + href) || byName.get(href);
    if (!entry) continue;
    const html = decode(await extract(bytes, entry));
    const heading = /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(html)?.[1];
    const docTitle = (heading || /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || '').replace(/<[^>]+>/g, '').trim();
    const parts = splitChapters(htmlToText(html), docTitle || href);
    for (const p of parts) if (p.text.trim()) chapters.push({ title: p.title.slice(0, 100), text: p.text.slice(0, MAX_CHAPTER_CHARS) });
  }
  if (!chapters.length) throw new Error('The e-book has no readable text');
  return { title: title || fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'My book', author: author || undefined, chapters, source: 'epub' };
}

/** Any supported file → chapters. Text files are read as UTF-8. */
export async function parseEbookFile(file: File): Promise<ParsedEbook> {
  const name = file.name || 'book';
  const lower = name.toLowerCase();
  if (lower.endsWith('.epub') || file.type === 'application/epub+zip') {
    return parseEpub(new Uint8Array(await file.arrayBuffer()), name);
  }
  const text = await file.text();
  if (lower.endsWith('.html') || lower.endsWith('.htm') || lower.endsWith('.xhtml') || file.type.includes('html')) return parseHtmlBook(text, name);
  return parseTextBook(text, name);
}
