import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { nameFromUrl, readSource, sourceName } from '../src/sources.ts';
import { VERSION } from '../src/version.ts';
import { startImageServer } from './helpers.ts';

describe('nameFromUrl', () => {
  it.each([
    ['https://www.gia.edu/dam/cards/GIA-Diamond-Side-View_216x122_YMAL-3.jpg', 'GIA-Diamond-Side-View_216x122_YMAL-3'],
    [
      'https://www.gia.edu/dam/enumerating-diamond-cuts-conant-figure1-636x358-(1).png',
      'enumerating-diamond-cuts-conant-figure1-636x358-(1)',
    ],
    ['https://example.com/dam/caf%C3%A9%20photo.png?v=2#top', 'café-photo'],
    ['https://example.com/a/b%3Ac%2Ad%22e.jpg', 'b-c-d-e'],
    ['https://example.com/images/hero', 'hero'],
  ])('%s → %s', (url, name) => {
    expect(nameFromUrl(url)).toBe(name);
  });

  it('falls back to image-<hash> when the path has no usable name', () => {
    expect(nameFromUrl('https://example.com/')).toMatch(/^image-[0-9a-f]{8}$/);
    expect(nameFromUrl('https://example.com/.jpg')).toMatch(/^image-[0-9a-f]{8}$/);
  });

  it('copes with broken percent-encoding', () => {
    expect(nameFromUrl('https://example.com/dam/bad%E0%A4%A.jpg')).toMatch(/^bad[\w-]*$/);
  });
});

describe('sourceName', () => {
  it('uses the file name for paths and the URL path for URLs', () => {
    expect(sourceName('shots/photo.jpg')).toBe('photo');
    expect(sourceName('https://www.gia.edu/dam/hero.jpg?v=2')).toBe('hero');
  });
});

describe('readSource with URLs', () => {
  let server: Awaited<ReturnType<typeof startImageServer>>;

  beforeAll(async () => {
    server = await startImageServer();
  });

  afterAll(async () => {
    await server.close();
  });

  it('downloads an image, asking for the original format', async () => {
    const source = await readSource(`${server.base}/dam/photo.jpg`);

    expect(source).toMatchObject({ label: `${server.base}/dam/photo.jpg`, name: 'photo' });
    expect((await sharp(source.data).metadata()).format).toBe('jpeg');
    const headers = server.requests.at(-1)?.headers;
    expect(headers?.accept).toBe('image/jpeg,image/png,image/*;q=0.8');
    expect(headers?.['user-agent']).toBe(`gempeg/${VERSION}`);
  });

  it('follows redirects and names the file after the address that was asked for', async () => {
    const source = await readSource(`${server.base}/old/photo.jpg`);
    expect(source.name).toBe('photo');
    expect(source.data.length).toBeGreaterThan(0);
  });

  it('decodes the file name', async () => {
    expect((await readSource(`${server.base}/dam/caf%C3%A9%20photo.png`)).name).toBe('café-photo');
  });

  it('accepts a generic octet-stream type and leaves the check to sharp', async () => {
    const source = await readSource(`${server.base}/octet.jpg`);
    expect((await sharp(source.data).metadata()).format).toBe('jpeg');
  });

  it('reports the status of a failed request', async () => {
    await expect(readSource(`${server.base}/missing.jpg`)).rejects.toThrow(
      `${server.base}/missing.jpg: the server answered 404 Not Found`,
    );
  });

  it('refuses a response that is not an image', async () => {
    await expect(readSource(`${server.base}/page.html`)).rejects.toThrow('not an image: the server sent text/html');
  });

  it('refuses a download larger than the limit, by its declared or actual size', async () => {
    const limits = { maxBytes: 1024 * 1024 };
    await expect(readSource(`${server.base}/declared-huge.jpg`, limits)).rejects.toThrow('larger than 1 MiB');
    await expect(readSource(`${server.base}/stream-big.jpg`, limits)).rejects.toThrow('larger than 1 MiB');
  });

  it('gives up after the timeout', async () => {
    await expect(readSource(`${server.base}/slow.jpg`, { timeoutMs: 200 })).rejects.toThrow('timed out after 0.2 s');
  });

  it('explains a connection that fails', async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const { port } = closed.address() as AddressInfo;
    await new Promise<void>((resolve) => closed.close(() => resolve()));

    await expect(readSource(`http://127.0.0.1:${port}/photo.jpg`)).rejects.toThrow('could not connect (ECONNREFUSED)');
  });

  it('refuses other URL schemes', async () => {
    await expect(readSource('ftp://example.com/photo.jpg')).rejects.toThrow(
      'only http:// and https:// addresses can be downloaded',
    );
  });
});
