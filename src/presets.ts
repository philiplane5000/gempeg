import type { AvifOptions, GifOptions, JpegOptions, PngOptions, WebpOptions } from 'sharp';

// Mirrors docs/WEB-DEFAULTS.md. Change both together.

/** Output format choices. `original` keeps each input's own format where gempeg can write it. */
export const OUTPUT_FORMATS = ['webp', 'avif', 'jpeg', 'png', 'original'] as const;
export type OutputFormat = (typeof OUTPUT_FORMATS)[number];
/** Also what `original` writes when it can't keep the input's format. */
export const DEFAULT_FORMAT = 'webp' satisfies OutputFormat;

/** A format a file is actually written in. GIF only comes from `original` with a GIF input. */
export type FileFormat = Exclude<OutputFormat, 'original'> | 'gif';

/** "Optimize for web" encoder settings. Quality 80 showed no visible loss on site images at 1:1. */
export const WEBP_SETTINGS = {
  quality: 80,
  effort: 6,
  smartSubsample: true,
} as const satisfies WebpOptions;

/** sharp's defaults: 35–45% smaller than WebP at quality 80 on site images, and about twice as slow. */
export const AVIF_SETTINGS = { quality: 50, effort: 4 } as const satisfies AvifOptions;

/** For slots that must stay JPEG. Transparency is flattened onto white. */
export const JPEG_SETTINGS = { quality: 80, mozjpeg: true } as const satisfies JpegOptions;
export const JPEG_BACKGROUND = '#ffffff';

/** A palette of up to 256 colours, for flat graphics. Quality 100 writes full colour (lossless) instead. */
export const PNG_SETTINGS = { palette: true, compressionLevel: 9 } as const satisfies PngOptions;
export const PNG_LOSSLESS = { compressionLevel: 9, adaptiveFiltering: true } as const satisfies PngOptions;

/** sharp's defaults. GIF is only written when `original` keeps a GIF. */
export const GIF_SETTINGS = {} as const satisfies GifOptions;

interface FileFormatInfo {
  label: string;
  extension: string;
  /** For the snippet's `<source type>` */
  mime: string;
  /** Whether the format can hold an animation */
  animated: boolean;
}

export const FILE_FORMATS = {
  webp: { label: 'WebP', extension: 'webp', mime: 'image/webp', animated: true },
  avif: { label: 'AVIF', extension: 'avif', mime: 'image/avif', animated: false },
  jpeg: { label: 'JPEG', extension: 'jpg', mime: 'image/jpeg', animated: false },
  png: { label: 'PNG', extension: 'png', mime: 'image/png', animated: false },
  gif: { label: 'GIF', extension: 'gif', mime: 'image/gif', animated: true },
} as const satisfies Record<FileFormat, FileFormatInfo>;

interface FormatChoice {
  label: string;
  /** A short description for the format question and `--help` */
  note: string;
  /** What "Optimize for web" means for the format */
  web: string;
  customQuality: number;
}

/**
 * Each choice as the prompts and `--help` describe it. `customQuality` is where the quality starts when
 * the user answers No to "Optimize for web?": 10 above the web default. For PNG it is 100, full colour
 * (lossless), so the question isn't asked.
 */
export const FORMAT_CHOICES: Record<OutputFormat, FormatChoice> = {
  webp: {
    label: 'WebP',
    note: 'works in every browser',
    web: `quality ${WEBP_SETTINGS.quality}`,
    customQuality: WEBP_SETTINGS.quality + 10,
  },
  avif: {
    label: 'AVIF',
    note: 'smaller than WebP, slower to encode',
    web: `quality ${AVIF_SETTINGS.quality}`,
    customQuality: AVIF_SETTINGS.quality + 10,
  },
  jpeg: {
    label: 'JPEG',
    note: 'where a JPEG is required; transparency becomes white',
    web: `quality ${JPEG_SETTINGS.quality}`,
    customQuality: JPEG_SETTINGS.quality + 10,
  },
  png: {
    label: 'PNG',
    note: 'flat graphics; quality 100 keeps every colour',
    web: '256-colour palette',
    customQuality: 100,
  },
  original: {
    label: 'Same as the input',
    note: 'JPEG stays JPEG, PNG stays PNG; others become WebP',
    web: "each format's web settings",
    customQuality: WEBP_SETTINGS.quality + 10,
  },
};

/** What `original` writes for each input extension. Anything else (TIFF, SVG, no extension) becomes WebP. */
export const FORMAT_BY_EXTENSION: Readonly<Record<string, FileFormat>> = {
  '.jpg': 'jpeg',
  '.jpeg': 'jpeg',
  '.png': 'png',
  '.webp': 'webp',
  '.avif': 'avif',
  '.gif': 'gif',
};

/**
 * Maximum output widths, named after www.gia.edu slots and sized for 2x screens
 * (measurements in docs/SITE-AUDIT.md). `original` keeps the input's size.
 *
 * For `--srcset`: `srcset` is the widths written (1x, 1.5x and 2x of the slot where that fits), `sizes`
 * is how wide the slot is drawn, and `lazy` adds `loading="lazy"` to the snippet for slots that usually
 * start below the fold.
 */
export const WIDTH_PRESETS = {
  hero: {
    width: 1920,
    slot: 'Full-width hero banner, desktop source',
    srcset: [960, 1280, 1920],
    sizes: '100vw',
    lazy: false,
  },
  'hero-mobile': {
    width: 960,
    slot: 'Hero banner, mobile source (up to 767 px)',
    srcset: [640, 960],
    sizes: '100vw',
    lazy: false,
  },
  content: {
    width: 1280,
    slot: 'Images in the article body',
    srcset: [640, 960, 1280],
    sizes: '(max-width: 767px) 100vw, 636px',
    lazy: true,
  },
  card: {
    width: 640,
    slot: '16:9 cards and thumbnails',
    srcset: [320, 480, 640],
    sizes: '(max-width: 767px) 100vw, 320px',
    lazy: true,
  },
  original: { width: undefined, slot: "Keeps the input's size", srcset: undefined, sizes: undefined, lazy: false },
} as const satisfies Record<
  string,
  {
    width: number | undefined;
    slot: string;
    srcset: readonly number[] | undefined;
    sizes: string | undefined;
    lazy: boolean;
  }
>;
export type WidthPreset = keyof typeof WIDTH_PRESETS;
export const WIDTH_PRESET_NAMES = Object.keys(WIDTH_PRESETS) as WidthPreset[];

/** `hero` is also a safe cap: no slot on the site is wider than 1920 px. */
export const DEFAULT_PRESET: WidthPreset = 'hero';

export const DEFAULT_OUT_DIR = 'optimized';

/** The widest image sharp's encoders accept (WebP's limit). */
export const MAX_WIDTH = 16383;

/**
 * The narrowest preset that covers `needed` px, for `gempeg audit`: `card` up to 640, `hero-mobile` up
 * to 960, `content` up to 1280, else `hero` (which also caps anything wider).
 */
export function suggestPreset(needed: number): WidthPreset {
  const sized = WIDTH_PRESET_NAMES.flatMap((name) => {
    const { width } = WIDTH_PRESETS[name];
    return width === undefined ? [] : [{ name, width }];
  }).sort((a, b) => a.width - b.width);
  return (sized.find(({ width }) => width >= needed) ?? sized.at(-1))?.name ?? DEFAULT_PRESET;
}
