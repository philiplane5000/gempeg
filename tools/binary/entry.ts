// Entry point of the standalone binary (see build.ts). Runs under Bun only.
//
// sharp's addon finds libvips through relative paths (`@loader_path/../../sharp-libvips-…` on macOS,
// `$ORIGIN/…` on Linux). Inside a compiled binary both files are embedded, and Bun extracts the addon
// to a temporary file, where those paths lead nowhere. So libvips is written out and loaded first: the
// system loader then reuses it, matched by install name (macOS) or soname (Linux), when the addon asks.
import { dlopen } from 'bun:ffi';
// Resolved by build.ts to the target's libvips, embedded as a file.
import libvips from 'gempeg:libvips';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

async function preloadLibvips(): Promise<void> {
  // The embedded name carries a content hash, so each libvips build gets its own copy, written once.
  const path = join(tmpdir(), 'gempeg-libvips', basename(libvips));
  if (!existsSync(path)) {
    mkdirSync(join(tmpdir(), 'gempeg-libvips'), { recursive: true });
    const partial = `${path}.${process.pid}.tmp`;
    writeFileSync(partial, new Uint8Array(await Bun.file(libvips).arrayBuffer()));
    renameSync(partial, path);
  }
  dlopen(path, { vips_version: { args: ['int'], returns: 'int' } });
}

await preloadLibvips();
await import('../../src/cli.ts');
