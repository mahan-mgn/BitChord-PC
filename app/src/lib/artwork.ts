/**
 * The square sizes YouTube Music's own pages request. googleusercontent
 * resizes on demand, and answers bursts of uncached sizes with 429 (measured:
 * 68 of 73 artwork requests on Home refused when each asked for its exact
 * displayed size). Snapping to these keeps requests on cached variants.
 */
const SQUARE_SIZES = [60, 120, 226, 544, 1200];
export const HIGHEST_SQUARE_SIZE = SQUARE_SIZES[SQUARE_SIZES.length - 1]!;

const RESIZABLE = /googleusercontent\.com|ggpht\.com/;
const SNDCDN_HOST = /sndcdn\.com/;
const SNDCDN_SIZE_TOKEN = /-(?:mini|tiny|small|badge|large|t67x67|t120x120|t200x200|t300x300|t500x500|original)\.(jpg|jpeg|png|webp)(\?.*)?$/i;

function soundCloudSizeToken(px: number): string {
  if (px <= 100) return 'large';
  if (px <= 200) return 't200x200';
  if (px <= 300) return 't300x300';
  return 't500x500';
}

function upgradeSoundCloudArtwork(url: string, px: number): string {
  if (!SNDCDN_HOST.test(url)) return url;
  const token = soundCloudSizeToken(px);
  return url.replace(SNDCDN_SIZE_TOKEN, `-${token}.$1$2`).replace(/^http:\/\//i, 'https://');
}

/**
 * Fallback URL for SoundCloud CDN artwork/avatars when a larger variant (such as
 * `-t500x500` or `-t300x300`) fails to load with 404/403. SoundCloud almost always
 * serves `-large` (100x100). Returns null if the URL is already `-large` or non-SoundCloud.
 */
export function soundCloudArtworkFallback(url: string | null | undefined): string | null {
  if (!url || !SNDCDN_HOST.test(url)) return null;
  const match = SNDCDN_SIZE_TOKEN.exec(url);
  if (!match) return null;
  const lowered = match[0].toLowerCase();
  if (lowered.startsWith('-large.')) return null;
  return url.replace(SNDCDN_SIZE_TOKEN, `-large.$1$2`).replace(/^http:\/\//i, 'https://');
}

/**
 * Asks YouTube's image CDN for a size close to what's displayed (prompt §3):
 * the smallest standard size at least as large as the rendered pixels.
 * Non-square artwork (artist heroes) and i.ytimg.com thumbnails are fixed
 * sizes and pass through unchanged.
 */
export function sizedArtwork(url: string, cssPx: number, aspect = 1): string {
  if (SNDCDN_HOST.test(url)) {
    const dpr = Math.min(typeof window === 'undefined' ? 2 : window.devicePixelRatio || 1, 3);
    return upgradeSoundCloudArtwork(url, cssPx * dpr);
  }
  if (!RESIZABLE.test(url) || Math.abs(aspect - 1) > 0.01) return url;
  const dpr = Math.min(typeof window === 'undefined' ? 2 : window.devicePixelRatio || 1, 3);
  const needed = cssPx * dpr;
  const size = SQUARE_SIZES.find((s) => s >= needed) ?? HIGHEST_SQUARE_SIZE;
  return artworkAtPixels(url, size);
}

/** Always requests the highest cached variant for primary album/player artwork. */
export function highestArtwork(url: string): string {
  return artworkAtPixels(url, HIGHEST_SQUARE_SIZE);
}

/** A square artwork at an exact pixel size (Media Session, canvases). */
export function artworkAtPixels(url: string, px: number): string {
  if (SNDCDN_HOST.test(url)) return upgradeSoundCloudArtwork(url, px);
  if (!RESIZABLE.test(url)) return url;
  return `${url.replace(/=[^/=]*$/, '')}=w${px}-h${px}-l90-rj`;
}
