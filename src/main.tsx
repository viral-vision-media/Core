import React from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { isNativeApp } from './services/ai';
import App from './App.tsx';
import './index.css';

// The Android APK bundles its own files — a service worker there could keep serving the
// previous version's assets after an update, so it is only registered on the web.
if (import.meta.env.PROD && !isNativeApp()) {
  registerSW({ immediate: true });
} else if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  // Ensure stale dev-sw.js registrations never block or cache outdated bundles in live preview
  navigator.serviceWorker
    .getRegistrations()
    .then((regs) => {
      regs.forEach((r) => r.unregister().catch(() => {}));
    })
    .catch(() => {});
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error?.message || 'Unexpected UI error.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#0B0F14] text-slate-100 flex items-center justify-center p-6 text-center">
          <div className="max-w-md rounded-3xl border border-slate-800 bg-[#121820] p-6 space-y-4">
            <h1 className="text-xl font-bold">Core hit a snag loading</h1>
            <p className="text-xs text-slate-400 font-mono break-words">{this.state.message}</p>
            <div className="flex gap-2 justify-center">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 rounded-xl bg-teal-600 text-white text-xs font-semibold"
              >
                Reload App
              </button>
              <button
                type="button"
                onClick={() => {
                  localStorage.removeItem('core_self_improvement_v1');
                  window.location.reload();
                }}
                className="px-4 py-2 rounded-xl border border-slate-700 text-xs font-semibold"
              >
                Reset Local Cache
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>
);
