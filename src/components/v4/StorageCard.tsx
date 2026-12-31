import React, { useCallback, useEffect, useState } from 'react';
import { HardDrive, LoaderCircle, Music, Sparkles, Trash2 } from 'lucide-react';
import type { CoreData } from '../../types/core';
import { deleteMusicAudio, deleteProofImage, getPhoneStorageStats } from '../../utils/mediaDb';
import { listSnapshots, deleteSnapshot } from '../../utils/snapshots';

interface StorageCardProps {
  data: CoreData;
  onRemoveTrack: (id: string) => void;
  onDeleteProof: (id: string) => void;
  onClearAiLines: () => void;
  onToast?: (text: string, kind?: 'info' | 'success' | 'warn') => void;
}

const mb = (bytes: number) => `${(bytes / 1048576).toFixed(bytes > 10 * 1048576 ? 0 : 1)} MB`;

/** v4: what the app keeps on the phone, with safe two-tap cleanup for the heavy media. */
export function StorageCard({ data, onRemoveTrack, onDeleteProof, onClearAiLines, onToast }: StorageCardProps) {
  const [info, setInfo] = useState<{ usage: number; quota: number; local: number; proofs: number; songs: number; snaps: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);

  const load = useCallback(async () => {
    let usage = 0;
    let quota = 0;
    try {
      if (navigator.storage?.estimate) {
        const est = await navigator.storage.estimate();
        usage = est.usage || 0;
        quota = est.quota || 0;
      }
    } catch {
      // private mode / old WebView — the rest still loads
    }
    let local = 0;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('core')) local += (localStorage.getItem(k) || '').length * 2;
      }
    } catch {
      // ignore
    }
    const phone = await getPhoneStorageStats().catch(() => null);
    const snaps = await listSnapshots().catch(() => []);
    setInfo({ usage, quota, local, proofs: phone?.proofCount || 0, songs: phone?.songCount || 0, snaps: snaps.length });
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const tracks = data.musicTracks || [];
  const trackBytes = tracks.reduce((n, t) => n + (t.sizeBytes || 0), 0);
  const proofCount = (data.proofs || []).length;
  const aiLines = Object.values(data.aiLines?.days || {}).reduce((n, d) => n + Object.keys(d || {}).length, 0);

  const run = async (key: string, fn: () => Promise<void> | void, doneMsg: string) => {
    if (confirm !== key) {
      setConfirm(key);
      return;
    }
    setConfirm(null);
    setBusy(key);
    try {
      await fn();
      onToast?.(doneMsg, 'success');
    } catch {
      onToast?.('Could not finish that cleanup.', 'warn');
    }
    setBusy(null);
    void load();
  };

  const rows: Array<{ key: string; label: string; value: string; icon: typeof Music; action?: () => void }> = [];
  if (info) {
    rows.push({ key: 'local', label: 'Core data (records, settings)', value: mb(info.local * 1048576), icon: HardDrive });
    rows.push({ key: 'music', label: 'Music files', value: tracks.length ? `${tracks.length} tracks · ${mb(trackBytes)}` : 'none', icon: Music, ...(tracks.length ? { action: () => void run('music', async () => { for (const t of tracks) { await deleteMusicAudio(t.id); onRemoveTrack(t.id); } }, 'All music files deleted.') } : {}) });
    rows.push({ key: 'proofs', label: 'Proof photos', value: proofCount ? `${proofCount} photos` : 'none', icon: Sparkles, ...(proofCount ? { action: () => void run('proofs', async () => { for (const p of data.proofs || []) { await deleteProofImage(p.id); onDeleteProof(p.id); } }, 'Proof photos deleted.') } : {}) });
    rows.push({ key: 'snaps', label: 'Backup snapshots (auto)', value: `${info.snaps} kept`, icon: HardDrive, ...(info.snaps ? { action: () => void run('snaps', async () => { for (const s of await listSnapshots()) await deleteSnapshot(s.key); }, 'Snapshot history cleared.') } : {}) });
    rows.push({ key: 'ai', label: 'Pre-written AI coach lines', value: aiLines ? `${aiLines} lines` : 'none', icon: Sparkles, ...(aiLines ? { action: () => void run('ai', () => onClearAiLines(), 'AI line cache cleared.') } : {}) });
    if (info.usage) rows.push({ key: 'device', label: 'App storage on this phone', value: `${mb(info.usage)} used${info.quota ? ` of ${mb(info.quota)} allowed` : ''}`, icon: HardDrive });
  }

  return (
    <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3" aria-label="Storage">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-slate-900 dark:text-white">Storage on this phone</h2>
        {!info && <LoaderCircle className="w-4 h-4 animate-spin text-slate-400" />}
      </div>
      <p className="text-xs text-slate-500 dark:text-slate-400 -mt-1">Nothing leaves the device. The first tap on a delete button arms it; the second tap runs it.</p>
      <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
        {rows.map((r) => (
          <li key={r.key} className="flex items-center gap-3 py-2.5">
            <r.icon className="w-4 h-4 text-slate-400 shrink-0" />
            <span className="text-sm text-slate-800 dark:text-slate-100 flex-1 min-w-0 truncate">{r.label}</span>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums shrink-0">{r.value}</span>
            {r.action && (
              <button
                type="button"
                onClick={r.action}
                disabled={busy === r.key}
                aria-label={`${confirm === r.key ? 'Tap again to delete' : 'Delete'} ${r.label.toLowerCase()}`}
                className={`h-9 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 transition ${
                  confirm === r.key ? 'bg-rose-600 text-white' : 'text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                }`}
              >
                {busy === r.key ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                {confirm === r.key ? 'Sure?' : 'Delete'}
              </button>
            )}
          </li>
        ))}
        {info && !rows.length && <li className="text-xs text-slate-400 py-2">Storage details are not available on this device.</li>}
      </ul>
    </section>
  );
}
