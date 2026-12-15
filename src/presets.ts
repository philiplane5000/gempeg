import type { WebpOptions } from 'sharp';

// Mirrors docs/WEB-DEFAULTS.md. Change both together.

/** Output formats the converter can write. AVIF, JPEG and PNG arrive in session 6. */
export const OUTPUT_FORMATS = ['webp'] as const;
export type OutputFormat = (typeof OUTPUT_FORMATS)[number];
export const DEFAULT_FORMAT: OutputFormat = 'webp';

/** "Optimize for web" encoder settings. Quality 80 showed no visible loss on site images at 1:1. */
export const WEBP_SETTINGS = {
  quality: 80,
  effort: 6,
  smartSubsample: true,
} as const satisfies WebpOptions;

/** Starting quality offered when the user answers "No" to "Optimize for web?". */
export const CUSTOM_QUALITY = 90;

/**
 * Maximum output widths, named after www.gia.edu slots and sized for 2x screens
 * (measurements in docs/SITE-AUDIT.md). `original` keeps the input's size.
 */
export const WIDTH_PRESETS = {
  hero: { width: 1920, slot: 'Full-width hero banner, desktop source' },
  'hero-mobile': { width: 960, slot: 'Hero banner, mobile source (up to 767 px)' },
  content: { width: 1280, slot: 'Images in the article body' },
  card: { width: 640, slot: '16:9 cards and thumbnails' },
  original: { width: undefined, slot: "Keeps the input's size" },
} as const satisfies Record<string, { width: number | undefined; slot: string }>;
export type WidthPreset = keyof typeof WIDTH_PRESETS;
export const WIDTH_PRESET_NAMES = Object.keys(WIDTH_PRESETS) as WidthPreset[];

/** `hero` is also a safe cap: no slot on the site is wider than 1920 px. */
export const DEFAULT_PRESET: WidthPreset = 'hero';

export const DEFAULT_OUT_DIR = 'optimized';
