import { type ConvertResult, convert } from './convert.ts';
import { describeError } from './errors.ts';
import { outputPath, writeOutput } from './output.ts';
import type { Settings } from './settings.ts';
import { readSource, type Source } from './sources.ts';

export interface JobResult {
  source: Source;
  /** Path of the written file */
  target: string;
  result: ConvertResult;
}

/** Reads, converts and writes one image. The same for flags and prompts. */
export async function convertFile(settings: Settings): Promise<JobResult> {
  const source = await readSource(settings.input);
  const result = await convert(source.data, {
    format: settings.format,
    width: settings.width,
    quality: settings.quality,
    keepMetadata: settings.keepMetadata,
  }).catch((error: unknown) => {
    throw new Error(`${source.label}: ${describeError(error)}`);
  });
  const target = outputPath(settings.out, source.name, settings.format);
  await writeOutput(target, result.data, { overwrite: settings.overwrite });
  return { source, target, result };
}
