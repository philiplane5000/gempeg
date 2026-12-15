import { relative, sep } from 'node:path';
import { convert, type ImageInfo, inspect } from './convert.ts';
import { describeError } from './errors.ts';
import { formatsFor, originalFormat, outputBase, targetPath, writeOutputs } from './output.ts';
import type { FileFormat } from './presets.ts';
import { displayPath } from './report.ts';
import { responsiveWidths, type Settings } from './settings.ts';
import { snippet } from './snippet.ts';
import { isUrl, readSource } from './sources.ts';

/** A file the job wrote. */
export interface WrittenFile extends ImageInfo {
  path: string;
}

export interface JobResult {
  /** The input as given: a path or URL */
  label: string;
  input: ImageInfo;
  /** One file, or with `--srcset` one per width and format */
  outputs: WrittenFile[];
  /** Each said once, even when it applies to several files */
  warnings: string[];
  /** With `--srcset`: the `<img>` or `<picture>` markup for the set */
  snippet: string | undefined;
}

export interface JobHooks {
  /** Called as the job moves to a new step, e.g. to update a spinner. */
  onStep?: (message: string) => void;
  /** Output path without extension. Defaults to `<out>/<name>`; batches pass their own to keep names unique. */
  base?: string;
}

/**
 * Reads or downloads one image, converts it into one file or a responsive set, and writes it. The same
 * for flags and prompts. Nothing is written unless every file converts, and, without `overwrite`, none exists.
 */
export async function convertFile(settings: Settings, { onStep, base }: JobHooks = {}): Promise<JobResult> {
  if (isUrl(settings.input)) onStep?.(`Downloading ${settings.input}`);
  const source = await readSource(settings.input);
  onStep?.(`Converting ${displayPath(source.label)}`);
  const fail = (error: unknown): never => {
    throw new Error(`${source.label}: ${describeError(error)}`);
  };

  const input = await inspect(source.data).catch(fail);
  const warnings = new Set<string>();
  if (settings.format === 'original' && originalFormat(settings.input) === undefined) {
    warnings.add('Only JPEG, PNG, WebP, AVIF and GIF can be kept, so this was written as WebP.');
  }
  const requested = responsiveWidths(settings);
  if (settings.srcset !== undefined && requested === undefined) {
    warnings.add('The original preset keeps one size, so no srcset was made.');
  }
  const widths = requested === undefined ? [settings.width] : fitWidths(requested, input.width);
  if (requested !== undefined && widths.length < requested.length) {
    warnings.add(`The input is only ${input.width} px wide, so the set stops at ${input.width}w.`);
  }

  const formats = formatsFor(settings);
  const at = base ?? outputBase(settings.out, settings.input);
  const files: { path: string; format: FileFormat; data: Buffer; info: ImageInfo }[] = [];
  for (const format of formats) {
    for (const width of widths) {
      const result = await convert(source.data, {
        format,
        width,
        // An AVIF set's WebP fallback keeps WebP's own web quality: the scales don't match.
        quality: format === formats[0] ? settings.quality : undefined,
        keepMetadata: settings.keepMetadata,
      }).catch(fail);
      for (const warning of result.warnings) warnings.add(warning);
      const path = targetPath(at, format, requested === undefined ? undefined : width);
      files.push({ path, format, data: result.data, info: result.output });
    }
  }
  await writeOutputs(files, { overwrite: settings.overwrite });

  const outputs = files.map(({ path, info }) => ({ path, ...info }));
  const sets = formats.map((format) => ({
    format,
    files: files
      .filter((file) => file.format === format)
      .map(({ path, info }) => ({ path: relative(settings.out, path).split(sep).join('/'), ...info })),
  }));
  return {
    label: source.label,
    input,
    outputs,
    warnings: [...warnings],
    snippet: requested === undefined || settings.srcset === undefined ? undefined : snippet(sets, settings.srcset),
  };
}

/**
 * The widths a set gets from an input `inputWidth` px wide. Nothing is upscaled, so widths beyond the
 * input are dropped and the input's own width takes their place.
 */
export function fitWidths(requested: readonly number[], inputWidth: number): number[] {
  const fit = requested.filter((width) => width <= inputWidth);
  return fit.length < requested.length && !fit.includes(inputWidth) ? [...fit, inputWidth] : fit;
}
