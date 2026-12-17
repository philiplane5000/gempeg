# GEMpeg

`gempeg` converts and resizes images for the web: WebP by default, or AVIF, JPEG or PNG, as one file or as a responsive `srcset` set with markup to paste. It takes files, folders, URLs or a list, either as a one-liner or through prompts. It was built to clear Lighthouse's "Improve image delivery" findings on www.gia.edu, where it cuts the homepage's image bytes by about 82% ([audit](docs/SITE-AUDIT.md)).

> **Beta.** GEMpeg is pre-1.0, so flags and output may still change between minor versions (0.2 → 0.3). Converting files, URLs and batches is the settled part. [`gempeg audit`](#auditing-a-page-experimental) is experimental and the least settled. What 1.0 needs is listed under "Later" in [docs/PLAN.md](docs/PLAN.md#later).

## Setup

You need Node.js 24 or newer (26 LTS recommended) and pnpm 12.

```sh
git clone https://github.com/philiplane5000/gempeg.git && cd gempeg
pnpm install && pnpm build
pnpm setup                     # once per machine: puts pnpm's global bin folder on PATH (edits ~/.zshrc)
source ~/.zshrc
pnpm add --global "$PWD"       # installs the `gempeg` command
gempeg --version
```

The global command links to this folder, so after a `git pull`, `pnpm build` is all it takes to update it. To remove it, run `pnpm remove --global gempeg`. If you'd rather not install it, `alias gempeg="node $PWD/dist/cli.js"` works too.

`pnpm dev <args>` runs the source without a build. It resolves relative paths from the repo root.

### Standalone binary (experimental)

`pnpm build:bin` compiles gempeg into a single executable that runs without Node or an install. Building needs [Bun](https://bun.sh) (`brew install oven-sh/bun/bun`). The files land in `dist-bin/`, about 100–125 MB each:

```sh
pnpm build:bin                                         # this machine, e.g. dist-bin/gempeg-0.2.0-darwin-arm64
pnpm build:bin darwin-arm64 darwin-x64 linux-x64 linux-arm64
cp dist-bin/gempeg-0.2.0-darwin-arm64 /usr/local/bin/gempeg   # or anywhere on PATH
```

- The macOS builds aren't notarized. A copy downloaded in a browser is blocked by Gatekeeper until you run `xattr -d com.apple.quarantine gempeg`, or allow it in System Settings → Privacy & Security.
- The Linux builds run on glibc distributions such as Debian, Ubuntu and Fedora (tested in a bare Debian container), not on Alpine.
- On first run, the binary writes its copy of libvips (about 18 MB) to `$TMPDIR/gempeg-libvips/`.

How it works, and why: [DECISIONS.md D15](docs/DECISIONS.md#d15-standalone-binaries-bun-build---compile-with-libvips-preloaded).

## One-liners

`-y` skips the prompts and takes the defaults. Leave it off in a terminal to be asked for anything you didn't pass.

```sh
gempeg photo.jpg -y                          # → optimized/photo.webp: max 1920 px, quality 80, metadata removed
gempeg https://www.gia.edu/dam/cards/GIA-Diamond-Side-View_216x122_YMAL-3.jpg -p card -y
gempeg banner.jpg -p hero-mobile -y          # a width preset (below)
gempeg banner.jpg -w 1200 -y                 # an exact maximum width; overrides -p
gempeg photo.png -q 70 -y                    # quality 1–100 (default 80)
gempeg photo.jpg --keep-metadata -y          # keep EXIF, XMP and the colour profile
gempeg photo.jpg -o public/img --overwrite -y   # another folder, replacing existing files
```

Other formats (see [Formats](#formats)):

```sh
gempeg photo.jpg -f avif -y                  # → photo.avif
gempeg photo.png -f jpeg -y                  # transparency becomes white
gempeg logo.png -f png -p original -y        # 256-colour palette; add -q 100 for full colour
gempeg assets/ -f original -y                # JPEG stays JPEG, PNG stays PNG
gempeg spinner.gif -y                        # animated GIF → animated WebP
```

Responsive sets write one file per width and print the markup:

```sh
gempeg card.png -p card --srcset -y          # → card-320w.webp, card-480w.webp, card-640w.webp
gempeg hero.jpg -f avif --srcset -y          # AVIF and WebP sets in a <picture>
gempeg photo.jpg --widths 400,800,1200 -y    # your own widths (implies --srcset)
gempeg -l examples/gia-homepage.txt --srcset --report report.json -y   # snippets go in the report too
```

```html
<img src="card-640w.webp" srcset="card-320w.webp 320w, card-480w.webp 480w, card-640w.webp 640w" sizes="(max-width: 767px) 100vw, 320px" width="640" height="360" alt="" loading="lazy">
```

Fill in `alt`, and prefix the file names with the folder's URL once they're uploaded. `sizes` and `loading` come from the preset ([WEB-DEFAULTS](docs/WEB-DEFAULTS.md#responsive-sets---srcset)).

Batches take several images, a folder or a list:

```sh
gempeg a.jpg b.png https://www.gia.edu/dam/cards/featured-gems-bg.jpg -y
gempeg assets/ -p content -y                 # recursive; sub-folders are kept under -o
gempeg -l examples/gia-homepage.txt -y       # a preset or width on each line; see List files
gempeg -l list.txt --report report.json -y   # also write a JSON report
```

Each file written prints `source → output  dimensions  sizes  (saving)`. A batch prints those as each image finishes, then any snippets (each under an `<!-- image -->` comment), then a total such as `26 images: 26 converted. 1.9 MiB → 350 KiB (82% smaller)`. With `--srcset` the total adds up every file instead: `26 images: 26 converted into 45 files. 1.9 MiB → 539 KiB in all.`

## Auditing a page (experimental)

> **Experimental.** `gempeg audit` is new, and its flags and output may change between versions. It says so each time it runs.

`gempeg audit` finds the images on a page, works out what gempeg would save on each, and ranks them, largest saving first. Nothing is downloaded or converted unless you ask. It needs nothing beyond Node, unless you add `--render`, which needs Chrome.

```sh
gempeg audit https://www.gia.edu/                       # the ranked table and totals
gempeg audit https://www.gia.edu/ -y --list audit.txt   # also write the failing images as a list…
gempeg --list audit.txt -y                              # …and convert exactly those
gempeg audit https://www.gia.edu/ --download originals  # save the failing originals, unchanged
gempeg audit https://www.gia.edu/ --report audit.json   # everything, as JSON
gempeg audit https://www.gia.edu/ --fail-on-findings    # exit 1 if any image fails, for CI
gempeg audit https://www.gia.edu/ --render              # measure drawn widths in Chrome (must be installed)
```

With `--render`:

```text
  #      saving  size → WebP          type  width → needed    convert at   image  findings
  1  ✗  -284 KiB  321 KiB → 37 KiB     JPEG  1920 → 1728 px    hero         EM-1305_1920x550_…_FINAL.jpg  legacy-format
  2  ✗  -234 KiB  301 KiB → 68 KiB     JPEG  1334 → 815 px     hero-mobile  fa26-gg-banner-1334x1146.jpg  legacy-format, oversized

mobile: 25 images, 1.3 MiB → 215 KiB at gempeg's presets (83% smaller). 21 fail, saving 1.0 MiB.
```

- **How images are found.** By default, the page's HTML is scanned: `<img>` and its `srcset`, `<picture>` sources, image preloads, `og:image` and inline backgrounds. That misses images added by JavaScript and can't tell how wide each image is drawn, so each is measured at its own size (capped at `hero`). On www.gia.edu it found the same 30 images as `--render` in about 4 s instead of 40.
- **`--render` (needs Chrome).** Loads the page in Google Chrome or Chromium, headless, at Lighthouse's mobile (412 px at 1.75x) and desktop (1350 px at 1x) sizes, scrolling so lazy images load. That adds the width each image is drawn at, so oversized images are converted at the preset their slot needs (or an exact width when narrower than `card`), plus `oversized`, `undersized` and `no-srcset` findings and totals per screen size. `--viewport mobile` or `desktop` loads just one. Set `CHROME_PATH` if Chrome isn't in the usual place. If Chrome can't be found, `--render` stops with an error rather than quietly scanning the HTML.
- **How they're scored.** Each image is downloaded and converted in memory to WebP. An image fails when that saves at least `--min-savings` (4 KiB, Lighthouse's threshold); `--all` lists the passing images too. The JSON report also has AVIF sizes.
- **Findings.** `legacy-format` (JPEG, PNG or GIF) and `poorly-compressed` (a WebP or AVIF that still shrinks over 30%). With `--render`, also `oversized` (over 1.5× wider than drawn), `undersized` (narrower than drawn, which re-encoding can't fix) and `no-srcset` (over 640 px with no `srcset`). SVGs and tracking pixels are listed as not scored.
- **What next.** In a terminal, "What next?" offers to save the list, download the originals or convert them now. The default is to do nothing. Images from other sites are commented out in the list and left out of "convert now".

## Interactive mode

Run `gempeg` in a terminal, with or without arguments, and it asks for whatever you left out. Enter accepts each default; Ctrl-C or Esc cancels.

1. **Where is the image?** A file or a URL. The file picker starts on the folder's first image. Type to filter, and press Tab to open a folder.
2. **Output format:** WebP by default.
3. **Optimize for web?** Yes uses the format's web settings with metadata removed. No asks for a quality (10 above the web default, such as 90 for WebP) and whether to keep metadata. For PNG, No means full colour, so there's no quality to ask.
4. **How will the image be used?** Pick a preset or a custom width. With `--srcset` the presets show their widths.
5. **Output folder:** `optimized` by default.
6. **Convert … → …?** A set is shown as `optimized/card-{320,480,640}w.webp`. If any output already exists, this asks **Replace it?** instead, defaulting to No.

Batches skip step 1 and say how many images they found. They ask steps 2–5 once, and skip step 4 when every list line sets its own width. If outputs already exist, **Replace them?** comes next, and No skips those images. Then **Convert N images?**, a progress counter and a summary of each file. Snippets print after the summary, outside the frame, so they copy cleanly.

## Formats

| `-f`             | Web settings        | For                                                                                             |
| ---------------- | ------------------- | ----------------------------------------------------------------------------------------------- |
| `webp` (default) | quality 80          | Everything; works in every browser. Animated GIFs stay animated                                 |
| `avif`           | quality 50          | About 40% smaller than WebP, twice as slow. `--srcset` adds a WebP fallback in a `<picture>`    |
| `jpeg`           | quality 80, mozjpeg | Slots that must stay JPEG. Transparency becomes white                                           |
| `png`            | 256-colour palette  | Flat graphics that must stay PNG. `-q` sets the palette quality; `-q 100` keeps every colour    |
| `original`       | each format's own   | Keeping each input's format: JPEG, PNG, WebP, AVIF, GIF. Anything else (TIFF, SVG) becomes WebP |

## Presets

| Preset           | Max width | `--srcset` widths | For                                    |
| ---------------- | --------- | ----------------- | -------------------------------------- |
| `hero` (default) | 1920      | 960, 1280, 1920   | Full-width hero banners, desktop       |
| `hero-mobile`    | 960       | 640, 960          | Hero banners, mobile source (≤ 767 px) |
| `content`        | 1280      | 640, 960, 1280    | Images in article bodies               |
| `card`           | 640       | 320, 480, 640     | 16:9 cards and thumbnails              |
| `original`       | none      | none (one file)   | Keep the size; convert only            |

The widths are sized for 2× screens, from measurements of www.gia.edu ([WEB-DEFAULTS](docs/WEB-DEFAULTS.md)). Nothing is ever upscaled: a set stops at the input's own width. With `-w <px>`, `--srcset` writes ½, ¾ and the full width.

## List files

```text
# One URL or path per line, optionally followed by a preset or a width in px.
https://www.gia.edu/dam/EM-1305_1920x550_2027-CERTIFICATION_FHH-Watch-Essentials-Class-_HPH_FINAL.jpg hero
https://www.gia.edu/dam/cards/GIA-Diamond-Side-View_216x122_YMAL-3.jpg card
photos/logo.png 124
photos/banner.jpg
```

A line without a preset or width uses `-p` or `-w` (`hero` by default). Relative paths are resolved from the list file's folder. [`examples/gia-homepage.txt`](examples/gia-homepage.txt) lists every homepage image from the audit.

## Output

- Files are written as `<out>/<name>.<ext>`, or `<out>/<name>-<width>w.<ext>` in a set. `<out>` is `./optimized` unless you pass `-o`, and `<name>` comes from the file name or the URL path.
- An existing file is never replaced unless you pass `--overwrite` or answer Yes at the prompt. If any file of a set exists, none of the set is written.
- In a batch, clashing names get `-1`, `-2`. A scanned folder's sub-folders are mirrored under `-o`, and images already inside `-o` are skipped.
- Downloads accept only `http(s)` URLs. They give up after 30 s, refuse anything over 50 MiB, and must actually be images.
- Exit codes: `0` when done or declined, `1` for any failure (the rest of a batch still converts), `130` when cancelled.

## Docs

- [docs/PLAN.md](docs/PLAN.md): build sessions and progress
- [docs/DECISIONS.md](docs/DECISIONS.md): the libraries chosen and why
- [docs/WEB-DEFAULTS.md](docs/WEB-DEFAULTS.md): encoder settings, presets and `srcset` sets
- [docs/SITE-AUDIT.md](docs/SITE-AUDIT.md): the www.gia.edu measurements behind them, and how to re-run them

Development: `pnpm test`, `pnpm lint`, `pnpm typecheck` and `pnpm build`. Conventions are in [CLAUDE.md](CLAUDE.md).
