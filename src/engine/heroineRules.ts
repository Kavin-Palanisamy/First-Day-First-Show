import { scoreStudioMovies } from './auctionRules';
import {
  SOUTH_INDUSTRIES,
  type AuctionSet,
  type HeroineEra,
  type HeroinePrivateRating,
  type HeroinePublic,
  type Industry,
  type QualifyingLeadFilm,
  type RemovedBlocklist,
} from './heroineTypes';

export const MIN_QUALIFYING_LEAD_FILMS = 5;
export const MIN_HEROINE_IMDB_VOTES = 1000;

export function classifyEra(debutYear: number): HeroineEra {
  if (debutYear < 1990) return 'Legends';
  if (debutYear <= 2009) return 'Icons';
  return 'Rising';
}

export function normalizePersonName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function isBlockedByRemovedList(
  person: { imdbNameId?: string | null; tmdbPersonId: number; name: string },
  blocklist: RemovedBlocklist,
): boolean {
  if (person.imdbNameId && blocklist.imdbNameIds.includes(person.imdbNameId)) {
    return true;
  }
  if (blocklist.tmdbPersonIds.includes(person.tmdbPersonId)) {
    return true;
  }
  const normalized = normalizePersonName(person.name);
  return blocklist.names.some((entry) => normalizePersonName(entry) === normalized);
}

/**
 * Career Score = mean IMDb rating of the heroine's top 5 qualifying lead films
 * chosen strictly by IMDb vote count descending (each >= 1,000 votes).
 * Returns null if fewer than 5 qualifying lead films exist.
 */
export function computeCareerScore(
  leadFilms: Pick<QualifyingLeadFilm, 'title' | 'year' | 'imdbRating' | 'numVotes' | 'backdropPath'>[],
): {
  careerScore: number;
  top5ByVotes: Pick<QualifyingLeadFilm, 'title' | 'year' | 'imdbRating' | 'numVotes' | 'backdropPath'>[];
  bestFilm: Pick<QualifyingLeadFilm, 'title' | 'year' | 'imdbRating' | 'numVotes' | 'backdropPath'>;
} | null {
  const qualifying = leadFilms.filter(
    (f) => f.numVotes >= MIN_HEROINE_IMDB_VOTES && Number.isFinite(f.imdbRating) && f.imdbRating > 0,
  );
  if (qualifying.length < MIN_QUALIFYING_LEAD_FILMS) {
    return null;
  }

  const byVotes = [...qualifying].sort((a, b) => b.numVotes - a.numVotes);
  const top5ByVotes = byVotes.slice(0, MIN_QUALIFYING_LEAD_FILMS);
  const sum = top5ByVotes.reduce((acc, film) => acc + film.imdbRating, 0);
  const careerScore = Math.round((sum / MIN_QUALIFYING_LEAD_FILMS) * 100) / 100;

  const bestFilm = [...qualifying].sort(
    (a, b) => b.imdbRating - a.imdbRating || b.numVotes - a.numVotes,
  )[0];

  return { careerScore, top5ByVotes, bestFilm };
}

/**
 * Determine primaryIndustry (language with most qualifying lead films) and alsoIn[].
 */
export function resolveIndustries(
  leadFilms: Pick<QualifyingLeadFilm, 'industry'>[],
): { primaryIndustry: Industry; alsoIn: Industry[]; isIndustryDoubtful: boolean } {
  const counts = new Map<Industry, number>();
  for (const film of leadFilms) {
    counts.set(film.industry, (counts.get(film.industry) ?? 0) + 1);
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const primaryIndustry = ranked[0][0];
  const alsoIn = ranked.slice(1).map(([ind]) => ind);
  const isIndustryDoubtful = ranked.length >= 2 && ranked[0][1] - ranked[1][1] <= 1;

  return { primaryIndustry, alsoIn, isIndustryDoubtful };
}

/**
 * Assign IPL-style auction set strictly from public attributes (popularityTier, era, debutYear, industry).
 * Cross-industry credits never override a South Indian primary industry.
 * Never uses private IMDb Career Scores.
 */
export function assignAuctionSet(
  heroine: Pick<HeroinePublic, 'popularityTier' | 'era' | 'primaryIndustry' | 'alsoIn'> & {
    debutYear?: number;
  },
): AuctionSet {
  const isSouth = SOUTH_INDUSTRIES.includes(heroine.primaryIndustry);
  if (isSouth && heroine.popularityTier === 3) return 'Trending South Indian Heroines';
  if (!isSouth && (heroine.popularityTier >= 2 || heroine.era === 'Legends')) return 'Indian Icons';
  if (
    (heroine.debutYear !== undefined &&
      heroine.debutYear >= 2000 &&
      heroine.debutYear <= 2015 &&
      heroine.popularityTier >= 2) ||
    heroine.era === 'Legends'
  ) {
    return 'Golden Era Stars';
  }
  return isSouth ? 'Rising South Stars' : 'Rising Indian Stars';
}

/**
 * Compute base price tier (1, 2, or 3 Cr) strictly from TMDB person popularity percentiles.
 */
export function computePopularityTier(
  popularity: number,
  p55Threshold: number,
  p88Threshold: number,
): 1 | 2 | 3 {
  if (popularity >= p88Threshold) return 3;
  if (popularity >= p55Threshold) return 2;
  return 1;
}

/**
 * Score a producer's cast by summing Career Scores of the best 5 signed heroines.
 * Reuses auctionRules.scoreStudioMovies without duplicating logic.
 */
export function scoreProducerCast(
  heroineIds: string[],
  ratingsById: Record<string, HeroinePrivateRating>,
) {
  const numericMap: Record<string, number> = {};
  for (const [id, entry] of Object.entries(ratingsById)) {
    numericMap[id] = entry.careerScore;
  }
  const scored = scoreStudioMovies(heroineIds, numericMap);
  return {
    totalScore: Math.round(scored.totalScore * 100) / 100,
    countingIds: scored.countingMovieIds,
    droppedIds: scored.droppedMovieIds,
  };
}
