import React, { useState } from 'react';
import { Check, Copy, Download, Smartphone, X } from 'lucide-react';

interface InstallModalProps {
  open: boolean;
  onClose: () => void;
  isInstallable: boolean;
  isInstalled: boolean;
  isIOS: boolean;
  onInstallNative: () => Promise<boolean>;
}

export const InstallModal: React.FC<InstallModalProps> = ({
  open,
  onClose,
  isInstallable,
  isInstalled,
  isIOS,
  onInstallNative,
}) => {
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const currentUrl = typeof window !== 'undefined' ? window.location.origin : '';

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(currentUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-6 space-y-5 shadow-xl animate-slide-up"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Smartphone className="w-5 h-5 text-teal-600 dark:text-teal-400 shrink-0" />
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Install Core App
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Lightweight · Works offline · Full screen
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isInstalled ? (
          <p className="text-sm text-teal-700 dark:text-teal-300 font-medium">
            Core is already installed on this device.
          </p>
        ) : isInstallable ? (
          <button
            type="button"
            onClick={async () => {
              const ok = await onInstallNative();
              if (ok) onClose();
            }}
            className="w-full h-12 rounded-xl bg-teal-600 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-teal-700 active:scale-95 transition"
          >
            <Download className="w-4 h-4" />
            Install Core Now
          </button>
        ) : isIOS ? (
          <div className="text-sm text-slate-600 dark:text-slate-300 space-y-2 leading-relaxed">
            <p>1. Tap the <strong>Share</strong> icon in Safari.</p>
            <p>2. Scroll down and tap <strong>Add to Home Screen</strong>.</p>
            <p>3. Tap <strong>Add</strong> to launch Core full-screen.</p>
          </div>
        ) : (
          <div className="text-sm text-slate-600 dark:text-slate-300 space-y-2 leading-relaxed">
            <p>1. Open this app in <strong>Chrome</strong> on your Android phone.</p>
            <p>2. Tap the menu icon (<strong>⋮</strong>) in the top right.</p>
            <p>3. Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.</p>
          </div>
        )}

        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            <strong>Chrome not showing Install?</strong> Open the public Core link in Chrome, then use <strong>⋮ → Add to Home screen</strong> (Android) or <strong>Share → Add to Home Screen</strong> (iPhone).
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            <strong>Prefer a real Android app?</strong> Download the signed <strong>Core APK</strong> from GitHub Releases — it installs like any app and works fully offline.
          </p>
          <a
            href="https://github.com/viral-vision-media/Core/releases/latest"
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-center gap-2 w-full h-10 rounded-xl bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 text-xs font-semibold"
          >
            <Download className="w-4 h-4" />
            Download Core APK (GitHub)
          </a>
          <button
            type="button"
            onClick={copyUrl}
            className="w-full h-10 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center justify-center gap-2 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-teal-600" />
                App URL Copied
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                Copy App URL
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
