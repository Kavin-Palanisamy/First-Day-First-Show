export type Industry =
  | 'Tamil'
  | 'Telugu'
  | 'Malayalam'
  | 'Kannada'
  | 'Hindi'
  | 'Bengali'
  | 'Marathi'
  | 'Punjabi'
  | 'Odia'
  | 'Gujarati'
  | 'Assamese';

export type HeroineEra = 'Legends' | 'Icons' | 'Rising';

export type AuctionSet =
  | 'Trending South Indian Heroines'
  | 'Golden Era Stars'
  | 'Indian Icons'
  | 'Rising South Stars'
  | 'Rising Indian Stars';

export interface KnownForCredit {
  title: string;
  year: number;
  poster: string | null;
}

export interface HeroinePublic {
  id: string;
  tmdbPersonId: number;
  imdbNameId: string;
  name: string;
  profilePath: string | null;
  primaryIndustry: Industry;
  alsoIn: Industry[];
  debutYear: number;
  era: HeroineEra;
  set: AuctionSet;
  knownFor: KnownForCredit[];
  backdrop: string | null;
  popularityTier: 1 | 2 | 3;
  auctionEligible?: boolean;
}

export interface HeroinePrivateRating {
  careerScore: number;
  bestFilmTitle: string;
  bestFilmYear: number;
  bestFilmRating: number;
}

export interface RemovedBlocklist {
  imdbNameIds: string[];
  tmdbPersonIds: number[];
  names: string[];
}

export interface QualifyingLeadFilm {
  tmdbMovieId: number;
  imdbId: string;
  title: string;
  year: number;
  industry: Industry;
  imdbRating: number;
  numVotes: number;
  posterPath: string | null;
  backdropPath: string | null;
}

export const SOUTH_INDUSTRIES: Industry[] = ['Tamil', 'Telugu', 'Malayalam', 'Kannada'];
export const REST_OF_INDIA_INDUSTRIES: Industry[] = [
  'Hindi',
  'Bengali',
  'Marathi',
  'Punjabi',
  'Odia',
  'Gujarati',
  'Assamese',
];
export const ALL_INDUSTRIES: Industry[] = [...SOUTH_INDUSTRIES, ...REST_OF_INDIA_INDUSTRIES];

export const AUCTION_SET_ORDER: AuctionSet[] = [
  'Trending South Indian Heroines',
  'Golden Era Stars',
  'Indian Icons',
  'Rising South Stars',
  'Rising Indian Stars',
];

export const AUCTION_SET_DESCRIPTIONS: Record<AuctionSet, string> = {
  'Trending South Indian Heroines':
    'Currently trending and high-visibility heroines across Tamil, Telugu, Malayalam, and Kannada cinema.',
  'Golden Era Stars':
    'Established and celebrated Indian heroines whose major career prominence spanned 2000–2015.',
  'Indian Icons':
    'Famous heroines from Hindi, Bengali, Marathi, Punjabi, and other Indian film industries.',
  'Rising South Stars': 'Emerging and lesser-known heroines from South Indian cinema.',
  'Rising Indian Stars': 'Emerging and lesser-known heroines from the rest of Indian cinema.',
};
