import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
    expect(stdout).toMatch(/hero-mobile\s+960 px\s+640, 960/);
    expect(stdout).toMatch(/original\s+JPEG stays JPEG/);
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

  it('converts several files and a folder as a batch, mirroring sub-folders', async () => {
    const gallery = join(dir, 'gallery');
    await mkdir(join(gallery, 'sub'), { recursive: true });
    await noise(300, 200).jpeg().toFile(join(gallery, 'a.jpg'));
    await noise(300, 200)
      .png()
      .toFile(join(gallery, 'sub', 'b.png'));

    const { stdout } = await gempeg(photo, gallery, '--out', out, '--preset', 'card');
    for (const file of ['photo.webp', 'a.webp', join('sub', 'b.webp')]) {
      expect((await metadataOf(join(out, file))).format).toBe('webp');
    }
    expect(stdout).toMatch(/3 images: 3 converted\. .+ \(\d+% smaller\)/);
  });

  it('writes the 320, 480 and 640 versions with --srcset and prints the snippet', async () => {
    const card = join(dir, 'card.png');
    await noise(1280, 720).png().toFile(card);
    const { stdout } = await gempeg(card, '--preset', 'card', '--srcset', '--out', out);

    for (const width of [320, 480, 640]) {
      expect((await metadataOf(join(out, `card-${width}w.webp`))).width).toBe(width);
    }
    expect(stdout).toContain(
      '<img src="card-640w.webp" srcset="card-320w.webp 320w, card-480w.webp 480w, card-640w.webp 640w" sizes="(max-width: 767px) 100vw, 320px" width="640" height="360" alt="" loading="lazy">',
    );
  });

  it('prints a <picture> for an AVIF set, with --widths', async () => {
    const { stdout } = await gempeg(photo, '--format', 'avif', '--widths', '600,300', '--out', out);
    expect(stdout).toContain(
      '<picture>\n  <source type="image/avif" srcset="photo-300w.avif 300w, photo-600w.avif 600w"',
    );
    expect((await metadataOf(join(out, 'photo-600w.webp'))).width).toBe(600);
  });

  it("keeps each input's format with --format original", async () => {
    const shots = join(dir, 'shots');
    await mkdir(shots);
    await noise(300, 200).jpeg().toFile(join(shots, 'a.jpg'));
    await noise(300, 200).png().toFile(join(shots, 'b.png'));

    const { stdout } = await gempeg(shots, '--format', 'original', '--out', out);
    expect((await metadataOf(join(out, 'a.jpg'))).format).toBe('jpeg');
    expect((await metadataOf(join(out, 'b.png'))).format).toBe('png');
    expect(stdout).toContain('2 images: 2 converted.');
  });

  it('rejects --widths that are not whole numbers in range', async () => {
    await expect(gempeg(photo, '--widths', '320,abc', '--out', out)).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('--widths must be whole numbers from 1 to 16383'),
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

  it('converts a --list with per-line presets, numbers clashing names, reports failures and writes a report', async () => {
    const list = join(dir, 'list.txt');
    const listOut = join(dir, 'from-list');
    const report = join(dir, 'report.json');
    await writeFile(
      list,
      [
        `# test list`,
        `${server.base}/dam/photo.jpg card`,
        `${server.base}/old/photo.jpg 32`,
        `${server.base}/page.html`,
      ].join('\n'),
    );

    const failure = await gempeg('--list', list, '--out', listOut, '--report', report).catch((error) => error);
    expect(failure).toMatchObject({ code: 1, stderr: expect.stringContaining('not an image') });
    expect(failure.stdout).toContain('3 images: 2 converted, 1 failed.');
    expect((await metadataOf(join(listOut, 'photo.webp'))).width).toBe(64); // card is 640, never upscaled
    expect((await metadataOf(join(listOut, 'photo-1.webp'))).width).toBe(32);
    const json = JSON.parse(await readFile(report, 'utf8'));
    expect(json.totals).toMatchObject({ images: 3, converted: 2, failed: 1, written: 2 });
  });

  it('explains a URL that is not an image', async () => {
    await expect(gempeg(`${server.base}/page.html`, '--out', out)).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('not an image: the server sent text/html'),
    });
  });
});

describe('gempeg audit', () => {
  let server: Awaited<ReturnType<typeof startImageServer>>;
  let dir: string;
  let page: string;

  beforeAll(async () => {
    server = await startImageServer({
      '/dam/big.jpg': { type: 'image/jpeg', body: await noise(1600, 800).jpeg({ quality: 92 }).toBuffer() },
      '/index.html': {
        type: 'text/html',
        body: '<!doctype html><title>t</title><img src="/dam/big.jpg"><img src="/dam/photo.jpg">',
      },
    });
    page = `${server.base}/index.html`;
  });

  afterAll(async () => {
    await server.close();
  });

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'gempeg-audit-cli-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('describes itself in --help, and is listed in the main help', async () => {
    const { stdout } = await gempeg('audit', '--help');
    expect(stdout).toContain('Usage: gempeg audit [options] <urls...>');
    expect(stdout).toContain('Experimental');
    expect(stdout).toContain('--render');
    expect(stdout).toMatch(/legacy-format\s+JPEG, PNG or GIF/);
    expect((await gempeg('--help')).stdout).toContain('audit [options] <urls...>');
  });

  it('ranks the images, writes a list and report, and the list converts in batch mode', async () => {
    const list = join(dir, 'audit.txt');
    const report = join(dir, 'audit.json');
    const { stdout, stderr } = await gempeg('audit', page, '--yes', '--list', list, '--report', report);
    expect(stderr).toContain('gempeg audit is experimental');
    expect(stdout).toMatch(/1 {2}✗ .* big\.jpg {2}legacy-format/);
    expect(stdout).toContain('Images: 2 images,');
    expect(stdout).toContain('Wrote 1 image to');

    const json = JSON.parse(await readFile(report, 'utf8'));
    expect(json.images.map((image: { status: string }) => image.status)).toEqual(['fail', 'pass']);

    const converted = await gempeg('--list', list, '--yes', '--out', join(dir, 'optimized'));
    expect(converted.stdout).toContain('1 image: 1 converted.');
    expect((await metadataOf(join(dir, 'optimized', 'big.webp'))).width).toBe(1600);
  });

  it('downloads the failing originals', async () => {
    await gempeg('audit', page, '--download', join(dir, 'originals'));
    expect((await readFile(join(dir, 'originals', 'big.jpg'))).length).toBeGreaterThan(10_000);
  });

  it('exits 1 with --fail-on-findings when an image fails, and 0 when none does', async () => {
    await expect(gempeg('audit', page, '--fail-on-findings')).rejects.toMatchObject({ code: 1 });
    await gempeg('audit', page, '--fail-on-findings', '--min-savings', '100000');
  });

  it('says plainly when --render has no Chrome to use, and that --viewport needs --render', async () => {
    const run = execFileAsync(process.execPath, [cli, 'audit', page, '--render'], {
      env: { ...process.env, CHROME_PATH: join(dir, 'no-chrome-here') },
    });
    await expect(run).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining("Can't start Chrome"),
    });
    await expect(gempeg('audit', page, '--viewport', 'mobile')).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('--viewport only applies with --render'),
    });
  });

  it('refuses addresses that are not http(s) pages', async () => {
    await expect(gempeg('audit', 'photo.jpg')).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('starting with http:// or https://'),
    });
    await expect(gempeg('audit', `${server.base}/dam/big.jpg`)).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('not a web page'),
    });
  });
});
