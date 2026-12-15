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
  - `presets.ts` holds the encoder settings and width presets.
  - `convert.ts` takes a Buffer plus options and returns a Buffer plus info. It does no file or network I/O.
  - `sources.ts` turns paths and URLs into Buffers. `output.ts` names and writes the output files.
  - `report.ts` formats results, warnings and errors (`util.styleText`, which drops colour when the output isn't a terminal).
  - `prompts.ts` is the only file that imports `@clack/prompts`.
  - `cli.ts` wires commander, the prompts and the output together, and turns errors into exit code 1.
- Flags and prompts build the same options object. Prompts only ask for values the flags left out, and nothing prompts without a TTY.
- Tests generate their images with sharp at run time, and URL tests use a local `node:http` server. Don't commit downloaded site images or other large binaries.
- sharp 0.35 doesn't export `sharp/package.json`. Use `sharp.versions` instead.
- sharp's ESM types export named types (`import sharp, { type Sharp } from 'sharp'`), and there's no `sharp.` type namespace. The colour type isn't exported, so use a plain `{ r, g, b, alpha }` shape.
- libvips caches file loads by path, so reading a file that was just replaced can return the old image. Read files into a Buffer first: the CLI does, and tests use `metadataOf()` from `test/helpers.ts`.

## Commands

- `pnpm install`
- `pnpm dev <args>` runs `node src/cli.ts <args>`. Flags pass straight through, so `pnpm dev --help` works.
- `pnpm test` (Vitest) and `pnpm typecheck` (`tsc` with `tsconfig.json`, no output)
- `pnpm lint` runs `biome check .` and changes nothing. `pnpm format` applies Biome's fixes, which include re-aligning Markdown tables in `docs/`.
- `pnpm build` writes `src/` to `dist/` through `tsconfig.build.json`
- `tools/site-audit/` re-measures image slots on the live site. Usage is at the end of `docs/SITE-AUDIT.md`.

## End of each session

- Lint, typecheck and tests pass.
- Check off the session's items in `docs/PLAN.md` and add a row to its session log.
- Commit with a Conventional Commits message. The repo owner allows commits without asking; don't push without asking.
