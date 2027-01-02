import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlarmClock,
  CloudRain,
  Moon,
  Music,
  Pause,
  Play,
  Plus,
  Radio,
  Sparkles,
  Trash2,
  Upload,
  Flame,
  Volume2,
  Waves,
  Wind,
} from 'lucide-react';
import { CoreData, CustomAlarm, DailyMetrics, NavTab, UserSettings } from '../types/core';
import { alarmGainFor, alarmHardUnlock } from '../utils/strictness';
const SleepDebtCard = React.lazy(() => import('../components/v3/SleepDebtCard').then((m) => ({ default: m.SleepDebtCard })));
import {
  AmbientSoundId,
  setAmbientVolume,
  startAlarmSound,
  startAmbientSound,
  stopAlarmSound,
  stopAmbientSound,
} from '../utils/audio';
import {
  addDays,
  emptyDailyMetrics,
  formatDurationHm,
  formatHHMM12h,
  formatTime12h,
  getOptimalBedtimes,
  isWithinSleepWindow,
  minutesUntilHHMM,
  toDateKey,
} from '../utils/date';
import { MAX_ALARM_SONG_BYTES, deleteAlarmAudio, getAlarmAudio, saveAlarmAudio } from '../utils/mediaDb';
import { realNowMs, wall } from '../utils/clock';

interface SleepPageProps {
  data: CoreData;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  onUpdateDaily: (dateKey: string, patch: Partial<DailyMetrics>) => void;
  onTestAlarm: () => void;
  onOpenBreathing: () => void;
  onAddAlarm?: (alarm: Omit<CustomAlarm, 'id'>) => void;
  onUpdateAlarm?: (id: string, patch: Partial<CustomAlarm>) => void;
  onDeleteAlarm?: (id: string) => void;
  /** v3: open the Timers page (nap presets). */
  onNavigate?: (tab: NavTab) => void;
}

const SOUNDS: Array<{ id: AmbientSoundId; label: string; desc: string; icon: typeof CloudRain }> = [
  { id: 'rain', label: 'Soft Rain', desc: 'Gentle steady rainfall', icon: CloudRain },
  { id: 'ocean', label: 'Ocean Waves', desc: 'Slow tidal swell', icon: Waves },
  { id: 'brown', label: 'Brown Noise', desc: 'Deep warm focus blanket', icon: Wind },
  { id: 'drone', label: 'Night Drone', desc: '108 Hz calm meditation tone', icon: Radio },
  // v5.5: two more bedtime soundscapes (procedurally synthesized, no downloads)
  { id: 'night', label: 'Summer Night', desc: 'Crickets and a soft breeze', icon: Moon },
  { id: 'fire', label: 'Fireplace', desc: 'Crackling logs, warm room', icon: Flame },
];

export const SleepPage: React.FC<SleepPageProps> = ({
  data,
  onUpdateSettings,
  onUpdateDaily,
  onTestAlarm,
  onOpenBreathing,
  onAddAlarm,
  onUpdateAlarm,
  onDeleteAlarm,
  onNavigate,
}) => {
  const [now, setNow] = useState(() => wall());
  const [sound, setSound] = useState<AmbientSoundId>('none');
  const [volume, setVolume] = useState(0.55);
  const [sleepTimerMin, setSleepTimerMin] = useState<number>(0);
  const [timerSecLeft, setTimerSecLeft] = useState<number>(0);
  // Wall-clock deadline so the sleep timer keeps counting even when Android throttles timers in the background.
  const timerEndsAtRef = useRef(0);
  const [uploadingSong, setUploadingSong] = useState(false);
  const [previewingAlarm, setPreviewingAlarm] = useState(false);
  const [songStatus, setSongStatus] = useState('');
  const [newAlarmTime, setNewAlarmTime] = useState('07:00');
  const [newAlarmLabel, setNewAlarmLabel] = useState('');
  const [newAlarmHard, setNewAlarmHard] = useState(true);
  const songInputRef = useRef<HTMLInputElement | null>(null);

  const todayKey = toDateKey();
  const metrics = data.dailyLogs[todayKey] || emptyDailyMetrics();
  const inSleepWindow = isWithinSleepWindow(now, data.settings.bedTime, data.settings.wakeTime);
  const minsToBed = minutesUntilHHMM(now, data.settings.bedTime);
  const minsToWake = minutesUntilHHMM(now, data.settings.wakeTime);
  const optimalBeds = getOptimalBedtimes(data.settings.wakeTime);
  // v3: the strictness level scales the wake-alarm gain (clamped by the audio engine).
  const boostGain = alarmGainFor(data.settings, data.settings.alarmBoostGain ?? 2.4);
  const alarms = data.customAlarms || [];

  const sleep10Avg = useMemo(() => {
    let total = 0;
    let count = 0;
    for (let i = 0; i < 10; i++) {
      const h = data.dailyLogs[addDays(todayKey, -i)]?.sleepHours || 0;
      if (h > 0) {
        total += h;
        count++;
      }
    }
    return count > 0 ? (total / count).toFixed(1) : '—';
  }, [data.dailyLogs, todayKey]);

  useEffect(() => {
    const id = window.setInterval(() => setNow(wall()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    return () => {
      stopAmbientSound();
      stopAlarmSound();
    };
  }, []);

  // Sleep timer countdown (deadline-based: accurate after screen lock / background throttling)
  useEffect(() => {
    if (sleepTimerMin <= 0) return;
    const id = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((timerEndsAtRef.current - realNowMs()) / 1000));
      setTimerSecLeft(remaining);
      if (remaining <= 0) {
        window.clearInterval(id);
        stopAmbientSound();
        setSound('none');
        setSleepTimerMin(0);
      }
    }, 500);
    return () => window.clearInterval(id);
  }, [sleepTimerMin]);

  const toggleSound = (id: AmbientSoundId) => {
    if (sound === id) {
      stopAmbientSound();
      setSound('none');
      setTimerSecLeft(0);
      setSleepTimerMin(0);
    } else {
      setSound(id);
      startAmbientSound(id, volume);
    }
  };

  const handleVolume = (val: number) => {
    setVolume(val);
    setAmbientVolume(val);
  };

  const pickTimer = (mins: number) => {
    timerEndsAtRef.current = realNowMs() + mins * 60000;
    setSleepTimerMin(mins);
    setTimerSecLeft(mins * 60);
  };

  const handleSongUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingSong(true);
    setSongStatus('Saving custom alarm song to phone storage…');
    try {
      const songId = `song_primary`;
      const saved = await saveAlarmAudio(songId, file);
      if (!saved) {
        setSongStatus(
          file.size > MAX_ALARM_SONG_BYTES
            ? 'That song is too large (max 15 MB). Try a shorter or compressed track.'
            : 'Could not save the song on this phone. Check free storage and try again.'
        );
        return;
      }
      onUpdateSettings({ alarmSoundId: saved.id, alarmSoundName: saved.name });
      setSongStatus(`Loaded "${saved.name}" with ${Math.round(boostGain * 100)}% boost!`);
    } catch {
      setSongStatus('Could not load audio file. Try MP3, WAV, M4A, or OGG.');
    } finally {
      setUploadingSong(false);
    }
  };

  const togglePreviewBoostedAlarm = async () => {
    if (previewingAlarm) {
      stopAlarmSound();
      setPreviewingAlarm(false);
      return;
    }
    const stored = data.settings.alarmSoundId
      ? await getAlarmAudio(data.settings.alarmSoundId)
      : null;
    startAlarmSound(stored?.dataUrl, boostGain);
    setPreviewingAlarm(true);
  };

  const handleAddCustomAlarm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onAddAlarm) return;
    onAddAlarm({
      label: newAlarmLabel.trim() || 'Discipline Alarm',
      time: newAlarmTime || '07:00',
      enabled: true,
      soundId: data.settings.alarmSoundId,
      soundName: data.settings.alarmSoundName,
      boostGain,
      hardUnlock: alarmHardUnlock(data.settings, { hardUnlock: newAlarmHard }),
    });
    setNewAlarmLabel('');
  };

  return (
    <div className="space-y-8">
      {/* Night Sanctuary Hero */}
      <section className="relative overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#0E1528] via-[#131C35] to-[#0B101D] border border-indigo-500/25 p-6 sm:p-9 text-white shadow-xl">
        <div
          className="pointer-events-none absolute -top-24 -right-24 h-72 w-72 rounded-full bg-indigo-500/25 blur-3xl animate-aurora"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute -bottom-24 -left-16 h-64 w-64 rounded-full bg-teal-500/15 blur-3xl animate-aurora"
          aria-hidden="true"
        />

        <div className="relative flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-3">
            <p className="inline-flex items-center gap-2 text-xs font-mono text-indigo-300">
              <Moon className="w-4 h-4" />
              Sleep & Meditation Sanctuary
            </p>
            <h1 className="text-4xl sm:text-5xl font-bold font-mono tabular-nums tracking-tight">
              {formatTime12h(now, true)}
            </h1>
            <p className="text-sm text-slate-300 max-w-md leading-relaxed">
              {inSleepWindow
                ? `You are inside your sleep window (${formatHHMM12h(data.settings.bedTime)} – ${formatHHMM12h(data.settings.wakeTime)}). Step away from screens and rest deeply.`
                : `Bedtime in ${formatDurationHm(minsToBed)} (${formatHHMM12h(data.settings.bedTime)}) · Wake-up in ${formatDurationHm(minsToWake)} (${formatHHMM12h(data.settings.wakeTime)}).`}
            </p>
          </div>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={onTestAlarm}
              className="h-12 px-5 rounded-2xl bg-amber-400 text-slate-950 font-semibold text-sm inline-flex items-center gap-2 hover:bg-amber-300 active:scale-95 transition"
            >
              <AlarmClock className="w-4 h-4" />
              Test Morning Alarm
            </button>
            <button
              type="button"
              onClick={onOpenBreathing}
              className="h-12 px-5 rounded-2xl bg-white/10 hover:bg-white/15 border border-white/15 text-white font-medium text-sm inline-flex items-center gap-2"
            >
              <Sparkles className="w-4 h-4 text-teal-300" />
              4-7-8 Breathing
            </button>
          </div>
        </div>
      </section>

      {/* Morning Alarm & Sleep Schedule */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-6 bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <AlarmClock className="w-5 h-5 text-amber-500" />
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                Morning Alarm
              </h2>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={data.settings.alarmEnabled}
              onClick={() => onUpdateSettings({ alarmEnabled: !data.settings.alarmEnabled })}
              className={`w-12 h-7 rounded-full transition-colors p-0.5 ${
                data.settings.alarmEnabled ? 'bg-amber-500' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`block h-6 w-6 rounded-full bg-white shadow transition-transform ${
                  data.settings.alarmEnabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block">
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Wake-up time ({formatHHMM12h(data.settings.wakeTime)})
              </span>
              <input
                type="time"
                value={data.settings.wakeTime}
                onChange={(e) => onUpdateSettings({ wakeTime: e.target.value })}
                className="mt-1.5 w-full h-12 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131B] font-mono text-sm"
              />
            </label>
            <label className="block">
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Bedtime ({formatHHMM12h(data.settings.bedTime)})
              </span>
              <input
                type="time"
                value={data.settings.bedTime}
                onChange={(e) => onUpdateSettings({ bedTime: e.target.value })}
                className="mt-1.5 w-full h-12 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131B] font-mono text-sm"
              />
            </label>
          </div>

          <label className="block">
            <span className="text-xs text-slate-500 dark:text-slate-400">Alarm wake message</span>
            <input
              type="text"
              value={data.settings.alarmLabel}
              onChange={(e) => onUpdateSettings({ alarmLabel: e.target.value })}
              placeholder="Rise & win the morning"
              className="mt-1.5 w-full h-11 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131B] text-sm"
            />
          </label>

          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Ideal bedtimes for {formatHHMM12h(data.settings.wakeTime)} wake-up (90-min cycles)
              </p>
              <span className="text-[11px] font-mono text-indigo-500 font-semibold">
                10d Avg: {sleep10Avg || '—'}{sleep10Avg ? 'h' : ''}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {optimalBeds.map((opt) => (
                <div
                  key={opt.cycles}
                  className="rounded-2xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200 dark:border-slate-800 p-3 text-center"
                >
                  <p className="text-sm font-bold font-mono tabular-nums text-indigo-600 dark:text-indigo-300">
                    {opt.label}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {opt.hours}h · {opt.cycles} cycles
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* Custom Alarm Song Upload + Overdrive Volume Boost */}
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Music className="w-3.5 h-3.5 text-amber-500" />
                  Custom Alarm Song & Overdrive Volume
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[260px]">
                  Track: {data.settings.alarmSoundName || 'Built-in High-Power Siren'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <input
                  ref={songInputRef}
                  type="file"
                  accept="audio/*"
                  onChange={handleSongUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploadingSong}
                  onClick={() => songInputRef.current?.click()}
                  className="h-9 px-3 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {uploadingSong ? 'Saving…' : 'Upload Song'}
                </button>
                {data.settings.alarmSoundId && (
                  <button
                    type="button"
                    onClick={() => {
                      void deleteAlarmAudio(data.settings.alarmSoundId || '');
                      onUpdateSettings({ alarmSoundId: undefined, alarmSoundName: undefined });
                      setSongStatus('Reverted to built-in siren.');
                    }}
                    className="h-9 w-9 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-rose-500 flex items-center justify-center shrink-0"
                    aria-label="Remove custom alarm song"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                <span>Overdrive Amplifier (Compressor + Gain Boost)</span>
                <span className="font-mono font-bold text-amber-600 dark:text-amber-400 tabular-nums">
                  {Math.round(boostGain * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={2.8}
                step={0.1}
                value={boostGain}
                onChange={(e) => onUpdateSettings({ alarmBoostGain: Number(e.target.value) })}
                className="w-full accent-amber-500"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={togglePreviewBoostedAlarm}
                className={`h-10 px-4 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition ${
                  previewingAlarm
                    ? 'bg-rose-600 text-white'
                    : 'bg-slate-900 dark:bg-slate-800 text-white hover:bg-slate-800'
                }`}
              >
                {previewingAlarm ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {previewingAlarm ? 'Stop Preview' : `Preview ${Math.round(boostGain * 100)}% Boost`}
              </button>
              {songStatus && (
                <span className="text-[11px] font-medium text-teal-600 dark:text-teal-400">
                  {songStatus}
                </span>
              )}
            </div>
          </div>
        </section>

        {/* Ambient Sound & Sleep Meditation Mixer */}
        <section className="lg:col-span-6 bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Volume2 className="w-5 h-5 text-indigo-500" />
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                Sleep Soundscapes
              </h2>
            </div>
            {timerSecLeft > 0 && (
              <span className="text-xs font-mono text-indigo-600 dark:text-indigo-300">
                Off in {Math.floor(timerSecLeft / 60)}:{String(timerSecLeft % 60).padStart(2, '0')}
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            {SOUNDS.map((item) => {
              const Icon = item.icon;
              const active = sound === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => toggleSound(item.id)}
                  className={`text-left p-4 rounded-2xl border transition-all flex items-start justify-between gap-2 ${
                    active
                      ? 'bg-indigo-600 border-indigo-600 text-white shadow-md'
                      : 'bg-slate-50 dark:bg-[#0D131B] border-slate-200 dark:border-slate-800 hover:border-indigo-500/50'
                  }`}
                >
                  <div>
                    <Icon className={`w-5 h-5 mb-2 ${active ? 'text-white' : 'text-indigo-500'}`} />
                    <p className="text-sm font-semibold">{item.label}</p>
                    <p className={`text-[11px] mt-0.5 ${active ? 'text-indigo-100' : 'text-slate-500 dark:text-slate-400'}`}>
                      {item.desc}
                    </p>
                  </div>
                  {active ? <Pause className="w-4 h-4 shrink-0" /> : <Play className="w-4 h-4 opacity-40 shrink-0" />}
                </button>
              );
            })}
          </div>

          <div className="space-y-3 pt-1">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Volume</span>
              <span className="font-mono">{Math.round(volume * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.05}
              max={1}
              step={0.05}
              value={volume}
              onChange={(e) => handleVolume(Number(e.target.value))}
              className="w-full accent-indigo-600"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <span className="text-xs text-slate-500 dark:text-slate-400 mr-1">Auto-stop:</span>
            {[10, 20, 30, 45].map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => pickTimer(m)}
                className={`px-3 py-1.5 rounded-xl text-xs font-mono font-medium ${
                  sleepTimerMin === m && timerSecLeft > 0
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {m}m
              </button>
            ))}
          </div>
        </section>
      </div>

      {/* Discipline Night Guard & Sleep Logger */}
      {/* v3: sleep debt + cycle-safe naps */}
      <React.Suspense fallback={null}>
        <SleepDebtCard data={data} onNavigate={(tab) => onNavigate?.(tab)} />
      </React.Suspense>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 space-y-4">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
            Log Last Night&apos;s Sleep
          </h2>
          <div className="flex items-center justify-between">
            <span className="text-4xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {metrics.sleepHours.toFixed(1)}h
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() =>
                  onUpdateDaily(todayKey, { sleepHours: Math.max(0, metrics.sleepHours - 0.5) })
                }
                className="h-11 px-4 rounded-xl border border-slate-200 dark:border-slate-700 font-mono text-sm font-semibold"
              >
                -0.5h
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateDaily(todayKey, { sleepHours: Math.min(14, metrics.sleepHours + 0.5) })
                }
                className="h-11 px-4 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 font-mono text-sm font-semibold"
              >
                +0.5h
              </button>
            </div>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-2">Sleep Quality (1–5)</p>
            <div className="grid grid-cols-5 gap-2">
              {[1, 2, 3, 4, 5].map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => onUpdateDaily(todayKey, { sleepQuality: q })}
                  className={`h-11 rounded-xl font-mono text-sm font-semibold ${
                    metrics.sleepQuality === q
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        </section>

        <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 space-y-4">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
            Sleep & Phone Guardrails
          </h2>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {[
              {
                key: 'nightGuard' as const,
                label: 'Late-Night Phone Warning',
                desc: 'Alerts you if you open Core after bedtime',
                val: data.settings.nightGuard,
              },
              {
                key: 'strictCheckIn' as const,
                label: 'Strict Check-In Mode',
                desc: 'Lock screen modal for Water, Gym & Sleep reminders',
                val: data.settings.strictCheckIn,
              },
              {
                key: 'stoicAutoVoice' as const,
                label: 'Auto Male Discipline Voice',
                desc: 'Speaks Stoic nudges via local phone or AI TTS',
                val: data.settings.stoicAutoVoice,
              },
              {
                key: 'batteryAlerts' as const,
                label: 'Low Battery Voice Alert',
                desc: 'Warns you when phone drops to 20% or below',
                val: data.settings.batteryAlerts,
              },
            ].map((row) => (
              <div key={row.key} className="py-3 flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{row.label}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{row.desc}</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={row.val}
                  onClick={() => onUpdateSettings({ [row.key]: !row.val })}
                  className={`w-11 h-6 rounded-full transition-colors p-0.5 shrink-0 ${
                    row.val ? 'bg-teal-600 dark:bg-teal-500' : 'bg-slate-300 dark:bg-slate-700'
                  }`}
                >
                  <span
                    className={`block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                      row.val ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Multi-Alarm Schedule Manager */}
      <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <AlarmClock className="w-5 h-5 text-amber-500" />
              All Scheduled Alarms ({alarms.filter((a) => a.enabled).length} active)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Add as many wake-up, nap reset, or bedtime alarms as needed — each rings with your uploaded song + overdrive boost.
            </p>
          </div>
        </div>

        <form onSubmit={handleAddCustomAlarm} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
          <input
            type="time"
            value={newAlarmTime}
            onChange={(e) => setNewAlarmTime(e.target.value)}
            className="sm:col-span-3 h-11 px-3 rounded-xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200 dark:border-slate-700 font-mono text-sm text-slate-900 dark:text-white"
          />
          <input
            type="text"
            value={newAlarmLabel}
            onChange={(e) => setNewAlarmLabel(e.target.value)}
            placeholder="Alarm label (e.g., 5:45 AM Out of Bed + Brush)…"
            className="sm:col-span-5 h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
          />
          <label className="sm:col-span-2 h-11 px-3 rounded-xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200 dark:border-slate-700 flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={newAlarmHard}
              onChange={(e) => setNewAlarmHard(e.target.checked)}
              className="accent-amber-500"
            />
            Math Lock
          </label>
          <button
            type="submit"
            className="sm:col-span-2 h-11 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-1"
          >
            <Plus className="w-4 h-4" /> Add Alarm
          </button>
        </form>

        {alarms.length > 0 && (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {alarms.map((alm) => (
              <div
                key={alm.id}
                className="py-3 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <input
                    type="time"
                    value={alm.time}
                    onChange={(e) => onUpdateAlarm?.(alm.id, { time: e.target.value })}
                    className="h-9 px-2.5 rounded-lg bg-slate-50 dark:bg-[#0D131B] border border-slate-200 dark:border-slate-700 font-mono text-xs text-slate-900 dark:text-white"
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {alm.label}
                    </p>
                    <p className="text-[11px] font-mono text-slate-400">
                      {formatHHMM12h(alm.time)} · {Math.round((alm.boostGain ?? boostGain) * 100)}% boost
                      {alm.hardUnlock ? ' · Math Lock' : ''}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={alm.enabled}
                    onClick={() => onUpdateAlarm?.(alm.id, { enabled: !alm.enabled })}
                    className={`w-11 h-6 rounded-full transition-colors p-0.5 ${
                      alm.enabled ? 'bg-amber-500' : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <span
                      className={`block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                        alm.enabled ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteAlarm?.(alm.id)}
                    aria-label="Delete alarm"
                    className="p-2 text-slate-400 hover:text-rose-500"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
