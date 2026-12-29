import { CacheIndex, type CacheRecord } from './cacheIndex.ts';

/**
 * Files from the bucket kept on this device, so notes open with their
 * images without a connection, and faster with one. The files are in one
 * IndexedDB database, their sizes and last uses in a small one next to it:
 * reading those from the files' own database would mean going through every
 * file. Least recently used goes first once the limit is reached.
 */

interface Entry extends CacheRecord {
  blob: Blob;
}

const FILES = 'files';
const RECORDS = 'records';

function promised<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

/** One database with one store, opened when it's first needed. */
class Store {
  private readonly name: string;
  private readonly storeName: string;
  private db: Promise<IDBDatabase> | null = null;

  constructor(name: string, storeName: string) {
    this.name = name;
    this.storeName = storeName;
  }

  private open(): Promise<IDBDatabase> {
    if (!this.db) {
      this.db = new Promise((resolve, reject) => {
        const request = indexedDB.open(this.name, 1);
        request.onupgradeneeded = () => request.result.createObjectStore(this.storeName, { keyPath: 'id' });
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
      });
      this.db.catch(() => (this.db = null));
    }
    return this.db;
  }

  async in(mode: IDBTransactionMode): Promise<IDBObjectStore> {
    return (await this.open()).transaction(this.storeName, mode).objectStore(this.storeName);
  }
}

export class MediaCache {
  private readonly files: Store;
  private readonly records: Store;
  private loading: Promise<CacheIndex> | null = null;

  constructor(vaultName: string) {
    this.files = new Store(`aktar-cache-${vaultName}`, FILES);
    this.records = new Store(`aktar-cache-sizes-${vaultName}`, RECORDS);
  }

  private index(): Promise<CacheIndex> {
    if (!this.loading) {
      this.loading = this.load();
      this.loading.catch(() => (this.loading = null));
    }
    return this.loading;
  }

  /**
   * The files are what counts: a record without its file is dropped, and a
   * file without a record (kept by an earlier version, or cut off between
   * the two writes) gets one.
   */
  private async load(): Promise<CacheIndex> {
    const [keys, records] = await Promise.all([
      this.files.in('readonly').then((store) => promised(store.getAllKeys())) as Promise<string[]>,
      this.records.in('readonly').then((store) => promised(store.getAll())) as Promise<CacheRecord[]>,
    ]);
    const kept = new Set(keys);
    const index = new CacheIndex(records.filter((record) => kept.has(record.id)));
    const known = new Set(records.map((record) => record.id));
    const missing = keys.filter((id) => !known.has(id));
    const gone = records.filter((record) => !kept.has(record.id));
    if (missing.length === 0 && gone.length === 0) return index;

    const files = await this.files.in('readonly');
    const entries = (await Promise.all(missing.map((id) => promised(files.get(id))))) as (Entry | undefined)[];
    const store = await this.records.in('readwrite');
    for (const record of gone) store.delete(record.id);
    for (const entry of entries) {
      if (!entry) continue;
      const record: CacheRecord = { id: entry.id, size: entry.size, usedAt: entry.usedAt };
      index.set(record);
      store.put(record);
    }
    return index;
  }

  async get(id: string): Promise<Blob | null> {
    try {
      const entry = (await promised((await this.files.in('readonly')).get(id))) as Entry | undefined;
      if (!entry) return null;
      // The picture doesn't wait for this.
      void this.touch(id).catch(() => undefined);
      return entry.blob;
    } catch {
      return null;
    }
  }

  private async touch(id: string): Promise<void> {
    const record = (await this.index()).touched(id, Date.now());
    if (record) (await this.records.in('readwrite')).put(record);
  }

  async put(id: string, blob: Blob, limitBytes: number): Promise<void> {
    if (blob.size > limitBytes / 4) return;
    try {
      const index = await this.index();
      const record: CacheRecord = { id, size: blob.size, usedAt: Date.now() };
      await promised((await this.files.in('readwrite')).put({ ...record, blob } satisfies Entry));
      index.set(record);
      await promised((await this.records.in('readwrite')).put(record));
      await this.remove(index, index.excess(limitBytes));
    } catch {
      // A full disk or a private window: the file just isn't kept.
    }
  }

  private async remove(index: CacheIndex, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    // Before anything is awaited, so a put at the same time doesn't pick the same ones.
    for (const id of ids) index.remove(id);
    const files = await this.files.in('readwrite');
    for (const id of ids) files.delete(id);
    const records = await this.records.in('readwrite');
    for (const id of ids) records.delete(id);
  }

  async usage(): Promise<{ bytes: number; count: number }> {
    try {
      const index = await this.index();
      return { bytes: index.bytes, count: index.count };
    } catch {
      return { bytes: 0, count: 0 };
    }
  }

  async delete(id: string): Promise<void> {
    try {
      await this.remove(await this.index(), [id]);
    } catch {
      // Nothing to delete.
    }
  }

  async clear(): Promise<void> {
    try {
      const index = await this.index();
      await promised((await this.files.in('readwrite')).clear());
      await promised((await this.records.in('readwrite')).clear());
      index.clear();
    } catch {
      // Nothing kept.
    }
  }
}
