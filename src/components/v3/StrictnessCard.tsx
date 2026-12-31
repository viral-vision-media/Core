/**
 * v3 strictness + discipline settings (Settings → Coach & 24/7 automation):
 * level picker, surprise audits, Digital Sunset, coach initiative, personal nudges, haptics, PIN.
 */
import React, { useState } from 'react';
import { Check, KeyRound, ShieldCheck } from 'lucide-react';
import type { Strictness, UserSettings } from '../../types/core';
import { clearPin, hasPin, isValidPinFormat, setPin } from '../../utils/appLock';
import { STRICTNESS_ORDER, effectiveFrictionSeconds, strictnessProfile } from '../../utils/strictness';
import { Btn, V3Card } from './v3ui';
import { SettingToggle } from '../SettingControls';

export interface StrictnessCardProps {
  settings: UserSettings;
  onUpdate: (patch: Partial<UserSettings>) => void;
  onToast: (text: string, kind?: 'info' | 'success' | 'warn') => void;
}

export const StrictnessCard: React.FC<StrictnessCardProps> = ({ settings, onUpdate, onToast }) => {
  const level = settings.strictness || 'normal';
  const profile = strictnessProfile(level);
  const effectiveFriction = effectiveFrictionSeconds(settings);
  const [pinStep, setPinStep] = useState<'idle' | 'new' | 'confirm'>('idle');
  const [pinDraft, setPinDraft] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');

  /** Changing the level resets surprise audits to that level's default. */
  const setStrictness = (next: Strictness) => {
    onUpdate({ strictness: next, surpriseAudits: next === 'hard' || next === 'extreme' });
    onToast(`Strictness: ${strictnessProfile(next).label}`, 'success');
  };

  const submitPin = async () => {
    if (!isValidPinFormat(pinInput)) {
      setPinError('Use 4 to 8 digits.');
      return;
    }
    if (pinStep === 'new') {
      setPinDraft(pinInput);
      setPinInput('');
      setPinStep('confirm');
      setPinError('');
      return;
    }
    if (pinInput !== pinDraft) {
      setPinError('PINs did not match — start again.');
      setPinInput('');
      setPinStep('new');
      return;
    }
    const ok = await setPin(pinInput);
    if (!ok) {
      setPinError('Could not save the PIN on this device.');
      return;
    }
    onUpdate({ pinLockEnabled: true });
    setPinStep('idle');
    setPinInput('');
    setPinDraft('');
    setPinError('');
    onToast('PIN lock is on', 'success');
  };

  const removePin = () => {
    clearPin();
    onUpdate({ pinLockEnabled: false });
    setPinStep('idle');
    setPinInput('');
    setPinError('');
    onToast('PIN lock removed');
  };

  return (
    <V3Card title="Strictness" icon={<ShieldCheck className="w-4 h-4 text-rose-500" />}>
      <p className="text-xs text-slate-500 dark:text-slate-400">One dial for how hard Core pushes you.</p>
      <div className="grid grid-cols-2 gap-2">
        {STRICTNESS_ORDER.map((l) => {
          const p = strictnessProfile(l);
          return (
            <button
              key={l}
              type="button"
              onClick={() => setStrictness(l)}
              aria-pressed={level === l}
              className={`text-left rounded-2xl border p-3 transition active:scale-[0.98] ${level === l ? 'border-rose-400 dark:border-rose-500/60 bg-rose-50 dark:bg-rose-500/10' : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'}`}
            >
              <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">{p.label}{level === l && <Check className="w-3.5 h-3.5 text-rose-500" />}</p>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">{p.tagline}</p>
            </button>
          );
        })}
      </div>
      <div className="rounded-2xl bg-slate-50 dark:bg-[#0D131B] p-3 grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
        {[
          ['Dismiss lock', `${effectiveFriction}s`],
          ['Snooze', profile.snoozeAllowed ? `${profile.snoozeMinutes} min` : 'none'],
          ['Check-ins', `every ${profile.checkinMinutes} min`],
          ['Audits', `${profile.auditsPerDay}/day`],
        ].map(([k, v]) => (
          <div key={k}>
            <p className="text-[9px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">{k}</p>
            <p className="text-xs font-mono font-semibold text-slate-800 dark:text-slate-100 mt-0.5">{v}</p>
          </div>
        ))}
      </div>

      <div className="space-y-3 pt-1">
        <SettingToggle
          label="Surprise audits"
          hint="Random strict check-ins that want photo proof."
          on={settings.surpriseAudits ?? (level === 'hard' || level === 'extreme')}
          onChange={(v) => onUpdate({ surpriseAudits: v })}
        />
        <SettingToggle
          label="Digital Sunset"
          hint="Wind-down nudge 60 min before bed; from 30 min before, the screen dims and locks."
          on={settings.digitalSunset !== false}
          onChange={(v) => onUpdate({ digitalSunset: v })}
        />
        <SettingToggle
          label="Coach initiative"
          hint="At each check-in interval the AI decides: speak, ask, remind or stay quiet."
          on={settings.coachInitiative !== false}
          onChange={(v) => onUpdate({ coachInitiative: v })}
        />
        <SettingToggle
          label="Personal nudge lines"
          hint="Coach rules ask the AI for a tailored line instead of the built-in one (budget-aware)."
          on={settings.aiPersonalNudges !== false}
          onChange={(v) => onUpdate({ aiPersonalNudges: v })}
        />
        <SettingToggle label="Haptics" hint="Vibration on key actions." on={settings.haptics !== false} onChange={(v) => onUpdate({ haptics: v })} />
      </div>

      <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800/80">
        <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5"><KeyRound className="w-3.5 h-3.5 text-slate-400" /> PIN lock {hasPin() ? '· on' : '· off'}</p>
        <p className="text-[11px] text-slate-500 dark:text-slate-400">The PIN stays on this device as a salted hash and is never included in backups.</p>
        {pinStep === 'idle' ? (
          <div className="flex flex-wrap gap-2">
            <Btn small tone="ghost" onClick={() => { setPinInput(''); setPinError(''); setPinStep('new'); }}>{hasPin() ? 'Change PIN' : 'Set a PIN'}</Btn>
            {hasPin() && <Btn small tone="ghost" onClick={removePin}>Remove PIN</Btn>}
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-[11px] text-slate-600 dark:text-slate-300">{pinStep === 'new' ? 'Enter a new PIN (4–8 digits).' : 'Repeat the PIN to confirm.'}</p>
            <div className="flex gap-2">
              <input value={pinInput} onChange={(e) => setPinInput(e.target.value.replace(/\D/g, '').slice(0, 8))} inputMode="numeric" type="password" autoFocus aria-label="PIN" className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-xs tracking-[0.4em]" />
              <Btn small onClick={() => void submitPin()} disabled={pinInput.length < 4}>{pinStep === 'new' ? 'Next' : 'Save'}</Btn>
              <Btn small tone="ghost" onClick={() => { setPinStep('idle'); setPinInput(''); setPinError(''); }}>Cancel</Btn>
            </div>
            {pinError && <p className="text-[11px] text-rose-600 dark:text-rose-400">{pinError}</p>}
          </div>
        )}
      </div>
    </V3Card>
  );
};

