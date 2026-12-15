// The clip library lives in IndexedDB on the phone. Both the React Library screen and the
// older studio-app.js use these functions; after any change call notifyLibraryChanged() so
// every view reloads.
import type { Clip } from './types.ts';

const DB_NAME = 'cenerino-local-library';
const STORE = 'clips';
export const LIBRARY_CHANGED = 'cenerino:library-changed';

let dbPromise: Promise<IDBDatabase> | undefined;

function openDatabase(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, { keyPath: 'id' });
      store.createIndex('createdAt', 'createdAt');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open local clip library'));
  });
  return dbPromise;
}

async function transaction<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    let request: IDBRequest<T> | void;
    try { request = action(tx.objectStore(STORE)); } catch (error) { reject(error); return; }
    tx.oncomplete = () => resolve(request ? request.result : undefined);
    tx.onerror = () => reject(tx.error || new Error('Local library operation failed'));
    tx.onabort = () => reject(tx.error || new Error('Local library operation was cancelled'));
  });
}

export const getClip = (id: string) => transaction<Clip | undefined>('readonly', store => store.get(id)).then(clip => clip ?? null);

export async function allClips(): Promise<Clip[]> {
  const rows = await transaction<Clip[]>('readonly', store => store.getAll());
  return (rows || []).sort((a, b) => b.createdAt - a.createdAt);
}

export const putClip = (clip: Clip) => transaction('readwrite', store => { store.put(clip); });
export const deleteClip = (id: string) => transaction('readwrite', store => { store.delete(id); });
export const deleteClips = (ids: readonly string[]) => transaction('readwrite', store => { ids.forEach(id => store.delete(id)); });

export const makeId = () => globalThis.crypto?.randomUUID?.() || `clip-${Date.now()}-${Math.random().toString(16).slice(2)}`;

export function notifyLibraryChanged() {
  window.dispatchEvent(new CustomEvent(LIBRARY_CHANGED));
}
