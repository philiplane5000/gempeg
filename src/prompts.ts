// The interactive terminal UI. The only module that imports @clack/prompts (see CLAUDE.md).
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { styleText } from 'node:util';
import * as clack from '@clack/prompts';
import { describeTargets, outputBase, plannedTargets } from './output.ts';
import {
  DEFAULT_FORMAT,
  DEFAULT_OUT_DIR,
  DEFAULT_PRESET,
  FORMAT_CHOICES,
  MAX_WIDTH,
  OUTPUT_FORMATS,
  type OutputFormat,
  WIDTH_PRESET_NAMES,
  WIDTH_PRESETS,
  type WidthPreset,
} from './presets.ts';
import { displayPath } from './report.ts';
import { type Given, type Settings, withDefaults } from './settings.ts';
import { isImagePath, isUrl } from './sources.ts';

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
  const base = outputBase(settings.out, settings.input);
  const existing = settings.overwrite ? [] : plannedTargets(settings, base).filter((target) => existsSync(target));

  if (existing.length > 0) {
    const first = displayPath(existing[0] ?? '');
    const replace = answer(
      await clack.confirm({
        message:
          existing.length === 1
            ? `${first} already exists. Replace it?`
            : `${first} and ${existing.length - 1} more already exist. Replace them?`,
        initialValue: false,
        ...io,
      }),
    );
    if (!replace) return undefined;
    settings.overwrite = true;
  } else if (asked) {
    const go = answer(
      await clack.confirm({
        message: `Convert ${displayPath(settings.input)} → ${describeTargets(settings, displayPath(base))}?`,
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
      await clack.select<OutputFormat>({
        message: 'Output format',
        options: OUTPUT_FORMATS.map((format) => ({
          value: format,
          label: FORMAT_CHOICES[format].label,
          hint: FORMAT_CHOICES[format].note,
        })),
        initialValue: DEFAULT_FORMAT,
        ...io,
      }),
    );
  }
  const format = FORMAT_CHOICES[answers.format ?? DEFAULT_FORMAT];

  if (answers.quality === undefined && answers.keepMetadata === undefined) {
    asked = true;
    const optimize = answer(
      await clack.confirm({
        message: `Optimize for web? (${format.web}, metadata removed)`,
        initialValue: true,
        ...io,
      }),
    );
    if (!optimize) {
      // PNG's quality only sets its palette, so not optimizing means full colour (lossless): nothing to ask.
      answers.quality =
        answers.format === 'png'
          ? format.customQuality
          : Number(
              answer(
                await clack.text({
                  message: 'Quality (1–100)',
                  placeholder: String(format.customQuality),
                  defaultValue: String(format.customQuality),
                  validate: (value) => validateWholeNumber(value, 1, 100),
                  ...io,
                }),
              ),
            );
      answers.keepMetadata = answer(
        await clack.confirm({ message: 'Keep metadata (EXIF, XMP and colour profile)?', initialValue: true, ...io }),
      );
    }
  }

  // --widths fixes the set, so there is no width to ask for.
  const responsive = answers.srcset === true || answers.widths !== undefined;
  if (askWidth && answers.width === undefined && answers.preset === undefined && answers.widths === undefined) {
    asked = true;
    const choice = answer(
      await clack.select<WidthPreset | 'custom'>({
        message: `How will the ${noun} be used?`,
        options: [
          // A set needs widths, so `original` (one size) isn't offered with --srcset.
          ...WIDTH_PRESET_NAMES.filter((name) => !responsive || WIDTH_PRESETS[name].srcset !== undefined).map(
            (name) => ({ value: name, label: presetLabel(name, responsive), hint: WIDTH_PRESETS[name].slot }),
          ),
          {
            value: 'custom',
            label: 'Custom width',
            hint: responsive
              ? 'twice the displayed width; the set adds ½ and ¾ of it'
              : 'twice the displayed width in CSS px',
          },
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
          validate: (value) => validateWholeNumber(value, 1, MAX_WIDTH, { required: true }),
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
): Promise<{ given: Given; asked: boolean }> {
  const io = { input: terminal.input, output: terminal.output };
  clack.log.info(`${count} ${count === 1 ? 'image' : 'images'} to convert`, io);
  const answers: Given = { ...given };
  const asked = await askOptions(answers, io, { askWidth: !allSized, noun: 'images' });
  return { given: answers, asked };
}

/** Yes replaces the existing output files; No skips those images. */
export async function askReplaceExisting(existing: number, total: number, terminal: Terminal = {}): Promise<boolean> {
  const io = { input: terminal.input, output: terminal.output };
  return answer(
    await clack.confirm({
      message: `Output files already exist for ${existing} of ${total} images. Replace them? (No skips those images)`,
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

/**
 * The batch summary: one line per saved file, then problems, then the totals. Snippets come last,
 * outside Clack's frame so they copy cleanly, each under a comment naming its image.
 */
export function showBatchResult(
  {
    lines,
    errors,
    warnings,
    total,
    snippets = [],
  }: {
    lines: string[];
    errors: string[];
    warnings: string[];
    total: string;
    snippets?: { label: string; html: string }[];
  },
  terminal: Terminal = {},
): void {
  const opts = { output: terminal.output };
  if (lines.length > 0) clack.note(lines.join('\n'), `Saved ${lines.length}`, opts);
  for (const warning of warnings) clack.log.warn(warning, opts);
  for (const error of errors) clack.log.error(error, opts);
  clack.outro(snippets.length > 0 ? `${total} Paste these where the images go:` : total, opts);
  for (const { label, html } of snippets) write(`\n<!-- ${label} -->\n${html}\n`, terminal);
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

/** One image's summary: a line per saved file, warnings, then any snippet, outside Clack's frame so it copies cleanly. */
export function showResult(
  lines: string[],
  warnings: string[],
  snippet: string | undefined,
  terminal: Terminal = {},
): void {
  const opts = { output: terminal.output };
  clack.note(lines.join('\n'), lines.length === 1 ? 'Saved' : `Saved ${lines.length} files`, opts);
  for (const warning of warnings) clack.log.warn(warning, opts);
  clack.outro(snippet === undefined ? 'Done' : 'Done. Paste this where the image goes:', opts);
  if (snippet !== undefined) write(`\n${snippet}\n`, terminal);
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

/** What `gempeg audit` can do after its table. */
export type AuditStep = 'list' | 'download' | 'convert' | 'stop';

/** The audit's ranked table and totals, inside Clack's frame. */
export function showAudit(table: string[], totals: string[], terminal: Terminal = {}): void {
  const opts = { output: terminal.output };
  if (table.length > 0) clack.log.message(table.join('\n'), opts);
  clack.log.info(totals.join('\n'), opts);
}

/**
 * "What next?" after an audit, offering only the steps not yet `done`. Stopping is the default, so
 * Enter never downloads or converts anything. Throws Cancelled on Ctrl-C or Escape.
 */
export async function askAuditNext(
  failing: number,
  done: readonly AuditStep[],
  terminal: Terminal = {},
): Promise<AuditStep> {
  const io = { input: terminal.input, output: terminal.output };
  const noun = failing === 1 ? 'the failing image' : `the ${failing} failing images`;
  const options: { value: AuditStep; label: string; hint?: string }[] = [
    { value: 'stop', label: done.length > 0 ? 'Done' : 'Nothing for now' },
    { value: 'list', label: `Save ${noun} as a gempeg list`, hint: 'convert later with gempeg --list' },
    { value: 'download', label: `Download ${noun} as they are` },
    { value: 'convert', label: `Convert ${noun} now`, hint: 'at the presets shown' },
  ];
  return answer(
    await clack.select<AuditStep>({
      message: 'What next?',
      options: options.filter((option) => !done.includes(option.value)),
      initialValue: 'stop',
      ...io,
    }),
  );
}

/** A file or folder name, with a default. Throws Cancelled on Ctrl-C or Escape. */
export async function askPath(message: string, initial: string, terminal: Terminal = {}): Promise<string> {
  const io = { input: terminal.input, output: terminal.output };
  const value = answer(await clack.text({ message, placeholder: initial, defaultValue: initial, ...io }));
  return value.trim() || initial;
}

export function showNote(message: string, terminal: Terminal = {}): void {
  clack.log.info(message, { output: terminal.output });
}

export function showStep(message: string, terminal: Terminal = {}): void {
  clack.log.success(message, { output: terminal.output });
}

export function showWarning(message: string, terminal: Terminal = {}): void {
  clack.log.warn(message, { output: terminal.output });
}

export function showOutro(message: string, terminal: Terminal = {}): void {
  clack.outro(message, { output: terminal.output });
}

/** After the user answers No to the final confirmation or to replacing a file. */
export function showDeclined(terminal: Terminal = {}): void {
  clack.outro('Nothing was converted.', { output: terminal.output });
}

/** Plain text after the outro, without Clack's frame. */
function write(text: string, terminal: Terminal): void {
  (terminal.output ?? process.stdout).write(text);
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

/** `card (640 px)`, or with --srcset the set's widths: `card (320, 480, 640 px)` */
function presetLabel(name: WidthPreset, responsive: boolean): string {
  const { width, srcset } = WIDTH_PRESETS[name];
  if (responsive && srcset !== undefined) return `${name} (${srcset.join(', ')} px)`;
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
