/**
 * v3 local backup snapshots — one automatic snapshot of the whole data per day in IndexedDB
 * (outside localStorage, so a full / corrupt store can still be restored), plus manual ones.
 * API keys and the PIN are not part of CoreData and are never copied.
 * Unit-tested in tests/v3.test.ts (pruning rules only; IndexedDB itself is exercised in the browser).
 */
import type { CoreData } from '../types/core';
import { now as clockNow, wallOf } from './clock';
import { toDateKey } from './date';

const DB_NAME = 'core_snapshots_v1';
const STORE = 'snapshots';
export const SNAPSHOT_KEEP = 14;

export interface SnapshotRecord {
  key: string; // date key for automatic, "m-<ts>" for manual
  date: string; // YYYY-MM-DD
  savedAt: string; // ISO
  bytes: number;
  manual: boolean;
  data: CoreData;
}

export interface SnapshotMeta {
  key: string;
  date: string;
  savedAt: string;
  bytes: number;
  manual: boolean;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('IndexedDB unavailable'));
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'key' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
    });
  }
  return dbPromise;
}

function requestDone<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB request failed'));
  });
}

/** `now` is a REAL instant (`now()`); the snapshot's day is the location's. */
export async function saveSnapshot(data: CoreData, manual = false, now: Date = clockNow()): Promise<SnapshotMeta | null> {
  try {
    const db = await openDb();
    const dateKey = toDateKey(wallOf(now));
    const key = manual ? `m-${now.getTime()}` : dateKey;
    const record: SnapshotRecord = { key, date: dateKey, savedAt: now.toISOString(), bytes: JSON.stringify(data).length, manual, data };
    const tx = db.transaction(STORE, 'readwrite');
    await requestDone(tx.objectStore(STORE).put(record));
    await prune(db);
    return meta(record);
  } catch {
    return null;
  }
}

function meta(r: SnapshotRecord): SnapshotMeta {
  const { data: _data, ...rest } = r;
  return rest;
}

/** Oldest automatic snapshots are dropped once more than SNAPSHOT_KEEP exist (manual ones stay). */
export function pruneKeys(keys: SnapshotMeta[], keep = SNAPSHOT_KEEP): string[] {
  const auto = keys.filter((k) => !k.manual).sort((a, b) => b.date.localeCompare(a.date));
  return auto.slice(keep).map((k) => k.key);
}

async function prune(db: IDBDatabase): Promise<void> {
  const store = db.transaction(STORE, 'readwrite').objectStore(STORE);
  const all = (await requestDone(store.getAll())) as SnapshotRecord[];
  for (const key of pruneKeys(all.map(meta))) {
    await requestDone(store.delete(key));
  }
}

export async function listSnapshots(): Promise<SnapshotMeta[]> {
  try {
    const db = await openDb();
    const all = (await requestDone(db.transaction(STORE, 'readonly').objectStore(STORE).getAll())) as SnapshotRecord[];
    return all.map(meta).sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  } catch {
    return [];
  }
}

export async function readSnapshot(key: string): Promise<CoreData | null> {
  try {
    const db = await openDb();
    const record = (await requestDone(db.transaction(STORE, 'readonly').objectStore(STORE).get(key))) as SnapshotRecord | undefined;
    return record?.data || null;
  } catch {
    return null;
  }
}

export async function deleteSnapshot(key: string): Promise<void> {
  try {
    const db = await openDb();
    await requestDone(db.transaction(STORE, 'readwrite').objectStore(STORE).delete(key));
  } catch {
    // Ignore
  }
}
