/**
 * Core v5 clock — the app never depends on the phone's clock settings alone.
 *
 * Two problems this solves:
 *  1. TIME ZONE. Everything that reads the wall clock (date keys, "is it bedtime?", reminder
 *     times, the header clock) goes through `wall()`, whose hours/dates are those of the user's
 *     LOCATION, not of the device's setting. The zone comes from GPS coordinates resolved offline
 *     with `tz-lookup`; when GPS is unavailable it falls back to the device zone.
 *  2. CLOCK ACCURACY. A phone set to the wrong time would make every reminder fire at the wrong
 *     moment. `syncNetworkTime()` reads the time from the network once and stores the difference,
 *     so `now()` is right even when the device clock is wrong.
 *
 * Everything here degrades silently: no GPS → device zone; no network → device clock. The module
 * has no React dependency except the `useClock` hook at the bottom.
 */
import { useCallback, useEffect, useState } from 'react';
import tzLookup from 'tz-lookup';

export type ZoneSource = 'gps' | 'device';

/** Local YYYY-MM-DD from a wall-clock Date (kept here so clock.ts and date.ts never import each other at load). */
function keyOf(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

const LS_ZONE = 'core_clock_zone_v1';
const LS_ZONE_SOURCE = 'core_clock_zone_source_v1';
const LS_NET_OFFSET = 'core_clock_net_offset_v1';
const LS_NET_SYNCED = 'core_clock_net_synced_v1';
/** Re-ask GPS at most this often (the zone rarely changes faster than a flight). */
export const ZONE_REFRESH_MS = 6 * 60 * 60 * 1000;
/** Re-read network time at most this often. */
export const NET_REFRESH_MS = 6 * 60 * 60 * 1000;

let zoneCache = '';
let zoneSource: ZoneSource = 'device';
let netOffsetMs = 0;
let netSyncedAt = 0;
let initialized = false;
const zoneListeners = new Set<() => void>();

function lsGet(key: string): string | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
  } catch {
    return null;
  }
}
function lsSet(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  } catch {
    // Private mode / quota — the clock still works for this session.
  }
}

/** The zone the device itself is configured with (IANA, e.g. "Asia/Dhaka"). */
export function deviceZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** Reads the persisted zone + network offset once. Safe to call repeatedly. */
export function initClock(): void {
  if (initialized) return;
  initialized = true;
  const savedZone = lsGet(LS_ZONE);
  const savedSource = lsGet(LS_ZONE_SOURCE);
  zoneSource = savedSource === 'gps' ? 'gps' : 'device';
  zoneCache = savedZone || deviceZone();
  const offset = Number(lsGet(LS_NET_OFFSET));
  netOffsetMs = Number.isFinite(offset) && Math.abs(offset) < 24 * 3600 * 1000 ? offset : 0;
  const synced = Number(lsGet(LS_NET_SYNCED));
  netSyncedAt = Number.isFinite(synced) ? synced : 0;
}

/** IANA zone currently in use. */
export function currentZone(): string {
  initClock();
  return zoneCache || deviceZone();
}

export function currentZoneSource(): ZoneSource {
  initClock();
  return zoneSource;
}

/** Switches the zone (and remembers it) without touching anything else. */
export function setZone(next: string, source: ZoneSource): void {
  initClock();
  if (!next || next === zoneCache && source === zoneSource) {
    zoneSource = source;
    return;
  }
  zoneCache = next;
  zoneSource = source;
  lsSet(LS_ZONE, next);
  lsSet(LS_ZONE_SOURCE, source);
  zoneListeners.forEach((fn) => fn());
}

/** Drops the GPS zone so the next detection starts clean (Settings → "Use device time zone"). */
export function clearZone(): void {
  initClock();
  zoneCache = deviceZone();
  zoneSource = 'device';
  lsSet(LS_ZONE, '');
  lsSet(LS_ZONE_SOURCE, 'device');
  zoneListeners.forEach((fn) => fn());
}

export function onZoneChange(listener: () => void): () => void {
  zoneListeners.add(listener);
  return () => {
    zoneListeners.delete(listener);
  };
}

/**
 * Milliseconds to add to a UTC instant to obtain the wall-clock time of `timeZone` at that instant.
 * Uses Intl (so DST and historical rules are right) and never allocates a formatter per call for
 * the same zone.
 */
const formatterCache = new Map<string, Intl.DateTimeFormat>();
function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    // Keep the cache small — a user never visits hundreds of zones.
    if (formatterCache.size > 32) formatterCache.clear();
    formatterCache.set(timeZone, fmt);
  }
  return fmt;
}

export function zoneOffsetMs(timeZone: string, date: Date): number {
  try {
    const parts = formatterFor(timeZone).formatToParts(date);
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    const hour = get('hour') % 24; // some engines print "24" for midnight
    const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), hour, get('minute'), get('second'));
    return asUtc - Math.floor(date.getTime() / 1000) * 1000;
  } catch {
    return -date.getTimezoneOffset() * 60000;
  }
}

/** Real "now", corrected by the last network time sync. All ISO timestamps come from this. */
export function now(): Date {
  initClock();
  return new Date(Date.now() + netOffsetMs);
}

export function realNowMs(): number {
  initClock();
  return Date.now() + netOffsetMs;
}

/**
 * The wall clock of the user's location as a Date whose `getHours()/getDay()/getDate()…` return
 * the location's values. ONLY read calendar fields from it — never `getTime()`/`toISOString()`
 * (those are shifted by design); use `now()` for instants.
 */
export function wall(): Date {
  const real = now();
  const shift = zoneOffsetMs(currentZone(), real) + real.getTimezoneOffset() * 60000;
  return new Date(real.getTime() + shift);
}

/**
 * The real instant of a wall-clock minute (HH:MM since midnight) on a given day in the user's
 * location zone — the inverse of `wall()`. v9: back-filled drinks, reminder times and the
 * coach's own scheduled reminders all go through here so they never use the device's zone.
 */
export function instantAtWall(dateKey: string, minutes: number): Date {
  const real = now();
  const shift = zoneOffsetMs(currentZone(), real) + real.getTimezoneOffset() * 60000;
  const [y, m, d] = dateKey.split('-').map(Number);
  const w = new Date(real.getTime() + shift);
  w.setFullYear(y, m - 1, d);
  w.setHours(Math.floor((minutes % 1440) / 60), minutes % 60, 0, 0);
  return new Date(w.getTime() - shift);
}

/**
 * Upcoming real instants of a wall-clock HH:MM in the user's location zone — one per day for the
 * next `days` days, today included. The native notification / alarm plans are built from these, so
 * a reminder at 07:00 fires at 07:00 where the user is, not at 07:00 in the phone's zone.
 */
function addDaysKey(key: string, n: number): string {
  const d = new Date(`${key}T12:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function upcomingWallInstants(hhmm: string, opts: { days?: number; nowMs?: number } = {}): Array<{ at: Date; dateKey: string; weekday: number; minute: number }> {
  const [h, m] = (hhmm || '').split(':').map(Number);
  const minute = (Number.isFinite(h) ? h : 0) * 60 + (m || 0);
  const nowMs = opts.nowMs ?? realNowMs();
  const today = todayKey();
  const out: Array<{ at: Date; dateKey: string; weekday: number; minute: number }> = [];
  for (let i = 0; i < (opts.days ?? 14); i++) {
    const dateKey = addDaysKey(today, i);
    const at = instantAtWall(dateKey, minute);
    if (at.getTime() <= nowMs + 60_000) continue;
    out.push({ at, dateKey, weekday: new Date(`${dateKey}T12:00:00`).getDay(), minute });
  }
  return out;
}

/** Weekday (0 = Sunday) of today in the user's location zone. */
export function wallWeekday(): number {
  return new Date(`${todayKey()}T12:00:00`).getDay();
}

/** The hour (0-23) of a real instant in the user's location zone. */
export function wallHoursOf(instant: Date): number {
  const shifted = new Date(instant.getTime() + zoneOffsetMs(currentZone(), instant));
  return shifted.getUTCHours();
}

/** Today's date key (YYYY-MM-DD) in the user's location. */
export function todayKey(): string {
  return keyOf(wall());
}

/** Minutes since midnight in the location zone, rounded to the whole minute. */
export function wallMinutes(date: Date = wall()): number {
  return date.getHours() * 60 + date.getMinutes();
}

/** "HH:MM" in the location zone. */
export function wallHHMM(date: Date = wall()): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** "GMT+6" style offset text for a zone at the current instant. */
export function zoneOffsetText(timeZone: string = currentZone(), date: Date = now()): string {
  const mins = Math.round(zoneOffsetMs(timeZone, date) / 60000);
  const sign = mins < 0 ? '-' : '+';
  const abs = Math.abs(mins);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `GMT${sign}${h}${m ? `:${String(m).padStart(2, '0')}` : ''}`;
}

/** Short zone label for the UI: "DHAKA" for "Asia/Dhaka", "NEW YORK" for "America/New_York". */
export function zoneShortLabel(timeZone: string = currentZone()): string {
  const last = timeZone.split('/').pop() || timeZone;
  return last.replace(/_/g, ' ').toUpperCase();
}

/** "Asia/Dhaka · GMT+6 · from location" */
export function zoneLabel(timeZone: string = currentZone()): string {
  const from = zoneSource === 'gps' ? 'from location' : 'device zone';
  return `${timeZone} · ${zoneOffsetText(timeZone)} · ${from}`;
}

// ---------------------------------------------------------------------------
// Detection
// ---------------------------------------------------------------------------

export interface ZoneDetection {
  zone: string;
  source: ZoneSource;
  lat: number | null;
  lon: number | null;
  /** Why GPS was not used, when it was not. */
  reason?: 'denied' | 'timeout' | 'unavailable' | 'disabled';
}

function isNative(): boolean {
  return typeof (globalThis as { Capacitor?: unknown }).Capacitor !== 'undefined' && Boolean((globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.());
}

/** Resolves coordinates from the Capacitor plugin (Android) or the browser Geolocation API. */
export async function getCoordinates(timeoutMs = 8000): Promise<{ lat: number; lon: number } | { error: 'denied' | 'timeout' | 'unavailable' }> {
  try {
    if (isNative()) {
      const { Geolocation } = await import('@capacitor/geolocation');
      const pos = await Geolocation.getCurrentPosition({ enableHighAccuracy: false, timeout: timeoutMs, maximumAge: ZONE_REFRESH_MS });
      return { lat: pos.coords.latitude, lon: pos.coords.longitude };
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) return { error: 'unavailable' };
    return await new Promise((resolve) => {
      let settled = false;
      const done = (v: { lat: number; lon: number } | { error: 'denied' | 'timeout' | 'unavailable' }) => {
        if (!settled) {
          settled = true;
          resolve(v as never);
        }
      };
      const timer = setTimeout(() => done({ error: 'timeout' }), timeoutMs + 1000);
      navigator.geolocation.getCurrentPosition(
        (p) => {
          clearTimeout(timer);
          done({ lat: p.coords.latitude, lon: p.coords.longitude });
        },
        (err) => {
          clearTimeout(timer);
          done({ error: err.code === 1 ? 'denied' : err.code === 3 ? 'timeout' : 'unavailable' });
        },
        { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: ZONE_REFRESH_MS }
      );
    });
  } catch {
    return { error: 'unavailable' };
  }
}

/** IANA zone for coordinates (offline). */
export function zoneForCoordinates(lat: number, lon: number): string {
  try {
    return tzLookup(Math.max(-89.9999, Math.min(89.9999, lat)), ((lon + 540) % 360) - 180);
  } catch {
    return deviceZone();
  }
}

/**
 * Finds the zone from the device location. Resolves even when GPS fails (falls back to the device
 * zone) so callers can simply `await` it.
 */
export async function detectZone(enabled = true): Promise<ZoneDetection> {
  initClock();
  if (!enabled) {
    setZone(deviceZone(), 'device');
    return { zone: deviceZone(), source: 'device', lat: null, lon: null, reason: 'disabled' };
  }
  const coords = await getCoordinates();
  if ('error' in coords) {
    setZone(deviceZone(), 'device');
    return { zone: deviceZone(), source: 'device', lat: null, lon: null, reason: coords.error };
  }
  const zone = zoneForCoordinates(coords.lat, coords.lon);
  setZone(zone, 'gps');
  return { zone, source: 'gps', lat: coords.lat, lon: coords.lon };
}

// ---------------------------------------------------------------------------
// Network time
// ---------------------------------------------------------------------------

/** Reads an HTTP `Date` header (RFC 1123) into epoch milliseconds. */
export function parseHttpDate(value: string | null): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Measures the device clock's error against the network. Tries Cloudflare's trace endpoint
 * (epoch seconds, CORS-enabled), then any HTTPS response's `Date` header. Stores the offset so it
 * survives restarts. Resolves to false when offline — never throws.
 */
export async function syncNetworkTime(enabled = true): Promise<boolean> {
  initClock();
  if (!enabled) {
    netOffsetMs = 0;
    netSyncedAt = 0;
    lsSet(LS_NET_OFFSET, '0');
    lsSet(LS_NET_SYNCED, '0');
    return false;
  }
  if (typeof fetch !== 'function') return false;
  try {
    const sentAt = Date.now();
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 6000) : null;
    const res = await fetch('https://cloudflare.com/cdn-cgi/trace', { method: 'GET', cache: 'no-store', signal: ctrl?.signal });
    if (timer) clearTimeout(timer);
    const receivedAt = Date.now();
    if (!res.ok) throw new Error('trace failed');
    const text = await res.text();
    const ts = Number(/(?:^|\n)ts=(\d+(?:\.\d+)?)/.exec(text)?.[1]);
    if (!Number.isFinite(ts) || ts <= 0) throw new Error('no ts');
    // The server stamped the time somewhere between our send and receive; the midpoint is the best estimate.
    const serverMs = ts * 1000;
    const deviceMid = (sentAt + receivedAt) / 2;
    applyNetworkOffset(Math.round(serverMs - deviceMid));
    return true;
  } catch {
    // Fallback: the Date header of any response (1-second resolution is plenty for reminders).
    try {
      const res = await fetch('https://api.github.com/', { method: 'HEAD', cache: 'no-store' });
      const serverMs = parseHttpDate(res.headers.get('date'));
      if (serverMs === null) return false;
      applyNetworkOffset(serverMs - Date.now());
      return true;
    } catch {
      return netSyncedAt > 0;
    }
  }
}

function applyNetworkOffset(offset: number): void {
  // Ignore absurd values (a misconfigured proxy) but accept a device clock that is hours off.
  if (!Number.isFinite(offset) || Math.abs(offset) > 7 * 24 * 3600 * 1000) return;
  netOffsetMs = offset;
  netSyncedAt = Date.now();
  lsSet(LS_NET_OFFSET, String(offset));
  lsSet(LS_NET_SYNCED, String(netSyncedAt));
}

/** Milliseconds the device clock is off by (positive = device is slow). */
export function networkOffsetMs(): number {
  initClock();
  return netOffsetMs;
}

export function networkSyncedAt(): number {
  initClock();
  return netSyncedAt;
}

/** True when the last network sync is recent enough to trust. */
export function isNetworkSynced(maxAgeMs = NET_REFRESH_MS * 2): boolean {
  initClock();
  return netSyncedAt > 0 && Date.now() - netSyncedAt < maxAgeMs;
}

/** Seconds the device clock drifts per real second — always 1 for the wall clock; kept for the UI copy. */
export function deviceClockSkewSeconds(): number {
  initClock();
  return Math.round(netOffsetMs / 1000);
}

// ---------------------------------------------------------------------------
// React
// ---------------------------------------------------------------------------

export interface ClockState {
  /** Location wall clock — read calendar fields from this only. */
  now: Date;
  zone: string;
  source: ZoneSource;
  /** True while the time is corrected from the network. */
  synced: boolean;
  /** Device clock error in seconds (0 when unknown). */
  skewSeconds: number;
}

/**
 * Re-renders on an interval with the location wall clock. Drop-in replacement for the old
 * `useNow` hook so every clock in the app shows location time.
 */
export function useClock(intervalMs = 1000, active = true): ClockState {
  const [state, setState] = useState<ClockState>(() => {
    initClock();
    return { now: wall(), zone: currentZone(), source: zoneSource, synced: isNetworkSynced(), skewSeconds: deviceClockSkewSeconds() };
  });
  useEffect(() => {
    if (!active) return;
    const update = () => setState({ now: wall(), zone: currentZone(), source: zoneSource, synced: isNetworkSynced(), skewSeconds: deviceClockSkewSeconds() });
    update();
    const id = setInterval(update, intervalMs);
    const off = onZoneChange(update);
    const onVisible = () => {
      if (document.visibilityState === 'visible') update();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      off();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [intervalMs, active]);
  return state;
}

/** Location wall clock only (same shape as the legacy `useNow`). */
export function useWallClock(intervalMs = 1000, active = true): Date {
  return useClock(intervalMs, active).now;
}

/** Formats a wall-clock Date as h:MM:SS AM/PM using its (already location-correct) fields. */
export function formatWallTime(date: Date, withSeconds = true): string {
  const h24 = date.getHours();
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const mm = String(date.getMinutes()).padStart(2, '0');
  return withSeconds ? `${h12}:${mm}:${String(date.getSeconds()).padStart(2, '0')} ${period}` : `${h12}:${mm} ${period}`;
}

/** Stable callback helper for components that need the current key without re-render loops. */
export function useTodayKey(): string {
  const [key, setKey] = useState<string>(() => todayKey());
  const refresh = useCallback(() => setKey(todayKey()), []);
  useEffect(() => {
    refresh();
    const id = setInterval(refresh, 60_000);
    const off = onZoneChange(refresh);
    return () => {
      clearInterval(id);
      off();
    };
  }, [refresh]);
  return key;
}
