import sharp, { type Metadata, type Sharp } from 'sharp';
import {
  AVIF_SETTINGS,
  FILE_FORMATS,
  type FileFormat,
  GIF_SETTINGS,
  JPEG_BACKGROUND,
  JPEG_SETTINGS,
  PNG_LOSSLESS,
  PNG_SETTINGS,
  WEBP_SETTINGS,
} from './presets.ts';

export interface ConvertOptions {
  format: FileFormat;
  /** Maximum width in px. Narrower images are never upscaled. Undefined keeps the input's size. */
  width?: number | undefined;
  /**
   * Encoder quality from 1 to 100. Undefined uses the format's web default. For PNG it is the palette
   * quality, and 100 writes full colour (lossless). GIF ignores it.
   */
  quality?: number | undefined;
  /** Keep EXIF, XMP, IPTC and the ICC profile instead of removing them. The EXIF orientation is still applied. */
  keepMetadata?: boolean | undefined;
}

export interface ImageInfo {
  /** jpeg, png, webp, avif, gif, … */
  format: string;
  width: number;
  /** Of one frame, for animations */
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

/** Format and dimensions of an image as viewers show it: after EXIF rotation, and one frame of an animation. */
export async function inspect(input: Buffer): Promise<ImageInfo> {
  return infoOf(await sharp(input).metadata(), input.length);
}

/**
 * The "optimize for web" pipeline from docs/WEB-DEFAULTS.md: rotate from EXIF, resize without
 * enlarging, then encode. Unless `keepMetadata` is set, sharp's output is sRGB with EXIF, XMP and
 * ICC metadata removed. Animated GIF and WebP inputs stay animated in WebP and GIF output; other
 * formats get the first frame. Pure: takes and returns buffers, with no file or network I/O.
 */
export async function convert(input: Buffer, options: ConvertOptions): Promise<ConvertResult> {
  const meta = await sharp(input).metadata();
  const warnings: string[] = [];
  const target = FILE_FORMATS[options.format];
  const animatedInput = (meta.pages ?? 1) > 1 && (meta.format === 'gif' || meta.format === 'webp');
  // Loading every frame for a format that can't animate would write them stacked into one tall image.
  const animated = animatedInput && target.animated;
  if (animatedInput && !animated) {
    warnings.push(`The input is animated and ${target.label} can't be, so only its first frame was kept.`);
  }

  let pipeline = sharp(input, { animated }).autoOrient();
  if (options.width !== undefined) {
    pipeline = pipeline.resize({ width: options.width, withoutEnlargement: true });
  }
  if (options.keepMetadata) {
    // autoOrient() has already removed the orientation tag, so kept EXIF can't rotate the image twice.
    pipeline = pipeline.keepMetadata();
  }
  pipeline = encode(pipeline, options);

  const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
  // An animation is encoded as its frames stacked vertically; pageHeight is one frame.
  const output = {
    format: options.format,
    width: info.width,
    height: info.pageHeight ?? info.height,
    size: data.length,
  };
  if (data.length >= input.length) {
    const larger = Math.round((data.length / input.length - 1) * 100);
    warnings.push(
      `The ${output.width}×${output.height} ${target.label} isn't smaller than the input (${larger}% larger), so the original may already be well compressed. It was written anyway.`,
    );
  }

  return { data, input: infoOf(meta, input.length), output, warnings };
}

function encode(pipeline: Sharp, { format, quality }: ConvertOptions): Sharp {
  switch (format) {
    case 'webp':
      return pipeline.webp({ ...WEBP_SETTINGS, quality: quality ?? WEBP_SETTINGS.quality });
    case 'avif':
      return pipeline.avif({ ...AVIF_SETTINGS, quality: quality ?? AVIF_SETTINGS.quality });
    case 'jpeg':
      return pipeline
        .flatten({ background: JPEG_BACKGROUND })
        .jpeg({ ...JPEG_SETTINGS, quality: quality ?? JPEG_SETTINGS.quality });
    case 'png':
      if (quality === 100) return pipeline.png(PNG_LOSSLESS);
      return pipeline.png(quality === undefined ? PNG_SETTINGS : { ...PNG_SETTINGS, quality });
    case 'gif':
      return pipeline.gif(GIF_SETTINGS);
  }
}

function infoOf(meta: Metadata, size: number): ImageInfo {
  return {
    // sharp reports AVIF as HEIF compressed with AV1.
    format: meta.format === 'heif' && meta.compression === 'av1' ? 'avif' : (meta.format ?? 'unknown'),
    width: meta.autoOrient?.width ?? meta.width ?? 0,
    height: meta.autoOrient?.height ?? meta.height ?? 0,
    size,
  };
}
