import { FILE_FORMATS, type FileFormat } from './presets.ts';

export interface SnippetFile {
  /** Where the page finds the file, relative and with forward slashes, e.g. `card-320w.webp` */
  path: string;
  width: number;
  height: number;
}

/** One format's files, smallest first. */
export interface SnippetSet {
  format: FileFormat;
  files: SnippetFile[];
}

/**
 * HTML for a responsive set, ready to paste: `<img srcset sizes>` for one format, or a `<picture>` with a
 * `<source>` for each set but the last, which the `<img>` uses as the fallback. The `<img>`'s `src`,
 * `width` and `height` come from the fallback's largest file. `alt` is left empty for the author to fill in.
 */
export function snippet(sets: SnippetSet[], { sizes, lazy }: { sizes: string; lazy: boolean }): string {
  const fallback = sets.at(-1);
  const largest = fallback?.files.at(-1);
  if (fallback === undefined || largest === undefined) throw new Error('A snippet needs at least one file.');

  const img = [
    `<img src="${url(largest.path)}"`,
    `srcset="${srcset(fallback.files)}"`,
    `sizes="${sizes}"`,
    `width="${largest.width}" height="${largest.height}" alt=""${lazy ? ' loading="lazy"' : ''}>`,
  ].join(' ');
  if (sets.length === 1) return img;

  const sources = sets
    .slice(0, -1)
    .map((set) => `  <source type="${FILE_FORMATS[set.format].mime}" srcset="${srcset(set.files)}" sizes="${sizes}">`);
  return ['<picture>', ...sources, `  ${img}`, '</picture>'].join('\n');
}

function srcset(files: SnippetFile[]): string {
  return files.map((file) => `${url(file.path)} ${file.width}w`).join(', ');
}

/** Percent-encodes each path segment, so spaces, commas or quotes in a name can't break `srcset` or the attribute. */
function url(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}
