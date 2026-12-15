import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { describeTargets, fileFormatFor, plannedTargets, writeOutputs } from '../src/output.ts';
import { withDefaults } from '../src/settings.ts';

describe('fileFormatFor', () => {
  it.each([
    ['photo.JPG', 'jpeg'],
    ['shots/photo.jpeg', 'jpeg'],
    ['logo.png', 'png'],
    ['card.webp', 'webp'],
    ['hero.avif', 'avif'],
    ['spinner.gif', 'gif'],
    ['scan.tiff', 'webp'],
    ['logo.svg', 'webp'],
    ['https://example.com/dam/badge.png?v=2', 'png'],
    ['https://example.com/image?id=7', 'webp'],
  ])('original keeps %s as %s', (input, format) => {
    expect(fileFormatFor('original', input)).toBe(format);
  });

  it('uses the chosen format otherwise', () => {
    expect(fileFormatFor('avif', 'photo.png')).toBe('avif');
  });
});

describe('plannedTargets and describeTargets', () => {
  it('plan one file without --srcset', () => {
    const settings = withDefaults({ input: 'photo.jpg', out: 'out' });
    expect(plannedTargets(settings, 'out/photo')).toEqual(['out/photo.webp']);
    expect(describeTargets(settings, 'out/photo')).toBe('out/photo.webp');
  });

  it('plan a file per width, and add a WebP fallback to an AVIF set', () => {
    const settings = withDefaults({ input: 'card.png', format: 'avif', preset: 'card', srcset: true, out: 'out' });
    expect(plannedTargets(settings, 'out/card')).toEqual([
      'out/card-320w.avif',
      'out/card-480w.avif',
      'out/card-640w.avif',
      'out/card-320w.webp',
      'out/card-480w.webp',
      'out/card-640w.webp',
    ]);
    expect(describeTargets(settings, 'out/card')).toBe('out/card-{320,480,640}w.{avif,webp}');
  });

  it('plan one file for the original preset, even with --srcset', () => {
    const settings = withDefaults({ input: 'icon.png', format: 'original', preset: 'original', srcset: true });
    expect(plannedTargets(settings, 'optimized/icon')).toEqual(['optimized/icon.png']);
  });
});

describe('writeOutputs', () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'gempeg-output-'));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("writes none of a set when one file exists, unless it's told to overwrite", async () => {
    const files = ['a-320w.webp', 'a-640w.webp'].map((name) => ({ path: join(dir, name), data: Buffer.from(name) }));
    await writeFile(join(dir, 'a-640w.webp'), 'old');

    await expect(writeOutputs(files, { overwrite: false })).rejects.toThrow('a-640w.webp already exists');
    expect(existsSync(join(dir, 'a-320w.webp'))).toBe(false);

    await writeOutputs(files, { overwrite: true });
    expect(await readFile(join(dir, 'a-640w.webp'), 'utf8')).toBe('a-640w.webp');
  });
});
