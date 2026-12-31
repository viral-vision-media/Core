import React, { useCallback, useEffect, useState } from 'react';
import { Bell, BatteryCharging, Check, Clock, Mic, RefreshCw, ShieldCheck, Smartphone, X } from 'lucide-react';
import { isNativeApp } from '../services/ai';
import { getNotificationPermission, requestNotificationPermission } from '../services/native';
import {
  canScheduleExactAlarms,
  hasUsageAccess,
  isIgnoringBatteryOptimizations,
  requestExactAlarms,
  requestIgnoreBatteryOptimization,
  requestUsageAccess,
} from '../services/nativeDevice';

type Status = 'granted' | 'denied' | 'prompt' | 'checking' | 'unsupported';

interface Row {
  id: string;
  title: string;
  hint: string;
  icon: React.ReactNode;
  status: Status;
  /** Action that opens the system prompt / settings page (re-check after the user returns). */
  request: () => Promise<unknown>;
  /** Only meaningful on the Android app. */
  nativeOnly?: boolean;
}

async function browserPermission(name: string): Promise<Status> {
  try {
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) return 'unsupported';
    const res = await navigator.permissions.query({ name: name as PermissionName });
    return (res.state as Status) || 'prompt';
  } catch {
    return 'unsupported';
  }
}

/** Android Permissions Center — every permission the 24/7 coach relies on, with status + one-tap request. */
export const PermissionsCenter: React.FC = () => {
  const native = isNativeApp();
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const measure = useCallback(async (): Promise<Row[]> => {
    const [notif, exact, battery, usage, mic, geo] = await Promise.all([
      getNotificationPermission(),
      native ? canScheduleExactAlarms() : Promise.resolve(true),
      native ? isIgnoringBatteryOptimizations() : Promise.resolve(true),
      native ? hasUsageAccess() : Promise.resolve(false),
      browserPermission('microphone'),
      browserPermission('geolocation'),
    ]);
    return [
      { id: 'notif', title: 'Notifications & alerts', hint: 'Reminders, alarms and AI nudges reach you when the screen is off', icon: <Bell className="w-4 h-4 text-teal-500" />, status: notif as Status, request: requestNotificationPermission },
      { id: 'exact', title: 'Exact alarms', hint: 'Hard alarms ring at the exact minute on Android 12+', icon: <Clock className="w-4 h-4 text-rose-500" />, status: exact ? 'granted' : 'prompt', request: requestExactAlarms, nativeOnly: true },
      { id: 'battery', title: 'Run with screen off (battery)', hint: 'Lets the coach keep working when the phone is idle — the 24/7 switch', icon: <BatteryCharging className="w-4 h-4 text-emerald-500" />, status: battery ? 'granted' : 'prompt', request: requestIgnoreBatteryOptimization, nativeOnly: true },
      { id: 'usage', title: 'Usage access (Phone Reality)', hint: 'Shows how long other apps were used and warns at your limits', icon: <Smartphone className="w-4 h-4 text-sky-500" />, status: usage ? 'granted' : 'prompt', request: requestUsageAccess, nativeOnly: true },
      { id: 'mic', title: 'Microphone', hint: 'Voice Talk, live voice coach and voice answers', icon: <Mic className="w-4 h-4 text-violet-500" />, status: mic, request: () => navigator.mediaDevices?.getUserMedia({ audio: true }).then((s) => s.getTracks().forEach((t) => t.stop())) },
      { id: 'geo', title: 'Location (weather only)', hint: 'Used once for the weather forecast, never stored', icon: <ShieldCheck className="w-4 h-4 text-amber-500" />, status: geo, request: () => Promise.resolve() },
    ];
  }, [native]);

  const refresh = useCallback(() => {
    setRows((r) => r.map((x) => ({ ...x, status: 'checking' as Status })));
    void measure().then(setRows);
  }, [measure]);

  useEffect(() => {
    refresh();
    const onVis = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [refresh]);

  const act = async (row: Row) => {
    setBusy(row.id);
    try {
      await row.request();
    } catch {
      // User dismissed — status re-reads below.
    }
    window.setTimeout(refresh, 900);
    setBusy(null);
  };

  const grantedCount = rows.filter((r) => r.status === 'granted').length;
  const relevant = rows.filter((r) => !r.nativeOnly || native);

  return (
    <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4" aria-label="Permissions Center">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white inline-flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-teal-500" />
            Permissions Center
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
            {native ? 'Everything the 24/7 coach needs — granted in one place. Core asked for the essentials once on first launch; you can re-open any system dialog here.' : 'On the web, permissions are asked by the browser when a feature is used. The Android app has a full Permissions Center for battery, exact alarms and usage access.'}
          </p>
        </div>
        <div className="text-right shrink-0">
          <p className="text-lg font-bold tabular-nums text-slate-900 dark:text-white">{grantedCount}/{relevant.length}</p>
          <p className="text-[10px] text-slate-500">granted</p>
          <button type="button" onClick={refresh} aria-label="Re-check permissions" className="mt-1 p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500">
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
      <ul className="divide-y divide-slate-100 dark:divide-slate-800">
        {relevant.map((row) => (
          <li key={row.id} className="py-2.5 flex items-center gap-3">
            <span className="h-8 w-8 rounded-lg bg-slate-50 dark:bg-[#0D131B] flex items-center justify-center shrink-0">{row.icon}</span>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-semibold text-slate-900 dark:text-white">{row.title}</p>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">{row.hint}</p>
            </div>
            <StatusPill status={row.status} />
            {row.status !== 'granted' && row.status !== 'checking' && row.status !== 'unsupported' && (
              <button type="button" onClick={() => void act(row)} disabled={busy === row.id} className="px-2.5 h-8 rounded-lg bg-teal-600 text-white text-[10px] font-semibold disabled:opacity-50 active:scale-95 transition">
                {busy === row.id ? '…' : row.status === 'denied' ? 'Open' : 'Allow'}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
};

const StatusPill: React.FC<{ status: Status }> = ({ status }) => {
  const map: Record<Status, { label: string; cls: string; icon?: React.ReactNode }> = {
    granted: { label: 'Granted', cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300', icon: <Check className="w-3 h-3" /> },
    denied: { label: 'Blocked', cls: 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300', icon: <X className="w-3 h-3" /> },
    prompt: { label: 'Not set', cls: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300' },
    checking: { label: 'Checking…', cls: 'bg-slate-100 text-slate-500' },
    unsupported: { label: 'N/A', cls: 'bg-slate-100 text-slate-400' },
  };
  const m = map[status] || map.unsupported;
  return <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${m.cls}`}>{m.icon}{m.label}</span>;
};
