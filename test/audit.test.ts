import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type AuditedImage,
  type AuditResult,
  auditPages,
  auditReport,
  downloadOriginals,
  findingsFor,
  listFile,
  measure,
} from '../src/audit.ts';
import { parseList } from '../src/batch.ts';
import { findChrome } from '../src/chrome.ts';
import type { FoundImage, Sighting } from '../src/discover.ts';
import { formatAuditTable, formatAuditTotals } from '../src/report.ts';
import { noise, solid, startImageServer } from './helpers.ts';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40"/></svg>';

let server: Awaited<ReturnType<typeof startImageServer>>;
let page: string;

beforeAll(async () => {
  const routes = {
    // 2400 px of detail: oversized for a 600 px slot, and a big saving as WebP.
    '/dam/big.jpg': { type: 'image/jpeg', body: await noise(2400, 1200).jpeg({ quality: 92 }).toBuffer() },
    // Already a small WebP at its slot size: passes.
    '/dam/flat.webp': { type: 'image/webp', body: await solid(300, 150, '#468').webp().toBuffer() },
    // A WebP saved near-lossless: poorly compressed.
    '/dam/heavy.webp': { type: 'image/webp', body: await noise(600, 300).webp({ quality: 100 }).toBuffer() },
    '/dam/logo.svg': { type: 'image/svg+xml', body: SVG },
    '/px.gif': { type: 'image/gif', body: await solid(1, 1, '#fff').gif().toBuffer() },
    '/index.html': {
      type: 'text/html; charset=utf-8',
      body: `<!doctype html><html><head><title>Fixture</title>
        <style>body { margin: 0 } .slot { width: 600px } .slot img { width: 100%; display: block }</style></head>
        <body>
          <div class="slot"><img src="/dam/big.jpg" alt=""></div>
          <img src="/dam/flat.webp" width="300" height="150" alt="">
          <img src="/dam/heavy.webp" width="600" height="300" alt="">
          <img src="/dam/logo.svg" width="40" height="40" alt="">
          <img src="/px.gif" width="1" height="1" alt="">
          <img src="/dam/missing.jpg" alt="">
        </body></html>`,
    },
  };
  server = await startImageServer(routes);
  page = `${server.base}/index.html`;
});

afterAll(async () => {
  await server.close();
});

const sighting = (url: string, extra: Partial<Sighting> = {}): Sighting => ({ url, kind: 'img', page, ...extra });
const found = (path: string, sightings: Partial<Sighting>[] = [{}]): FoundImage => ({
  url: `${server.base}${path}`,
  sightings: sightings.map((extra) => sighting(`${server.base}${path}`, extra)),
});
const pages = () => new Map([[page, page]]);

describe('measure', () => {
  it('converts at the preset the slot needs and scores what WebP saves', async () => {
    const image = (await measure(
      found('/dam/big.jpg', [{ viewport: 'mobile', dpr: 2, box: { width: 400, height: 200 } }]),
      pages(),
      4096,
    )) as AuditedImage;
    expect(image).toMatchObject({
      status: 'fail',
      needed: 800,
      preset: 'hero-mobile',
      width: undefined,
      thirdParty: false,
    });
    expect(image.webp).toMatchObject({ format: 'webp', width: 960 });
    expect(image.wasted).toBe(image.input.size - image.webp.size);
    expect(image.avif?.size).toBeGreaterThan(0);
    expect(image.findings).toEqual(['legacy-format', 'oversized', 'no-srcset']);
    expect(image.viewports).toEqual(['mobile']);
  });

  it('uses an exact width for an oversized image drawn narrower than the smallest preset', async () => {
    const image = (await measure(
      found('/dam/big.jpg', [{ box: { width: 200, height: 100 }, dpr: 1 }]),
      pages(),
      4096,
    )) as AuditedImage;
    expect(image).toMatchObject({ needed: 200, preset: 'card', width: 200 });
    expect(image.webp.width).toBe(200);
  });

  it('keeps the size when the needed width is unknown, and passes small savings', async () => {
    const image = (await measure(found('/dam/flat.webp'), pages(), 4096)) as AuditedImage;
    expect(image).toMatchObject({ status: 'pass', needed: undefined, preset: 'card' });
    expect(image.webp.width).toBe(300);
    expect(image.findings).toEqual([]);
  });

  it('skips SVGs, tracking pixels and images that fail to download, saying why', async () => {
    const svg = await measure(found('/dam/logo.svg'), pages(), 4096);
    expect(svg).toMatchObject({ reason: "SVG isn't something gempeg optimizes yet" });
    expect(await measure(found('/px.gif'), pages(), 4096)).toMatchObject({ reason: 'a tracking pixel' });
    expect(await measure(found('/dam/missing.jpg'), pages(), 4096)).toMatchObject({
      reason: expect.stringContaining('404'),
    });
  });

  it('marks images from other sites as third-party', async () => {
    const image = await measure(found('/dam/flat.webp'), new Map([[page, 'https://www.example.com/']]), 4096);
    expect(image.thirdParty).toBe(true);
  });
});

describe('findingsFor', () => {
  const info = (format: string, width: number, size: number) => ({ format, width, height: width / 2, size });

  it('flags undersized images and missing srcsets on drawn images', () => {
    const image = { sightings: [sighting('x', { box: { width: 800, height: 400 }, responsive: false })] };
    expect(findingsFor(image, info('webp', 700, 50_000), 1400, info('webp', 700, 45_000))).toEqual([
      'undersized',
      'no-srcset',
    ]);
    const responsive = { sightings: [sighting('x', { box: { width: 800, height: 400 }, responsive: true })] };
    expect(findingsFor(responsive, info('webp', 700, 50_000), 1400, info('webp', 700, 45_000))).toEqual(['undersized']);
  });

  it('flags a WebP that still shrinks by over 30% at its own size, but not one that was resized', () => {
    const image = { sightings: [] };
    expect(findingsFor(image, info('webp', 600, 100_000), undefined, info('webp', 600, 60_000))).toEqual([
      'poorly-compressed',
    ]);
    expect(findingsFor(image, info('webp', 2000, 100_000), 640, info('webp', 640, 20_000))).toEqual(['oversized']);
  });
});

describe('auditPages (static)', () => {
  let result: AuditResult;
  beforeAll(async () => {
    result = await auditPages([page], { mode: 'static', viewports: [], minSavings: 4096 });
  });

  it('ranks the images by saving and lists what it skipped', () => {
    expect(result.images.map((image) => new URL(image.url).pathname)).toEqual([
      '/dam/big.jpg',
      '/dam/heavy.webp',
      '/dam/flat.webp',
    ]);
    expect(result.images.map((image) => image.status)).toEqual(['fail', 'fail', 'pass']);
    expect(result.images[1]?.findings).toContain('poorly-compressed');
    expect(result.skipped.map((image) => new URL(image.url).pathname).sort()).toEqual([
      '/dam/logo.svg',
      '/dam/missing.jpg',
      '/px.gif',
    ]);
    expect(result.totals.all).toMatchObject({ images: 3, failing: 2 });
    expect(result.totals.byViewport).toEqual({});
  });

  it('writes a list that batch mode reads back, failing images only unless all', () => {
    const entries = parseList(listFile(result), 'audit.txt');
    expect(entries).toEqual([
      { input: `${server.base}/dam/big.jpg`, preset: 'hero' },
      { input: `${server.base}/dam/heavy.webp`, preset: 'card' },
    ]);
    expect(parseList(listFile(result, { all: true }), 'audit.txt')).toHaveLength(3);
  });

  it('comments out third-party images in the list', () => {
    const [first, ...rest] = result.images as [AuditedImage, ...AuditedImage[]];
    const text = listFile({ ...result, images: [{ ...first, thirdParty: true }, ...rest] });
    expect(text).toContain(`# third-party: ${first.url} hero`);
    expect(parseList(text, 'audit.txt')).toHaveLength(1);
  });

  it('formats a table of failing images and the totals', () => {
    const table = formatAuditTable(result).join('\n');
    expect(table).toContain('big.jpg');
    expect(table).not.toContain('flat.webp');
    expect(formatAuditTable(result, { all: true }).join('\n')).toContain('flat.webp');
    const totals = formatAuditTotals(result).join('\n');
    expect(totals).toMatch(/^Images: 3 images, .* 2 fail, saving/m);
    expect(totals).toContain('Not scored:');
  });

  it('reports every image and skip as JSON', () => {
    const report = auditReport(result) as { images: { rank: number; wastedBytes: number }[]; skipped: unknown[] };
    expect(report.images.map((image) => image.rank)).toEqual([1, 2, 3]);
    expect(report.skipped).toHaveLength(3);
  });

  it('downloads originals unchanged, with unique names, keeping existing files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gempeg-audit-'));
    try {
      const [big] = result.images as [AuditedImage];
      const results = await downloadOriginals([big, big], dir);
      expect(results.map((item) => item.path?.slice(dir.length + 1))).toEqual(['big.jpg', 'big-1.jpg']);
      expect((await readFile(join(dir, 'big.jpg'))).length).toBe(big.input.size);

      await writeFile(join(dir, 'keep.jpg'), 'mine');
      const again = await downloadOriginals([big], dir);
      expect(again[0]?.error).toContain('already exists');
      expect((await readdir(dir)).sort()).toEqual(['big-1.jpg', 'big.jpg', 'keep.jpg']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

const chrome = findChrome();

describe.skipIf(chrome === undefined)('auditPages (rendered in Chrome)', () => {
  it('measures the width each image is drawn at, per viewport', async () => {
    const result = await auditPages([page], {
      mode: 'rendered',
      chromePath: chrome,
      viewports: ['mobile', 'desktop'],
      minSavings: 4096,
    });
    const big = result.images.find((image) => image.url.endsWith('/dam/big.jpg'));
    // 600 CSS px: 1050 device px at Lighthouse's mobile 1.75x, 600 at desktop 1x.
    expect(big).toMatchObject({ needed: 1050, preset: 'content', viewports: ['mobile', 'desktop'] });
    expect(result.totals.byViewport.mobile?.images).toBe(3);
    expect(result.skipped.map((image) => new URL(image.url).pathname)).toContain('/dam/logo.svg');
  }, 60_000);
});
