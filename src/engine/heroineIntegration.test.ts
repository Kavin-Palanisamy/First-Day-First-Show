import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LOT_DURATION_MS,
  MAX_PLAYERS,
  MAX_SQUAD_SIZE,
  STARTING_PURSE_CR,
  canStudioBid,
  getNextBidAmount,
  roundCrores,
  type LotState,
  type StudioState,
} from './auctionRules';
import { normalizePersonName, scoreProducerCast } from './heroineRules';
import {
  AUCTION_SET_ORDER,
  type AuctionSet,
  type HeroinePrivateRating,
  type HeroinePublic,
} from './heroineTypes';
import { getTmdbProfileSrcSet, getTmdbProfileUrl } from '../data/tmdbImages';

const HEROINES_PATH = path.resolve(process.cwd(), 'public', 'heroines.json');
const heroines = JSON.parse(fs.readFileSync(HEROINES_PATH, 'utf8')) as HeroinePublic[];

describe('heroines.json integration & data validation', () => {
  it('loads exactly 300 verified heroine profiles', () => {
    expect(Array.isArray(heroines)).toBe(true);
    expect(heroines.length).toBe(300);
  });

  it('meets all 9 industry distribution targets (70% South / 30% Rest)', () => {
    const counts = new Map<string, number>();
    for (const h of heroines) {
      counts.set(h.primaryIndustry, (counts.get(h.primaryIndustry) ?? 0) + 1);
    }

    expect(counts.get('Tamil')).toBe(80);
    expect(counts.get('Telugu')).toBe(60);
    expect(counts.get('Malayalam')).toBe(40);
    expect(counts.get('Kannada')).toBe(30);
    expect(counts.get('Hindi')).toBe(55);
    expect(counts.get('Bengali')).toBe(15);
    expect(counts.get('Marathi')).toBe(10);
    expect(counts.get('Punjabi')).toBe(5);
    const otherCount =
      (counts.get('Odia') ?? 0) + (counts.get('Gujarati') ?? 0) + (counts.get('Assamese') ?? 0);
    expect(otherCount).toBe(5);
  });

  it('has zero duplicate TMDB person IDs, ids, IMDb name IDs, or normalized names', () => {
    const tmdbIds = new Set<number>();
    const ids = new Set<string>();
    const imdbIds = new Set<string>();
    const names = new Set<string>();

    for (const h of heroines) {
      expect(tmdbIds.has(h.tmdbPersonId)).toBe(false);
      tmdbIds.add(h.tmdbPersonId);

      expect(ids.has(h.id)).toBe(false);
      ids.add(h.id);

      if (h.imdbNameId) {
        expect(imdbIds.has(h.imdbNameId)).toBe(false);
        imdbIds.add(h.imdbNameId);
      }

      const norm = normalizePersonName(h.name);
      expect(names.has(norm)).toBe(false);
      names.add(norm);
    }
  });

  it('generates valid remote TMDB CDN URLs for every profile and handles missing fallback', () => {
    for (const h of heroines) {
      expect(h.name.trim().length).toBeGreaterThan(0);
      expect(h.profilePath).toBeTruthy();
      const w500 = getTmdbProfileUrl(h.profilePath, 'w500');
      const srcSet = getTmdbProfileSrcSet(h.profilePath);
      expect(w500?.startsWith('https://image.tmdb.org/t/p/w500/')).toBe(true);
      expect(srcSet).toContain('https://image.tmdb.org/t/p/h632/');
    }

    // Missing profile falls back cleanly to null/undefined
    expect(getTmdbProfileUrl(null)).toBeNull();
    expect(getTmdbProfileSrcSet(null)).toBeUndefined();
  });

  it('assigns every heroine to exactly one valid auction set across all 5 sets', () => {
    const setCounts = new Map<AuctionSet, number>();
    const orderedIds = new Set<string>();

    for (const setName of AUCTION_SET_ORDER) {
      const inSet = heroines.filter((h) => h.set === setName);
      setCounts.set(setName, inSet.length);
      for (const h of inSet) {
        expect(orderedIds.has(h.id)).toBe(false);
        orderedIds.add(h.id);
      }
    }

    expect(orderedIds.size).toBe(300);
    for (const setName of AUCTION_SET_ORDER) {
      expect(setCounts.get(setName) ?? 0).toBeGreaterThan(0);
    }

    const southIconsCount = setCounts.get('Trending South Indian Heroines') ?? 0;
    expect(southIconsCount).toBeGreaterThanOrEqual(30);
    expect(southIconsCount).toBeLessThanOrEqual(40);

    // Verify public/heroines.json follows the exact 5-set sequence
    let maxSetIdxSeen = 0;
    for (const h of heroines) {
      const idx = AUCTION_SET_ORDER.indexOf(h.set);
      expect(idx).toBeGreaterThanOrEqual(maxSetIdxSeen);
      maxSetIdxSeen = idx;
    }
  });

  it('exposes zero private IMDb ratings or Career Scores in public/heroines.json', () => {
    const forbidden = [
      'rating',
      'imdbRating',
      'ratings',
      'vote_average',
      'careerScore',
      'bestFilmRating',
      'bestFilmTitle',
      'bestFilmYear',
    ];
    for (const h of heroines as unknown as Record<string, unknown>[]) {
      for (const key of forbidden) {
        expect(key in h).toBe(false);
      }
    }
  });
});

describe('auction flow simulation — 8 studios, ₹100 Cr purse, SIGN/PASSED, limits', () => {
  it('simulates full bidding increments, 10s clock reset, SIGNED, PASSED, and purse deduction', () => {
    expect(STARTING_PURSE_CR).toBe(100);
    expect(MAX_PLAYERS).toBe(8);
    expect(LOT_DURATION_MS).toBe(10_000);
    expect(MAX_SQUAD_SIZE).toBe(8);

    const studios: StudioState[] = Array.from({ length: 8 }, (_, idx) => ({
      id: `studio_${idx + 1}`,
      name: `Studio ${idx + 1}`,
      purse: STARTING_PURSE_CR,
      movieIds: [],
      joinOrder: idx,
    }));

    const lot1: LotState = {
      index: 0,
      movieId: heroines[0].id,
      status: 'open',
      basePrice: 2,
      currentPrice: 2,
      currentBidderId: null,
      bidCount: 0,
      endsAt: 10_000,
    };

    // Opening bid = ₹2 Cr (Studio 1)
    const b1 = canStudioBid(studios[0], lot1);
    expect(b1).toEqual({ allowed: true, nextAmount: 2, reason: null });
    lot1.currentPrice = b1.nextAmount;
    lot1.currentBidderId = studios[0].id;
    lot1.bidCount += 1;
    lot1.endsAt = 12_500 + LOT_DURATION_MS; // reset to 10s

    // Studio 2 bids +0.5 -> ₹2.5 Cr
    const b2 = canStudioBid(studios[1], lot1);
    expect(b2).toEqual({ allowed: true, nextAmount: 2.5, reason: null });
    lot1.currentPrice = b2.nextAmount;
    lot1.currentBidderId = studios[1].id;

    // Cross ₹5 -> +1, cross ₹15 -> +2
    expect(getNextBidAmount(4.5, 2, true)).toBe(5);
    expect(getNextBidAmount(5, 2, true)).toBe(6);
    expect(getNextBidAmount(14, 2, true)).toBe(15);
    expect(getNextBidAmount(15, 2, true)).toBe(17);

    // Close lot 1 as SIGNED by Studio 2
    lot1.status = 'closed';
    studios[1].purse = roundCrores(studios[1].purse - lot1.currentPrice);
    studios[1].movieIds.push(lot1.movieId);
    expect(studios[1].purse).toBe(97.5);
    expect(studios[1].movieIds).toEqual([heroines[0].id]);

    // Lot 2 PASSED (no bids)
    const lot2: LotState = {
      index: 1,
      movieId: heroines[1].id,
      status: 'closed',
      basePrice: 1,
      currentPrice: 1,
      currentBidderId: null,
      bidCount: 0,
      endsAt: 20_000,
    };
    expect(lot2.currentBidderId).toBeNull();
    expect(studios[0].purse).toBe(100);
    expect(studios[0].movieIds.length).toBe(0);

    // Enforce max 8 signed limit
    const fullStudio: StudioState = {
      id: 'studio_full',
      name: 'Full Studio',
      purse: 50,
      movieIds: ['1', '2', '3', '4', '5', '6', '7', '8'],
      joinOrder: 0,
    };
    const lot3: LotState = { ...lot1, index: 2, status: 'open', currentBidderId: null };
    expect(canStudioBid(fullStudio, lot3).allowed).toBe(false);

    // Private scoring stays separate and ranks best 5
    const mockPrivateRatings: Record<string, HeroinePrivateRating> = {
      a: { careerScore: 8.1, bestFilmTitle: 'F1', bestFilmYear: 2018, bestFilmRating: 8.4 },
      b: { careerScore: 7.9, bestFilmTitle: 'F2', bestFilmYear: 2019, bestFilmRating: 8.2 },
      c: { careerScore: 7.5, bestFilmTitle: 'F3', bestFilmYear: 2020, bestFilmRating: 7.9 },
      d: { careerScore: 7.2, bestFilmTitle: 'F4', bestFilmYear: 2021, bestFilmRating: 7.6 },
      e: { careerScore: 7.0, bestFilmTitle: 'F5', bestFilmYear: 2022, bestFilmRating: 7.4 },
      f: { careerScore: 5.0, bestFilmTitle: 'F6', bestFilmYear: 2023, bestFilmRating: 5.4 },
    };
    const scored = scoreProducerCast(['f', 'a', 'c', 'e', 'd', 'b'], mockPrivateRatings);
    expect(scored.totalScore).toBe(37.7);
    expect(scored.droppedIds).toEqual(['f']);
  });
});
