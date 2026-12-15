# GEMpeg

`gempeg` converts and resizes images into web-optimized WebP. It takes files, folders, URLs or a list, either as a one-liner or through prompts. It was built to clear Lighthouse's "Improve image delivery" findings on www.gia.edu, where it cuts the homepage's image bytes by about 82% ([audit](docs/SITE-AUDIT.md)).

## Setup

You need Node.js 24 or newer (26 LTS recommended) and pnpm 12.

```sh
pnpm install && pnpm build
alias gempeg="node $PWD/dist/cli.js"   # run in the repo root; add to ~/.zshrc to keep it
gempeg --help
```

`pnpm dev <args>` runs the source without a build. It resolves relative paths from the repo root.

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

Batches take several images, a folder or a list:

```sh
gempeg a.jpg b.png https://www.gia.edu/dam/cards/featured-gems-bg.jpg -y
gempeg assets/ -p content -y                 # recursive; sub-folders are kept under -o
gempeg -l examples/gia-homepage.txt -y       # a preset or width on each line; see List files
gempeg -l list.txt --report report.json -y   # also write a JSON report
```

A single image prints `source → output  dimensions  sizes  (saving)`. A batch prints that line for each image as it finishes, then a total such as `26 images: 26 converted. 1.9 MiB → 350 KiB (82% smaller)`.

## Interactive mode

Run `gempeg` in a terminal, with or without arguments, and it asks for whatever you left out. Enter accepts each default; Ctrl-C or Esc cancels.

1. **Where is the image?** A file or a URL. The file picker starts on the folder's first image. Type to filter, and press Tab to open a folder.
2. **Optimize for web?** Yes means quality 80 with metadata removed. No asks for a quality (90 by default) and whether to keep metadata.
3. **How will the image be used?** Pick a preset or a custom width.
4. **Output folder:** `optimized` by default.
5. **Convert … → …?** If the output already exists, this asks **Replace it?** instead, defaulting to No.

Batches skip step 1 and say how many images they found. They ask steps 2–4 once, and skip step 3 when every list line sets its own width. If outputs already exist, **Replace them?** comes next, and No skips those images. Then **Convert N images?**, a progress counter and a summary of each file.

## Presets

| Preset           | Max width | For                                    |
| ---------------- | --------- | -------------------------------------- |
| `hero` (default) | 1920      | Full-width hero banners, desktop       |
| `hero-mobile`    | 960       | Hero banners, mobile source (≤ 767 px) |
| `content`        | 1280      | Images in article bodies               |
| `card`           | 640       | 16:9 cards and thumbnails              |
| `original`       | none      | Keep the size; convert only            |

The widths are sized for 2× screens, from measurements of www.gia.edu ([WEB-DEFAULTS](docs/WEB-DEFAULTS.md)). Nothing is ever upscaled.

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

- Files are written as `<out>/<name>.webp`, where `<out>` is `./optimized` unless you pass `-o`, and `<name>` comes from the file name or the URL path.
- An existing file is never replaced unless you pass `--overwrite` or answer Yes at the prompt.
- In a batch, clashing names get `-1`, `-2`. A scanned folder's sub-folders are mirrored under `-o`, and images already inside `-o` are skipped.
- Downloads accept only `http(s)` URLs. They give up after 30 s, refuse anything over 50 MiB, and must actually be images.
- Exit codes: `0` when done or declined, `1` for any failure (the rest of a batch still converts), `130` when cancelled.

AVIF, JPEG and PNG output and responsive `srcset` sets are planned next; see [docs/PLAN.md](docs/PLAN.md).

## Docs

- [docs/PLAN.md](docs/PLAN.md): build sessions and progress
- [docs/DECISIONS.md](docs/DECISIONS.md): the libraries chosen and why
- [docs/WEB-DEFAULTS.md](docs/WEB-DEFAULTS.md): encoder settings and presets
- [docs/SITE-AUDIT.md](docs/SITE-AUDIT.md): the www.gia.edu measurements behind them

Development: `pnpm test`, `pnpm lint`, `pnpm typecheck` and `pnpm build`. Conventions are in [CLAUDE.md](CLAUDE.md).
