import {
  DEFAULT_FORMAT,
  DEFAULT_OUT_DIR,
  DEFAULT_PRESET,
  type OutputFormat,
  WIDTH_PRESETS,
  type WidthPreset,
} from './presets.ts';

/** What the user gave as an argument or flag. In a terminal, prompts ask for the rest. */
export interface Given {
  input?: string | undefined;
  format?: OutputFormat | undefined;
  preset?: WidthPreset | undefined;
  /** An explicit maximum width; wins over `preset`. */
  width?: number | undefined;
  /** `--srcset`: write a responsive set instead of one file. */
  srcset?: boolean | undefined;
  /** `--widths`: the set's widths, overriding the preset's. Implies `srcset`. */
  widths?: number[] | undefined;
  quality?: number | undefined;
  keepMetadata?: boolean | undefined;
  out?: string | undefined;
  overwrite?: boolean | undefined;
}

/** A responsive set: the files to write and how the snippet describes the slot. */
export interface Srcset {
  /** Widths to write, smallest first. Empty for the `original` preset, which keeps one size. */
  widths: number[];
  /** The snippet's `sizes` attribute: how wide the slot is drawn. */
  sizes: string;
  /** Adds `loading="lazy"` to the snippet, for slots that usually start below the fold. */
  lazy: boolean;
}

/** How to convert, shared by every image in a run. */
export interface Options {
  format: OutputFormat;
  /** Maximum width in px. Undefined keeps the input's size. */
  width: number | undefined;
  /** Set with `--srcset` or `--widths`; undefined writes one file. */
  srcset: Srcset | undefined;
  /** Encoder quality. Undefined uses the format's web default. */
  quality: number | undefined;
  keepMetadata: boolean;
  out: string;
  overwrite: boolean;
}

/** Everything one conversion needs, whether it came from flags, prompts or defaults. */
export interface Settings extends Options {
  input: string;
}

/** Fills anything not given with the "optimize for web" defaults. */
export function optionsWithDefaults(given: Given): Options {
  return {
    format: given.format ?? DEFAULT_FORMAT,
    width: given.width ?? WIDTH_PRESETS[given.preset ?? DEFAULT_PRESET].width,
    srcset: given.srcset || given.widths !== undefined ? srcsetFor(given) : undefined,
    quality: given.quality,
    keepMetadata: given.keepMetadata ?? false,
    out: given.out ?? DEFAULT_OUT_DIR,
    overwrite: given.overwrite ?? false,
  };
}

/** `optionsWithDefaults()` for one input. */
export function withDefaults(given: Given & { input: string }): Settings {
  return { input: given.input, ...optionsWithDefaults(given) };
}

/** The widths of a responsive set, or undefined when writing one file (no `--srcset`, or the `original` preset). */
export function responsiveWidths(options: Pick<Options, 'srcset'>): number[] | undefined {
  return options.srcset !== undefined && options.srcset.widths.length > 0 ? options.srcset.widths : undefined;
}

/** Sorted smallest first, without repeats. */
export function uniqueSorted(widths: readonly number[]): number[] {
  return [...new Set(widths)].sort((a, b) => a - b);
}

/**
 * `--widths` if given, else the preset's set. A custom `--width` is read like a preset's: the 2x width of
 * a slot half as wide. It gets ½, ¾ and the full width (1x, 1.5x and 2x screens).
 */
function srcsetFor(given: Given): Srcset {
  if (given.width !== undefined) {
    const slot = Math.round(given.width / 2);
    return {
      widths: uniqueSorted(given.widths ?? [slot, Math.round(given.width * 0.75), given.width]),
      sizes: `(max-width: ${slot}px) 100vw, ${slot}px`,
      lazy: false,
    };
  }
  const preset = WIDTH_PRESETS[given.preset ?? DEFAULT_PRESET];
  return {
    widths: uniqueSorted(given.widths ?? preset.srcset ?? []),
    sizes: preset.sizes ?? '100vw',
    lazy: preset.lazy,
  };
}
