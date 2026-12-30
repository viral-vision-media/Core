import React, { useState } from 'react';
import { BookOpen, Camera, CheckCircle2, Plus, Trash2 } from 'lucide-react';
import { BookEntry } from '../types/core';
import { toDateKey } from '../utils/date';

interface BookTrackerCardProps {
  books: BookEntry[];
  dailyGoalPages?: number;
  onAddBook: (title: string, author: string, totalPages: number) => void;
  onLogPages: (bookId: string, pages: number, dateKey?: string) => void;
  onDeleteBook: (bookId: string) => void;
  onSnapBookProof?: () => void;
}

export const BookTrackerCard: React.FC<BookTrackerCardProps> = ({
  books,
  dailyGoalPages = 20,
  onAddBook,
  onLogPages,
  onDeleteBook,
  onSnapBookProof,
}) => {
  const [showAdd, setShowAdd] = useState(false);
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [totalPages, setTotalPages] = useState('250');

  const today = toDateKey();
  const pagesToday = books.reduce(
    (sum, b) =>
      sum + b.logs.filter((l) => l.date === today).reduce((s, l) => s + l.pages, 0),
    0
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    onAddBook(title, author, Number(totalPages) || 250);
    setTitle('');
    setAuthor('');
    setTotalPages('250');
    setShowAdd(false);
  };

  return (
    <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[11px] font-mono uppercase tracking-widest text-indigo-600 dark:text-indigo-400 inline-flex items-center gap-1.5">
            <BookOpen className="w-3.5 h-3.5" />
            Daily Reading Habit · {pagesToday}/{dailyGoalPages} pages today
          </p>
          <h2 className="mt-1 text-lg font-bold text-slate-900 dark:text-white">
            Book Reading Shelf
          </h2>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onSnapBookProof && (
            <button
              type="button"
              onClick={onSnapBookProof}
              className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Camera className="w-3.5 h-3.5 text-teal-500" />
              Book Proof
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="h-9 px-3 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Book
          </button>
        </div>
      </div>

      {showAdd && (
        <form
          onSubmit={handleSubmit}
          className="rounded-2xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200 dark:border-slate-800 p-4 grid grid-cols-1 sm:grid-cols-12 gap-2.5"
        >
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Book title (e.g. Meditations)…"
            className="sm:col-span-5 h-10 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
          />
          <input
            type="text"
            value={author}
            onChange={(e) => setAuthor(e.target.value)}
            placeholder="Author"
            className="sm:col-span-3 h-10 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
          />
          <input
            type="number"
            min={10}
            value={totalPages}
            onChange={(e) => setTotalPages(e.target.value)}
            placeholder="Pages"
            className="sm:col-span-2 h-10 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-white"
          />
          <button
            type="submit"
            className="sm:col-span-2 h-10 rounded-xl bg-indigo-600 text-white text-xs font-bold"
          >
            Save
          </button>
        </form>
      )}

      {books.length === 0 ? (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Add the book you are reading right now so your daily reading reminder and pages stay tracked.
        </p>
      ) : (
        <div className="space-y-3">
          {books.map((book) => {
            const pct = Math.min(
              100,
              Math.round((book.currentPage / Math.max(1, book.totalPages)) * 100)
            );
            const todayBookPages = book.logs
              .filter((l) => l.date === today)
              .reduce((s, l) => s + l.pages, 0);
            return (
              <div
                key={book.id}
                className="rounded-2xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200/80 dark:border-slate-800 p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                        {book.title}
                      </p>
                      {book.completed && (
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                      )}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      {book.author} · {book.currentPage}/{book.totalPages} pages ({pct}%)
                      {todayBookPages > 0 ? ` · +${todayBookPages} today` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteBook(book.id)}
                    aria-label="Delete book"
                    className="p-1.5 text-slate-400 hover:text-rose-500 shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      book.completed ? 'bg-emerald-500' : 'bg-indigo-500'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>

                {!book.completed && (
                  <div className="flex flex-wrap items-center gap-2">
                    {[5, 10, 20].map((pg) => (
                      <button
                        key={pg}
                        type="button"
                        onClick={() => onLogPages(book.id, pg, today)}
                        className="h-9 px-3 rounded-xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-700 text-xs font-mono font-semibold text-slate-800 dark:text-slate-200 hover:border-indigo-500 whitespace-nowrap shrink-0"
                      >
                        +{pg} pages
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
