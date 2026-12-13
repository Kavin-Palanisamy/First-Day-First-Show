import { describe, expect, it } from 'vitest';
import {
  canStudioBid,
  computeHypeBasePrice,
  formatCrores,
  getMaxAllowedBid,
  getNextBidAmount,
  getNextIncrement,
  getReserveRequiredAfterWin,
  rankStudios,
  scoreStudioMovies,
  type StudioState,
} from './auctionRules';

describe('auctionRules — increments', () => {
  it('increments by +0.5 below ₹5 Cr', () => {
    expect(getNextIncrement(1)).toBe(0.5);
    expect(getNextIncrement(2.5)).toBe(0.5);
    expect(getNextIncrement(4.5)).toBe(0.5);
    expect(getNextBidAmount(4.5, 1, true)).toBe(5);
  });

  it('increments by +1 from ₹5 Cr up to below ₹15 Cr', () => {
    expect(getNextIncrement(5)).toBe(1);
    expect(getNextIncrement(10)).toBe(1);
    expect(getNextIncrement(14)).toBe(1);
    expect(getNextBidAmount(14, 2, true)).toBe(15);
  });

  it('increments by +2 at ₹15 Cr and above', () => {
    expect(getNextIncrement(15)).toBe(2);
    expect(getNextIncrement(27)).toBe(2);
    expect(getNextBidAmount(15, 3, true)).toBe(17);
  });

  it('uses basePrice for the opening bid when no bids exist', () => {
    expect(getNextBidAmount(1, 1, false)).toBe(1);
    expect(getNextBidAmount(2, 2, false)).toBe(2);
    expect(getNextBidAmount(3, 3, false)).toBe(3);
  });
});

describe('auctionRules — purse reserve & squad limits', () => {
  it('reserves ₹1 Cr per unfilled slot up to 5 after winning', () => {
    expect(getReserveRequiredAfterWin(0)).toBe(4);
    expect(getReserveRequiredAfterWin(1)).toBe(3);
    expect(getReserveRequiredAfterWin(2)).toBe(2);
    expect(getReserveRequiredAfterWin(3)).toBe(1);
    expect(getReserveRequiredAfterWin(4)).toBe(0);
    expect(getReserveRequiredAfterWin(5)).toBe(0);
    expect(getReserveRequiredAfterWin(7)).toBe(0);
  });

  it('computes max allowed bid accurately', () => {
    expect(getMaxAllowedBid(100, 0)).toBe(96);
    expect(getMaxAllowedBid(10, 3)).toBe(9);
    expect(getMaxAllowedBid(10, 4)).toBe(10);
    expect(getMaxAllowedBid(50, 8)).toBe(0);
  });

  it('rejects bid violating reserve and reports exact reason', () => {
    const res = canStudioBid(
      { id: 's1', purse: 10, movieIds: ['m1'] }, // needs 3 Cr reserve for remaining 3 slots up to 5
      { status: 'open', basePrice: 2, currentPrice: 7, currentBidderId: 's2' }, // next is 8 -> leaves 2 < 3
    );
    expect(res.allowed).toBe(false);
    expect(res.nextAmount).toBe(8);
    expect(res.reason).toContain('Keep ₹3 Cr reserve');
  });

  it('allows exact boundary bid leaving required reserve', () => {
    const res = canStudioBid(
      { id: 's1', purse: 11, movieIds: ['m1'] }, // needs 3 Cr reserve -> max 8
      { status: 'open', basePrice: 2, currentPrice: 7, currentBidderId: 's2' }, // next is 8 -> leaves 3
    );
    expect(res.allowed).toBe(true);
    expect(res.nextAmount).toBe(8);
    expect(res.reason).toBeNull();
  });

  it('blocks self-outbid, closed lot, and 8-film cap', () => {
    expect(
      canStudioBid(
        { id: 's1', purse: 50, movieIds: [] },
        { status: 'open', basePrice: 2, currentPrice: 4, currentBidderId: 's1' },
      ),
    ).toMatchObject({ allowed: false, reason: "You're leading" });

    expect(
      canStudioBid(
        { id: 's1', purse: 50, movieIds: [] },
        { status: 'closed', basePrice: 2, currentPrice: 4, currentBidderId: 's2' },
      ),
    ).toMatchObject({ allowed: false, reason: 'Lot closed' });

    expect(
      canStudioBid(
        { id: 's1', purse: 50, movieIds: ['1', '2', '3', '4', '5', '6', '7', '8'] },
        { status: 'open', basePrice: 2, currentPrice: 4, currentBidderId: 's2' },
      ),
    ).toMatchObject({ allowed: false, reason: 'Squad full (8/8)' });
  });
});

describe('auctionRules — scoring & tie-breakers', () => {
  const ratings: Record<string, number> = {
    a: 8.8,
    b: 8.4,
    c: 7.9,
    d: 7.5,
    e: 7.2,
    f: 5.1,
    g: 8.5,
    h: 8.0,
    i: 7.8,
    j: 7.5,
    k: 8.0,
  };

  it('sums only the best 5 IMDb ratings when a studio owns more than 5 films', () => {
    const result = scoreStudioMovies(['f', 'a', 'c', 'e', 'd', 'b'], ratings);
    expect(result.countingMovieIds).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(result.droppedMovieIds).toEqual(['f']);
    expect(result.totalScore).toBe(39.8);
  });

  it('breaks equal score ties by remaining purse, then joinOrder', () => {
    const studios: StudioState[] = [
      { id: 's1', name: 'Studio A', purse: 12, movieIds: ['a', 'b', 'c', 'd', 'e'], joinOrder: 1 }, // 39.8, purse 12
      { id: 's2', name: 'Studio B', purse: 18.5, movieIds: ['g', 'h', 'i', 'j', 'k'], joinOrder: 2 }, // 39.8, purse 18.5
      { id: 's3', name: 'Studio C', purse: 18.5, movieIds: ['g', 'h', 'i', 'j', 'k'], joinOrder: 0 }, // 39.8, purse 18.5, earlier join
    ];

    const ranked = rankStudios(studios, ratings);
    expect(ranked.map((r) => r.studioId)).toEqual(['s3', 's2', 's1']);
    expect(ranked[0].rank).toBe(1);
    expect(ranked[1].rank).toBe(2);
    expect(ranked[2].rank).toBe(3);
  });
});

describe('auctionRules — formatting & hype pricing', () => {
  it('formats crores cleanly', () => {
    expect(formatCrores(5)).toBe('5');
    expect(formatCrores(4.5)).toBe('4.5');
    expect(formatCrores(10.0)).toBe('10');
  });

  it('assigns base price 1, 2, or 3 from hype only', () => {
    expect(computeHypeBasePrice(90, 15000)).toBe(3);
    expect(computeHypeBasePrice(25, 2500)).toBe(2);
    expect(computeHypeBasePrice(5, 300)).toBe(1);
    expect(computeHypeBasePrice(15, 420, 'Tamil')).toBe(3);
    expect(computeHypeBasePrice(6, 120, 'Hindi')).toBe(2);
    expect(computeHypeBasePrice(3, 35, 'Malayalam')).toBe(1);
  });
});
