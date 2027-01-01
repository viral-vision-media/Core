import React, { useEffect, useRef, useState } from 'react';
import { Captions, Gauge, Music2, Play, Volume2, VolumeX } from 'lucide-react';
import type { CoreData, TTSEngine, UserSettings, VoiceName } from '../../types/core';
import { COACH_VOICES, DEFAULT_VOICE_ID, isCoachVoice, voiceById } from '../../services/voices';
import { paceLabel } from '../../utils/voiceText';
import { playSfx } from '../../utils/sfx';
import { speakCoachSpeech, stopActiveSpeech } from '../../utils/audio';
import { useAiProfiles, voicePool } from '../../services/aiProfiles';

interface SoundVoiceCardProps {
  data: CoreData;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
}

const SAMPLE = 'Discipline is choosing between what you want now and what you want most. Lock in and go.';

/**
 * v5 Settings → Sound & voice: interface effects, the coach voice (measured deep male voices with a
 * free preview), speaking pace, captions, the engine and the (optional) device fallback.
 */
export const SoundVoiceCard: React.FC<SoundVoiceCardProps> = ({ data, onUpdateSettings }) => {
  const sfxOn = data.settings.sfx !== false;
  const volume = typeof data.settings.sfxVolume === 'number' ? data.settings.sfxVolume : 0.6;
  const engine: TTSEngine = data.settings.ttsEngine || 'gemini';
  const voice: VoiceName = isCoachVoice(data.settings.voiceName) ? data.settings.voiceName : DEFAULT_VOICE_ID;
  const pace = Math.max(0.8, Math.min(1.2, Number(data.settings.coachPace) || 1));
  const captions = data.settings.coachCaptions !== false;
  const [previewing, setPreviewing] = useState<string>('');
  const previewRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => () => {
    previewRef.current?.pause();
    previewRef.current = null;
  }, []);

  const stopPreview = () => {
    previewRef.current?.pause();
    previewRef.current = null;
    setPreviewing('');
  };

  /** Plays the voice's free CDN sample; falls back to a synthesized line when the sample cannot load. */
  const playPreview = async (id: string) => {
    if (previewing === id) {
      stopPreview();
      return;
    }
    stopActiveSpeech();
    previewRef.current?.pause();
    const spec = voiceById(id);
    setPreviewing(id);
    if (spec.preview) {
      const audio = new Audio(spec.preview);
      previewRef.current = audio;
      audio.onended = stopPreview;
      audio.onerror = () => void synthesized(id);
      try {
        await audio.play();
        return;
      } catch {
        // fall through to the synthesized sample
      }
    }
    await synthesized(id);
  };
  const synthesized = async (id: string) => {
    try {
      await speakCoachSpeech(SAMPLE, { ...data.settings, voiceName: id as VoiceName, ttsEngine: 'gemini', localVoiceFallback: false }, voiceById(id).style, {
        onEnd: () => setPreviewing(''),
      });
    } catch {
      setPreviewing('');
    }
  };

  return (
    <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4" aria-label="Sound and voice">
      <h2 className="text-base font-semibold text-slate-900 dark:text-white inline-flex items-center gap-2">
        <Music2 className="w-4 h-4 text-teal-500" />Sound &amp; voice
      </h2>

      <div className="flex items-center justify-between gap-3 py-1">
        <div className="min-w-0">
          <p className="text-sm font-medium text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5">
            {sfxOn ? <Volume2 className="w-4 h-4 text-teal-500" /> : <VolumeX className="w-4 h-4 text-slate-400" />}Interface sound effects
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">Soft taps everywhere, plus sounds for completing, streaks, water, reps and reminders.</p>
        </div>
        <button type="button" role="switch" aria-checked={sfxOn} onClick={() => onUpdateSettings({ sfx: !sfxOn })} className={`shrink-0 w-11 h-6 rounded-full transition-colors p-0.5 mt-0.5 ${sfxOn ? 'bg-teal-600 dark:bg-teal-500' : 'bg-slate-300 dark:bg-slate-700'}`}>
          <span className={`block h-5 w-5 rounded-full bg-white shadow transition-transform ${sfxOn ? 'translate-x-5' : 'translate-x-0'}`} />
        </button>
      </div>

      {sfxOn && (
        <label className="block">
          <span className="text-xs font-medium text-slate-800 dark:text-slate-100">Effects volume · {Math.round(volume * 100)}%</span>
          <input type="range" min={0} max={1} step={0.05} value={volume} onChange={(e) => onUpdateSettings({ sfxVolume: Number(e.target.value) })} onPointerUp={() => playSfx('pop')} className="w-full accent-teal-600 mt-1" aria-label="Effects volume" />
        </label>
      )}

      <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
        <div>
          <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">Coach voice</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">Deep male voices measured on real coach lines. Tap a voice to hear it — the first sentence of every reply speaks in about half a second.</p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2" role="radiogroup" aria-label="Coach voice">
          {COACH_VOICES.map((v) => {
            const active = voice === v.id;
            const backup = v.provider === 'gemini';
            return (
              <div key={v.id} className={`flex items-center gap-2 rounded-xl border transition ${active ? 'border-teal-500 bg-teal-50 dark:bg-teal-500/10' : 'border-slate-200 dark:border-slate-700'}`}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => {
                    stopPreview();
                    onUpdateSettings({ voiceName: v.id, voicePicked: true, ...(v.provider === 'speechify' && engine === 'local' ? { ttsEngine: 'gemini', ttsEngineChosen: true } : {}) });
                  }}
                  className="flex-1 min-w-0 text-left p-2.5"
                >
                  <span className="block text-xs font-semibold text-slate-900 dark:text-white truncate">{v.label}</span>
                  <span className="block text-[10px] text-slate-500 dark:text-slate-400 truncate">{backup ? v.tagline : `${v.accent === 'UK' ? 'British' : v.accent === 'IN' ? 'Indian English' : 'American'} · ${v.tagline}`}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void playPreview(v.id)}
                  aria-label={previewing === v.id ? `Stop ${v.label} preview` : `Play ${v.label} preview`}
                  aria-pressed={previewing === v.id}
                  className={`shrink-0 mr-2 w-8 h-8 rounded-full flex items-center justify-center ${previewing === v.id ? 'bg-teal-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-300'}`}
                >
                  <Play className={`w-3.5 h-3.5 ${previewing === v.id ? 'animate-pulse' : ''}`} />
                </button>
              </div>
            );
          })}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <label className="block">
            <span className="text-xs font-medium text-slate-800 dark:text-slate-100 inline-flex items-center gap-1">
              <Gauge className="w-3.5 h-3.5 text-teal-500" />Speaking pace · {Math.round(pace * 100)}% ({paceLabel(pace)})
            </span>
            <input type="range" min={0.8} max={1.2} step={0.05} value={pace} onChange={(e) => onUpdateSettings({ coachPace: Number(e.target.value) })} className="w-full accent-teal-600 mt-1" aria-label="Coach speaking pace" />
          </label>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-800 dark:text-slate-100 inline-flex items-center gap-1">
                <Captions className="w-3.5 h-3.5 text-teal-500" />Live captions
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Highlight each word of a reply while the coach says it.</p>
            </div>
            <button type="button" role="switch" aria-checked={captions} onClick={() => onUpdateSettings({ coachCaptions: !captions })} className={`shrink-0 w-11 h-6 rounded-full transition-colors p-0.5 ${captions ? 'bg-teal-600 dark:bg-teal-500' : 'bg-slate-300 dark:bg-slate-700'}`}>
              <span className={`block h-5 w-5 rounded-full bg-white shadow transition-transform ${captions ? 'translate-x-5' : 'translate-x-0'}`} />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Coach voice engine">
          {([
            ['gemini', 'AI voice', 'Neural voice, cached on the device, works from the first launch'],
            ['hybrid', 'Hybrid', 'Device voice for instant cues, AI voice for coaching'],
            ['local', 'Device voice', 'The phone’s built-in voice (robotic, works offline)'],
          ] as Array<[TTSEngine, string, string]>).map(([id, label, hint]) => (
            <button key={id} type="button" role="radio" aria-checked={engine === id} onClick={() => onUpdateSettings({ ttsEngine: id, ttsEngineChosen: true })} className={`flex-1 min-w-[150px] text-left p-3 rounded-xl border transition ${engine === id ? 'border-teal-500 bg-teal-50 dark:bg-teal-500/10' : 'border-slate-200 dark:border-slate-700 hover:border-teal-500/50'}`}>
              <span className="block text-xs font-semibold text-slate-900 dark:text-white">{label}</span>
              <span className="block text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">{hint}</span>
            </button>
          ))}
        </div>
        <VoicePoolMeter />

        <div className="flex items-center justify-between gap-3 pt-1">
          <div className="min-w-0">
            <p className="text-xs font-medium text-slate-800 dark:text-slate-100">Device voice as fallback</p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Only when the AI voice is unavailable (offline or over quota). Off = stay silent instead.</p>
          </div>
          <button type="button" role="switch" aria-checked={data.settings.localVoiceFallback === true} onClick={() => onUpdateSettings({ localVoiceFallback: !(data.settings.localVoiceFallback === true) })} className={`shrink-0 w-11 h-6 rounded-full transition-colors p-0.5 ${data.settings.localVoiceFallback === true ? 'bg-teal-600 dark:bg-teal-500' : 'bg-slate-300 dark:bg-slate-700'}`}>
            <span className={`block h-5 w-5 rounded-full bg-white shadow transition-transform ${data.settings.localVoiceFallback === true ? 'translate-x-5' : 'translate-x-0'}`} />
          </button>
        </div>
      </div>
    </section>
  );
};

/**
 * v5.6 — the "voice pool": what each voice key billed this calendar month against its free characters.
 * Two built-in keys = two separate pools; the router starts from the one with more left.
 */
const VoicePoolMeter: React.FC = () => {
  const store = useAiProfiles();
  const pool = React.useMemo(() => voicePool(), [store]);
  if (!pool.length) return null;
  const free = pool.reduce((sum, k) => sum + (k.freeChars || 0), 0);
  const used = pool.reduce((sum, k) => sum + k.chars, 0);
  const known = pool.some((k) => k.freeChars !== undefined);
  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-700 p-3 space-y-2" aria-label="Voice pool this month">
      <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">Voice pool · this month</p>
      <p className="text-[11px] text-slate-500 dark:text-slate-400">
        {pool.length === 1 ? 'Your voice key bills per character and its free characters renew every month.' : `${pool.length} keys, each with its own monthly characters. The coach starts from the key with more left, so the voice keeps going.`}
      </p>
      {(() => {
        // A key whose plan is unknown gets a neutral bar scaled against the most-used key.
        const mostUsed = Math.max(1, ...pool.map((k) => k.chars));
        return pool.map((k, i) => {
        const over = k.freeChars ? k.chars >= k.freeChars : false;
        const scale = k.freeChars || mostUsed;
        const pct = Math.min(100, Math.round((k.chars / scale) * 100));
        return (
          <div key={k.id} className="space-y-1">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="font-medium text-slate-700 dark:text-slate-200 truncate">{k.builtIn ? `Built-in key ${i + 1}` : k.label}</span>
              <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                {k.chars.toLocaleString()}{k.freeChars ? ` / ${k.freeChars.toLocaleString()}` : ''}{k.cooling ? ' · resting' : ''}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={`${k.label} used this month`}>
              <div className={`h-full rounded-full transition-all duration-500 ${!k.freeChars ? 'bg-slate-400 dark:bg-slate-500' : over ? 'bg-rose-500' : pct >= 90 ? 'bg-amber-500' : 'bg-teal-500'}`} style={{ width: `${Math.max(2, pct)}%` }} />
            </div>
          </div>
        );
        });
      })()}
      <p className="text-[10px] text-slate-400 dark:text-slate-500">
        {known ? `${used.toLocaleString()} of ${free.toLocaleString()} free characters used (${free ? Math.round((used / free) * 100) : 0}%). ` : `${used.toLocaleString()} characters used. `}
        {known ? 'A coach reply is about 100–200 characters — one key covers thousands of them.' : ''}
      </p>
    </div>
  );
};
