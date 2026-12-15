import { describe, expect, it } from 'vitest';
import { formatBytes, formatChange } from '../src/report.ts';

describe('formatBytes', () => {
  it.each([
    [0, '0 B'],
    [1023, '1023 B'],
    [1024, '1.0 KiB'],
    [10 * 1024, '10 KiB'],
    [329_180, '321 KiB'],
    [2.5 * 1024 * 1024, '2.5 MiB'],
  ])('%i bytes is %s', (bytes, expected) => {
    expect(formatBytes(bytes)).toBe(expected);
  });
});

describe('formatChange', () => {
  it.each([
    [1000, 120, '88% smaller'],
    [1000, 998, 'under 1% smaller'],
    [100, 100, 'same size'],
    [100, 103, '3% larger'],
  ])('%i → %i bytes is "%s"', (before, after, expected) => {
    expect(formatChange(before, after)).toBe(expected);
  });
});
