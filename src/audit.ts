// `gempeg audit`: finds a page's images, measures what gempeg would save on each, and ranks them.
import { writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { renderPages, type ViewportName } from './chrome.ts';
import { convert, type ImageInfo, inspect } from './convert.ts';
import { drawnWidth, type FoundImage, imagesInHtml, isThirdParty, mergeSightings, type Sighting } from './discover.ts';
import { describeError } from './errors.ts';
import { writeOutput } from './output.ts';
import { suggestPreset, WIDTH_PRESETS, type WidthPreset } from './presets.ts';
import { fetchPage, nameFromUrl, readSource, sourceExtension } from './sources.ts';
import { VERSION } from './version.ts';

/** Lighthouse ignores savings below 4 KiB. */
export const DEFAULT_MIN_SAVINGS = 4 * 1024;
/** Natural width over this many times the needed width counts as oversized. */
const OVERSIZED_RATIO = 1.5;
/** A WebP or AVIF that still shrinks this much at its own size was saved at too high a quality. */
const POOR_COMPRESSION = 0.3;
/** Wider than this without a srcset, an image sends phones more pixels than they need. */
const SRCSET_ABOVE = 640;
/** gempeg can re-encode these. Anything else (SVG, ICO, TIFF…) is listed but not scored. */
const SCORABLE = new Set(['jpeg', 'png', 'webp', 'avif', 'gif']);
const LEGACY = new Set(['jpeg', 'png', 'gif']);

export type Finding = 'legacy-format' | 'oversized' | 'undersized' | 'poorly-compressed' | 'no-srcset';

export const FINDING_NOTES: Record<Finding, string> = {
  'legacy-format': 'JPEG, PNG or GIF where WebP or AVIF would be smaller',
  oversized: `the file is over ${OVERSIZED_RATIO}× as wide as it's drawn`,
  undersized: 'the file is narrower than it is drawn, so it looks soft; re-encoding cannot fix that',
  'poorly-compressed': `a WebP or AVIF that still shrinks over ${POOR_COMPRESSION * 100}% at its own size`,
  'no-srcset': `wider than ${SRCSET_ABOVE} px with no srcset, so phones get the desktop file`,
};

export type AuditMode = 'rendered' | 'static';

/** One measured image. */
export interface AuditedImage {
  url: string;
  /** Pages it appeared on. */
  pages: string[];
  /** Viewports it was loaded at (rendered audits only). */
  viewports: ViewportName[];
  thirdParty: boolean;
  status: 'fail' | 'pass';
  input: ImageInfo;
  /** The widest it's drawn at, in device px. Undefined when never drawn, or in a static audit. */
  needed: number | undefined;
  preset: WidthPreset;
  /**
   * An exact width instead of the preset, for an oversized image drawn narrower than the smallest
   * preset: a 320 px logo drawn at 112 px gets 112, where `card` would keep all 320.
   */
  width: number | undefined;
  /** What gempeg writes at that preset or width. */
  webp: ImageInfo;
  /** For comparison. Undefined for animations, which AVIF can't hold. */
  avif: ImageInfo | undefined;
  /** Bytes the WebP saves; 0 when it isn't smaller. */
  wasted: number;
  findings: Finding[];
}

/** An image that was found but not scored. */
export interface SkippedImage {
  url: string;
  pages: string[];
  thirdParty: boolean;
  reason: string;
  /** Known when it downloaded. */
  input?: ImageInfo | undefined;
}

export interface Subtotal {
  images: number;
  /** Over every image counted, failing or not. */
  before: number;
  after: number;
  failing: number;
  /** Bytes saved by converting just the failing images. */
  wasted: number;
}

export interface AuditResult {
  pages: { url: string; finalUrl: string }[];
  mode: AuditMode;
  viewports: ViewportName[];
  minSavings: number;
  /** Largest saving first. */
  images: AuditedImage[];
  skipped: SkippedImage[];
  totals: { all: Subtotal; thirdParty: Subtotal; byViewport: Partial<Record<ViewportName, Subtotal>> };
}

export interface AuditOptions {
  mode: AuditMode;
  /** Rendered audits only. */
  chromePath?: string | undefined;
  viewports: ViewportName[];
  minSavings: number;
  concurrency?: number;
  onStep?: (message: string) => void;
}

/** Discovers the images on every page, then measures each one. */
export async function auditPages(pages: string[], options: AuditOptions): Promise<AuditResult> {
  const sightings: Sighting[] = [];
  const finals: { url: string; finalUrl: string }[] = [];
  if (options.mode === 'rendered') {
    if (options.chromePath === undefined) throw new Error('No Chrome to render with.');
    const rendered = await renderPages(pages, {
      chromePath: options.chromePath,
      viewports: options.viewports,
      ...(options.onStep ? { onStep: options.onStep } : {}),
    });
    rendered.forEach((result, index) => {
      finals.push({ url: pages[index] ?? result.url, finalUrl: result.url });
      sightings.push(...result.sightings);
    });
  } else {
    for (const page of pages) {
      options.onStep?.(`Fetching ${page}`);
      const { url, html } = await fetchPage(page);
      finals.push({ url: page, finalUrl: url });
      sightings.push(...imagesInHtml(html, url, page));
    }
  }
  const found = mergeSightings(sightings);
  const pageUrlOf = new Map(finals.map(({ url, finalUrl }) => [url, finalUrl]));
  return measureAll(found, pageUrlOf, options);
}

/** Measures every image `concurrency` at a time, then ranks and totals them. */
export async function measureAll(
  found: FoundImage[],
  pageUrlOf: Map<string, string>,
  options: Pick<AuditOptions, 'mode' | 'viewports' | 'minSavings' | 'concurrency' | 'onStep'>,
): Promise<AuditResult> {
  const results: (AuditedImage | SkippedImage)[] = new Array(found.length);
  let next = 0;
  let done = 0;
  async function worker(): Promise<void> {
    for (let index = next++; index < found.length; index = next++) {
      const image = found[index] as FoundImage;
      results[index] = await measure(image, pageUrlOf, options.minSavings);
      options.onStep?.(`Measuring ${++done} of ${found.length} images`);
    }
  }
  const concurrency = options.concurrency ?? availableParallelism();
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, found.length)) }, worker));

  const images = results.filter((result): result is AuditedImage => 'status' in result).sort(byWaste);
  const skipped = results.filter((result): result is SkippedImage => 'reason' in result);
  return {
    pages: [...pageUrlOf].map(([url, finalUrl]) => ({ url, finalUrl })),
    mode: options.mode,
    viewports: options.mode === 'rendered' ? options.viewports : [],
    minSavings: options.minSavings,
    images,
    skipped,
    totals: totalsOf(images, options.mode === 'rendered' ? options.viewports : []),
  };
}

/** Downloads one image, converts it in memory at the preset its slot needs, and scores the difference. */
export async function measure(
  image: FoundImage,
  pageUrlOf: Map<string, string>,
  minSavings: number,
): Promise<AuditedImage | SkippedImage> {
  const pages = [...new Set(image.sightings.map((sighting) => sighting.page))];
  const thirdParty = pages.every((page) => isThirdParty(image.url, pageUrlOf.get(page) ?? page));
  const base = { url: image.url, pages, thirdParty };
  let data: Buffer;
  let input: ImageInfo;
  try {
    data = (await readSource(image.url)).data;
    input = await inspect(data);
  } catch (error) {
    return { ...base, reason: describeError(error) };
  }
  if (input.width <= 2 && input.height <= 2) return { ...base, reason: 'a tracking pixel', input };
  if (!SCORABLE.has(input.format)) {
    return { ...base, reason: `${input.format.toUpperCase()} isn't something gempeg optimizes yet`, input };
  }

  const drawn = image.sightings.flatMap((sighting) => drawnWidth(sighting, input) ?? []);
  const needed = drawn.length > 0 ? Math.max(...drawn) : undefined;
  // Unknown: keep its own size, capped by the widest preset, so only format and compression count.
  const preset = suggestPreset(needed ?? input.width);
  const smallest = WIDTH_PRESETS[suggestPreset(0)].width ?? 0;
  const exact =
    needed !== undefined && needed < smallest && input.width > needed * OVERSIZED_RATIO ? needed : undefined;
  const width = exact ?? WIDTH_PRESETS[preset].width;
  try {
    const webp = await convert(data, { format: 'webp', width });
    const avif = await convert(data, { format: 'avif', width });
    // AVIF keeps only the first frame of an animation, which would make it look far smaller than it is.
    const animated = avif.warnings.some((warning) => warning.includes('animated'));
    const wasted = Math.max(0, input.size - webp.output.size);
    return {
      ...base,
      viewports: [
        ...new Set(
          image.sightings.flatMap((sighting) =>
            sighting.viewport === undefined ? [] : [sighting.viewport as ViewportName],
          ),
        ),
      ],
      status: wasted >= minSavings ? 'fail' : 'pass',
      input,
      needed,
      preset,
      width: exact,
      webp: webp.output,
      avif: animated ? undefined : avif.output,
      wasted,
      findings: findingsFor(image, input, needed, webp.output),
    };
  } catch (error) {
    return { ...base, reason: describeError(error), input };
  }
}

/** What's wrong with an image, beyond its byte count. */
export function findingsFor(
  image: Pick<FoundImage, 'sightings'>,
  input: ImageInfo,
  needed: number | undefined,
  webp: ImageInfo,
): Finding[] {
  const findings: Finding[] = [];
  if (LEGACY.has(input.format)) findings.push('legacy-format');
  if (needed !== undefined && input.width > needed * OVERSIZED_RATIO) findings.push('oversized');
  if (needed !== undefined && input.width < needed) findings.push('undersized');
  if (!LEGACY.has(input.format) && webp.width === input.width && webp.size < input.size * (1 - POOR_COMPRESSION)) {
    findings.push('poorly-compressed');
  }
  const drawnAsImg = image.sightings.filter((sighting) => sighting.kind === 'img' && sighting.box !== undefined);
  if (input.width > SRCSET_ABOVE && drawnAsImg.length > 0 && drawnAsImg.every((sighting) => !sighting.responsive)) {
    findings.push('no-srcset');
  }
  return findings;
}

function byWaste(a: AuditedImage, b: AuditedImage): number {
  return b.wasted - a.wasted || b.input.size - a.input.size || a.url.localeCompare(b.url);
}

export function totalsOf(
  images: AuditedImage[],
  viewports: ViewportName[],
): { all: Subtotal; thirdParty: Subtotal; byViewport: Partial<Record<ViewportName, Subtotal>> } {
  const sum = (subset: AuditedImage[]): Subtotal => ({
    images: subset.length,
    before: subset.reduce((total, image) => total + image.input.size, 0),
    after: subset.reduce((total, image) => total + Math.min(image.input.size, image.webp.size), 0),
    failing: subset.filter((image) => image.status === 'fail').length,
    wasted: subset.reduce((total, image) => total + (image.status === 'fail' ? image.wasted : 0), 0),
  });
  const byViewport: Partial<Record<ViewportName, Subtotal>> = {};
  for (const viewport of viewports) {
    byViewport[viewport] = sum(images.filter((image) => image.viewports.includes(viewport)));
  }
  return { all: sum(images), thirdParty: sum(images.filter((image) => image.thirdParty)), byViewport };
}

/** The images a next step acts on: the failing ones, or with `all` every one that was measured. */
export function selected(result: AuditResult, { all = false }: { all?: boolean } = {}): AuditedImage[] {
  return all ? result.images : result.images.filter((image) => image.status === 'fail');
}

/**
 * A gempeg list file (see `parseList` in batch.ts): one `URL preset` line per image, largest saving
 * first. Third-party images are written commented out, since they're usually not ours to replace.
 */
export function listFile(result: AuditResult, options: { all?: boolean } = {}): string {
  const images = selected(result, options);
  const lines = [
    `# gempeg audit of ${result.pages.map((page) => page.url).join(', ')} on ${new Date().toISOString().slice(0, 10)}`,
    `# ${images.length} ${images.length === 1 ? 'image' : 'images'}, largest saving first. Convert with: gempeg --list <this file>`,
    ...images.map((image) => `${image.thirdParty ? '# third-party: ' : ''}${image.url} ${sizeOf(image)}`),
  ];
  return `${lines.join('\n')}\n`;
}

/** What to convert an image at: its exact width if it has one, else its preset. */
export function sizeOf(image: Pick<AuditedImage, 'preset' | 'width'>): WidthPreset | number {
  return image.width ?? image.preset;
}

/** The whole audit as JSON. */
export function auditReport(result: AuditResult): object {
  const info = (image: ImageInfo) => ({
    format: image.format,
    width: image.width,
    height: image.height,
    bytes: image.size,
  });
  return {
    tool: `gempeg ${VERSION}`,
    createdAt: new Date().toISOString(),
    pages: result.pages,
    mode: result.mode,
    viewports: result.viewports,
    minSavingsBytes: result.minSavings,
    totals: result.totals,
    images: result.images.map((image, index) => ({
      rank: index + 1,
      url: image.url,
      status: image.status,
      pages: image.pages,
      viewports: image.viewports,
      thirdParty: image.thirdParty,
      before: info(image.input),
      neededWidth: image.needed ?? null,
      preset: image.preset,
      width: image.width ?? null,
      webp: info(image.webp),
      avif: image.avif === undefined ? null : info(image.avif),
      wastedBytes: image.wasted,
      findings: image.findings,
    })),
    skipped: result.skipped.map((image) => ({
      url: image.url,
      pages: image.pages,
      thirdParty: image.thirdParty,
      reason: image.reason,
      ...(image.input === undefined ? {} : { before: info(image.input) }),
    })),
  };
}

export async function writeAuditReport(path: string, result: AuditResult): Promise<void> {
  await writeFile(path, `${JSON.stringify(auditReport(result), null, 2)}\n`);
}

export async function writeAuditList(path: string, result: AuditResult, options: { all?: boolean } = {}) {
  await writeFile(path, listFile(result, options));
}

export interface Downloaded {
  url: string;
  path?: string;
  error?: string;
}

/**
 * Saves the selected originals into `dir` unchanged, named as gempeg names downloads (`-1`, `-2` on
 * clashes), with the extension from the URL or else from the format. Existing files are kept unless
 * `overwrite`. One failure doesn't stop the rest.
 */
export async function downloadOriginals(
  images: Pick<AuditedImage, 'url' | 'input'>[],
  dir: string,
  { overwrite = false }: { overwrite?: boolean } = {},
): Promise<Downloaded[]> {
  const taken = new Set<string>();
  const results: Downloaded[] = [];
  for (const image of images) {
    const name = nameFromUrl(image.url);
    const extension = sourceExtension(image.url) || `.${image.input.format === 'jpeg' ? 'jpg' : image.input.format}`;
    let file = `${name}${extension}`;
    for (let n = 1; taken.has(file.toLowerCase()); n++) file = `${name}-${n}${extension}`;
    taken.add(file.toLowerCase());
    const path = join(dir, file);
    try {
      const { data } = await readSource(image.url);
      await writeOutput(path, data, { overwrite });
      results.push({ url: image.url, path });
    } catch (error) {
      results.push({ url: image.url, error: describeError(error) });
    }
  }
  return results;
}
