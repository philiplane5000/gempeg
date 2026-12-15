import { describe, expect, it } from 'vitest';
import { formatBytes, formatChange, formatTotals } from '../src/report.ts';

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

describe('formatTotals', () => {
  const totals = { images: 26, converted: 25, failed: 1, skipped: 0, written: 25, before: 1_677_722, after: 277_504 };

  it('shows the saving when each image became one file', () => {
    expect(formatTotals(totals)).toBe('26 images: 25 converted, 1 failed. 1.6 MiB → 271 KiB (83% smaller)');
  });

  it("adds up a set's files without calling the sum a saving", () => {
    expect(
      formatTotals({ ...totals, images: 3, converted: 3, failed: 0, written: 9, before: 1_258_291, after: 419_840 }),
    ).toBe('3 images: 3 converted into 9 files. 1.2 MiB → 410 KiB in all.');
  });
});
