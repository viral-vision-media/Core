import React, { useMemo, useRef, useState } from 'react';
import { now as clockNow, todayKey } from '../utils/clock';
import { Camera, Dumbbell, Droplets, Info, Moon, RotateCcw, ShieldCheck, Sparkles, Utensils, Wand2 } from 'lucide-react';
import type { AvatarData, AvatarLook, BodyProfile, CoreData } from '../types/core';
import { AvatarView, useAvatarState } from '../components/avatar/AvatarView';
import { AVATAR_PRESETS, parseBodyProfile } from '../utils/avatar/engine';
import type { AvatarRenderer, CameraPreset } from '../utils/avatar/renderer';
import { AiError, aiRequest } from '../services/ai';
import { shrinkImage } from '../utils/mediaDb';

export interface AvatarPageProps {
  data: CoreData;
  onUpdateAvatar: (patch: Partial<AvatarData>) => void;
  onToast: (text: string, kind?: 'info' | 'success' | 'warn') => void;
  /** "What should I improve first?" → the coach answers with the avatar in view. */
  onAskCoach: (text: string) => void;
}

type Pane = 'body' | 'face' | 'look';
const CAMERA_LABEL: Array<[CameraPreset, string]> = [
  ['front', 'Front'],
  ['face', 'Face'],
  ['threeQuarter', '3/4'],
  ['back', 'Back'],
];

const PART_META = [
  { key: 'training', label: 'Training', icon: Dumbbell, color: 'bg-emerald-500' },
  { key: 'nutrition', label: 'Nutrition', icon: Utensils, color: 'bg-amber-500' },
  { key: 'hydration', label: 'Hydration', icon: Droplets, color: 'bg-sky-500' },
  { key: 'sleep', label: 'Sleep', icon: Moon, color: 'bg-indigo-500' },
  { key: 'habits', label: 'Habits', icon: ShieldCheck, color: 'bg-teal-500' },
] as const;

const MOOD_LINE: Record<string, string> = {
  happy: 'Content — the day is going your way.',
  focused: 'Locked in.',
  determined: 'Determined — a session is live or just finished.',
  tired: 'Running on empty today.',
  sad: 'A hard day. The avatar shows it so you do not ignore it.',
  neutral: 'Steady.',
};

/**
 * v10: My Avatar — the body your discipline builds. Muscle grows only in the muscles you train,
 * over weeks; fat follows the calorie balance; the face and posture answer within the day.
 */
export const AvatarPage: React.FC<AvatarPageProps> = ({ data, onUpdateAvatar, onToast, onAskCoach }) => {
  const state = useAvatarState(data);
  const [camera, setCamera] = useState<CameraPreset>('front');
  const [pane, setPane] = useState<Pane>('body');
  const [preview, setPreview] = useState<string | null>(null);
  const [status, setStatus] = useState<{ kind: string; info: string } | null>(null);
  const rendererRef = useRef<AvatarRenderer | null>(null);
  const [busy, setBusy] = useState(false);
  const profile = data.avatar?.profile || null;
  const previewMorphs = preview ? AVATAR_PRESETS[preview]?.morphs : undefined;

  const skinForPreview = preview ? AVATAR_PRESETS[preview]?.skin : undefined;
  const stateForView = useMemo(() => (skinForPreview ? { ...state, skin: skinForPreview, mood: 'neutral' as const, morphs: previewMorphs || {} } : state), [state, skinForPreview, previewMorphs]);

  const analyzePhoto = async (file: File) => {
    setBusy(true);
    try {
      const src = await shrinkImage(file, 1200, 0.82);
      const base64 = src.split(',')[1] || '';
      if (!base64) throw new Error('empty image');
      const res = await aiRequest<Record<string, unknown>>('/api/avatar/body', { imageBase64: base64, mimeType: src.match(/^data:([^;]+);/)?.[1] || 'image/jpeg', name: data.settings.name });
      const parsed = parseBodyProfile(res, clockNow().toISOString());
      // No usable numbers: the model says so itself when the photo is not a full body.
      if (!parsed) throw new Error(res && res.error === 'not_full_body' ? 'not_full_body' : 'no profile');
      onUpdateAvatar({ profile: parsed });
      setPreview(null);
      onToast('Body synced from your photo', 'success');
    } catch (err) {
      const notBody = err instanceof Error && err.message === 'not_full_body';
      const reason = notBody
        ? ' That is not a full-body photo — stand back so your whole body is in frame, in daylight.'
        : err instanceof AiError && err.code === 'no-key'
          ? ' Add an AI key in Settings, or set your body manually below.'
          : '';
      onToast(`Could not read the photo.${reason}`, 'warn');
    } finally {
      setBusy(false);
    }
  };

  const scoreColor = state.score >= 70 ? 'text-emerald-500' : state.score >= 45 ? 'text-amber-500' : 'text-rose-500';

  return (
    <div className="page-in space-y-4">
      <header className="grid grid-cols-1 lg:grid-cols-[minmax(0,420px)_1fr] gap-4">
        <section className="relative rounded-3xl overflow-hidden bg-gradient-to-br from-[#0f1b2d] via-[#13263d] to-[#0b1626] border border-slate-800/80 shadow-xl">
          <div className="aspect-[3/4] max-h-[560px] w-full">
            <AvatarView data={data} state={stateForView} camera={camera} morphs={preview ? previewMorphs : undefined} onStatus={(s, err) => setStatus({ kind: s, info: s === 'fallback' ? 'Model file not found — showing the built-in clay figure. Add public/avatar/SelfDev_Avatar_Male_v1.glb for the full avatar.' : s === 'error' ? err || '3D failed to start' : rendererRef.current?.modelInfo || '' })} onReady={(r) => { rendererRef.current = r; }} />
          </div>
          {preview && (
            <div className="absolute top-3 left-3 flex items-center gap-2 rounded-full bg-black/50 backdrop-blur px-3 py-1.5 text-[11px] font-bold text-white">
              Previewing “{AVATAR_PRESETS[preview]?.label}”
              <button type="button" onClick={() => setPreview(null)} className="underline underline-offset-2 text-teal-300">back to me</button>
            </div>
          )}
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1 rounded-2xl bg-black/45 backdrop-blur p-1">
            {CAMERA_LABEL.map(([id, label]) => (
              <button key={id} type="button" onClick={() => setCamera(id)} className={`h-8 px-3 rounded-xl text-[11px] font-bold ${camera === id ? 'bg-white text-slate-900' : 'text-white/75 hover:bg-white/10'}`}>
                {label}
              </button>
            ))}
          </div>
          {status && status.kind !== 'ready' && status.kind !== 'loading' && (
            <p className="absolute top-3 left-3 right-3 rounded-xl bg-amber-500/15 border border-amber-400/30 px-3 py-2 text-[11px] text-amber-100 flex items-start gap-2">
              <Info className="w-3.5 h-3.5 mt-0.5 shrink-0" /> {status.info}
            </p>
          )}
        </section>

        <div className="space-y-4">
          <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-mono uppercase tracking-widest text-teal-600 dark:text-teal-400 inline-flex items-center gap-1.5"><Sparkles className="w-3.5 h-3.5" /> Form today</p>
                <h1 className="mt-1 text-2xl font-black tracking-tight text-slate-900 dark:text-white">The body your discipline builds</h1>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{MOOD_LINE[state.mood]} Muscle grows over weeks, only where you train. Fat follows your calorie balance. The face answers tonight's sleep and today's water.</p>
              </div>
              <div className="text-right shrink-0">
                <p className={`text-4xl font-black tabular-nums ${scoreColor}`}>{state.score}</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">/ 100</p>
              </div>
            </div>
            <div className="grid grid-cols-5 gap-2">
              {PART_META.map((p) => {
                const v = Math.round((state.parts[p.key] || 0) * 100);
                const Icon = p.icon;
                return (
                  <div key={p.key} className="rounded-2xl bg-slate-50 dark:bg-[#0D131B] p-2 text-center">
                    <Icon className={`w-4 h-4 mx-auto ${v >= 70 ? 'text-emerald-500' : v >= 40 ? 'text-amber-500' : 'text-rose-500'}`} />
                    <p className="mt-1 text-sm font-black text-slate-900 dark:text-white tabular-nums">{v}</p>
                    <div className="mt-1 h-1 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden"><div className={`h-full ${p.color}`} style={{ width: `${v}%` }} /></div>
                    <p className="mt-1 text-[10px] font-semibold text-slate-500 dark:text-slate-400">{p.label}</p>
                  </div>
                );
              })}
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => onAskCoach(`My avatar form is ${state.score}/100 (training ${Math.round(state.parts.training * 100)}, nutrition ${Math.round(state.parts.nutrition * 100)}, hydration ${Math.round(state.parts.hydration * 100)}, sleep ${Math.round(state.parts.sleep * 100)}, habits ${Math.round(state.parts.habits * 100)}). What should I improve first today?`)} className="inline-flex items-center gap-1.5 rounded-2xl bg-teal-600 hover:bg-teal-700 text-white px-4 py-2 text-xs font-bold active:scale-95 transition">
                <Wand2 className="w-3.5 h-3.5" /> What should I improve first?
              </button>
              <button type="button" onClick={() => { const shot = rendererRef.current?.snapshot(); if (!shot) return onToast('The 3D view is not ready yet', 'warn'); const a = document.createElement('a'); a.href = shot; a.download = `core-avatar-${todayKey()}.png`; a.click(); }} className="inline-flex items-center gap-1.5 rounded-2xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:border-teal-500/60 transition">
                <Camera className="w-3.5 h-3.5" /> Save picture
              </button>
            </div>
          </section>

          <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 space-y-2">
            <h2 className="font-bold text-slate-900 dark:text-white">Why you look like this</h2>
            {state.reasons.length === 0 && <p className="text-sm text-slate-500 dark:text-slate-400">A steady day. Train, eat, drink and sleep — the avatar will answer.</p>}
            <ul className="space-y-1.5">
              {state.reasons.map((r, i) => (
                <li key={i} className="flex items-start gap-2 text-sm">
                  <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${r.direction === 'good' ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                  <span className="text-slate-800 dark:text-slate-100 font-semibold">{r.label}</span>
                  <span className="text-slate-500 dark:text-slate-400">— {r.effect}</span>
                </li>
              ))}
            </ul>
            <p className="pt-1 text-[11px] text-slate-400 dark:text-slate-500">Body fat level {Math.round(state.fatLevel * 100)}% · bulk {state.bulk.toFixed(2)} / 2.0{profile ? ` · anchored to your ${profile.source === 'photo' ? 'photo' : 'manual'} profile (${profile.bodyFatPct ? `${profile.bodyFatPct}% fat` : 'no fat estimate'})` : ' · default body until you sync a photo'}</p>
          </section>
        </div>
      </header>

      <div className="flex gap-1 p-1 rounded-2xl bg-slate-100 dark:bg-slate-900/60">
        {([['body', 'Body'], ['face', 'Face'], ['look', 'Look']] as const).map(([id, label]) => (
          <button key={id} type="button" onClick={() => setPane(id)} className={`flex-1 rounded-xl py-2 text-xs font-bold ${pane === id ? 'bg-white dark:bg-slate-800 text-teal-600 dark:text-teal-300 shadow-sm' : 'text-slate-500 dark:text-slate-400'}`}>{label}</button>
        ))}
      </div>

      {pane === 'body' && (
        <>
          <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-bold text-slate-900 dark:text-white inline-flex items-center gap-2"><Camera className="w-4 h-4 text-teal-500" /> Match my body</h2>
                <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">Take a full-body photo in daylight, standing straight, the whole body in frame. The coach estimates your build and the avatar starts from you — then your daily balance moves it.</p>
              </div>
              <label className={`cursor-pointer inline-flex items-center gap-2 rounded-2xl bg-teal-600 hover:bg-teal-700 text-white px-4 py-2 text-xs font-bold active:scale-95 transition ${busy ? 'opacity-60 pointer-events-none' : ''}`}>
                {busy ? 'Reading…' : 'Sync from photo'}
                <input type="file" accept="image/*" capture="user" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void analyzePhoto(f); }} />
              </label>
            </div>
            {profile && (
              <div className="rounded-2xl bg-teal-50 dark:bg-teal-950/30 p-3 text-sm text-slate-800 dark:text-slate-100 space-y-1">
                <p className="font-bold">{profile.source === 'photo' ? 'From your photo' : 'Manual profile'} · {profile.bodyFatPct ? `${profile.bodyFatPct}% body fat` : 'fat not estimated'} · {profile.muscle.replace('_', ' ')} muscle · {profile.build} build · {profile.posture} posture</p>
                {profile.notes && <p className="text-slate-600 dark:text-slate-300">{profile.notes}</p>}
                <button type="button" onClick={() => onUpdateAvatar({ profile: null })} className="text-[11px] font-semibold text-rose-600 dark:text-rose-300 underline underline-offset-2">Reset to the default body</button>
              </div>
            )}
            <ManualProfile onApply={(p) => { onUpdateAvatar({ profile: p }); setPreview(null); onToast('Body profile saved', 'success'); }} initial={profile} />
          </section>

          <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-slate-900 dark:text-white">See what discipline does</h2>
              {preview && <button type="button" onClick={() => setPreview(null)} className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 dark:text-teal-300"><RotateCcw className="w-3.5 h-3.5" /> Back to my state</button>}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
              {Object.entries(AVATAR_PRESETS).map(([id, p]) => (
                <button key={id} type="button" onClick={() => setPreview(preview === id ? null : id)} className={`rounded-2xl border p-3 text-left transition active:scale-[0.98] ${preview === id ? 'border-teal-400 bg-teal-50/60 dark:bg-teal-500/10' : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'}`}>
                  <p className="text-xs font-bold text-slate-900 dark:text-white">{p.label}</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{Object.keys(p.morphs).length ? Object.keys(p.morphs).slice(0, 2).map((k) => k.replace(/_/g, ' ')).join(' · ') : 'the starting point'}</p>
                </button>
              ))}
            </div>
          </section>
        </>
      )}

      {pane === 'face' && (
        <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 space-y-3">
          <h2 className="font-bold text-slate-900 dark:text-white">Face and posture, today</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">These follow the last 24 hours. Sleep well, drink on time, keep the screen down and stand up straight — and look at the difference tomorrow.</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
            {(['condition_exhausted', 'condition_dehydrated', 'eye_bags', 'face_gaunt', 'posture_slouch', 'posture_forward_head', 'posture_confident', 'emo_happy', 'emo_sad', 'emo_tired', 'emo_focused', 'emo_effort'] as const).map((k) => {
              const v = state.morphs[k] || 0;
              return (
                <div key={k} className="rounded-xl bg-slate-50 dark:bg-[#0D131B] p-2">
                  <p className="font-semibold text-slate-700 dark:text-slate-200 capitalize">{k.replace(/_/g, ' ')}</p>
                  <div className="mt-1 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden"><div className="h-full bg-teal-500" style={{ width: `${Math.round(v * 100)}%` }} /></div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {pane === 'look' && (
        <LookEditor look={data.avatar?.look || { hair: 'short01', brows: '01', skin: 'Light', eyes: 'Brown' }} skinLocked={state.skin} onChange={(look) => onUpdateAvatar({ look })} />
      )}
    </div>
  );
};

const ManualProfile: React.FC<{ initial: BodyProfile | null; onApply: (p: BodyProfile) => void }> = ({ initial, onApply }) => {
  const [open, setOpen] = useState(false);
  const [fat, setFat] = useState(initial?.bodyFatPct ?? 20);
  const [muscle, setMuscle] = useState<BodyProfile['muscle']>(initial?.muscle || 'average');
  const [build, setBuild] = useState<BodyProfile['build']>(initial?.build || 'average');
  const [posture, setPosture] = useState<BodyProfile['posture']>(initial?.posture || 'neutral');
  const [belly, setBelly] = useState(initial?.belly ?? 0.35);
  const seg = 'flex flex-wrap gap-1';
  const chip = (on: boolean) => `h-8 px-3 rounded-xl text-xs font-bold ${on ? 'bg-teal-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`;
  return (
    <div>
      <button type="button" onClick={() => setOpen((v) => !v)} className="text-xs font-semibold text-teal-700 dark:text-teal-300 underline underline-offset-2">{open ? 'Hide manual body settings' : 'Set my body manually instead'}</button>
      {open && (
        <div className="mt-3 space-y-3 rounded-2xl bg-slate-50 dark:bg-[#0D131B] p-3">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">Body fat ≈ {fat}%
            <input type="range" min={6} max={45} value={fat} onChange={(e) => setFat(Number(e.target.value))} className="w-full accent-teal-600 mt-1" />
          </label>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">Belly {Math.round(belly * 100)}%
            <input type="range" min={0} max={1} step={0.05} value={belly} onChange={(e) => setBelly(Number(e.target.value))} className="w-full accent-teal-600 mt-1" />
          </label>
          <div className={seg}><span className="w-full text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">Muscle</span>{(['low', 'average', 'high', 'very_high'] as const).map((m) => <button key={m} type="button" className={chip(muscle === m)} onClick={() => setMuscle(m)}>{m.replace('_', ' ')}</button>)}</div>
          <div className={seg}><span className="w-full text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">Build</span>{(['slim', 'average', 'broad'] as const).map((m) => <button key={m} type="button" className={chip(build === m)} onClick={() => setBuild(m)}>{m}</button>)}</div>
          <div className={seg}><span className="w-full text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">Posture</span>{(['slouched', 'neutral', 'upright'] as const).map((m) => <button key={m} type="button" className={chip(posture === m)} onClick={() => setPosture(m)}>{m}</button>)}</div>
          <button type="button" onClick={() => { onApply(parseBodyProfile({ bodyFatPct: fat, belly, muscle, build, posture }, clockNow().toISOString())!); setOpen(false); }} className="rounded-xl bg-teal-600 text-white px-4 py-2 text-xs font-bold">Apply</button>
        </div>
      )}
    </div>
  );
};

const LookEditor: React.FC<{ look: AvatarLook; skinLocked?: string; onChange: (look: AvatarLook) => void }> = ({ look, skinLocked, onChange }) => {
  const group = (label: string, options: Array<[string, string]>, value: string, pick: (v: string) => void) => (
    <div>
      <p className="text-[11px] font-mono uppercase tracking-widest text-slate-400 mb-1.5">{label}</p>
      <div className="flex flex-wrap gap-1.5">
        {options.map(([id, text]) => (
          <button key={id} type="button" onClick={() => pick(id)} className={`h-9 px-3 rounded-xl text-xs font-bold ${value === id ? 'bg-teal-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>{text}</button>
        ))}
      </div>
    </div>
  );
  return (
    <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
      <div>
        <h2 className="font-bold text-slate-900 dark:text-white">Look</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">Your choice, saved on this device.{skinLocked === 'Tired' ? ' The skin tone follows your condition today (tired).' : ''}</p>
      </div>
      {group('Hair', [['short01', 'Short 1'], ['short02', 'Short 2'], ['short03', 'Short 3'], ['short04', 'Short 4'], ['bald', 'Bald']], look.hair, (v) => onChange({ ...look, hair: v as AvatarLook['hair'] }))}
      {group('Eyebrows', [['01', 'Style 1'], ['02', 'Style 2'], ['03', 'Style 3']], look.brows, (v) => onChange({ ...look, brows: v as AvatarLook['brows'] }))}
      {group('Skin', [['Light', 'Light'], ['Tan', 'Tan'], ['Dark', 'Dark']], look.skin === 'Tired' || look.skin === 'Old' ? 'Light' : look.skin, (v) => onChange({ ...look, skin: v as AvatarLook['skin'] }))}
      {group('Eyes', [['Brown', 'Brown'], ['Brownlight', 'Light brown'], ['Blue', 'Blue'], ['Green', 'Green'], ['Grey', 'Grey']], look.eyes, (v) => onChange({ ...look, eyes: v as AvatarLook['eyes'] }))}
    </section>
  );
};
