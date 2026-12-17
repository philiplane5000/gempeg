import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  askAuditNext,
  askForBatchOptions,
  askForSettings,
  askPath,
  askReplaceExisting,
  Cancelled,
  confirmBatch,
} from '../src/prompts.ts';
import { fakeTerminal, KEY, noise } from './helpers.ts';

describe('askForSettings', () => {
  const startDir = process.cwd();
  let dir: string;

  // Each test runs in a fresh folder holding photo.jpg and a sub-folder, so the file picker and
  // the default ./optimized output never touch the repo.
  beforeEach(async () => {
    // realpath: on macOS the temp folder is behind a symlink (/var → /private/var), and process.cwd()
    // reports the real path.
    dir = await realpath(await mkdtemp(join(tmpdir(), 'gempeg-prompts-')));
    await noise(64, 48).jpeg().toFile(join(dir, 'photo.jpg'));
    await mkdir(join(dir, 'sub'));
    process.chdir(dir);
  });

  afterEach(async () => {
    process.chdir(startDir);
    await rm(dir, { recursive: true, force: true });
  });

  it('uses the web defaults when every question is answered with Enter', async () => {
    const t = fakeTerminal();
    const settings = askForSettings({}, { ...t.terminal, cwd: dir });
    await t.answer('Where is the image?', KEY.enter);
    await t.answer('Which image do you want to convert?', KEY.enter);
    await t.answer('Output format', KEY.enter);
    await t.answer('Optimize for web? (quality 80, metadata removed)', KEY.enter);
    await t.answer('How will the image be used?', KEY.enter);
    await t.answer('Output folder', KEY.enter);
    await t.answer('Convert photo.jpg → optimized/photo.webp?', KEY.enter);

    expect(await settings).toEqual({
      input: join(dir, 'photo.jpg'),
      format: 'webp',
      width: 1920,
      srcset: undefined,
      quality: undefined,
      keepMetadata: false,
      out: 'optimized',
      overwrite: false,
    });
  });

  it('only asks for what the flags left out', async () => {
    const t = fakeTerminal();
    const settings = askForSettings({ input: 'photo.jpg', format: 'webp', preset: 'card', out: 'web' }, t.terminal);
    await t.answer('Optimize for web?', KEY.enter);
    await t.answer('Convert photo.jpg → web/photo.webp?', KEY.enter);

    expect(await settings).toMatchObject({ input: 'photo.jpg', width: 640, out: 'web' });
    expect(t.screen()).not.toContain('Where is the image?');
    expect(t.screen()).not.toContain('Output format');
    expect(t.screen()).not.toContain('How will the image be used?');
    expect(t.screen()).not.toContain('Output folder');
  });

  it('asks for quality and metadata when not optimizing for web', async () => {
    const t = fakeTerminal();
    const settings = askForSettings(
      { input: 'photo.jpg', format: 'webp', preset: 'hero', out: 'optimized' },
      t.terminal,
    );
    await t.answer('Optimize for web?', 'n');
    await t.answer('Quality (1–100)', '7', '0', KEY.enter);
    await t.answer('Keep metadata', KEY.enter);
    await t.answer('Convert', KEY.enter);

    expect(await settings).toMatchObject({ quality: 70, keepMetadata: true });
  });

  it('asks the output format and words the rest for it', async () => {
    const t = fakeTerminal();
    const settings = askForSettings({ input: 'photo.jpg', preset: 'card', out: 'optimized' }, t.terminal);
    await t.answer('Output format', KEY.down, KEY.enter); // AVIF
    await t.answer('Optimize for web? (quality 50, metadata removed)', 'n');
    await t.answer('Quality (1–100)', KEY.enter); // 10 above AVIF's web default
    await t.answer('Keep metadata', KEY.enter);
    await t.answer('Convert photo.jpg → optimized/photo.avif?', KEY.enter);

    expect(await settings).toMatchObject({ format: 'avif', quality: 60, keepMetadata: true });
  });

  it("doesn't ask a PNG quality: not optimizing keeps every colour", async () => {
    const t = fakeTerminal();
    const settings = askForSettings(
      { input: 'photo.jpg', format: 'png', preset: 'card', out: 'optimized' },
      t.terminal,
    );
    await t.answer('Optimize for web? (256-colour palette, metadata removed)', 'n');
    await t.answer('Keep metadata', KEY.enter);
    await t.answer('Convert photo.jpg → optimized/photo.png?', KEY.enter);

    expect(await settings).toMatchObject({ format: 'png', quality: 100, keepMetadata: true });
    expect(t.screen()).not.toContain('Quality (1–100)');
  });

  it('offers the set widths with --srcset, without original, and confirms the whole set', async () => {
    const t = fakeTerminal();
    const given = { input: 'photo.jpg', format: 'webp', quality: 80, out: 'optimized', srcset: true } as const;
    const settings = askForSettings(given, t.terminal);
    await t.answer('How will the image be used?', KEY.down, KEY.down, KEY.down, KEY.enter); // card
    await t.answer('Convert photo.jpg → optimized/photo-{320,480,640}w.webp?', KEY.enter);

    expect(await settings).toMatchObject({ srcset: { widths: [320, 480, 640] } });
    expect(t.screen()).toContain('card (320, 480, 640 px)');
    expect(t.screen()).not.toContain('original');
  });

  it('asks before replacing any file of an existing set', async () => {
    await mkdir('optimized');
    for (const width of [320, 480]) await writeFile(join('optimized', `photo-${width}w.webp`), 'old');
    const t = fakeTerminal();
    const given = {
      input: 'photo.jpg',
      format: 'webp',
      preset: 'card',
      quality: 80,
      out: 'optimized',
      srcset: true,
    } as const;
    const settings = askForSettings(given, t.terminal);
    await t.answer('optimized/photo-320w.webp and 1 more already exist. Replace them?', 'y');

    expect(await settings).toMatchObject({ overwrite: true });
  });

  it('accepts a custom width', async () => {
    const t = fakeTerminal();
    const settings = askForSettings({ input: 'photo.jpg', format: 'webp', quality: 80, out: 'optimized' }, t.terminal);
    await t.answer('How will the image be used?', KEY.up, KEY.enter); // wraps from hero to "Custom width"
    await t.answer('Maximum width in px', '1', '2', '0', '0', KEY.enter);
    await t.answer('Convert', KEY.enter);

    expect(await settings).toMatchObject({ width: 1200 });
  });

  it('asks nothing, not even to confirm, when the flags cover everything', async () => {
    const t = fakeTerminal();
    const settings = await askForSettings(
      { input: 'photo.jpg', format: 'webp', preset: 'card', quality: 75, out: 'x' },
      t.terminal,
    );
    expect(settings).toMatchObject({ width: 640, quality: 75, out: 'x' });
  });

  it('takes a URL instead of a file, and rejects one that is not http(s)', async () => {
    const url = 'https://www.gia.edu/dam/cards/GIA-Diamond-Side-View_216x122_YMAL-3.jpg';
    const t = fakeTerminal();
    const settings = askForSettings({ format: 'webp', preset: 'card', quality: 80, out: 'optimized' }, t.terminal);
    await t.answer('Where is the image?', KEY.down, KEY.enter);
    await t.answer('Image address (URL)', 'ftp://x', KEY.enter);
    await t.answer('Enter an address starting with http:// or https://', KEY.backspace.repeat(7), url, KEY.enter);
    // The question is wider than the fake terminal, so Clack wraps it after the arrow.
    await t.answer(`Convert ${url} →`, KEY.enter);

    expect(await settings).toMatchObject({ input: url, width: 640 });
    expect(t.screen()).toContain('optimized/GIA-Diamond-Side-View_216x122_YMAL-3.webp?');
  });

  it('starts the file picker on the first image, so Enter skips folders that sort first', async () => {
    await mkdir(join(dir, 'a-folder'));
    const t = fakeTerminal();
    const settings = askForSettings(
      { format: 'webp', preset: 'hero', quality: 80, out: 'optimized' },
      { ...t.terminal, cwd: dir },
    );
    await t.answer('Where is the image?', KEY.enter);
    await t.answer('Which image do you want to convert?', KEY.enter);
    await t.answer('Convert', KEY.enter);

    expect(await settings).toMatchObject({ input: join(dir, 'photo.jpg') });
  });

  it('rejects a folder in the file picker, and Tab opens it', async () => {
    // A folder with no images at its top level, so the picker starts on the sub-folder.
    const gallery = join(dir, 'gallery');
    await mkdir(join(gallery, 'shots'), { recursive: true });
    await noise(64, 48)
      .jpeg()
      .toFile(join(gallery, 'shots', 'inner.jpg'));

    const t = fakeTerminal();
    const settings = askForSettings(
      { format: 'webp', preset: 'hero', quality: 80, out: 'optimized' },
      { ...t.terminal, cwd: gallery },
    );
    await t.answer('Where is the image?', KEY.enter);
    await t.answer('Which image do you want to convert?', KEY.enter);
    await t.answer('That is a folder', KEY.tab, KEY.enter);
    await t.answer('Convert', KEY.enter);

    expect(await settings).toMatchObject({ input: join(gallery, 'shots', 'inner.jpg') });
  });

  it('offers to replace an existing output file, defaulting to No', async () => {
    await mkdir('optimized');
    await writeFile(join('optimized', 'photo.webp'), 'old');
    const given = { input: 'photo.jpg', format: 'webp', preset: 'hero', quality: 80, out: 'optimized' } as const;

    const declined = fakeTerminal();
    const first = askForSettings(given, declined.terminal);
    await declined.answer('optimized/photo.webp already exists. Replace it?', KEY.enter);
    expect(await first).toBeUndefined();

    const accepted = fakeTerminal();
    const second = askForSettings(given, accepted.terminal);
    await accepted.answer('already exists. Replace it?', 'y');
    expect(await second).toMatchObject({ overwrite: true });
  });

  it('returns undefined when the final confirmation is declined', async () => {
    const t = fakeTerminal();
    const settings = askForSettings(
      { input: 'photo.jpg', format: 'webp', preset: 'hero', out: 'optimized' },
      t.terminal,
    );
    await t.answer('Optimize for web?', KEY.enter);
    await t.answer('Convert', 'n');
    expect(await settings).toBeUndefined();
  });

  it('throws Cancelled on Ctrl-C', async () => {
    const t = fakeTerminal();
    const settings = askForSettings({}, { ...t.terminal, cwd: dir });
    await t.answer('Where is the image?', KEY.ctrlC);
    await expect(settings).rejects.toBeInstanceOf(Cancelled);
  });
  it('asks the shared batch options once, and skips the width when every image has one', async () => {
    const t = fakeTerminal();
    const first = askForBatchOptions({}, { count: 3, allSized: false }, t.terminal);
    await t.answer('3 images to convert');
    await t.answer('Output format', KEY.enter);
    await t.answer('Optimize for web?', KEY.enter);
    await t.answer('How will the images be used?', KEY.enter);
    await t.answer('Output folder', KEY.enter);
    expect(await first).toEqual({ asked: true, given: { format: 'webp', preset: 'hero', out: 'optimized' } });

    const sized = fakeTerminal();
    const second = askForBatchOptions({ format: 'webp', out: 'web' }, { count: 2, allSized: true }, sized.terminal);
    await sized.answer('Optimize for web?', KEY.enter);
    expect(await second).toMatchObject({ asked: true, given: { out: 'web' } });
    expect(sized.screen()).not.toContain('How will the images be used?');
  });

  it('asks about existing outputs (No skips them) and confirms the batch', async () => {
    const t = fakeTerminal();
    const replace = askReplaceExisting(2, 5, t.terminal);
    await t.answer('Output files already exist for 2 of 5 images. Replace them?', KEY.enter);
    expect(await replace).toBe(false);

    const c = fakeTerminal();
    const go = confirmBatch(5, 'optimized', c.terminal);
    await c.answer('Convert 5 images → optimized/?', KEY.enter);
    expect(await go).toBe(true);
  });
});

describe('audit prompts', () => {
  it('defaults "What next?" to doing nothing, and leaves out steps already done', async () => {
    const t = fakeTerminal();
    const next = askAuditNext(3, [], t.terminal);
    await t.answer('What next?', KEY.enter);
    expect(await next).toBe('stop');
    expect(t.screen()).toContain('Save the 3 failing images as a gempeg list');

    const u = fakeTerminal();
    const after = askAuditNext(1, ['list'], u.terminal);
    await u.answer('What next?', KEY.down, KEY.enter);
    expect(await after).toBe('download');
    expect(u.screen()).not.toContain('as a gempeg list');
  });

  it('takes the default path on Enter, and throws Cancelled on Ctrl-C', async () => {
    const t = fakeTerminal();
    const path = askPath('List file', 'audit.txt', t.terminal);
    await t.answer('List file', KEY.enter);
    expect(await path).toBe('audit.txt');

    const u = fakeTerminal();
    const cancelled = askAuditNext(2, [], u.terminal);
    await u.answer('What next?', KEY.ctrlC);
    await expect(cancelled).rejects.toBeInstanceOf(Cancelled);
  });
});
