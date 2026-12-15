import { readFile } from 'node:fs/promises';
import sharp, { type Sharp } from 'sharp';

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
