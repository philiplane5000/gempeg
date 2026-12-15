import { describe, expect, it } from 'vitest';
import { withDefaults } from '../src/settings.ts';

describe('withDefaults', () => {
  it('fills in the "optimize for web" defaults', () => {
    expect(withDefaults({ input: 'photo.jpg' })).toEqual({
      input: 'photo.jpg',
      format: 'webp',
      width: 1920,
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

  it('keeps what was given', () => {
    const given = { input: 'a.png', quality: 70, keepMetadata: true, out: 'web', overwrite: true };
    expect(withDefaults(given)).toMatchObject(given);
  });
});
