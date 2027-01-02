/**
 * Core clock — the app never depends on the phone's clock settings alone.
 *
 * Two problems this solves:
 *  1. TIME ZONE. Everything that reads the wall clock (date keys, "is it bedtime?", reminder
 *     times, the header clock) goes through `wall()`, whose hours/dates are those of the user's
 *     LOCATION, not of the device's setting. The zone comes from GPS coordinates resolved offline
 *     with `tz-lookup`. v10: when GPS is unavailable the zone comes from the internet address
 *     (IP geolocation, then the country of the network time answer) before the device zone.
 *  2. CLOCK ACCURACY. A phone set to the wrong time would make every reminder fire at the wrong
 *     moment. `syncNetworkTime()` reads the time from several internet sources, checks that they
 *     agree and stores the difference, so `now()` is right even when the device clock is wrong —
 *     by a minute, a month or a decade (v10: the old 7-day / 24-hour limits are gone; the only
 *     rule is that the corrected year must be plausible).
 *
 * v10: every change (a sync that completes, a zone that changes) notifies the subscribers
 * (`onClockChange`), so the UI jumps to the real time the moment the sync finishes instead of
 * waiting for its next tick. `netClockStatus()` / `clockStatusText()` describe the state for the UI.
 *
 * Everything here degrades silently: no GPS → internet address → device zone; no network → the
 * last stored correction, or the device clock. The module has no React dependency except the hooks
 * at the bottom. The network sources live in `./timeSources`.
 */
import { useCallback, useEffect, useState } from 'react';
import tzLookup from 'tz-lookup';
import {
  fetchIpGeo,
  fetchTraceCountry,
  isPlausibleEpochMs,
  isValidTimeZone,
  syncTime,
  zoneForCountry,
  type NetworkOptions,
  type SyncTimeOptions,
} from './timeSources';

export type ZoneSource = 'gps' | 'ip' | 'device';

/** Local YYYY-MM-DD from a wall-clock Date (kept here so clock.ts and date.ts never import each other at load). */
function keyOf(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

const LS_ZONE = 'core_clock_zone_v1';
const LS_ZONE_SOURCE = 'core_clock_zone_source_v1';
const LS_NET_OFFSET = 'core_clock_net_offset_v1';
const LS_NET_SYNCED = 'core_clock_net_synced_v1';
const LS_NET_SOURCE = 'core_clock_net_source_v1';
/** Re-ask GPS at most this often (the zone rarely changes faster than a flight). */
export const ZONE_REFRESH_MS = 6 * 60 * 60 * 1000;
/** Re-read network time at most this often. */
export const NET_REFRESH_MS = 6 * 60 * 60 * 1000;

let zoneCache = '';
let zoneSource: ZoneSource = 'device';
let netOffsetMs = 0;
let netSyncedAt = 0;
let netSource: string | null = null;
let initialized = false;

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

// ---------------------------------------------------------------------------
// Change notifications
// ---------------------------------------------------------------------------

export interface ClockChangeEvent {
  /** `zone`: the location zone changed; `net`: the network correction or its state changed. */
  kind: 'zone' | 'net';
  /** Counts every change since the app started. */
  version: number;
}

type ClockListener = (event: ClockChangeEvent) => void;
const clockListeners = new Set<ClockListener>();
let clockVersionCounter = 0;

function notifyClock(kind: ClockChangeEvent['kind']): void {
  clockVersionCounter += 1;
  const event: ClockChangeEvent = { kind, version: clockVersionCounter };
  clockListeners.forEach((fn) => fn(event));
}

/** Calls `listener` the moment the zone or the network correction changes. Returns the unsubscribe function. */
export function onClockChange(listener: (event: ClockChangeEvent) => void): () => void {
  clockListeners.add(listener);
  return () => {
    clockListeners.delete(listener);
  };
}

/** Counts every zone or network-correction change since the app started. */
export function clockVersion(): number {
  return clockVersionCounter;
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

/** Reads the persisted zone + network offset once. Safe to call repeatedly. */
export function initClock(): void {
  if (initialized) return;
  initialized = true;
  const savedZone = lsGet(LS_ZONE);
  const savedSource = lsGet(LS_ZONE_SOURCE);
  zoneSource = savedSource === 'gps' || savedSource === 'ip' ? savedSource : 'device';
  zoneCache = savedZone || deviceZone();
  const synced = Number(lsGet(LS_NET_SYNCED));
  netSyncedAt = Number.isFinite(synced) && synced > 0 ? synced : 0;
  netSource = lsGet(LS_NET_SOURCE) || null;
  // A correction without a sync stamp is not trusted.
  netOffsetMs = netSyncedAt > 0 ? parseStoredOffset(lsGet(LS_NET_OFFSET)) : 0;
}

/**
 * The stored correction, validated the v10 way: any size is accepted as long as the corrected
 * time has a plausible year (2020–2100). A phone set to the wrong month or year is corrected too.
 */
export function parseStoredOffset(raw: string | null, nowMs: number = Date.now()): number {
  if (raw === null || raw.trim() === '') return 0;
  const offset = Number(raw);
  return Number.isFinite(offset) && isPlausibleEpochMs(nowMs + offset) ? offset : 0;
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
  const zone = next || deviceZone();
  if (zone === zoneCache && source === zoneSource) return;
  zoneCache = zone;
  zoneSource = source;
  lsSet(LS_ZONE, zone);
  lsSet(LS_ZONE_SOURCE, source);
  notifyClock('zone');
}

/** Drops the detected zone so the next detection starts clean (Settings → "Use device time zone"). */
export function clearZone(): void {
  initClock();
  zoneCache = deviceZone();
  zoneSource = 'device';
  lsSet(LS_ZONE, '');
  lsSet(LS_ZONE_SOURCE, 'device');
  notifyClock('zone');
}

/** Zone changes (and, since v10, network corrections too — both move the displayed time). */
export function onZoneChange(listener: () => void): () => void {
  const wrapped: ClockListener = () => listener();
  clockListeners.add(wrapped);
  return () => {
    clockListeners.delete(wrapped);
  };
}

/**
 * Milliseconds to add to a UTC instant to obtain the wall-clock time of `timeZone` at that instant.
 * Uses Intl (so DST and historical rules are right) and never allocates a formatter per call for the
 * same zone.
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
  return new Date(realNowMs());
}

export function realNowMs(): number {
  initClock();
  return Date.now() + netOffsetMs;
}

/**
 * Converts a real instant (`now()`, `instantAtWall()`, `upcomingWallInstants()`) into what the
 * DEVICE clock reads at that moment. Android's alarm manager and local notifications count on the
 * device clock, so a native alarm must be handed this value instead of the real instant.
 */
export function toDeviceClockMs(realMs: number): number {
  return realMs - networkOffsetMs();
}

/** `toDeviceClockMs` for a Date. */
export function toDeviceClockDate(real: Date): Date {
  return new Date(toDeviceClockMs(real.getTime()));
}

/**
 * The wall clock of the user's location as a Date whose `getHours()/getDay()/getDate()…` return
 * the location's values. ONLY read calendar fields from it — never `getTime()`/`toISOString()`
 * (those are shifted by design); use `now()` for instants.
 */
export function wall(): Date {
  return wallOf(now());
}

/**
 * `wall()` for any REAL instant (`now()`, a stored timestamp…): a Date whose
 * `getHours()/getDay()/getDate()…` return what the location's clock reads at that instant. Use it
 * wherever a calendar field is read from a parsed instant (`new Date(iso).getHours()` would show
 * the DEVICE zone's hour). Same rule as `wall()`: read calendar fields only — never
 * `getTime()`/`toISOString()` (those are shifted by design); use the instant itself for those.
 */
export function wallOf(instant: Date): Date {
  const shift = zoneOffsetMs(currentZone(), instant) + instant.getTimezoneOffset() * 60000;
  return new Date(instant.getTime() + shift);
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

/** Human label of where the zone came from: "from location", "from internet address", "device zone". */
export function zoneSourceName(source: ZoneSource): string {
  if (source === 'gps') return 'from location';
  if (source === 'ip') return 'from internet address';
  return 'device zone';
}

/** "Asia/Dhaka · GMT+6 · from location" (or "from internet address" / "device zone"). */
export function zoneLabel(timeZone: string = currentZone()): string {
  return `${timeZone} · ${zoneOffsetText(timeZone)} · ${zoneSourceName(zoneSource)}`;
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
  /** v10: how the internet-address zone was found (when `source` is 'ip'). */
  ipMethod?: 'geoip' | 'country';
}

/** The network calls of the zone detection can be injected (tests never touch the network). */
export interface DetectZoneOptions extends NetworkOptions {}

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
 * Finds the zone from the device location. Resolves even when everything fails (falls back to the
 * device zone) so callers can simply `await` it. Order: GPS → internet address → device zone.
 * The internet address is only consulted when the user did not pick "device zone" and GPS did not
 * answer (permission denied, timed out, no fix).
 */
export async function detectZone(enabled = true, opts: DetectZoneOptions = {}): Promise<ZoneDetection> {
  initClock();
  if (!enabled) {
    setZone(deviceZone(), 'device');
    return { zone: deviceZone(), source: 'device', lat: null, lon: null, reason: 'disabled' };
  }
  const coords = await getCoordinates();
  if (!('error' in coords)) {
    const zone = zoneForCoordinates(coords.lat, coords.lon);
    setZone(zone, 'gps');
    return { zone, source: 'gps', lat: coords.lat, lon: coords.lon };
  }
  // No GPS → ask where the internet address is. Both questions go out at once. A VPN makes this
  // wrong, which is why GPS always wins when it is available.
  const [geo, country] = await Promise.all([fetchIpGeo(opts), fetchTraceCountry(opts)]);
  const geoZone = geo && isValidTimeZone(geo.zone) ? geo.zone : geo && geo.lat !== null && geo.lon !== null ? zoneForCoordinates(geo.lat, geo.lon) : '';
  const zone = geoZone || zoneForCountry(country) || '';
  if (zone) {
    setZone(zone, 'ip');
    return { zone, source: 'ip', lat: null, lon: null, reason: coords.error, ipMethod: geoZone ? 'geoip' : 'country' };
  }
  setZone(deviceZone(), 'device');
  return { zone: deviceZone(), source: 'device', lat: null, lon: null, reason: coords.error };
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

export type NetClockState = 'idle' | 'syncing' | 'synced' | 'offline' | 'disabled';

export interface NetClockStatus {
  state: NetClockState;
  /** A network correction is applied to the device clock (from this session or an earlier one). */
  corrected: boolean;
  /** The last successful sync is recent enough to trust (see `isNetworkSynced`). */
  fresh: boolean;
  /** real − device in ms; positive means the device clock is behind. */
  offsetMs: number;
  /** Source of the accepted answer, e.g. "cloudflare.com" (null: never synced). */
  source: string | null;
  /** Device-clock ms of the last successful sync (0: never). */
  syncedAt: number;
  /** Why the last attempt failed (null when it did not). */
  error: string | null;
}

let netState: NetClockState = 'idle';
let netError: string | null = null;
let netInflight: Promise<boolean> | null = null;
let netGeneration = 0;

/**
 * Measures the device clock's error against the internet time and stores it. Several sources are
 * asked (see `timeSources.ts`), every answer is validated and they must agree. ANY error size is
 * accepted as long as the corrected year is plausible — a phone set to the wrong month or year is
 * corrected like one that is five minutes slow. The result is stored so it survives restarts.
 * Resolves to true when a fresh correction was applied, false when nothing could be read (the
 * previous correction, if any, stays in effect) — never throws.
 *
 * `opts` is for tests and tuning: a `fetch`-like function, a device clock, timeouts.
 */
export function syncNetworkTime(enabled = true, opts: SyncTimeOptions = {}): Promise<boolean> {
  initClock();
  if (!enabled) {
    netGeneration += 1;
    netInflight = null;
    netOffsetMs = 0;
    netSyncedAt = 0;
    netSource = null;
    netState = 'disabled';
    netError = null;
    lsSet(LS_NET_OFFSET, '0');
    lsSet(LS_NET_SYNCED, '0');
    lsSet(LS_NET_SOURCE, '');
    notifyClock('net');
    return Promise.resolve(false);
  }
  if (netInflight) return netInflight;
  const generation = netGeneration;
  netState = 'syncing';
  netError = null;
  notifyClock('net');
  const run = syncTime(opts)
    .then((result) => {
      if (generation !== netGeneration) return false;
      if (!result.ok) {
        netState = 'offline';
        netError = result.error;
        notifyClock('net');
        return false;
      }
      applyNetworkOffset(result.offsetMs, result.source);
      return true;
    })
    .catch(() => {
      if (generation !== netGeneration) return false;
      netState = 'offline';
      netError = 'network error';
      notifyClock('net');
      return false;
    })
    .finally(() => {
      if (netInflight === run) netInflight = null;
    });
  netInflight = run;
  return run;
}

/** Stores a measured correction (real − device). Rejects anything that would produce an implausible year. */
function applyNetworkOffset(offset: number, source: string | null): boolean {
  if (!Number.isFinite(offset) || !isPlausibleEpochMs(Date.now() + offset)) return false;
  netOffsetMs = offset;
  netSyncedAt = Date.now();
  netSource = source;
  netState = 'synced';
  netError = null;
  lsSet(LS_NET_OFFSET, String(offset));
  lsSet(LS_NET_SYNCED, String(netSyncedAt));
  lsSet(LS_NET_SOURCE, source || '');
  notifyClock('net');
  return true;
}

/** Milliseconds the device clock is off by (real − device; positive = the device clock is behind). */
export function networkOffsetMs(): number {
  initClock();
  return netOffsetMs;
}

/** Device-clock ms of the last successful sync (0 = never). */
export function networkSyncedAt(): number {
  initClock();
  return netSyncedAt;
}

/** Source of the last accepted answer, e.g. "cloudflare.com". */
export function networkSource(): string | null {
  initClock();
  return netSource;
}

/** True when the last network sync is recent enough to trust. */
export function isNetworkSynced(maxAgeMs: number = NET_REFRESH_MS * 2): boolean {
  initClock();
  return netSyncedAt > 0 && Date.now() - netSyncedAt < maxAgeMs;
}

/** Seconds the device clock is off by (real − device; positive = the device clock is behind). */
export function deviceClockSkewSeconds(): number {
  initClock();
  return Math.round(netOffsetMs / 1000);
}

/** The network clock state for the UI (see `clockStatusText`). */
export function netClockStatus(): NetClockStatus {
  initClock();
  return {
    state: netState,
    corrected: netSyncedAt > 0,
    fresh: isNetworkSynced(),
    offsetMs: netOffsetMs,
    source: netSource,
    syncedAt: netSyncedAt,
    error: netError,
  };
}

/** "2 h 13 m", "5 d 4 h", "12 m", "45 s" — the size of a clock error. */
export function formatClockSkew(offsetMs: number): string {
  const totalSeconds = Math.round(Math.abs(offsetMs) / 1000);
  if (totalSeconds < 60) return `${totalSeconds} s`;
  const minutes = Math.round(totalSeconds / 60);
  if (minutes < 60) return `${minutes} m`;
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  if (hours < 24) return restMinutes ? `${hours} h ${restMinutes} m` : `${hours} h`;
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  return restHours ? `${days} d ${restHours} h` : `${days} d`;
}

/**
 * One line for the UI:
 *   "syncing with internet time…"                       while a sync is running
 *   "internet time ✓ (device clock off by 2 h 13 m)"    corrected, the phone clock is wrong
 *   "internet time ✓ (device clock accurate)"           corrected, the phone clock is right
 *   "offline — using the last internet time (device clock off by 2 h 13 m)"
 *   "offline — device time"                             nothing is known
 *   "network time off — device time"                    the user turned the correction off
 */
export function clockStatusText(status: NetClockStatus = netClockStatus()): string {
  if (status.state === 'disabled') return 'network time off — device time';
  if (status.state === 'syncing') return 'syncing with internet time…';
  const skew = `device clock off by ${formatClockSkew(status.offsetMs)}`;
  if (status.state === 'synced') return `internet time ✓ (${Math.abs(status.offsetMs) < 1000 ? 'device clock accurate' : skew})`;
  if (status.corrected) {
    return status.state === 'offline' ? `offline — using the last internet time (${skew})` : `internet time from the last sync (${skew})`;
  }
  return status.state === 'offline' ? 'offline — device time' : 'device time — not synced yet';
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
  /** v10: the network clock state (`clockStatusText(net)` describes it in words). */
  net: NetClockStatus;
  /** v10: one line such as "internet time ✓ (device clock off by 2 h 13 m)". */
  statusText: string;
}

function clockSnapshot(): ClockState {
  const net = netClockStatus();
  return { now: wall(), zone: currentZone(), source: zoneSource, synced: net.fresh, skewSeconds: deviceClockSkewSeconds(), net, statusText: clockStatusText(net) };
}

/**
 * Re-renders on an interval with the location wall clock — and immediately when the zone or the
 * network correction changes (the moment a sync finishes). Drop-in replacement for the old
 * `useNow` hook so every clock in the app shows location time.
 */
export function useClock(intervalMs = 1000, active = true): ClockState {
  const [state, setState] = useState<ClockState>(() => {
    initClock();
    return clockSnapshot();
  });
  useEffect(() => {
    if (!active) return;
    const update = () => setState(clockSnapshot());
    update();
    const id = setInterval(update, intervalMs);
    const off = onClockChange(update);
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
    const off = onClockChange(refresh);
    return () => {
      clearInterval(id);
      off();
    };
  }, [refresh]);
  return key;
}

/** The network clock state, re-rendered the moment it changes (for "syncing…" / "✓" / "offline" copy). */
export function useNetClock(): NetClockStatus {
  const [status, setStatus] = useState<NetClockStatus>(() => netClockStatus());
  useEffect(() => {
    const update = () => setStatus(netClockStatus());
    update();
    return onClockChange(update);
  }, []);
  return status;
}
