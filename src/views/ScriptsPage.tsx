import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpenText, Heart, LoaderCircle, Pause, PenLine, Play, Sparkles, Square, Trash2, X } from 'lucide-react';
import type { CoreData, Script, ScriptKind, ScriptSection, UserSettings } from '../types/core';
import { aiRequest } from '../services/ai';
import { on } from '../utils/appBus';
import { narrateScript, stopActiveSpeech, type ScriptPlayback } from '../utils/audio';

const KIND_LABEL: Record<ScriptKind, string> = {
  motivation: 'Motivation',
  morning: 'Morning',
  night: 'Night',
  bedtime: 'Bedtime',
  workout: 'Workout',
  meditation: 'Meditation',
  breathing: 'Breathing',
  habit: 'Habit',
  custom: 'Custom',
};

const KINDS = Object.keys(KIND_LABEL) as ScriptKind[];

const PROMPT_SUGGESTIONS = [
  'A 5-minute morning fire-up for a day I want to skip',
  'A bedtime wind-down that makes me put the phone away',
  'A brutal-but-kind workout pep talk for push day',
  'A 10-minute body-scan meditation for anxiety',
  'A short script to read when I want to break my diet',
];

interface ScriptsPageProps {
  data: CoreData;
  settings: UserSettings;
  onAdd: (script: Omit<Script, 'id' | 'createdAt'>) => void;
  onDelete: (id: string) => void;
  onUpdate: (id: string, patch: Partial<Script>) => void;
  onRecordPlayed: (id: string) => void;
}

export const ScriptsPage: React.FC<ScriptsPageProps> = ({ data, settings, onAdd, onDelete, onUpdate, onRecordPlayed }) => {
  const scripts = useMemo(() => [...(data.scripts || [])].sort((a, b) => Number(b.favorite || false) - Number(a.favorite || false)), [data.scripts]);
  const [filter, setFilter] = useState<'all' | ScriptKind>('all');
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [sectionIdx, setSectionIdx] = useState(-1);
  const [showGen, setShowGen] = useState(false);
  const [showWrite, setShowWrite] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [genKind, setGenKind] = useState<ScriptKind>('motivation');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [writeTitle, setWriteTitle] = useState('');
  const [writeText, setWriteText] = useState('');
  const [writeKind, setWriteKind] = useState<ScriptKind>('custom');
  const [sleepMin, setSleepMin] = useState(0);
  const playbackRef = useRef<ScriptPlayback | null>(null);
  const addRef = useRef(onAdd);
  addRef.current = onAdd;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const visible = filter === 'all' ? scripts : scripts.filter((s) => s.kind === filter);

  const play = (script: Script) => {
    playbackRef.current?.stop();
    if (playingId === script.id) {
      setPlayingId(null);
      setSectionIdx(-1);
      return;
    }
    const sections: ScriptSection[] = script.sections?.length ? script.sections : splitSections(script.text);
    setPlayingId(script.id);
    setSectionIdx(0);
    onRecordPlayed(script.id);
    const playback = narrateScript(sections, settingsRef.current, {
      voiceStyle: script.voiceStyle,
      onSection: (i) => setSectionIdx(i),
      maxSeconds: sleepMin ? sleepMin * 60 : undefined,
    });
    playbackRef.current = playback;
    void playback.done.finally(() => {
      if (playbackRef.current === playback) {
        setPlayingId(null);
        setSectionIdx(-1);
      }
    });
  };

  const stop = () => {
    playbackRef.current?.stop();
    playbackRef.current = null;
    stopActiveSpeech();
    setPlayingId(null);
    setSectionIdx(-1);
  };

  // The agent's play_script tool navigates here and starts a script by id.
  useEffect(() => {
    const off = on('playScript', ({ scriptId }) => {
      const s = (data.scripts || []).find((x) => x.id === scriptId);
      if (s) window.setTimeout(() => play(s), 250);
    });
    return () => {
      off();
      playbackRef.current?.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.scripts]);

  const generate = async () => {
    const brief = prompt.trim();
    if (!brief || busy) return;
    setBusy(true);
    setNotice('');
    try {
      const res = await aiRequest<Script>('/api/script/generate', { title: '', kind: genKind, brief, name: settings.name });
      onAdd({ title: res.title, kind: res.kind || genKind, text: res.text, sections: res.sections, voiceStyle: res.voiceStyle, durationMin: Math.max(1, Math.round(res.text.split(/\s+/).length / 140)), source: 'ai' });
      setShowGen(false);
      setPrompt('');
      setNotice(`Saved "${res.title}" — tap play to hear it.`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not generate the script.');
    } finally {
      setBusy(false);
    }
  };

  const write = () => {
    if (!writeTitle.trim() || !writeText.trim()) return;
    onAdd({ title: writeTitle.trim(), kind: writeKind, text: writeText.trim(), sections: splitSections(writeText.trim()), durationMin: Math.max(1, Math.round(writeText.trim().split(/\s+/).length / 140)), source: 'user' });
    setShowWrite(false);
    setWriteTitle('');
    setWriteText('');
  };

  const chip = (active: boolean) => `px-3 h-9 rounded-xl text-xs font-semibold whitespace-nowrap transition ${active ? 'bg-teal-600 text-white' : 'bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono text-teal-600 dark:text-teal-400">AI Script Library · read aloud by the coach voice</p>
          <h1 className="mt-1 text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">Scripts</h1>
          <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400 max-w-xl">Ask the coach to write a motivation, morning, bedtime, workout or meditation script — then listen to it anytime, like a coach in your ear. You can also ask the AI chat to “save this as a script”.</p>
        </div>
        <div className="flex flex-wrap gap-2 self-start">
          <button type="button" onClick={() => setShowWrite(true)} className="h-10 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
            <PenLine className="w-3.5 h-3.5" /> Write my own
          </button>
          <button type="button" onClick={() => setShowGen(true)} className="h-10 px-3.5 rounded-xl bg-teal-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 active:scale-95 transition">
            <Sparkles className="w-3.5 h-3.5" /> Generate with AI
          </button>
        </div>
      </div>

      <div className="flex gap-1.5 overflow-x-auto no-scrollbar -mx-1 px-1">
        <button type="button" onClick={() => setFilter('all')} className={chip(filter === 'all')}>All</button>
        {KINDS.map((k) => <button key={k} type="button" onClick={() => setFilter(k)} className={chip(filter === k)}>{KIND_LABEL[k]}</button>)}
      </div>

      {notice && <p className="text-xs text-teal-700 dark:text-teal-300">{notice}</p>}

      {visible.length === 0 ? (
        <div className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-8 text-center space-y-3">
          <BookOpenText className="w-8 h-8 mx-auto text-teal-500" />
          <p className="text-sm text-slate-500 dark:text-slate-400">No scripts yet. The coach can write one for you, or you can paste your own.</p>
          <button type="button" onClick={() => setShowGen(true)} className="px-4 h-9 rounded-xl bg-teal-600 text-white text-xs font-semibold">Write my first script</button>
        </div>
      ) : (
        <ul className="space-y-3">
          {visible.map((s) => {
            const playing = playingId === s.id;
            const sections = s.sections?.length ? s.sections : splitSections(s.text);
            return (
              <li key={s.id} className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3">
                <div className="flex items-start gap-3">
                  <button type="button" onClick={() => (playing ? stop() : play(s))} aria-label={playing ? 'Stop script' : `Play ${s.title}`} className={`h-11 w-11 rounded-xl flex items-center justify-center shrink-0 ${playing ? 'bg-teal-600 text-white animate-pulse' : 'bg-teal-50 dark:bg-teal-950/40 text-teal-600 dark:text-teal-300'}`}>
                    {playing ? <Square className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
                  </button>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">{s.title}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{KIND_LABEL[s.kind] || 'Custom'} · {s.durationMin} min · {sections.length} parts{s.voiceStyle ? ` · ${s.voiceStyle}` : ''}{s.source === 'ai' ? ' · AI' : ' · yours'}</p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button type="button" onClick={() => onUpdate(s.id, { favorite: !s.favorite })} aria-label={s.favorite ? 'Unfavorite' : 'Favorite'} className="p-1.5 text-slate-400 hover:text-rose-500"><Heart className={`w-4 h-4 ${s.favorite ? 'fill-rose-500 text-rose-500' : ''}`} /></button>
                    <button type="button" onClick={() => onDelete(s.id)} aria-label={`Delete ${s.title}`} className="p-1.5 text-slate-400 hover:text-rose-600"><Trash2 className="w-3.5 h-3.5" /></button>
                  </div>
                </div>
                {playing && (
                  <div className="rounded-2xl bg-slate-50 dark:bg-[#0D131B] p-3 space-y-2">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>Part {Math.max(0, sectionIdx) + 1} / {sections.length}{sections[sectionIdx]?.label ? ` · ${sections[sectionIdx].label}` : ''}</span>
                      <span className="flex items-center gap-1"><Pause className="w-3 h-3" /> playing</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div className="h-full bg-teal-500 transition-all" style={{ width: `${sections.length ? ((Math.max(0, sectionIdx) + 1) / sections.length) * 100 : 0}%` }} />
                    </div>
                    {sectionIdx >= 0 && <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-3">{sections[sectionIdx]?.text}</p>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* Sleep timer */}
      <section className="rounded-2xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap items-center gap-2 text-xs">
        <span className="basis-full sm:basis-auto text-slate-500 dark:text-slate-400">Stop playback after</span>
        {[0, 10, 20, 30, 45].map((m) => (
          <button key={m} type="button" onClick={() => setSleepMin(m)} className={`flex-1 min-w-[52px] sm:flex-none sm:min-w-0 sm:px-2.5 px-2 h-9 sm:h-8 rounded-lg font-medium transition ${sleepMin === m ? 'bg-teal-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>{m ? `${m}m` : 'off'}</button>
        ))}
      </section>

      {/* Generate modal */}
      {showGen && (
        <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Generate script">
          <div className="w-full sm:max-w-lg bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-3xl p-5 sm:p-6 space-y-3 animate-slide-up pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">What should the coach write?</h3>
              <button type="button" onClick={() => setShowGen(false)} aria-label="Close" className="p-1 text-slate-400"><X className="w-4 h-4" /></button>
            </div>
            <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={3} placeholder="e.g. a stern morning script for the days I want to stay in bed, 4 minutes" className="w-full px-4 py-3 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131B] text-sm" />
            <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
              {PROMPT_SUGGESTIONS.map((p) => <button key={p} type="button" onClick={() => setPrompt(p)} className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300 whitespace-nowrap">{p}</button>)}
            </div>
            <div className="flex gap-1.5 flex-wrap">
              {KINDS.map((k) => <button key={k} type="button" onClick={() => setGenKind(k)} className={chip(genKind === k)}>{KIND_LABEL[k]}</button>)}
            </div>
            <button type="button" onClick={() => void generate()} disabled={busy || !prompt.trim()} className="w-full h-11 rounded-xl bg-teal-600 text-white text-xs font-semibold disabled:opacity-50 inline-flex items-center justify-center gap-2">
              {busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />} {busy ? 'Writing your script…' : 'Write it'}
            </button>
          </div>
        </div>
      )}

      {/* Write my own */}
      {showWrite && (
        <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Write script">
          <div className="w-full sm:max-w-lg bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-3xl p-5 sm:p-6 space-y-3 animate-slide-up max-h-[92vh] overflow-y-auto pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Write your own script</h3>
              <button type="button" onClick={() => setShowWrite(false)} aria-label="Close" className="p-1 text-slate-400"><X className="w-4 h-4" /></button>
            </div>
            <input value={writeTitle} onChange={(e) => setWriteTitle(e.target.value)} placeholder="Title" className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131B] text-sm" />
            <textarea value={writeText} onChange={(e) => setWriteText(e.target.value)} rows={7} placeholder="Write it the way you want to hear it. Leave a blank line between parts." className="w-full px-4 py-3 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131B] text-sm" />
            <div className="flex gap-1.5 flex-wrap">
              {KINDS.map((k) => <button key={k} type="button" onClick={() => setWriteKind(k)} className={chip(writeKind === k)}>{KIND_LABEL[k]}</button>)}
            </div>
            <button type="button" onClick={write} disabled={!writeTitle.trim() || !writeText.trim()} className="w-full h-11 rounded-xl bg-teal-600 text-white text-xs font-semibold disabled:opacity-50">Save script</button>
          </div>
        </div>
      )}
    </div>
  );
};

/** Splits a plain script into paragraphs so the narrator reads part by part. */
export function splitSections(text: string): ScriptSection[] {
  return text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => ({ label: '', text: p, pauseAfterSec: 1.5 }));
}
