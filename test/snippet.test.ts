import { describe, expect, it } from 'vitest';
import { snippet } from '../src/snippet.ts';

const webp = {
  format: 'webp' as const,
  files: [
    { path: 'card-320w.webp', width: 320, height: 180 },
    { path: 'card-640w.webp', width: 640, height: 360 },
  ],
};

describe('snippet', () => {
  it('writes an <img srcset sizes> for one format', () => {
    expect(snippet([webp], { sizes: '(max-width: 767px) 100vw, 320px', lazy: true })).toBe(
      '<img src="card-640w.webp" srcset="card-320w.webp 320w, card-640w.webp 640w" sizes="(max-width: 767px) 100vw, 320px" width="640" height="360" alt="" loading="lazy">',
    );
  });

  it('writes a <picture> with an AVIF source and the WebP <img> as fallback', () => {
    const avif = {
      format: 'avif' as const,
      files: webp.files.map((f) => ({ ...f, path: f.path.replace('webp', 'avif') })),
    };
    expect(snippet([avif, webp], { sizes: '100vw', lazy: false })).toBe(
      [
        '<picture>',
        '  <source type="image/avif" srcset="card-320w.avif 320w, card-640w.avif 640w" sizes="100vw">',
        '  <img src="card-640w.webp" srcset="card-320w.webp 320w, card-640w.webp 640w" sizes="100vw" width="640" height="360" alt="">',
        '</picture>',
      ].join('\n'),
    );
  });

  it('percent-encodes names that would break srcset', () => {
    const files = [{ path: 'sub/my photo, v2-320w.webp', width: 320, height: 180 }];
    expect(snippet([{ format: 'webp', files }], { sizes: '100vw', lazy: false })).toContain(
      'srcset="sub/my%20photo%2C%20v2-320w.webp 320w"',
    );
  });
});
