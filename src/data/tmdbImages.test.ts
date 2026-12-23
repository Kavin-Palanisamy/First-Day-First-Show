import { describe, expect, it } from 'vitest';
import { getTmdbProfileSrcSet, getTmdbProfileUrl } from './tmdbImages';

describe('tmdbImages', () => {
  it('builds remote w500 and h632 TMDB URLs from profilePath', () => {
    expect(getTmdbProfileUrl('/abc123.jpg')).toBe('https://image.tmdb.org/t/p/w500/abc123.jpg');
    expect(getTmdbProfileUrl('abc123.jpg', 'h632')).toBe('https://image.tmdb.org/t/p/h632/abc123.jpg');
    expect(getTmdbProfileSrcSet('/abc123.jpg')).toBe(
      'https://image.tmdb.org/t/p/w500/abc123.jpg 500w, https://image.tmdb.org/t/p/h632/abc123.jpg 632w',
    );
  });

  it('returns null/undefined when profilePath is missing', () => {
    expect(getTmdbProfileUrl(null)).toBeNull();
    expect(getTmdbProfileUrl('')).toBeNull();
    expect(getTmdbProfileSrcSet(undefined)).toBeUndefined();
  });
});
