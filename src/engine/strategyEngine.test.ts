import { describe, expect, it } from 'vitest';
import type { HeroinePublic } from './heroineTypes';
import { MULTIPLAYER_STARTING_PURSE_HALF_CR } from './multiplayerRules';
import type { AuctionProgress, RoomPlayer } from './multiplayerTypes';
import {
  adviseBid,
  analyzeSquadComposition,
  analyzeStudioSquad,
  analyzeUpcomingAuction,
  buildStudioStrategySnapshot,
} from './strategyEngine';

const CATALOG: Pick<HeroinePublic, 'id' | 'set' | 'popularityTier'>[] = [
  { id: 'm1', set: 'Trending South Indian Heroines', popularityTier: 3 },
  { id: 'l1', set: 'Golden Era Stars', popularityTier: 2 },
  { id: 's1', set: 'Indian Icons', popularityTier: 2 },
  { id: 'p1', set: 'Rising South Stars', popularityTier: 2 },
  { id: 'r1', set: 'Rising Indian Stars', popularityTier: 1 },
  { id: 'r2', set: 'Rising Indian Stars', popularityTier: 1 },
];

const HEROINE_BY_ID = new Map(CATALOG.map((h) => [h.id, h]));

function makePlayer(overrides?: Partial<RoomPlayer>): RoomPlayer {
  return {
    uid: 'u1',
    studioId: 'studio_1',
    playerName: 'Producer One',
    studioName: 'Madras Talkies',
    role: 'host',
    joinOrder: 0,
    purseHalfCr: MULTIPLAYER_STARTING_PURSE_HALF_CR, // ₹100 Cr
    signedIds: [],
    locked: false,
    online: true,
    lastSeen: 1000,
    ...overrides,
  };
}

describe('strategyEngine', () => {
  it('handles an empty squad accurately', () => {
    const analysis = analyzeStudioSquad(makePlayer(), HEROINE_BY_ID);
    expect(analysis.signedCount).toBe(0);
    expect(analysis.minRequiredSquadSize).toBe(15);
    expect(analysis.maxSquadSize).toBe(20);
    expect(analysis.remainingAvailableSlots).toBe(20);
    expect(analysis.minAdditionalRequired).toBe(15);
    expect(analysis.completionPercent).toBe(0);
    expect(analysis.remainingPurseCr).toBe(100);
    // Math.floor(200 / 15) = 13 half-Cr = ₹6.5 Cr
    expect(analysis.avgBudgetPerRequiredHalfCr).toBe(13);
    expect(analysis.avgBudgetPerRequiredCr).toBe(6.5);
    expect(analysis.suggestions[0]).toMatch(/empty/i);
  });

  it('handles minimum squad requirement (15 signed)', () => {
    const signed15 = Array.from({ length: 15 }, (_, i) => `x${i}`);
    const analysis = analyzeStudioSquad(makePlayer({ signedIds: signed15, purseHalfCr: 20 }), HEROINE_BY_ID);
    expect(analysis.signedCount).toBe(15);
    expect(analysis.minAdditionalRequired).toBe(0);
    expect(analysis.remainingAvailableSlots).toBe(5);
    expect(analysis.completionPercent).toBe(100);
    expect(analysis.avgBudgetPerRequiredHalfCr).toBeNull();
    expect(analysis.avgBudgetPerRequiredCr).toBeNull();
  });

  it('handles maximum squad size (20 signed)', () => {
    const signed20 = Array.from({ length: 20 }, (_, i) => `x${i}`);
    const player = makePlayer({ signedIds: signed20, purseHalfCr: 10 });
    const analysis = analyzeStudioSquad(player, HEROINE_BY_ID);
    expect(analysis.remainingAvailableSlots).toBe(0);
    expect(analysis.minAdditionalRequired).toBe(0);
    expect(analysis.completionPercent).toBe(100);

    const advice = adviseBid({ player, proposedBidHalfCr: 2, remainingBasePricesHalfCr: [] });
    expect(advice.level).toBe('RISKY');
    expect(advice.headline).toMatch(/Squad Full/i);
  });

  it('classifies SAFE, MODERATE, and RISKY bids accurately', () => {
    const remainingBasePrices = Array.from({ length: 20 }, () => 2); // ₹1 Cr each

    // SAFE: ₹3 Cr (6 half-Cr) with ₹100 Cr purse and 0 signed
    const safe = adviseBid({
      player: makePlayer({ purseHalfCr: 200, signedIds: [] }),
      proposedBidHalfCr: 6,
      remainingBasePricesHalfCr: remainingBasePrices,
    });
    expect(safe.level).toBe('SAFE');

    // MODERATE: expensive bid consuming >= 20% of purse (₹24 Cr = 48 half-Cr out of ₹100 Cr)
    const moderate = adviseBid({
      player: makePlayer({ purseHalfCr: 200, signedIds: [] }),
      proposedBidHalfCr: 48,
      remainingBasePricesHalfCr: remainingBasePrices,
    });
    expect(moderate.level).toBe('MODERATE');

    // RISKY: low remaining purse with many required slots left
    const lowPurse = adviseBid({
      player: makePlayer({ purseHalfCr: 34, signedIds: ['m1'] }), // ₹17 Cr left, 14 slots needed
      proposedBidHalfCr: 6, // ₹3 Cr bid -> ₹14 Cr left for 13 mandatory slots
      remainingBasePricesHalfCr: remainingBasePrices,
    });
    expect(lowPurse.level).toBe('RISKY');

    // RISKY: insufficient future budget (purseAfterBid < futureReserve)
    const insufficientReserve = adviseBid({
      player: makePlayer({ purseHalfCr: 30, signedIds: [] }), // ₹15 Cr left, 14 * ₹1 Cr reserve after win
      proposedBidHalfCr: 6, // leaves ₹12 Cr < ₹14 Cr reserve
      remainingBasePricesHalfCr: remainingBasePrices,
    });
    expect(insufficientReserve.level).toBe('RISKY');
    expect(insufficientReserve.headline).toMatch(/Reserve/i);
  });

  it('analyses all five heroine categories and flags underrepresented sets', () => {
    const comp = analyzeSquadComposition(['m1', 'l1', 's1', 'p1', 'r1'], HEROINE_BY_ID);
    expect(comp.categoryCounts).toEqual({
      'Trending South Indian Heroines': 1,
      'Golden Era Stars': 1,
      'Indian Icons': 1,
      'Rising South Stars': 1,
      'Rising Indian Stars': 1,
    });
    expect(comp.unclassifiedCount).toBe(0);
    expect(comp.underrepresentedCategories).toEqual([]);

    const skewed = analyzeSquadComposition(['m1', 's1', 'r1', 'r2'], HEROINE_BY_ID);
    expect(skewed.categoryCounts['Rising Indian Stars']).toBe(2);
    expect(skewed.underrepresentedCategories).toContain('Golden Era Stars');
    expect(skewed.underrepresentedCategories).toContain('Rising South Stars');
    expect(skewed.suggestions[0]).toMatch(/Golden Era Stars|Rising South Stars/);
  });

  it('handles missing or empty category data gracefully without inventing categories', () => {
    const emptyMap = new Map<string, Pick<HeroinePublic, 'id' | 'set'>>();
    const comp = analyzeSquadComposition(['unknown-1', 'unknown-2'], emptyMap);
    expect(comp.totalSigned).toBe(2);
    expect(comp.unclassifiedCount).toBe(2);
    expect(comp.categoryCounts).toEqual({
      'Trending South Indian Heroines': 0,
      'Golden Era Stars': 0,
      'Indian Icons': 0,
      'Rising South Stars': 0,
      'Rising Indian Stars': 0,
    });

    const emptyUpcoming = analyzeUpcomingAuction(undefined, emptyMap);
    expect(emptyUpcoming.totalLots).toBe(0);
    expect(emptyUpcoming.remainingLots).toBe(0);
    expect(emptyUpcoming.progressPercent).toBe(0);
  });

  it('updates strategy snapshot live after a successful signing and never leaks Career Scores', () => {
    const progressBefore: AuctionProgress = {
      lotOrder: ['m1', 'l1', 's1', 'p1', 'r1', 'r2'],
      currentIndex: 0,
      processedCount: 0,
      passedHeroineIds: [],
      reopenedPhase: false,
    };
    const before = buildStudioStrategySnapshot({
      players: [makePlayer({ purseHalfCr: 200, signedIds: [] })],
      currentUid: 'u1',
      progress: progressBefore,
      heroineById: HEROINE_BY_ID,
      proposedBidHalfCr: 6,
    });
    expect(before.mySquad!.signedCount).toBe(0);
    expect(before.upcoming.remainingLots).toBe(5);
    expect(before.upcoming.remainingCategoryCounts['Golden Era Stars']).toBe(1);

    const progressAfter: AuctionProgress = {
      lotOrder: ['m1', 'l1', 's1', 'p1', 'r1', 'r2'],
      currentIndex: 1,
      processedCount: 1,
      passedHeroineIds: [],
      reopenedPhase: false,
    };
    const after = buildStudioStrategySnapshot({
      players: [makePlayer({ purseHalfCr: 194, signedIds: ['m1'] })],
      currentUid: 'u1',
      progress: progressAfter,
      heroineById: HEROINE_BY_ID,
      proposedBidHalfCr: 4,
    });
    expect(after.mySquad!.signedCount).toBe(1);
    expect(after.mySquad!.remainingPurseCr).toBe(97);
    expect(after.mySquad!.categoryCounts['Trending South Indian Heroines']).toBe(1);
    expect(after.upcoming.remainingLots).toBe(4);
    expect(after.upcoming.completedLots).toBe(1);
    expect(after.upcoming.progressPercent).toBe(17);

    // Ensure no private rating/score keys ever appear in the snapshot
    const serialized = JSON.stringify(after);
    expect(serialized).not.toMatch(/careerScore|imdbRating|bestFilmRating/i);
  });
});
