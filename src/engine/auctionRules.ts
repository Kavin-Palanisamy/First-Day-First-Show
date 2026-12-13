export const STARTING_PURSE_CR = 100;
export const TARGET_SQUAD_SIZE = 5;
export const MAX_SQUAD_SIZE = 8;
export const MAX_PLAYERS = 8;
export const RESERVE_PER_SLOT_CR = 1;
export const LOT_DURATION_MS = 10_000;

export type MovieLanguage =
  | 'Tamil'
  | 'Hindi'
  | 'Telugu'
  | 'Malayalam'
  | 'Kannada'
  | 'English'
  | 'Korean';

export interface MoviePublic {
  id: string;
  tmdbId: number;
  imdbId: string;
  title: string;
  originalTitle?: string;
  year: number;
  language: MovieLanguage;
  genres: string[];
  director: string;
  basePrice: 1 | 2 | 3;
  poster: string;
  backdrop: string | null;
}

export interface StudioState {
  id: string;
  name: string;
  tagline?: string;
  purse: number;
  movieIds: string[];
  isAi?: boolean;
  joinOrder: number;
}

export interface LotState {
  index: number;
  movieId: string;
  status: 'open' | 'closed';
  basePrice: 1 | 2 | 3;
  currentPrice: number;
  currentBidderId: string | null;
  bidCount: number;
  endsAt: number;
}

export interface BidValidationResult {
  allowed: boolean;
  nextAmount: number;
  reason: string | null;
}

export interface StudioScoreResult {
  studioId: string;
  totalScore: number;
  countingMovieIds: string[];
  droppedMovieIds: string[];
  purse: number;
  joinOrder: number;
  rank: number;
}

/**
 * Round to 1 decimal place to prevent IEEE-754 drift on 0.5 Cr increments.
 */
export function roundCrores(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Format Crore amounts without trailing ".0" (e.g., 5 -> "5", 2.5 -> "2.5").
 */
export function formatCrores(value: number): string {
  const rounded = roundCrores(value);
  return Number.isInteger(rounded) ? `${rounded}` : rounded.toFixed(1);
}

/**
 * Increment schedule:
 * - Below ₹5 Cr: +₹0.5 Cr
 * - ₹5 Cr up to below ₹15 Cr: +₹1 Cr
 * - ₹15 Cr and above: +₹2 Cr
 */
export function getNextIncrement(currentPrice: number): number {
  const price = roundCrores(currentPrice);
  if (price < 5) return 0.5;
  if (price < 15) return 1;
  return 2;
}

/**
 * Compute the next valid bid amount for a lot.
 * Opening bid (no bids yet) equals basePrice; subsequent bids add getNextIncrement.
 */
export function getNextBidAmount(
  currentPrice: number,
  basePrice: 1 | 2 | 3,
  hasBids: boolean,
): number {
  if (!hasBids) return basePrice;
  return roundCrores(currentPrice + getNextIncrement(currentPrice));
}

/**
 * Reserve ₹1 Cr per unfilled mandatory slot up to 5 AFTER winning the current lot.
 */
export function getReserveRequiredAfterWin(currentOwnedCount: number): number {
  const countAfterWin = currentOwnedCount + 1;
  const remainingMandatorySlots = Math.max(0, TARGET_SQUAD_SIZE - countAfterWin);
  return remainingMandatorySlots * RESERVE_PER_SLOT_CR;
}

/**
 * Maximum bid a studio can place right now while preserving mandatory slot reserve.
 */
export function getMaxAllowedBid(purse: number, currentOwnedCount: number): number {
  if (currentOwnedCount >= MAX_SQUAD_SIZE) return 0;
  const reserve = getReserveRequiredAfterWin(currentOwnedCount);
  return Math.max(0, roundCrores(purse - reserve));
}

/**
 * Validate whether a studio may place the next bid on the current lot.
 */
export function canStudioBid(
  studio: Pick<StudioState, 'id' | 'purse' | 'movieIds'>,
  lot: Pick<LotState, 'status' | 'basePrice' | 'currentPrice' | 'currentBidderId'>,
): BidValidationResult {
  const hasBids = lot.currentBidderId !== null;
  const nextAmount = getNextBidAmount(lot.currentPrice, lot.basePrice, hasBids);

  if (lot.status !== 'open') {
    return { allowed: false, nextAmount, reason: 'Lot closed' };
  }
  if (lot.currentBidderId === studio.id) {
    return { allowed: false, nextAmount, reason: "You're leading" };
  }
  if (studio.movieIds.length >= MAX_SQUAD_SIZE) {
    return { allowed: false, nextAmount, reason: `Squad full (${MAX_SQUAD_SIZE}/${MAX_SQUAD_SIZE})` };
  }

  const reserve = getReserveRequiredAfterWin(studio.movieIds.length);
  if (roundCrores(studio.purse) < nextAmount) {
    return {
      allowed: false,
      nextAmount,
      reason: `Purse too low (₹${formatCrores(studio.purse)} Cr left)`,
    };
  }
  if (roundCrores(studio.purse - nextAmount) < reserve) {
    return {
      allowed: false,
      nextAmount,
      reason: `Keep ₹${formatCrores(reserve)} Cr reserve for ${reserve} slot${reserve > 1 ? 's' : ''}`,
    };
  }

  return { allowed: true, nextAmount, reason: null };
}

/**
 * Score a single studio by summing its best 5 IMDb ratings.
 */
export function scoreStudioMovies(
  movieIds: string[],
  ratingsById: Record<string, number>,
): { totalScore: number; countingMovieIds: string[]; droppedMovieIds: string[] } {
  const sorted = [...movieIds].sort((a, b) => {
    const ra = ratingsById[a] ?? 0;
    const rb = ratingsById[b] ?? 0;
    return rb - ra;
  });

  const countingMovieIds = sorted.slice(0, TARGET_SQUAD_SIZE);
  const droppedMovieIds = sorted.slice(TARGET_SQUAD_SIZE);
  const totalScore = roundCrores(
    countingMovieIds.reduce((sum, id) => sum + (ratingsById[id] ?? 0), 0),
  );

  return { totalScore, countingMovieIds, droppedMovieIds };
}

/**
 * Rank studios by best-5 IMDb rating sum, breaking ties by remaining purse,
 * then by earliest joinOrder.
 */
export function rankStudios(
  studios: StudioState[],
  ratingsById: Record<string, number>,
): StudioScoreResult[] {
  const results = studios.map((studio) => {
    const scored = scoreStudioMovies(studio.movieIds, ratingsById);
    return {
      studioId: studio.id,
      totalScore: scored.totalScore,
      countingMovieIds: scored.countingMovieIds,
      droppedMovieIds: scored.droppedMovieIds,
      purse: roundCrores(studio.purse),
      joinOrder: studio.joinOrder,
      rank: 0,
    };
  });

  results.sort((a, b) => {
    if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
    if (b.purse !== a.purse) return b.purse - a.purse;
    return a.joinOrder - b.joinOrder;
  });

  return results.map((entry, idx) => ({ ...entry, rank: idx + 1 }));
}

/**
 * Assign base price (1, 2, or 3 Cr) strictly from hype metrics (popularity & vote count),
 * calibrated by market scale so Indian blockbusters are priced alongside Hollywood hits.
 * Never uses IMDb rating.
 */
export function computeHypeBasePrice(
  popularity: number,
  voteCount: number,
  language?: MovieLanguage,
): 1 | 2 | 3 {
  const isIndian =
    language === 'Tamil' ||
    language === 'Hindi' ||
    language === 'Telugu' ||
    language === 'Malayalam' ||
    language === 'Kannada';

  if (isIndian) {
    if (voteCount >= 350 || popularity >= 22) return 3;
    if (voteCount >= 90 || popularity >= 9) return 2;
    return 1;
  }

  if (language === 'Korean') {
    if (voteCount >= 3500 || popularity >= 40) return 3;
    if (voteCount >= 900 || popularity >= 16) return 2;
    return 1;
  }

  if (voteCount >= 8000 || popularity >= 60) return 3;
  if (voteCount >= 1200 || popularity >= 20) return 2;
  return 1;
}
