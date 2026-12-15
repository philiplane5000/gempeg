// Usage: node tools/site-audit/analyze.mjs <results.json> [<results.json> ...]
//
// Summarizes measure-images.mjs output. For each page and same-site raster image it prints the file's
// size and bytes, then per viewport the rendered box (CSS px), object-fit, and the file width that box
// needs (drawn width x DPR). "file x1.40" means the file is 1.4 times wider than needed; below 1 means
// the browser upscales it.
import { readFileSync } from 'node:fs';

const runs = process.argv
  .slice(2)
  .flatMap((file) => JSON.parse(readFileSync(file, 'utf8')))
  .filter((run) => !run.error);
if (runs.length === 0) {
  console.error('usage: node tools/site-audit/analyze.mjs <results.json> [...]');
  process.exit(2);
}
const viewportNames = [...new Set(runs.map((run) => run.viewport.name))];

// Width the file is drawn at, in device pixels. With object-fit/background-size "cover" the image is
// scaled to fill the box, so its drawn width can be larger than the box.
function neededWidth(row, dpr) {
  const [boxW, boxH] = row.box;
  const [fileW, fileH] = row.natural ?? [0, 0];
  if (!boxW || !boxH) return null;
  const fit = row.type === 'css-bg' ? ({ cover: 'cover', contain: 'contain' }[row.bgSize] ?? 'fill') : row.objectFit;
  let drawn = boxW;
  if (fileW && fileH && (fit === 'cover' || fit === 'contain' || fit === 'scale-down')) {
    const scale = fit === 'cover' ? Math.max(boxW / fileW, boxH / fileH) : Math.min(boxW / fileW, boxH / fileH);
    drawn = fileW * (fit === 'scale-down' ? Math.min(1, scale) : scale);
  } else if (fit === 'none' && fileW) {
    drawn = fileW;
  }
  return Math.round(drawn * dpr);
}

for (const page of new Set(runs.map((run) => run.page))) {
  const pageRuns = runs.filter((run) => run.page === page);
  const origin = new URL(page).origin;
  const short = (url) => (url.startsWith(origin) ? url.slice(origin.length) : url);

  console.log(`\n## ${page}`);
  for (const run of pageRuns) {
    const lcp = run.lcp?.url ? short(run.lcp.url) : (run.lcp?.tag ?? 'n/a');
    console.log(
      `  ${run.viewport.name.padEnd(12)} ${run.viewport.width}x${run.viewport.height}@${run.viewport.dpr}  LCP: ${lcp}`,
    );
  }

  const bytes = new Map();
  for (const run of pageRuns) {
    for (const res of run.resources) {
      if (res.encoded) bytes.set(short(res.url), Math.max(bytes.get(short(res.url)) ?? 0, res.encoded));
    }
  }

  const images = new Map();
  for (const run of pageRuns) {
    for (const row of run.rows) {
      if (!row.src?.startsWith(origin) || /\.svg(\?|$)/i.test(row.src)) continue;
      const key = short(row.src);
      const entry = images.get(key) ?? { natural: row.natural, ctx: row.ctx, flags: new Set(), byViewport: {} };
      if (row.natural?.[0]) entry.natural = row.natural;
      if (row.loading) entry.flags.add(`loading=${row.loading}`);
      if (row.fetchPriority) entry.flags.add(`fetchpriority=${row.fetchPriority}`);
      if (row.hasSrcset) entry.flags.add('srcset');
      const previous = entry.byViewport[run.viewport.name];
      if (!previous || row.box[0] > previous.box[0]) {
        entry.byViewport[run.viewport.name] = {
          box: row.box,
          fit: row.type === 'css-bg' ? `background-size:${row.bgSize}` : row.objectFit,
          hidden: row.hidden,
          need: neededWidth(row, run.viewport.dpr),
        };
      }
      images.set(key, entry);
    }
  }

  for (const [src, entry] of images) {
    const size = bytes.has(src) ? `${Math.round(bytes.get(src) / 1024)} KiB` : 'size unknown';
    const where = entry.ctx ? `, in ${entry.ctx}` : '';
    console.log(
      `\n  ${src}\n    file ${entry.natural?.[0]}x${entry.natural?.[1]}, ${size}${where} ${[...entry.flags].join(' ')}`,
    );
    for (const name of viewportNames) {
      const v = entry.byViewport[name];
      if (!v) {
        console.log(`    ${name.padEnd(12)} not rendered`);
        continue;
      }
      const ratio = v.need && entry.natural?.[0] ? (entry.natural[0] / v.need).toFixed(2) : '?';
      const fit = v.fit && v.fit !== 'fill' ? ` ${v.fit}` : '';
      const box = `${Math.round(v.box[0])}x${Math.round(v.box[1])}`;
      console.log(
        `    ${name.padEnd(12)} ${box}${fit}${v.hidden ? ' (hidden)' : ''} -> needs ${v.need ?? '?'}px (file x${ratio})`,
      );
    }
  }
}
