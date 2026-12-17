import { isAbsolute, relative } from 'node:path';
import { styleText } from 'node:util';
import type { AuditedImage, AuditResult, Subtotal } from './audit.ts';
import type { Totals } from './batch.ts';
import type { ImageInfo } from './convert.ts';
import type { JobResult } from './job.ts';
import { FILE_FORMATS } from './presets.ts';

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

export function formatNote(message: string): string {
  return `${styleText('cyan', 'note')} ${message}`;
}

export function formatWarning(message: string): string {
  return `${styleText('yellow', 'warning')} ${message}`;
}

export function formatError(message: string): string {
  return `${styleText('red', 'error')} ${message}`;
}

/**
 * The audit's ranked table: one line per failing image (every image with `all`), largest saving first.
 * `  1 ✗  -284 KiB  321 KiB → 37 KiB  JPEG  1920 → 1350 px  hero  EM-1305_1920x550.jpg  legacy-format, no-srcset`
 */
export function formatAuditTable(result: AuditResult, { all = false }: { all?: boolean } = {}): string[] {
  const rows = result.images
    .map((image, index) => ({ image, rank: index + 1 }))
    .filter(({ image }) => all || image.status === 'fail');
  if (rows.length === 0) return [];
  const header = `${'#'.padStart(3)}    ${'saving'.padStart(8)}  ${'size → WebP'.padEnd(19)}  ${'type'.padEnd(4)}  ${'width → needed'.padEnd(16)}  ${'convert at'.padEnd(11)}  image  findings`;
  return [
    styleText('dim', header),
    ...rows.map(({ image, rank }) =>
      [
        String(rank).padStart(3),
        image.status === 'fail' ? styleText('red', '✗') : styleText('green', '✓'),
        (image.wasted > 0 ? `-${formatBytes(image.wasted)}` : '0').padStart(8),
        `${formatBytes(image.input.size)} → ${formatBytes(image.webp.size)}`.padEnd(19),
        formatLabel(image.input.format).padEnd(4),
        `${image.input.width} → ${image.needed === undefined ? '?' : image.needed} px`.padEnd(16),
        (image.width === undefined ? image.preset : `${image.width} px`).padEnd(11),
        `${shortImageName(image)}${image.findings.length > 0 ? `  ${styleText('yellow', image.findings.join(', '))}` : ''}`,
      ].join('  '),
    ),
  ];
}

/**
 * Totals per viewport (or overall for an HTML scan), third-party images, and what wasn't scored:
 * `mobile: 20 images, 1.2 MiB → 209 KiB at gempeg's presets. 14 fail, saving 980 KiB.`
 */
export function formatAuditTotals(result: AuditResult): string[] {
  const line = (label: string, total: Subtotal) => {
    const noun = total.images === 1 ? 'image' : 'images';
    const fails = total.failing === 0 ? 'none fail' : `${total.failing} fail, saving ${formatBytes(total.wasted)}`;
    return `${label}: ${total.images} ${noun}, ${formatBytes(total.before)} → ${formatBytes(total.after)} at gempeg's presets (${formatChange(total.before, total.after)}). ${fails}.`;
  };
  const lines: string[] = [];
  const viewports = Object.entries(result.totals.byViewport);
  if (viewports.length > 0) {
    for (const [name, total] of viewports) lines.push(line(name, total));
    if (viewports.length > 1) lines.push(line('both', result.totals.all));
  } else {
    lines.push(line('Images', result.totals.all));
  }
  if (result.totals.thirdParty.images > 0) lines.push(line('Of those, third-party', result.totals.thirdParty));
  if (result.skipped.length > 0) {
    const reasons = new Map<string, number>();
    for (const image of result.skipped) reasons.set(image.reason, (reasons.get(image.reason) ?? 0) + 1);
    lines.push(
      `Not scored: ${[...reasons].map(([reason, count]) => (count === 1 ? reason : `${count}× ${reason}`)).join('; ')}.`,
    );
  }
  lines.push(
    result.images.length === 0
      ? 'No images to score.'
      : `An image fails when gempeg would save at least ${formatBytes(result.minSavings)} on it.`,
  );
  return lines;
}

/** The last part of the URL's path, decoded and shortened in the middle, plus the host for third-party images. */
export function shortImageName(image: Pick<AuditedImage, 'url' | 'thirdParty'>, max = 48): string {
  let name = image.url;
  let host = '';
  try {
    const url = new URL(image.url);
    host = url.hostname;
    name = decodeURIComponent(url.pathname.split('/').filter(Boolean).at(-1) ?? url.pathname);
  } catch {
    // keep the URL as it is
  }
  if (name.length > max) name = `${name.slice(0, Math.ceil(max / 2) - 1)}…${name.slice(-Math.floor(max / 2))}`;
  return image.thirdParty ? `${name} (${host})` : name;
}

function formatLabel(format: string): string {
  return format in FILE_FORMATS ? FILE_FORMATS[format as keyof typeof FILE_FORMATS].label : format.toUpperCase();
}
