import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expandInputs, parseList, planBatch, runBatch, totalsOf, writeReport } from '../src/batch.ts';
import { noise, startImageServer } from './helpers.ts';

describe('parseList', () => {
  it('reads one image per line, with an optional preset or width', () => {
    const text = [
      '# Homepage images',
      '',
      'https://example.com/dam/a.jpg card',
      'https://example.com/dam/b.png 300',
      'photos/my photo.jpg',
      'photos/other.jpg hero-mobile',
      '   https://example.com/dam/c.webp   ',
    ].join('\n');

    expect(parseList(text, '/lists/site.txt')).toEqual([
      { input: 'https://example.com/dam/a.jpg', preset: 'card' },
      { input: 'https://example.com/dam/b.png', width: 300 },
      { input: '/lists/photos/my photo.jpg' },
      { input: '/lists/photos/other.jpg', preset: 'hero-mobile' },
      { input: 'https://example.com/dam/c.webp' },
    ]);
  });

  it('names the line of a bad width', () => {
    expect(() => parseList('a.jpg 640\nb.jpg 0', '/lists/site.txt')).toThrow(
      '/lists/site.txt:2: width must be from 1 to 16383.',
    );
  });
});

describe('expandInputs', () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'gempeg-expand-'));
    const gallery = join(dir, 'gallery');
    await mkdir(join(gallery, 'sub'), { recursive: true });
    await mkdir(join(gallery, '.hidden'));
    await mkdir(join(dir, 'empty'));
    for (const file of ['a.jpg', 'b.png', 'sub/c.webp', '.hidden/d.jpg', '.e.jpg', 'notes.txt']) {
      await writeFile(join(gallery, file), 'x');
    }
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('scans folders recursively for images, skipping hidden ones, and passes the rest through', async () => {
    const gallery = join(dir, 'gallery');
    expect(await expandInputs([gallery, 'https://example.com/u.jpg', 'missing.jpg'])).toEqual([
      { input: join(gallery, 'a.jpg'), scanned: true },
      { input: join(gallery, 'b.png'), scanned: true },
      { input: join(gallery, 'sub', 'c.webp'), scanned: true, subfolder: 'sub' },
      { input: 'https://example.com/u.jpg' },
      { input: 'missing.jpg' },
    ]);
  });

  it('refuses a folder without images', async () => {
    await expect(expandInputs([join(dir, 'empty')])).rejects.toThrow('No images found in');
  });
});

describe('planBatch', () => {
  const given = { out: 'out' };

  it('gives clashing output names -1, -2, ignoring case', () => {
    const items = planBatch(
      [{ input: 'a/photo.jpg' }, { input: 'b/photo.png' }, { input: 'https://example.com/dam/Photo.webp' }],
      given,
    );
    expect(items.map((item) => item.base)).toEqual(['out/photo', 'out/photo-1', 'out/Photo-2']);
  });

  it('drops repeated inputs', () => {
    expect(planBatch([{ input: 'a/photo.jpg' }, { input: './a/photo.jpg' }], given)).toHaveLength(1);
  });

  it('mirrors scanned sub-folders and skips images already inside the output folder', () => {
    const items = planBatch(
      [
        { input: 'site/sub/c.webp', scanned: true, subfolder: 'sub' },
        { input: 'site/optimized/old.webp', scanned: true, subfolder: 'optimized' },
      ],
      { out: 'site/optimized' },
    );
    expect(items.map((item) => item.base)).toEqual(['site/optimized/sub/c']);
  });

  it("uses a list line's preset or width over the batch width", () => {
    const items = planBatch(
      [
        { input: 'a.jpg', preset: 'card' },
        { input: 'b.jpg', width: 300 },
        { input: 'c.jpg', preset: 'original' },
        { input: 'd.jpg' },
      ],
      given,
    );
    expect(items.map((item) => item.settings.width)).toEqual([640, 300, undefined, 1920]);
  });

  it("gives each image the set of its list line's preset or width with --srcset", () => {
    const items = planBatch(
      [
        { input: 'a.jpg', preset: 'card' },
        { input: 'b.jpg', width: 1200 },
        { input: 'c.png', preset: 'original' },
      ],
      { ...given, srcset: true },
    );
    expect(items.map((item) => item.settings.srcset?.widths)).toEqual([[320, 480, 640], [600, 900, 1200], []]);
  });
});

describe('runBatch', () => {
  let server: Awaited<ReturnType<typeof startImageServer>>;
  let dir: string;

  beforeAll(async () => {
    server = await startImageServer();
    dir = await mkdtemp(join(tmpdir(), 'gempeg-run-'));
  });

  afterAll(async () => {
    await server.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('converts what it can, reports the rest, totals it and writes a report', async () => {
    const good = join(dir, 'good.png');
    const bad = join(dir, 'bad.png');
    await noise(120, 80).png().toFile(good);
    await writeFile(bad, 'not an image');
    const items = planBatch(
      [
        { input: good },
        { input: bad },
        { input: `${server.base}/dam/photo.jpg` },
        { input: `${server.base}/page.html` },
      ],
      { out: join(dir, 'out') },
    );
    const skipped = items[2]?.base ?? '';
    const seen: string[] = [];

    const outcomes = await runBatch(items, {
      concurrency: 2,
      skip: new Set([skipped]),
      onOutcome: (o) => seen.push(o.status),
    });
    expect(outcomes.map((o) => o.status)).toEqual(['converted', 'failed', 'skipped', 'failed']);
    expect(seen.sort()).toEqual(['converted', 'failed', 'failed', 'skipped']);

    const totals = totalsOf(outcomes);
    expect(totals).toMatchObject({ images: 4, converted: 1, failed: 2, skipped: 1, written: 1 });
    expect(totals.after).toBeGreaterThan(0);

    const reportPath = join(dir, 'report.json');
    await writeReport(reportPath, outcomes, totals);
    const report = JSON.parse(await readFile(reportPath, 'utf8'));
    expect(report.totals).toEqual(totals);
    expect(report.items[0]).toMatchObject({
      input: good,
      status: 'converted',
      before: { format: 'png', width: 120 },
      outputs: [{ file: join(dir, 'out', 'good.webp'), format: 'webp', width: 120 }],
    });
    expect(report.items[1]).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('not a supported image'),
    });
    expect(report.items[2]).toMatchObject({ status: 'skipped', reason: 'already exists' });
    expect(report.items[3].error).toContain('not an image');
  });
});
