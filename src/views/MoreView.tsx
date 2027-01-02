import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Eye,
  EyeOff,
  Moon,
  Pause,
  Play,
  RotateCcw,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  Volume2,
  X,
  KeyRound,
  Lightbulb,
} from 'lucide-react';
import { MiniRing } from '../components/Charts';
import { focusActions, focusMode, formatFocusClock, TIMER_MODES, useFocusTimerState } from '../utils/focusTimer';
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
  getAllLocalVoices,
  LocalVoiceOption,
  onLocalVoicesChanged,
  speakCoachSpeech,
  stopActiveSpeech,
  AMBIENT_SOUNDS,
} from '../utils/audio';
import { formatShortDate, getMoodLabel, toDateKey } from '../utils/date';
import { CommitNumberInput } from '../components/CommitNumberInput';
import { AiProvidersPanel } from '../components/AiProvidersPanel';
import { SettingSelect, SettingToggle } from '../components/SettingControls';
import { PermissionsCenter } from '../components/PermissionsCenter';
import { ClockSettingsCard } from '../components/v5/ClockSettingsCard';
import { SoundVoiceCard } from '../components/v5/SoundVoiceCard';
import { V8SettingsCard } from '../components/v8/V8SettingsCard';
import { V9SettingsCard } from '../components/v9/V9SettingsCard';
import type { AgentMemoryCategory, AgentMemoryEntry } from '../types/core';
const StrictnessCard = React.lazy(() => import('../components/v3/StrictnessCard').then((m) => ({ default: m.StrictnessCard })));
const AgentMemoryPanel = React.lazy(() => import('../components/v3/AgentMemoryPanel').then((m) => ({ default: m.AgentMemoryPanel })));
const BackupsCard = React.lazy(() => import('../components/v3/BackupsCard').then((m) => ({ default: m.BackupsCard })));
import { AccentPicker } from '../components/v4/AccentPicker';
const StorageCard = React.lazy(() => import('../components/v4/StorageCard').then((m) => ({ default: m.StorageCard })));
import { DecryptModal } from '../components/v4/DecryptModal';
import { decryptText } from '../utils/secureBackup';
import { promptsFor, type JournalField } from '../utils/journalPrompts';

interface MoreViewProps {
  /** v5: removes the fixed-id demo items older versions auto-loaded. */
  onRemovePrebuilt?: () => Record<string, number>;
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
  onImport: (text: string) => { ok: boolean; error?: string; encrypted?: boolean };
  onResetEmpty: () => void;
  onRestoreSample: () => void;
  forcedSection?: 'focus' | 'journal' | 'settings';
  /** v3 (settings) */
  onRemember?: (fact: string, category: AgentMemoryCategory, source: AgentMemoryEntry['source']) => string | null;
  onForget?: (id: string) => void;
  onRestoreSnapshot?: (raw: unknown) => void;
  onToast?: (text: string, kind?: 'info' | 'success' | 'warn') => void;
  onRunWizard?: () => void;
  /** v4 */
  onExportEncrypted?: (passphrase: string) => Promise<{ ok: boolean; error?: string }>;
  onRemoveTrack?: (id: string) => void;
  onDeleteProof?: (id: string) => void;
  onClearAiLines?: () => void;
}

export const MoreView: React.FC<MoreViewProps> = ({
  onRemovePrebuilt,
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
  onRemember,
  onForget,
  onRestoreSnapshot,
  onToast,
  onRunWizard,
  onExportEncrypted,
  onRemoveTrack,
  onDeleteProof,
  onClearAiLines,
}) => {
  const [localSection, setLocalSection] = useState<'focus' | 'journal' | 'settings'>('focus');
  const section = forcedSection || localSection;

  // Focus timer lives in a persistent store so a running session survives tab switches.
  // (Session logging + lock warnings are registered once in App.tsx.)
  const focus = useFocusTimerState();
  const mode = focusMode(focus.modeId);
  const { secondsLeft, running } = focus;

  // Journal form state
  const [jMood, setJMood] = useState(4);
  const [jWin, setJWin] = useState('');
  const [jLesson, setJLesson] = useState('');
  const [jGratitude, setJGratitude] = useState('');
  const [jNote, setJNote] = useState('');
  const [jSearch, setJSearch] = useState('');

  // Backup feedback
  const [feedback, setFeedback] = useState('');
  const [pendingEncrypted, setPendingEncrypted] = useState('');
  const [encPass, setEncPass] = useState('');
  const journalPrompts = useMemo(() => promptsFor(), []);
  // named handler: the minifier must keep it (an inline async IIFE after `void` was dropped)
  const exportEncryptedClick = async () => {
    if (!onExportEncrypted) return;
    const res = await onExportEncrypted(encPass);
    setFeedback(res.ok ? 'Encrypted backup downloaded (.corelock).' : res.error || 'Could not encrypt.');
  };
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmSample, setConfirmSample] = useState(false);
  const [aiKeyDraft, setAiKeyDraft] = useState(() => data.settings.geminiApiKey || '');
  const [aiTest, setAiTest] = useState<{ ok: boolean; message: string } | null>(null);
  const [aiTesting, setAiTesting] = useState(false);
  const [showAiKey, setShowAiKey] = useState(false);
  const [localVoices, setLocalVoices] = useState<LocalVoiceOption[]>(() => getAllLocalVoices());
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const sync = () => setLocalVoices(getAllLocalVoices());
    sync();
    return onLocalVoicesChanged(sync);
  }, []);

  const todayKey = toDateKey();
  const totalSeconds = mode.minutes * 60;

  const formattedClock = formatFocusClock(secondsLeft);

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
    if (!jWin.trim() && !jNote.trim() && !jGratitude.trim() && !jLesson.trim()) {
      setFeedback('Nothing to save yet — write a win, lesson, gratitude or note first.');
      window.setTimeout(() => setFeedback(''), 2500);
      return;
    }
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
      const text = String(reader.result || '');
      const result = onImport(text);
      if (result.encrypted) {
        setPendingEncrypted(text);
        setEncPass('');
        setFeedback('This backup is encrypted — type its passphrase.');
      } else {
        setFeedback(result.ok ? 'Backup restored successfully.' : result.error || 'Import failed.');
      }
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
                  onClick={() => focusActions.setMode(m.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                    focus.modeId === m.id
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
              value={focus.task}
              onChange={(e) => focusActions.setTask(e.target.value)}
              placeholder="What are you focusing on?"
              className="w-full max-w-sm h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm text-center"
            />

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => focusActions.toggle()}
                className="h-12 px-7 rounded-xl bg-teal-600 text-white font-medium text-sm inline-flex items-center gap-2 hover:bg-teal-700 active:scale-95 transition"
              >
                {running ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                {running ? (focus.deepLock ? 'Locked In' : 'Pause') : 'Start Focus'}
              </button>
              <button
                type="button"
                onClick={() => focusActions.reset()}
                aria-label="Reset timer"
                className="h-12 w-12 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={focus.deepLock}
                onChange={(e) => focusActions.setDeepLock(e.target.checked)}
                className="accent-teal-600 h-4 w-4 rounded"
              />
              Deep-Work Commitment Lock (voice warning if quitting early)
            </label>

            {focus.message && (
              <p className="text-xs font-medium text-teal-700 dark:text-teal-300">{focus.message}</p>
            )}

            {/* Inline Focus Soundscape */}
            <div className="w-full pt-4 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center justify-center gap-2">
              <span className="text-xs text-slate-500 dark:text-slate-400 inline-flex items-center gap-1 mr-1">
                <Volume2 className="w-3.5 h-3.5 text-teal-500" /> Soundscape:
              </span>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  aria-pressed={focus.ambient === 'none'}
                  onClick={() => focusActions.setAmbient('none')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    focus.ambient === 'none'
                      ? 'bg-slate-900 text-white dark:bg-teal-500 dark:text-slate-950'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  Off
                </button>
                {AMBIENT_SOUNDS.map((snd) => (
                  <button
                    key={snd.id}
                    type="button"
                    title={snd.desc}
                    aria-pressed={focus.ambient === snd.id}
                    onClick={() => focusActions.setAmbient(snd.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                      focus.ambient === snd.id
                        ? 'bg-slate-900 text-white dark:bg-teal-500 dark:text-slate-950'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    {snd.label}
                  </button>
                ))}
              </div>
            </div>
          </section>

          <section className="lg:col-span-5 bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col justify-between gap-4">
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  Today&apos;s Sessions
                </h2>
                <span className="text-xs font-mono tabular-nums text-teal-600 dark:text-teal-400">
                  {todaySessions
                    .filter((s) => s.mode === 'Focus' || s.mode === 'Deep')
                    .reduce((sum, s) => sum + s.minutes, 0)}{' '}
                  / {data.settings.focusGoalMinutes}m goal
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
                  taskTitle: focus.task.trim() || 'Quick logged session',
                });
                focusActions.setMessage('Logged 25 min focus session manually.');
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
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-400"><Lightbulb className="w-3.5 h-3.5" /> Need a prompt?</span>
              {(['win', 'lesson', 'gratitude', 'note'] as JournalField[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => {
                    const text = journalPrompts[f];
                    if (f === 'win') setJWin(text);
                    else if (f === 'lesson') setJLesson(text);
                    else if (f === 'gratitude') setJGratitude(text);
                    else setJNote(text);
                  }}
                  aria-label={`Use the ${f} prompt`}
                  className="px-2 py-1 rounded-lg bg-teal-50 dark:bg-teal-500/10 text-teal-700 dark:text-teal-300 text-[11px] font-medium hover:bg-teal-100 dark:hover:bg-teal-500/20 transition"
                >
                  {journalPrompts[f].replace(/…$/, '')}
                </button>
              ))}
            </div>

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
            <AccentPicker value={data.settings.accent} onChange={(accent) => onUpdateSettings({ accent })} />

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
                <CommitNumberInput
                  value={data.settings.waterGoalMl}
                  fallback={2500}
                  min={500}
                  max={6000}
                  step={250}
                  onCommit={(n) => onUpdateSettings({ waterGoalMl: n })}
                  ariaLabel="Water goal in millilitres"
                  className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 font-mono"
                />
              </label>
              <label className="block">
                <span className="text-xs text-slate-500 dark:text-slate-400">Sleep goal (hours)</span>
                <CommitNumberInput
                  value={data.settings.sleepGoalHours}
                  fallback={7.5}
                  min={4}
                  max={14}
                  step={0.5}
                  onCommit={(n) => onUpdateSettings({ sleepGoalHours: n })}
                  ariaLabel="Sleep goal in hours"
                  className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 font-mono"
                />
              </label>
              <label className="block">
                <span className="text-xs text-slate-500 dark:text-slate-400">Focus goal (min/day)</span>
                <CommitNumberInput
                  value={data.settings.focusGoalMinutes}
                  fallback={120}
                  min={5}
                  max={1440}
                  step={15}
                  onCommit={(n) => onUpdateSettings({ focusGoalMinutes: n })}
                  ariaLabel="Focus goal in minutes per day"
                  className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 font-mono"
                />
              </label>
              <label className="block">
                <span className="text-xs text-slate-500 dark:text-slate-400">Calorie goal (kcal)</span>
                <CommitNumberInput
                  value={data.settings.calorieGoal ?? 2200}
                  fallback={2200}
                  min={800}
                  max={10000}
                  step={50}
                  onCommit={(n) => onUpdateSettings({ calorieGoal: n })}
                  ariaLabel="Calorie goal"
                  className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 font-mono"
                />
              </label>
              <label className="block">
                <span className="text-xs text-slate-500 dark:text-slate-400">Protein goal (grams)</span>
                <CommitNumberInput
                  value={data.settings.proteinGoalGrams ?? 140}
                  fallback={140}
                  min={0}
                  max={500}
                  step={5}
                  onCommit={(n) => onUpdateSettings({ proteinGoalGrams: n })}
                  ariaLabel="Protein goal in grams"
                  className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 font-mono"
                />
              </label>
              <label className="block">
                <span className="text-xs text-slate-500 dark:text-slate-400">Screen-time limit (hrs)</span>
                <CommitNumberInput
                  value={data.settings.screenTimeLimitHours ?? 3}
                  fallback={3}
                  min={0.5}
                  max={16}
                  step={0.5}
                  onCommit={(n) => onUpdateSettings({ screenTimeLimitHours: n })}
                  ariaLabel="Screen-time limit in hours"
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

          {/* v2: Multi-provider AI — replaces the single Gemini key card */}
          <AiProvidersPanel data={data} onUpdateSettings={onUpdateSettings} />

          {/* Voice & Phone TTS Engine (Lightweight Local Male TTS for Low-End Phones) */}
          <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white inline-flex items-center gap-2">
                  <Volume2 className="w-4 h-4 text-teal-500" />
                  Voice &amp; Local TTS
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                  Device voice mode uses your phone&apos;s built-in speech engine (0 MB extra download, near-zero RAM, works offline). The AI voice is the deep male coach voice, cached on the device.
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
                  { id: 'local' as TTSEngine, label: 'Device Voice', sub: '0MB · Offline' },
                  { id: 'hybrid' as TTSEngine, label: 'Hybrid', sub: 'Device Cues + AI Voice' },
                  { id: 'gemini' as TTSEngine, label: 'AI Voice', sub: 'Deep male · ~0.6 s' },
                ] as const
              ).map((modeOpt) => {
                const active = (data.settings.ttsEngine || 'gemini') === modeOpt.id;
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

              <div className="block space-y-1.5">
                <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>Local voice volume{data.settings.localVoiceChunking !== false ? ' · chunked reading on' : ''}</span>
                  <span className="font-mono">{Math.round((data.settings.localVoiceVolume ?? 1) * 100)}%</span>
                </div>
                <input type="range" min={0} max={1} step={0.05} value={data.settings.localVoiceVolume ?? 1} onChange={(e) => onUpdateSettings({ localVoiceVolume: Number(e.target.value) })} className="w-full accent-teal-600" />
                <label className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <input type="checkbox" checked={data.settings.localVoiceChunking !== false} onChange={(e) => onUpdateSettings({ localVoiceChunking: e.target.checked })} className="accent-teal-600" />
                  Read long texts sentence-by-sentence (fixes Android stalls)
                </label>
              </div>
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

          {/* v2: Coach & 24/7 automation */}
          <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Coach &amp; 24/7 automation
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                Core pre-writes tomorrow&rsquo;s coaching lines in one cheap request while you&rsquo;re open, then delivers them by notification when the phone is off. Battery-safe: nothing runs on low battery or over budget.
              </p>
            </div>
            <SettingToggle label="Background coach (pre-generate lines)" hint="One batch per open, free tiers first, max two a day" on={data.settings.backgroundCoachEnabled !== false} onChange={(v) => onUpdateSettings({ backgroundCoachEnabled: v })} />
            <SettingSelect label="Proactive “what now?” nudges" value={String(data.settings.nudgeEveryMinutes || 0)} onChange={(v) => onUpdateSettings({ nudgeEveryMinutes: Number(v) })} options={[{ value: '0', label: 'Off' }, { value: '60', label: 'Every hour' }, { value: '120', label: 'Every 2 hours' }, { value: '180', label: 'Every 3 hours' }]} />
            <SettingToggle label="Only when charging" hint="Skip AI nudges & batches on battery" on={Boolean(data.settings.aiNudgesOnlyWhenCharging)} onChange={(v) => onUpdateSettings({ aiNudgesOnlyWhenCharging: v })} />
            <div className="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-3">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">“What are you doing right now?” check-ins</p>
              <SettingToggle label="Check-ins while the app is open" hint="The coach asks on an interval and logs your answer" on={data.settings.activityCheckinEnabled !== false} onChange={(v) => onUpdateSettings({ activityCheckinEnabled: v })} />
              <SettingSelect label="Check-in interval" value={String(data.settings.activityCheckinMinutes ?? 90)} onChange={(v) => onUpdateSettings({ activityCheckinMinutes: Number(v) })} options={[{ value: '0', label: 'Off' }, { value: '30', label: 'Every 30 min' }, { value: '60', label: 'Every hour' }, { value: '90', label: 'Every 90 min' }, { value: '120', label: 'Every 2 hours' }]} />
              <SettingToggle label="Ask out loud" hint="Speak the question with the coach voice" on={data.settings.activityCheckinVoice !== false} onChange={(v) => onUpdateSettings({ activityCheckinVoice: v })} />
              <SettingToggle label="Never inside the sleep window" hint="Quiet hours follow bedtime → wake time" on={data.settings.activityCheckinQuietHours !== false} onChange={(v) => onUpdateSettings({ activityCheckinQuietHours: v })} />
            </div>
            <div className="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-3">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">Music</p>
              <SettingToggle label="Start workout music with a set" hint="Plays your gym track or the Epic Drive station; breathing starts the yoga station" on={data.settings.autoWorkoutMusic !== false} onChange={(v) => onUpdateSettings({ autoWorkoutMusic: v })} />
              <SettingToggle label="Ask for photo proofs" hint="When you log making the bed, face wash, teeth or a clean room without a photo, the coach asks for it and opens the camera" on={data.settings.photoPrompts !== false} onChange={(v) => onUpdateSettings({ photoPrompts: v })} />
              <SettingToggle label="Follow-up reminder when something is missed" hint="A missed reminder comes back once, 30 minutes later, as a one-off catch-up reminder" on={data.settings.autoFollowUpMissed !== false} onChange={(v) => onUpdateSettings({ autoFollowUpMissed: v })} />
              <SettingToggle label="Duck music while the coach speaks" hint="Music lowers automatically when the voice talks" on={data.settings.coachDucksMusic !== false} onChange={(v) => onUpdateSettings({ coachDucksMusic: v })} />
              <label className="block space-y-1.5">
                <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400"><span>Music volume</span><span className="font-mono">{Math.round((data.settings.musicVolume ?? 0.7) * 100)}%</span></div>
                <input type="range" min={0} max={1} step={0.05} value={data.settings.musicVolume ?? 0.7} onChange={(e) => onUpdateSettings({ musicVolume: Number(e.target.value) })} className="w-full accent-teal-600" />
              </label>
            </div>
            <div className="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-3">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">Place mode</p>
              <SettingSelect label="Where are you usually now?" value={data.settings.placeMode || 'Home'} onChange={(v) => onUpdateSettings({ placeMode: v as UserSettings['placeMode'] })} options={['Home', 'Gym', 'Office', 'School', 'Outside', 'Other'].map((x) => ({ value: x, label: x }))} />
            </div>
            <div className="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-3">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">Phone Reality (other apps)</p>
              <SettingToggle label="Read other-app usage (Android)" hint="Needs Usage access — core measures total phone minutes and warns per app" on={Boolean(data.settings.phoneRealityEnabled)} onChange={(v) => onUpdateSettings({ phoneRealityEnabled: v })} />
              {Object.entries(data.settings.phoneRealityPerAppLimits || {}).length > 0 && (
                <ul className="space-y-1">
                  {Object.entries(data.settings.phoneRealityPerAppLimits || {}).map(([app, min]) => (
                    <li key={app} className="flex items-center justify-between text-xs">
                      <span className="truncate">{app}</span>
                      <span className="flex items-center gap-2 font-mono tabular-nums text-slate-500">
                        {min}m/day
                        <button type="button" aria-label={`Remove ${app} limit`} onClick={() => { const next = { ...(data.settings.phoneRealityPerAppLimits || {}) }; delete next[app]; onUpdateSettings({ phoneRealityPerAppLimits: next }); }} className="p-1 text-slate-400 hover:text-rose-600"><X className="w-3 h-3" /></button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-[10px] text-slate-400">Ask the AI coach: “limit TikTok to 30 minutes a day”.</p>
            </div>
          </section>

          <PermissionsCenter />

          {/* v5: location time zone + network time + missed tracking + prebuilt cleanup */}
          <ClockSettingsCard data={data} onUpdateSettings={onUpdateSettings} onToast={onToast} onRemovePrebuilt={onRemovePrebuilt} />
          <SoundVoiceCard data={data} onUpdateSettings={onUpdateSettings} />
          <V8SettingsCard data={data} onUpdateSettings={onUpdateSettings} onToast={onToast} />
          <V9SettingsCard data={data} onUpdateSettings={onUpdateSettings} onToast={onToast} />

          {/* v3: strictness, coach memory, backups & export */}
          <React.Suspense fallback={null}>
            <StrictnessCard settings={data.settings} onUpdate={onUpdateSettings} onToast={onToast || (() => {})} />
          </React.Suspense>
          {onRemember && onForget && (
            <React.Suspense fallback={null}>
              <AgentMemoryPanel data={data} onRemember={onRemember} onForget={onForget} />
            </React.Suspense>
          )}
          {onRestoreSnapshot && (
            <React.Suspense fallback={null}>
              <BackupsCard data={data} onRestore={onRestoreSnapshot} onToast={onToast || (() => {})} />
            </React.Suspense>
          )}
          {onClearAiLines && onRemoveTrack && onDeleteProof && (
            <React.Suspense fallback={<span className="text-xs text-slate-400">Loading storage…</span>}>
              <StorageCard data={data} onRemoveTrack={onRemoveTrack} onDeleteProof={onDeleteProof} onClearAiLines={onClearAiLines} onToast={onToast} />
            </React.Suspense>
          )}
          {onRunWizard && (
            <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">First-day setup</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Re-run the two-minute wizard (name, sleep, goals, starter pack, strictness, AI key). Nothing you already have is replaced.</p>
              </div>
              <button type="button" onClick={onRunWizard} className="h-10 px-4 rounded-xl bg-teal-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 active:scale-95 transition">Start the wizard</button>
            </section>
          )}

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
              {onExportEncrypted && (
                <div className="flex items-center gap-2">
                  <input
                    type="password"
                    value={encPass}
                    onChange={(e) => setEncPass(e.target.value)}
                    placeholder="Passphrase (6+ chars)"
                    aria-label="Backup passphrase"
                    autoComplete="new-password"
                    className="flex-1 min-w-0 h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-xs"
                  />
                  <button
                    type="button"
                    aria-label="Export encrypted backup"
                    title="Export encrypted backup (.corelock)"
                    onClick={() => void exportEncryptedClick()}
                    className="h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center justify-center gap-2 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
                  >
                    <KeyRound className="w-4 h-4" />
                    Encrypted
                  </button>
                </div>
              )}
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
              {pendingEncrypted && (
                <DecryptModal
                  onClose={() => setPendingEncrypted('')}
                  onSubmit={async (pass) => {
                    try {
                      const plain = await decryptText(JSON.parse(pendingEncrypted) as Parameters<typeof decryptText>[0], pass);
                      const res = onImport(plain);
                      if (!res.ok) return { ok: false, error: res.error || 'Import failed.' };
                      setPendingEncrypted('');
                      setFeedback('Encrypted backup restored successfully.');
                      return { ok: true };
                    } catch (e) {
                      return { ok: false, error: e instanceof Error ? e.message : 'Wrong passphrase.' };
                    }
                  }}
                />
              )}
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center gap-2">
              {!confirmSample ? (
                <button
                  type="button"
                  onClick={() => setConfirmSample(true)}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Load Sample Data
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-amber-600 dark:text-amber-400">
                    Replace ALL your records with demo data? (A safety copy is kept.)
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onRestoreSample();
                      setConfirmSample(false);
                      setFeedback('Sample 84-day history loaded. Your previous data is kept as a safety copy.');
                    }}
                    className="px-3 py-2 rounded-xl bg-amber-600 text-white text-xs font-semibold"
                  >
                    Yes, load sample
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmSample(false)}
                    className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs"
                  >
                    Cancel
                  </button>
                </div>
              )}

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
