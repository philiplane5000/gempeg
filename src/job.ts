import { type ConvertResult, convert } from './convert.ts';
import { describeError } from './errors.ts';
import { outputPath, writeOutput } from './output.ts';
import { displayPath } from './report.ts';
import type { Settings } from './settings.ts';
import { isUrl, readSource, type Source } from './sources.ts';

export interface JobResult {
  source: Source;
  /** Path of the written file */
  target: string;
  result: ConvertResult;
}

export interface JobHooks {
  /** Called as the job moves to a new step, e.g. to update a spinner. */
  onStep?: (message: string) => void;
  /** Where to write. Defaults to `<out>/<name>.<ext>`; batches pass their own to keep names unique. */
  target?: string;
}

/** Reads or downloads, converts and writes one image. The same for flags and prompts. */
export async function convertFile(settings: Settings, { onStep, target: given }: JobHooks = {}): Promise<JobResult> {
  if (isUrl(settings.input)) onStep?.(`Downloading ${settings.input}`);
  const source = await readSource(settings.input);
  onStep?.(`Converting ${displayPath(source.label)}`);
  const result = await convert(source.data, {
    format: settings.format,
    width: settings.width,
    quality: settings.quality,
    keepMetadata: settings.keepMetadata,
  }).catch((error: unknown) => {
    throw new Error(`${source.label}: ${describeError(error)}`);
  });
  const target = given ?? outputPath(settings.out, source.name, settings.format);
  await writeOutput(target, result.data, { overwrite: settings.overwrite });
  return { source, target, result };
}
