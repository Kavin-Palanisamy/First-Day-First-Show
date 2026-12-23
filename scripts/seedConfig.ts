import type { Industry } from '../src/engine/heroineTypes';

export interface IndustryTargetConfig {
  group: Industry | 'Other';
  industries: Industry[];
  target: number;
}

/**
 * Configurable ~300-heroine pool targets (~70% South India, ~30% Rest of India).
 */
export const HEROINE_POOL_TARGETS: IndustryTargetConfig[] = [
  { group: 'Tamil', industries: ['Tamil'], target: 80 },
  { group: 'Telugu', industries: ['Telugu'], target: 60 },
  { group: 'Malayalam', industries: ['Malayalam'], target: 40 },
  { group: 'Kannada', industries: ['Kannada'], target: 30 },
  { group: 'Hindi', industries: ['Hindi'], target: 55 },
  { group: 'Bengali', industries: ['Bengali'], target: 15 },
  { group: 'Marathi', industries: ['Marathi'], target: 10 },
  { group: 'Punjabi', industries: ['Punjabi'], target: 5 },
  { group: 'Other', industries: ['Odia', 'Gujarati', 'Assamese'], target: 5 },
];

export const INDUSTRY_TO_ISO: Record<Industry, string> = {
  Tamil: 'ta',
  Telugu: 'te',
  Malayalam: 'ml',
  Kannada: 'kn',
  Hindi: 'hi',
  Bengali: 'bn',
  Marathi: 'mr',
  Punjabi: 'pa',
  Odia: 'or',
  Gujarati: 'gu',
  Assamese: 'as',
};

export interface ExtraDiscoverPass {
  industry: Industry;
  maxPages: number;
  minVotes: number;
  releaseGte?: string;
  releaseLte?: string;
}

/**
 * Extra TMDB /discover/movie passes on top of the cached 1,272 films to give
 * Bengali, Marathi, Punjabi, Odia, Gujarati, Assamese, and classic eras (Legends/Icons)
 * strong coverage of lead credits (>= 1,000 IMDb votes checked after join).
 */
export const EXTRA_HEROINE_DISCOVER_PASSES: ExtraDiscoverPass[] = [
  // Rest-of-India regional industries
  { industry: 'Bengali', maxPages: 8, minVotes: 15 },
  { industry: 'Marathi', maxPages: 6, minVotes: 12 },
  { industry: 'Punjabi', maxPages: 6, minVotes: 10 },
  { industry: 'Gujarati', maxPages: 4, minVotes: 8 },
  { industry: 'Odia', maxPages: 3, minVotes: 5 },
  { industry: 'Assamese', maxPages: 3, minVotes: 5 },

  // Classic & 1990s-2000s depth for Legends / Icons era balance
  { industry: 'Tamil', maxPages: 6, minVotes: 15, releaseLte: '1999-12-31' },
  { industry: 'Tamil', maxPages: 8, minVotes: 20, releaseGte: '2000-01-01', releaseLte: '2012-12-31' },
  { industry: 'Telugu', maxPages: 5, minVotes: 15, releaseLte: '1999-12-31' },
  { industry: 'Telugu', maxPages: 8, minVotes: 18, releaseGte: '2000-01-01', releaseLte: '2012-12-31' },
  { industry: 'Malayalam', maxPages: 5, minVotes: 12, releaseLte: '1999-12-31' },
  { industry: 'Malayalam', maxPages: 6, minVotes: 15, releaseGte: '2000-01-01', releaseLte: '2012-12-31' },
  { industry: 'Kannada', maxPages: 4, minVotes: 8, releaseLte: '2005-12-31' },
  { industry: 'Kannada', maxPages: 6, minVotes: 10, releaseGte: '2006-01-01', releaseLte: '2025-12-31' },
  { industry: 'Hindi', maxPages: 6, minVotes: 30, releaseLte: '1999-12-31' },
  { industry: 'Hindi', maxPages: 8, minVotes: 50, releaseGte: '2000-01-01', releaseLte: '2012-12-31' },
];
