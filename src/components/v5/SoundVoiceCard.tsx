import React from 'react';
import { Music2, Volume2, VolumeX } from 'lucide-react';
import type { CoreData, TTSEngine, UserSettings } from '../../types/core';
import { playSfx } from '../../utils/sfx';

interface SoundVoiceCardProps {
  data: CoreData;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
}

/** v5 Settings → Sound & voice: interface effects, the AI coach voice and the (optional) device fallback. */
export const SoundVoiceCard: React.FC<SoundVoiceCardProps> = ({ data, onUpdateSettings }) => {
  const sfxOn = data.settings.sfx !== false;
  const volume = typeof data.settings.sfxVolume === 'number' ? data.settings.sfxVolume : 0.6;
  const engine: TTSEngine = data.settings.ttsEngine || 'gemini';
  return (
    <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3" aria-label="Sound and voice">
      <h2 className="text-base font-semibold text-slate-900 dark:text-white inline-flex items-center gap-2">
        <Music2 className="w-4 h-4 text-teal-500" />Sound & voice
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

      <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
        <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">Coach voice</p>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Coach voice engine">
          {([
            ['gemini', 'AI voice (Gemini)', 'Neural voice, generated live for every line'],
            ['local', 'Device voice', 'The phone’s built-in voice (robotic)'],
          ] as Array<[TTSEngine, string, string]>).map(([id, label, hint]) => (
            <button key={id} type="button" role="radio" aria-checked={engine === id} onClick={() => onUpdateSettings({ ttsEngine: id, ttsEngineChosen: true })} className={`flex-1 min-w-[150px] text-left p-3 rounded-xl border transition ${engine === id ? 'border-teal-500 bg-teal-50 dark:bg-teal-500/10' : 'border-slate-200 dark:border-slate-700 hover:border-teal-500/50'}`}>
              <span className="block text-xs font-semibold text-slate-900 dark:text-white">{label}</span>
              <span className="block text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">{hint}</span>
            </button>
          ))}
        </div>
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
