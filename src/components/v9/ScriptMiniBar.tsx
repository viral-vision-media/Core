import React, { useEffect, useState } from 'react';
import { ScrollText, Square } from 'lucide-react';
import { getNowPlaying, stopScriptEverywhere, subscribeScriptPlayer } from '../../utils/scriptPlayer';

/** v9: the small "now playing" bar for scripts — visible on every page while a script is being read. */
export const ScriptMiniBar: React.FC = () => {
  const [now, setNow] = useState(getNowPlaying());
  useEffect(() => subscribeScriptPlayer(() => setNow(getNowPlaying())), []);
  if (!now) return null;
  return (
    <div className="fixed left-1/2 -translate-x-1/2 bottom-[calc(76px+env(safe-area-inset-bottom))] md:bottom-4 z-[45] flex items-center gap-2 rounded-2xl bg-slate-900/95 dark:bg-teal-600 text-white pl-3 pr-2 py-2 shadow-xl border border-teal-400/30 max-w-[92vw] animate-slide-up" role="status" aria-live="polite">
      <ScrollText className="w-4 h-4 shrink-0" />
      <div className="min-w-0">
        <p className="text-xs font-bold truncate">{now.title}</p>
        <p className="text-[10px] text-white/70">{now.section + 1} / {now.sections}{now.via === 'interval' ? ' · repeat' : ''}</p>
      </div>
      <button type="button" onClick={stopScriptEverywhere} className="ml-1 w-8 h-8 rounded-xl bg-rose-600 flex items-center justify-center shrink-0" aria-label="Stop script">
        <Square className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};
