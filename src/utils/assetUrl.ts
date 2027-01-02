/**
 * Resolves a root-relative public asset path (e.g. "/pwa-192x192.png") against the app's base.
 * The APK serves from "/", GitHub Pages from "/Core/" — this keeps both working.
 */
export function assetUrl(path: string): string {
  if (!path.startsWith('/') || /^\/\//.test(path)) return path;
  // Outside the Vite build (unit tests) import.meta.env is undefined — fall back to '/'.
  const base = ((import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL || '/').replace(/\/$/, '');
  return `${base}${path}`;
}
