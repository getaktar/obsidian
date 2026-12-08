import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

import { DESTINATION_KINDS, type DestinationKind } from '../core/types.ts';

/**
 * The Aktar app's local API on this computer (Mac 0.18.0 / Windows 0.11.0
 * and later), the same one the CLI and the Raycast extension use. Aktar
 * keeps the storage keys; this only sends files to it on 127.0.0.1.
 *
 * Requests go through Node's `http`, which Obsidian has on desktop only:
 * the local API turns away anything that looks like a web page (an Origin
 * header), and a browser request always has one.
 */

export const DEFAULT_PORT = 47913;
const HELLO_PREFIX = 'aktar-hello-v1:';
const REQUEST_TIMEOUT_MS = 30_000;

export interface AppConnection {
  port: number;
  token: string;
}

export interface AppStatus {
  app: string;
  version: string;
  apiVersion: number;
  defaultDestinationId: string | null;
}

export interface AppDestination {
  id: string;
  name: string;
  /**
   * "s3", "webdav", "sftp", "http" (a custom uploader), and from Mac 0.28.0
   * / desktop 0.22.0 "ftp", "scp", "github", "immich", "pcloud" and "local"
   * (a folder); older apps leave it out, which means S3.
   */
  kind?: string;
  /** The preset: "nextcloud" for a WebDAV kind, "ftps" for an FTP one... */
  provider: string;
  providerName: string;
  bucket: string;
  publicBaseURL: string;
  isDefault: boolean;
  /** A custom uploader set up from the app's list ("imgur"); null otherwise. */
  uploadProvider?: string | null;
  /** What it can do (Mac 0.28.0 / desktop 0.22.0); see `normalizeAppCapabilities`. */
  capabilities?: unknown;
}

/** The destination's kind; an unknown one is taken as the most limited, a custom uploader. */
export function appDestinationKind(destination: Pick<AppDestination, 'kind'>): DestinationKind {
  const kind = destination.kind ?? 's3';
  return (DESTINATION_KINDS as readonly string[]).includes(kind) ? (kind as DestinationKind) : 'http';
}

/** The preset or custom uploader's provider that names a destination that isn't S3 better than its kind does. */
export function appDestinationProvider(destination: Pick<AppDestination, 'kind' | 'provider' | 'uploadProvider'>): string | undefined {
  if (appDestinationKind(destination) === 's3') return undefined;
  return destination.uploadProvider || destination.provider || undefined;
}

export interface AppUpload {
  id: string;
  filename: string;
  objectKey: string;
  url: string;
  destinationId: string;
  size: number;
  /** Can be deleted through the app; missing (older apps) means yes. */
  deletable?: boolean;
}

export interface AppListing {
  prefix: string;
  folders: { prefix: string; name: string }[];
  objects: { key: string; name: string; size: number; lastModified?: string | null; url?: string | null }[];
  nextContinuationToken?: string | null;
}

export type AppErrorKind = 'notRunning' | 'unauthorized' | 'unverified' | 'failed';

export class AppError extends Error {
  readonly kind: AppErrorKind;
  readonly status?: number;

  constructor(kind: AppErrorKind, message: string, status?: number) {
    super(message);
    this.name = 'AppError';
    this.kind = kind;
    this.status = status;
  }
}

type NodeHttp = {
  request(
    options: Record<string, unknown>,
    callback: (response: {
      statusCode?: number;
      on(event: 'data', listener: (chunk: Uint8Array) => void): void;
      on(event: 'end', listener: () => void): void;
    }) => void,
  ): {
    on(event: 'error', listener: (error: Error & { code?: string }) => void): void;
    on(event: 'timeout', listener: () => void): void;
    destroy(error?: Error): void;
    end(body?: Uint8Array): void;
  };
};

/** Node's http module, only where Obsidian has Node (desktop). */
export function nodeHttp(): NodeHttp | null {
  const load = typeof window === 'undefined' ? undefined : (window as unknown as { require?: (name: string) => unknown }).require;
  try {
    return (load?.('http') as NodeHttp | undefined) ?? null;
  } catch {
    return null;
  }
}

/**
 * The id the app knows a token by: the first 16 lowercase hex characters of
 * SHA-256 over the token's UTF-8 bytes. Sent as `client=` in /v1/hello, so an
 * app with a token per client proves itself with this one; older apps
 * ignore it and answer with their only token.
 */
export function tokenId(token: string): string {
  return bytesToHex(sha256(utf8ToBytes(token))).slice(0, 16);
}

/** The proof the app has to give: HMAC-SHA256 of the nonce, keyed with the token. */
export function helloProof(token: string, nonce: string): string {
  return bytesToHex(hmac(sha256, utf8ToBytes(token), utf8ToBytes(`${HELLO_PREFIX}${nonce}`)));
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export class AppClient {
  readonly connection: AppConnection;
  private readonly http: NodeHttp;
  private verified: Promise<void> | null = null;

  constructor(connection: AppConnection, http: NodeHttp) {
    this.connection = connection;
    this.http = http;
  }

  /**
   * The app proves it has the token before the token is sent, so a program
   * squatting the port while Aktar isn't running never gets it, or a file.
   */
  verify(): Promise<void> {
    if (!this.verified) {
      const check = this.hello();
      this.verified = check;
      check.catch(() => {
        if (this.verified === check) this.verified = null;
      });
    }
    return this.verified;
  }

  private async hello(): Promise<void> {
    const nonce = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
    let reply: { app?: unknown; proof?: unknown };
    try {
      reply = await this.request('GET', 'hello', { query: { nonce, client: tokenId(this.connection.token) }, anonymous: true });
    } catch (error) {
      if (error instanceof AppError && error.kind !== 'notRunning' && error.status !== undefined) {
        throw new AppError('unverified', 'This Aktar is too old to connect. Update to Aktar for Mac 0.18.0 or Windows 0.11.0 or later.', error.status);
      }
      throw error;
    }
    const proof = typeof reply.proof === 'string' ? reply.proof.toLowerCase() : '';
    if (reply.app !== 'Aktar' || !/^[0-9a-f]{64}$/.test(proof) || !constantTimeEqual(proof, helloProof(this.connection.token, nonce))) {
      throw new AppError('unverified', `The app on port ${this.connection.port} couldn't prove it's Aktar, so nothing was sent. Connect again from Settings > Aktar.`);
    }
  }

  status(): Promise<AppStatus> {
    return this.request('GET', 'status');
  }

  async destinations(): Promise<AppDestination[]> {
    return (await this.request<{ destinations: AppDestination[] }>('GET', 'destinations')).destinations ?? [];
  }

  /**
   * The file goes exactly into `prefix` under `filename`, or "filename 2"
   * when that's taken. A custom uploader takes no `prefix` (null): its
   * server names the file, and the upload's `url` is the link.
   */
  async upload(destinationId: string, prefix: string | null, filename: string, data: ArrayBuffer): Promise<AppUpload> {
    const reply = await this.request<{ upload: AppUpload }>('POST', 'uploads', {
      query: { destinationId, prefix: prefix === null ? undefined : prefix || '/', filename, short: 0 },
      body: new Uint8Array(data),
      timeoutMs: 0,
    });
    return reply.upload;
  }

  listObjects(destinationId: string, prefix: string, continuationToken?: string | null): Promise<AppListing> {
    return this.request('GET', `destinations/${encodeURIComponent(destinationId)}/objects`, {
      query: { prefix, continuationToken: continuationToken ?? undefined },
    });
  }

  async deleteObject(destinationId: string, key: string): Promise<void> {
    await this.request('DELETE', `destinations/${encodeURIComponent(destinationId)}/objects`, { query: { key } });
  }

  /** Deletes an upload from its history entry: a custom uploader's file through its deletion link. */
  async deleteUpload(uploadId: string): Promise<void> {
    await this.request('DELETE', `uploads/${encodeURIComponent(uploadId)}`);
  }

  async temporaryLink(destinationId: string, key: string, expiresIn: number): Promise<string> {
    const reply = await this.request<{ url: string }>('POST', `destinations/${encodeURIComponent(destinationId)}/links`, {
      json: { key, expiresIn },
    });
    return reply.url;
  }

  private async request<T>(
    method: string,
    route: string,
    options: { query?: Record<string, string | number | undefined>; json?: unknown; body?: Uint8Array; anonymous?: boolean; timeoutMs?: number } = {},
  ): Promise<T> {
    if (!options.anonymous) await this.verify();
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(options.query ?? {})) if (value !== undefined) search.set(key, String(value));
    const query = search.toString();
    const headers: Record<string, string | number> = { Accept: 'application/json' };
    if (!options.anonymous) headers.Authorization = `Bearer ${this.connection.token}`;
    let body: Uint8Array | undefined;
    if (options.json !== undefined) {
      body = utf8ToBytes(JSON.stringify(options.json));
      headers['Content-Type'] = 'application/json';
    } else if (options.body) {
      body = options.body;
      headers['Content-Type'] = 'application/octet-stream';
    }
    if (body || method !== 'GET') headers['Content-Length'] = body?.length ?? 0;

    return new Promise<T>((resolve, reject) => {
      const request = this.http.request(
        {
          host: '127.0.0.1',
          port: this.connection.port,
          method,
          path: `/v1/${route}${query ? `?${query}` : ''}`,
          headers,
          timeout: options.timeoutMs ?? REQUEST_TIMEOUT_MS,
        },
        (response) => {
          const chunks: Uint8Array[] = [];
          response.on('data', (chunk) => chunks.push(chunk));
          response.on('end', () => {
            const total = chunks.reduce((sum, c) => sum + c.length, 0);
            const bytes = new Uint8Array(total);
            let offset = 0;
            for (const chunk of chunks) {
              bytes.set(chunk, offset);
              offset += chunk.length;
            }
            const text = new TextDecoder().decode(bytes);
            let payload: unknown = {};
            try {
              payload = text ? JSON.parse(text) : {};
            } catch {
              payload = {};
            }
            const status = response.statusCode ?? 0;
            if (status >= 200 && status < 300) {
              resolve(payload as T);
              return;
            }
            const message = (payload as { error?: string }).error ?? `Aktar answered HTTP ${status}.`;
            reject(new AppError(status === 401 ? 'unauthorized' : 'failed', message, status));
          });
        },
      );
      request.on('timeout', () => request.destroy(new Error('Aktar took too long to answer.')));
      request.on('error', (error) => {
        if (error.code === 'ECONNREFUSED') reject(new AppError('notRunning', 'Aktar isn’t running, or its local API is off.'));
        else reject(new AppError('failed', error.message));
      });
      request.end(body);
    });
  }
}
