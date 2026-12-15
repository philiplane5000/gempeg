import { describe, expect, it } from 'vitest';
import { withDefaults } from '../src/settings.ts';

describe('withDefaults', () => {
  it('fills in the "optimize for web" defaults', () => {
    expect(withDefaults({ input: 'photo.jpg' })).toEqual({
      input: 'photo.jpg',
      format: 'webp',
      width: 1920,
      srcset: undefined,
      quality: undefined,
      keepMetadata: false,
      out: 'optimized',
      overwrite: false,
    });
  });

  it('takes the width from the preset', () => {
    expect(withDefaults({ input: 'photo.jpg', preset: 'card' }).width).toBe(640);
    expect(withDefaults({ input: 'photo.jpg', preset: 'original' }).width).toBeUndefined();
  });

  it('lets an explicit width win over the preset', () => {
    expect(withDefaults({ input: 'photo.jpg', preset: 'card', width: 300 }).width).toBe(300);
  });

  it('makes no srcset without --srcset or --widths', () => {
    expect(withDefaults({ input: 'photo.jpg', preset: 'card' }).srcset).toBeUndefined();
  });

  it('takes --srcset widths, sizes and lazy loading from the preset', () => {
    expect(withDefaults({ input: 'a.jpg', preset: 'card', srcset: true }).srcset).toEqual({
      widths: [320, 480, 640],
      sizes: '(max-width: 767px) 100vw, 320px',
      lazy: true,
    });
    expect(withDefaults({ input: 'a.jpg', srcset: true }).srcset).toEqual({
      widths: [960, 1280, 1920],
      sizes: '100vw',
      lazy: false,
    });
    expect(withDefaults({ input: 'a.jpg', preset: 'original', srcset: true }).srcset?.widths).toEqual([]);
  });

  it('reads a custom width as the 2x width of a slot half as wide', () => {
    expect(withDefaults({ input: 'a.jpg', width: 1200, srcset: true }).srcset).toEqual({
      widths: [600, 900, 1200],
      sizes: '(max-width: 600px) 100vw, 600px',
      lazy: false,
    });
  });

  it('takes --widths sorted and without repeats, and lets it imply --srcset', () => {
    expect(withDefaults({ input: 'a.jpg', preset: 'content', widths: [1000, 500, 500] }).srcset).toEqual({
      widths: [500, 1000],
      sizes: '(max-width: 767px) 100vw, 636px',
      lazy: true,
    });
  });

  it('keeps what was given', () => {
    const given = { input: 'a.png', quality: 70, keepMetadata: true, out: 'web', overwrite: true };
    expect(withDefaults(given)).toMatchObject(given);
  });
});
