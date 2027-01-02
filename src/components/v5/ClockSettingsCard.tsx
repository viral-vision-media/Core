import React, { useCallback, useState } from 'react';
import { Clock, Crosshair, Loader2, MapPin, RefreshCw, Trash2, Wifi, WifiOff } from 'lucide-react';
import type { CoreData, UserSettings } from '../../types/core';
import { clockStatusText, currentZone, currentZoneSource, detectZone, now as clockNow, syncNetworkTime, useNetClock, wallOf, zoneLabel, zoneOffsetText, zoneSourceName, type NetClockStatus } from '../../utils/clock';
import { createSeedData } from '../../data/seed';
import { SinceTimer } from './SinceTimer';

interface ClockSettingsCardProps {
  data: CoreData;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  onToast?: (text: string) => void;
  onRemovePrebuilt?: () => Record<string, number>;
}

/** True when any of the fixed-id items earlier versions auto-loaded are still present. */
export function hasPrebuiltItems(data: CoreData): boolean {
  const ids = new Set<string>();
  const collect = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(collect);
    else if (value && typeof value === 'object') {
      const v = value as { id?: unknown };
      if (typeof v.id === 'string') ids.add(v.id);
    }
  };
  const seed = createSeedData();
  [seed.habits, seed.reminders, seed.quitHabits, seed.healthBoosters, seed.customAlarms, seed.tasks, seed.routines, seed.goals].forEach(collect);
  const lists: Array<Array<{ id: string }> | undefined> = [data.habits, data.reminders, data.quitHabits, data.healthBoosters, data.customAlarms, data.tasks, data.routines, data.goals];
  return lists.some((list) => (list || []).some((x) => ids.has(x.id)));
}

/** Short heading of the network-time tile; `clockStatusText` supplies the detail line under it. */
function netClockTitle(status: NetClockStatus): string {
  switch (status.state) {
    case 'syncing':
      return 'Syncing…';
    case 'synced':
      return 'Synced';
    case 'offline':
      return status.corrected ? 'Offline — last sync kept' : 'Not synced';
    case 'disabled':
      return 'Off';
    default:
      return status.corrected ? 'Synced earlier' : 'Not synced';
  }
}

/**
 * v5 Settings → Clock & location. The clock follows the user's location (GPS → time zone, offline)
 * and is corrected with network time, so reminders fire at the right moment even when the phone's
 * clock or zone setting is wrong. Every option can be turned off.
 */
export const ClockSettingsCard: React.FC<ClockSettingsCardProps> = ({ data, onUpdateSettings, onToast, onRemovePrebuilt }) => {
  const [busy, setBusy] = useState(false);
  const [zone, setZone] = useState(() => currentZone());
  const [source, setSource] = useState(() => currentZoneSource());
  // v10: the live network-clock state — it re-renders the moment a sync starts, lands or fails.
  const net = useNetClock();
  const netLive = net.state === 'synced' || net.state === 'syncing' || net.corrected;
  const autoZone = data.settings.clockMode !== 'device';
  const netSync = data.settings.networkTimeSync !== false;
  const prebuilt = Boolean(onRemovePrebuilt) && hasPrebuiltItems(data);

  const reDetect = useCallback(async () => {
    setBusy(true);
    try {
      const [z, ok] = await Promise.all([detectZone(autoZone), syncNetworkTime(netSync)]);
      setZone(z.zone);
      setSource(z.source);
      const patch: Partial<UserSettings> = { timeZone: z.zone };
      if (z.lat !== null && z.lon !== null) {
        patch.locationLat = z.lat;
        patch.locationLon = z.lon;
        patch.locationDetectedAt = clockNow().toISOString();
      }
      onUpdateSettings(patch);
      onToast?.(z.source === 'gps' ? `Location found — time zone ${z.zone}` : ok ? 'Could not read location — using the device zone' : 'Location unavailable — using the device zone');
    } finally {
      setBusy(false);
    }
  }, [autoZone, onUpdateSettings, onToast]);

  const toggleZone = (next: boolean) => {
    onUpdateSettings({ clockMode: next ? 'auto' : 'device' });
    if (!next) setZone(currentZone());
    void reDetect();
  };

  const toggleSync = (next: boolean) => {
    onUpdateSettings({ networkTimeSync: next });
    void syncNetworkTime(next);
  };

  const removePrebuilt = () => {
    const removed = onRemovePrebuilt?.() || {};
    const total = Object.values(removed).reduce((a, b) => a + b, 0);
    onToast?.(total ? `Removed ${total} prebuilt item${total === 1 ? '' : 's'}` : 'No prebuilt items found');
  };

  const Row = ({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) => (
    <div className="flex items-start justify-between gap-3 py-2.5">
      <div className="min-w-0">
        <p className="text-sm font-medium text-slate-800 dark:text-slate-100">{label}</p>
        <p className="text-[11px] text-slate-500 dark:text-slate-400">{hint}</p>
      </div>
      <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className={`shrink-0 w-11 h-6 rounded-full transition-colors p-0.5 mt-0.5 ${checked ? 'bg-teal-600 dark:bg-teal-500' : 'bg-slate-300 dark:bg-slate-700'}`}>
        <span className={`block h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-5' : 'translate-x-0'}`} />
      </button>
    </div>
  );

  return (
    <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3" aria-label="Clock and location">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-48">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white inline-flex items-center gap-2">
            <Clock className="w-4 h-4 text-teal-500" />Clock & location
          </h2>
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/70 px-3 py-2">
            <SinceTimer sinceIso={data.settings.installedAt} label="You have been building with Core for" tone="teal" size="sm" />
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Core reads the time zone from your location and corrects the clock with network time — so reminders fire at the right moment even if the phone's clock is wrong.</p>
        </div>
        <button type="button" onClick={() => void reDetect()} disabled={busy} className="shrink-0 h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-[11px] font-semibold inline-flex items-center gap-1.5 hover:border-teal-500/50 disabled:opacity-60 active:scale-95">
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}Re-detect
        </button>
      </div>

      <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/70 p-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <p className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400 inline-flex items-center gap-1"><MapPin className="w-3 h-3" />Time zone</p>
          <p className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-white truncate" title={zoneLabel(zone)}>{zone.split('/').pop()?.replace(/_/g, ' ')}</p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400">{zoneOffsetText(zone)} · {zoneSourceName(source)}</p>
        </div>
        <div>
          <p className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">{netLive ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}Network time</p>
          <p className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-white">{netClockTitle(net)}</p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400">{clockStatusText(net)}</p>
        </div>
        <div>
          <p className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400 inline-flex items-center gap-1"><Crosshair className="w-3 h-3" />Last check</p>
          <p className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-white">{data.settings.locationDetectedAt ? wallOf(new Date(data.settings.locationDetectedAt)).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—'}</p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400">{data.settings.locationLat != null ? `${data.settings.locationLat.toFixed(2)}, ${data.settings.locationLon?.toFixed(2)}` : 'Location kept on this device only'}</p>
        </div>
      </div>

      <div className="divide-y divide-slate-100 dark:divide-slate-800">
        <Row label="Use location for time zone" hint="GPS → time zone, resolved on the phone. Off: use the phone's own zone." checked={autoZone} onChange={toggleZone} />
        <Row label="Correct the clock with network time" hint="Fixes a phone set to the wrong time. Needs one small request; cached afterwards." checked={netSync} onChange={toggleSync} />
        <Row label="Track missed reminders" hint="A reminder counts as missed a few minutes after its time if it was not done." checked={data.settings.missedTracking !== false} onChange={(v) => onUpdateSettings({ missedTracking: v })} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <p className="text-xs font-medium text-slate-800 dark:text-slate-100">Mark as missed after</p>
        <select value={data.settings.missedGraceMinutes || 15} onChange={(e) => onUpdateSettings({ missedGraceMinutes: Number(e.target.value) })} className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0D131B] text-xs" aria-label="Missed grace minutes">
          {[5, 10, 15, 30, 60].map((m) => <option key={m} value={m}>{m} minutes</option>)}
        </select>
      </div>

      {prebuilt && (
        <div className="rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-amber-800 dark:text-amber-200">Prebuilt sample items found</p>
            <p className="text-[11px] text-amber-700/90 dark:text-amber-200/70">An earlier version added demo habits, reminders, quit clocks or boosters. Remove them in one tap — anything you created yourself stays.</p>
          </div>
          <button type="button" onClick={removePrebuilt} className="shrink-0 h-9 px-3 rounded-xl bg-amber-600 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 active:scale-95">
            <Trash2 className="w-3.5 h-3.5" />Remove prebuilt
          </button>
        </div>
      )}
      <p className="text-[10px] text-slate-400 dark:text-slate-500">Coordinates stay on this device and are never sent anywhere. The time zone lookup works offline.</p>
    </section>
  );
};
