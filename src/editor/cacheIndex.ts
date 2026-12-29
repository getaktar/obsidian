/** What the cache knows about its files without opening them. */
export interface CacheRecord {
  id: string;
  size: number;
  usedAt: number;
}

/** A file's last use is only written down again after this long: showing a note isn't worth a write per picture. */
const TOUCH_AFTER_MS = 24 * 3600 * 1000;

/** Sizes, last uses and the running total, so nothing has to add them up again. */
export class CacheIndex {
  private readonly records = new Map<string, CacheRecord>();
  private total = 0;

  constructor(records: Iterable<CacheRecord> = []) {
    for (const record of records) this.set(record);
  }

  get bytes(): number {
    return this.total;
  }

  get count(): number {
    return this.records.size;
  }

  set(record: CacheRecord): void {
    this.remove(record.id);
    this.records.set(record.id, record);
    this.total += record.size;
  }

  remove(id: string): void {
    this.total -= this.records.get(id)?.size ?? 0;
    this.records.delete(id);
  }

  clear(): void {
    this.records.clear();
    this.total = 0;
  }

  /** The record to write down when `id` was used `now`, or null when the last one is recent enough. */
  touched(id: string, now: number): CacheRecord | null {
    const record = this.records.get(id);
    if (!record || now - record.usedAt < TOUCH_AFTER_MS) return null;
    record.usedAt = now;
    return { ...record };
  }

  /** What has to go to get down to `limitBytes`, least recently used first. */
  excess(limitBytes: number): string[] {
    const ids: string[] = [];
    let total = this.total;
    if (total <= limitBytes) return ids;
    for (const record of [...this.records.values()].sort((a, b) => a.usedAt - b.usedAt)) {
      if (total <= limitBytes) break;
      ids.push(record.id);
      total -= record.size;
    }
    return ids;
  }
}
