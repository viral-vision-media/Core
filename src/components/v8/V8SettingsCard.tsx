import React, { useEffect, useState } from 'react';
import { AlarmClock, BatteryCharging, CalendarDays, Check, MessageCircle, Mic, Smartphone, Sparkles, X } from 'lucide-react';
import type { CoreData, UserSettings } from '../../types/core';
import { canScheduleExactAlarms, canUseFullScreenIntent, hasOverlayPermission, isVoiceBubbleShowing, requestExactAlarms, requestFullScreenIntent, requestOverlayPermission, scheduleWakeAlarm, showVoiceBubble, hideVoiceBubble } from '../../services/nativeDevice';
import { isNativeApp } from '../../services/ai';
import { realNowMs } from '../../utils/clock';

interface V8SettingsCardProps {
  data: CoreData;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  onToast?: (text: string, kind?: 'info' | 'success' | 'warn') => void;
}

type Perm = 'checking' | 'granted' | 'prompt';

const Row: React.FC<{ icon: React.ReactNode; title: string; hint: string; right: React.ReactNode }> = ({ icon, title, hint, right }) => (
  <div className="flex items-start gap-3 py-3">
    <span className="mt-0.5 h-8 w-8 rounded-xl bg-teal-500/10 text-teal-600 dark:text-teal-300 flex items-center justify-center shrink-0">{icon}</span>
    <div className="min-w-0 flex-1">
      <p className="text-sm font-semibold text-slate-900 dark:text-white">{title}</p>
      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">{hint}</p>
    </div>
    <div className="shrink-0">{right}</div>
  </div>
);

const Toggle: React.FC<{ on: boolean; onChange: (v: boolean) => void; label: string }> = ({ on, onChange, label }) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-label={label}
    onClick={() => onChange(!on)}
    className={`relative h-7 w-12 rounded-full transition-colors ${on ? 'bg-teal-600' : 'bg-slate-300 dark:bg-slate-600'}`}
  >
    <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : 'translate-x-0.5'}`} />
  </button>
);

const StatusPill: React.FC<{ state: Perm; onRequest: () => void; label: string }> = ({ state, onRequest, label }) => (
  state === 'granted' ? (
    <span className="inline-flex items-center gap-1 h-7 px-2 rounded-lg bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold"><Check className="h-3.5 w-3.5" /> On</span>
  ) : (
    <button type="button" onClick={onRequest} className="h-7 px-2.5 rounded-lg bg-amber-500 text-white text-[11px] font-semibold active:scale-95">{state === 'checking' ? '…' : label}</button>
  )
);

/**
 * v8: the switches for the routine clock, the voice bubble, charger announcements and the smart
 * schedule, plus the three Android permissions the alarm depends on and a real alarm test.
 */
export const V8SettingsCard: React.FC<V8SettingsCardProps> = ({ data, onUpdateSettings, onToast }) => {
  const s = data.settings;
  const native = isNativeApp();
  const [exact, setExact] = useState<Perm>('checking');
  const [fsi, setFsi] = useState<Perm>('checking');
  const [overlay, setOverlay] = useState<Perm>('checking');
  const [bubble, setBubble] = useState(false);
  const [testing, setTesting] = useState(false);

  const refresh = () => {
    if (!native) {
      setExact('granted');
      setFsi('granted');
      setOverlay('granted');
      return;
    }
    void canScheduleExactAlarms().then((ok) => setExact(ok ? 'granted' : 'prompt'));
    void canUseFullScreenIntent().then((ok) => setFsi(ok ? 'granted' : 'prompt'));
    void hasOverlayPermission().then((ok) => setOverlay(ok ? 'granted' : 'prompt'));
    void isVoiceBubbleShowing().then(setBubble);
  };
  useEffect(refresh, [native]);
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [native]);

  const testAlarm = async () => {
    setTesting(true);
    // A REAL instant (the native layer converts it to the device clock for the alarm manager).
    const at = realNowMs() + 20_000;
    const ok = await scheduleWakeAlarm({ id: 7999, at, title: 'Core alarm test', body: 'This is how the real alarm rings — full volume, even on silent. Lock your phone to see it wake the screen.' });
    onToast?.(ok ? 'Test alarm rings in 20 seconds — lock your phone now.' : 'The test alarm could not be scheduled (is the exact-alarm permission on?)', ok ? 'info' : 'warn');
    window.setTimeout(() => setTesting(false), 30_000);
  };

  return (
    <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-4 sm:p-5 shadow-xs">
      <div className="flex items-center gap-2 mb-1">
        <Sparkles className="w-4 h-4 text-teal-600 dark:text-teal-400" />
        <h2 className="text-base font-bold text-slate-900 dark:text-white">Routine clock, voice bubble & alarms</h2>
      </div>
      <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
        <Row icon={<AlarmClock className="h-4 w-4" />} title="Coach forces each routine step" hint={`Steps have real clock times after your ${s.wakeTime || '06:00'} wake-up. When a step's time arrives, Core opens a check-in and the coach tells you to start it.`} right={<Toggle on={s.routineNudge !== false} onChange={(v) => onUpdateSettings({ routineNudge: v })} label="Routine step check-ins" />} />
        <Row icon={<MessageCircle className="h-4 w-4" />} title="Voice bubble on every page" hint="A small draggable orb on every page — tap it to talk to the coach without opening the Coach page." right={<Toggle on={s.voiceBubble !== false} onChange={(v) => onUpdateSettings({ voiceBubble: v })} label="Voice bubble" />} />
        {native && (
          <Row icon={<Smartphone className="h-4 w-4" />} title="Bubble over other apps" hint="Keeps the orb on screen while you are in YouTube or any other app — like a picture-in-picture window for the coach." right={<StatusPill state={overlay} label="Allow" onRequest={() => void requestOverlayPermission().then(() => window.setTimeout(refresh, 800))} />} />
        )}
        {native && overlay === 'granted' && (
          <Row icon={<Mic className="h-4 w-4" />} title={bubble ? 'Bubble is showing' : 'Show the bubble now'} hint="The bubble appears over every app. Tap it to open Core and start talking; long-press it to hide it." right={<Toggle on={bubble} onChange={(v) => { setBubble(v); onUpdateSettings({ voiceBubbleOverlay: v }); if (v) void showVoiceBubble().then(() => refresh()); else void hideVoiceBubble().then(() => refresh()); }} label="Show bubble over apps" />} />
        )}
        <Row icon={<BatteryCharging className="h-4 w-4" />} title="Charger announcements" hint="The coach says when the charger is connected, fully charged (time to unplug) or removed — and warns before the battery gets too low for the alarm." right={<Toggle on={s.chargerAnnouncements !== false} onChange={(v) => onUpdateSettings({ chargerAnnouncements: v })} label="Charger announcements" />} />
        <Row icon={<CalendarDays className="h-4 w-4" />} title="Smart schedule may move things" hint={`Say "I'm going outside" and the coach moves what needs home to a free time. Fixed events (meetings) are never moved. ${(data.schedule || []).length} event${(data.schedule || []).length === 1 ? '' : 's'} on the schedule.`} right={<Toggle on={s.smartSchedule !== false} onChange={(v) => onUpdateSettings({ smartSchedule: v })} label="Smart schedule" />} />
        {native && (
          <>
            <div className="pt-3">
              <p className="text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5"><AlarmClock className="h-4 w-4 text-rose-500" /> Never miss the alarm — 3 checks</p>
              <p className="text-[11px] text-slate-500 mt-0.5">Core rings on the alarm stream at full volume whatever the phone volume is, wakes the screen, re-rings every 5 minutes if ignored, and survives a reboot.</p>
            </div>
            <Row icon={<span className="text-[11px] font-mono font-bold text-slate-400">1</span>} title="Exact alarms" hint="Rings at the exact minute (Android 12+)." right={<StatusPill state={exact} label="Allow" onRequest={() => void requestExactAlarms().then(() => window.setTimeout(refresh, 800))} />} />
            <Row icon={<span className="text-[11px] font-mono font-bold text-slate-400">2</span>} title="Show over lock screen" hint="Android 14+ asks once before an app may open over the lock screen." right={<StatusPill state={fsi} label="Allow" onRequest={() => void requestFullScreenIntent().then(() => window.setTimeout(refresh, 800))} />} />
            <Row icon={<span className="text-[11px] font-mono font-bold text-slate-400">3</span>} title="Try the real alarm" hint="Rings in 20 seconds — lock the phone and set the volume to zero first to see it does not matter." right={
              <button type="button" onClick={() => void testAlarm()} disabled={testing} className="h-7 px-2.5 rounded-lg bg-rose-600 text-white text-[11px] font-semibold active:scale-95 disabled:opacity-50">{testing ? <X className="h-3.5 w-3.5" /> : 'Ring test'}</button>
            } />
          </>
        )}
      </div>
    </section>
  );
};

export default V8SettingsCard;
