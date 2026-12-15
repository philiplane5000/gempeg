#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Command, InvalidArgumentError, Option } from 'commander';
import {
  type BatchEntry,
  expandInputs,
  type Outcome,
  planBatch,
  readList,
  runBatch,
  totalsOf,
  writeReport,
} from './batch.ts';
import { describeError } from './errors.ts';
import { convertFile, type JobResult } from './job.ts';
import { plannedTargets } from './output.ts';
import {
  AVIF_SETTINGS,
  DEFAULT_FORMAT,
  DEFAULT_OUT_DIR,
  DEFAULT_PRESET,
  FORMAT_CHOICES,
  MAX_WIDTH,
  OUTPUT_FORMATS,
  type OutputFormat,
  WEBP_SETTINGS,
  WIDTH_PRESET_NAMES,
  WIDTH_PRESETS,
  type WidthPreset,
} from './presets.ts';
import {
  askForBatchOptions,
  askForSettings,
  askReplaceExisting,
  begin,
  Cancelled,
  confirmBatch,
  showBatchResult,
  showCancelled,
  showDeclined,
  showError,
  showResult,
  withSpinner,
} from './prompts.ts';
import { displayPath, formatCompact, formatError, formatJob, formatTotals, formatWarning } from './report.ts';
import { type Given, optionsWithDefaults, uniqueSorted, withDefaults } from './settings.ts';
import { isUrl } from './sources.ts';
import { VERSION } from './version.ts';

interface CliOptions {
  format: OutputFormat;
  preset: WidthPreset;
  width?: number;
  srcset?: boolean;
  widths?: number[];
  quality?: number;
  keepMetadata?: boolean;
  out: string;
  overwrite?: boolean;
  yes?: boolean;
  list?: string;
  report?: string;
}

/** What to convert: arguments plus an optional list file and report path. */
interface Job {
  inputs: string[];
  list: string | undefined;
  report: string | undefined;
}

function wholeNumber(label: string, min: number, max: number) {
  return (value: string): number => {
    const number = Number(value);
    if (!Number.isInteger(number) || number < min || number > max) {
      throw new InvalidArgumentError(`${label} must be a whole number from ${min} to ${max}.`);
    }
    return number;
  };
}

/** `--widths 640,960,1280` */
function widthList(value: string): number[] {
  const widths = value.split(',').map((part) => Number(part.trim()));
  if (widths.some((width) => !Number.isInteger(width) || width < 1 || width > MAX_WIDTH)) {
    throw new InvalidArgumentError(`--widths must be whole numbers from 1 to ${MAX_WIDTH}, separated by commas.`);
  }
  return uniqueSorted(widths);
}

const extraHelp = [
  'Formats:',
  ...OUTPUT_FORMATS.map((format) => {
    const { note, web } = FORMAT_CHOICES[format];
    return `  ${format.padEnd(10)} ${note} (${web})${format === DEFAULT_FORMAT ? ' (default)' : ''}`;
  }),
  '',
  'Presets:       max width  --srcset widths',
  ...WIDTH_PRESET_NAMES.map((name) => {
    const { width, slot, srcset } = WIDTH_PRESETS[name];
    const size = width === undefined ? '-' : `${width} px`;
    const set = srcset === undefined ? '-' : srcset.join(', ');
    return `  ${name.padEnd(12)} ${size.padStart(7)}    ${set.padEnd(16)} ${slot}${name === DEFAULT_PRESET ? ' (default)' : ''}`;
  }),
  '',
  '--srcset writes each image at several widths, as <name>-<width>w.<ext>, and prints an <img srcset sizes>',
  'snippet to paste. AVIF sets also get WebP files and a <picture>. A custom --width w gives w/2, 3w/4 and w.',
  '',
  'Several images, a folder (scanned recursively; sub-folders are kept under --out) or a --list file',
  'convert as a batch. List files hold one URL or path per line, optionally followed by a preset or',
  'a width in px; lines starting with # are comments.',
  '',
  'In a terminal, gempeg asks for anything you leave out; --yes uses the defaults instead.',
  'Without a terminal (scripts, CI) it never asks, and an image or --list is required.',
].join('\n');

const program = new Command()
  .name('gempeg')
  .description('Convert and resize images into web-optimized files, WebP by default.')
  .version(VERSION, '-v, --version', 'print the version')
  .helpOption('-h, --help', 'show this help')
  .argument('[images...]', 'image files, folders or http(s) URLs: JPEG, PNG, WebP, AVIF, GIF, TIFF or SVG')
  .option('-l, --list <file>', 'convert the images listed in a text file, one per line')
  .addOption(new Option('-f, --format <format>', 'output format').choices(OUTPUT_FORMATS).default(DEFAULT_FORMAT))
  .addOption(
    new Option('-p, --preset <name>', 'width preset, listed below').choices(WIDTH_PRESET_NAMES).default(DEFAULT_PRESET),
  )
  .option('-w, --width <px>', 'maximum width in px; overrides --preset', wholeNumber('--width', 1, MAX_WIDTH))
  .option('--srcset', "write a responsive set at the preset's widths and print an <img srcset> snippet")
  .option('--widths <list>', 'widths for the set, e.g. 640,960,1280 (implies --srcset)', widthList)
  .option(
    '-q, --quality <1-100>',
    `encoder quality (default: ${WEBP_SETTINGS.quality}, AVIF ${AVIF_SETTINGS.quality}; formats below)`,
    wholeNumber('--quality', 1, 100),
  )
  .option('--keep-metadata', 'keep EXIF, XMP and colour-profile metadata (removed by default)')
  .option('-o, --out <dir>', 'output folder', DEFAULT_OUT_DIR)
  .option('--overwrite', 'replace files that already exist in the output folder')
  .option('--report <file>', 'write a JSON report of the results')
  .option('-y, --yes', "don't ask: use the defaults for anything not given")
  .addHelpText('after', `\n${extraHelp}`)
  .action(async (images: string[], options: CliOptions) => {
    // Options with defaults always have a value, so only count the ones typed on the command line.
    const typed = (name: keyof CliOptions) => program.getOptionValueSource(name) === 'cli';
    const given: Given = {
      format: typed('format') ? options.format : undefined,
      preset: typed('preset') ? options.preset : undefined,
      width: options.width,
      srcset: options.srcset,
      widths: options.widths,
      quality: options.quality,
      keepMetadata: options.keepMetadata,
      out: typed('out') ? options.out : undefined,
      overwrite: options.overwrite,
    };
    const job: Job = { inputs: images, list: options.list, report: options.report };
    const interactive = options.yes !== true && process.stdin.isTTY === true && process.stdout.isTTY === true;

    if (await isBatch(job)) {
      process.exitCode = interactive ? await batchInteractive(given, job) : await batchPlain(given, job);
    } else {
      const single = { ...given, input: images[0] };
      process.exitCode = interactive ? await singleInteractive(single) : await singlePlain(single);
    }
  });

/** Several inputs, a folder, a list or a report: anything beyond one file or URL. */
async function isBatch({ inputs, list, report }: Job): Promise<boolean> {
  if (inputs.length > 1 || list !== undefined || report !== undefined) return true;
  const [only] = inputs;
  if (only === undefined || isUrl(only)) return false;
  return (await stat(only).catch(() => undefined))?.isDirectory() === true;
}

async function entriesFor({ inputs, list }: Job): Promise<BatchEntry[]> {
  return [...(await expandInputs(inputs)), ...(list === undefined ? [] : await readList(list))];
}

/** Never prompts: one line per file, for scripts and CI. Returns the exit code. */
async function singlePlain(given: Given): Promise<number> {
  if (given.input === undefined) {
    console.error(
      formatError(
        'No image given. Pass a file, folder or URL (gempeg photo.jpg), or --list, or run gempeg in a terminal to be asked. See gempeg --help.',
      ),
    );
    return 1;
  }
  try {
    const job = await convertFile(withDefaults({ ...given, input: given.input }));
    for (const line of formatJob(job)) console.log(line);
    for (const warning of job.warnings) console.error(formatWarning(warning));
    if (job.snippet !== undefined) console.log(`\n${job.snippet}`);
    return 0;
  } catch (error) {
    console.error(formatError(describeError(error)));
    return 1;
  }
}

/** In a terminal: asks for whatever the flags left out, then converts behind a spinner. Returns the exit code. */
async function singleInteractive(given: Given): Promise<number> {
  begin();
  try {
    const settings = await askForSettings(given);
    if (settings === undefined) {
      showDeclined();
      return 0;
    }
    const job = await withSpinner(`Converting ${displayPath(settings.input)}`, 'Converted', (update) =>
      convertFile(settings, { onStep: update }),
    );
    showResult(formatJob(job), job.warnings, job.snippet);
    return 0;
  } catch (error) {
    return interactiveFailure(error);
  }
}

/**
 * Never prompts: a line per file as each image finishes, then any snippets, then the totals.
 * Exit code 1 if any image failed.
 */
async function batchPlain(given: Given, job: Job): Promise<number> {
  try {
    const items = planBatch(await entriesFor(job), given);
    if (items.length === 0) throw new Error('Nothing to convert.');
    const outcomes = await runBatch(items, {
      onOutcome: (outcome) => {
        const label = displayPath(outcome.item.settings.input);
        if (outcome.status === 'converted') {
          for (const line of formatJob(outcome.result)) console.log(line);
          for (const warning of outcome.result.warnings) console.error(formatWarning(`${label}: ${warning}`));
        } else if (outcome.status === 'failed') {
          console.error(formatError(outcome.error));
        }
      },
    });
    for (const { label, html } of snippetsOf(outcomes)) console.log(`\n<!-- ${label} -->\n${html}`);
    return await finishBatch(outcomes, job, (total) => console.log(total));
  } catch (error) {
    console.error(formatError(describeError(error)));
    return 1;
  }
}

/** In a terminal: asks for the shared options, what to do with existing files, then converts with progress. */
async function batchInteractive(given: Given, job: Job): Promise<number> {
  begin();
  try {
    const entries = await entriesFor(job);
    const allSized = entries.every((entry) => entry.preset !== undefined || entry.width !== undefined);
    const { given: answers, asked } = await askForBatchOptions(given, { count: entries.length, allSized });
    const options = optionsWithDefaults(answers);
    const items = planBatch(entries, answers);
    if (items.length === 0) throw new Error('Nothing to convert.');

    const skip = new Set<string>();
    const existing = options.overwrite
      ? []
      : items.filter((item) => plannedTargets(item.settings, item.base).some((target) => existsSync(target)));
    if (existing.length > 0) {
      const replace = await askReplaceExisting(existing.length, items.length);
      for (const item of existing) {
        if (replace) item.settings.overwrite = true;
        else skip.add(item.base);
      }
    }
    const count = items.length - skip.size;
    if (count === 0 || (asked && !(await confirmBatch(count, options.out)))) {
      showDeclined();
      return 0;
    }

    let done = 0;
    const outcomes = await withSpinner(`Converting 0 of ${count}`, `Converted ${count}`, (update) =>
      runBatch(items, {
        skip,
        onOutcome: (outcome) => outcome.status !== 'skipped' && update(`Converting ${++done} of ${count}`),
      }),
    );
    return await finishBatch(outcomes, job, (total) =>
      showBatchResult({
        lines: convertedOf(outcomes).flatMap((result) =>
          result.outputs.map((output) => formatCompact(displayPath(output.path), result.input, output)),
        ),
        warnings: convertedOf(outcomes).flatMap((result) =>
          result.warnings.map((warning) => `${displayPath(result.label)}: ${warning}`),
        ),
        errors: outcomes.flatMap((o) => (o.status === 'failed' ? [o.error] : [])),
        total,
        snippets: snippetsOf(outcomes),
      }),
    );
  } catch (error) {
    return interactiveFailure(error);
  }
}

function convertedOf(outcomes: Outcome[]): JobResult[] {
  return outcomes.flatMap((outcome) => (outcome.status === 'converted' ? [outcome.result] : []));
}

/** The --srcset snippets of a batch, in input order, each labelled with its image. */
function snippetsOf(outcomes: Outcome[]): { label: string; html: string }[] {
  return convertedOf(outcomes).flatMap((result) =>
    result.snippet === undefined ? [] : [{ label: displayPath(result.label), html: result.snippet }],
  );
}

/** Prints the totals, writes the report if asked, and returns the exit code. */
async function finishBatch(outcomes: Outcome[], job: Job, print: (total: string) => void): Promise<number> {
  const totals = totalsOf(outcomes);
  let total = formatTotals(totals);
  if (job.report !== undefined) {
    await writeReport(job.report, outcomes, totals);
    total += ` Report: ${displayPath(job.report)}`;
  }
  print(total);
  return totals.failed > 0 ? 1 : 0;
}

function interactiveFailure(error: unknown): number {
  if (error instanceof Cancelled) {
    showCancelled();
    return 130;
  }
  showError(describeError(error));
  return 1;
}

await program.parseAsync();
