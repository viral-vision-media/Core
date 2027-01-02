/**
 * v3 backups (Settings): automatic local snapshots with one-tap restore, CSV export and the
 * printable monthly report. API keys and the PIN are not part of CoreData and never get copied.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { FileDown, FileText, History, Printer, RotateCcw, Save, Trash2, X } from 'lucide-react';
import type { CoreData } from '../../types/core';
import { buildDataExport, downloadText, exportFilename } from '../../utils/csv';
import { formatFullDate, formatTime12h, getLastNDays, toDateKey } from '../../utils/date';
import { wallOf } from '../../utils/clock';
import { monthKeyOf, monthLabel, monthReport, previousMonthKey } from '../../utils/reportData';
import { deleteSnapshot, listSnapshots, readSnapshot, saveSnapshot, type SnapshotMeta } from '../../utils/snapshots';
import { Btn, Meter, V3Card } from './v3ui';

export interface BackupsCardProps {
  data: CoreData;
  onRestore: (raw: unknown) => void;
  onToast: (text: string, kind?: 'info' | 'success' | 'warn') => void;
}

export const BackupsCard: React.FC<BackupsCardProps> = ({ data, onRestore, onToast }) => {
  const [snapshots, setSnapshots] = useState<SnapshotMeta[]>([]);
  const [busy, setBusy] = useState(false);
  const [showReport, setShowReport] = useState(false);

  const refresh = useCallback(() => {
    void listSnapshots().then(setSnapshots);
  }, []);
  useEffect(() => {
    refresh();
  }, [refresh]);

  const saveNow = async () => {
    setBusy(true);
    const meta = await saveSnapshot(data, true);
    setBusy(false);
    refresh();
    onToast(meta ? `Snapshot saved (${Math.round(meta.bytes / 1024)} KB)` : 'Could not save a snapshot on this device', meta ? 'success' : 'warn');
  };

  const restore = async (key: string) => {
    setBusy(true);
    const raw = await readSnapshot(key);
    setBusy(false);
    if (!raw) {
      onToast('That snapshot could not be read.', 'warn');
      return;
    }
    onRestore(raw);
    onToast('Snapshot restored', 'success');
  };

  const remove = async (key: string) => {
    await deleteSnapshot(key);
    refresh();
  };

  const exportCsv = () => {
    const today = toDateKey();
    const ok = downloadText(exportFilename('export', today), buildDataExport(data, today));
    onToast(ok ? 'CSV exported' : 'Export is not available here', ok ? 'success' : 'warn');
  };

  return (
    <>
      <V3Card title="Backups & export" icon={<History className="w-4 h-4 text-sky-500" />}>
        <p className="text-xs text-slate-500 dark:text-slate-400">One snapshot of everything is saved automatically each day you open Core (last 14 days), on this device only. API keys and the PIN are never included.</p>
        <div className="flex flex-wrap gap-2">
          <Btn onClick={() => void saveNow()} disabled={busy}><Save className="w-3.5 h-3.5" /> Save snapshot now</Btn>
          <Btn tone="ghost" onClick={exportCsv}><FileDown className="w-3.5 h-3.5" /> Export CSV</Btn>
          <Btn tone="ghost" onClick={() => setShowReport(true)}><Printer className="w-3.5 h-3.5" /> Monthly report</Btn>
        </div>
        {snapshots.length === 0 ? (
          <p className="text-xs text-slate-400 dark:text-slate-500">No snapshots yet — they appear from your second day, or save one now.</p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {snapshots.map((s) => (
              <li key={s.key} className="flex items-center gap-2 py-2">
                <span className="flex-1 min-w-0">
                  <span className="block text-xs font-semibold text-slate-900 dark:text-white">{s.manual ? 'Manual' : 'Automatic'} · {formatFullDate(s.date)}</span>
                  <span className="block text-[10px] font-mono text-slate-400">{formatTime12h(wallOf(new Date(s.savedAt)))} · {Math.max(1, Math.round(s.bytes / 1024))} KB</span>
                </span>
                <Btn small tone="ghost" onClick={() => void restore(s.key)} disabled={busy} title="Restore this snapshot"><RotateCcw className="w-3.5 h-3.5" /> Restore</Btn>
                <button type="button" onClick={() => void remove(s.key)} aria-label="Delete snapshot" className="p-1.5 text-slate-400 hover:text-rose-500 rounded-lg"><Trash2 className="w-3.5 h-3.5" /></button>
              </li>
            ))}
          </ul>
        )}
      </V3Card>
      {showReport && <MonthlyReport data={data} onClose={() => setShowReport(false)} />}
    </>
  );
};

/** Recent months the report can show (current first). */
function recentMonths(count = 6): string[] {
  const keys: string[] = [monthKeyOf()];
  while (keys.length < count) keys.push(previousMonthKey(keys[keys.length - 1]));
  return keys;
}

export const MonthlyReport: React.FC<{ data: CoreData; onClose: () => void }> = ({ data, onClose }) => {
  const months = recentMonths();
  const [month, setMonth] = useState(months[0]);
  const report = monthReport(data, month, toDateKey());
  const isNative = Boolean((window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.());

  useEffect(() => {
    // Lets the print stylesheet hide everything but this report.
    document.documentElement.classList.add('print-report');
    return () => document.documentElement.classList.remove('print-report');
  }, []);

  return (
    <div className="report-print fixed inset-0 z-[85] overflow-y-auto bg-white text-slate-900 p-4 sm:p-8" role="dialog" aria-modal="true" aria-label="Monthly report">
      <div className="max-w-3xl mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-5" data-print-hide="">
          <p className="text-sm font-bold inline-flex items-center gap-2"><FileText className="w-4 h-4 text-teal-600" /> Monthly report</p>
          <div className="flex items-center gap-2">
            <select value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month" className="h-9 px-3 rounded-xl border border-slate-200 text-xs font-medium">
              {months.map((m) => (<option key={m} value={m}>{monthLabel(m)}</option>))}
            </select>
            <button type="button" onClick={() => window.print()} className="h-9 px-3 rounded-xl bg-teal-600 text-white text-xs font-semibold inline-flex items-center gap-1.5"><Printer className="w-3.5 h-3.5" /> Print / Save PDF</button>
            <button type="button" onClick={onClose} aria-label="Close report" className="h-9 w-9 rounded-xl border border-slate-200 flex items-center justify-center text-slate-600"><X className="w-4 h-4" /></button>
          </div>
        </div>
        {isNative && <p className="mb-4 text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2" data-print-hide="">Printing is not available inside the APK — use the web app (Chrome menu → Print) or export the CSV instead.</p>}

        <header className="border-b-2 border-slate-900 pb-4 mb-6">
          <p className="text-[10px] font-mono uppercase tracking-[0.3em] text-slate-500">Core — Discipline report</p>
          <h1 className="text-2xl font-bold tracking-tight">{report.label}</h1>
          <p className="text-xs text-slate-500 mt-1">{data.settings.name} · {report.loggedDays} of {report.days.length} days logged · generated {formatFullDate(toDateKey())}</p>
        </header>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
          {[
            ['Avg score', report.avgScore || '—'],
            ['Best day', report.bestScore || '—'],
            ['Habits done', `${Math.round(report.habitCompletion * 100)}%`],
            ['Check-in days', String(report.checkinDays)],
            ['Water / day', `${Math.round(report.waterAvgMl)} ml`],
            ['Training', `${report.workoutTotalMin} min`],
            ['Focus', `${report.focusTotalMin} min`],
            ['Pages read', String(report.pagesTotal)],
            ['Sleep / night', `${report.sleepAvgHours || '—'} h`],
            ['Money spent', `${report.expensesTotal}`],
            ['Stakes', `${report.stakesKept} kept / ${report.stakesBroke} broke`],
            ['Fasts on target', String(report.fastDays)],
          ].map(([k, v]) => (
            <div key={k} className="border border-slate-200 rounded-xl p-3">
              <p className="text-[9px] font-semibold uppercase tracking-wider text-slate-400">{k}</p>
              <p className="text-base font-bold mt-0.5">{v}</p>
            </div>
          ))}
        </div>

        <section className="mb-6">
          <h2 className="text-sm font-bold mb-2">Habits</h2>
          {report.habits.length === 0 ? (
            <p className="text-xs text-slate-500">No habits tracked this month.</p>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-400 border-b border-slate-200">
                  <th className="py-1.5 font-semibold">Habit</th>
                  <th className="py-1.5 font-semibold w-40">Done</th>
                  <th className="py-1.5 font-semibold w-20 text-right">%</th>
                </tr>
              </thead>
              <tbody>
                {report.habits.map((h) => (
                  <tr key={h.title} className="border-b border-slate-100">
                    <td className="py-1.5 font-medium">{h.title}</td>
                    <td className="py-1.5"><Meter ratio={h.days ? h.done / h.days : 0} className="w-36 inline-block align-middle" /></td>
                    <td className="py-1.5 text-right font-mono">{h.pct}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="mb-6">
          <h2 className="text-sm font-bold mb-2">Streaks</h2>
          {report.streaks.length === 0 ? <p className="text-xs text-slate-500">—</p> : (
            <ul className="text-xs space-y-1">
              {report.streaks.map((s) => (<li key={s.title} className="flex justify-between border-b border-slate-100 py-1"><span>{s.title}</span><span className="font-mono">{s.current} d (best {s.best})</span></li>))}
            </ul>
          )}
        </section>

        <footer className="text-[10px] text-slate-400 border-t border-slate-200 pt-3">
          Last 14 days logged: {getLastNDays(toDateKey(), 14).filter((d) => data.dailyLogs[d]).length} · Weekly reviews this month: {report.reviews} · General self-tracking only, not medical advice.
        </footer>
      </div>
    </div>
  );
};
