/**
 * v3 PIN lock gate — shown on top of the app until the PIN is verified.
 * The PIN itself is stored only as a salted, iterated hash (utils/appLock.ts).
 */
import React, { useEffect, useState } from 'react';
import { Delete, Lock } from 'lucide-react';
import { verifyPin } from '../../utils/appLock';
import { haptic } from '../../utils/haptics';

export const AppLockGate: React.FC<{ onUnlocked: () => void }> = ({ onUnlocked }) => {
  const [entry, setEntry] = useState('');
  const [error, setError] = useState(false);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') press('<');
      else if (e.key === 'Enter') void check(entry);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry]);

  const check = async (pin: string) => {
    if (pin.length < 4) return;
    const ok = await verifyPin(pin);
    if (ok) {
      haptic('success');
      onUnlocked();
      return;
    }
    setError(true);
    setTries((t) => t + 1);
    haptic('error');
    window.setTimeout(() => {
      setEntry('');
      setError(false);
    }, 650);
  };

  const press = (k: string) => {
    if (error) return;
    if (k === '<') {
      setEntry((e) => e.slice(0, -1));
      return;
    }
    setEntry((e) => {
      if (e.length >= 8) return e;
      const next = e + k;
      if (next.length >= 4) void check(next);
      return next;
    });
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[#0B1F1C] text-white p-6 select-none" role="alertdialog" aria-modal="true" aria-label="Core is locked">
      <div className="w-full max-w-xs text-center space-y-6">
        <div className="h-16 w-16 mx-auto rounded-3xl bg-white/10 flex items-center justify-center">
          <Lock className="w-7 h-7 text-teal-300" />
        </div>
        <div>
          <p className="text-lg font-bold tracking-tight">Core is locked</p>
          <p className="text-xs text-white/60 mt-1">{tries > 0 ? 'Wrong PIN — try again.' : 'Enter your PIN to continue.'}</p>
        </div>
        <div className={`flex justify-center gap-3 ${error ? 'animate-pulse' : ''}`} aria-label={`${entry.length} digits entered`}>
          {Array.from({ length: 6 }, (_, i) => (
            <span key={i} className={`h-3 w-3 rounded-full transition-colors ${i < Math.min(6, entry.length) ? 'bg-teal-300' : 'bg-white/20'}`} />
          ))}
        </div>
        <div className="grid grid-cols-3 gap-3 max-w-[260px] mx-auto">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '<'].map((k, i) =>
            k === '' ? (
              <div key={`blank-${i}`} />
            ) : (
              <button
                key={k}
                type="button"
                onClick={() => press(k)}
                aria-label={k === '<' ? 'Delete' : k}
                className="h-14 rounded-2xl bg-white/10 text-xl font-semibold active:bg-white/25 active:scale-95 transition flex items-center justify-center"
              >
                {k === '<' ? <Delete className="w-5 h-5" /> : k}
              </button>
            )
          )}
        </div>
      </div>
    </div>
  );
};
