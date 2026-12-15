import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isErrnoException } from './errors.ts';
import { DEFAULT_FORMAT, FILE_FORMATS, type FileFormat, FORMAT_BY_EXTENSION, type OutputFormat } from './presets.ts';
import { responsiveWidths, type Settings } from './settings.ts';
import { sourceExtension, sourceName } from './sources.ts';

/** For `--format original`: the input's own format, judged by its extension, when gempeg can write it. */
export function originalFormat(input: string): FileFormat | undefined {
  return FORMAT_BY_EXTENSION[sourceExtension(input)];
}

/** The format a file is written in: the chosen one, or for `original` the input's own (WebP if it can't be kept). */
export function fileFormatFor(format: OutputFormat, input: string): FileFormat {
  return format === 'original' ? (originalFormat(input) ?? DEFAULT_FORMAT) : format;
}

/** The formats to write: one, or for a responsive AVIF set, AVIF plus a WebP fallback for the `<picture>`. */
export function formatsFor(settings: Pick<Settings, 'format' | 'input' | 'srcset'>): FileFormat[] {
  const format = fileFormatFor(settings.format, settings.input);
  return format === 'avif' && responsiveWidths(settings) ? ['avif', 'webp'] : [format];
}

/** `<outDir>/<name>`: where an input's files go, before the width suffix and extension. */
export function outputBase(outDir: string, input: string): string {
  return join(outDir, sourceName(input));
}

/** `<base>.<ext>`, or `<base>-<width>w.<ext>` in a responsive set, e.g. optimized/card-320w.webp */
export function targetPath(base: string, format: FileFormat, width?: number): string {
  return `${base}${width === undefined ? '' : `-${width}w`}.${FILE_FORMATS[format].extension}`;
}

/**
 * The files a conversion will write, known before the input is read. A set whose input turns out
 * narrower than its widths writes fewer (see `fitWidths` in job.ts).
 */
export function plannedTargets(settings: Settings, base: string): string[] {
  const widths = responsiveWidths(settings) ?? [undefined];
  return formatsFor(settings).flatMap((format) => widths.map((width) => targetPath(base, format, width)));
}

/** `optimized/photo.webp`, or for a set `optimized/card-{320,480,640}w.{avif,webp}`. */
export function describeTargets(settings: Settings, base: string): string {
  const extensions = formatsFor(settings).map((format) => FILE_FORMATS[format].extension);
  const extension = extensions.length === 1 ? extensions.join('') : `{${extensions.join(',')}}`;
  const widths = responsiveWidths(settings);
  if (widths === undefined) return `${base}.${extension}`;
  return `${base}-${widths.length === 1 ? widths.join('') : `{${widths.join(',')}}`}w.${extension}`;
}

/**
 * Writes every file, creating folders as needed. Unless `overwrite`, it checks that none exists before
 * writing any, so a set is never left half replaced.
 */
export async function writeOutputs(
  files: { path: string; data: Buffer }[],
  { overwrite }: { overwrite: boolean },
): Promise<void> {
  const existing = overwrite ? undefined : files.find((file) => existsSync(file.path));
  if (existing) throw alreadyExists(existing.path);
  for (const file of files) await writeOutput(file.path, file.data, { overwrite });
}

/** Writes the file, creating folders as needed. Refuses to replace an existing file unless `overwrite`. */
export async function writeOutput(path: string, data: Buffer, { overwrite }: { overwrite: boolean }): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  try {
    await writeFile(path, data, { flag: overwrite ? 'w' : 'wx' });
  } catch (error) {
    if (isErrnoException(error) && error.code === 'EEXIST') throw alreadyExists(path);
    throw error;
  }
}

function alreadyExists(path: string): Error {
  return new Error(`${path} already exists. Use --overwrite to replace it.`);
}
