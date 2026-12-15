import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { convertFile } from '../src/job.ts';
import { withDefaults } from '../src/settings.ts';
import { metadataOf, noise, startImageServer } from './helpers.ts';

describe('convertFile', () => {
  let server: Awaited<ReturnType<typeof startImageServer>>;
  let dir: string;

  beforeAll(async () => {
    server = await startImageServer();
    dir = await mkdtemp(join(tmpdir(), 'gempeg-job-'));
  });

  afterAll(async () => {
    await server.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('reports a download step for URLs, then the conversion', async () => {
    const url = `${server.base}/dam/photo.jpg`;
    const steps: string[] = [];
    const { target } = await convertFile(withDefaults({ input: url, out: join(dir, 'url') }), {
      onStep: (step) => steps.push(step),
    });

    expect(steps).toEqual([`Downloading ${url}`, `Converting ${url}`]);
    expect(target).toBe(join(dir, 'url', 'photo.webp'));
    expect((await metadataOf(target)).format).toBe('webp');
  });

  it('only reports the conversion for local files', async () => {
    const photo = join(dir, 'local.png');
    await noise(40, 30).png().toFile(photo);
    const steps: string[] = [];
    await convertFile(withDefaults({ input: photo, out: join(dir, 'local') }), { onStep: (step) => steps.push(step) });

    expect(steps).toEqual([`Converting ${photo}`]);
  });
});
