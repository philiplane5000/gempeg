// The interactive terminal UI. The only module that imports @clack/prompts (see CLAUDE.md).
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { styleText } from 'node:util';
import * as clack from '@clack/prompts';
import { outputPath } from './output.ts';
import {
  CUSTOM_QUALITY,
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
import { displayPath } from './report.ts';
import { type Given, type Options, optionsWithDefaults, type Settings, withDefaults } from './settings.ts';
import { isImagePath, isUrl, sourceName } from './sources.ts';

/** Where prompts read keys and draw. Defaults to the terminal; tests pass their own streams and folder. */
export interface Terminal {
  input?: Readable;
  output?: Writable;
  /** Folder the file picker starts in. Defaults to the current working directory. */
  cwd?: string;
}

/** The user pressed Ctrl-C or Escape at a prompt. */
export class Cancelled extends Error {
  constructor() {
    super('Cancelled.');
    this.name = 'Cancelled';
  }
}

const FORMAT_LABELS: Record<OutputFormat, string> = { webp: 'WebP' };

/**
 * Asks, in order, for whatever `given` leaves out: source, format, "optimize for web" (or quality and
 * metadata), width preset and output folder, then confirms. Returns undefined if the user declines.
 * Throws Cancelled on Ctrl-C or Escape.
 */
export async function askForSettings(given: Given, terminal: Terminal = {}): Promise<Settings | undefined> {
  const io = { input: terminal.input, output: terminal.output };
  const cwd = terminal.cwd ?? process.cwd();
  const answers: Given = { ...given };
  let asked = false;

  let input = given.input;
  if (input === undefined) {
    asked = true;
    const where = answer(
      await clack.select<'file' | 'url'>({
        message: 'Where is the image?',
        options: [
          { value: 'file', label: 'A file on this computer' },
          { value: 'url', label: 'A web address (URL)' },
        ],
        initialValue: 'file',
        ...io,
      }),
    );
    if (where === 'url') {
      input = answer(
        await clack.text({
          message: 'Image address (URL)',
          placeholder: 'https://www.gia.edu/dam/…',
          validate: validateUrl,
          ...io,
        }),
      ).trim();
    } else {
      // The picker returns an absolute path: kept as is for reading, shortened only for display.
      // It starts on the folder's first image, so Enter picks an image even when sub-folders sort first.
      input = answer(
        await clack.path({
          message: 'Which image do you want to convert?',
          root: cwd,
          initialValue: firstImageIn(cwd),
          validate: validateImageFile,
          ...io,
        }),
      );
    }
  }

  if (await askOptions(answers, io)) asked = true;

  const settings = withDefaults({ ...answers, input });
  const target = outputPath(settings.out, sourceName(settings.input), settings.format);

  if (!settings.overwrite && existsSync(target)) {
    const replace = answer(
      await clack.confirm({
        message: `${displayPath(target)} already exists. Replace it?`,
        initialValue: false,
        ...io,
      }),
    );
    if (!replace) return undefined;
    settings.overwrite = true;
  } else if (asked) {
    const go = answer(
      await clack.confirm({
        message: `Convert ${displayPath(settings.input)} → ${displayPath(target)}?`,
        initialValue: true,
        ...io,
      }),
    );
    if (!go) return undefined;
  }
  return settings;
}

/**
 * Asks for the conversion options `answers` leaves out (format, optimize for web or quality and metadata,
 * width, output folder), filling them in. Returns whether anything was asked.
 */
async function askOptions(
  answers: Given,
  io: Pick<Terminal, 'input' | 'output'>,
  { askWidth = true, noun = 'image' }: { askWidth?: boolean; noun?: string } = {},
): Promise<boolean> {
  let asked = false;
  if (answers.format === undefined && OUTPUT_FORMATS.length > 1) {
    asked = true;
    answers.format = answer(
      await clack.select({
        message: 'Output format',
        options: OUTPUT_FORMATS.map((format) => ({ value: format, label: FORMAT_LABELS[format] })),
        initialValue: DEFAULT_FORMAT,
        ...io,
      }),
    );
  }

  if (answers.quality === undefined && answers.keepMetadata === undefined) {
    asked = true;
    const optimize = answer(
      await clack.confirm({
        message: `Optimize for web? (quality ${WEBP_SETTINGS.quality}, metadata removed)`,
        initialValue: true,
        ...io,
      }),
    );
    if (!optimize) {
      const quality = answer(
        await clack.text({
          message: 'Quality (1–100)',
          placeholder: String(CUSTOM_QUALITY),
          defaultValue: String(CUSTOM_QUALITY),
          validate: (value) => validateWholeNumber(value, 1, 100),
          ...io,
        }),
      );
      answers.quality = Number(quality);
      answers.keepMetadata = answer(
        await clack.confirm({ message: 'Keep metadata (EXIF, XMP and colour profile)?', initialValue: true, ...io }),
      );
    }
  }

  if (askWidth && answers.width === undefined && answers.preset === undefined) {
    asked = true;
    const choice = answer(
      await clack.select<WidthPreset | 'custom'>({
        message: `How will the ${noun} be used?`,
        options: [
          ...WIDTH_PRESET_NAMES.map((name) => ({
            value: name,
            label: presetLabel(name),
            hint: WIDTH_PRESETS[name].slot,
          })),
          { value: 'custom', label: 'Custom width', hint: 'twice the displayed width in CSS px' },
        ],
        initialValue: DEFAULT_PRESET,
        ...io,
      }),
    );
    if (choice === 'custom') {
      const width = answer(
        await clack.text({
          message: 'Maximum width in px',
          placeholder: 'e.g. 1200',
          validate: (value) => validateWholeNumber(value, 1, 16383, { required: true }),
          ...io,
        }),
      );
      answers.width = Number(width);
    } else {
      answers.preset = choice;
    }
  }

  if (answers.out === undefined) {
    asked = true;
    answers.out = answer(
      await clack.text({
        message: 'Output folder',
        placeholder: DEFAULT_OUT_DIR,
        defaultValue: DEFAULT_OUT_DIR,
        ...io,
      }),
    );
  }
  return asked;
}

/**
 * For several images: says how many, then asks for the options the flags left out. The width question
 * is skipped when every image already has one (from its list line). Throws Cancelled on Ctrl-C or Escape.
 */
export async function askForBatchOptions(
  given: Given,
  { count, allSized }: { count: number; allSized: boolean },
  terminal: Terminal = {},
): Promise<{ options: Options; asked: boolean }> {
  const io = { input: terminal.input, output: terminal.output };
  clack.log.info(`${count} ${count === 1 ? 'image' : 'images'} to convert`, io);
  const answers: Given = { ...given };
  const asked = await askOptions(answers, io, { askWidth: !allSized, noun: 'images' });
  return { options: optionsWithDefaults(answers), asked };
}

/** Yes replaces the existing output files; No skips those images. */
export async function askReplaceExisting(existing: number, total: number, terminal: Terminal = {}): Promise<boolean> {
  const io = { input: terminal.input, output: terminal.output };
  const files = existing === 1 ? 'file already exists' : 'files already exist';
  return answer(
    await clack.confirm({
      message: `${existing} of ${total} output ${files}. Replace them? (No skips them)`,
      initialValue: false,
      ...io,
    }),
  );
}

export async function confirmBatch(count: number, out: string, terminal: Terminal = {}): Promise<boolean> {
  const io = { input: terminal.input, output: terminal.output };
  const noun = count === 1 ? 'image' : 'images';
  return answer(
    await clack.confirm({ message: `Convert ${count} ${noun} → ${displayPath(out)}/?`, initialValue: true, ...io }),
  );
}

/** The batch summary: one line per saved file, then problems, then the totals. */
export function showBatchResult(
  { lines, errors, warnings, total }: { lines: string[]; errors: string[]; warnings: string[]; total: string },
  terminal: Terminal = {},
): void {
  const opts = { output: terminal.output };
  if (lines.length > 0) clack.note(lines.join('\n'), `Saved ${lines.length}`, opts);
  for (const warning of warnings) clack.log.warn(warning, opts);
  for (const error of errors) clack.log.error(error, opts);
  clack.outro(total, opts);
}

/** Runs `task` behind a spinner. The task can change the spinner's message as it goes. */
export async function withSpinner<T>(
  message: string,
  done: string,
  task: (update: (message: string) => void) => Promise<T>,
  terminal: Terminal = {},
) {
  const spin = clack.spinner({ output: terminal.output });
  spin.start(message);
  try {
    const result = await task((next) => spin.message(next));
    spin.stop(done);
    return result;
  } catch (error) {
    spin.error('Failed');
    throw error;
  }
}

export function begin(terminal: Terminal = {}): void {
  clack.intro(styleText('inverse', ' GEMpeg '), { output: terminal.output });
}

export function showResult(summary: string, warnings: string[], terminal: Terminal = {}): void {
  const opts = { output: terminal.output };
  clack.note(summary, 'Saved', opts);
  for (const warning of warnings) clack.log.warn(warning, opts);
  clack.outro('Done', opts);
}

export function showError(message: string, terminal: Terminal = {}): void {
  const opts = { output: terminal.output };
  clack.log.error(message, opts);
  clack.outro('Nothing was converted.', opts);
}

/** After Ctrl-C or Escape. */
export function showCancelled(terminal: Terminal = {}): void {
  clack.cancel('Cancelled. Nothing was converted.', { output: terminal.output });
}

/** After the user answers No to the final confirmation or to replacing a file. */
export function showDeclined(terminal: Terminal = {}): void {
  clack.outro('Nothing was converted.', { output: terminal.output });
}

/** Unwraps a prompt's answer, turning Clack's cancel symbol into a Cancelled error. */
function answer<T>(value: T): Exclude<T, symbol> {
  if (clack.isCancel(value)) throw new Cancelled();
  return value as Exclude<T, symbol>;
}

/** Path of the alphabetically first image file in `folder`, if any. */
function firstImageIn(folder: string): string | undefined {
  try {
    const [first] = readdirSync(folder, { withFileTypes: true })
      .filter((entry) => entry.isFile() && isImagePath(entry.name))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b));
    return first === undefined ? undefined : join(folder, first);
  } catch {
    return undefined;
  }
}

function presetLabel(name: WidthPreset): string {
  const { width } = WIDTH_PRESETS[name];
  return width === undefined ? name : `${name} (${width} px)`;
}

function validateImageFile(value: string | undefined): string | undefined {
  if (!value) return 'Pick an image file.';
  let isFolder: boolean;
  try {
    isFolder = statSync(value).isDirectory();
  } catch {
    return 'No such file.';
  }
  if (isFolder) return 'That is a folder. Press Tab to open it, then pick a file.';
  if (!isImagePath(value)) {
    return 'Pick a JPEG, PNG, WebP, AVIF, GIF, TIFF or SVG file.';
  }
  return undefined;
}

function validateUrl(value: string | undefined): string | undefined {
  const url = value?.trim() ?? '';
  return isUrl(url) && URL.canParse(url) ? undefined : 'Enter an address starting with http:// or https://.';
}

function validateWholeNumber(
  value: string | undefined,
  min: number,
  max: number,
  { required = false } = {},
): string | undefined {
  if (value === undefined || value === '') return required ? `Enter a whole number from ${min} to ${max}.` : undefined;
  const number = Number(value);
  return Number.isInteger(number) && number >= min && number <= max
    ? undefined
    : `Enter a whole number from ${min} to ${max}.`;
}
