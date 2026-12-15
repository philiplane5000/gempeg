import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { convert } from '../src/convert.ts';
import { noise, pixelAt, solid, stripes } from './helpers.ts';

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

  it('warns that only the first frame of an animated GIF is kept', async () => {
    const frame = (colour: string) => solid(20, 20, colour).png().toBuffer();
    const input = await sharp([await frame('red'), await frame('blue')], { join: { animated: true } })
      .gif()
      .toBuffer();
    const result = await convert(input, { format: 'webp' });

    expect(result.warnings.join(' ')).toMatch(/animated/);
    expect(result.output).toMatchObject({ width: 20, height: 20 });
  });

  it('rejects data that is not an image', async () => {
    await expect(convert(Buffer.from('not an image'), { format: 'webp' })).rejects.toThrow(/unsupported image format/);
  });
});
