import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Moon,
  Pause,
  Play,
  RotateCcw,
  Smartphone,
  Sun,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import { MiniRing } from '../components/Charts';
import {
  CoreData,
  FocusSession,
  JournalEntry,
  ModuleToggles,
  NavTab,
  TTSEngine,
  UserSettings,
  VoiceName,
} from '../types/core';
import {
  AmbientSoundId,
  getLocalMaleVoices,
  LocalVoiceOption,
  onLocalVoicesChanged,
  speakCoachSpeech,
  startAmbientSound,
  stopActiveSpeech,
  stopAmbientSound,
} from '../utils/audio';
import { formatShortDate, getMoodLabel, toDateKey } from '../utils/date';

interface MoreViewProps {
  data: CoreData;
  isInstallable: boolean;
  isInstalled: boolean;
  isIOS: boolean;
  onInstallApp: () => Promise<boolean>;
  onOpenInstallModal: () => void;
  onNavigate: (tab: NavTab) => void;
  onToggleTheme: () => void;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  onToggleModule: (key: keyof ModuleToggles) => void;
  onLogFocus: (session: Omit<FocusSession, 'id' | 'completedAt'>) => void;
  onAddJournal: (entry: Omit<JournalEntry, 'id' | 'createdAt'>) => void;
  onDeleteJournal: (id: string) => void;
  onExport: () => void;
  onImport: (text: string) => { ok: boolean; error?: string };
  onResetEmpty: () => void;
  onRestoreSample: () => void;
  forcedSection?: 'focus' | 'journal' | 'settings';
}

const TIMER_MODES = [
  { id: 'Focus' as const, label: 'Focus', minutes: 25 },
  { id: 'Deep' as const, label: 'Deep', minutes: 50 },
  { id: 'Short Break' as const, label: 'Short Break', minutes: 5 },
  { id: 'Long Break' as const, label: 'Long Break', minutes: 15 },
];

function playSoftChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(528, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 1.2);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 1.2);
  } catch {
    // Ignore audio errors when muted or unsupported
  }
}

export const MoreView: React.FC<MoreViewProps> = ({
  data,
  isInstallable,
  isInstalled,
  isIOS,
  onInstallApp,
  onOpenInstallModal,
  onNavigate,
  onToggleTheme,
  onUpdateSettings,
  onToggleModule,
  onLogFocus,
  onAddJournal,
  onDeleteJournal,
  onExport,
  onImport,
  onResetEmpty,
  onRestoreSample,
  forcedSection,
}) => {
  const [localSection, setLocalSection] = useState<'focus' | 'journal' | 'settings'>('focus');
  const section = forcedSection || localSection;

  // Focus timer state
  const [mode, setMode] = useState<typeof TIMER_MODES[number]>(TIMER_MODES[0]);
  const [secondsLeft, setSecondsLeft] = useState(TIMER_MODES[0].minutes * 60);
  const [running, setRunning] = useState(false);
  const [sessionTask, setSessionTask] = useState('');
  const [focusMessage, setFocusMessage] = useState('');
  const [ambient, setAmbient] = useState<AmbientSoundId>('none');
  const [deepLock, setDeepLock] = useState(false);
  const focusEndsAtRef = useRef<number>(0);

  // Journal form state
  const [jMood, setJMood] = useState(4);
  const [jWin, setJWin] = useState('');
  const [jLesson, setJLesson] = useState('');
  const [jGratitude, setJGratitude] = useState('');
  const [jNote, setJNote] = useState('');
  const [jSearch, setJSearch] = useState('');

  // Backup feedback
  const [feedback, setFeedback] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [localVoices, setLocalVoices] = useState<LocalVoiceOption[]>(() => getLocalMaleVoices());
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const sync = () => setLocalVoices(getLocalMaleVoices());
    sync();
    return onLocalVoicesChanged(sync);
  }, []);

  const todayKey = toDateKey();
  const totalSeconds = mode.minutes * 60;

  // Drift-proof timestamp ticker for Focus timer
  useEffect(() => {
    if (!running) return;
    focusEndsAtRef.current = Date.now() + secondsLeft * 1000;
    const id = window.setInterval(() => {
      const rem = Math.max(0, Math.ceil((focusEndsAtRef.current - Date.now()) / 1000));
      setSecondsLeft(rem);
    }, 250);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, mode.id]);

  // Pure completion handler (never inside setState updater)
  useEffect(() => {
    if (!running || secondsLeft > 0) return;
    setRunning(false);
    setSecondsLeft(mode.minutes * 60);
    playSoftChime();
    onLogFocus({
      date: todayKey,
      minutes: mode.minutes,
      mode: mode.id,
      taskTitle: sessionTask.trim() || `${mode.label} session`,
    });
    setFocusMessage(`Saved ${mode.minutes} min ${mode.label.toLowerCase()} session.`);
  }, [running, secondsLeft, mode, sessionTask, onLogFocus, todayKey]);

  useEffect(() => {
    return () => {
      stopAmbientSound();
    };
  }, []);

  const switchMode = (next: typeof TIMER_MODES[number]) => {
    setRunning(false);
    setMode(next);
    setSecondsLeft(next.minutes * 60);
    setFocusMessage('');
  };

  const formattedClock = `${String(Math.floor(secondsLeft / 60)).padStart(2, '0')}:${String(
    secondsLeft % 60
  ).padStart(2, '0')}`;

  const todaySessions = useMemo(
    () => data.focusSessions.filter((s) => s.date === todayKey),
    [data.focusSessions, todayKey]
  );

  const filteredJournal = useMemo(() => {
    const q = jSearch.trim().toLowerCase();
    if (!q) return data.journal;
    return data.journal.filter((entry) =>
      `${entry.win} ${entry.lesson} ${entry.gratitude} ${entry.note}`.toLowerCase().includes(q)
    );
  }, [data.journal, jSearch]);

  const handleSaveJournal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!jWin.trim() && !jNote.trim() && !jGratitude.trim() && !jLesson.trim()) return;
    onAddJournal({
      date: todayKey,
      mood: jMood,
      win: jWin.trim(),
      lesson: jLesson.trim(),
      gratitude: jGratitude.trim(),
      note: jNote.trim(),
    });
    setJWin('');
    setJLesson('');
    setJGratitude('');
    setJNote('');
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = onImport(String(reader.result || ''));
      setFeedback(result.ok ? 'Backup restored successfully.' : result.error || 'Import failed.');
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const moduleList: Array<{ key: keyof ModuleToggles; label: string; desc: string }> = [
    { key: 'water', label: 'Water Tracker', desc: 'Daily hydration ring and quick +250ml button' },
    { key: 'sleep', label: 'Sleep Log', desc: 'Hours slept and 1–5 quality score' },
    { key: 'mood', label: 'Mood & Energy', desc: 'Daily check-in and correlation line chart' },
    { key: 'workout', label: 'Workout Log', desc: 'Movement minutes and activity type' },
    { key: 'focus', label: 'Focus Timer', desc: 'Pomodoro / Deep work sessions synced to charts' },
    { key: 'journal', label: 'Journal', desc: 'Daily wins, lessons, and gratitude entries' },
    { key: 'counters', label: 'Counters', desc: 'Tap counters and clean-streak trackers' },
    { key: 'routines', label: 'Routines', desc: 'Auto-resetting morning and evening checklists' },
  ];

  const pageMeta =
    section === 'focus'
      ? {
          eyebrow: 'Insights & Tools',
          title: 'Focus Timer',
          subtitle: 'Distraction-free Pomodoro and deep work blocks synced straight to your charts.',
        }
      : section === 'journal'
      ? {
          eyebrow: 'Insights & Tools',
          title: 'Journal',
          subtitle: 'Capture daily wins, lessons, gratitude, and private reflections on your device.',
        }
      : {
          eyebrow: 'Insights & Tools',
          title: 'Settings & Install',
          subtitle: 'Personal goals, theme, active modules, offline backups, and phone installation.',
        };

  return (
    <div className="space-y-7">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono text-teal-600 dark:text-teal-400">{pageMeta.eyebrow}</p>
          <h1 className="mt-1 text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
            {pageMeta.title}
          </h1>
          <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400 max-w-xl">
            {pageMeta.subtitle}
          </p>
        </div>

        {!forcedSection && (
          <div className="inline-flex p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/80 self-start">
            {(
              [
                { id: 'focus', label: 'Focus' },
                { id: 'journal', label: 'Journal' },
                { id: 'settings', label: 'Settings' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setLocalSection(tab.id)}
                className={`px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  section === tab.id
                    ? 'bg-white dark:bg-[#121820] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* FOCUS TIMER */}
      {section === 'focus' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <section className="lg:col-span-7 bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 flex flex-col items-center text-center gap-6">
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {TIMER_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => switchMode(m)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                    mode.id === m.id
                      ? 'bg-slate-900 text-white dark:bg-teal-500 dark:text-slate-950'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {m.label} · {m.minutes}m
                </button>
              ))}
            </div>

            <div className="relative flex items-center justify-center">
              <MiniRing
                value={totalSeconds - secondsLeft}
                max={totalSeconds}
                size={210}
                strokeWidth={10}
                colorClass={
                  mode.id === 'Short Break' || mode.id === 'Long Break'
                    ? 'stroke-sky-500'
                    : 'stroke-teal-600 dark:stroke-teal-400'
                }
              />
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-5xl font-bold font-mono tabular-nums tracking-tight text-slate-900 dark:text-white">
                  {formattedClock}
                </span>
                <span className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {mode.label}
                </span>
              </div>
            </div>

            <input
              type="text"
              value={sessionTask}
              onChange={(e) => setSessionTask(e.target.value)}
              placeholder="What are you focusing on?"
              className="w-full max-w-sm h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm text-center"
            />

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setFocusMessage('');
                  if (running && deepLock && secondsLeft > 0) {
                    speakCoachSpeech(
                      'Commitment lock is active. Hold your ground and stay with the mission until the bell rings.',
                      data.settings,
                      undefined,
                      { isCue: true }
                    ).catch(() => {});
                    setFocusMessage('Deep-Work Lock active — stay until the bell or toggle lock off.');
                    return;
                  }
                  setRunning((r) => !r);
                }}
                className="h-12 px-7 rounded-xl bg-teal-600 text-white font-medium text-sm inline-flex items-center gap-2 hover:bg-teal-700 active:scale-95 transition"
              >
                {running ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                {running ? (deepLock ? 'Locked In' : 'Pause') : 'Start Focus'}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (running && deepLock && secondsLeft > 0) {
                    speakCoachSpeech(
                      'Do not reset mid-block. Finish what you started.',
                      data.settings,
                      undefined,
                      { isCue: true }
                    ).catch(() => {});
                    setFocusMessage('Turn off Commitment Lock before resetting early.');
                    return;
                  }
                  setRunning(false);
                  setSecondsLeft(mode.minutes * 60);
                }}
                aria-label="Reset timer"
                className="h-12 w-12 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={deepLock}
                onChange={(e) => setDeepLock(e.target.checked)}
                className="accent-teal-600 h-4 w-4 rounded"
              />
              Deep-Work Commitment Lock (voice warning if quitting early)
            </label>

            {focusMessage && (
              <p className="text-xs font-medium text-teal-700 dark:text-teal-300">{focusMessage}</p>
            )}

            {/* Inline Focus Soundscape */}
            <div className="w-full pt-4 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center justify-center gap-2">
              <span className="text-xs text-slate-500 dark:text-slate-400 inline-flex items-center gap-1 mr-1">
                <Volume2 className="w-3.5 h-3.5 text-teal-500" /> Soundscape:
              </span>
              {(
                [
                  { id: 'none', label: 'Off' },
                  { id: 'brown', label: 'Brown Noise' },
                  { id: 'rain', label: 'Soft Rain' },
                  { id: 'ocean', label: 'Ocean' },
                ] as const
              ).map((snd) => (
                <button
                  key={snd.id}
                  type="button"
                  onClick={() => {
                    setAmbient(snd.id);
                    if (snd.id === 'none') stopAmbientSound();
                    else startAmbientSound(snd.id, 0.45);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    ambient === snd.id
                      ? 'bg-slate-900 text-white dark:bg-teal-500 dark:text-slate-950'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {snd.label}
                </button>
              ))}
            </div>
          </section>

          <section className="lg:col-span-5 bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col justify-between gap-4">
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  Today&apos;s Sessions
                </h2>
                <span className="text-xs font-mono tabular-nums text-teal-600 dark:text-teal-400">
                  {todaySessions.reduce((sum, s) => sum + s.minutes, 0)} / {data.settings.focusGoalMinutes}m goal
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Completed sessions automatically update your Focus chart
              </p>

              <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800/80">
                {todaySessions.length === 0 ? (
                  <p className="py-6 text-sm text-slate-500 dark:text-slate-400">
                    No focus sessions completed today yet.
                  </p>
                ) : (
                  todaySessions.map((s) => (
                    <div key={s.id} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {s.taskTitle}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">{s.mode}</p>
                      </div>
                      <span className="font-mono tabular-nums text-sm font-semibold text-teal-700 dark:text-teal-300 shrink-0">
                        {s.minutes}m
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                onLogFocus({
                  date: todayKey,
                  minutes: 25,
                  mode: 'Focus',
                  taskTitle: sessionTask.trim() || 'Quick logged session',
                });
                setFocusMessage('Logged 25 min focus session manually.');
              }}
              className="w-full h-10 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              + Log 25m Session Manually
            </button>
          </section>
        </div>
      )}

      {/* JOURNAL */}
      {section === 'journal' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form
            onSubmit={handleSaveJournal}
            className="lg:col-span-5 bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3.5"
          >
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Daily Reflection
            </h2>

            <div>
              <label className="text-xs text-slate-500 dark:text-slate-400 block mb-1.5">
                Mood · {getMoodLabel(jMood)}
              </label>
              <div className="grid grid-cols-5 gap-1.5">
                {[1, 2, 3, 4, 5].map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setJMood(m)}
                    className={`h-9 rounded-lg font-mono text-sm font-medium ${
                      jMood === m
                        ? 'bg-teal-600 text-white dark:bg-teal-500 dark:text-slate-950'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            <input
              type="text"
              value={jWin}
              onChange={(e) => setJWin(e.target.value)}
              placeholder="One win today..."
              className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm"
            />
            <input
              type="text"
              value={jLesson}
              onChange={(e) => setJLesson(e.target.value)}
              placeholder="What did I learn?"
              className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm"
            />
            <input
              type="text"
              value={jGratitude}
              onChange={(e) => setJGratitude(e.target.value)}
              placeholder="Grateful for..."
              className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm"
            />
            <textarea
              rows={4}
              value={jNote}
              onChange={(e) => setJNote(e.target.value)}
              placeholder="Freeform thoughts..."
              className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm resize-none"
            />
            <button
              type="submit"
              className="w-full h-11 rounded-xl bg-teal-600 text-white text-sm font-medium hover:bg-teal-700 transition-colors"
            >
              Save Entry
            </button>
          </form>

          <div className="lg:col-span-7 space-y-4">
            <input
              type="text"
              value={jSearch}
              onChange={(e) => setJSearch(e.target.value)}
              placeholder="Search past entries..."
              className="w-full h-11 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#121820] text-sm"
            />

            {filteredJournal.length === 0 ? (
              <div className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No journal entries found.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredJournal.map((entry) => (
                  <article
                    key={entry.id}
                    className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                        {formatShortDate(entry.date)} · Mood {entry.mood}/5 ({getMoodLabel(entry.mood)})
                      </p>
                      <button
                        type="button"
                        onClick={() => onDeleteJournal(entry.id)}
                        aria-label="Delete entry"
                        className="p-1.5 text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                    {entry.win && (
                      <p className="text-sm text-slate-900 dark:text-slate-100">
                        <span className="font-semibold">Win:</span> {entry.win}
                      </p>
                    )}
                    {entry.lesson && (
                      <p className="text-sm text-slate-700 dark:text-slate-300">
                        <span className="font-semibold">Lesson:</span> {entry.lesson}
                      </p>
                    )}
                    {entry.gratitude && (
                      <p className="text-sm text-slate-700 dark:text-slate-300">
                        <span className="font-semibold">Grateful for:</span> {entry.gratitude}
                      </p>
                    )}
                    {entry.note && (
                      <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed pt-1 border-t border-slate-100 dark:border-slate-800/80">
                        {entry.note}
                      </p>
                    )}
                  </article>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SETTINGS & INSTALL */}
      {section === 'settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Install as App */}
          <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-start gap-3">
              <Smartphone className="w-5 h-5 text-teal-600 dark:text-teal-400 mt-0.5 shrink-0" />
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  Install Core on Your Phone
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  Core is built as a lightweight offline-ready app (PWA). It installs straight to your Android or iPhone home screen with full-screen launch and tiny storage usage — ideal for low-end phones.
                </p>
              </div>
            </div>

            {isInstalled ? (
              <p className="text-sm font-medium text-teal-700 dark:text-teal-300">
                Core is already installed on this device.
              </p>
            ) : (
              <button
                type="button"
                onClick={isInstallable ? () => onInstallApp() : onOpenInstallModal}
                className="w-full h-11 rounded-xl bg-teal-600 text-white text-sm font-medium hover:bg-teal-700 transition-colors"
              >
                {isInstallable ? 'Install Core App Now' : 'Download / Install Guide'}
              </button>
            )}
            {!forcedSection && (
              <div className="md:hidden pt-2 border-t border-slate-100 dark:border-slate-800 flex gap-2">
                <button
                  type="button"
                  onClick={() => onNavigate('tasks')}
                  className="flex-1 h-10 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium"
                >
                  Open Tasks & Goals
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('charts')}
                  className="flex-1 h-10 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium"
                >
                  Open Charts
                </button>
              </div>
            )}
            {isIOS && !isInstallable && !isInstalled && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                On iPhone Safari: Share → Add to Home Screen.
              </p>
            )}
          </section>

          {/* Theme & Profile */}
          <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Appearance & Goals
              </h2>
              <button
                type="button"
                onClick={onToggleTheme}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {data.settings.theme === 'dark' ? (
                  <>
                    <Sun className="w-3.5 h-3.5" /> Light Mode
                  </>
                ) : (
                  <>
                    <Moon className="w-3.5 h-3.5" /> Dark Mode
                  </>
                )}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <label className="block">
                <span className="text-xs text-slate-500 dark:text-slate-400">Your name</span>
                <input
                  type="text"
                  value={data.settings.name}
                  onChange={(e) => onUpdateSettings({ name: e.target.value })}
                  className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60"
                />
              </label>
              <label className="block">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Water goal (ml · max 6,000 / 6 L lock)
                </span>
                <input
                  type="number"
                  step={250}
                  min={500}
                  max={6000}
                  value={data.settings.waterGoalMl}
                  onChange={(e) =>
                    onUpdateSettings({
                      waterGoalMl: Math.min(6000, Math.max(500, Number(e.target.value) || 2500)),
                    })
                  }
                  className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 font-mono"
                />
              </label>
              <label className="block">
                <span className="text-xs text-slate-500 dark:text-slate-400">Sleep goal (hours)</span>
                <input
                  type="number"
                  step={0.5}
                  min={4}
                  max={12}
                  value={data.settings.sleepGoalHours}
                  onChange={(e) => onUpdateSettings({ sleepGoalHours: Number(e.target.value) || 7.5 })}
                  className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 font-mono"
                />
              </label>
              <label className="block">
                <span className="text-xs text-slate-500 dark:text-slate-400">Focus goal (min/day)</span>
                <input
                  type="number"
                  step={15}
                  min={15}
                  value={data.settings.focusGoalMinutes}
                  onChange={(e) => onUpdateSettings({ focusGoalMinutes: Number(e.target.value) || 120 })}
                  className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 font-mono"
                />
              </label>
              <label className="block">
                <span className="text-xs text-slate-500 dark:text-slate-400">Calorie goal (kcal)</span>
                <input
                  type="number"
                  step={50}
                  min={1000}
                  value={data.settings.calorieGoal ?? 2200}
                  onChange={(e) => onUpdateSettings({ calorieGoal: Number(e.target.value) || 2200 })}
                  className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 font-mono"
                />
              </label>
              <label className="block">
                <span className="text-xs text-slate-500 dark:text-slate-400">Protein goal (grams)</span>
                <input
                  type="number"
                  step={5}
                  min={40}
                  value={data.settings.proteinGoalGrams ?? 140}
                  onChange={(e) => onUpdateSettings({ proteinGoalGrams: Number(e.target.value) || 140 })}
                  className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 font-mono"
                />
              </label>
              <label className="block">
                <span className="text-xs text-slate-500 dark:text-slate-400">Screen-time limit (hrs)</span>
                <input
                  type="number"
                  step={0.5}
                  min={0.5}
                  max={12}
                  value={data.settings.screenTimeLimitHours ?? 3}
                  onChange={(e) => onUpdateSettings({ screenTimeLimitHours: Number(e.target.value) || 3 })}
                  className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 font-mono"
                />
              </label>
              <label className="block">
                <span className="text-xs text-slate-500 dark:text-slate-400">Wake-up alarm</span>
                <input
                  type="time"
                  value={data.settings.wakeTime}
                  onChange={(e) => onUpdateSettings({ wakeTime: e.target.value })}
                  className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 font-mono"
                />
              </label>
              <label className="block">
                <span className="text-xs text-slate-500 dark:text-slate-400">Bedtime target</span>
                <input
                  type="time"
                  value={data.settings.bedTime}
                  onChange={(e) => onUpdateSettings({ bedTime: e.target.value })}
                  className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 font-mono"
                />
              </label>
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                    Screen-Time Overuse Alerts
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Warn with voice & lock screen if active screen time crosses limit
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={data.settings.screenTimeAlertEnabled ?? true}
                  onClick={() =>
                    onUpdateSettings({
                      screenTimeAlertEnabled: !(data.settings.screenTimeAlertEnabled ?? true),
                    })
                  }
                  className={`w-11 h-6 rounded-full transition-colors p-0.5 shrink-0 ${
                    (data.settings.screenTimeAlertEnabled ?? true)
                      ? 'bg-teal-600 dark:bg-teal-500'
                      : 'bg-slate-300 dark:bg-slate-700'
                  }`}
                >
                  <span
                    className={`block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                      (data.settings.screenTimeAlertEnabled ?? true)
                        ? 'translate-x-5'
                        : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                    Talkative Motivating AI Coach
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Rich, energetic male mentor conversation vs short crisp coaching
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={data.settings.talkativeCoach ?? true}
                  onClick={() =>
                    onUpdateSettings({
                      talkativeCoach: !(data.settings.talkativeCoach ?? true),
                    })
                  }
                  className={`w-11 h-6 rounded-full transition-colors p-0.5 shrink-0 ${
                    (data.settings.talkativeCoach ?? true)
                      ? 'bg-teal-600 dark:bg-teal-500'
                      : 'bg-slate-300 dark:bg-slate-700'
                  }`}
                >
                  <span
                    className={`block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                      (data.settings.talkativeCoach ?? true) ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>
          </section>

          {/* Voice & Phone TTS Engine (Lightweight Local Male TTS for Low-End Phones) */}
          <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white inline-flex items-center gap-2">
                  <Volume2 className="w-4 h-4 text-teal-500" />
                  Phone Voice &amp; Local Male TTS
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                  Local Phone mode uses your phone&apos;s built-in hardware Google/Apple Speech engine (0 MB extra download, near-zero RAM, works smoothly on budget phones &amp; offline).
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  speakCoachSpeech(
                    `Stay focused ${data.settings.name}. Posture tall, chest proud, one disciplined rep at a time.`,
                    data.settings,
                    'Deep, calm, authoritative, grounded male Stoic mentor voice',
                    { isCue: false }
                  )
                }
                className="px-3.5 h-9 rounded-xl bg-teal-600 text-white text-xs font-semibold shrink-0 hover:bg-teal-700 active:scale-95 transition"
              >
                Test Voice
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'local' as TTSEngine, label: 'Local Male', sub: '0MB · Budget Phone' },
                  { id: 'hybrid' as TTSEngine, label: 'Hybrid', sub: 'Local Cues + AI' },
                  { id: 'gemini' as TTSEngine, label: 'Gemini AI', sub: 'Cloud Male HD' },
                ] as const
              ).map((modeOpt) => {
                const active = (data.settings.ttsEngine || 'local') === modeOpt.id;
                return (
                  <button
                    key={modeOpt.id}
                    type="button"
                    onClick={() => onUpdateSettings({ ttsEngine: modeOpt.id })}
                    className={`p-3 rounded-xl border text-left transition-all ${
                      active
                        ? 'bg-teal-50 dark:bg-teal-950/40 border-teal-500 text-teal-900 dark:text-teal-200'
                        : 'bg-slate-50 dark:bg-[#0D131B] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <p className="text-xs font-bold">{modeOpt.label}</p>
                    <p className="text-[10px] opacity-80 mt-0.5">{modeOpt.sub}</p>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <label className="block">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  On-Device Male Voice ({localVoices.length} detected)
                </span>
                <select
                  value={data.settings.localVoiceURI || ''}
                  onChange={(e) => onUpdateSettings({ localVoiceURI: e.target.value })}
                  className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-xs font-medium"
                >
                  <option value="">
                    Auto Ranked Male ({localVoices[0]?.name || 'Phone Default Male'})
                  </option>
                  {localVoices.map((v) => (
                    <option key={v.voiceURI} value={v.voiceURI}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Cloud Male Voice Persona (Hybrid / Gemini)
                </span>
                <select
                  value={data.settings.voiceName}
                  onChange={(e) => onUpdateSettings({ voiceName: e.target.value as VoiceName })}
                  className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-xs font-medium"
                >
                  <option value="Charon">Charon · Deep Stoic Male</option>
                  <option value="Fenrir">Fenrir · Bold Mentor Male</option>
                  <option value="Puck">Puck · Crisp Coach Male</option>
                </select>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
              <label className="block space-y-1.5">
                <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>Speech Speed</span>
                  <span className="font-mono">{(data.settings.localVoiceRate ?? 0.98).toFixed(2)}×</span>
                </div>
                <input
                  type="range"
                  min={0.8}
                  max={1.2}
                  step={0.02}
                  value={data.settings.localVoiceRate ?? 0.98}
                  onChange={(e) => onUpdateSettings({ localVoiceRate: Number(e.target.value) })}
                  className="w-full accent-teal-600"
                />
              </label>

              <label className="block space-y-1.5">
                <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>Masculine Pitch Tone</span>
                  <span className="font-mono">{(data.settings.localVoicePitch ?? 0.9).toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={0.75}
                  max={1.05}
                  step={0.02}
                  value={data.settings.localVoicePitch ?? 0.9}
                  onChange={(e) => onUpdateSettings({ localVoicePitch: Number(e.target.value) })}
                  className="w-full accent-teal-600"
                />
              </label>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800/80 text-[11px] text-slate-500 dark:text-slate-400">
              <span>Tip: On Android, Settings → Speech Services by Google → English Male voice gives studio quality offline.</span>
              <button
                type="button"
                onClick={stopActiveSpeech}
                className="ml-2 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium shrink-0"
              >
                Stop
              </button>
            </div>
          </section>

          {/* Performance & Friction Settings */}
          <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Lite Mode &amp; Friction Delay
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Tune speed for budget phones and choose cooldown delay before snoozing or resetting streaks.
              </p>
            </div>

            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  Lite / Battery-Saver Mode
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Disables blur effects &amp; ambient animations for faster rendering on older phones
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(data.settings.liteMode)}
                onClick={() => onUpdateSettings({ liteMode: !data.settings.liteMode })}
                className={`w-11 h-6 rounded-full transition-colors p-0.5 shrink-0 ${
                  data.settings.liteMode ? 'bg-teal-600 dark:bg-teal-500' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                    data.settings.liteMode ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <label className="block space-y-1.5">
              <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>Strict Snooze / Reset Friction Delay</span>
                <span className="font-mono">{data.settings.frictionDelaySeconds ?? 30}s</span>
              </div>
              <input
                type="range"
                min={5}
                max={60}
                step={5}
                value={data.settings.frictionDelaySeconds ?? 30}
                onChange={(e) => onUpdateSettings({ frictionDelaySeconds: Number(e.target.value) })}
                className="w-full accent-teal-600"
              />
            </label>
          </section>

          {/* Modular Feature Toggles */}
          <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Modules
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Keep only the trackers you want active — easy to expand anytime
              </p>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {moduleList.map((mod) => {
                const enabled = data.settings.modules[mod.key];
                return (
                  <div key={mod.key} className="py-2.5 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-medium text-slate-800 dark:text-slate-200">{mod.label}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">{mod.desc}</p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={enabled}
                      onClick={() => onToggleModule(mod.key)}
                      className={`w-11 h-6 rounded-full transition-colors p-0.5 shrink-0 ${
                        enabled ? 'bg-teal-600 dark:bg-teal-500' : 'bg-slate-300 dark:bg-slate-700'
                      }`}
                    >
                      <span
                        className={`block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                          enabled ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Backup & Data */}
          <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Personal Backup & Data
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                All your records stay privately on this device. Export a JSON backup anytime.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  onExport();
                  setFeedback('Backup downloaded.');
                }}
                className="h-11 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-medium inline-flex items-center justify-center gap-2"
              >
                <Download className="w-4 h-4" />
                Export Backup
              </button>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="h-11 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center justify-center gap-2 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Upload className="w-4 h-4" />
                Import Backup
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="application/json"
                onChange={handleImportFile}
                className="hidden"
              />
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onRestoreSample();
                  setFeedback('Sample 84-day history loaded.');
                }}
                className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Load Sample Data
              </button>

              {!confirmClear ? (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="px-3.5 py-2 rounded-xl text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                >
                  Clear All & Start Fresh
                </button>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onResetEmpty();
                      setConfirmClear(false);
                      setFeedback('Cleared all records. Ready for a fresh start.');
                    }}
                    className="px-3.5 py-2 rounded-xl bg-rose-600 text-white text-xs font-medium"
                  >
                    Confirm Clear
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="px-3 py-2 text-xs text-slate-500"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>

            {feedback && (
              <p className="text-xs font-medium text-teal-700 dark:text-teal-300">{feedback}</p>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
