import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { convert } from '../src/convert.ts';
import { convertFile, fitWidths } from '../src/job.ts';
import { withDefaults } from '../src/settings.ts';
import { metadataOf, noise, startImageServer } from './helpers.ts';

describe('convertFile', () => {
  let server: Awaited<ReturnType<typeof startImageServer>>;
  let dir: string;

  beforeAll(async () => {
    server = await startImageServer();
    dir = await mkdtemp(join(tmpdir(), 'gempeg-job-'));
  });

  afterAll(async () => {
    await server.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('reports a download step for URLs, then the conversion', async () => {
    const url = `${server.base}/dam/photo.jpg`;
    const steps: string[] = [];
    const { outputs } = await convertFile(withDefaults({ input: url, out: join(dir, 'url') }), {
      onStep: (step) => steps.push(step),
    });

    expect(steps).toEqual([`Downloading ${url}`, `Converting ${url}`]);
    expect(outputs.map((output) => output.path)).toEqual([join(dir, 'url', 'photo.webp')]);
    expect((await metadataOf(join(dir, 'url', 'photo.webp'))).format).toBe('webp');
  });

  it('only reports the conversion for local files', async () => {
    const photo = join(dir, 'local.png');
    await noise(40, 30).png().toFile(photo);
    const steps: string[] = [];
    await convertFile(withDefaults({ input: photo, out: join(dir, 'local') }), { onStep: (step) => steps.push(step) });

    expect(steps).toEqual([`Converting ${photo}`]);
  });

  it('writes a responsive set and its snippet', async () => {
    const card = join(dir, 'card.png');
    await noise(1280, 720).png().toFile(card);
    const job = await convertFile(withDefaults({ input: card, preset: 'card', srcset: true, out: join(dir, 'set') }));

    expect(job.outputs.map((o) => [basename(o.path), o.width, o.height])).toEqual([
      ['card-320w.webp', 320, 180],
      ['card-480w.webp', 480, 270],
      ['card-640w.webp', 640, 360],
    ]);
    expect(job.snippet).toBe(
      '<img src="card-640w.webp" srcset="card-320w.webp 320w, card-480w.webp 480w, card-640w.webp 640w" sizes="(max-width: 767px) 100vw, 320px" width="640" height="360" alt="" loading="lazy">',
    );
    expect(job.warnings).toEqual([]);
  });

  it("stops a set at the input's width, and says so when widths are lost", async () => {
    const small = join(dir, 'small.jpg');
    await noise(400, 225).jpeg().toFile(small);
    const job = await convertFile(
      withDefaults({ input: small, preset: 'card', srcset: true, out: join(dir, 'small') }),
    );

    expect(job.outputs.map((o) => basename(o.path))).toEqual(['small-320w.webp', 'small-400w.webp']);
    expect(job.warnings).toContain('The input is only 400 px wide, so the set stops at 400w.');
    expect(fitWidths([320, 480, 640], 636)).toEqual([320, 480, 636]);
    expect(fitWidths([320, 480, 640], 480)).toEqual([320, 480]);
  });

  it('gives an AVIF set a WebP fallback at WebP quality and a <picture> snippet', async () => {
    const photo = join(dir, 'pic.jpg');
    await noise(400, 300).jpeg().toFile(photo);
    const job = await convertFile(
      withDefaults({ input: photo, format: 'avif', widths: [100, 200], quality: 30, out: join(dir, 'avif') }),
    );

    expect(job.outputs.map((o) => basename(o.path))).toEqual([
      'pic-100w.avif',
      'pic-200w.avif',
      'pic-100w.webp',
      'pic-200w.webp',
    ]);
    expect(job.snippet).toMatch(
      /^<picture>\n {2}<source type="image\/avif" srcset="pic-100w.avif 100w, pic-200w.avif 200w"/,
    );
    // The fallback ignores --quality 30, which was meant for AVIF.
    const webp = await convert(await noise(400, 300).jpeg().toBuffer(), { format: 'webp', width: 200 });
    expect(job.outputs.at(-1)?.size).toBe(webp.output.size);
  });

  it("keeps each input's format with original, writing WebP when it can't", async () => {
    const png = join(dir, 'flat.png');
    const tiff = join(dir, 'scan.tiff');
    await noise(40, 30).png().toFile(png);
    await noise(40, 30).tiff().toFile(tiff);
    const out = join(dir, 'original');

    expect((await convertFile(withDefaults({ input: png, format: 'original', out }))).outputs[0]).toMatchObject({
      path: join(out, 'flat.png'),
      format: 'png',
    });
    const scan = await convertFile(withDefaults({ input: tiff, format: 'original', out }));
    expect(scan.outputs[0]).toMatchObject({ path: join(out, 'scan.webp'), format: 'webp' });
    expect(scan.warnings).toEqual(['Only JPEG, PNG, WebP, AVIF and GIF can be kept, so this was written as WebP.']);
  });

  it('writes one file, with a warning, for the original preset with --srcset', async () => {
    const icon = join(dir, 'icon.png');
    await noise(73, 70).png().toFile(icon);
    const job = await convertFile(
      withDefaults({ input: icon, preset: 'original', srcset: true, out: join(dir, 'icon') }),
    );

    expect(job.outputs.map((o) => basename(o.path))).toEqual(['icon.webp']);
    expect(job.snippet).toBeUndefined();
    expect(job.warnings).toEqual(['The original preset keeps one size, so no srcset was made.']);
  });

  it('leaves an existing set untouched without overwrite', async () => {
    const card = join(dir, 'kept.png');
    await noise(700, 400).png().toFile(card);
    const out = join(dir, 'kept');
    await mkdir(out);
    await writeFile(join(out, 'kept-640w.webp'), 'old');

    await expect(convertFile(withDefaults({ input: card, preset: 'card', srcset: true, out }))).rejects.toThrow(
      'kept-640w.webp already exists',
    );
    expect(existsSync(join(out, 'kept-320w.webp'))).toBe(false);
  });
});
