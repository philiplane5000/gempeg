# Plan

GEMpeg (command `gempeg`) turns JPG, PNG or WebP files and URLs into web-optimized images (WebP by default) at the width each slot needs. Each session below fits in one sitting and leaves a working tool.

How to work through it:

- Start each session by reading `CLAUDE.md`, then pick the first session here that isn't checked off.
- A session is done when its "Done when" checks pass and lint, typecheck and tests all pass.
- Work on a `session/<n>-<slug>` branch, never on `main` (see `CLAUDE.md`). Then check off its items, add a row to the session log, commit and open a pull request.

## Session 1: Scaffold

- [x] `package.json`: name `gempeg`, `"type": "module"`, `bin: { "gempeg": "dist/cli.js" }`, `engines.node: ">=24"`, `packageManager` set to the installed pnpm (12.29.0 on 2026-12-15), exact versions
- [x] Dependencies: `sharp`, `@clack/prompts` and `commander`. Dev dependencies: `typescript` (7), `@types/node`, `vitest` and `@biomejs/biome`
- [x] `tsconfig.json` sets:
  - `module` and `moduleResolution`: `nodenext`
  - `target`: `es2024`
  - `strict`, `erasableSyntaxOnly`, `verbatimModuleSyntax` and `rewriteRelativeImportExtensions`
  - `types: ["node"]`. `tsconfig.json` only type-checks (`noEmit`); `tsconfig.build.json` adds `rootDir: "src"` and `outDir: "dist"`
- [x] Config for Biome and Vitest. Biome checks the whole repo, `tools/` included (formatted to pass)
- [x] Scripts: `dev` (`node src/cli.ts`), `build`, `test`, `lint`, `typecheck`, plus `format`
- [x] `src/cli.ts` built on commander, with `--help` and `--version`. A `.nvmrc` with `26`

Done when `pnpm dev --help` prints usage, `pnpm build && node dist/cli.js --version` works, and one smoke test passes.

## Session 2: Core conversion (flags only)

- [x] `src/presets.ts`: the WebP settings and width presets from `WEB-DEFAULTS.md` (other formats arrive in session 6)
- [x] `src/convert.ts`: `convert(input: Buffer, options) → { data, input, output, warnings }`, running the pipeline from `WEB-DEFAULTS.md`. No file or network I/O
- [x] Write output to `--out` (default `./optimized`) as `<name>.<ext>` (`src/output.ts`). Never overwrite unless `--overwrite` is given
- [x] Report each file's dimensions and size before and after, with the percent saved (`src/report.ts`). Warn when the output isn't smaller, and when an animated input is cut to one frame
- [x] Flags: `gempeg <file> [--format webp] [--preset hero|hero-mobile|content|card|original] [--width N] [--quality N] [--out dir] [--overwrite]`. `--help` lists the presets
- [x] Tests on generated images, covering:
  - downscaling, and no upscaling
  - EXIF orientation 6 gets rotated
  - metadata is stripped
  - WebP output keeps transparency
  - WebP input gets re-encoded
  - also: quality, both warnings, non-image input, and the CLI end to end (writing, presets, `--overwrite`, bad flags)

Done when `pnpm dev photo.jpg` writes `optimized/photo.webp` with the `hero` preset and prints the saving.

## Session 3: Interactive prompts

- [x] `src/prompts.ts` (the only file that imports `@clack/prompts`) asks, in order:
  1. Source: a file picker with autocomplete. It starts on the folder's first image, so Enter skips sub-folders that sort first. The URL option comes in session 4
  2. Format: skipped while WebP is the only format, and asked from session 6
  3. Optimize for web: Yes by default
  4. Width preset: `hero` by default, or a custom width
  5. Output folder
  6. Confirm. Skipped when the flags covered everything. If the output exists, this becomes "Replace it?", No by default
- [x] Answering No to "Optimize for web" asks for the quality (90 by default) and whether to keep metadata (Yes by default). New flags: `--keep-metadata`, and `-y, --yes`
- [x] Prompts only ask for what the flags didn't give, and `--yes` accepts every default. Without a TTY the CLI never prompts, and it errors if the input is missing
- [x] Ctrl-C at any prompt exits cleanly through `isCancel`, with exit code 130. Declining exits 0 and errors exit 1
- [x] Show a spinner while encoding, and end with a summary (`note` and `outro`)

Done when `pnpm dev` with no arguments, pressing Enter at every prompt, converts the chosen image to WebP.

## Session 4: URL input

- [x] `src/sources.ts` accepts only http(s). It uses `fetch` with `AbortSignal.timeout(30_000)` and follows redirects. Other schemes such as `ftp://` get a clear error
- [x] Reject anything that isn't `image/*`. Parse the media type, because www.gia.edu sends `image/jpeg;charset=ISO-8859-1`. Stop at 50 MiB, by declared or streamed size. Exception: `application/octet-stream` (and `binary/`) is let through, and sharp checks the bytes
- [x] Send `Accept: image/jpeg,image/png,image/*;q=0.8` so CDNs return the original format, not their own WebP. Also sends `User-Agent: gempeg/<version>`
- [x] Take the file name from the URL path (the address asked for, not where it redirected), decoded and made safe, and fall back to `image-<hash>`. Adding `-1`, `-2` on clashes needs several inputs, so it moved to session 5
- [x] Tests against a local `node:http` server: redirect, 404, wrong content type, too large, timeout, plus connection refused and octet-stream
- [x] Source prompt: "Where is the image?" offers a file on this computer (the default) or a web address. The spinner shows "Downloading…" before "Converting…"

Done when `pnpm dev https://www.gia.edu/dam/cards/GIA-Diamond-Side-View_216x122_YMAL-3.jpg --preset card --yes` writes a WebP.

## Session 5: Batch

- [x] Accept many inputs at once: files, folders (recursive, matched by image extension), URLs, and `-l, --list <file>` (`src/batch.ts`). Hidden files and folders are skipped. A scanned folder's sub-folders are mirrored under `--out`, and images already inside `--out` are skipped
- [x] In a `--list` file, each line is a URL or path, optionally followed by a preset or a width. Lines starting with `#` are comments, and relative paths are resolved from the list's folder. See `examples/gia-homepage.txt`
- [x] When two inputs would write the same output name, add `-1`, `-2`, ignoring case. Repeated inputs run once
- [x] Cap concurrency at `os.availableParallelism()`. One failure doesn't stop the batch, but the exit code is 1 if anything failed
- [x] Print totals: files, bytes before and after, percent saved. Optionally write `--report <file>.json`
- [x] Interactive batch: say how many images, ask the shared options once (skip the width question when every list line has one), then "N of M output files already exist. Replace them? (No skips them)", then "Convert N images → out/?". A spinner counts progress, and a note lists each saved file

Done when `pnpm dev --list examples/gia-homepage.txt --yes` converts every image and the total roughly matches `SITE-AUDIT.md` (about 1.2 MB down to about 210 KB).

## Session 6: More formats and responsive sets

- [x] Presets for AVIF, JPEG (transparency flattened onto white) and PNG (palette; quality 100 is full colour), plus `--format original`, which keeps each input's format by its extension. Adding them to `OUTPUT_FORMATS` made the format question appear in the prompts, and "Optimize for web?" now describes the chosen format
- [x] Animated GIF to animated WebP, keeping the timing (GIF stays GIF with `original`). AVIF, JPEG and PNG keep the first frame, with a warning
- [x] `--srcset` writes the preset's widths from `WEB-DEFAULTS.md` (or `--widths 640,960,1280`) as `<name>-<w>w.<ext>`, never upscaling. AVIF sets also write a WebP fallback
- [x] Print a snippet ready to paste: `<img srcset sizes>`, or `<picture>` with AVIF and WebP sources (`src/snippet.ts`). `sizes` and `loading="lazy"` come from the preset, batches print one per image, and `--report` includes them

Done when `pnpm dev card.png --preset card --srcset` writes the 320, 480 and 640 versions and prints the snippet.

## Session 7: Ship

- [x] README: install, usage, examples and presets. Setup now covers the global install
- [x] A global `gempeg` command. pnpm 12 has no `link --global`, so it's `pnpm setup` (which put `~/Library/pnpm/bin` on PATH through `~/.zshrc`) and then `pnpm add --global <repo path>`, which links the repo (DECISIONS.md D9). The shell alias stays in the README as an alternative
- [x] `package.json` at 0.1.0
- [x] Tag `v0.1.0` on `main` once this branch is merged (local; not pushed)

Done when a fresh clone works end to end: `pnpm install && pnpm build`, the global install, then `gempeg --help` from another folder.

## Session 8: Audit

`gempeg audit <url...>` finds every image a page loads, measures how far each one is from what gempeg would produce, ranks them by wasted bytes, and hands the worst ones to the existing batch mode. It brings `tools/site-audit/` into the CLI. No new dependencies: Chrome is driven over the DevTools Protocol with Node's built-in `WebSocket`, as `measure-images.mjs` already does. Record that in DECISIONS.md (D14).

- [x] Discovery, in two modes. Revised before merging: the HTML scan is the default and Chrome is opt-in with `--render`, and the command is marked experimental (DECISIONS.md D14). Both drop `data:` URIs and repeats, and mark images from other sites (by registrable domain) as third-party. Tracking pixels are dropped once downloaded.
  - Rendered (`--render`; an error if Chrome isn't found; `CHROME_PATH` overrides): load the page at the Lighthouse mobile and desktop viewports (`--viewport mobile|desktop|both`), scroll so lazy images load, and record each loaded `<img>` (its `currentSrc`) and each CSS background drawn, with its rendered box, DPR and fit. The collector was ported from `measure-images.mjs` into `src/chrome.ts`. Byte sizes come from gempeg's own download rather than the page's transfer size
  - HTML scan (the default; needed widths are unknown): fetch the HTML and scan `<img src srcset>` (plus `data-src`/`data-srcset`), `<source srcset>`, `<link rel=preload as=image>`, `og:image`/`twitter:image`, and `url()` in `style` attributes and `<style>` blocks. A small tag scanner in `src/discover.ts`, with no parser dependency
- [x] Scoring (`src/audit.ts`). For each image:
  - Needed width = the largest drawn width × DPR over the viewports (following `object-fit` and `background-size`), then the smallest preset that covers it (a new `suggestPreset()` in `presets.ts`). An oversized image drawn narrower than `card` gets that exact width instead. When the needed width is unknown (static mode, or never drawn), the image is measured at its own size, capped at `hero`, so only format and compression count
  - Measured, not guessed: download it with `sources.ts`, run `convert()` at that preset in memory, and record bytes before and after. Wasted bytes = the difference. AVIF is measured too, but WebP is the baseline
  - Findings: legacy format, oversized (natural width over 1.5× needed), undersized (below needed; flag it, since re-encoding can't fix it), poorly compressed (WebP or AVIF that still shrinks over 30%), no `srcset` while over 640 px, and SVG or another format gempeg can't optimize yet (listed, not scored)
  - Pass or fail: fail when wasted bytes reach `--min-savings` (4 KiB by default, Lighthouse's threshold). Sort by wasted bytes, largest first
- [x] Output: a ranked table (rank, image, format, natural → needed width, KiB before → after, saving, findings), then totals for the page and for third-party images. `--report audit.json` writes all of it. Ctrl-C and exit codes as elsewhere, plus `--fail-on-findings` to exit 1 when anything fails, for CI
- [x] Next steps, chosen by the user and never done without being asked:
  - `--list <file>` writes the failing images as a gempeg list, one `URL preset` (or `URL width`) line each, ready for `gempeg --list <file>`. Third-party images are commented out
  - `--download <dir>` saves the failing originals as they are (or every image with `--all`), named the way `sources.ts` names downloads, so the comparisons can be repeated offline
  - Interactive: after the table, "What next?" offers to save the list, download the originals, convert them now (running batch mode on the list), or stop (the default)
- [x] Tests: discovery from fixture HTML served by `startImageServer()`, scoring and ranking on generated images, the list round trip (`audit --list` then `--list`), and `--download`. The Chrome tests run only when Chrome is installed, and are skipped otherwise
- [x] README, CLAUDE.md (the new layers) and SITE-AUDIT.md ("Running it again" now starts with `gempeg audit`)

Done when `pnpm dev audit https://www.gia.edu/ --render --yes --list audit.txt` ranks the homepage images with the hero banners near the top, its mobile total roughly matches SITE-AUDIT.md (about 1.2 MB down to about 210 KB), and `pnpm dev --list audit.txt --yes` converts exactly the images it failed.

## Later

- [ ] 1.0, which ends the beta. Until then the README says GEMpeg is beta and `gempeg audit` is experimental. 1.0 needs:
  - real gia.edu image work done with gempeg over several weeks, with no changes to conversion flags or output names
  - the CI below, passing
  - `gempeg audit` either settled (flags unchanged for a release, and its experimental note removed) or still clearly labelled experimental, so its changes don't hold back 1.0
  - the README checked against `--help` and every example re-run
- [ ] GitHub Actions running Biome, typecheck and tests on `ubuntu-latest` and `macos-latest` with Node 26
- [ ] Distributing the standalone binaries (DECISIONS.md D15). All four builds have run (Linux in Docker). Before publishing them publicly:
  1. **Ownership and licence.** GEMpeg was built for www.gia.edu work, so confirm with GIA that it can be published as a personal project, then choose a licence (MIT is the usual one; `package.json` says `UNLICENSED` and `private: true` today) and decide whether the gia.edu examples and SITE-AUDIT.md stay.
  2. **Apple Developer Program** (individual, US$99 a year), to sign as yourself. Create a "Developer ID Application" certificate and export it as a `.p12`, and make an app-specific password for notarization.
  3. **Sign and notarize the macOS builds.** `codesign --sign "Developer ID Application: …" --options runtime --entitlements entitlements.plist --timestamp`, with the entitlements Bun's docs list for compiled executables (JIT and unsigned executable memory) plus `com.apple.security.cs.disable-library-validation`, which the libvips preload probably needs under the hardened runtime. Then `xcrun notarytool submit gempeg.zip --wait`. A bare executable can't be stapled, so Gatekeeper checks the ticket online at first launch. Re-test the binary after signing: the hardened runtime is exactly where the preload could break.
  4. **Release job in GitHub Actions** on each `v*` tag: build the four binaries, run each one on its own runner (`macos-latest`, `macos-13`, `ubuntu-latest`, `ubuntu-24.04-arm`), sign and notarize the macOS ones with the certificate held in repository secrets, and attach them with SHA-256 checksums to the GitHub release.
  5. **Install instructions.** Downloads with `curl` (and Homebrew formulas) aren't quarantined, so a personal Homebrew tap (`brew install <you>/tap/gempeg`) or a `curl` one-liner gives a clean install on macOS even before notarization. Browser downloads are the case notarization fixes.
  6. Optional: musl builds for Alpine (`bun-linux-x64-musl` with sharp's `linuxmusl` packages), and Windows (sharp's libvips is several DLLs there, so the preload needs rework).
- `--from-lighthouse <report.json>`: convert exactly the images a Lighthouse run flagged
- JPEG XL output, once sharp's prebuilt binaries include it (see DECISIONS.md D2)
- HEIC input, and SVG optimization through SVGO (`gia-logo.svg` is 89 KiB)
- The site-side fixes in the "Beyond this tool" section of SITE-AUDIT.md belong in gia-web-frontend, not here

## Session log

| Date       | Session     | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-15 | 0: plan     | Researched the tooling (DECISIONS.md), measured images on www.gia.edu (SITE-AUDIT.md) and set the presets from it (WEB-DEFAULTS.md).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 2026-12-15 | 0: rename   | Renamed the project GEMpeg (npm package `gempeg`). The command is `gpg`, with `gempeg` as an alias because `gpg` clashes with GnuPG (DECISIONS.md D12).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 2026-12-15 | 0: command  | Dropped `gpg`, so the command is only `gempeg` (D12). Updated pnpm to 12.29.0 through corepack (D9).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 2026-12-15 | 1: scaffold | Pinned sharp 0.35.6, @clack/prompts 1.9.0 and commander 15.1.0. Dev: TypeScript 7.0.2, Vitest 5.1.2, Biome 2.6.11, @types/node 26.6.12. The `gempeg` CLI prints help and its version, with 3 smoke tests. Biome formats Markdown too, so it aligned the docs' tables.                                                                                                                                                                                                                                                                                                                                                                                                               |
| 2026-12-15 | 2: core     | Local file → WebP through the web pipeline, with presets, `--width`, `--quality`, `--out` and `--overwrite`. 28 tests. On the real G&G banner: 2815×1435, 375 KiB → 1920×979, 103 KiB (72% smaller), matching SITE-AUDIT.md.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 2026-12-15 | 3: prompts  | Clack flow, plus the `src/settings.ts` options shared with flags and the `src/job.ts` runner. 46 tests: the prompts run through `fakeTerminal()` streams. Checked in a real pseudo-terminal (Python `pty`): Enter ×5 converts, a re-run defaults "Replace it?" to No (exit 0), and Ctrl-C exits 130.                                                                                                                                                                                                                                                                                                                                                                                |
| 2026-12-15 | 4: urls     | http(s) downloads through `fetch`, with a 30 s timeout, a 50 MiB cap, a content-type check and names taken from the URL, plus the URL choice in the prompts. 69 tests, using a local test server. On www.gia.edu: the YMAL card 22 → 2.9 KiB; the 372 KiB article WebP → 21 KiB at `content`; a 404 and an HTML page both explain themselves and exit 1.                                                                                                                                                                                                                                                                                                                            |
| 2026-12-15 | 5: batch    | Files, folders, URLs and `--list` run as one batch: unique names, mirrored sub-folders, parallel work, totals and `--report`. 82 tests. `--list examples/gia-homepage.txt` converted all 26 images in about 1.5 s: 1.9 MiB → 350 KiB (82% smaller). That's above SITE-AUDIT's ~1.2 MB → ~210 KB because the list holds both the desktop and mobile hero sets; per device it matches. README rewritten for every workflow so far.                                                                                                                                                                                                                                                    |
| 2026-12-15 | 6: formats  | AVIF, JPEG, PNG and `--format original`, animated GIF to animated WebP, and `--srcset`/`--widths` sets with an `<img srcset>` or `<picture>` snippet. 126 tests. `card.png --preset card --srcset` wrote 320, 480 and 640w and printed the snippet. On www.gia.edu, the desktop hero's AVIF set came out 38% smaller than its WebP set (8.4/13/23 KiB against 14/21/37 KiB), and `--list examples/gia-homepage.txt --srcset` wrote 45 files for 26 images in about 1 s. It warned for the 11 images narrower than their set, most of them 216 px cards. README updated, with every command re-run.                                                                                  |
| 2026-12-17 | 7: ship     | Version 0.1.0. `pnpm setup` plus `pnpm add --global` installed `gempeg`, linked to the repo; from the scratchpad, `gempeg --version` printed 0.1.0 and `gempeg photo.jpg -y` converted. A fresh clone ran `pnpm install && pnpm build` cleanly. README setup rewritten for the global install. Moved off `main` onto `session/7-ship`; the tag waits for the merge, and CLAUDE.md now covers branches, Conventional Commits and SemVer. CI moved to Later and session 8 (audit) planned. 126 tests.                                                                                                                                                                                 |
| 2026-12-17 | 8: audit    | `gempeg audit <url...>`: Chrome over the DevTools Protocol (or a static HTML scan), each image measured through `convert()` at the preset its slot needs, ranked by bytes saved, with `--list`, `--download`, `--report`, `--fail-on-findings` and an interactive "What next?" (DECISIONS.md D14). 158 tests; the Chrome test is skipped without Chrome. On www.gia.edu (about 40 s): the five hero banners ranked first, mobile 1.3 MiB → 215 KiB (SITE-AUDIT: 1,198 → 209 KiB), 26 of 30 images failed, 3 SVGs not scored, and `--list audit.txt` then converted exactly those 26. The interactive flow was checked in a pseudo-terminal (save list, then Done; and convert now). |
| 2026-12-17 | 8: revised  | Before merging, made the audit's HTML scan the default and Chrome opt-in (`--render`, which errors without Chrome), and marked `gempeg audit` experimental in `--help`, the README and a note on every run. On www.gia.edu the HTML scan found the same 30 images and 26 failures as rendering, in 4 s instead of 40. Version 0.2.0. 159 tests.                                                                                                                                                                                                                                                                                                                                     |
| 2026-12-17 | binary      | Branch `feat/bun-binary`: `pnpm build:bin` compiles standalone executables with Bun (DECISIONS.md D15). sharp needed a build plugin (its CommonJS build, so Bun embeds the addon) and a libvips preload at start-up. The darwin-arm64 binary (103 MiB) passed every check from an empty folder, matching the Node results; darwin-x64 ran under Rosetta; the Linux builds compile but are untested.                                                                                                                                                                                                                                                                                 |
