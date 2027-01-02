import React, { useRef, useState } from 'react';
import { Activity, AudioLines, Flame, Flower2, Music2, Music4, Play, Plus, LoaderCircle, Sparkles, Square, Trash2, Trophy, Zap } from 'lucide-react';
import type { CoreData, MusicScope, MusicTrack } from '../types/core';
import { MAX_MUSIC_TRACK_BYTES, deleteMusicAudio, readAudioDuration, saveMusicAudio } from '../utils/mediaDb';
import { realNowMs } from '../utils/clock';
import { MUSIC_SCOPES, PROCEDURAL_META, playProcedural, playTrack, stopMusic, tracksForScope, useMusicPlayer, type ProceduralKind } from '../utils/music';

const PROC_ICON: Record<ProceduralKind, typeof Music4> = {
  epic: AudioLines,
  beast: Flame,
  champion: Trophy,
  hustle: Zap,
  cardio: Activity,
  yoga: Flower2,
  calm: Music4,
  motivation: Sparkles,
  focus: Music2,
  sleep: Music2,
};

interface MusicPageProps {
  data: CoreData;
  onAddTrack: (track: Omit<MusicTrack, 'id' | 'addedAt'>) => void;
  onDeleteTrack: (id: string) => void;
  onUpdateTrack: (id: string, patch: Partial<MusicTrack>) => void;
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const MusicPage: React.FC<MusicPageProps> = ({ data, onAddTrack, onDeleteTrack, onUpdateTrack }) => {
  const [scope, setScope] = useState<MusicScope>('workout');
  const [busy, setUploading] = useState(false);
  const [notice, setNotice] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);
  const player = useMusicPlayer();
  const tracks = data.musicTracks || [];
  const visible = tracksForScope(tracks, scope);
  const scopeInfo = MUSIC_SCOPES.find((s) => s.id === scope);

  const upload = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    if (file.size > MAX_MUSIC_TRACK_BYTES) {
      setNotice(`"${file.name}" is too large (max ${formatMb(MAX_MUSIC_TRACK_BYTES)}).`);
      return;
    }
    setUploading(true);
    setNotice('');
    try {
      const mediaId = `music_${realNowMs().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      const stored = await saveMusicAudio(mediaId, file);
      if (!stored) {
        setNotice('Could not save the track on this device (storage full?).');
        return;
      }
      const durationSec = await readAudioDuration(file);
      onAddTrack({ name: file.name.replace(/\.[^.]+$/, ''), scope, mediaId, mimeType: stored.mimeType, sizeBytes: file.size, durationSec: Math.round(durationSec) || undefined });
      setNotice(`Added "${file.name}" to ${scopeInfo?.label}.`);
    } catch {
      setNotice('Could not read that file.');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const remove = async (t: MusicTrack) => {
    if (player.source === 'track' && player.trackId === t.id) stopMusic();
    await deleteMusicAudio(t.mediaId);
    onDeleteTrack(t.id);
  };

  // v7: a section only offers its own stations (plus the ones marked Anywhere) — in the Gym you see gym music, nowhere else.
  const procedure: ProceduralKind[] = (Object.keys(PROCEDURAL_META) as ProceduralKind[]).filter((k) => PROCEDURAL_META[k].scope === scope || PROCEDURAL_META[k].scope === 'general');

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono text-teal-600 dark:text-teal-400">Scoped music · procedural mixes</p>
          <h1 className="mt-1 text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">Music</h1>
          <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400 max-w-xl">Music is scoped: gym tracks and stations only appear in the Gym, cardio in cardio sessions, yoga in yoga and breathing. Upload your own tracks or let the coach pick a station for what you are doing.</p>
        </div>
        <div className="flex flex-wrap gap-2 self-start sm:self-auto">
          <input ref={fileRef} type="file" accept="audio/*" className="hidden" onChange={(e) => void upload(e.target.files)} />
          <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} className="h-10 px-3.5 rounded-xl bg-teal-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 active:scale-95 transition">
            {busy ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />} Upload to {scopeInfo?.label}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {MUSIC_SCOPES.map((s) => (
          <button key={s.id} type="button" onClick={() => setScope(s.id)} className={`flex-1 min-w-[108px] max-w-[190px] px-3 h-9 rounded-xl text-xs font-semibold whitespace-nowrap transition ${scope === s.id ? 'bg-teal-600 text-white' : 'bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'}`}>
            {s.label}
            <span className="ml-1 opacity-70 tabular-nums">{tracksForScope(tracks, s.id).length}</span>
          </button>
        ))}
      </div>
      <p className="text-[11px] text-slate-400 -mt-3">{scopeInfo?.hint} (+ tracks marked “Anywhere”).</p>

      {/* Uploaded tracks */}
      <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-3">
        <h2 className="text-lg font-bold text-slate-900 dark:text-white">Tracks for {scopeInfo?.label}</h2>
        {notice && <p className="text-xs text-teal-700 dark:text-teal-300">{notice}</p>}
        {visible.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center space-y-2">
            <p className="text-sm text-slate-500 dark:text-slate-400">No music here yet. Upload an MP3 / M4A / WAV (up to {formatMb(MAX_MUSIC_TRACK_BYTES)}) and it will only show in this section.</p>
            <button type="button" onClick={() => fileRef.current?.click()} className="px-3.5 h-9 rounded-xl bg-teal-600 text-white text-xs font-semibold">Choose a track</button>
          </div>
        ) : (
          <ul className="space-y-2">
            {visible.map((t) => {
              const playing = player.source === 'track' && player.trackId === t.id;
              return (
                <li key={t.id} className="flex items-center gap-3 p-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131B]">
                  <button type="button" onClick={() => (playing ? stopMusic() : void playTrack(t, visible))} aria-label={playing ? 'Stop' : `Play ${t.name}`} className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 ${playing ? 'bg-teal-600 text-white' : 'bg-white dark:bg-slate-800 text-teal-600 dark:text-teal-300 border border-slate-200 dark:border-slate-700'}`}>
                    {playing ? <Square className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
                  </button>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">{t.name}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{t.scope} · {formatMb(t.sizeBytes)}{t.durationSec ? ` · ${Math.floor(t.durationSec / 60)}:${String(t.durationSec % 60).padStart(2, '0')}` : ''}</p>
                  </div>
                  <select value={t.scope} onChange={(e) => onUpdateTrack(t.id, { scope: e.target.value as MusicScope })} aria-label="Track section" className="h-8 text-[11px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
                    {MUSIC_SCOPES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                  </select>
                  <button type="button" onClick={() => void remove(t)} aria-label={`Delete ${t.name}`} className="p-1.5 text-slate-400 hover:text-rose-600"><Trash2 className="w-3.5 h-3.5" /></button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Procedural */}
      <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">Stations for {scopeInfo?.label}</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Generated live on your phone — 0 MB, no key, no download. They play while Core is open and pause when the screen is off. The coach can start any of them by name ("play cardio", "something calm").</p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {procedure.map((k) => {
            const Icon = PROC_ICON[k];
            const playing = player.source === 'procedural' && player.kind === k && player.playing;
            return (
              <button key={k} type="button" onClick={() => (playing ? stopMusic() : playProcedural(k))} className={`flex items-center gap-3 p-4 rounded-2xl border text-left transition ${playing ? 'border-teal-500 bg-teal-50 dark:bg-teal-950/40' : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131B]'}`}>
                <span className={`h-11 w-11 rounded-xl flex items-center justify-center ${playing ? 'bg-teal-500 text-white' : 'bg-white dark:bg-slate-800 text-teal-600 dark:text-teal-300'}`}><Icon className="w-5 h-5" /></span>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-semibold text-slate-900 dark:text-white">{PROCEDURAL_META[k].label}</span>
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400">{PROCEDURAL_META[k].blurb}</span>
                </span>
                {playing ? <Square className="w-4 h-4 text-teal-600" /> : <Play className="w-4 h-4 text-slate-400" />}
              </button>
            );
          })}
        </div>
      </section>

      {busy && (
        <div className="fixed inset-x-0 bottom-24 z-50 flex justify-center pointer-events-none">
          <span className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs shadow-lg inline-flex items-center gap-2"><LoaderCircle className="w-3.5 h-3.5 animate-spin" /> Saving track…</span>
        </div>
      )}
    </div>
  );
};
