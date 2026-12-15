import { readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { isErrnoException } from './errors.ts';

export interface Source {
  /** How the input is shown in messages: the path as given. */
  label: string;
  /** Base name for the output file, without extension. */
  name: string;
  data: Buffer;
}

/** Reads a local image file. URLs arrive in session 4, folders and lists in session 5. */
export async function readSource(input: string): Promise<Source> {
  try {
    const data = await readFile(input);
    return { label: input, name: basename(input, extname(input)), data };
  } catch (error) {
    if (isErrnoException(error) && error.code === 'ENOENT') throw new Error(`No such file: ${input}`);
    if (isErrnoException(error) && error.code === 'EISDIR')
      throw new Error(`${input} is a folder; pass an image file.`);
    throw error;
  }
}
