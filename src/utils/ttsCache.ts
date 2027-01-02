/**
 * v5.4 persistent voice cache (IndexedDB) — a synthesized sentence is paid for once.
 *
 * The v5.3 cache was a 48-entry in-memory Map: every app start re-billed the rep-count numbers,
 * breathing cues and every reminder line. Clips are keyed by (voice, text) and survive restarts,
 * so repeated lines play instantly from the device and the free monthly characters are spent only on
 * new sentences. LRU-bounded; falls back to memory when IndexedDB is unavailable (private mode).
 */
import type { TimedWord } from './voiceText';
import { realNowMs } from './clock';

const DB_NAME = 'core_voice_cache';
const STORE = 'clips';
const MAX_ENTRIES = 400;
/** Evict down to this many entries once MAX_ENTRIES is exceeded. */
const KEEP_ENTRIES = 300;

export interface CachedClip {
  key: string;
  /** Base64 audio. */
  audio: string;
  mime: string;
  words: TimedWord[];
  chars: number;
  savedAt: number;
  usedAt: number;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

export function cacheAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDb(): Promise<IDBDatabase | null> {
  if (!cacheAvailable()) return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      let settled = false;
      const done = (db: IDBDatabase | null) => {
        if (!settled) {
          settled = true;
          resolve(db);
        }
      };
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE)) {
            const store = db.createObjectStore(STORE, { keyPath: 'key' });
            store.createIndex('usedAt', 'usedAt');
          }
        };
        req.onsuccess = () => done(req.result);
        req.onerror = () => done(null);
        req.onblocked = () => done(null);
      } catch {
        done(null);
      }
      window.setTimeout(() => done(null), 4000);
    });
  }
  return dbPromise;
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function clipCacheKey(voice: string, style: string, text: string): string {
  return `${voice}|${style}|${text}`;
}

export async function cacheGet(key: string): Promise<CachedClip | null> {
  const db = await openDb();
  if (!db) return null;
  try {
    const clip = (await request(db.transaction(STORE, 'readwrite').objectStore(STORE).get(key))) as CachedClip | undefined;
    if (!clip || !clip.audio) return null;
    clip.usedAt = realNowMs();
    try {
      db.transaction(STORE, 'readwrite').objectStore(STORE).put(clip);
    } catch {
      // A failed touch is harmless
    }
    return clip;
  } catch {
    return null;
  }
}

export async function cachePut(clip: CachedClip): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const store = db.transaction(STORE, 'readwrite').objectStore(STORE);
    store.put(clip);
    await request(store.count()).then(async (count) => {
      if (count <= MAX_ENTRIES) return;
      // LRU eviction by usedAt
      const evict = db.transaction(STORE, 'readwrite');
      const cursorReq = evict.objectStore(STORE).index('usedAt').openCursor();
      let excess = count - KEEP_ENTRIES;
      await new Promise<void>((resolve) => {
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor || excess <= 0) {
            resolve();
            return;
          }
          cursor.delete();
          excess--;
          cursor.continue();
        };
        cursorReq.onerror = () => resolve();
      });
    });
  } catch {
    // Quota / private mode — the memory cache still covers this session
  }
}

export async function cacheClear(): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    await request(db.transaction(STORE, 'readwrite').objectStore(STORE).clear());
  } catch {
    // Ignore
  }
}
