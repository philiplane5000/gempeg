import { readFile } from 'node:fs/promises';
import { PassThrough } from 'node:stream';
import sharp, { type Sharp } from 'sharp';

export const KEY = { enter: '\r', tab: '\t', up: '\x1b[A', down: '\x1b[B', ctrlC: '\x03' } as const;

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
