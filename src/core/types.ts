import { t } from './i18n.ts';

export const PROVIDER_PRESETS = [
  'cloudflareR2',
  'amazonS3',
  'minIO',
  'backblazeB2',
  'digitalOceanSpaces',
  'customS3',
] as const;

export type ProviderPreset = (typeof PROVIDER_PRESETS)[number];

export function presetDisplayName(preset: ProviderPreset): string {
  switch (preset) {
    case 'cloudflareR2':
      return 'Cloudflare R2';
    case 'amazonS3':
      return 'Amazon S3';
    case 'minIO':
      return 'MinIO';
    case 'backblazeB2':
      return 'Backblaze B2';
    case 'digitalOceanSpaces':
      return 'DigitalOcean Spaces';
    case 'customS3':
      return t('Other S3-compatible');
  }
}

export function presetDefaultRegion(preset: ProviderPreset): string {
  return preset === 'amazonS3' ? 'us-east-1' : 'auto';
}

/** MinIO deployments commonly run without DNS-based virtual-hosted buckets. */
export function presetDefaultForcePathStyle(preset: ProviderPreset): boolean {
  return preset === 'minIO';
}

export function deriveR2Endpoint(accountID: string): string {
  return `https://${accountID.trim()}.r2.cloudflarestorage.com`;
}

/**
 * Where uploads go. The field names match `DestinationConfig` in the Mac,
 * Windows, iOS and Android apps, so a destination imported from any of them means
 * the same thing here. Only what the plugin uses is kept; the keys live in
 * Obsidian's secret storage, never here (see store/credentials.ts).
 */
export interface DestinationConfig {
  id: string;
  name: string;
  preset: ProviderPreset;
  accountID?: string | null;
  endpoint: string;
  region: string;
  bucket: string;
  publicBaseURL: string;
  /** The destination's own path template, as set in the Aktar app. */
  objectPathTemplate: string;
  forcePathStyle: boolean;
  /** Uploads here are sent with a one-minute cache time. */
  shortCache?: boolean | null;
  /**
   * The bucket isn't readable by the public: links are written as usual
   * and the plugin shows them through short-lived signed URLs.
   */
  private?: boolean;
  /** Came from the Aktar app on a desktop; used through it there. */
  fromApp?: boolean;
  /** What the app's destination is when it isn't S3 (missing means S3). Only from the app. */
  kind?: DestinationKind;
  /** The app's preset, or its custom uploader's provider, when it isn't S3: "nextcloud", "ftps", "imgur"... Only from the app, for the name. */
  appProvider?: string;
  /** What the app says the destination can do (Mac 0.28.0 / desktop 0.22.0); older apps don't, and its kind decides. */
  appCapabilities?: AppCapabilities;
}

/**
 * The kinds of destination the Aktar apps have. The plugin itself only
 * talks to S3. A kind this version doesn't know is taken as "http", the
 * most limited.
 */
export const DESTINATION_KINDS = ['s3', 'webdav', 'sftp', 'http', 'ftp', 'scp', 'github', 'immich', 'pcloud', 'local'] as const;
export type DestinationKind = (typeof DESTINATION_KINDS)[number];

/** What the app's local API says a destination can do (`capabilities` in GET /v1/destinations). */
export interface AppCapabilities {
  keys: boolean;
  list: boolean;
  copy: boolean;
  rename: boolean;
  temporaryLinks: boolean;
  expiryRules: boolean;
  fileRequests: boolean;
  sharePages: boolean;
  /** A file's link is the public base URL + its key. Without it, only the link the upload came back with works. */
  keyLinks: boolean;
  exists: boolean;
  delete: boolean;
}

const ALL: AppCapabilities = {
  keys: true,
  list: true,
  copy: true,
  rename: true,
  temporaryLinks: true,
  expiryRules: true,
  fileRequests: true,
  sharePages: true,
  keyLinks: true,
  exists: true,
  delete: true,
};
const NONE: AppCapabilities = {
  keys: false,
  list: false,
  copy: false,
  rename: false,
  temporaryLinks: false,
  expiryRules: false,
  fileRequests: false,
  sharePages: false,
  keyLinks: false,
  exists: false,
  delete: true,
};
const SERVER: AppCapabilities = { ...ALL, temporaryLinks: false, expiryRules: false, fileRequests: false };

/** What each kind can do when the app doesn't say (apps before Mac 0.28.0 / desktop 0.22.0). */
const KIND_CAPABILITIES: Record<DestinationKind, AppCapabilities> = {
  s3: ALL,
  webdav: SERVER,
  sftp: SERVER,
  ftp: SERVER,
  github: SERVER,
  local: { ...SERVER, keyLinks: false, sharePages: false },
  pcloud: { ...SERVER, keyLinks: false, sharePages: false },
  scp: { ...SERVER, list: false, copy: false, rename: false },
  http: NONE,
  immich: NONE,
};

/** The app's `capabilities` as far as they're there and booleans, over what the kind can do; null when the app sent none. */
export function normalizeAppCapabilities(raw: unknown, kind: DestinationKind): AppCapabilities | null {
  if (!raw || typeof raw !== 'object') return null;
  const result = { ...KIND_CAPABILITIES[kind] };
  for (const key of Object.keys(result) as (keyof AppCapabilities)[]) {
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value === 'boolean') result[key] = value;
  }
  return result;
}

export interface DestinationCapabilities {
  /**
   * Files can be addressed by their key, and a key makes their link:
   * listed, checked, deleted, reused. Not for a custom uploader, where the
   * server names the file and only gives back a link, nor for one whose
   * links aren't the public base URL + the key (pCloud, Nextcloud share
   * links, a folder without a public URL): their links are remembered as
   * they came back.
   */
  keys: boolean;
  /** Its files can be listed: browsing, backups, checking for a file that's already there. Not SCP. */
  list: boolean;
  /** Links that work for a while, even for a private bucket: S3 only. */
  temporaryLinks: boolean;
  /** Its files can be deleted by key (not SCP without commands). */
  delete: boolean;
}

export function capabilitiesOf(destination: Pick<DestinationConfig, 'kind' | 'appCapabilities'>): DestinationCapabilities {
  const app = destination.appCapabilities ?? KIND_CAPABILITIES[destination.kind ?? 's3'] ?? NONE;
  const keys = app.keys && app.keyLinks;
  return { keys, list: keys && app.list, temporaryLinks: app.temporaryLinks, delete: app.delete };
}

/** The destination's kind for people: "Custom Uploader", "WebDAV", "Nextcloud", "FTPS", "Imgur", or its S3 provider. */
export function destinationTypeName(destination: Pick<DestinationConfig, 'kind' | 'preset' | 'appProvider'>): string {
  switch (destination.appProvider) {
    case 'ftps':
      return 'FTPS';
    case 'nextcloud':
      return 'Nextcloud';
    case 'imgur':
      return 'Imgur';
  }
  switch (destination.kind) {
    case 'http':
      return t('Custom Uploader');
    case 'webdav':
      return 'WebDAV';
    case 'sftp':
      return 'SFTP';
    case 'ftp':
      return 'FTP';
    case 'scp':
      return 'SCP';
    case 'github':
      return 'GitHub';
    case 'immich':
      return 'Immich';
    case 'pcloud':
      return 'pCloud';
    case 'local':
      return t('Folder');
    default:
      return presetDisplayName(destination.preset);
  }
}

export interface StorageCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string | null;
}

/** The outcome of opening a link the way someone it's shared with would. */
export type PublicLinkCheck =
  | { kind: 'reachable' }
  | { kind: 'status'; status: number }
  | { kind: 'noResponse' };

export interface ConnectionResult {
  bucketReachable: boolean;
  writable: boolean;
  publicLink: PublicLinkCheck | null;
}

export interface BucketListing {
  prefix: string;
  folders: string[];
  objects: BucketObject[];
  nextContinuationToken: string | null;
}

export interface BucketObject {
  key: string;
  size: number;
  lastModified: number | null;
}

export function objectName(key: string): string {
  const parts = key.replace(/\/$/, '').split('/');
  return parts[parts.length - 1] ?? '';
}

export type StorageErrorKind =
  | { kind: 'invalidCredentials' }
  | { kind: 'bucketNotFound'; bucket: string }
  | { kind: 'accessDenied' }
  | { kind: 'network'; message: string }
  | { kind: 'credentialsMissing'; destination: string }
  | { kind: 'alreadyExists' }
  | { kind: 'noFreeShortKey'; attempts: number }
  | { kind: 'unknown'; message: string };

export class StorageError extends Error {
  readonly detail: StorageErrorKind;

  constructor(detail: StorageErrorKind) {
    super(describeStorageError(detail));
    this.name = 'StorageError';
    this.detail = detail;
  }

  /** Worth trying again later: the network, not the request, failed. */
  get isTransient(): boolean {
    return this.detail.kind === 'network';
  }
}

function describeStorageError(detail: StorageErrorKind): string {
  switch (detail.kind) {
    case 'invalidCredentials':
      return t('Could not authenticate. Check your Access Key ID and Secret Access Key.');
    case 'bucketNotFound':
      return t('Bucket “{0}” could not be found.', detail.bucket);
    case 'accessDenied':
      return t('Connected, but this key cannot upload files.');
    case 'network':
      return t('No connection to the storage provider. {0}', detail.message);
    case 'credentialsMissing':
      return t('The keys for “{0}” aren’t on this device yet.', detail.destination);
    case 'alreadyExists':
      return t('A file with this name is already in the bucket.');
    case 'noFreeShortKey':
      return t('Couldn’t find an unused short name after {0} tries. Nothing was overwritten.', detail.attempts);
    case 'unknown':
      return detail.message;
  }
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
