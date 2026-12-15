/** Narrows an unknown error to a Node.js system error with a `code` such as ENOENT. */
export function isErrnoException(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && 'code' in error;
}

/** A message fit for the terminal: sharp's and Node's wording made friendlier where it's known. */
export function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/unsupported image format/i.test(message)) {
    return 'not a supported image (use JPEG, PNG, WebP, AVIF, GIF, TIFF or SVG)';
  }
  return message;
}
