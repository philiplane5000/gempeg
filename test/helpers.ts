import { readFile } from 'node:fs/promises';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PassThrough } from 'node:stream';
import sharp, { type Sharp } from 'sharp';

export const KEY = {
  enter: '\r',
  tab: '\t',
  backspace: '\x7f',
  up: '\x1b[A',
  down: '\x1b[B',
  ctrlC: '\x03',
} as const;

/**
 * A local HTTP server for download tests. Paths:
 * - `/dam/photo.jpg` and `/dam/caf%C3%A9%20photo.png`: a JPEG sent as `image/jpeg;charset=ISO-8859-1`, like www.gia.edu
 * - `/old/photo.jpg`: 301 to `/dam/photo.jpg`
 * - `/octet.jpg`: the JPEG as `application/octet-stream`
 * - `/page.html`: an HTML page
 * - `/declared-huge.jpg`: announces 200 MiB in `content-length`
 * - `/stream-big.jpg`: streams about 4 MiB with no `content-length`
 * - `/slow.jpg`: never answers
 * - anything in `routes`, such as fixture pages and images for audits
 * - anything else: 404
 */
export async function startImageServer(routes: Record<string, { type: string; body: Buffer | string }> = {}) {
  const jpeg = await noise(64, 48).jpeg().toBuffer();
  const requests: { path: string; headers: IncomingHttpHeaders }[] = [];
  const server = createServer((request, response) => {
    const path = request.url ?? '/';
    requests.push({ path, headers: request.headers });
    const route = routes[path];
    if (route !== undefined) {
      response.writeHead(200, { 'content-type': route.type }).end(route.body);
      return;
    }
    switch (path) {
      case '/dam/photo.jpg':
      case '/dam/caf%C3%A9%20photo.png':
        response.writeHead(200, { 'content-type': 'image/jpeg;charset=ISO-8859-1' }).end(jpeg);
        return;
      case '/old/photo.jpg':
        response.writeHead(301, { location: '/dam/photo.jpg' }).end();
        return;
      case '/octet.jpg':
        response.writeHead(200, { 'content-type': 'application/octet-stream' }).end(jpeg);
        return;
      case '/page.html':
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<!doctype html><title>Hi</title>');
        return;
      case '/declared-huge.jpg':
        // Sends the headers and a few bytes, then waits: the client should give up on the headers alone.
        response.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': String(200 * 1024 * 1024) });
        response.write(jpeg.subarray(0, 10));
        return;
      case '/stream-big.jpg': {
        response.writeHead(200, { 'content-type': 'image/jpeg' });
        const chunk = Buffer.alloc(64 * 1024);
        let sent = 0;
        const timer = setInterval(() => {
          if (sent >= 4 * 1024 * 1024 || response.destroyed) {
            clearInterval(timer);
            response.end();
            return;
          }
          response.write(chunk);
          sent += chunk.length;
        }, 1);
        request.on('close', () => clearInterval(timer));
        return;
      }
      case '/slow.jpg':
        return;
      default:
        response.writeHead(404, { 'content-type': 'text/plain' }).end('Not Found');
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/**
 * A fake terminal for the Clack prompts. `answer()` waits for a question to appear on screen
 * (after the previous one), then types the keys.
 */
export function fakeTerminal() {
  const input = new PassThrough();
  const output = Object.assign(new PassThrough(), { columns: 120, rows: 40 });
  let raw = '';
  let consumed = 0;
  output.on('data', (chunk: Buffer) => {
    raw += chunk.toString();
  });
  // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping ANSI escape codes
  const screen = () => raw.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');

  async function answer(question: string, ...keys: string[]): Promise<void> {
    const deadline = Date.now() + 5000;
    for (;;) {
      const at = screen().indexOf(question, consumed);
      if (at !== -1) {
        consumed = at + question.length;
        break;
      }
      if (Date.now() > deadline) {
        throw new Error(`Timed out waiting for "${question}". Screen so far:\n${screen().slice(-2000)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await new Promise((resolve) => setTimeout(resolve, 30)); // let the prompt start listening
    for (const key of keys) input.write(key);
  }

  return { terminal: { input, output }, answer, screen };
}

type Colour = string | { r: number; g: number; b: number; alpha?: number };

/** A solid-colour image. Use 4 channels and an `alpha` below 1 for transparency. */
export function solid(width: number, height: number, background: Colour, channels: 3 | 4 = 3): Sharp {
  return sharp({ create: { width, height, channels, background } });
}

/** A 3-frame animated GIF, 200×100, red, blue then green, shown for 100, 200 and 300 ms. */
export async function animatedGif(): Promise<Buffer> {
  const frames = await Promise.all(['red', 'blue', 'green'].map((colour) => solid(200, 100, colour).png().toBuffer()));
  return sharp(frames, { join: { animated: true } })
    .gif({ delay: [100, 200, 300], loop: 0 })
    .toBuffer();
}

/**
 * Metadata of an image file. Reads through a buffer because libvips caches file loads by path,
 * which would return stale results for a file the CLI has just replaced.
 */
export async function metadataOf(path: string) {
  return sharp(await readFile(path)).metadata();
}

/** Deterministic photo-like noise, so encoders have real detail to work on. */
export function noise(width: number, height: number): Sharp {
  const pixels = Buffer.alloc(width * height * 3);
  let seed = 42;
  for (let i = 0; i < pixels.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    pixels[i] = seed >>> 24;
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } });
}

/** One-pixel black and white stripes: tiny as a palette PNG, expensive for any lossy encoder. */
export function stripes(width: number, height: number): Sharp {
  const pixels = Buffer.alloc(width * height);
  for (let i = 0; i < pixels.length; i++) pixels[i] = (i % width) % 2 === 0 ? 0 : 255;
  return sharp(pixels, { raw: { width, height, channels: 1 } });
}

/** RGB(A) values of one pixel from raw decoded data. */
export function pixelAt(data: Buffer, info: { width: number; channels: number }, x: number, y: number): number[] {
  const start = (y * info.width + x) * info.channels;
  return [...data.subarray(start, start + info.channels)];
}
