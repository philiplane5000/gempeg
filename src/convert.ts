import sharp, { type Sharp } from 'sharp';
import { type OutputFormat, WEBP_SETTINGS } from './presets.ts';

export interface ConvertOptions {
  format: OutputFormat;
  /** Maximum width in px. Narrower images are never upscaled. Undefined keeps the input's size. */
  width?: number | undefined;
  /** Encoder quality from 1 to 100. Undefined uses the format's web default. */
  quality?: number | undefined;
  /** Keep EXIF, XMP, IPTC and the ICC profile instead of removing them. The EXIF orientation is still applied. */
  keepMetadata?: boolean | undefined;
}

export interface ImageInfo {
  format: string;
  width: number;
  height: number;
  /** Bytes */
  size: number;
}

export interface ConvertResult {
  data: Buffer;
  /** Input dimensions after EXIF rotation, so they match what viewers show. */
  input: ImageInfo;
  output: ImageInfo;
  warnings: string[];
}

/**
 * The "optimize for web" pipeline from docs/WEB-DEFAULTS.md: rotate from EXIF, resize without
 * enlarging, then encode. Unless `keepMetadata` is set, sharp's output is sRGB with EXIF, XMP and
 * ICC metadata removed. Pure: takes and returns buffers, with no file or network I/O.
 */
export async function convert(input: Buffer, options: ConvertOptions): Promise<ConvertResult> {
  const meta = await sharp(input).metadata();
  const warnings: string[] = [];
  if ((meta.pages ?? 1) > 1 && (meta.format === 'gif' || meta.format === 'webp')) {
    warnings.push('The input is animated; only its first frame was kept.');
  }

  let pipeline = sharp(input).autoOrient();
  if (options.width !== undefined) {
    pipeline = pipeline.resize({ width: options.width, withoutEnlargement: true });
  }
  if (options.keepMetadata) {
    // autoOrient() has already removed the orientation tag, so kept EXIF can't rotate the image twice.
    pipeline = pipeline.keepMetadata();
  }
  pipeline = encode(pipeline, options);

  const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
  if (data.length >= input.length) {
    const larger = Math.round((data.length / input.length - 1) * 100);
    warnings.push(
      `The output isn't smaller than the input (${larger}% larger), so the original may already be well compressed. It was written anyway.`,
    );
  }

  return {
    data,
    input: {
      format: meta.format ?? 'unknown',
      width: meta.autoOrient?.width ?? meta.width ?? 0,
      height: meta.autoOrient?.height ?? meta.height ?? 0,
      size: input.length,
    },
    output: { format: info.format, width: info.width, height: info.height, size: data.length },
    warnings,
  };
}

function encode(pipeline: Sharp, options: ConvertOptions): Sharp {
  switch (options.format) {
    case 'webp':
      return pipeline.webp({ ...WEBP_SETTINGS, quality: options.quality ?? WEBP_SETTINGS.quality });
  }
}
