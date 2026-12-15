import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isErrnoException } from './errors.ts';
import type { OutputFormat } from './presets.ts';

const EXTENSIONS: Record<OutputFormat, string> = { webp: 'webp' };

/** `<outDir>/<name>.<ext>`, e.g. optimized/photo.webp */
export function outputPath(outDir: string, name: string, format: OutputFormat): string {
  return join(outDir, `${name}.${EXTENSIONS[format]}`);
}

/** Writes the file, creating folders as needed. Refuses to replace an existing file unless `overwrite`. */
export async function writeOutput(path: string, data: Buffer, { overwrite }: { overwrite: boolean }): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  try {
    await writeFile(path, data, { flag: overwrite ? 'w' : 'wx' });
  } catch (error) {
    if (isErrnoException(error) && error.code === 'EEXIST') {
      throw new Error(`${path} already exists. Use --overwrite to replace it.`);
    }
    throw error;
  }
}
