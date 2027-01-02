/**
 * v5 storage safety.
 *
 * The whole workspace used to live in one `localStorage` slot (≈ 5 MB on phones). When it filled
 * up — proof-photo thumbnails, AI line caches, months of logs — every save failed silently and the
 * next launch looked like "the app lost my data". This module adds two safety nets:
 *
 *  1. `compactForStorage()` — a version of the data without the heavy optional fields, used when a
 *     normal write hits the quota.
 *  2. An IndexedDB **mirror** of every save. IndexedDB has far more room than localStorage and is
 *     not cleared by the system under storage pressure the way WebView localStorage can be. On
 *     launch, a missing or corrupt localStorage is restored from the mirror.
 */
import type { CoreData } from '../types/core';
import { realNowMs } from './clock';

const MIRROR_DB = 'core_store_mirror_v1';
const MIRROR_STORE = 'kv';
const MIRROR_KEY = 'core_data';

function openMirror(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(MIRROR_DB, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(MIRROR_STORE)) req.result.createObjectStore(MIRROR_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Writes the latest JSON to the mirror. Never throws; resolves false when IndexedDB is unavailable. */
export async function mirrorWrite(json: string): Promise<boolean> {
  const db = await openMirror();
  if (!db) return false;
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(MIRROR_STORE, 'readwrite');
      tx.objectStore(MIRROR_STORE).put({ key: MIRROR_KEY, json, at: realNowMs() });
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

/** Reads the mirrored JSON (null when there is none). */
export async function mirrorRead(): Promise<string | null> {
  const db = await openMirror();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(MIRROR_STORE, 'readonly');
      const req = tx.objectStore(MIRROR_STORE).get(MIRROR_KEY);
      req.onsuccess = () => {
        db.close();
        const row = req.result as { json?: string } | undefined;
        resolve(typeof row?.json === 'string' ? row.json : null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

/**
 * Removes fields that can be rebuilt or are pure cache, so a quota-limited save still keeps
 * everything the user actually did: logs, habits, reminders, outcomes, samples, proofs (without
 * their inline thumbnails — the full images live in IndexedDB), settings, medicines, etc.
 */
export function compactForStorage(data: CoreData): string {
  const clone = JSON.parse(JSON.stringify(data)) as CoreData;
  if (clone.proofs) clone.proofs = clone.proofs.map((p) => ({ ...p, dataUrl: undefined }));
  clone.aiLines = { days: {} };
  if (clone.activitySamples && clone.activitySamples.length > 600) clone.activitySamples = clone.activitySamples.slice(-600);
  // Thumbnails of old samples: keep only the last 30 days of intraday snapshots.
  if (clone.scoreSamples) {
    const keys = Object.keys(clone.scoreSamples).sort();
    const cutoff = keys.length > 30 ? keys[keys.length - 30] : '';
    if (cutoff) for (const k of keys) if (k < cutoff) delete clone.scoreSamples[k];
  }
  return JSON.stringify(clone);
}

/** Bytes a string would occupy in UTF-16 storage (what browsers count for localStorage). */
export function storageBytes(json: string): number {
  return json.length * 2;
}
