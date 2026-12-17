# Decisions

These are the tooling choices for GEMpeg, researched on 2026-12-15. Each entry gives the choice, the reasons, what was passed over and when to look again. Versions are npm `latest` on that date. Pin exact versions when the project is scaffolded (session 1).

To change a decision, edit its entry, keep the old choice under a "Superseded" line, and add a note to the session log in `PLAN.md`.

## D1. Runtime: Node.js 26 LTS, with `engines` set to `>=24`

- Node 26 became Active LTS ("Lithium") in October 2026, and this machine runs 26.15.0. Node 24 is in maintenance until April 2028. Node 20 reached end-of-life in April 2026.
- Node 26 ships everything the CLI needs: `fetch`, `AbortSignal.timeout`, `util.styleText`, `fs.readdir({ recursive })` and stable TypeScript type stripping.
- From Node 27 (April 2027) there is one major release a year, and every release becomes LTS.
- Revisit: when Node 27 reaches LTS (October 2027).

## D2. Image engine: sharp 0.35

- sharp binds libvips, which makes it the fastest and most widely used Node image library. It streams and keeps memory use low.
- Prebuilt binaries cover macOS arm64 and x64, Linux and Windows. They read and write JPEG, PNG, WebP, AVIF, TIFF and GIF, and read SVG.
- 0.35.0 (June 2026) removed the install script, so pnpm has nothing to approve. It also requires Node 20.9 or later, ships ESM and TypeScript types, and tunes lossy AVIF with SSIMULACRA2. 0.35.6 is current.
- The prebuilt binaries leave out JPEG XL, JPEG 2000 and HEVC-encoded HEIC. Each of those needs a custom libvips build.
- 0.35's `exports` map doesn't include `sharp/package.json`, so read versions from `sharp.versions`.
- On real www.gia.edu images, the planned settings cut homepage image bytes by 83% with no visible loss (`SITE-AUDIT.md`).
- Passed over:
  - @napi-rs/image: capable, but it has far fewer users.
  - Jimp: pure JavaScript and many times slower.
  - imagemin: its plugins download encoder binaries at install.
  - Squoosh CLI and libSquoosh: no longer maintained.
  - ImageMagick: an external binary, and slower.
- Revisit: if sharp adds JPEG XL to its prebuilt binaries and Chrome turns JPEG XL on by default.

## D3. Prompts: @clack/prompts 1.x

- Confirmed on 2026-12-15.
- One dependency provides `text`, `select`, `confirm`, `path` (file and folder autocomplete), `spinner`, `progress`, `tasks`, `log`, `note`, `intro`/`outro` and Ctrl-C handling through `isCancel`.
- v1 froze the API, the Bombshell organization maintains it long-term, and 1.9.0 is current. It needs Node 20.12 or later.
- Passed over: @inquirer/prompts 10 (December 2026). It's popular and solid, but needs a separate spinner and has no built-in path autocomplete.
- Only `src/prompts.ts` imports the library, so a swap touches one file.

## D4. Command-line arguments: commander 15

- commander generates `--help` and `--version`, validates option choices and ships typed. It needs Node 22.12 or later.
- Passed over:
  - `node:util` `parseArgs`: no help text or validation.
  - citty: still 0.x.
  - yargs: heavier for what this CLI needs.

## D5. Downloads: Node's built-in `fetch`

- There's no HTTP library. A download uses `AbortSignal.timeout` (30 s, download included), rejects anything that isn't `image/*`, and stops at 50 MiB, whether the size is declared up front or only shows while streaming.
- `application/octet-stream` is the one non-image type let through, because some storage services label every file with it. sharp then checks the bytes and reports "not a supported image" when they aren't one.
- It sends an `Accept` header that asks for JPEG or PNG, so a CDN that negotiates formats returns the original file rather than its own lossy WebP. www.gia.edu doesn't negotiate today (see `SITE-AUDIT.md`), but other hosts may. The `User-Agent` is `gempeg/<version>` and carries no personal details.
- The output file name comes from the URL that was asked for, not where it redirected, so it matches what the user typed.

## D6. Language and build: TypeScript 7 plus Node type stripping

- TypeScript 7.0 (July 2026) is the Go-native compiler, with full builds 8–12x faster. It runs `tsc --noEmit` for type checks, and `tsc` writes `dist/` for the published `bin`.
- In development, `node src/cli.ts` runs the source directly because type stripping is stable in Node 26. That rules out syntax that has to be compiled (enums, namespaces with code, parameter properties) and needs explicit `.ts` import extensions. To enforce both, `tsconfig.json` sets `erasableSyntaxOnly`, `verbatimModuleSyntax` and `rewriteRelativeImportExtensions`.
- TypeScript 7.0 has no programmatic API yet (it's planned for 7.1). Nothing in this stack needs one.
- Passed over: tsx (not needed now) and the bundlers tsdown and tsup (a CLI that installs its npm dependencies doesn't need bundling).

## D7. Tests: Vitest 5

- Vitest is the standard modern TypeScript test runner, with watch mode, mocking and coverage built in. 5.1.2 is current.
- Test images are generated with sharp at run time, and URL tests run against a local `node:http` server, so tests never touch the network.
- Passed over: `node:test`. It needs no dependency, but its mocking and output are thinner.

## D8. Lint and format: Biome 2

- One stable tool covers both linting and formatting. 2.6.11 is current.
- Passed over: Oxlint plus oxfmt. They're faster, but that means two tools, and oxfmt only entered beta in 2026.

## D9. Package manager: pnpm 12

- pnpm 11 turned on supply-chain protection by default: `minimumReleaseAge` holds back releases for 1 day, and `blockExoticSubdeps` stops sub-dependencies from resolving to git or tarball URLs. pnpm 12, a Rust rewrite, keeps pnpm 11's settings and lockfile format. The gia-web-frontend repo uses pnpm too.
- Commit `pnpm-lock.yaml` and set `packageManager` in `package.json`.
- This machine runs pnpm through corepack 0.37. On 2026-12-15, `corepack install --global pnpm@12.29.0` updated it to npm's `latest`. Setting `packageManager` makes corepack use that exact version in this repo.
- Global install (2026-12-17): pnpm 12 has no `link --global`. `pnpm setup` added `PNPM_HOME` (`~/Library/pnpm`) and its `bin` folder to `~/.zshrc`, and `pnpm add --global <repo path>` links the repo, so `pnpm build` updates the command. `pnpm setup` also installed its own pnpm into that folder, which now comes before corepack's on PATH; inside the repo `packageManager` still pins 12.29.0.
- pnpm 13 is in alpha (13.0.0-alpha.0). Revisit once it's stable.

## D10. Formats: WebP first, AVIF optional, no JPEG XL yet

- WebP works in every current browser (Safari has supported it since version 14). The site serves single `src` URLs with no type fallbacks today, so WebP is the format that can replace a JPG or PNG directly.
- AVIF is supported by roughly 93–95% of browsers and is usually smaller at the same quality, but slower to encode. It's offered as a choice and as a `<picture>` source in the snippet output (session 6).
- JPEG XL only works by default in Safari. Chrome has a decoder behind a flag and Firefox plans to ship one, and sharp's prebuilt binaries can't write it. See D2 for when to revisit.
- In the test on site images, AVIF came out 35–45% smaller than WebP and took about twice as long to encode (`SITE-AUDIT.md`).
- Built in session 6 (2026-12-15), choices beyond the plan:
  - `--format original` decides the format from the file name or URL path, not the bytes, so output names can be planned before anything is downloaded. It keeps JPEG, PNG, WebP, AVIF and GIF, and writes WebP for anything else (TIFF, SVG, no extension), with a warning.
  - PNG output is a 256-colour palette. `--quality` sets the palette quality, and 100 means full colour (lossless), which is also what answering No to "Optimize for web?" gives. sharp's own scale has no lossless setting, and a palette at quality 90 would be worse than the web default, not better.
  - Animated GIF and WebP inputs stay animated only in WebP and GIF output. sharp writes every frame stacked into one tall image when a format can't animate, so the others load just the first frame.
  - An AVIF `--srcset` set also writes WebP, at WebP's web quality, as the `<picture>` fallback, since 5–7% of browsers can't show AVIF. A single AVIF file gets no fallback: the page has to provide one.

## D11. Width presets: named after site slots, sized for 2x

- Decided 2026-12-15, from measurements of www.gia.edu at six viewports (`SITE-AUDIT.md`).
- The presets are `hero` 1920 (the default, and a safe cap), `hero-mobile` 960, `content` 1280, `card` 640, `original` and custom widths. [WEB-DEFAULTS.md](WEB-DEFAULTS.md) has the reasoning behind each number.
- 2x is enough because most visitors' screens are 2–3x, and photos gain little beyond 2x. The hero stays at 1920 because a 2x version would need files about 3,500 px wide.
- Generic sizes (S/M/L) were passed over: they don't say which slot an image is for, and the slot is what decides the width.
- Revisit: when the site's layouts change, or when components get `srcset`, at which point the per-preset `srcset` sets matter more than single widths.

## D12. Name and command: GEMpeg, run as `gempeg`

- Named on 2026-12-15, from Gem + JPEG. The npm package and the command are both `gempeg` (npm package names must be lowercase).
- Superseded the same day: the command was going to be `gpg`, with `gempeg` as an alias. `gpg` was dropped because it's GnuPG's command: git uses it to sign commits, and many machines and CI images have it. Whichever comes first on PATH wins, so shadowing it would break commit signing.

## D13. Responsive sets: `--srcset` writes widths per preset and prints the markup

- Decided 2026-12-15 (session 6). The widths are those already planned in WEB-DEFAULTS.md: 1x, 1.5x and 2x of each slot where that fits (`card` 320/480/640), and 960/1280/1920 for the hero.
- Files are named `<name>-<width>w.<ext>`, the width being the file's real width. Nothing is upscaled: widths beyond the input are dropped and the input's own width takes their place, with a warning when the set loses widths.
- The snippet is plain HTML (`<img srcset sizes width height alt="">`, or `<picture>` for AVIF), so it works in any template. `sizes` comes from the measured slots, and cards and article images get `loading="lazy"`. `alt` is left empty for the author, and paths are relative to the output folder.
- In a batch, output names are made unique by base name (`photo`, `photo-1`) rather than by file, because a set's final widths are only known once its input is read.
- Passed over:
  - Density descriptors (`1x, 2x`): they don't adapt to the slot's width on phones and tablets.
  - Art direction (`<source media>` with different crops): the desktop and mobile heroes are separate images that the CMS already pairs.
  - JSX output (`srcSet`): the frontend renders from CMS data, so the values matter more than the syntax.

## D14. Audits: an HTML scan by default, and the local Chrome over the DevTools Protocol with `--render`

- Revised 2026-12-17, before 0.2.0 merged: the HTML scan is the default and Chrome is opt-in, and the command is labelled experimental. On www.gia.edu the scan found the same 30 images and the same 26 failing ones as rendering (1.5 MiB of savings against 1.6 MiB), in 4 s instead of 40, with nothing to install. Rendering adds drawn widths: the `oversized`, `undersized` and `no-srcset` findings, per-viewport totals, and presets fitted to each slot. A missing Chrome is an error under `--render`, not a silent fallback, so the output always means what the flags asked for.
- Superseded (first version, session 8): rendering was the default, falling back to the HTML scan with a warning when Chrome was missing.
- Decided 2026-12-17 (session 8). With `--render`, `gempeg audit` loads pages in the Chrome that's already installed, headless with a throwaway profile, and talks to it over the DevTools Protocol through Node's built-in `WebSocket`, as `tools/site-audit/measure-images.mjs` already did. No new dependencies. `CHROME_PATH` overrides where Chrome is looked for.
- Rendering is worth having because Lighthouse judges images by the size they're drawn at, and only a browser knows that: CSS, `object-fit: cover` and backgrounds all change it. Pages load at Lighthouse's own emulated devices (412 px at 1.75x, 1350 px at 1x), so the needed widths match its "Improve image delivery" check.
- Savings are measured, not estimated: each image is downloaded and run through `convert()` at the preset its widest drawing needs. An image fails at 4 KiB or more, Lighthouse's own threshold. Ranking is by bytes saved, the way Lighthouse orders its findings.
- The default scan is a small regex tag scanner over the HTML (`src`, `srcset`, `data-src`, `<source>`, preloads, `og:image`, inline and `<style>` backgrounds). It misses images added by JavaScript and can't know needed widths, so it measures each image at its own size. Third-party images are judged by registrable domain, approximated from the host's last two labels (three for hosts like `example.co.uk`).
- Passed over:
  - Puppeteer or Playwright: each downloads its own browser (150 MB or more) and adds a large dependency tree for about 200 lines of protocol code.
  - Lighthouse itself: slower, a heavy dependency, and it only reports images it flags, with estimated rather than measured savings.
  - An HTML parser such as parse5: a dependency for one scanner. Revisit if the scanner proves fragile on real pages.
- Revisit: if the scan needs logged-in pages, interactions (carousels that load slides on click), or browsers other than Chrome.

## D15. Standalone binaries: `bun build --compile`, with libvips preloaded

- Decided 2026-12-17, experimental (branch `feat/bun-binary`). `pnpm build:bin` (`tools/binary/build.ts`) compiles gempeg with Bun into one executable per platform (`darwin-arm64`, `darwin-x64`, `linux-x64`, `linux-arm64`), so people can run it without Node, pnpm or an install. Bun is only the packager: development, tests and `pnpm dev` stay on Node and pnpm, and Bun isn't an npm dependency. Building needs Bun installed (`brew install oven-sh/bun/bun`). Running the binary needs nothing.
- sharp needed two workarounds, both in `tools/binary/`:
  - Bun embeds a native addon only when it's loaded with a plain `require("…")`. sharp's ESM build uses `createRequire`, so a build plugin points `sharp` at its CommonJS build. The plugin also stubs the other platforms' addons and builds in the version, since `src/version.ts` reads `package.json` at run time.
  - Bun extracts the embedded addon to a temporary file, where its relative library paths to libvips lead nowhere. `entry.ts` writes the embedded libvips to `$TMPDIR/gempeg-libvips/` once, loads it, then starts the CLI. The system loader then reuses it by install name (macOS) or soname (Linux).
- Tested on macOS arm64 (and the x64 build under Rosetta) from an empty folder: files, URLs, AVIF sets, animated GIF to WebP, a 26-image batch, both audit modes and the interactive prompts, all matching the Node results. Both Linux builds ran in a bare `debian:bookworm-slim` container (arm64 natively, x64 emulated in Docker Desktop): AVIF, animated GIF, a URL and the audit, matching macOS. Their addon asks for `libvips-cpp.so.8.18.8` by soname, so the preload works the same way there. They need glibc: on Alpine (musl) they don't start. Bun and sharp both have musl variants if that's ever needed.
- Costs: 103–123 MiB per binary (the Bun runtime plus libvips), against about 20 MB of `node_modules` plus Node. The macOS binaries are only ad-hoc signed, so a copy downloaded in a browser is quarantined and Gatekeeper blocks it until `xattr -d com.apple.quarantine gempeg` (or System Settings → Privacy & Security → Open Anyway). Proper distribution needs Developer ID signing and notarization.
- Passed over:
  - Node's single executable applications: no built-in way to embed a native addon and its libraries, so sharp's files would ship beside the binary anyway.
  - Shipping sharp's files beside the binary: works, but it's a folder per platform rather than one file.
  - sharp's WebAssembly build: no native files, but experimental and slower.
- Revisit: if a sharp or Bun update breaks the preload (it depends on both loaders' current behaviour), or if Bun gains a supported way to embed addons with their libraries.

## Sources

- Node.js: [release schedule changes](https://nodejs.org/en/blog/announcements/evolving-the-nodejs-release-schedule), [TypeScript type stripping](https://nodejs.org/download/release/v26.12.1/docs/api/typescript.html)
- sharp: [v0.35.0 changelog](https://sharp.pixelplumbing.com/changelog/v0.35.0/), [install and prebuilt formats](https://sharp.pixelplumbing.com/install), [output options](https://sharp.pixelplumbing.com/api-output)
- Comparisons: [sharp vs Jimp vs canvas benchmarks](https://optimage.dreamintrepid.com/blog/sharp-vs-jimp-nodejs-image-benchmark-2026), [sharp vs image-rs vs Jimp vs Photon](https://www.pistack.xyz/posts/2026-06-20-self-hosted-image-processing-libraries-sharp-image-rs-jimp/)
- Prompts: [Clack v1 announcement](https://bomb-sh.pages.dev/blog/clack-v1), [@clack/prompts README](https://unpkg.com/@clack/prompts@1.7.0/README.md), [Inquirer.js releases](https://github.com/SBoudrias/Inquirer.js/releases)
- TypeScript: [Announcing TypeScript 7.0](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/)
- pnpm: [pnpm 11.0](https://pnpm.io/blog/releases/11.0), [what's different in pnpm 12](https://pnpm.io/blog/whats-different-in-pnpm-12), [supply-chain security](https://pnpm.io/supply-chain-security)
- Lint and format: [Biome vs Oxc (2026)](https://www.pkgpulse.com/guides/biome-vs-oxc-2026)
- Formats: [Improve image delivery insight](https://developer.chrome.com/docs/performance/insights/image-delivery), [AVIF on web.dev](https://web.dev/learn/images/avif), [JPEG XL on caniuse](https://caniuse.com/jpeg-xl), [Firefox JPEG XL plans](https://www.phoronix.com/news/Firefox-JPEG-XL-2026-Plans)
