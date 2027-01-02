// High-capacity on-device IndexedDB vault for 100+ days of proof photos & custom uploaded alarm songs.
import { now as clockNow } from './clock';

const DB_NAME = 'core_media_db_v1';
/** v3 (version 3) adds the Reading Studio store (page photos + imported e-books); earlier stores are untouched. */
const DB_VERSION = 3;
const STORE_PROOFS = 'proof_images';
const STORE_ALARMS = 'alarm_songs';
const STORE_MUSIC = 'music_tracks';
const STORE_BOOKS = 'book_media';
/** One photographed page or e-book text, as a data URL / string. */
const MAX_BOOK_MEDIA_BYTES = 25 * 1024 * 1024;

/** Maximum size of a custom alarm song (base64 inflates ~33%, so keep headroom on low-end phones). */
export const MAX_ALARM_SONG_BYTES = 15 * 1024 * 1024;
/** Maximum size of one uploaded music track (scoped library). */
export const MAX_MUSIC_TRACK_BYTES = 25 * 1024 * 1024;

export interface StoredProofImage {
  id: string;
  dataUrl: string;
  date: string;
  category: string;
  createdAt: string;
}

export interface StoredAlarmSong {
  id: string;
  name: string;
  mimeType: string;
  dataUrl: string;
  sizeBytes: number;
  uploadedAt: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openMediaDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable on this browser.'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error('Failed to open local media storage.'));
    };
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROOFS)) {
        db.createObjectStore(STORE_PROOFS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_ALARMS)) {
        db.createObjectStore(STORE_ALARMS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_MUSIC)) {
        db.createObjectStore(STORE_MUSIC, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_BOOKS)) {
        db.createObjectStore(STORE_BOOKS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      // If the browser closes the connection (storage pressure, cleared site data) the cached
      // promise would hand out a dead database forever — drop it so the next call reopens.
      db.onclose = () => {
        dbPromise = null;
      };
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
  });

  return dbPromise;
}

/**
 * Runs a transaction and settles on complete, error AND abort. Without the abort handler a
 * quota error (which only fires `abort`) would leave the promise pending forever.
 */
function runTx<T>(
  storeNames: string | string[],
  mode: IDBTransactionMode,
  body: (tx: IDBTransaction) => T,
  settleOnFailure: 'reject' | 'resolve' = 'reject'
): Promise<T> {
  return openMediaDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        let result: T | undefined;
        try {
          const tx = db.transaction(storeNames, mode);
          result = body(tx);
          tx.oncomplete = () => resolve(result as T);
          const fail = () => {
            if (settleOnFailure === 'reject') reject(tx.error || new Error('Storage transaction failed.'));
            else resolve(undefined as T);
          };
          tx.onerror = fail;
          tx.onabort = fail;
        } catch (err) {
          if (settleOnFailure === 'reject') reject(err);
          else resolve(undefined as T);
        }
      })
  );
}

export async function saveProofImage(entry: StoredProofImage): Promise<boolean> {
  try {
    await runTx(STORE_PROOFS, 'readwrite', (tx) => {
      tx.objectStore(STORE_PROOFS).put(entry);
    });
    return true;
  } catch {
    return false;
  }
}

export async function getProofImage(id: string): Promise<string | null> {
  try {
    const record = await new Promise<StoredProofImage | undefined>((resolve, reject) => {
      void openMediaDb().then((db) => {
        const tx = db.transaction(STORE_PROOFS, 'readonly');
        const req = tx.objectStore(STORE_PROOFS).get(id);
        req.onsuccess = () => resolve(req.result as StoredProofImage | undefined);
        req.onerror = () => reject(req.error);
        tx.onabort = () => reject(tx.error);
        tx.onerror = () => reject(tx.error);
      }, reject);
    });
    return record?.dataUrl || null;
  } catch {
    return null;
  }
}

export async function getProofImagesMap(ids: string[]): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  if (ids.length === 0) return result;
  try {
    await runTx(
      STORE_PROOFS,
      'readonly',
      (tx) => {
        const store = tx.objectStore(STORE_PROOFS);
        ids.forEach((id) => {
          const req = store.get(id);
          req.onsuccess = () => {
            const item = req.result as StoredProofImage | undefined;
            if (item?.dataUrl) result[id] = item.dataUrl;
          };
        });
      },
      'resolve'
    );
  } catch {
    // Ignore IDB errors gracefully
  }
  return result;
}

export async function deleteProofImage(id: string): Promise<void> {
  try {
    await runTx(
      STORE_PROOFS,
      'readwrite',
      (tx) => {
        tx.objectStore(STORE_PROOFS).delete(id);
      },
      'resolve'
    );
  } catch {
    // Ignore
  }
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read audio file.'));
    reader.readAsDataURL(file);
  });
}

/** Returns null when the song is too large or the write failed, so callers can show an honest error. */
export async function saveAlarmAudio(id: string, file: File): Promise<StoredAlarmSong | null> {
  if (file.size > MAX_ALARM_SONG_BYTES) return null;
  const dataUrl = await readFileAsDataUrl(file);
  const record: StoredAlarmSong = {
    id,
    name: file.name || 'Custom Alarm Track',
    mimeType: file.type || 'audio/mpeg',
    dataUrl,
    sizeBytes: file.size || dataUrl.length,
    uploadedAt: clockNow().toISOString(),
  };

  try {
    await runTx(STORE_ALARMS, 'readwrite', (tx) => {
      tx.objectStore(STORE_ALARMS).put(record);
    });
    return record;
  } catch {
    return null;
  }
}

export async function getAlarmAudio(id: string): Promise<StoredAlarmSong | null> {
  if (!id) return null;
  try {
    const record = await new Promise<StoredAlarmSong | undefined>((resolve, reject) => {
      void openMediaDb().then((db) => {
        const tx = db.transaction(STORE_ALARMS, 'readonly');
        const req = tx.objectStore(STORE_ALARMS).get(id);
        req.onsuccess = () => resolve(req.result as StoredAlarmSong | undefined);
        req.onerror = () => reject(req.error);
        tx.onabort = () => reject(tx.error);
        tx.onerror = () => reject(tx.error);
      }, reject);
    });
    return record || null;
  } catch {
    return null;
  }
}

export async function deleteAlarmAudio(id: string): Promise<void> {
  if (!id) return;
  try {
    await runTx(
      STORE_ALARMS,
      'readwrite',
      (tx) => {
        tx.objectStore(STORE_ALARMS).delete(id);
      },
      'resolve'
    );
  } catch {
    // Ignore
  }
}

export async function getPhoneStorageStats(): Promise<{
  proofCount: number;
  songCount: number;
  usedMb: number;
  quotaMb: number;
}> {
  let proofCount = 0;
  let songCount = 0;
  let usedMb = 0;
  let quotaMb = 0;

  try {
    await runTx(
      [STORE_PROOFS, STORE_ALARMS, STORE_MUSIC],
      'readonly',
      (tx) => {
        const pReq = tx.objectStore(STORE_PROOFS).count();
        const sReq = tx.objectStore(STORE_ALARMS).count();
        pReq.onsuccess = () => {
          proofCount = pReq.result || 0;
        };
        sReq.onsuccess = () => {
          songCount = sReq.result || 0;
        };
      },
      'resolve'
    );
  } catch {
    // Ignore
  }

  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      usedMb = Math.round(((est.usage || 0) / (1024 * 1024)) * 10) / 10;
      quotaMb = Math.round((est.quota || 0) / (1024 * 1024));
    }
  } catch {
    // Ignore
  }

  return { proofCount, songCount, usedMb, quotaMb };
}

// ---------------------------------------------------------------------------
// v2 scoped music library
// ---------------------------------------------------------------------------

export interface StoredMusicTrack {
  id: string;
  name: string;
  mimeType: string;
  dataUrl: string;
  sizeBytes: number;
}

export async function saveMusicAudio(id: string, file: File): Promise<StoredMusicTrack | null> {
  if (file.size > MAX_MUSIC_TRACK_BYTES) return null;
  const dataUrl = await readFileAsDataUrl(file);
  const record: StoredMusicTrack = {
    id,
    name: file.name || 'Track',
    mimeType: file.type || 'audio/mpeg',
    dataUrl,
    sizeBytes: file.size || dataUrl.length,
  };
  try {
    await runTx(STORE_MUSIC, 'readwrite', (tx) => {
      tx.objectStore(STORE_MUSIC).put(record);
    });
    return record;
  } catch {
    return null;
  }
}

export async function getMusicAudio(id: string): Promise<string | null> {
  if (!id) return null;
  try {
    const record = await new Promise<StoredMusicTrack | undefined>((resolve, reject) => {
      void openMediaDb().then((db) => {
        const tx = db.transaction(STORE_MUSIC, 'readonly');
        const req = tx.objectStore(STORE_MUSIC).get(id);
        req.onsuccess = () => resolve(req.result as StoredMusicTrack | undefined);
        req.onerror = () => reject(req.error);
        tx.onabort = () => reject(tx.error);
        tx.onerror = () => reject(tx.error);
      }, reject);
    });
    return record?.dataUrl || null;
  } catch {
    return null;
  }
}

export async function deleteMusicAudio(id: string): Promise<void> {
  if (!id) return;
  try {
    await runTx(STORE_MUSIC, 'readwrite', (tx) => { tx.objectStore(STORE_MUSIC).delete(id); }, 'resolve');
  } catch {
    // Ignore
  }
}

/** Reads duration (seconds) of an audio file — resolves 0 when the browser cannot decode it. */
export function readAudioDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    try {
      const url = URL.createObjectURL(file);
      const el = new Audio();
      el.preload = 'metadata';
      const done = (d: number) => {
        URL.revokeObjectURL(url);
        resolve(Number.isFinite(d) ? d : 0);
      };
      el.onloadedmetadata = () => done(el.duration);
      el.onerror = () => done(0);
      window.setTimeout(() => done(el.duration || 0), 4000);
      el.src = url;
    } catch {
      resolve(0);
    }
  });
}

// ---------------------------------------------------------------------------
// v9: Reading Studio — photographed book pages and imported e-book text
// ---------------------------------------------------------------------------

export interface StoredBookMedia {
  id: string;
  /** Data URL for images, plain text for e-books. */
  value: string;
  savedAt: string;
}

/** Saves page photos / e-book text. Resolves false (never throws) when storage is full or unavailable. */
export async function saveBookMedia(id: string, value: string): Promise<boolean> {
  if (value.length > MAX_BOOK_MEDIA_BYTES) return false;
  try {
    await runTx(
      STORE_BOOKS,
      'readwrite',
      (tx) => {
        tx.objectStore(STORE_BOOKS).put({ id, value, savedAt: clockNow().toISOString() } satisfies StoredBookMedia);
      },
      'resolve'
    );
    return true;
  } catch {
    return false;
  }
}

export async function getBookMedia(id: string): Promise<string | null> {
  try {
    const record = await new Promise<StoredBookMedia | undefined>((resolve, reject) => {
      void openMediaDb().then((db) => {
        const tx = db.transaction(STORE_BOOKS, 'readonly');
        const req = tx.objectStore(STORE_BOOKS).get(id);
        req.onsuccess = () => resolve(req.result as StoredBookMedia | undefined);
        req.onerror = () => reject(req.error);
        tx.onabort = () => reject(tx.error);
        tx.onerror = () => reject(tx.error);
      }, reject);
    });
    return record?.value ?? null;
  } catch {
    return null;
  }
}

export async function deleteBookMedia(id: string): Promise<void> {
  try {
    await runTx(
      STORE_BOOKS,
      'readwrite',
      (tx) => {
        tx.objectStore(STORE_BOOKS).delete(id);
      },
      'resolve'
    );
  } catch {
    // Ignore
  }
}

/** Down-scales a page photo so the AI sees a sharp page at a fraction of the bytes. */
export function shrinkImage(file: Blob, maxSide = 1600, quality = 0.86): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('canvas unavailable');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      } catch (err) {
        reject(err instanceof Error ? err : new Error('Could not shrink the image'));
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read the image'));
    };
    img.src = url;
  });
}

/** Tiny inline thumbnail for lists (a few KB). */
export function thumbOf(dataUrl: string, side = 96): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = side;
      canvas.height = Math.max(1, Math.round((side * img.height) / img.width));
      canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.6));
    };
    img.onerror = () => resolve('');
    img.src = dataUrl;
  });
}
