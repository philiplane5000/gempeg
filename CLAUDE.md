# GEMpeg

GEMpeg (Gem + JPEG) is a CLI, run as `gempeg`, that converts and resizes images (local files or URLs) into web-optimized formats, WebP by default. It exists to clear Lighthouse "Improve image delivery" findings on www.gia.edu. The site's frontend, where images get rendered, is a separate repo (gia-web-frontend). Page-level fixes belong there, not here.

## Start of each session

1. Read `docs/PLAN.md` and work on the first session that isn't checked off. Don't start later sessions early.
2. Before adding, removing or swapping a dependency, read `docs/DECISIONS.md`, and record the change there.
3. Preset values live in `docs/WEB-DEFAULTS.md`, and from session 2 also in `src/presets.ts`. Change both together. The evidence behind them is in `docs/SITE-AUDIT.md`.

## Conventions

- Use ESM and TypeScript with erasable syntax only (no enums, namespaces or parameter properties), so `node src/cli.ts` runs without a build. Import local files with the `.ts` extension.
- Prefer Node built-ins (`fetch`, `util.styleText`, `fs`) over new dependencies.
- Keep the layers separate:
  - `presets.ts` holds each format's encoder settings, the format choices as prompts and `--help` describe them, and the width presets with their `--srcset` widths and `sizes`.
  - `convert.ts` takes a Buffer plus options (one format, one width) and returns a Buffer plus info. It does no file or network I/O.
  - `sources.ts` turns paths and http(s) URLs into Buffers, and fetches HTML pages for the audit's default scan (`fetchPage`). Downloads use `fetch` with a timeout, size cap and content-type check. It also derives output names, from the file name or the URL path.
  - `output.ts` names and writes the output files: the format `original` resolves to (by the input's extension), `<name>.<ext>` or `<name>-<width>w.<ext>` in a set, and the planned files. A set is written all or nothing. `version.ts` reads the version from `package.json`, for `--version` and the download `User-Agent`.
  - `snippet.ts` builds the `<img srcset sizes>` or `<picture>` markup for a set. It's pure string building.
  - `report.ts` formats results, the audit table and totals, warnings and errors (`util.styleText`, which drops colour when the output isn't a terminal).
  - `prompts.ts` is the only file that imports `@clack/prompts`: the questions (including the audit's "What next?"), spinner, result note and outro.
  - `settings.ts` holds `Given` (what flags supplied) and `Settings` (everything a conversion needs), plus `withDefaults()`.
  - `job.ts` runs one conversion from `Settings`: read, convert into one file or a set (widths fitted to the input, plus a WebP fallback for AVIF), write, and build the snippet.
  - `batch.ts` handles several images: it expands folders and lists (`expandInputs`, `parseList`), resolves each image's settings and a unique output base (`planBatch`, from `Given`, so a list line's preset decides its set), runs them in parallel (`runBatch`), and produces totals and the JSON report.
  - `discover.ts` finds a page's images: `imagesInHtml()` scans HTML (the audit's default), `mergeSightings()` groups what either scan saw by URL, and `drawnWidth()` works out the file width a sighting needs. Pure.
  - `chrome.ts` (only for `audit --render`) loads pages in the local Chrome over the DevTools Protocol (Node's `WebSocket`) at Lighthouse's mobile and desktop viewports, and reports every image drawn. `findChrome()` honours `CHROME_PATH`.
  - `audit.ts` runs `gempeg audit`: discovers, measures each image with `convert()` at the preset its slot needs (`suggestPreset()` in `presets.ts`), scores findings, ranks by bytes saved, and writes the list, JSON report and downloaded originals.
  - `cli.ts` wires commander, the prompts and the output together. It runs single-image mode for one file or URL, and batch mode for anything more, or with `--list` or `--report`. `gempeg audit <url...>` is a subcommand with its own options (`enablePositionalOptions()`, so root options only count before it); in a terminal, its "Convert now" reuses the interactive batch. Exit codes: 0 done or declined, 1 error (in a batch, any failed image), 130 Ctrl-C.
- Flags and prompts build the same `Settings`. Prompts only ask for values the flags left out (commander's `getOptionValueSource()` tells a typed flag from a default), and nothing prompts without a TTY or with `--yes`.
- Prompt tests drive Clack through in-memory streams with `fakeTerminal()` in `test/helpers.ts`, inside a temp folder they `chdir` into (Vitest uses `pool: 'forks'` for that). To try the real terminal flow, run `pnpm dev` with no arguments.
- Tests generate their images with sharp at run time. URL tests use `startImageServer()` in `test/helpers.ts`, a local `node:http` server with redirect, 404, HTML, oversized and never-answering paths, so tests never touch the network. Don't commit downloaded site images or other large binaries.
- sharp 0.35 doesn't export `sharp/package.json`. Use `sharp.versions` instead.
- sharp's ESM types export named types (`import sharp, { type Sharp } from 'sharp'`), and there's no `sharp.` type namespace. The colour type isn't exported, so use a plain `{ r, g, b, alpha }` shape.
- libvips caches file loads by path, so reading a file that was just replaced can return the old image. Read files into a Buffer first: the CLI does, and tests use `metadataOf()` from `test/helpers.ts`.
- Loaded with `animated: true`, an animation is one tall image of stacked frames (`pageHeight` is one frame). Formats that can't animate (AVIF, JPEG, PNG) would write that whole strip, so `convert.ts` loads only the first frame for them.
- sharp reports AVIF as `heif` with `compression: 'av1'`. `convert.ts` labels it `avif`.

## Commands

- `pnpm install`
- `pnpm dev <args>` runs `node src/cli.ts <args>`. Flags pass straight through, so `pnpm dev --help` works.
- `pnpm test` (Vitest) and `pnpm typecheck` (`tsc` with `tsconfig.json`, no output)
- `pnpm lint` runs `biome check .` and changes nothing. `pnpm format` applies Biome's fixes, which include re-aligning Markdown tables in `docs/`.
- `pnpm build` writes `src/` to `dist/` through `tsconfig.build.json`
- `pnpm build:bin [targets]` compiles standalone executables into `dist-bin/` with Bun (experimental; `tools/binary/`, DECISIONS.md D15). Bun is only needed for this. A dependency upgrade (especially sharp) should be followed by rebuilding a binary and running it from an empty folder: the libvips preload in `tools/binary/entry.ts` depends on sharp's file layout.
- `pnpm dev audit <url>` audits a page's images from its HTML; `--render` uses Chrome instead and errors if it isn't installed. The audit is experimental and says so on every run, so keep that notice until the flags settle. `tools/site-audit/` gives the fuller six-viewport measurements. Usage is at the end of `docs/SITE-AUDIT.md`.
- The Chrome tests in `test/audit.test.ts` are skipped when `findChrome()` finds no Chrome.

## End of each session

- Lint, typecheck and tests pass.
- Check off the session's items in `docs/PLAN.md` and add a row to its session log.
- Commit with a Conventional Commits message. The repo owner allows commits without asking; don't push without asking.

## Branches, commits and versions

- Never commit to `main`. Each session gets its own branch from an up-to-date `main`, named `session/<n>-<slug>` (such as `session/8-audit`). Work outside the plan uses `feat/`, `fix/`, `docs/` or `chore/` plus a short slug. It reaches `main` through a pull request.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/): `type(scope)?: summary`, where type is one of `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `build`, `ci` or `chore`. Put `!` after the type, plus a `BREAKING CHANGE:` footer, for incompatible changes to flags, output names or exit codes.
- Versions follow [Semantic Versioning](https://semver.org/). Before 1.0.0, a breaking change or a new feature (`feat`) bumps the minor version, and fixes and everything else bump the patch. Bump `version` in `package.json` on the branch, in a `chore(release): x.y.z` commit.
- Tag `vX.Y.Z` (annotated) only on `main`, after the merge. Never tag a branch, and don't push tags without asking.
