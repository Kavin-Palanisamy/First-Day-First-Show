import { describe, expect, it } from 'vitest';
import {
  assignAuctionSet,
  classifyEra,
  computeCareerScore,
  isBlockedByRemovedList,
  resolveIndustries,
  scoreProducerCast,
} from './heroineRules';
import type { HeroinePrivateRating, QualifyingLeadFilm } from './heroineTypes';

function makeFilm(
  overrides: Partial<QualifyingLeadFilm> & { imdbRating: number; numVotes: number },
): QualifyingLeadFilm {
  return {
    tmdbMovieId: 1,
    imdbId: 'tt0000001',
    title: 'Sample',
    year: 2015,
    industry: 'Tamil',
    posterPath: '/p.jpg',
    backdropPath: '/b.jpg',
    ...overrides,
  };
}

describe('heroineRules — era classification', () => {
  it('classifies debut years into Legends, Icons, and Rising', () => {
    expect(classifyEra(1989)).toBe('Legends');
    expect(classifyEra(1990)).toBe('Icons');
    expect(classifyEra(2009)).toBe('Icons');
    expect(classifyEra(2010)).toBe('Rising');
  });
});

describe('heroineRules — 5-film Career Score rule', () => {
  it('returns null when fewer than 5 qualifying films (>=1000 votes) exist', () => {
    const films = [
      makeFilm({ imdbRating: 8.5, numVotes: 12000 }),
      makeFilm({ imdbRating: 8.0, numVotes: 9000 }),
      makeFilm({ imdbRating: 7.5, numVotes: 5000 }),
      makeFilm({ imdbRating: 7.0, numVotes: 3000 }),
      makeFilm({ imdbRating: 9.2, numVotes: 500 }), // excluded: < 1000 votes
    ];
    expect(computeCareerScore(films)).toBeNull();
  });

  it('chooses the top 5 qualifying lead films strictly by IMDb vote count, not rating', () => {
    const films = [
      makeFilm({ title: 'Most Voted 1', imdbRating: 7.0, numVotes: 50000 }),
      makeFilm({ title: 'Most Voted 2', imdbRating: 8.0, numVotes: 40000 }),
      makeFilm({ title: 'Most Voted 3', imdbRating: 6.0, numVotes: 30000 }),
      makeFilm({ title: 'Most Voted 4', imdbRating: 7.5, numVotes: 20000 }),
      makeFilm({ title: 'Most Voted 5', imdbRating: 6.5, numVotes: 10000 }),
      makeFilm({ title: 'Higher Rated Less Voted', imdbRating: 9.1, numVotes: 2000 }),
    ];
    const result = computeCareerScore(films);
    expect(result).not.toBeNull();
    // Mean of (7.0, 8.0, 6.0, 7.5, 6.5) = 35.0 / 5 = 7.0
    expect(result?.careerScore).toBe(7);
    // Best-rated qualifying film is still tracked for Awards Night display
    expect(result?.bestFilm.title).toBe('Higher Rated Less Voted');
  });
});

describe('heroineRules — industries, sets & blocklist', () => {
  it('picks primaryIndustry by highest lead count and flags close splits', () => {
    const resolved = resolveIndustries([
      { industry: 'Tamil' },
      { industry: 'Tamil' },
      { industry: 'Tamil' },
      { industry: 'Telugu' },
      { industry: 'Telugu' },
    ]);
    expect(resolved.primaryIndustry).toBe('Tamil');
    expect(resolved.alsoIn).toEqual(['Telugu']);
    expect(resolved.isIndustryDoubtful).toBe(true);
  });

  it('assigns auction sets cleanly without letting cross-industry credits override South primary', () => {
    expect(
      assignAuctionSet({ popularityTier: 3, era: 'Icons', primaryIndustry: 'Tamil', alsoIn: [] }),
    ).toBe('Trending South Indian Heroines');
    expect(
      assignAuctionSet({
        popularityTier: 2,
        era: 'Icons',
        debutYear: 2005,
        primaryIndustry: 'Tamil',
        alsoIn: ['Telugu', 'Malayalam'],
      }),
    ).toBe('Golden Era Stars');
    expect(
      assignAuctionSet({
        popularityTier: 2,
        era: 'Icons',
        debutYear: 2006,
        primaryIndustry: 'Hindi',
        alsoIn: ['Telugu'],
      }),
    ).toBe('Indian Icons');
    expect(
      assignAuctionSet({
        popularityTier: 1,
        era: 'Rising',
        debutYear: 2019,
        primaryIndustry: 'Kannada',
        alsoIn: [],
      }),
    ).toBe('Rising South Stars');
    expect(
      assignAuctionSet({
        popularityTier: 1,
        era: 'Rising',
        debutYear: 2019,
        primaryIndustry: 'Hindi',
        alsoIn: [],
      }),
    ).toBe('Rising Indian Stars');
  });

  it('honours removed.json blocklist by imdbNameId, tmdbPersonId, or normalized name', () => {
    const blocklist = {
      imdbNameIds: ['nm1234567'],
      tmdbPersonIds: [999],
      names: ['Example Person'],
    };
    expect(isBlockedByRemovedList({ imdbNameId: 'nm1234567', tmdbPersonId: 1, name: 'A' }, blocklist)).toBe(true);
    expect(isBlockedByRemovedList({ imdbNameId: 'nm0000000', tmdbPersonId: 999, name: 'B' }, blocklist)).toBe(true);
    expect(isBlockedByRemovedList({ imdbNameId: 'nm0000000', tmdbPersonId: 2, name: '  example   person ' }, blocklist)).toBe(true);
    expect(isBlockedByRemovedList({ imdbNameId: 'nm0000000', tmdbPersonId: 2, name: 'Another' }, blocklist)).toBe(false);
  });
});

describe('heroineRules — producer cast scoring', () => {
  it('sums the Career Scores of the best 5 signed heroines', () => {
    const ratings: Record<string, HeroinePrivateRating> = {
      h1: { careerScore: 8.2, bestFilmTitle: 'F1', bestFilmYear: 2010, bestFilmRating: 8.6 },
      h2: { careerScore: 7.9, bestFilmTitle: 'F2', bestFilmYear: 2012, bestFilmRating: 8.4 },
      h3: { careerScore: 7.5, bestFilmTitle: 'F3', bestFilmYear: 2015, bestFilmRating: 8.1 },
      h4: { careerScore: 7.4, bestFilmTitle: 'F4', bestFilmYear: 2018, bestFilmRating: 8.0 },
      h5: { careerScore: 7.0, bestFilmTitle: 'F5', bestFilmYear: 2020, bestFilmRating: 7.8 },
      h6: { careerScore: 5.5, bestFilmTitle: 'F6', bestFilmYear: 2021, bestFilmRating: 6.2 },
    };
    const scored = scoreProducerCast(['h6', 'h1', 'h3', 'h5', 'h4', 'h2'], ratings);
    expect(scored.countingIds).toEqual(['h1', 'h2', 'h3', 'h4', 'h5']);
    expect(scored.droppedIds).toEqual(['h6']);
    expect(scored.totalScore).toBe(38);
  });
});
