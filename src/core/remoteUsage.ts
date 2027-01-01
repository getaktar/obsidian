import { findRemoteLinks, type LinkMatcher } from './links.ts';

export interface RemoteFileUsage {
  destinationId: string;
  key: string;
  url: string;
  /** Paths of the notes that link it. */
  notes: Set<string>;
  embedded: boolean;
}

export const usageId = (destinationId: string, key: string) => `${destinationId}/${key}`;

/** What's needed of a note: Obsidian's TFile has it. */
export interface NoteFile {
  path: string;
  stat: { mtime: number; size: number };
}

interface NoteLinks {
  mtime: number;
  size: number;
  links: { destinationId: string; key: string; url: string; embed: boolean }[];
}

/**
 * Remembers what each note links to, so after an edit only that note is
 * read again. The answer is put together from all notes every time, in the
 * vault's order, so it's the same as reading them all.
 */
export class NoteLinkCache {
  private notes = new Map<string, NoteLinks>();

  /** Forgets one note, or all of them. */
  forget(path?: string): void {
    if (path === undefined) this.notes = new Map();
    else this.notes.delete(path);
  }

  async usage<N extends NoteFile>(files: N[], matchers: LinkMatcher[], read: (note: N) => Promise<string>): Promise<Map<string, RemoteFileUsage>> {
    const usage = new Map<string, RemoteFileUsage>();
    if (matchers.length === 0) return usage;
    // Forgetting everything while this runs starts a new map; this one stays with the old matchers.
    const before = this.notes;
    const current = new Map<string, NoteLinks>();
    for (const note of files) {
      const { path } = note;
      let known = before.get(path);
      if (!known || known.mtime !== note.stat.mtime || known.size !== note.stat.size) {
        // Taken before reading: a change while it's read doesn't match, and it's read again next time.
        const { mtime, size } = note.stat;
        const links = findRemoteLinks(await read(note), matchers, { includeCode: true });
        known = { mtime, size, links: links.map(({ destinationId, key, url, embed }) => ({ destinationId, key, url, embed })) };
        before.set(path, known);
      }
      current.set(path, known);
    }
    // Notes that were deleted or renamed aren't kept.
    for (const path of before.keys()) if (!current.has(path)) before.delete(path);
    for (const [path, { links }] of current) {
      for (const link of links) {
        const id = usageId(link.destinationId, link.key);
        const entry = usage.get(id) ?? { destinationId: link.destinationId, key: link.key, url: link.url, notes: new Set<string>(), embedded: false };
        entry.notes.add(path);
        entry.embedded ||= link.embed;
        usage.set(id, entry);
      }
    }
    return usage;
  }
}
