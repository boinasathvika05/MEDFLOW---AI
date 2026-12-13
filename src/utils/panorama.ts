/** Equirectangular panoramas are 2:1. Returns an error message, or null when the size is acceptable. */
export function validatePanoramaSize(widthPx: number, heightPx: number): string | null {
  if (!Number.isInteger(widthPx) || !Number.isInteger(heightPx)) return 'Image size is invalid.';
  if (widthPx < 2000 || heightPx < 1000) return 'The panorama is too small. Use at least 2000 x 1000 pixels (6000 x 3000 recommended).';
  if (widthPx > 16384 || heightPx > 8192) return 'The panorama is too large. Use at most 16384 x 8192 pixels.';
  if (Math.abs(widthPx - 2 * heightPx) > 4) return 'A 360 degree photo must be 2:1 (width twice the height).';
  return null;
}
