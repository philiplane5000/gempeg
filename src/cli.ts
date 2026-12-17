#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Command, InvalidArgumentError, Option } from 'commander';
import {
  type AuditResult,
  auditPages,
  DEFAULT_MIN_SAVINGS,
  downloadOriginals,
  FINDING_NOTES,
  selected,
  writeAuditList,
  writeAuditReport,
} from './audit.ts';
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
import { findChrome, VIEWPORT_NAMES, type ViewportName } from './chrome.ts';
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
  type AuditStep,
  askAuditNext,
  askForBatchOptions,
  askForSettings,
  askPath,
  askReplaceExisting,
  begin,
  Cancelled,
  confirmBatch,
  showAudit,
  showBatchResult,
  showCancelled,
  showDeclined,
  showError,
  showNote,
  showOutro,
  showResult,
  showStep,
  showWarning,
  withSpinner,
} from './prompts.ts';
import {
  displayPath,
  formatAuditTable,
  formatAuditTotals,
  formatBytes,
  formatCompact,
  formatError,
  formatJob,
  formatNote,
  formatTotals,
  formatWarning,
} from './report.ts';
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
  'gempeg audit <url> finds the images on a page and ranks them by what gempeg would save. See gempeg audit --help.',
  '',
  'In a terminal, gempeg asks for anything you leave out; --yes uses the defaults instead.',
  'Without a terminal (scripts, CI) it never asks, and an image or --list is required.',
].join('\n');

const program = new Command()
  .name('gempeg')
  // Root options only before a subcommand, so `audit` can have its own --list and --report.
  .enablePositionalOptions()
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
    return await finishBatch(outcomes, job.report, (total) => console.log(total));
  } catch (error) {
    console.error(formatError(describeError(error)));
    return 1;
  }
}

/** In a terminal: asks for the shared options, what to do with existing files, then converts with progress. */
async function batchInteractive(given: Given, job: Job): Promise<number> {
  begin();
  try {
    return await convertInteractive(given, await entriesFor(job), job.report);
  } catch (error) {
    return interactiveFailure(error);
  }
}

/**
 * The interactive batch after its intro: asks the shared options and about existing files, converts
 * with progress and shows the summary. Throws Cancelled on Ctrl-C or Escape.
 */
async function convertInteractive(given: Given, entries: BatchEntry[], report: string | undefined): Promise<number> {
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
  return await finishBatch(outcomes, report, (total) =>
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
async function finishBatch(
  outcomes: Outcome[],
  report: string | undefined,
  print: (total: string) => void,
): Promise<number> {
  const totals = totalsOf(outcomes);
  let total = formatTotals(totals);
  if (report !== undefined) {
    await writeReport(report, outcomes, totals);
    total += ` Report: ${displayPath(report)}`;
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

interface AuditCliOptions {
  render?: boolean;
  viewport: ViewportName | 'both';
  minSavings: number;
  all?: boolean;
  list?: string;
  download?: string;
  report?: string;
  out: string;
  overwrite?: boolean;
  failOnFindings?: boolean;
  yes?: boolean;
}

/** Said on stderr (or as a note in the prompts) every time the audit runs. */
const AUDIT_NOTICE = 'gempeg audit is experimental: its flags and output may change.';

const auditHelp = [
  'Experimental: the flags and output may change between versions.',
  '',
  "By default the page's HTML is scanned for images (img, srcset, picture sources, preloads, og:image",
  'and inline backgrounds). That needs nothing but Node, but it misses images added by JavaScript and',
  "can't tell how wide each image is drawn, so each one is measured at its own size.",
  '',
  "--render loads the page in Chrome instead, which must be installed: headless, at Lighthouse's",
  'mobile (412 px at 1.75x) and desktop (1350 px at 1x) sizes, scrolling so lazy images load. That',
  'finds every image the page draws and the width it needs, so oversized images are converted at the',
  "preset their slot needs. Set CHROME_PATH if Chrome isn't in the usual place.",
  '',
  'Each image is downloaded and converted in memory to WebP. It fails when that saves at least',
  '--min-savings. Findings:',
  ...Object.entries(FINDING_NOTES).map(([finding, note]) => `  ${finding.padEnd(18)} ${note}`),
  '',
  'Nothing is downloaded or converted unless you ask: --list writes the failing images as a list for',
  'gempeg --list, --download saves the originals, and in a terminal "What next?" offers both, or to',
  'convert them now.',
].join('\n');

program
  .command('audit')
  .description('Experimental: find the images on web pages and rank them by how much gempeg would save.')
  .argument('<urls...>', 'http(s) pages to audit')
  .option('--render', 'load the page in Chrome (must be installed) to measure how wide each image is drawn')
  .addOption(
    new Option('--viewport <name>', 'with --render: the screen sizes to load the page at')
      .choices([...VIEWPORT_NAMES, 'both'])
      .default('both'),
  )
  .option(
    '--min-savings <KiB>',
    `fail images that would shrink by at least this much (default: ${DEFAULT_MIN_SAVINGS / 1024})`,
    wholeNumber('--min-savings', 0, 1_000_000),
  )
  .option('--all', 'include images that pass, in the table, --list and --download')
  .option('-l, --list <file>', 'write the failing images as a list file for gempeg --list')
  .option('--download <dir>', 'save the failing images, unchanged, into a folder')
  .option('--report <file>', 'write the whole audit as JSON')
  .option('-o, --out <dir>', 'output folder when converting from "What next?"', DEFAULT_OUT_DIR)
  .option('--overwrite', 'replace files that already exist')
  .option('--fail-on-findings', 'exit 1 when any image fails, for CI')
  .option('-y, --yes', "don't ask what to do next")
  .addHelpText('after', `\n${auditHelp}`)
  .action(async (urls: string[], options: AuditCliOptions, command: Command) => {
    const bad = urls.find((url) => !isUrl(url) || !URL.canParse(url));
    if (bad !== undefined) {
      console.error(formatError(`${bad}: pass a page address starting with http:// or https://.`));
      process.exitCode = 1;
      return;
    }
    if (command.getOptionValueSource('viewport') === 'cli' && !options.render) {
      console.error(formatError('--viewport only applies with --render.'));
      process.exitCode = 1;
      return;
    }
    const interactive = options.yes !== true && process.stdin.isTTY === true && process.stdout.isTTY === true;
    const outTyped = command.getOptionValueSource('out') === 'cli';
    process.exitCode = interactive ? await auditInteractive(urls, options, outTyped) : await auditPlain(urls, options);
  });

/** The audit settings from flags. With --render, Chrome must be found: there's no quiet fallback. */
function auditSettings(options: AuditCliOptions) {
  const chromePath = options.render ? findChrome() : undefined;
  if (options.render && chromePath === undefined) {
    throw new Error(
      "--render needs Google Chrome or Chromium, and neither was found. Install one, set CHROME_PATH to it, or leave out --render to scan the page's HTML instead.",
    );
  }
  return {
    mode: options.render ? ('rendered' as const) : ('static' as const),
    chromePath,
    viewports: options.viewport === 'both' ? VIEWPORT_NAMES : [options.viewport],
    minSavings: (options.minSavings ?? DEFAULT_MIN_SAVINGS / 1024) * 1024,
  };
}

/** Writes what the flags asked for (--report, --list, --download), reporting each as it's done. */
async function auditOutputs(
  result: AuditResult,
  options: AuditCliOptions,
  say: (message: string) => void,
  warn: (message: string) => void,
): Promise<void> {
  const all = options.all === true;
  if (options.report !== undefined) {
    await writeAuditReport(options.report, result);
    say(`Report: ${displayPath(options.report)}`);
  }
  if (options.list !== undefined) await saveList(result, options.list, all, say);
  if (options.download !== undefined) await saveOriginals(result, options.download, options, say, warn);
}

async function saveList(result: AuditResult, path: string, all: boolean, say: (message: string) => void) {
  await writeAuditList(path, result, { all });
  const count = selected(result, { all }).length;
  say(
    `Wrote ${count} ${count === 1 ? 'image' : 'images'} to ${displayPath(path)}. Convert them with: gempeg --list ${displayPath(path)}`,
  );
}

async function saveOriginals(
  result: AuditResult,
  dir: string,
  options: Pick<AuditCliOptions, 'all' | 'overwrite'>,
  say: (message: string) => void,
  warn: (message: string) => void,
) {
  const downloads = await downloadOriginals(selected(result, { all: options.all === true }), dir, {
    overwrite: options.overwrite === true,
  });
  const saved = downloads.filter((download) => download.path !== undefined).length;
  say(`Saved ${saved} ${saved === 1 ? 'original' : 'originals'} to ${displayPath(dir)}/`);
  for (const download of downloads) if (download.error !== undefined) warn(download.error);
}

function auditExitCode(result: AuditResult, options: AuditCliOptions): number {
  return options.failOnFindings && result.images.some((image) => image.status === 'fail') ? 1 : 0;
}

/** Never prompts: the table, the totals, then whatever the flags asked for. */
async function auditPlain(urls: string[], options: AuditCliOptions): Promise<number> {
  try {
    console.error(formatNote(AUDIT_NOTICE));
    const settings = auditSettings(options);
    const result = await auditPages(urls, settings);
    const table = formatAuditTable(result, { all: options.all === true });
    for (const line of table) console.log(line);
    if (table.length > 0) console.log('');
    for (const line of formatAuditTotals(result)) console.log(line);
    await auditOutputs(
      result,
      options,
      (message) => console.log(message),
      (message) => console.error(formatWarning(message)),
    );
    return auditExitCode(result, options);
  } catch (error) {
    console.error(formatError(describeError(error)));
    return 1;
  }
}

/** In a terminal: progress, the table, then "What next?" until the user stops or converts. */
async function auditInteractive(urls: string[], options: AuditCliOptions, outTyped: boolean): Promise<number> {
  begin();
  try {
    showNote(AUDIT_NOTICE);
    const settings = auditSettings(options);
    const result = await withSpinner(
      settings.mode === 'rendered' ? 'Starting Chrome' : 'Fetching the page',
      'Measured',
      (update) => auditPages(urls, { ...settings, onStep: update }),
    );
    showAudit(formatAuditTable(result, { all: options.all === true }), formatAuditTotals(result));
    await auditOutputs(result, options, showStep, showWarning);

    const failing = selected(result).length;
    const done: AuditStep[] = [];
    if (options.list !== undefined) done.push('list');
    if (options.download !== undefined) done.push('download');
    while (failing > 0) {
      const step = await askAuditNext(failing, done);
      if (step === 'stop') break;
      done.push(step);
      if (step === 'list') {
        await saveList(result, await askPath('List file', 'audit.txt'), false, showStep);
      } else if (step === 'download') {
        await saveOriginals(result, await askPath('Folder for the originals', 'originals'), {}, showStep, showWarning);
      } else {
        const ours = selected(result).filter((image) => !image.thirdParty);
        if (ours.length < failing) {
          showWarning(`Leaving out ${failing - ours.length} third-party images: they're served by another site.`);
        }
        const given: Given = { out: outTyped ? options.out : undefined, overwrite: options.overwrite };
        const code = await convertInteractive(
          given,
          ours.map((image) =>
            image.width === undefined
              ? { input: image.url, preset: image.preset }
              : { input: image.url, width: image.width },
          ),
          undefined,
        );
        return code || auditExitCode(result, options);
      }
    }
    const wasted = result.totals.all.wasted;
    showOutro(
      failing === 0
        ? 'Every image passes.'
        : `${failing} ${failing === 1 ? 'image fails' : 'images fail'}; converting ${failing === 1 ? 'it' : 'them'} would save ${formatBytes(wasted)}.`,
    );
    return auditExitCode(result, options);
  } catch (error) {
    return interactiveFailure(error);
  }
}

await program.parseAsync();
