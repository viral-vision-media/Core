import React, { useEffect, useState } from 'react';

/** Reveals a coach reply character by character (skipped for reduced-motion / Lite mode). */
export function TypedText({ text }: { text: string }) {
  const skip = typeof document !== 'undefined' && (document.documentElement.classList.contains('lite-mode') || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  const [shown, setShown] = useState(() => (skip ? text.length : 0));
  const done = shown >= text.length;

  useEffect(() => {
    if (done) return;
    // Whole reveal stays under ~2.6 s no matter how long the reply is.
    const perTick = Math.max(2, Math.ceil(text.length / 110));
    const id = window.setInterval(() => setShown((s) => Math.min(text.length, s + perTick)), 24);
    return () => window.clearInterval(id);
  }, [text.length, done]);

  return (
    <p>
      {text.slice(0, shown)}
      {!done && <span className="typed-caret" aria-hidden="true" />}
    </p>
  );
}
