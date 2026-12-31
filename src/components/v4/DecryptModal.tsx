import React, { useState } from 'react';
import { KeyRound, LoaderCircle, X } from 'lucide-react';
import { MIN_PASSPHRASE } from '../../utils/secureBackup';

interface DecryptModalProps {
  title?: string;
  /** Resolve with the passphrase, or with null to cancel. */
  onSubmit: (passphrase: string) => Promise<{ ok: boolean; error?: string }>;
  onClose: () => void;
}

/** v4: passphrase prompt for importing an encrypted backup (no window.prompt — WebViews block it). */
export function DecryptModal({ title = 'Unlock encrypted backup', onSubmit, onClose }: DecryptModalProps) {
  const [pass, setPass] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (pass.length < MIN_PASSPHRASE) {
      setError(`At least ${MIN_PASSPHRASE} characters.`);
      return;
    }
    setBusy(true);
    setError('');
    const res = await onSubmit(pass);
    setBusy(false);
    if (!res.ok) {
      setError(res.error || 'Wrong passphrase.');
      setPass('');
    }
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 pb-[max(1rem,env(safe-area-inset-bottom))]" role="dialog" aria-modal="true" aria-label={title}>
      <div className="w-full sm:max-w-md bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 space-y-4 animate-slide-up">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="h-10 w-10 rounded-2xl bg-teal-50 dark:bg-teal-500/15 text-teal-600 dark:text-teal-400 flex items-center justify-center">
              <KeyRound className="w-5 h-5" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">{title}</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">Type the passphrase it was exported with.</p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>
        <input
          type="password"
          value={pass}
          autoFocus
          autoComplete="off"
          onChange={(e) => {
            setPass(e.target.value);
            setError('');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void submit();
          }}
          placeholder="Passphrase"
          aria-label="Passphrase"
          className="w-full h-12 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131B] text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/40"
        />
        {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}
        <button type="button" onClick={() => void submit()} disabled={busy} className="w-full h-12 rounded-2xl bg-teal-600 text-white text-sm font-semibold disabled:opacity-60 inline-flex items-center justify-center gap-2">
          {busy && <LoaderCircle className="w-4 h-4 animate-spin" />}
          Unlock
        </button>
      </div>
    </div>
  );
}
