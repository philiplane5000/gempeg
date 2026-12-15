import { isAbsolute, relative } from 'node:path';
import { styleText } from 'node:util';
import type { Totals } from './batch.ts';
import type { ImageInfo } from './convert.ts';
import type { JobResult } from './job.ts';

/** A path relative to `cwd` when it's inside it (`photo.jpg`), otherwise unchanged. */
export function displayPath(path: string, cwd: string = process.cwd()): string {
  if (!isAbsolute(path)) return path;
  const inside = relative(cwd, path);
  return inside && !inside.startsWith('..') && !isAbsolute(inside) ? inside : path;
}

/** 1023 B, 9.8 KiB, 37 KiB, 2.4 MiB: the binary units Lighthouse reports in. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KiB', 'MiB', 'GiB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/** "88% smaller", "same size" or "3% larger" */
export function formatChange(before: number, after: number): string {
  if (after === before) return 'same size';
  const percent = Math.round(Math.abs(1 - after / before) * 100);
  if (after < before) return percent === 0 ? 'under 1% smaller' : `${percent}% smaller`;
  return percent === 0 ? 'under 1% larger' : `${percent}% larger`;
}

/** One line per written file, e.g. `hero.jpg → optimized/hero.webp  2815×1435 → 1920×979  375 KiB → 103 KiB  (72% smaller)` */
export function formatResult(inputLabel: string, input: ImageInfo, outputLabel: string, output: ImageInfo): string {
  const change = formatChange(input.size, output.size);
  const colouredChange = styleText(output.size < input.size ? 'green' : 'yellow', change);
  return [
    `${inputLabel} → ${outputLabel}`,
    `${input.width}×${input.height} → ${output.width}×${output.height}`,
    `${formatBytes(input.size)} → ${formatBytes(output.size)}`,
    `(${colouredChange})`,
  ].join('  ');
}

/** `formatResult()` for each file a job wrote, with paths shortened for display. */
export function formatJob(job: JobResult): string[] {
  return job.outputs.map((output) => formatResult(displayPath(job.label), job.input, displayPath(output.path), output));
}

/** A shorter line for the interactive batch summary: `optimized/hero.webp  1920×550  321 KiB → 37 KiB  (88% smaller)` */
export function formatCompact(outputLabel: string, input: ImageInfo, output: ImageInfo): string {
  return [
    outputLabel,
    `${output.width}×${output.height}`,
    `${formatBytes(input.size)} → ${formatBytes(output.size)}`,
    `(${formatChange(input.size, output.size)})`,
  ].join('  ');
}

/**
 * `26 images: 25 converted, 1 failed. 1.6 MiB → 271 KiB (83% smaller)`. With --srcset each image becomes
 * several files, so the sum isn't a saving: `3 images: 3 converted into 9 files. 1.2 MiB → 410 KiB in all.`
 */
export function formatTotals(totals: Totals): string {
  const sets = totals.written > totals.converted;
  const counts = [
    `${totals.converted} converted${sets ? ` into ${totals.written} files` : ''}`,
    ...(totals.failed ? [`${totals.failed} failed`] : []),
    ...(totals.skipped ? [`${totals.skipped} skipped`] : []),
  ].join(', ');
  const noun = totals.images === 1 ? 'image' : 'images';
  const sizes = `${formatBytes(totals.before)} → ${formatBytes(totals.after)}`;
  const bytes = !totals.converted
    ? ''
    : sets
      ? ` ${sizes} in all.`
      : ` ${sizes} (${formatChange(totals.before, totals.after)})`;
  return `${totals.images} ${noun}: ${counts}.${bytes}`;
}

export function formatWarning(message: string): string {
  return `${styleText('yellow', 'warning')} ${message}`;
}

export function formatError(message: string): string {
  return `${styleText('red', 'error')} ${message}`;
}
