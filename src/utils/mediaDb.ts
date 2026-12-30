// High-capacity on-device IndexedDB vault for 100+ days of proof photos & custom uploaded alarm songs

const DB_NAME = 'core_media_db_v1';
const DB_VERSION = 1;
const STORE_PROOFS = 'proof_images';
const STORE_ALARMS = 'alarm_songs';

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
    };
    req.onsuccess = () => resolve(req.result);
  });

  return dbPromise;
}

export async function saveProofImage(entry: StoredProofImage): Promise<boolean> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PROOFS, 'readwrite');
      tx.objectStore(STORE_PROOFS).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return true;
  } catch {
    return false;
  }
}

export async function getProofImage(id: string): Promise<string | null> {
  try {
    const db = await openMediaDb();
    const record = await new Promise<StoredProofImage | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_PROOFS, 'readonly');
      const req = tx.objectStore(STORE_PROOFS).get(id);
      req.onsuccess = () => resolve(req.result as StoredProofImage | undefined);
      req.onerror = () => reject(req.error);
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
    const db = await openMediaDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_PROOFS, 'readonly');
      const store = tx.objectStore(STORE_PROOFS);
      ids.forEach((id) => {
        const req = store.get(id);
        req.onsuccess = () => {
          const item = req.result as StoredProofImage | undefined;
          if (item?.dataUrl) result[id] = item.dataUrl;
        };
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore IDB errors gracefully
  }
  return result;
}

export async function deleteProofImage(id: string): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_PROOFS, 'readwrite');
      tx.objectStore(STORE_PROOFS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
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

export async function saveAlarmAudio(id: string, file: File): Promise<StoredAlarmSong> {
  const dataUrl = await readFileAsDataUrl(file);
  const record: StoredAlarmSong = {
    id,
    name: file.name || 'Custom Alarm Track',
    mimeType: file.type || 'audio/mpeg',
    dataUrl,
    sizeBytes: file.size || dataUrl.length,
    uploadedAt: new Date().toISOString(),
  };

  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_ALARMS, 'readwrite');
      tx.objectStore(STORE_ALARMS).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Best effort if IDB is restricted
  }
  return record;
}

export async function getAlarmAudio(id: string): Promise<StoredAlarmSong | null> {
  if (!id) return null;
  try {
    const db = await openMediaDb();
    const record = await new Promise<StoredAlarmSong | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_ALARMS, 'readonly');
      const req = tx.objectStore(STORE_ALARMS).get(id);
      req.onsuccess = () => resolve(req.result as StoredAlarmSong | undefined);
      req.onerror = () => reject(req.error);
    });
    return record || null;
  } catch {
    return null;
  }
}

export async function deleteAlarmAudio(id: string): Promise<void> {
  if (!id) return;
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_ALARMS, 'readwrite');
      tx.objectStore(STORE_ALARMS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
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
    const db = await openMediaDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction([STORE_PROOFS, STORE_ALARMS], 'readonly');
      const pReq = tx.objectStore(STORE_PROOFS).count();
      const sReq = tx.objectStore(STORE_ALARMS).count();
      pReq.onsuccess = () => {
        proofCount = pReq.result || 0;
      };
      sReq.onsuccess = () => {
        songCount = sReq.result || 0;
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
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
