import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { convert } from '../src/convert.ts';
import { animatedGif, noise, pixelAt, solid, stripes } from './helpers.ts';

const XMP =
  '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/">' +
  '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/></x:xmpmeta><?xpacket end="w"?>';

describe('convert', () => {
  it('downscales to the requested width and keeps the aspect ratio', async () => {
    const input = await noise(3000, 2000).jpeg({ quality: 90 }).toBuffer();
    const result = await convert(input, { format: 'webp', width: 1920 });

    expect(result.input).toEqual({ format: 'jpeg', width: 3000, height: 2000, size: input.length });
    expect(result.output).toMatchObject({ format: 'webp', width: 1920, height: 1280, size: result.data.length });
    expect(await sharp(result.data).metadata()).toMatchObject({ format: 'webp', width: 1920, height: 1280 });
  });

  it('never upscales an image narrower than the width', async () => {
    const input = await noise(800, 600).png().toBuffer();
    const result = await convert(input, { format: 'webp', width: 1920 });
    expect(result.output).toMatchObject({ width: 800, height: 600 });
  });

  it('keeps the size when no width is given', async () => {
    const input = await noise(1000, 500).png().toBuffer();
    const result = await convert(input, { format: 'webp' });
    expect(result.output).toMatchObject({ width: 1000, height: 500 });
  });

  it('rotates by the EXIF orientation and drops the tag', async () => {
    // Stored 400×200 with a red left half and a blue right half. Orientation 6 means "turn 90°
    // clockwise to view", which moves the left half to the top.
    const redHalf = { create: { width: 200, height: 200, channels: 3 as const, background: 'red' } };
    const input = await solid(400, 200, 'blue')
      .composite([{ input: redHalf, left: 0, top: 0 }])
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();

    const result = await convert(input, { format: 'webp' });
    expect(result.input).toMatchObject({ width: 200, height: 400 });
    expect(result.output).toMatchObject({ width: 200, height: 400 });

    const { data, info } = await sharp(result.data).raw().toBuffer({ resolveWithObject: true });
    const [topRed = 0, , topBlue = 0] = pixelAt(data, info, 100, 50);
    const [bottomRed = 0, , bottomBlue = 0] = pixelAt(data, info, 100, 350);
    expect(topRed).toBeGreaterThan(200);
    expect(topBlue).toBeLessThan(60);
    expect(bottomBlue).toBeGreaterThan(200);
    expect(bottomRed).toBeLessThan(60);
    expect((await sharp(result.data).metadata()).orientation).toBeUndefined();
  });

  it('strips EXIF, XMP and ICC metadata', async () => {
    const input = await noise(300, 200)
      .jpeg()
      .withIccProfile('srgb')
      .withExif({ IFD0: { Copyright: 'GEMpeg test' } })
      .withXmp(XMP)
      .toBuffer();
    const before = await sharp(input).metadata();
    expect([before.exif, before.icc, before.xmp].every(Boolean)).toBe(true);

    const after = await sharp((await convert(input, { format: 'webp' })).data).metadata();
    expect(after.exif).toBeUndefined();
    expect(after.icc).toBeUndefined();
    expect(after.xmp).toBeUndefined();
  });

  it('keeps metadata when asked, without rotating twice', async () => {
    const input = await solid(400, 200, 'gray')
      .jpeg()
      .withMetadata({ orientation: 6 })
      .withExif({ IFD0: { Copyright: 'GEMpeg test' } })
      .withXmp(XMP)
      .toBuffer();
    const result = await convert(input, { format: 'webp', keepMetadata: true });

    const after = await sharp(result.data).metadata();
    expect([after.exif, after.icc, after.xmp].every(Boolean)).toBe(true);
    expect(after.orientation ?? 1).toBe(1);
    expect(after).toMatchObject({ width: 200, height: 400 });
  });

  it('keeps transparency in WebP output', async () => {
    const input = await solid(64, 64, { r: 255, g: 0, b: 0, alpha: 0.5 }, 4).png().toBuffer();
    const result = await convert(input, { format: 'webp' });

    const { data, info } = await sharp(result.data).raw().toBuffer({ resolveWithObject: true });
    expect(info.channels).toBe(4);
    const [, , , alpha = 0] = pixelAt(data, info, 32, 32);
    expect(alpha).toBeGreaterThan(100);
    expect(alpha).toBeLessThan(160);
  });

  it('re-encodes WebP input', async () => {
    const input = await noise(1600, 900).webp({ lossless: true }).toBuffer();
    const result = await convert(input, { format: 'webp', width: 1280 });

    expect(result.input.format).toBe('webp');
    expect(result.output).toMatchObject({ format: 'webp', width: 1280, height: 720 });
    expect(result.output.size).toBeLessThan(result.input.size);
  });

  it('uses the given quality', async () => {
    const input = await noise(600, 400).png().toBuffer();
    const low = await convert(input, { format: 'webp', quality: 30 });
    const high = await convert(input, { format: 'webp', quality: 95 });
    expect(low.output.size).toBeLessThan(high.output.size);
  });

  it('warns, but still converts, when the output is not smaller', async () => {
    const input = await stripes(400, 400).png({ palette: true, compressionLevel: 9 }).toBuffer();
    const result = await convert(input, { format: 'webp' });

    expect(result.output.size).toBeGreaterThanOrEqual(result.input.size);
    expect(result.warnings.join(' ')).toMatch(/isn't smaller than the input/);
  });

  it('keeps an animated GIF animated in WebP, with its timing', async () => {
    const result = await convert(await animatedGif(), { format: 'webp', width: 100 });

    expect(result.warnings).toEqual([]);
    expect(result.input).toMatchObject({ format: 'gif', width: 200, height: 100 });
    expect(result.output).toMatchObject({ format: 'webp', width: 100, height: 50 });
    expect(await sharp(result.data).metadata()).toMatchObject({ pages: 3, delay: [100, 200, 300], loop: 0 });
  });

  it('keeps an animated GIF a GIF with format gif', async () => {
    const result = await convert(await animatedGif(), { format: 'gif' });
    expect(await sharp(result.data).metadata()).toMatchObject({ format: 'gif', pages: 3, width: 200, height: 100 });
  });

  it("keeps only the first frame, and says so, in formats that can't animate", async () => {
    const input = await animatedGif();
    for (const format of ['avif', 'jpeg', 'png'] as const) {
      const result = await convert(input, { format });
      expect(result.warnings.join(' ')).toMatch(/animated and .+ only its first frame was kept/);
      // One frame, not every frame stacked into one tall image
      expect(result.output).toMatchObject({ width: 200, height: 100 });
      expect((await sharp(result.data).metadata()).height).toBe(100);
    }
  });

  it('writes AVIF and reports it as avif rather than HEIF', async () => {
    const input = await noise(600, 400).png().toBuffer();
    const result = await convert(input, { format: 'avif', width: 300 });

    expect(result.output).toMatchObject({ format: 'avif', width: 300, height: 200 });
    expect(await sharp(result.data).metadata()).toMatchObject({ format: 'heif', compression: 'av1' });
    expect((await convert(result.data, { format: 'webp' })).input.format).toBe('avif');
  });

  it('flattens transparency onto white in JPEG', async () => {
    const input = await solid(64, 64, { r: 255, g: 0, b: 0, alpha: 0.5 }, 4).png().toBuffer();
    const result = await convert(input, { format: 'jpeg' });

    const { data, info } = await sharp(result.data).raw().toBuffer({ resolveWithObject: true });
    expect(info.channels).toBe(3);
    // Half-transparent red over white is pink: about (255, 128, 128).
    const [red = 0, green = 0, blue = 0] = pixelAt(data, info, 32, 32);
    expect(red).toBeGreaterThan(240);
    for (const channel of [green, blue]) {
      expect(channel).toBeGreaterThan(100);
      expect(channel).toBeLessThan(160);
    }
  });

  it('writes PNG with a palette, or in full colour (lossless) at quality 100', async () => {
    const input = await noise(200, 100).png().toBuffer();
    const palette = await convert(input, { format: 'png' });
    expect((await sharp(palette.data).metadata()).isPalette).toBe(true);

    const full = await convert(input, { format: 'png', quality: 100 });
    expect((await sharp(full.data).metadata()).isPalette).toBe(false);
    expect((await sharp(full.data).raw().toBuffer()).equals(await sharp(input).raw().toBuffer())).toBe(true);
  });

  it('rejects data that is not an image', async () => {
    await expect(convert(Buffer.from('not an image'), { format: 'webp' })).rejects.toThrow(/unsupported image format/);
  });
});
