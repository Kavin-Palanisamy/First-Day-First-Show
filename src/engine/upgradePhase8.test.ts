import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildAuctionResultEntries } from '../components/ActivityCentre';
import { buildTeamCentreSummaries } from '../components/TeamCentre';
import { validateChatText } from '../firebase/chat';
import {
  AUCTION_SET_ORDER,
  type HeroinePublic,
} from './heroineTypes';
import {
  appendActivityEvent,
  applyCloseLotTransition,
  buildLiveBidForLot,
  reconstructLotActivityEvents,
} from './lotTransitions';
import {
  MULTIPLAYER_BASE_PRICE_QUARTER_CR,
  MULTIPLAYER_STARTING_PURSE_QUARTER_CR,
  computeDynamicReserveQuarterCr,
  computeMinReserveTableQuarterCr,
  computeMultiplayerLeaderboard,
  formatQuarterCr,
  formatQuarterCrFixed,
  getNextBidQuarterCr,
  getPlayerPurseQuarterCr,
  validatePlayerBid,
} from './multiplayerRules';
import type { RoomPlayer, RoomState } from './multiplayerTypes';
import { getRoomHeroineStatus } from '../views/SetsDirectoryView';

function makeV2Player(overrides: Partial<RoomPlayer> & { uid: string; studioName: string }): RoomPlayer {
  return {
    studioId: `studio_${overrides.uid}`,
    playerName: `Player ${overrides.uid}`,
    role: 'player',
    joinOrder: 0,
    purseQuarterCr: MULTIPLAYER_STARTING_PURSE_QUARTER_CR,
    signedIds: [],
    signedCount: 0,
    locked: false,
    online: true,
    lastSeen: 1000,
    ...overrides,
  };
}

describe('Phase 8: Quarter-Cr Bid Progression, Sets, Team Centre, Activity Centre', () => {
  it('enforces exact quarter-Cr bid progression (1.00 -> 1.25 -> 1.50 -> 1.75 -> 2.00 -> 2.50 -> 3.00 -> 3.50 -> 4.00)', () => {
    expect(getNextBidQuarterCr(4, false)).toBe(4);
    expect(getNextBidQuarterCr(4, true)).toBe(5);
    expect(getNextBidQuarterCr(5, true)).toBe(6);
    expect(getNextBidQuarterCr(6, true)).toBe(7);
    expect(getNextBidQuarterCr(7, true)).toBe(8);
    expect(getNextBidQuarterCr(8, true)).toBe(10);
    expect(getNextBidQuarterCr(10, true)).toBe(12);
    expect(getNextBidQuarterCr(12, true)).toBe(14);
    expect(getNextBidQuarterCr(14, true)).toBe(16);

    expect(formatQuarterCrFixed(4)).toBe('1.00');
    expect(formatQuarterCrFixed(5)).toBe('1.25');
    expect(formatQuarterCrFixed(6)).toBe('1.50');
    expect(formatQuarterCrFixed(7)).toBe('1.75');
    expect(formatQuarterCrFixed(8)).toBe('2.00');
    expect(formatQuarterCrFixed(10)).toBe('2.50');
    expect(formatQuarterCr(400)).toBe('100');
  });

  it('rejects insufficient purse and enforces dynamic reserve in quarter-Cr units', () => {
    const player = makeV2Player({
      uid: 'u1',
      studioName: 'Madras Talkies',
      purseQuarterCr: 60, // ₹15 Cr
      signedIds: [], // needs 14 more after this win -> 14 * 4 = 56 quarter-Cr reserve
    });

    const lot = {
      lotIndex: 0,
      heroineId: '1473119',
      set: 'Trending South Indian Heroines' as const,
      status: 'open' as const,
      basePriceQuarterCr: 4,
      currentPriceQuarterCr: 4, // next bid = 5 (₹1.25 Cr), 60 - 5 = 55 < 56 reserve!
      highestBidderUid: 'u2',
      highestBidderStudioName: 'Other Studio',
      bidCount: 1,
      endsAt: 20_000,
    };

    const res = validatePlayerBid({
      roomStatus: 'active',
      unitVersion: 2,
      player,
      lot,
      requestedLotIndex: 0,
      remainingBasePricesQuarterCr: Array.from({ length: 20 }, () => 4),
      serverNowMs: 10_000,
    });

    expect(res.allowed).toBe(false);
    expect(res.reserveQuarterCr).toBe(56);
    expect(res.reason).toContain('reserve');

    const table = computeMinReserveTableQuarterCr(Array.from({ length: 20 }, () => 4));
    expect(table['14']).toBe(computeDynamicReserveQuarterCr(0, Array.from({ length: 20 }, () => 4)));
    expect(table['0']).toBe(0);
  });

  it('prevents misinterpreting legacy v1 half-Cr purses as quarter-Cr and settles v2 rooms accurately', () => {
    const legacyPlayer: RoomPlayer = {
      uid: 'u_legacy',
      studioId: 'studio_1',
      playerName: 'Legacy',
      studioName: 'Legacy Studio',
      role: 'host',
      joinOrder: 0,
      purseHalfCr: 200, // ₹100 Cr in v1
      signedIds: [],
      locked: false,
      online: true,
      lastSeen: 1000,
    };
    // Explicit v1 -> v2 conversion yields 400 (₹100 Cr), NEVER 200 (₹50 Cr)
    expect(getPlayerPurseQuarterCr(legacyPlayer, 1)).toBe(400);

    const v2Room: RoomState = {
      metadata: {
        roomCode: 'V2TEST',
        hostUid: 'u1',
        status: 'active',
        unitVersion: 2,
        maxPlayers: 5,
        startingPurse: 100,
        minimumHeroines: 15,
        maximumHeroines: 20,
        createdAt: 1000,
      },
      players: {
        u1: makeV2Player({ uid: 'u1', studioName: 'Madras Talkies', role: 'host', joinOrder: 0 }),
        u2: makeV2Player({ uid: 'u2', studioName: 'Cauvery Pictures', joinOrder: 1 }),
      },
      liveBid: {
        bidState: {
          ...buildLiveBidForLot({
            heroine: { id: '1473119', set: 'Trending South Indian Heroines', popularityTier: 3 },
            lotIndex: 0,
            remainingBasePricesQuarterCr: Array.from({ length: 20 }, () => 4),
            serverNowMs: 1000,
            unitVersion: 2,
          }).bidState,
          currentPriceQuarterCr: 7, // ₹1.75 Cr
          highestBidderUid: 'u2',
          highestBidderStudioName: 'Cauvery Pictures',
          bidCount: 4,
        },
      },
      auction: {
        currentLot: {
          lotIndex: 0,
          heroineId: '1473119',
          set: 'Trending South Indian Heroines',
          status: 'open',
          basePriceQuarterCr: MULTIPLAYER_BASE_PRICE_QUARTER_CR,
          currentPriceQuarterCr: MULTIPLAYER_BASE_PRICE_QUARTER_CR,
          highestBidderUid: null,
          highestBidderStudioName: null,
          bidCount: 0,
          endsAt: 11_000,
        },
        progress: {
          lotOrder: ['1473119'],
          currentIndex: 0,
          processedCount: 0,
          passedHeroineIds: [],
          reopenedPhase: false,
        },
      },
    };

    const closeRes = applyCloseLotTransition(v2Room, {
      uid: 'u1',
      requestedLotIndex: 0,
      heroineName: 'Sai Pallavi',
      serverNowMs: 12_000,
    });

    expect('nextState' in closeRes).toBe(true);
    if ('nextState' in closeRes) {
      expect(closeRes.nextState.players.u2.purseQuarterCr).toBe(400 - 7);
      expect(closeRes.nextState.auction?.completedLots?.lot_0.finalPriceQuarterCr).toBe(7);
      const lb = computeMultiplayerLeaderboard(
        closeRes.nextState.players,
        { '1473119': 7.8 },
        2,
      );
      expect(lb[0].remainingPurseQuarterCr).toBe(393);
    }
  });

  it('validates the 5 reorganized public sets and separates auction eligibility from public visibility', () => {
    const heroinesPath = path.resolve(process.cwd(), 'public', 'heroines.json');
    const heroines = JSON.parse(fs.readFileSync(heroinesPath, 'utf8')) as HeroinePublic[];
    const ratingsPath = path.resolve(process.cwd(), 'netlify', 'functions', 'heroine-ratings.json');
    const ratings = JSON.parse(fs.readFileSync(ratingsPath, 'utf8')) as Record<string, unknown>;

    expect(heroines.length).toBe(300);
    const ids = new Set(heroines.map((h) => h.id));
    expect(ids.size).toBe(300);

    for (const h of heroines) {
      expect(AUCTION_SET_ORDER).toContain(h.set);
      expect(typeof h.auctionEligible).toBe('boolean');
      expect(h.auctionEligible).toBe(Boolean(ratings[h.id]));
      // Ensure no private Career Score or IMDb rating fields exist in public JSON
      expect((h as unknown as Record<string, unknown>).careerScore).toBeUndefined();
      expect((h as unknown as Record<string, unknown>).imdbRating).toBeUndefined();
    }

    const eligibleCount = heroines.filter((h) => h.auctionEligible).length;
    expect(eligibleCount).toBe(194);
  });

  it('builds sanitized Team Centre summaries without UIDs or Career Scores', () => {
    const p1 = makeV2Player({
      uid: 'secret-uid-1',
      studioId: 'studio_1',
      studioName: 'Madras Talkies',
      playerName: 'Kavin',
      purseQuarterCr: 393,
      signedIds: ['1473119'],
    });
    const heroineMap = new Map<string, HeroinePublic>([
      [
        '1473119',
        {
          id: '1473119',
          tmdbPersonId: 1473119,
          imdbNameId: 'nm7367695',
          name: 'Sai Pallavi',
          profilePath: '/test.jpg',
          primaryIndustry: 'Tamil',
          alsoIn: ['Telugu'],
          debutYear: 2015,
          era: 'Rising',
          set: 'Trending South Indian Heroines',
          knownFor: [],
          backdrop: null,
          popularityTier: 3,
          auctionEligible: true,
        },
      ],
    ]);

    const summaries = buildTeamCentreSummaries({
      players: [p1],
      completedLots: {
        lot_0: {
          lotIndex: 0,
          heroineId: '1473119',
          set: 'Trending South Indian Heroines',
          outcome: 'SIGNED',
          finalPriceQuarterCr: 7,
          winnerUid: 'secret-uid-1',
          winnerStudioName: 'Madras Talkies',
          bidCount: 4,
          closedAt: 12_000,
        },
      },
      heroineById: heroineMap,
      unitVersion: 2,
      leadingStudioName: 'Madras Talkies',
    });

    expect(summaries).toHaveLength(1);
    expect(summaries[0].studioName).toBe('Madras Talkies');
    expect(summaries[0].playerName).toBe('Kavin');
    expect(summaries[0].remainingPurseQuarterCr).toBe(393);
    expect(summaries[0].totalSpentQuarterCr).toBe(7);
    expect(summaries[0].collection[0].name).toBe('Sai Pallavi');
    expect(summaries[0].collection[0].purchasePriceQuarterCr).toBe(7);
    expect(summaries[0].collection[0].signingOrder).toBe(1);
    expect((summaries[0] as unknown as Record<string, unknown>).uid).toBeUndefined();
  });

  it('supports all Activity Centre event types, deduplication, and refresh recovery', () => {
    const room: RoomState = {
      metadata: {
        roomCode: 'ACT001',
        hostUid: 'u1',
        status: 'active',
        unitVersion: 2,
        maxPlayers: 5,
        startingPurse: 100,
        minimumHeroines: 15,
        maximumHeroines: 20,
        createdAt: 1000,
      },
      players: {
        u1: makeV2Player({ uid: 'u1', studioName: 'Madras Talkies' }),
        u2: makeV2Player({ uid: 'u2', studioName: 'Cauvery Pictures' }),
      },
    };

    appendActivityEvent(room, {
      id: 'player_joined_u1',
      type: 'PLAYER_JOINED',
      uid: 'u1',
      studioName: 'Madras Talkies',
      at: 1001,
      message: 'Madras Talkies opened the room.',
    });
    // Duplicate ID must be ignored
    appendActivityEvent(room, {
      id: 'player_joined_u1',
      type: 'PLAYER_JOINED',
      uid: 'u1',
      studioName: 'Madras Talkies',
      at: 1002,
      message: 'Duplicate should be ignored.',
    });
    appendActivityEvent(room, {
      id: 'auction_paused_2000',
      type: 'AUCTION_PAUSED',
      at: 2000,
      message: 'Paused.',
    });
    appendActivityEvent(room, {
      id: 'auction_resumed_3000',
      type: 'AUCTION_RESUMED',
      at: 3000,
      message: 'Resumed.',
    });

    expect(Object.keys(room.auction?.activity ?? {})).toHaveLength(3);
    expect(room.auction?.activity?.player_joined_u1.at).toBe(1001);

    const recovered = reconstructLotActivityEvents({
      lot: {
        lotIndex: 0,
        heroineId: '1473119',
        bidCount: 2,
        currentPriceQuarterCr: 5,
        highestBidderUid: 'u2',
        highestBidderStudioName: 'Cauvery Pictures',
        endsAt: 15_000,
        passedUids: ['u1'],
      },
      players: room.players,
      heroineName: 'Sai Pallavi',
      lastBidAt: 5000,
      unitVersion: 2,
    });

    expect(recovered.lot_0_bid_2.type).toBe('HIGHEST_BIDDER_CHANGED');
    expect(recovered.lot_0_bid_2.amountQuarterCr).toBe(5);
    expect(recovered.lot_0_pass_u1.type).toBe('PLAYER_PASSED');
  });

  it('computes Public Sets Directory room status cleanly with or without a room', () => {
    expect(getRoomHeroineStatus('1473119', null)).toBeNull();
    const room: RoomState = {
      metadata: {
        roomCode: 'SET001',
        hostUid: 'u1',
        status: 'active',
        unitVersion: 2,
        maxPlayers: 5,
        startingPurse: 100,
        minimumHeroines: 15,
        maximumHeroines: 20,
        createdAt: 1000,
      },
      players: {
        u1: makeV2Player({ uid: 'u1', studioName: 'Madras Talkies', signedIds: ['1'] }),
      },
      auction: {
        currentLot: {
          lotIndex: 1,
          heroineId: '2',
          set: 'Trending South Indian Heroines',
          status: 'open',
          basePriceQuarterCr: 4,
          currentPriceQuarterCr: 4,
          highestBidderUid: null,
          highestBidderStudioName: null,
          bidCount: 0,
          endsAt: 10_000,
        },
        progress: {
          lotOrder: ['1', '2', '3', '4'],
          currentIndex: 1,
          processedCount: 1,
          passedHeroineIds: ['3'],
          reopenedPhase: false,
        },
      },
    };
    expect(getRoomHeroineStatus('1', room)).toBe('SIGNED');
    expect(getRoomHeroineStatus('2', room)).toBe('CURRENTLY BIDDING');
    expect(getRoomHeroineStatus('3', room)).toBe('PASSED');
    expect(getRoomHeroineStatus('4', room)).toBe('AVAILABLE');
  });

  it('builds Activity Centre Auction Results strictly from SIGNED/PASSED lots and validates 500-char room chat', () => {
    const heroineMap = new Map<string, HeroinePublic>([
      [
        '1473119',
        {
          id: '1473119',
          tmdbPersonId: 1473119,
          imdbNameId: 'nm7367695',
          name: 'Sai Pallavi',
          profilePath: '/sai.jpg',
          primaryIndustry: 'Tamil',
          alsoIn: ['Telugu'],
          debutYear: 2015,
          era: 'Rising',
          set: 'Trending South Indian Heroines',
          knownFor: [],
          backdrop: null,
          popularityTier: 3,
          auctionEligible: true,
        },
      ],
      [
        '225312',
        {
          id: '225312',
          tmdbPersonId: 225312,
          imdbNameId: 'nm3606487',
          name: 'Samantha Ruth Prabhu',
          profilePath: '/sam.jpg',
          primaryIndustry: 'Telugu',
          alsoIn: ['Tamil'],
          debutYear: 2010,
          era: 'Rising',
          set: 'Trending South Indian Heroines',
          knownFor: [],
          backdrop: null,
          popularityTier: 3,
          auctionEligible: true,
        },
      ],
    ]);

    const results = buildAuctionResultEntries({
      completedLots: {
        lot_0: {
          lotIndex: 0,
          heroineId: '1473119',
          set: 'Trending South Indian Heroines',
          outcome: 'SIGNED',
          finalPriceQuarterCr: 7,
          winnerUid: 'u1',
          winnerStudioName: 'Madras Talkies',
          bidCount: 4,
          closedAt: 1000,
        },
        lot_1: {
          lotIndex: 1,
          heroineId: '225312',
          set: 'Trending South Indian Heroines',
          outcome: 'PASSED',
          finalPriceQuarterCr: 0,
          winnerUid: null,
          winnerStudioName: null,
          bidCount: 0,
          closedAt: 2000,
        },
      },
      heroineById: heroineMap,
      unitVersion: 2,
    });

    expect(results).toHaveLength(2);
    expect(results[0].outcome).toBe('PASSED');
    expect(results[0].heroineName).toBe('Samantha Ruth Prabhu');
    expect(results[1].outcome).toBe('SIGNED');
    expect(results[1].winnerStudioName).toBe('Madras Talkies');
    expect(results[1].finalPriceQuarterCr).toBe(7);

    expect(validateChatText('   ').valid).toBe(false);
    expect(validateChatText('a'.repeat(501)).valid).toBe(false);
    const ok = validateChatText('  Great signing!  ');
    expect(ok.valid).toBe(true);
    expect(ok.text).toBe('Great signing!');
  });
});
