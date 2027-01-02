import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, BookOpen, Camera, ChevronLeft, ChevronRight, Clock, FileUp, Lightbulb, MessageCircleQuestion, Play, Plus, ScanText, Sparkles, Square, Trash2, X } from 'lucide-react';
import type { BookChapter, BookEntry, BookPagePhoto, ChapterGuide, CoreData } from '../types/core';
import { toDateKey } from '../utils/date';
import { parseEbookFile, type ParsedChapter } from '../utils/ebook';
import { deleteBookMedia, getBookMedia, saveBookMedia, shrinkImage, thumbOf } from '../utils/mediaDb';
import { aiRequest, AiError } from '../services/ai';
import { on } from '../utils/appBus';
import { playSfx } from '../utils/sfx';

export interface BookStudioPageProps {
  data: CoreData;
  now: Date;
  onAddBook: (title: string, author: string, totalPages: number) => void;
  onLogPages: (bookId: string, pages: number) => void;
  onDeleteBook: (bookId: string) => void;
  onUpdateBook: (bookId: string, patch: Partial<BookEntry>) => void;
  onAddPage: (bookId: string, page: Omit<BookPagePhoto, 'id' | 'createdAt'>) => string;
  onUpdatePage: (bookId: string, pageId: string, patch: Partial<BookPagePhoto>) => void;
  onRemovePage: (bookId: string, pageId: string) => void;
  onToast: (text: string, kind?: 'info' | 'success' | 'warn') => void;
  onSpeak: (text: string) => void;
  onAskCoach: (text: string) => void;
}

type Pane = 'read' | 'pages' | 'chapters' | 'ask';
const EBOOK_KEY = (id: string) => `ebook:${id}`;

const card = 'rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 space-y-4';
const chip = 'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold';
const btn = 'inline-flex items-center justify-center gap-2 rounded-2xl px-4 py-2.5 text-sm font-semibold transition active:scale-95 disabled:opacity-50';
const primary = `${btn} bg-teal-600 text-white hover:bg-teal-700 shadow-sm shadow-teal-600/20`;
const ghost = `${btn} bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700`;
const inputCls = 'w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F151D] px-4 py-2.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500/40';

function fmtElapsed(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * v9: the Reading Studio — one place for paper books (photograph a page, the AI reads it) and
 * e-books (import, read, get an in-depth guide for each chapter), with a reading timer that turns
 * minutes into logged pages.
 */
export const BookStudioPage: React.FC<BookStudioPageProps> = ({ data, now, onAddBook, onLogPages, onDeleteBook, onUpdateBook, onAddPage, onUpdatePage, onRemovePage, onToast, onSpeak, onAskCoach }) => {
  const today = toDateKey(now);
  const books = data.books || [];
  const [bookId, setBookId] = useState<string | null>(() => (books[0]?.id ?? null));
  const book = books.find((b) => b.id === bookId) || null;
  const [pane, setPane] = useState<Pane>('read');

  // ---- shelf ----
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [totalPages, setTotalPages] = useState('250');
  const [importing, setImporting] = useState(false);

  // ---- reading timer ----
  const [running, setRunning] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [pagesInput, setPagesInput] = useState('1');
  const timerRef = useRef<number | null>(null);
  const [fontSize, setFontSize] = useState(17);

  // ---- e-book ----
  const [chapters, setChapters] = useState<ParsedChapter[]>([]);
  const [chapterIdx, setChapterIdx] = useState(0);

  // ---- AI ----
  const [busy, setBusy] = useState<string | null>(null);
  const [guide, setGuide] = useState<{ chapterId: string; guide: ChapterGuide } | null>(null);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<{ q: string; a: string; citations: string[] } | null>(null);
  const [viewerPage, setViewerPage] = useState<BookPagePhoto | null>(null);
  const [viewerSrc, setViewerSrc] = useState<string | null>(null);

  const pagesToday = books.reduce((sum, b) => sum + b.logs.filter((l) => l.date === today).reduce((s, l) => s + l.pages, 0), 0);
  const goal = data.settings.readingGoalPages || 20;
  const readStreak = useMemo(() => {
    const days = new Set<string>();
    for (const b of books) for (const l of b.logs) if (l.pages > 0) days.add(l.date);
    let n = 0;
    let key = today;
    if (!days.has(today)) key = toDateKey(new Date(now.getTime() - 86_400_000));
    while (days.has(key)) {
      n += 1;
      key = toDateKey(new Date(new Date(`${key}T12:00:00`).getTime() - 86_400_000));
    }
    return n;
  }, [books, today, now]);

  // ---- timer ----
  useEffect(() => {
    if (!running) return;
    timerRef.current = window.setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
    };
  }, [running]);

  const stopAndLog = () => {
    setRunning(false);
    const pages = Math.max(1, Math.round(Number(pagesInput) || 1));
    if (book) onLogPages(book.id, pages);
    onToast(`Logged ${pages} page${pages === 1 ? '' : 's'} · ${fmtElapsed(elapsed)} of reading`, 'success');
    setElapsed(0);
  };

  // ---- e-book text ----
  useEffect(() => {
    setChapters([]);
    setChapterIdx(book?.ebook?.chapterIdx || 0);
    if (!book?.ebook) return;
    let alive = true;
    void getBookMedia(EBOOK_KEY(book.id)).then((raw) => {
      if (!alive || !raw) return;
      try {
        const parsed = JSON.parse(raw) as { chapters?: ParsedChapter[] };
        setChapters(parsed.chapters || []);
      } catch {
        /* ignore */
      }
    });
    return () => {
      alive = false;
    };
  }, [book?.id, book?.ebook]);

  const importEbook = async (file: File) => {
    if (!book) return;
    setImporting(true);
    try {
      const parsed = await parseEbookFile(file);
      const saved = await saveBookMedia(EBOOK_KEY(book.id), JSON.stringify({ chapters: parsed.chapters }));
      if (!saved) throw new Error('Storage is full — delete an old e-book or some page photos.');
      if (!book.title || book.title === 'Untitled') onUpdateBook(book.id, { title: parsed.title, author: parsed.author || book.author });
      onUpdateBook(book.id, {
        ebook: { id: `eb-${book.id}`, name: file.name, mediaId: EBOOK_KEY(book.id), mimeType: file.type || 'text/plain', sizeBytes: file.size, addedAt: new Date().toISOString(), chapterIdx: 0, charIdx: 0 },
        chapters: parsed.chapters.map((c, i) => ({ id: `ch-${i}`, title: c.title, startPage: 0, endPage: 0 })),
      });
      setChapters(parsed.chapters);
      setChapterIdx(0);
      onToast(`Imported "${parsed.title}" — ${parsed.chapters.length} chapters`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not import that file', 'warn');
    } finally {
      setImporting(false);
    }
  };

  // ---- AI: page analysis ----
  const analyzePage = useCallback(
    async (page: BookPagePhoto) => {
      if (!book || !page.mediaId || busy) return;
      setBusy(page.id);
      try {
        const src = (await getBookMedia(page.mediaId)) || '';
        const base64 = src.split(',')[1] || '';
        if (!base64) throw new Error('The page photo is missing — take it again.');
        const res = await aiRequest<{ text?: string; note?: string; suggestion?: string }>('/api/books/page', {
          imageBase64: base64,
          mimeType: src.match(/^data:([^;]+);/)?.[1] || 'image/jpeg',
          title: book.title,
          page: page.page,
        });
        onUpdatePage(book.id, page.id, { text: res.text || '', note: res.note ? `${res.note}${res.suggestion ? ` ${res.suggestion}` : ''}` : '' });
        setViewerPage((p) => (p && p.id === page.id ? { ...p, text: res.text || '', note: res.note ? `${res.note}${res.suggestion ? ` ${res.suggestion}` : ''}` : '' } : p));
        onToast('The coach read this page', 'success');
      } catch (err) {
        const reason = err instanceof AiError && err.code === 'no-key' ? ' — add an AI key in Settings' : '';
        onToast(`Could not read the page${reason}`, 'warn');
      } finally {
        setBusy(null);
      }
    },
    [book, busy, onUpdatePage, onToast]
  );

  const capturePage = async (file: File) => {
    if (!book) return;
    try {
      const src = await shrinkImage(file);
      const mediaId = `page:${book.id}:${Date.now()}`;
      const saved = await saveBookMedia(mediaId, src);
      if (!saved) throw new Error('Storage is full');
      const thumb = await thumbOf(src);
      const pageNo = (book.pages?.length ? Math.max(...book.pages.map((p) => p.page)) : book.currentPage || 0) + 1;
      onAddPage(book.id, { page: pageNo, mediaId, thumb });
      playSfx('capture');
      onToast(`Page ${pageNo} photographed — "Read this page" lets the coach see it`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not read that photo', 'warn');
    }
  };

  const openViewer = async (page: BookPagePhoto) => {
    setViewerPage(page);
    setViewerSrc(page.mediaId ? await getBookMedia(page.mediaId) : null);
  };

  // ---- AI: chapter guide ----
  const chapterText = (ch: BookChapter): string => {
    if (chapters.length) {
      const idx = book?.chapters?.findIndex((c) => c.id === ch.id) ?? -1;
      if (idx >= 0 && chapters[idx]) return chapters[idx].text;
    }
    const pages = (book?.pages || []).filter((p) => p.text && p.page >= ch.startPage && p.page <= ch.endPage).sort((a, b) => a.page - b.page);
    return pages.map((p) => `[page ${p.page}]\n${p.text}`).join('\n\n');
  };

  const writeGuide = async (ch: BookChapter) => {
    if (!book || busy) return;
    const text = chapterText(ch);
    if (!text) {
      onToast(chapters.length ? 'This chapter has no text' : 'No photographed pages with text in this page range yet', 'warn');
      return;
    }
    setBusy(ch.id);
    try {
      const res = await aiRequest<ChapterGuide>('/api/books/guide', { title: book.title, chapter: ch.title, text });
      const chaptersNext = (book.chapters || []).map((c) => (c.id === ch.id ? { ...c, guide: res } : c));
      onUpdateBook(book.id, { chapters: chaptersNext });
      setGuide({ chapterId: ch.id, guide: res });
      onToast('Chapter guide written', 'success');
    } catch (err) {
      onToast(err instanceof AiError && err.code === 'no-key' ? 'Add an AI key in Settings to get chapter guides' : 'The guide did not come back — try again', 'warn');
    } finally {
      setBusy(null);
    }
  };

  // ---- AI: ask the book ----
  const ask = async () => {
    if (!book || !question.trim() || busy) return;
    setBusy('ask');
    try {
      const parts: string[] = [];
      if (chapters.length && chapters[chapterIdx]) parts.push(`[chapter: ${chapters[chapterIdx].title}]\n${chapters[chapterIdx].text}`);
      for (const p of book.pages || []) if (p.text) parts.push(`[page ${p.page}]\n${p.text}`);
      const res = await aiRequest<{ answer: string; citations: string[] }>('/api/books/ask', { title: book.title, question: question.trim(), text: parts.join('\n\n').slice(0, 9000) });
      setAnswer({ q: question.trim(), a: res.answer, citations: res.citations || [] });
    } catch (err) {
      onToast(err instanceof AiError && err.code === 'no-key' ? 'Add an AI key in Settings to ask the book' : 'No answer came back — try again', 'warn');
    } finally {
      setBusy(null);
    }
  };

  // ---- agent commands ("analyze page 12 of Atomic Habits") ----
  useEffect(() => {
    if (!book) return;
    return on('bookCommand', (cmd) => {
      if (cmd.bookId && cmd.bookId !== book.id) setBookId(cmd.bookId);
      if (cmd.action === 'analyze') {
        setPane('pages');
        const page = (book.pages || []).find((p) => p.id === cmd.pageId) || book.pages?.[book.pages.length - 1];
        if (page) {
          void openViewer(page);
          void analyzePage(page);
        }
      } else if (cmd.action === 'guide') {
        setPane('chapters');
        const ch = cmd.chapterIdx !== undefined ? book.chapters?.[cmd.chapterIdx] : book.chapters?.[0];
        if (ch) void writeGuide(ch);
      } else {
        setPane('read');
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book?.id]);

  const removePage = async (page: BookPagePhoto) => {
    if (!book) return;
    if (page.mediaId) await deleteBookMedia(page.mediaId);
    onRemovePage(book.id, page.id);
    if (viewerPage?.id === page.id) setViewerPage(null);
  };

  // ================= render =================
  if (!book) {
    return (
      <div className="page-in space-y-4">
        <header className="rounded-3xl bg-gradient-to-br from-indigo-600 via-violet-600 to-fuchsia-600 text-white p-6 shadow-lg shadow-indigo-600/20">
          <p className="text-[11px] font-mono uppercase tracking-widest text-indigo-100 inline-flex items-center gap-1.5">
            <BookOpen className="w-3.5 h-3.5" /> Reading Studio
          </p>
          <h1 className="mt-1 text-2xl font-black tracking-tight">Your library, with a coach inside</h1>
          <p className="mt-1 text-sm text-indigo-100">Photograph pages of a paper book or import an e-book. The coach reads them with you — transcriptions, explanations, chapter guides and answers.</p>
          <div className="mt-4 flex gap-2">
            <span className={`${chip} bg-white/15 text-white`}>{pagesToday} pages today</span>
            <span className={`${chip} bg-white/15 text-white`}>goal {goal}</span>
            <span className={`${chip} bg-white/15 text-white`}>{readStreak}-day streak</span>
          </div>
        </header>

        <section className={card}>
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">Add a book</h2>
            <button type="button" onClick={() => setAdding((v) => !v)} className={primary}>
              <Plus className="w-4 h-4" /> {adding ? 'Close' : 'New book'}
            </button>
          </div>
          {adding && (
            <div className="grid gap-3 sm:grid-cols-[1fr_1fr_110px]">
              <input className={inputCls} placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
              <input className={inputCls} placeholder="Author" value={author} onChange={(e) => setAuthor(e.target.value)} />
              <input className={inputCls} placeholder="Pages" inputMode="numeric" value={totalPages} onChange={(e) => setTotalPages(e.target.value)} />
              <button type="button" className={`${primary} sm:col-span-3`} onClick={() => { if (!title.trim()) return; onAddBook(title, author, Number(totalPages) || 250); setTitle(''); setAuthor(''); setTotalPages('250'); setAdding(false); }}>
                Add to shelf
              </button>
            </div>
          )}
          {!books.length && <p className="text-sm text-slate-500 dark:text-slate-400">No books yet. Add the paper book on your desk, then photograph its pages — the coach reads every one.</p>}
        </section>

        <section className="grid gap-3 sm:grid-cols-2">
          {books.map((b) => {
            const pct = b.totalPages ? Math.round((b.currentPage / b.totalPages) * 100) : 0;
            return (
              <button key={b.id} type="button" onClick={() => setBookId(b.id)} className="group text-left rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-4 hover:border-indigo-300 dark:hover:border-indigo-500/50 transition">
                <div className="flex gap-3">
                  <div className="w-12 h-16 rounded-lg bg-gradient-to-br from-indigo-500 to-fuchsia-600 flex items-center justify-center text-white font-black text-lg shrink-0">{b.title.slice(0, 1).toUpperCase()}</div>
                  <div className="min-w-0 flex-1">
                    <p className="font-bold text-slate-900 dark:text-white truncate">{b.title}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{b.author}</p>
                    <div className="mt-2 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div className="h-full bg-indigo-500" style={{ width: `${pct}%` }} />
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{b.currentPage}/{b.totalPages} pages{b.ebook ? ` · e-book${b.chapters?.length ? ` · ${b.chapters.length} chapters` : ''}` : ''}{b.pages?.length ? ` · ${b.pages.length} photos` : ''}</p>
                  </div>
                </div>
              </button>
            );
          })}
        </section>
      </div>
    );
  }

  const pct = book.totalPages ? Math.round((book.currentPage / book.totalPages) * 100) : 0;
  const isEbook = Boolean(book.ebook);
  const currentChapter = chapters[chapterIdx];

  return (
    <div className="page-in space-y-4">
      <header className="rounded-3xl bg-gradient-to-br from-indigo-600 via-violet-600 to-fuchsia-600 text-white p-6 shadow-lg shadow-indigo-600/20">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <button type="button" onClick={() => setBookId(null)} className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-100 hover:text-white">
              <ArrowLeft className="w-3.5 h-3.5" /> Shelf
            </button>
            <h1 className="mt-1 text-2xl font-black tracking-tight truncate">{book.title}</h1>
            <p className="text-sm text-indigo-100 truncate">{book.author} · {isEbook ? `${chapters.length || book.chapters?.length || 0} chapters` : `${book.currentPage}/${book.totalPages} pages`}</p>
          </div>
          <button type="button" onClick={() => { if (window.confirm(`Delete "${book.title}"?`)) { onDeleteBook(book.id); setBookId(null); } }} className="rounded-xl bg-white/10 hover:bg-white/20 p-2" aria-label="Delete book">
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
        <div className="mt-3 h-2 rounded-full bg-white/20 overflow-hidden">
          <div className="h-full bg-white" style={{ width: `${pct}%` }} />
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <span className={`${chip} bg-white/15 text-white`}>{pagesToday} pages today</span>
          <span className={`${chip} bg-white/15 text-white`}>{readStreak}-day streak</span>
          {isEbook && <span className={`${chip} bg-white/15 text-white`}>e-book</span>}
        </div>
      </header>

      <div className="flex gap-1 p-1 rounded-2xl bg-slate-100 dark:bg-slate-900/60">
        {(
          [
            ['read', 'Read', BookOpen],
            ['pages', 'Pages', Camera],
            ['chapters', 'Chapters', Sparkles],
            ['ask', 'Ask', MessageCircleQuestion],
          ] as const
        ).map(([id, label, Icon]) => (
          <button key={id} type="button" onClick={() => setPane(id)} className={`flex-1 flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold ${pane === id ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-300 shadow-sm' : 'text-slate-500 dark:text-slate-400'}`}>
            <Icon className="w-3.5 h-3.5" /> {label}
          </button>
        ))}
      </div>

      {pane === 'read' && (
        <>
          <section className={card}>
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-slate-900 dark:text-white inline-flex items-center gap-2">
                <Clock className="w-4 h-4 text-indigo-500" /> Reading timer
              </h2>
              <span className="font-mono text-2xl font-bold text-indigo-600 dark:text-indigo-300 tabular-nums">{fmtElapsed(elapsed)}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {!running ? (
                <button type="button" onClick={() => setRunning(true)} className={primary}>
                  <Play className="w-4 h-4" /> Start reading
                </button>
              ) : (
                <button type="button" onClick={stopAndLog} className={`${btn} bg-rose-600 text-white hover:bg-rose-700`}>
                  <Square className="w-4 h-4" /> Stop & log pages
                </button>
              )}
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
                pages
                <input className="w-16 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F151D] px-2 py-1.5 text-sm text-center" inputMode="numeric" value={pagesInput} onChange={(e) => setPagesInput(e.target.value)} />
              </label>
            </div>
          </section>

          {isEbook ? (
            <section className={card}>
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-bold text-slate-900 dark:text-white truncate">{currentChapter?.title || book.title}</h2>
                <div className="flex items-center gap-1">
                  <button type="button" className={ghost.replace('px-4 py-2.5', 'px-2.5 py-1.5')} onClick={() => setFontSize((f) => Math.max(13, f - 1))} aria-label="Smaller text">A−</button>
                  <button type="button" className={ghost.replace('px-4 py-2.5', 'px-2.5 py-1.5')} onClick={() => setFontSize((f) => Math.min(26, f + 1))} aria-label="Larger text">A+</button>
                </div>
              </div>
              <div className="prose prose-sm dark:prose-invert max-w-none text-slate-800 dark:text-slate-200 leading-relaxed" style={{ fontSize }}>
                {(currentChapter?.text || '').split(/\n{2,}/).map((p, i) => (
                  <p key={i} className="mb-3">{p}</p>
                ))}
                {!chapters.length && <p className="text-sm text-slate-500">{importing ? 'Importing…' : 'Import an e-book (TXT, EPUB, HTML or Markdown) to read it here.'}</p>}
              </div>
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button type="button" disabled={chapterIdx <= 0} onClick={() => setChapterIdx((i) => Math.max(0, i - 1))} className={ghost}>
                  <ChevronLeft className="w-4 h-4" /> Previous
                </button>
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">{chapters.length ? `${chapterIdx + 1} / ${chapters.length}` : '—'}</span>
                <button type="button" disabled={chapterIdx >= chapters.length - 1} onClick={() => setChapterIdx((i) => Math.min(chapters.length - 1, i + 1))} className={ghost}>
                  Next <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </section>
          ) : (
            <section className={card}>
              <h2 className="font-bold text-slate-900 dark:text-white">Position</h2>
              <div className="flex items-center gap-2">
                <button type="button" className={ghost} onClick={() => onUpdateBook(book.id, { currentPage: Math.max(0, book.currentPage - 1) })}>−1</button>
                <input type="range" min={0} max={book.totalPages} value={book.currentPage} onChange={(e) => onUpdateBook(book.id, { currentPage: Number(e.target.value) })} className="flex-1 accent-indigo-600" aria-label="Current page" />
                <button type="button" className={ghost} onClick={() => onUpdateBook(book.id, { currentPage: Math.min(book.totalPages, book.currentPage + 1) })}>+1</button>
              </div>
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                <span>page {book.currentPage}</span>
                <span>{pct}%</span>
              </div>
              <button type="button" onClick={() => setPane('pages')} className={primary}>
                <Camera className="w-4 h-4" /> Photograph a page
              </button>
            </section>
          )}

          <label className={`${primary} cursor-pointer w-full`}>
            <FileUp className="w-4 h-4" /> {importing ? 'Importing…' : 'Import e-book (TXT · EPUB · HTML · MD)'}
            <input type="file" accept=".txt,.epub,.html,.htm,.xhtml,.md,text/plain,application/epub+zip" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importEbook(f); }} />
          </label>
        </>
      )}

      {pane === 'pages' && (
        <>
          <section className={card}>
            <h2 className="font-bold text-slate-900 dark:text-white inline-flex items-center gap-2">
              <Camera className="w-4 h-4 text-indigo-500" /> Photographed pages
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">Take a clear, straight photo of one page. The coach transcribes it, explains it and answers questions from it.</p>
            <label className={`${primary} cursor-pointer w-full`}>
              <Camera className="w-4 h-4" /> Add page photo
              <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void capturePage(f); }} />
            </label>
          </section>
          <div className="grid gap-3 grid-cols-2 sm:grid-cols-3">
            {[...(book.pages || [])].sort((a, b) => a.page - b.page).map((p) => (
              <button key={p.id} type="button" onClick={() => void openViewer(p)} className="text-left rounded-2xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-3 hover:border-indigo-300 dark:hover:border-indigo-500/50 transition">
                <div className="aspect-[3/4] rounded-xl bg-slate-100 dark:bg-slate-800 overflow-hidden mb-2">
                  {p.thumb ? <img src={p.thumb} alt={`Page ${p.page}`} className="w-full h-full object-cover" /> : <div className="w-full h-full flex items-center justify-center text-slate-400"><BookOpen className="w-6 h-6" /></div>}
                </div>
                <p className="text-xs font-bold text-slate-900 dark:text-white">Page {p.page}</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{p.text ? `read · ${p.text.length} chars` : 'not read yet'}</p>
              </button>
            ))}
            {!book.pages?.length && (
              <div className="col-span-full text-center text-sm text-slate-500 dark:text-slate-400 py-6 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700">No pages yet — photograph the page you are on.</div>
            )}
          </div>

          {viewerPage && (
            <section className="fixed inset-0 z-[70] bg-slate-950/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-3" role="dialog" aria-modal="true">
              <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-3xl bg-white dark:bg-[#121820] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-bold text-slate-900 dark:text-white">Page {viewerPage.page}</h3>
                  <div className="flex gap-1">
                    <button type="button" onClick={() => void analyzePage(viewerPage)} disabled={Boolean(busy)} className={primary}>
                      <ScanText className="w-4 h-4" /> {busy === viewerPage.id ? 'Reading…' : viewerPage.text ? 'Read again' : 'Read this page'}
                    </button>
                    <button type="button" onClick={() => void removePage(viewerPage)} className="rounded-xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 p-2" aria-label="Delete page">
                      <Trash2 className="w-4 h-4" />
                    </button>
                    <button type="button" onClick={() => setViewerPage(null)} className="rounded-xl bg-slate-100 dark:bg-slate-800 p-2" aria-label="Close">
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                {viewerSrc ? <img src={viewerSrc} alt={`Page ${viewerPage.page}`} className="w-full rounded-2xl border border-slate-200 dark:border-slate-800" /> : null}
                {viewerPage.text && (
                  <div className="space-y-2">
                    <p className="text-[11px] font-mono uppercase tracking-widest text-indigo-600 dark:text-indigo-400">Transcription</p>
                    <p className="text-sm text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">{viewerPage.text}</p>
                  </div>
                )}
                {viewerPage.note && (
                  <div className="rounded-2xl bg-indigo-50 dark:bg-indigo-950/40 p-3">
                    <p className="text-[11px] font-mono uppercase tracking-widest text-indigo-600 dark:text-indigo-400 inline-flex items-center gap-1"><Lightbulb className="w-3 h-3" /> Coach</p>
                    <p className="mt-1 text-sm text-slate-800 dark:text-slate-200">{viewerPage.note}</p>
                  </div>
                )}
                {viewerPage.text && <button type="button" className={ghost} onClick={() => { setPane('ask'); setViewerPage(null); setQuestion(`Explain page ${viewerPage.page}`); }}><MessageCircleQuestion className="w-4 h-4" /> Ask about this page</button>}
              </div>
            </section>
          )}
        </>
      )}

      {pane === 'chapters' && (
        <>
          <section className={card}>
            <h2 className="font-bold text-slate-900 dark:text-white inline-flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-indigo-500" /> Chapters & in-depth guides
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">{isEbook ? 'Each imported chapter gets a guide written from its own text.' : 'Map the page range of each chapter; the guide is written from the photographed pages in that range.'}</p>
            {!isEbook && (
              <ChapterForm
                onAdd={(ch) => onUpdateBook(book.id, { chapters: [...(book.chapters || []), { ...ch, id: `ch-${Date.now()}` }] })}
                nextStart={(book.chapters?.length ? Math.max(...book.chapters.map((c) => c.endPage)) : 0) + 1}
                maxPage={book.totalPages}
              />
            )}
          </section>
          <div className="space-y-2">
            {(book.chapters || []).map((ch, idx) => {
              const cached = ch.guide;
              const expanded = guide?.chapterId === ch.id;
              return (
                <div key={ch.id} className={card.replace('space-y-4', 'space-y-3')}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[11px] font-mono uppercase tracking-widest text-slate-400">Chapter {idx + 1}{!isEbook ? ` · pages ${ch.startPage}–${ch.endPage}` : ''}</p>
                      <h3 className="font-bold text-slate-900 dark:text-white truncate">{ch.title}</h3>
                    </div>
                    <div className="flex gap-1 shrink-0">
                      {cached && <button type="button" onClick={() => setGuide(expanded ? null : { chapterId: ch.id, guide: cached })} className={ghost}>{expanded ? 'Hide' : 'Guide'}</button>}
                      <button type="button" onClick={() => void writeGuide(ch)} disabled={Boolean(busy)} className={primary}>
                        <Sparkles className="w-4 h-4" /> {busy === ch.id ? 'Writing…' : cached ? 'Rewrite' : 'Write guide'}
                      </button>
                      <button type="button" onClick={() => onUpdateBook(book.id, { chapters: (book.chapters || []).filter((c) => c.id !== ch.id) })} className="rounded-xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 p-2" aria-label="Remove chapter">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  {isEbook && idx !== chapterIdx && <button type="button" onClick={() => { setChapterIdx(idx); setPane('read'); }} className="text-xs font-semibold text-indigo-600 dark:text-indigo-300">Read this chapter →</button>}
                  {expanded && cached && <GuideView g={cached} onSpeak={onSpeak} />}
                </div>
              );
            })}
            {!book.chapters?.length && <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-4">No chapters yet{isEbook ? '' : ' — add the first one above'}.</p>}
          </div>
        </>
      )}

      {pane === 'ask' && (
        <section className={card}>
          <h2 className="font-bold text-slate-900 dark:text-white inline-flex items-center gap-2">
            <MessageCircleQuestion className="w-4 h-4 text-indigo-500" /> Ask the book
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">Answers come from the pages you photographed and the chapters you imported.</p>
          <div className="flex gap-2">
            <input className={inputCls} placeholder="What is this chapter really saying?" value={question} onChange={(e) => setQuestion(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void ask()} />
            <button type="button" onClick={() => void ask()} disabled={Boolean(busy) || !question.trim()} className={primary}>{busy === 'ask' ? 'Thinking…' : 'Ask'}</button>
          </div>
          <div className="flex flex-wrap gap-2">
            {['Summarize what I have read so far', 'What should I do differently after this?', 'Quiz me on the key ideas'].map((q) => (
              <button key={q} type="button" onClick={() => setQuestion(q)} className="rounded-full border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:border-indigo-300">{q}</button>
            ))}
          </div>
          {answer && (
            <div className="rounded-2xl bg-indigo-50 dark:bg-indigo-950/40 p-4 space-y-2">
              <p className="text-xs font-semibold text-indigo-700 dark:text-indigo-300">{answer.q}</p>
              <p className="text-sm text-slate-800 dark:text-slate-200">{answer.a}</p>
              {answer.citations.length > 0 && <p className="text-xs text-slate-500 dark:text-slate-400 italic">“{answer.citations.join('” · “')}”</p>}
              <div className="flex gap-2">
                <button type="button" className={ghost} onClick={() => onSpeak(answer.a)}><Sparkles className="w-4 h-4" /> Read aloud</button>
                <button type="button" className={ghost} onClick={() => onAskCoach(`About the book "${book.title}": ${answer.q}`)}>Ask the coach too</button>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
};

function ChapterForm({ onAdd, nextStart, maxPage }: { onAdd: (ch: Omit<BookChapter, 'id'>) => void; nextStart: number; maxPage: number }) {
  const [title, setTitle] = useState('');
  const [start, setStart] = useState(String(nextStart));
  const [end, setEnd] = useState(String(Math.max(nextStart, Math.min(maxPage, nextStart + 19))));
  return (
    <div className="grid gap-2 sm:grid-cols-[1fr_90px_90px_auto]">
      <input className={inputCls} placeholder="Chapter title" value={title} onChange={(e) => setTitle(e.target.value)} />
      <input className={inputCls} placeholder="From" inputMode="numeric" value={start} onChange={(e) => setStart(e.target.value)} />
      <input className={inputCls} placeholder="To" inputMode="numeric" value={end} onChange={(e) => setEnd(e.target.value)} />
      <button type="button" className={primary} onClick={() => { if (!title.trim()) return; onAdd({ title: title.trim(), startPage: Math.max(1, Number(start) || 1), endPage: Math.max(1, Number(end) || 1) }); setTitle(''); }}>
        <Plus className="w-4 h-4" /> Add
      </button>
    </div>
  );
}

function GuideView({ g, onSpeak }: { g: ChapterGuide; onSpeak: (text: string) => void }) {
  return (
    <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
      <p className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed">{g.summary}</p>
      {g.keyPoints.length > 0 && (
        <div>
          <p className="text-[11px] font-mono uppercase tracking-widest text-slate-400">Key ideas</p>
          <ul className="mt-1 space-y-1 text-sm text-slate-700 dark:text-slate-300">{g.keyPoints.map((k, i) => <li key={i} className="flex gap-2"><span className="text-indigo-500">•</span>{k}</li>)}</ul>
        </div>
      )}
      {g.actions.length > 0 && (
        <div>
          <p className="text-[11px] font-mono uppercase tracking-widest text-slate-400">Apply it</p>
          <ul className="mt-1 space-y-1 text-sm text-slate-700 dark:text-slate-300">{g.actions.map((k, i) => <li key={i} className="flex gap-2"><span className="text-emerald-500">→</span>{k}</li>)}</ul>
        </div>
      )}
      {g.questions.length > 0 && (
        <div>
          <p className="text-[11px] font-mono uppercase tracking-widest text-slate-400">Reflect</p>
          <ul className="mt-1 space-y-1 text-sm text-slate-700 dark:text-slate-300">{g.questions.map((k, i) => <li key={i} className="flex gap-2"><span className="text-amber-500">?</span>{k}</li>)}</ul>
        </div>
      )}
      <button type="button" className={ghost} onClick={() => onSpeak(`${g.summary} ${g.keyPoints.slice(0, 3).join(' ')}`)}><Sparkles className="w-4 h-4" /> Listen to the guide</button>
    </div>
  );
}
