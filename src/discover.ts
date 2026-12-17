// Finding the images on a page. Pure: the static scan reads HTML that sources.ts fetched, and the
// rendered scan (chrome.ts) reports what Chrome drew. Both produce sightings, merged here by URL.

/** How the page uses an image. */
export type ImageKind = 'img' | 'background' | 'preload' | 'meta';

/** One place an image appears on a page, as one scan saw it. */
export interface Sighting {
  url: string;
  kind: ImageKind;
  /** The page it was found on, as given. */
  page: string;
  /** Rendered scans only: the viewport's name, such as `mobile`. */
  viewport?: string | undefined;
  /** Device pixel ratio of that viewport. */
  dpr?: number | undefined;
  /** Rendered box in CSS px. Undefined when not drawn (hidden, or a static scan). */
  box?: { width: number; height: number } | undefined;
  /** `object-fit` of an `<img>`, or `background-size` of a background. */
  fit?: string | undefined;
  /** An `<img>` with its own `srcset`, or inside a `<picture>`. */
  responsive?: boolean | undefined;
}

/** An image and every place it was seen, across pages and viewports. */
export interface FoundImage {
  url: string;
  sightings: Sighting[];
}

const IMAGE_EXTENSION = /\.(jpe?g|png|webp|avif|gif|svg|tiff?|bmp|ico)(\?|#|$)/i;

/**
 * Every image URL the HTML refers to: `<img src srcset>` (and the `data-src`/`data-srcset` of lazy
 * loaders), `<source srcset>`, `<link rel=preload as=image>`, `og:image` and `twitter:image`, and
 * `url()` in `style` attributes and `<style>` blocks. Relative URLs resolve against `pageUrl`. A small
 * tag scanner rather than a parser: it doesn't run scripts, so images added by JavaScript are missed.
 */
export function imagesInHtml(html: string, pageUrl: string, page: string = pageUrl): Sighting[] {
  const found: Sighting[] = [];
  const base = baseHref(html, pageUrl);
  const add = (raw: string | undefined, kind: ImageKind, extra: Partial<Sighting> = {}) => {
    const url = resolveUrl(raw, base);
    if (url !== undefined) found.push({ url, kind, page, ...extra });
  };
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, '');

  for (const match of withoutComments.matchAll(/<(img|source|link|meta)\b([^>]*)>/gi)) {
    const tag = (match[1] ?? '').toLowerCase();
    const attrs = attributes(match[2] ?? '');
    if (tag === 'img') {
      const responsive = attrs.has('srcset') || attrs.has('data-srcset');
      add(attrs.get('src'), 'img', { responsive });
      add(attrs.get('data-src'), 'img', { responsive });
      for (const url of srcsetUrls(attrs.get('srcset'))) add(url, 'img', { responsive });
      for (const url of srcsetUrls(attrs.get('data-srcset'))) add(url, 'img', { responsive });
    } else if (tag === 'source') {
      for (const url of srcsetUrls(attrs.get('srcset') ?? attrs.get('data-srcset'))) {
        add(url, 'img', { responsive: true });
      }
    } else if (tag === 'link') {
      const rel = (attrs.get('rel') ?? '').toLowerCase().split(/\s+/);
      if (rel.includes('preload') && attrs.get('as')?.toLowerCase() === 'image') {
        add(attrs.get('href'), 'preload');
        for (const url of srcsetUrls(attrs.get('imagesrcset'))) add(url, 'preload');
      }
    } else {
      const name = (attrs.get('property') ?? attrs.get('name') ?? '').toLowerCase();
      if (name === 'og:image' || name === 'og:image:url' || name === 'twitter:image') add(attrs.get('content'), 'meta');
    }
  }

  for (const match of withoutComments.matchAll(/\sstyle\s*=\s*("([^"]*)"|'([^']*)')/gi)) {
    for (const url of cssUrls(decodeEntities(match[2] ?? match[3] ?? ''))) add(url, 'background');
  }
  for (const match of withoutComments.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    for (const url of cssUrls(match[1] ?? '')) add(url, 'background');
  }
  return found;
}

/** Groups sightings by URL, keeping first-seen order. */
export function mergeSightings(sightings: Sighting[]): FoundImage[] {
  const byUrl = new Map<string, FoundImage>();
  for (const sighting of sightings) {
    const image = byUrl.get(sighting.url);
    if (image === undefined) byUrl.set(sighting.url, { url: sighting.url, sightings: [sighting] });
    else image.sightings.push(sighting);
  }
  return [...byUrl.values()];
}

/**
 * Whether an image is served by another site than the page, comparing registrable domains: the last
 * two labels of the host (three for hosts like `example.co.uk`), so `images.gia.edu` and `www.gia.edu`
 * are the same site. An approximation of the public suffix list, without the dependency.
 */
export function isThirdParty(imageUrl: string, pageUrl: string): boolean {
  return siteOf(imageUrl) !== siteOf(pageUrl);
}

function siteOf(url: string): string {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
  if (/^[\d.]+$/.test(host) || host.startsWith('[')) return host; // IP addresses
  const labels = host.split('.');
  const country = labels.length > 2 && (labels.at(-1)?.length ?? 0) === 2 && (labels.at(-2)?.length ?? 0) <= 3;
  return labels.slice(country ? -3 : -2).join('.');
}

/** The file width an image is drawn at in one sighting, in device px, or undefined if it wasn't drawn. */
export function drawnWidth(sighting: Sighting, natural: { width: number; height: number }): number | undefined {
  const { box, dpr = 1 } = sighting;
  if (box === undefined || box.width <= 0 || box.height <= 0) return undefined;
  const fit = sighting.fit ?? 'fill';
  const ratio = natural.height > 0 ? natural.width / natural.height : 0;
  let css = box.width;
  if (ratio > 0 && fit === 'cover') css = Math.max(box.width, box.height * ratio);
  else if (ratio > 0 && fit === 'contain') css = Math.min(box.width, box.height * ratio);
  else if (fit === 'none' || fit === 'auto') css = natural.width;
  else if (ratio > 0 && fit === 'scale-down') css = Math.min(natural.width, box.width, box.height * ratio);
  return Math.ceil(css * dpr);
}

function baseHref(html: string, pageUrl: string): string {
  const match = html.match(/<base\b[^>]*\shref\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i);
  const href = match ? decodeEntities(match[2] ?? match[3] ?? match[4] ?? '') : '';
  return (href && URL.canParse(href, pageUrl) ? new URL(href, pageUrl).href : undefined) ?? pageUrl;
}

/** An http(s) URL, or undefined for `data:` URIs, empty values and anything unparseable. */
function resolveUrl(raw: string | undefined, base: string): string | undefined {
  const value = raw?.trim();
  if (!value || /^(data|blob|javascript|about):/i.test(value)) return undefined;
  if (!URL.canParse(value, base)) return undefined;
  const url = new URL(value, base);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
  url.hash = '';
  return url.href;
}

function attributes(source: string): Map<string, string> {
  const attrs = new Map<string, string>();
  for (const match of source.matchAll(/([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?/g)) {
    const name = (match[1] ?? '').toLowerCase();
    if (!attrs.has(name)) attrs.set(name, decodeEntities(match[2] ?? match[3] ?? match[4] ?? ''));
  }
  return attrs;
}

/**
 * `a.jpg 1x, b.jpg 2x` → the URLs, read the way the HTML spec does: a URL runs to the next whitespace
 * (so it may contain commas, minus a trailing one), and its descriptors run to the next comma.
 */
function srcsetUrls(srcset: string | undefined): string[] {
  const urls: string[] = [];
  let rest = srcset ?? '';
  for (;;) {
    rest = rest.replace(/^[\s,]+/, '');
    if (rest === '') return urls;
    const url = rest.match(/^\S+/)?.[0] ?? '';
    rest = rest.slice(url.length);
    if (url.endsWith(',')) {
      urls.push(url.replace(/,+$/, ''));
      continue;
    }
    urls.push(url);
    const comma = rest.indexOf(',');
    rest = comma === -1 ? '' : rest.slice(comma + 1);
  }
}

/** Image URLs in CSS `url()`s. Fonts and other non-image files are left out. */
function cssUrls(css: string): string[] {
  return [...css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi)]
    .map((match) => (match[1] ?? match[2] ?? match[3] ?? '').trim())
    .filter((url) => IMAGE_EXTENSION.test(url));
}

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt);/gi, (whole, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower.startsWith('#x')) return String.fromCodePoint(Number.parseInt(lower.slice(2), 16));
    if (lower.startsWith('#')) return String.fromCodePoint(Number(lower.slice(1)));
    return { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' }[lower] ?? whole;
  });
}
