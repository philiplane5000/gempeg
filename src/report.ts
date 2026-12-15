import { styleText } from 'node:util';
import type { ConvertResult } from './convert.ts';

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

export function formatWarning(message: string): string {
  return `${styleText('yellow', 'warning')} ${message}`;
}

export function formatError(message: string): string {
  return `${styleText('red', 'error')} ${message}`;
}
