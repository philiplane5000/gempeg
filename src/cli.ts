#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { Command, InvalidArgumentError, Option } from 'commander';
import { describeError } from './errors.ts';
import { convertFile } from './job.ts';
import {
  DEFAULT_FORMAT,
  DEFAULT_OUT_DIR,
  DEFAULT_PRESET,
  OUTPUT_FORMATS,
  type OutputFormat,
  WEBP_SETTINGS,
  WIDTH_PRESET_NAMES,
  WIDTH_PRESETS,
  type WidthPreset,
} from './presets.ts';
import {
  askForSettings,
  begin,
  Cancelled,
  showCancelled,
  showDeclined,
  showError,
  showResult,
  withSpinner,
} from './prompts.ts';
import { displayPath, formatError, formatResult, formatWarning } from './report.ts';
import { type Given, withDefaults } from './settings.ts';

interface CliOptions {
  format: OutputFormat;
  preset: WidthPreset;
  width?: number;
  quality?: number;
  keepMetadata?: boolean;
  out: string;
  overwrite?: boolean;
  yes?: boolean;
}

// package.json sits one level up from both src/cli.ts (dev) and dist/cli.js (build).
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  version: string;
};

function wholeNumber(label: string, min: number, max: number) {
  return (value: string): number => {
    const number = Number(value);
    if (!Number.isInteger(number) || number < min || number > max) {
      throw new InvalidArgumentError(`${label} must be a whole number from ${min} to ${max}.`);
    }
    return number;
  };
}

const presetHelp = [
  'Presets (maximum width):',
  ...WIDTH_PRESET_NAMES.map((name) => {
    const { width, slot } = WIDTH_PRESETS[name];
    const size = width === undefined ? '-' : `${width} px`;
    return `  ${name.padEnd(12)} ${size.padStart(7)}  ${slot}${name === DEFAULT_PRESET ? ' (default)' : ''}`;
  }),
  '',
  'In a terminal, gempeg asks for anything you leave out; --yes uses the defaults instead.',
  'Without a terminal (scripts, CI) it never asks, and the image argument is required.',
].join('\n');

const program = new Command()
  .name('gempeg')
  .description('Convert and resize images into web-optimized files, WebP by default.')
  .version(version, '-v, --version', 'print the version')
  .helpOption('-h, --help', 'show this help')
  .argument('[file]', 'image to convert: JPEG, PNG, WebP, AVIF, GIF, TIFF or SVG')
  .addOption(new Option('-f, --format <format>', 'output format').choices(OUTPUT_FORMATS).default(DEFAULT_FORMAT))
  .addOption(
    new Option('-p, --preset <name>', 'width preset, listed below').choices(WIDTH_PRESET_NAMES).default(DEFAULT_PRESET),
  )
  .option('-w, --width <px>', 'maximum width in px; overrides --preset', wholeNumber('--width', 1, 16383))
  .option(
    '-q, --quality <1-100>',
    `encoder quality (default: ${WEBP_SETTINGS.quality})`,
    wholeNumber('--quality', 1, 100),
  )
  .option('--keep-metadata', 'keep EXIF, XMP and colour-profile metadata (removed by default)')
  .option('-o, --out <dir>', 'output folder', DEFAULT_OUT_DIR)
  .option('--overwrite', 'replace files that already exist in the output folder')
  .option('-y, --yes', "don't ask: use the defaults for anything not given")
  .addHelpText('after', `\n${presetHelp}`)
  .action(async (file: string | undefined, options: CliOptions) => {
    // Options with defaults always have a value, so only count the ones typed on the command line.
    const typed = (name: keyof CliOptions) => program.getOptionValueSource(name) === 'cli';
    const given: Given = {
      input: file,
      format: typed('format') ? options.format : undefined,
      preset: typed('preset') ? options.preset : undefined,
      width: options.width,
      quality: options.quality,
      keepMetadata: options.keepMetadata,
      out: typed('out') ? options.out : undefined,
      overwrite: options.overwrite,
    };
    const interactive = options.yes !== true && process.stdin.isTTY === true && process.stdout.isTTY === true;
    process.exitCode = interactive ? await runInteractive(given) : await runPlain(given);
  });

/** Never prompts: one line per file, for scripts and CI. Returns the exit code. */
async function runPlain(given: Given): Promise<number> {
  if (given.input === undefined) {
    console.error(
      formatError(
        'No image given. Pass a file (gempeg photo.jpg), or run gempeg in a terminal to be asked. See gempeg --help.',
      ),
    );
    return 1;
  }
  try {
    const { source, target, result } = await convertFile(withDefaults({ ...given, input: given.input }));
    console.log(formatResult(source.label, target, result));
    for (const warning of result.warnings) console.error(formatWarning(warning));
    return 0;
  } catch (error) {
    console.error(formatError(describeError(error)));
    return 1;
  }
}

/** In a terminal: asks for whatever the flags left out, then converts behind a spinner. Returns the exit code. */
async function runInteractive(given: Given): Promise<number> {
  begin();
  try {
    const settings = await askForSettings(given);
    if (settings === undefined) {
      showDeclined();
      return 0;
    }
    const { target, result } = await withSpinner(`Converting ${displayPath(settings.input)}`, 'Converted', () =>
      convertFile(settings),
    );
    showResult(formatResult(displayPath(settings.input), displayPath(target), result), result.warnings);
    return 0;
  } catch (error) {
    if (error instanceof Cancelled) {
      showCancelled();
      return 130;
    }
    showError(describeError(error));
    return 1;
  }
}

await program.parseAsync();
