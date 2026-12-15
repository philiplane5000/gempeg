#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { Command, InvalidArgumentError, Option } from 'commander';
import { convert } from './convert.ts';
import { describeError } from './errors.ts';
import { outputPath, writeOutput } from './output.ts';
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
import { formatError, formatResult, formatWarning } from './report.ts';
import { readSource } from './sources.ts';

interface CliOptions {
  format: OutputFormat;
  preset: WidthPreset;
  width?: number;
  quality?: number;
  out: string;
  overwrite?: boolean;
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
  .option('-o, --out <dir>', 'output folder', DEFAULT_OUT_DIR)
  .option('--overwrite', 'replace files that already exist in the output folder')
  .addHelpText('after', `\n${presetHelp}`)
  .action(async (file: string | undefined, options: CliOptions) => {
    // Prompting for a missing file arrives in session 3 (docs/PLAN.md); until then, show usage.
    if (file === undefined) return program.help();
    try {
      const source = await readSource(file);
      const result = await convert(source.data, {
        format: options.format,
        width: options.width ?? WIDTH_PRESETS[options.preset].width,
        quality: options.quality,
      }).catch((error: unknown) => {
        throw new Error(`${source.label}: ${describeError(error)}`);
      });
      const target = outputPath(options.out, source.name, options.format);
      await writeOutput(target, result.data, { overwrite: options.overwrite === true });
      console.log(formatResult(source.label, target, result));
      for (const warning of result.warnings) console.error(formatWarning(warning));
    } catch (error) {
      console.error(formatError(describeError(error)));
      process.exitCode = 1;
    }
  });

await program.parseAsync();
