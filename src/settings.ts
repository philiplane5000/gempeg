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
  quality?: number | undefined;
  keepMetadata?: boolean | undefined;
  out?: string | undefined;
  overwrite?: boolean | undefined;
}

/** How to convert, shared by every image in a run. */
export interface Options {
  format: OutputFormat;
  /** Maximum width in px. Undefined keeps the input's size. */
  width: number | undefined;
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
