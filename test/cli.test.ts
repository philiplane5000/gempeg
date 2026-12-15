import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { metadataOf, noise, startImageServer } from './helpers.ts';

const execFileAsync = promisify(execFile);
const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as {
  version: string;
};

/** Runs the CLI from source, the way `pnpm dev` does. */
function gempeg(...args: string[]) {
  return execFileAsync(process.execPath, [cli, ...args]);
}

describe('gempeg CLI', () => {
  let dir: string;
  let photo: string;
  let out: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'gempeg-test-'));
    photo = join(dir, 'photo.jpg');
    out = join(dir, 'optimized');
    await noise(2400, 1600).jpeg({ quality: 92 }).toFile(photo);
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('prints the package version with --version', async () => {
    const { stdout } = await gempeg('--version');
    expect(stdout.trim()).toBe(version);
  });

  it('prints usage and the presets with --help', async () => {
    const { stdout } = await gempeg('--help');
    expect(stdout).toContain('Usage: gempeg');
    expect(stdout).toContain('--preset');
    expect(stdout).toMatch(/hero-mobile\s+960 px/);
  });

  // Tests run the CLI without a terminal, so it must never prompt: no image is an error.
  it('explains and exits 1 when no image is given without a terminal', async () => {
    for (const args of [[], ['--yes']]) {
      await expect(gempeg(...args)).rejects.toMatchObject({
        code: 1,
        stderr: expect.stringContaining('No image given'),
      });
    }
  });

  it('converts with the defaults and no prompts when --yes is given', async () => {
    const { stdout } = await gempeg(photo, '--out', out, '--yes');
    expect(stdout).toContain('2400×1600 → 1920×1280');
  });

  it('keeps metadata with --keep-metadata', async () => {
    const tagged = join(dir, 'tagged.jpg');
    await noise(300, 200)
      .jpeg()
      .withExif({ IFD0: { Copyright: 'GEMpeg test' } })
      .toFile(tagged);
    await gempeg(tagged, '--out', out, '--keep-metadata');
    expect((await metadataOf(join(out, 'tagged.webp'))).exif).toBeDefined();
  });

  it('writes <name>.webp at the hero width and reports the saving', async () => {
    const { stdout } = await gempeg(photo, '--out', out);

    expect(await metadataOf(join(out, 'photo.webp'))).toMatchObject({
      format: 'webp',
      width: 1920,
      height: 1280,
    });
    expect(stdout).toContain(join(out, 'photo.webp'));
    expect(stdout).toContain('2400×1600 → 1920×1280');
    expect(stdout).toMatch(/\(\d+% smaller\)/);
  });

  it('applies --preset, and --width takes precedence over it', async () => {
    await gempeg(photo, '--out', out, '--preset', 'card');
    expect((await metadataOf(join(out, 'photo.webp'))).width).toBe(640);

    await gempeg(photo, '--out', out, '--preset', 'card', '--width', '300', '--overwrite');
    expect((await metadataOf(join(out, 'photo.webp'))).width).toBe(300);
  });

  it('refuses to replace an existing file unless --overwrite is given', async () => {
    await gempeg(photo, '--out', out, '--preset', 'card');

    await expect(gempeg(photo, '--out', out, '--preset', 'card')).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('Use --overwrite'),
    });
    await expect(gempeg(photo, '--out', out, '--preset', 'card', '--overwrite')).resolves.toBeDefined();
  });

  it('rejects an out-of-range --quality', async () => {
    await expect(gempeg(photo, '--out', out, '--quality', '0')).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('--quality must be a whole number from 1 to 100'),
    });
  });

  it('explains a missing file and a file that is not an image', async () => {
    await expect(gempeg(join(dir, 'nope.jpg'), '--out', out)).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('No such file'),
    });

    const notes = join(dir, 'notes.txt');
    await writeFile(notes, 'not an image');
    await expect(gempeg(notes, '--out', out)).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('not a supported image'),
    });
  });
});

describe('gempeg CLI with URLs', () => {
  let server: Awaited<ReturnType<typeof startImageServer>>;
  let dir: string;
  let out: string;

  beforeAll(async () => {
    server = await startImageServer();
    dir = await mkdtemp(join(tmpdir(), 'gempeg-url-test-'));
    out = join(dir, 'optimized');
  });

  afterAll(async () => {
    await server.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('downloads and converts an image from a URL', async () => {
    const url = `${server.base}/dam/photo.jpg`;
    const { stdout } = await gempeg(url, '--out', out, '--yes');

    expect(stdout).toContain(`${url} → ${join(out, 'photo.webp')}`);
    expect((await metadataOf(join(out, 'photo.webp'))).format).toBe('webp');
  });

  it('explains a URL that is not an image', async () => {
    await expect(gempeg(`${server.base}/page.html`, '--out', out)).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('not an image: the server sent text/html'),
    });
  });
});
