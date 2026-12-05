import { exactLinkMatcher, type LinkMatcher } from './links.ts';

/**
 * Files a custom uploader took through the Aktar app. Its server names the
 * file and gives back a link with nothing in it to recognize, so the plugin
 * remembers each link it put in a note, to know it again: to bring the
 * file back into the vault, or delete it through the app. Kept in the
 * plugin's data, never sent anywhere.
 */
export interface UploadedLink {
  url: string;
  destinationId: string;
  /** The upload's ID in the Aktar app, which deletes it. */
  uploadId: string;
  /** The file's name, for bringing it back into the vault. */
  name: string;
  size?: number;
  /** False when the server gave no deletion link; missing means it can be deleted. */
  deletable?: boolean;
}

/** The newest ones are kept, so the data stays small. */
export const MAX_UPLOADED_LINKS = 2000;

/** The app's answer to an upload, as far as it's needed here. */
export interface UploadReply {
  id: string;
  filename?: string;
  url: string;
  size?: number;
  deletable?: boolean;
}

/**
 * What stands for the file where the rest of the plugin wants a key: the
 * upload's ID, then its name, so the name is what `objectName` gives.
 */
export function uploadedLinkKey(link: Pick<UploadedLink, 'uploadId' | 'name'>): string {
  return `${link.uploadId}/${link.name}`;
}

function nameFrom(filename: string | undefined, url: string): string {
  let name = filename?.trim() ?? '';
  if (!name) {
    try {
      name = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '');
    } catch {
      name = '';
    }
  }
  return name.replace(/[\\/]/g, '-') || 'file';
}

export function uploadedLink(reply: UploadReply, destinationId: string): UploadedLink {
  const link: UploadedLink = { url: reply.url, destinationId, uploadId: reply.id, name: nameFrom(reply.filename, reply.url) };
  if (typeof reply.size === 'number') link.size = reply.size;
  if (reply.deletable === false) link.deletable = false;
  return link;
}

/** Adds the link as the newest (replacing one with the same URL), dropping the oldest past the limit. */
export function rememberUploadedLink(links: UploadedLink[], link: UploadedLink, limit = MAX_UPLOADED_LINKS): UploadedLink[] {
  return [...links.filter((l) => l.url !== link.url), link].slice(-limit);
}

export function findUploadedLink(links: UploadedLink[], destinationId: string, key: string): UploadedLink | null {
  return links.find((l) => l.destinationId === destinationId && uploadedLinkKey(l) === key) ?? null;
}

export function forgetUploadedLink(links: UploadedLink[], link: UploadedLink): UploadedLink[] {
  return links.filter((l) => !(l.destinationId === link.destinationId && l.uploadId === link.uploadId && l.url === link.url));
}

/** Deleting goes through the app: only for an upload the server can delete, while the app has the destination. */
export function canDeleteUploaded(link: UploadedLink | null, appHasDestination: boolean): link is UploadedLink {
  return link !== null && link.deletable !== false && appHasDestination;
}

/** One matcher per destination, for the links remembered for it. */
export function uploadedLinkMatchers(links: UploadedLink[], destinationIds: string[]): LinkMatcher[] {
  return destinationIds.flatMap((id) => {
    const mine = links.filter((l) => l.destinationId === id);
    return mine.length === 0 ? [] : [exactLinkMatcher(id, mine.map((l) => ({ url: l.url, key: uploadedLinkKey(l) })))];
  });
}

/** What an older or hand-edited data.json holds, without what doesn't fit. */
export function normalizeUploadedLinks(raw: unknown): UploadedLink[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (l): l is UploadedLink =>
        typeof l?.url === 'string' &&
        /^https?:\/\//i.test(l.url) &&
        typeof l.destinationId === 'string' &&
        typeof l.uploadId === 'string' &&
        l.uploadId !== '' &&
        typeof l.name === 'string' &&
        l.name !== '',
    )
    .map((l) => {
      const link: UploadedLink = { url: l.url, destinationId: l.destinationId, uploadId: l.uploadId, name: l.name.replace(/[\\/]/g, '-') };
      if (typeof l.size === 'number') link.size = l.size;
      if (l.deletable === false) link.deletable = false;
      return link;
    })
    .slice(-MAX_UPLOADED_LINKS);
}
