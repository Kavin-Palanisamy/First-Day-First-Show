import type { MoviePublic } from '../engine/auctionRules';

const preloadedUrls = new Set<string>();

/**
 * Preload ONLY the poster (w342) and backdrop (w780) images for the current and next 2 lots.
 */
export function preloadCurrentAndNextLots(movies: MoviePublic[], currentIndex: number): void {
  if (typeof Image === 'undefined') return;

  const windowLots = movies.slice(currentIndex, currentIndex + 3);
  for (const film of windowLots) {
    const urls = [film.poster, film.backdrop].filter((u): u is string => Boolean(u));
    for (const src of urls) {
      if (preloadedUrls.has(src)) continue;
      preloadedUrls.add(src);
      const img = new Image();
      img.decoding = 'async';
      img.src = src;
    }
  }
}
