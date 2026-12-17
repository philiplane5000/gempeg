// Builds standalone `gempeg` executables with Bun: no Node, pnpm or npm install needed to run them.
//
//   bun tools/binary/build.ts                  # this machine's platform
//   bun tools/binary/build.ts darwin-x64 linux-x64
//
// Writes dist-bin/gempeg-<version>-<target>. Development still runs on Node and pnpm; Bun is only
// the packager here (DECISIONS.md D15). For a target other than this machine, sharp's two packages for
// it are downloaded from npm into .cache/binary/ first, at the versions this repo's sharp depends on.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import type { BunPlugin } from 'bun';

const TARGETS = ['darwin-arm64', 'darwin-x64', 'linux-x64', 'linux-arm64'] as const;
type Target = (typeof TARGETS)[number];

const root = resolve(import.meta.dir, '../..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string };
const sharpDir = dirname(createRequire(join(root, 'package.json')).resolve('sharp/package.json'));
const sharpPkg = JSON.parse(readFileSync(join(sharpDir, 'package.json'), 'utf8')) as {
  version: string;
  optionalDependencies: Record<string, string>;
};
const here = `${process.platform}-${process.arch}`;

const requested = process.argv.slice(2);
const targets = (requested.length > 0 ? requested : [here]) as Target[];
for (const target of targets) {
  if (!TARGETS.includes(target)) {
    console.error(`Unknown target ${target}. Choose from: ${TARGETS.join(', ')}`);
    process.exit(2);
  }
}

mkdirSync(join(root, 'dist-bin'), { recursive: true });
const leftoversBefore = new Set(bunLeftovers());
for (const target of targets) {
  const { addon, libvips } = sharpFiles(target);
  const outfile = join(root, 'dist-bin', `gempeg-${pkg.version}-${target}`);
  const result = await Bun.build({
    entrypoints: [join(import.meta.dir, 'entry.ts')],
    compile: { target: `bun-${target}`, outfile },
    minify: true,
    plugins: [gempegPlugin(target, addon, libvips)],
  }).finally(removeLeftovers);
  if (!result.success) {
    for (const log of result.logs) console.error(log);
    process.exit(1);
  }
  console.log(`${target}: ${outfile}`);
}

/**
 * Bun sometimes leaves a copy of its runtime (about 90 MB, named `.<hash>-<n>.bun-build`) in the
 * folder the build runs from. Removes the ones this run made, leaving any that were already there.
 */
function removeLeftovers(): void {
  for (const name of bunLeftovers()) {
    if (!leftoversBefore.has(name)) rmSync(name, { force: true });
  }
}

function bunLeftovers(): string[] {
  return readdirSync('.').filter((name) => /^\.[0-9a-f]+-\d+\.bun-build$/.test(name));
}

/** sharp's addon and libvips for a target: from node_modules for this machine, else downloaded. */
function sharpFiles(target: Target): { addon: string; libvips: string } {
  const packages = [`@img/sharp-${target}`, `@img/sharp-libvips-${target}`];
  const dirs = packages.map((name) => {
    try {
      return dirname(createRequire(join(sharpDir, 'package.json')).resolve(`${name}/package.json`));
    } catch {
      return download(name);
    }
  });
  const [addonDir, libvipsDir] = dirs as [string, string];
  const addonPkg = JSON.parse(readFileSync(join(addonDir, 'package.json'), 'utf8')) as { exports: object };
  const libvipsPkg = JSON.parse(readFileSync(join(libvipsDir, 'package.json'), 'utf8')) as {
    exports: Record<string, string>;
  };
  const addon = join(addonDir, (addonPkg.exports as Record<string, string>)['./sharp.node'] ?? '');
  const binary = libvipsPkg.exports['./binary'];
  if (binary === undefined || !existsSync(addon)) throw new Error(`Unexpected layout in ${addonDir} or ${libvipsDir}`);
  return { addon, libvips: join(libvipsDir, binary) };
}

/** Downloads one of sharp's platform packages, at the version sharp asks for, into .cache/binary/. */
function download(name: string): string {
  const version = sharpPkg.optionalDependencies[name];
  if (version === undefined) throw new Error(`sharp ${sharpPkg.version} has no package ${name}`);
  const dir = join(root, '.cache', 'binary', `${name.replace('/', '+')}@${version}`);
  if (!existsSync(join(dir, 'package.json'))) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    console.log(`Downloading ${name}@${version}`);
    const tarball = execFileSync('npm', ['pack', `${name}@${version}`, '--silent', '--pack-destination', dir], {
      encoding: 'utf8',
    }).trim();
    execFileSync('tar', ['-xzf', join(dir, tarball), '-C', dir, '--strip-components', '1']);
    rmSync(join(dir, tarball));
  }
  return dir;
}

/**
 * - `sharp` resolves to its CommonJS build, whose plain `require("@img/sharp-<target>/sharp.node")`
 *   Bun can follow and embed (the ESM build loads it through `createRequire`, which Bun can't).
 * - That addon resolves to the target's file; the other platforms' addons to a stub that throws.
 * - `gempeg:libvips` is the target's libvips, embedded as a file for entry.ts to preload.
 * - `src/version.ts` reads package.json at run time, which a binary doesn't have, so the version is
 *   built in instead.
 */
function gempegPlugin(target: Target, addon: string, libvips: string): BunPlugin {
  return {
    name: 'gempeg-binary',
    setup(build) {
      build.onResolve({ filter: /^sharp$/ }, () => ({ path: join(sharpDir, 'dist', 'index.cjs') }));
      build.onResolve({ filter: /^@img\/sharp-[^/]+\/sharp\.node$/ }, (args) =>
        args.path === `@img/sharp-${target}/sharp.node`
          ? { path: addon }
          : { path: args.path, namespace: 'gempeg-other-platform' },
      );
      build.onLoad({ filter: /.*/, namespace: 'gempeg-other-platform' }, (args) => ({
        contents: `throw new Error(${JSON.stringify(`${args.path} isn't in this ${target} build`)});`,
        loader: 'js',
      }));
      build.onResolve({ filter: /^gempeg:libvips$/ }, () => ({ path: 'libvips', namespace: 'gempeg-libvips' }));
      build.onLoad({ filter: /.*/, namespace: 'gempeg-libvips' }, () => ({
        contents: `import path from ${JSON.stringify(libvips)} with { type: 'file' }; export default path;`,
        loader: 'js',
      }));
      build.onLoad({ filter: /[/\\]src[/\\]version\.ts$/ }, () => ({
        contents: `export const VERSION = ${JSON.stringify(pkg.version)};`,
        loader: 'ts',
      }));
    },
  };
}
