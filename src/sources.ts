import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { isErrnoException } from './errors.ts';
import { VERSION } from './version.ts';

export interface Source {
  /** How the input is shown in messages: the path or URL as given. */
  label: string;
  /** Base name for the output file, without extension. */
  name: string;
  data: Buffer;
}

export interface DownloadLimits {
  /** Give up after this many milliseconds, download included. */
  timeoutMs?: number;
  /** Refuse anything larger than this many bytes. */
  maxBytes?: number;
}

export const DOWNLOAD_TIMEOUT_MS = 30_000;
export const MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024;

/** Asks for the original format, so a CDN that negotiates formats doesn't send back its own lossy WebP. */
const ACCEPT = 'image/jpeg,image/png,image/*;q=0.8';
/** Some storage services label every file like this; sharp checks the bytes instead. */
const GENERIC_TYPES = new Set(['application/octet-stream', 'binary/octet-stream']);

/** Extensions treated as images when scanning folders or picking files. */
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif', '.tif', '.tiff', '.svg']);

/** http(s) addresses are downloaded; everything else is a local path. */
export function isUrl(input: string): boolean {
  return /^https?:\/\//i.test(input);
}

/** Whether a file name has an image extension: JPEG, PNG, WebP, AVIF, GIF, TIFF or SVG. */
export function isImagePath(path: string): boolean {
  return IMAGE_EXTENSIONS.has(extname(path).toLowerCase());
}

/** Base name for the output file: `photo` for `shots/photo.jpg` or `https://example.com/dam/photo.jpg?v=2`. */
export function sourceName(input: string): string {
  return isUrl(input) ? nameFromUrl(input) : basename(input, extname(input));
}

/** Lower-case extension of a file name or of a URL's path, such as `.jpg`. Empty when there is none. */
export function sourceExtension(input: string): string {
  if (!isUrl(input)) return extname(input).toLowerCase();
  try {
    return extname(decodeURIComponent(new URL(input).pathname)).toLowerCase();
  } catch {
    return '';
  }
}

/**
 * The last part of the URL's path, decoded, without its extension, and with characters that are
 * unsafe in file names replaced by `-`. Falls back to `image-<hash>` when nothing usable is left.
 */
export function nameFromUrl(url: string): string {
  let last = '';
  try {
    last = new URL(url).pathname.split('/').filter(Boolean).at(-1) ?? '';
    last = decodeURIComponent(last);
  } catch {
    // Undecodable: clean up what we have.
  }
  const name = last
    .replace(/\.[a-z0-9]{1,5}$/i, '')
    .replace(/[^\p{L}\p{N}._()+-]+/gu, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 100);
  return name || `image-${createHash('sha256').update(url).digest('hex').slice(0, 8)}`;
}

/** Reads a local image file, or downloads an http(s) URL. Folders and lists are expanded in batch.ts. */
export async function readSource(input: string, limits: DownloadLimits = {}): Promise<Source> {
  if (isUrl(input)) return download(input, limits);
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(input)) {
    throw new Error(`${input}: only http:// and https:// addresses can be downloaded.`);
  }
  try {
    const data = await readFile(input);
    return { label: input, name: sourceName(input), data };
  } catch (error) {
    if (isErrnoException(error) && error.code === 'ENOENT') throw new Error(`No such file: ${input}`);
    if (isErrnoException(error) && error.code === 'EISDIR') {
      throw new Error(`${input} is a folder; pass an image file.`);
    }
    throw error;
  }
}

export interface Page {
  /** Where the page ended up after redirects; relative image URLs resolve against it. */
  url: string;
  html: string;
}

/** Downloads an HTML page for `gempeg audit --static`, with the same timeout and size cap as images. */
export async function fetchPage(
  url: string,
  { timeoutMs = DOWNLOAD_TIMEOUT_MS, maxBytes = MAX_DOWNLOAD_BYTES }: DownloadLimits = {},
): Promise<Page> {
  if (!isUrl(url)) throw new Error(`${url}: only http:// and https:// pages can be audited.`);
  try {
    const response = await fetch(url, {
      headers: { accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1', 'user-agent': `gempeg/${VERSION}` },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`the server answered ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`);
    }
    const type = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
    if (type !== 'text/html' && type !== 'application/xhtml+xml') {
      await response.body?.cancel().catch(() => {});
      throw new Error(`not a web page: the server sent ${type || 'no content type'}`);
    }
    const html = await response.text();
    if (html.length > maxBytes) throw new Error(`larger than ${Math.round(maxBytes / 1024 / 1024)} MiB`);
    return { url: response.url || url, html };
  } catch (error) {
    throw new Error(`${url}: ${describeDownloadError(error, timeoutMs)}`);
  }
}

async function download(
  url: string,
  { timeoutMs = DOWNLOAD_TIMEOUT_MS, maxBytes = MAX_DOWNLOAD_BYTES }: DownloadLimits,
): Promise<Source> {
  const tooLarge = `larger than ${Math.round(maxBytes / 1024 / 1024)} MiB, so it wasn't downloaded`;
  try {
    const response = await fetch(url, {
      headers: { accept: ACCEPT, 'user-agent': `gempeg/${VERSION}` },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const refuse = async (reason: string) => {
      await response.body?.cancel().catch(() => {});
      return new Error(reason);
    };

    if (!response.ok) {
      throw await refuse(
        `the server answered ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`,
      );
    }
    // e.g. "image/jpeg;charset=ISO-8859-1", as www.gia.edu sends it
    const type = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
    if (!type.startsWith('image/') && !GENERIC_TYPES.has(type)) {
      throw await refuse(`not an image: the server sent ${type || 'no content type'}`);
    }
    if (Number(response.headers.get('content-length')) > maxBytes) throw await refuse(tooLarge);

    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body ?? []) {
      size += chunk.byteLength;
      if (size > maxBytes) throw new Error(tooLarge); // leaving the loop cancels the download
      chunks.push(chunk);
    }
    return { label: url, name: nameFromUrl(url), data: Buffer.concat(chunks) };
  } catch (error) {
    throw new Error(`${url}: ${describeDownloadError(error, timeoutMs)}`);
  }
}

function describeDownloadError(error: unknown, timeoutMs: number): string {
  if (!(error instanceof Error)) return String(error);
  if (error.name === 'TimeoutError') return `timed out after ${timeoutMs / 1000} s`;
  // fetch() reports network failures as TypeError("fetch failed") with the reason as `cause`.
  if (error.name === 'TypeError' && error.cause instanceof Error) {
    const code = isErrnoException(error.cause) ? error.cause.code : undefined;
    return code ? `could not connect (${code})` : `could not connect: ${error.cause.message}`;
  }
  return error.message;
}
