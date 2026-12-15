import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { ConvertResult, ImageInfo } from './convert.ts';
import { describeError } from './errors.ts';
import { convertFile } from './job.ts';
import { outputPath } from './output.ts';
import { WIDTH_PRESET_NAMES, WIDTH_PRESETS, type WidthPreset } from './presets.ts';
import type { Options, Settings } from './settings.ts';
import { isImagePath, isUrl, sourceName } from './sources.ts';
import { VERSION } from './version.ts';

/** One image to convert. A list line can give it its own preset or width. */
export interface BatchEntry {
  input: string;
  preset?: WidthPreset;
  width?: number;
  /** Found by scanning a folder rather than named directly. */
  scanned?: boolean;
  /** For scanned images: their folder relative to the scanned one, mirrored under the output folder. */
  subfolder?: string;
}

export interface BatchItem {
  settings: Settings;
  target: string;
}

export type Outcome =
  | { status: 'converted'; item: BatchItem; result: ConvertResult }
  | { status: 'failed'; item: BatchItem; error: string }
  | { status: 'skipped'; item: BatchItem; reason: string };

export interface Totals {
  files: number;
  converted: number;
  failed: number;
  skipped: number;
  /** Bytes in and out, over converted images only */
  before: number;
  after: number;
}

/**
 * Turns arguments into entries. URLs and files pass through (a missing file fails when it's read);
 * folders are scanned recursively for images, skipping hidden files and folders.
 */
export async function expandInputs(inputs: string[]): Promise<BatchEntry[]> {
  const entries: BatchEntry[] = [];
  for (const input of inputs) {
    const info = isUrl(input) ? undefined : await stat(input).catch(() => undefined);
    if (!info?.isDirectory()) {
      entries.push({ input });
      continue;
    }
    const found = (await readdir(input, { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isFile() && isImagePath(entry.name))
      .map((entry) => relative(input, join(entry.parentPath, entry.name)))
      .filter((path) => !path.split(sep).some((part) => part.startsWith('.')))
      .sort();
    if (found.length === 0) throw new Error(`No images found in ${input}`);
    for (const path of found) {
      const folder = dirname(path);
      entries.push({ input: join(input, path), scanned: true, ...(folder === '.' ? {} : { subfolder: folder }) });
    }
  }
  return entries;
}

/**
 * Parses a list file: one URL or path per line, optionally followed by a preset name or a width
 * in px. Blank lines and lines starting with `#` are skipped. Relative paths are relative to the list.
 */
export function parseList(text: string, listPath: string): BatchEntry[] {
  const entries: BatchEntry[] = [];
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;

    let input = line;
    const entry: Omit<BatchEntry, 'input'> = {};
    const split = line.search(/\s+\S+$/);
    const last = split > 0 ? line.slice(split).trim() : '';
    if (/^\d+$/.test(last)) {
      const width = Number(last);
      if (width < 1 || width > 16383) throw new Error(`${listPath}:${index + 1}: width must be from 1 to 16383.`);
      entry.width = width;
      input = line.slice(0, split);
    } else if ((WIDTH_PRESET_NAMES as string[]).includes(last)) {
      entry.preset = last as WidthPreset;
      input = line.slice(0, split);
    }
    entries.push({ input: isUrl(input) || isAbsolute(input) ? input : join(dirname(listPath), input), ...entry });
  }
  return entries;
}

export async function readList(listPath: string): Promise<BatchEntry[]> {
  const text = await readFile(listPath, 'utf8').catch(() => {
    throw new Error(`Can't read the list ${listPath}`);
  });
  return parseList(text, listPath);
}

/**
 * Resolves each entry's settings and output path. Repeated inputs are dropped; images scanned from
 * inside the output folder are skipped; clashing output names get `-1`, `-2` (case-insensitively, as
 * on macOS file systems).
 */
export function planBatch(entries: BatchEntry[], options: Options): BatchItem[] {
  const outDir = resolve(options.out);
  const seen = new Set<string>();
  const taken = new Set<string>();
  const items: BatchItem[] = [];
  for (const entry of entries) {
    const key = isUrl(entry.input) ? entry.input : resolve(entry.input);
    if (seen.has(key)) continue;
    seen.add(key);
    // A folder scan would otherwise pick up the output of an earlier run.
    if (entry.scanned && isInside(key, outDir)) continue;

    const width = entry.width ?? (entry.preset ? WIDTH_PRESETS[entry.preset].width : options.width);
    const folder = entry.subfolder ? join(options.out, entry.subfolder) : options.out;
    const name = sourceName(entry.input);
    let target = outputPath(folder, name, options.format);
    for (let n = 1; taken.has(target.toLowerCase()); n++) target = outputPath(folder, `${name}-${n}`, options.format);
    taken.add(target.toLowerCase());
    items.push({ settings: { ...options, input: entry.input, width }, target });
  }
  return items;
}

/**
 * Converts every item, `concurrency` at a time. A failure doesn't stop the others. Targets in `skip`
 * are reported as skipped. `onOutcome` fires as each one finishes.
 */
export async function runBatch(
  items: BatchItem[],
  {
    concurrency = availableParallelism(),
    skip = new Set<string>(),
    onOutcome,
  }: { concurrency?: number; skip?: Set<string>; onOutcome?: (outcome: Outcome) => void } = {},
): Promise<Outcome[]> {
  const outcomes: Outcome[] = new Array(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    for (let index = next++; index < items.length; index = next++) {
      const item = items[index] as BatchItem;
      let outcome: Outcome;
      if (skip.has(item.target)) {
        outcome = { status: 'skipped', item, reason: 'already exists' };
      } else {
        try {
          const { result } = await convertFile(item.settings, { target: item.target });
          outcome = { status: 'converted', item, result };
        } catch (error) {
          outcome = { status: 'failed', item, error: describeError(error) };
        }
      }
      outcomes[index] = outcome;
      onOutcome?.(outcome);
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, worker));
  return outcomes;
}

function isInside(path: string, folder: string): boolean {
  const rel = relative(folder, path);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

export function totalsOf(outcomes: Outcome[]): Totals {
  const totals: Totals = { files: outcomes.length, converted: 0, failed: 0, skipped: 0, before: 0, after: 0 };
  for (const outcome of outcomes) {
    totals[outcome.status]++;
    if (outcome.status === 'converted') {
      totals.before += outcome.result.input.size;
      totals.after += outcome.result.output.size;
    }
  }
  return totals;
}

/** Writes a JSON report of a run: totals plus one record per image. */
export async function writeReport(path: string, outcomes: Outcome[], totals: Totals): Promise<void> {
  const size = (info: ImageInfo) => ({ format: info.format, width: info.width, height: info.height, bytes: info.size });
  const report = {
    tool: `gempeg ${VERSION}`,
    createdAt: new Date().toISOString(),
    totals,
    items: outcomes.map((outcome) => ({
      input: outcome.item.settings.input,
      output: outcome.item.target,
      status: outcome.status,
      ...(outcome.status === 'converted'
        ? { before: size(outcome.result.input), after: size(outcome.result.output), warnings: outcome.result.warnings }
        : {}),
      ...(outcome.status === 'failed' ? { error: outcome.error } : {}),
      ...(outcome.status === 'skipped' ? { reason: outcome.reason } : {}),
    })),
  };
  await writeFile(path, `${JSON.stringify(report, null, 2)}\n`);
}
