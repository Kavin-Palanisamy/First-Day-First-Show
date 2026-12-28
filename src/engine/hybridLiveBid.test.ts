import { describe, expect, it } from 'vitest';
import {
  applyAdvanceLotTransition,
  applyCloseLotTransition,
  buildLiveBidForLot,
  computeRemainingBasePricesHalfCr,
} from './lotTransitions';
import {
  MULTIPLAYER_LOT_ADVANCE_DELAY_MS,
  MULTIPLAYER_STARTING_PURSE_HALF_CR,
  computeDynamicReserveHalfCr,
  computeMinReserveTable,
  getLiveBidDeadlineMs,
} from './multiplayerRules';
import type { RoomPlayer, RoomState } from './multiplayerTypes';

describe('Hybrid liveBid state, dynamic reserve table & server settlement', () => {
  it('precomputed minReserveByNeed matches computeDynamicReserveHalfCr for every squad count 0..20', () => {
    const pools = [
      [2, 4, 6, 2, 4, 6, 2, 2, 4, 6, 2, 4, 2, 6, 4, 2],
      [6, 6, 4, 4, 6], // fewer than 14 remaining lots -> fallback ₹1 Cr (2 half-Cr)
      [],
    ];

    for (const pool of pools) {
      const table = computeMinReserveTable(pool);
      expect(Object.keys(table).sort((a, b) => Number(a) - Number(b))).toEqual(
        Array.from({ length: 15 }, (_, i) => String(i)),
      );

      for (let signedCount = 0; signedCount <= 20; signedCount++) {
        const expected = computeDynamicReserveHalfCr(signedCount, pool);
        const need = Math.max(0, 14 - signedCount);
        expect(table[String(need)]).toBe(expected);
      }
    }
  });

  it('settles direct liveBid winner & passes atomically in close-lot and resets liveBid on advance-lot', () => {
    const catalog = new Map([
      ['h1', { id: 'h1', name: 'Heroine One', set: 'Trending South Indian Heroines' as const, popularityTier: 3 as const }],
      ['h2', { id: 'h2', name: 'Heroine Two', set: 'Golden Era Stars' as const, popularityTier: 2 as const }],
      ['h3', { id: 'h3', name: 'Heroine Three', set: 'Rising South Stars' as const, popularityTier: 1 as const }],
    ]);

    const players: Record<string, RoomPlayer> = {
      u1: {
        uid: 'u1',
        studioId: 'studio_1',
        playerName: 'Host',
        studioName: 'Madras Talkies',
        role: 'host',
        joinOrder: 0,
        purseHalfCr: MULTIPLAYER_STARTING_PURSE_HALF_CR,
        signedIds: [],
        signedCount: 0,
        locked: false,
        online: true,
        lastSeen: 1_000_000,
      },
      u2: {
        uid: 'u2',
        studioId: 'studio_2',
        playerName: 'Player 2',
        studioName: 'Cauvery Pictures',
        role: 'player',
        joinOrder: 1,
        purseHalfCr: MULTIPLAYER_STARTING_PURSE_HALF_CR,
        signedIds: [],
        signedCount: 0,
        locked: false,
        online: true,
        lastSeen: 1_000_000,
      },
    };

    const progress = {
      lotOrder: ['h1', 'h2', 'h3'],
      currentIndex: 0,
      processedCount: 0,
      passedHeroineIds: [],
      reopenedPhase: false,
    };
    const rem0 = computeRemainingBasePricesHalfCr(progress, catalog);
    const liveBid0 = buildLiveBidForLot({
      heroine: catalog.get('h1')!,
      lotIndex: 0,
      remainingBasePricesHalfCr: rem0,
      serverNowMs: 1_000_000,
    });

    const room: RoomState = {
      metadata: {
        roomCode: 'HYB001',
        hostUid: 'u1',
        status: 'active',
        maxPlayers: 5,
        startingPurse: 100,
        minimumHeroines: 15,
        maximumHeroines: 20,
        createdAt: 990_000,
        startedAt: 1_000_000,
        slotUids: { '0': 'u1', '1': 'u2' },
      },
      players,
      liveBid: {
        bidState: {
          ...liveBid0.bidState,
          currentPriceHalfCr: 8,
          highestBidderUid: 'u2',
          highestBidderStudioName: 'Cauvery Pictures',
          bidCount: 3,
          lastBidAt: 1_005_000,
        },
        passes: { u1: true }, // competitor passed directly in RTDB
      },
      auction: {
        currentLot: {
          lotIndex: 0,
          heroineId: 'h1',
          set: 'Trending South Indian Heroines',
          status: 'open',
          basePriceHalfCr: 6,
          currentPriceHalfCr: 6,
          highestBidderUid: null,
          highestBidderStudioName: null,
          bidCount: 0,
          endsAt: 1_010_000,
          passedUids: [],
        },
        bidHistory: {},
        completedLots: {},
        activity: {},
        progress,
      },
    };

    expect(getLiveBidDeadlineMs(room.liveBid!)).toBe(1_015_000);

    // Close before timer expires succeeds because competitor u1 passed via liveBid.passes
    const closed = applyCloseLotTransition(room, {
      uid: 'u1',
      requestedLotIndex: 0,
      heroineName: 'Heroine One',
      serverNowMs: 1_006_000,
    });
    expect('nextState' in closed).toBe(true);
    if (!('nextState' in closed)) return;

    expect(closed.result.outcome).toBe('SIGNED');
    expect(closed.result.winnerName).toBe('Cauvery Pictures');
    expect(closed.nextState.liveBid!.bidState.status).toBe('closed');
    expect(closed.nextState.players.u2.purseHalfCr).toBe(MULTIPLAYER_STARTING_PURSE_HALF_CR - 8);
    expect(closed.nextState.players.u2.signedIds).toEqual(['h1']);
    expect(closed.nextState.players.u2.signedCount).toBe(1);

    // Advance lot resets liveBid cleanly with fresh passes and recalculated minReserveByNeed
    const advanced = applyAdvanceLotTransition(closed.nextState, {
      uid: 'u1',
      fromLotIndex: 0,
      heroineById: catalog,
      serverNowMs: 1_006_000 + MULTIPLAYER_LOT_ADVANCE_DELAY_MS,
    });
    expect('nextState' in advanced).toBe(true);
    if (!('nextState' in advanced)) return;

    const nextLive = advanced.nextState.liveBid!;
    expect(nextLive.bidState.lotIndex).toBe(1);
    expect(nextLive.bidState.heroineId).toBe('h2');
    expect(nextLive.bidState.status).toBe('open');
    expect(nextLive.bidState.bidCount).toBe(0);
    expect(nextLive.bidState.highestBidderUid).toBe('');
    expect(nextLive.bidState.lastBidAt).toBe(0);
    expect(nextLive.passes).toBeUndefined();
    expect(nextLive.bidState.minReserveByNeed!['1']).toBe(2); // h3 is tier 1 (2 half-Cr)
  });
});
