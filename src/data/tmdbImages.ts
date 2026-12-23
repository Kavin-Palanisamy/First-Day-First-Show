const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p';

export type TmdbProfileSize = 'w185' | 'w500' | 'h632' | 'original';

/**
 * Construct a remote TMDB profile image URL from a verified profile_path.
 * Never downloads or stores images locally.
 */
export function getTmdbProfileUrl(
  profilePath: string | null | undefined,
  size: TmdbProfileSize = 'w500',
): string | null {
  if (!profilePath || typeof profilePath !== 'string') return null;
  const trimmed = profilePath.trim();
  if (!trimmed) return null;
  const normalized = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return `${TMDB_IMAGE_BASE}/${size}${normalized}`;
}

/**
 * Responsive srcset pairing w500 (default portrait) with h632 (large TV stage).
 */
export function getTmdbProfileSrcSet(
  profilePath: string | null | undefined,
): string | undefined {
  const w500 = getTmdbProfileUrl(profilePath, 'w500');
  const h632 = getTmdbProfileUrl(profilePath, 'h632');
  if (!w500 || !h632) return undefined;
  return `${w500} 500w, ${h632} 632w`;
}
