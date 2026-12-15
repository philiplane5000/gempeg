import { isAbsolute, relative } from 'node:path';
import { styleText } from 'node:util';
import type { Totals } from './batch.ts';
import type { ConvertResult } from './convert.ts';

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

/** One line per converted file, e.g. `hero.jpg → optimized/hero.webp  2815×1435 → 1920×979  375 KiB → 103 KiB  (72% smaller)` */
export function formatResult(inputLabel: string, outputLabel: string, result: ConvertResult): string {
  const { input, output } = result;
  const change = formatChange(input.size, output.size);
  const colouredChange = styleText(output.size < input.size ? 'green' : 'yellow', change);
  return [
    `${inputLabel} → ${outputLabel}`,
    `${input.width}×${input.height} → ${output.width}×${output.height}`,
    `${formatBytes(input.size)} → ${formatBytes(output.size)}`,
    `(${colouredChange})`,
  ].join('  ');
}

/** A shorter line for the interactive batch summary: `optimized/hero.webp  1920×550  321 KiB → 37 KiB  (88% smaller)` */
export function formatCompact(outputLabel: string, result: ConvertResult): string {
  const { input, output } = result;
  return [
    outputLabel,
    `${output.width}×${output.height}`,
    `${formatBytes(input.size)} → ${formatBytes(output.size)}`,
    `(${formatChange(input.size, output.size)})`,
  ].join('  ');
}

/** `26 images: 25 converted, 1 failed. 1.6 MiB → 271 KiB (83% smaller)` */
export function formatTotals(totals: Totals): string {
  const counts = [
    `${totals.converted} converted`,
    ...(totals.failed ? [`${totals.failed} failed`] : []),
    ...(totals.skipped ? [`${totals.skipped} skipped`] : []),
  ].join(', ');
  const noun = totals.files === 1 ? 'image' : 'images';
  const bytes = totals.converted
    ? ` ${formatBytes(totals.before)} → ${formatBytes(totals.after)} (${formatChange(totals.before, totals.after)})`
    : '';
  return `${totals.files} ${noun}: ${counts}.${bytes}`;
}

export function formatWarning(message: string): string {
  return `${styleText('yellow', 'warning')} ${message}`;
}

export function formatError(message: string): string {
  return `${styleText('red', 'error')} ${message}`;
}
