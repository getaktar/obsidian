import { deletingPathExtension } from './contentType.ts';
import { generateObjectKey, type KeyOptions } from './objectKey.ts';

/** Files of one paste, drop or selection on their way at the same time. */
export const FILES_AT_ONCE = 3;

/**
 * Runs `work` for every item, up to `limit` at once, started in the items'
 * order. Once `stopped` says so, or one has failed, nothing new is started;
 * what already runs is finished, then the first failure is thrown.
 */
export async function runLimited<T>(items: readonly T[], limit: number, work: (item: T, index: number) => Promise<void>, stopped: () => boolean = () => false): Promise<void> {
  const failures: unknown[] = [];
  let next = 0;
  const runner = async () => {
    while (next < items.length && failures.length === 0 && !stopped()) {
      const index = next++;
      try {
        await work(items[index], index);
      } catch (error) {
        failures.push(error);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runner));
  if (failures.length > 0) throw failures[0];
}

/** Templates whose keys differ for every file, or only match for the same bytes. */
const UNIQUE = ['{short}', '{uuid}', '{random}', '{sha256}'];

const withoutCopyNumber = (stem: string): string => {
  let name = stem;
  while (/ \d+$/.test(name)) name = name.replace(/ \d+$/, '');
  return name;
};

/**
 * Files that may want the same key, or null for one that can't. A free name
 * ("a 2.png") is looked for in the bucket, which doesn't know about a file
 * still on its way, so files of one group go up one after another.
 */
export function keyGroup(template: string, filename: string, options: KeyOptions): string | null {
  if (UNIQUE.some((token) => template.includes(token))) return null;
  const key = generateObjectKey(template, filename, options);
  const slash = key.lastIndexOf('/') + 1;
  // Without the extension: a photo may be converted to another format.
  return key.slice(0, slash) + withoutCopyNumber(deletingPathExtension(key.slice(slash)));
}

/** The same for uploads through the Aktar app, which names the files itself. */
export function nameGroup(filename: string): string {
  return withoutCopyNumber(deletingPathExtension(filename).normalize('NFC').toLowerCase());
}

/** Work that shares a group waits for its turn, in the order it was asked for. */
export class Turns {
  private readonly last = new Map<string, Promise<void>>();

  take<T>(groups: string[], work: () => Promise<T>): Promise<T> {
    const before = groups.map((group) => this.last.get(group)).filter((turn) => turn !== undefined);
    const result = before.length > 0 ? Promise.all(before).then(work) : work();
    const turn = result.then(
      () => undefined,
      () => undefined,
    );
    for (const group of groups) this.last.set(group, turn);
    void turn.then(() => {
      for (const group of groups) if (this.last.get(group) === turn) this.last.delete(group);
    });
    return result;
  }
}
