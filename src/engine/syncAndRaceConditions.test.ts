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
  getLiveBidDeadlineMs,
  validatePlayerBid,
} from './multiplayerRules';
import type { RoomPlayer, RoomState } from './multiplayerTypes';
import {
  getBidPerfTelemetry,
  recordListenerUpdatePerf,
  recordReactRenderPerf,
} from '../firebase/liveBid';
import { acceptMonotonicLiveBid } from '../firebase/roomListeners';

function makeHeroineCatalog() {
  return new Map(
    Array.from({ length: 300 }, (_, i) => [
      `h_${i}`,
      {
        id: `h_${i}`,
        name: `Heroine ${i}`,
        set: 'Trending South Indian Heroines' as const,
        popularityTier: ((i % 3) + 1) as 1 | 2 | 3,
      },
    ]),
  );
}

function makeRoom300(endsAt: number): RoomState {
  const catalog = makeHeroineCatalog();
  const lotOrder = Array.from(catalog.keys());
  const players: Record<string, RoomPlayer> = {};
  for (let i = 1; i <= 5; i++) {
    players[`u${i}`] = {
      uid: `u${i}`,
      studioId: `studio_${i}`,
      playerName: `Player ${i}`,
      studioName: `Studio ${i}`,
      role: i === 1 ? 'host' : 'player',
      joinOrder: i - 1,
      purseHalfCr: MULTIPLAYER_STARTING_PURSE_HALF_CR,
      signedIds: [],
      signedCount: 0,
      locked: false,
      online: true,
      lastSeen: 1_000_000,
    };
  }
  const progress = {
    lotOrder,
    currentIndex: 0,
    processedCount: 0,
    passedHeroineIds: [],
    reopenedPhase: false,
  };
  const rem = computeRemainingBasePricesHalfCr(progress, catalog);
  const liveBid = buildLiveBidForLot({
    heroine: catalog.get('h_0')!,
    lotIndex: 0,
    remainingBasePricesHalfCr: rem,
    serverNowMs: endsAt - 10_000,
  });

  return {
    metadata: {
      roomCode: 'RACE01',
      hostUid: 'u1',
      status: 'active',
      maxPlayers: 5,
      startingPurse: 100,
      minimumHeroines: 15,
      maximumHeroines: 20,
      createdAt: 990_000,
      startedAt: endsAt - 10_000,
      slotUids: { '0': 'u1', '1': 'u2', '2': 'u3', '3': 'u4', '4': 'u5' },
    },
    players,
    liveBid,
    auction: {
      currentLot: {
        lotIndex: 0,
        heroineId: 'h_0',
        set: 'Trending South Indian Heroines',
        status: 'open',
        basePriceHalfCr: liveBid.bidState.basePriceHalfCr,
        currentPriceHalfCr: liveBid.bidState.currentPriceHalfCr,
        highestBidderUid: null,
        highestBidderStudioName: null,
        bidCount: 0,
        endsAt,
        passedUids: [],
      },
      bidHistory: {},
      completedLots: {},
      activity: {},
      progress,
    },
  };
}

describe('Listener optimization, payload savings & race conditions (Task 1–4)', () => {
  it('reduces per-bid Firebase payload dramatically via dedicated liveBid listener', () => {
    const fullRoom = makeRoom300(1_010_000);
    const fullRoomBytes = JSON.stringify(fullRoom).length;
    const liveBidBytes = JSON.stringify(fullRoom.liveBid).length;

    console.info(
      JSON.stringify({
        payloadComparison: 'subscribeToRoom_full_vs_liveBid_only',
        fullRoomBytes,
        liveBidBytes,
        reductionPercent: Math.round(((fullRoomBytes - liveBidBytes) / fullRoomBytes) * 1000) / 10,
      }),
    );

    expect(liveBidBytes).toBeLessThan(600);
    expect(fullRoomBytes).toBeGreaterThan(4000);
    expect(liveBidBytes).toBeLessThan(fullRoomBytes / 8);
  });

  it('Task 3.1 & 3.2: bid immediately before expiry vs simultaneous server closing leaves one authoritative winner', () => {
    const endsAt = 1_010_000;
    const room = makeRoom300(endsAt);

    // Bid 1ms before deadline (valid): succeeds in liveBid
    const checkBefore = validatePlayerBid({
      roomStatus: 'active',
      player: room.players.u1,
      lot: room.auction!.currentLot,
      requestedLotIndex: 0,
      remainingBasePricesHalfCr: [2, 2],
      serverNowMs: endsAt - 1,
    });
    expect(checkBefore.allowed).toBe(true);

    // Bid arrives concurrently AFTER server closed the lot
    room.liveBid!.bidState.highestBidderUid = 'u1';
    room.liveBid!.bidState.highestBidderStudioName = 'Studio 1';
    room.liveBid!.bidState.currentPriceHalfCr = checkBefore.nextAmountHalfCr;
    room.liveBid!.bidState.bidCount = 1;
    room.liveBid!.bidState.lastBidAt = endsAt - 1;

    const closeRes = applyCloseLotTransition(room, {
      uid: 'u1',
      requestedLotIndex: 0,
      heroineName: 'Heroine 0',
      serverNowMs: getLiveBidDeadlineMs(room.liveBid!) + 50,
    });
    expect('nextState' in closeRes).toBe(true);
    if (!('nextState' in closeRes)) return;

    // Late concurrent bid attempting against now-closed lot is rejected
    const checkAfterClose = validatePlayerBid({
      roomStatus: 'active',
      player: closeRes.nextState.players.u2,
      lot: closeRes.nextState.auction!.currentLot,
      requestedLotIndex: 0,
      remainingBasePricesHalfCr: [2, 2],
      serverNowMs: getLiveBidDeadlineMs(room.liveBid!) + 60,
    });
    expect(checkAfterClose.allowed).toBe(false);
    expect(closeRes.nextState.players.u1.signedIds).toEqual(['h_0']);
    expect(closeRes.nextState.players.u2.signedIds).toEqual([]);
  });

  it('Task 3.3: PASS consensus reached concurrently with a new lead bid does NOT close prematurely', () => {
    const endsAt = 1_010_000;
    const room = makeRoom300(endsAt);

    // u1 was leading; u2, u3, u4, u5 all passed -> previously consensus = 4/4!
    // BUT concurrently, u2 did NOT pass — wait: u1 is leading, u2..u4 passed, u5 outbids u1 before passing!
    room.liveBid!.passes = { u2: true, u3: true, u4: true };
    // u5 takes the lead at bidCount=2 BEFORE u5 passed; now eligible competitors are u1, u2, u3, u4 (u1 has NOT passed!)
    room.liveBid!.bidState.highestBidderUid = 'u5';
    room.liveBid!.bidState.highestBidderStudioName = 'Studio 5';
    room.liveBid!.bidState.currentPriceHalfCr = 4;
    room.liveBid!.bidState.bidCount = 2;
    room.liveBid!.bidState.lastBidAt = 1_005_000;

    // Server close-lot invoked early while u1 still hasn't passed -> MUST reject because u1 is now a competitor!
    const earlyClose = applyCloseLotTransition(room, {
      uid: 'u2',
      requestedLotIndex: 0,
      heroineName: 'Heroine 0',
      serverNowMs: 1_006_000,
    });
    expect('abortReason' in earlyClose).toBe(true);
    if ('abortReason' in earlyClose) {
      expect(earlyClose.abortReason).toMatch(/not expired/i);
    }

    // Once u1 also passes -> consensus becomes 4/4 (u1..u4 passed, u5 leads) -> close settles u5!
    room.liveBid!.passes!.u1 = true;
    const validClose = applyCloseLotTransition(room, {
      uid: 'u1',
      requestedLotIndex: 0,
      heroineName: 'Heroine 0',
      serverNowMs: 1_006_100,
    });
    expect('nextState' in validClose).toBe(true);
    if (!('nextState' in validClose)) return;
    expect(validClose.result.winnerName).toBe('Studio 5');
    expect(validClose.nextState.players.u5.signedIds).toEqual(['h_0']);
  });

  it('Task 3.4: two close-lot invocations never deduct purse twice', () => {
    const endsAt = 1_010_000;
    const room = makeRoom300(endsAt);
    room.liveBid!.bidState.highestBidderUid = 'u3';
    room.liveBid!.bidState.highestBidderStudioName = 'Studio 3';
    room.liveBid!.bidState.currentPriceHalfCr = 6;
    room.liveBid!.bidState.bidCount = 2;
    room.liveBid!.bidState.lastBidAt = 1_004_000;

    const first = applyCloseLotTransition(room, {
      uid: 'u1',
      requestedLotIndex: 0,
      serverNowMs: 1_015_000,
    });
    if (!('nextState' in first)) throw new Error('expected first close');
    expect(first.result.alreadyClosed).toBe(false);

    const second = applyCloseLotTransition(first.nextState, {
      uid: 'u2',
      requestedLotIndex: 0,
      serverNowMs: 1_015_200,
    });
    if (!('nextState' in second)) throw new Error('expected idempotent second close');
    expect(second.result.alreadyClosed).toBe(true);
    expect(second.nextState.players.u3.purseHalfCr).toBe(MULTIPLAYER_STARTING_PURSE_HALF_CR - 6);
    expect(second.nextState.players.u3.signedIds).toEqual(['h_0']);
  });

  it('Task 3.5 & 3.6: subscribeToLiveBid ignores stale lower lotIndex or lower bidCount snapshots & handles reconnect', () => {
    const catalog = makeHeroineCatalog();
    const room = makeRoom300(1_010_000);
    const lot0Snapshot = structuredClone(room.liveBid!);
    const guard = { latestLotIndex: -1, highestBidCountForLot: -1 };

    // Lot 0, bidCount 0 -> accepted
    expect(acceptMonotonicLiveBid(guard, lot0Snapshot)).toBe(true);
    // Lot 0, bidCount 2 -> accepted
    expect(acceptMonotonicLiveBid(guard, { ...lot0Snapshot, bidState: { ...lot0Snapshot.bidState, bidCount: 2 } })).toBe(true);
    // Stale Lot 0, bidCount 1 arriving out of order -> rejected
    expect(acceptMonotonicLiveBid(guard, { ...lot0Snapshot, bidState: { ...lot0Snapshot.bidState, bidCount: 1 } })).toBe(false);

    // Advance cleanly to Lot 1
    const closed = applyCloseLotTransition(room, { uid: 'u1', requestedLotIndex: 0, serverNowMs: 1_010_500 });
    if (!('nextState' in closed)) throw new Error('close failed');
    const advanced = applyAdvanceLotTransition(closed.nextState, {
      uid: 'u1',
      fromLotIndex: 0,
      heroineById: catalog,
      serverNowMs: 1_010_500 + MULTIPLAYER_LOT_ADVANCE_DELAY_MS,
    });
    if (!('nextState' in advanced)) throw new Error('advance failed');

    // Lot 1 opens with bidCount 0 -> accepted, advances guard to lot 1
    expect(acceptMonotonicLiveBid(guard, advanced.nextState.liveBid!)).toBe(true);
    // Delayed stale snapshot from Lot 0 arriving after Lot 1 opened -> rejected
    expect(acceptMonotonicLiveBid(guard, { ...lot0Snapshot, bidState: { ...lot0Snapshot.bidState, bidCount: 5 } })).toBe(false);
    // Reconnect / fresh Lot 1 bidCount 1 -> accepted
    expect(
      acceptMonotonicLiveBid(guard, {
        ...advanced.nextState.liveBid!,
        bidState: { ...advanced.nextState.liveBid!.bidState, bidCount: 1 },
      }),
    ).toBe(true);
  });

  it('Task 4: correlates listener arrival and React render telemetry cleanly', () => {
    const t0 = performance.now();
    const listenerEntry = recordListenerUpdatePerf({
      lotIndex: 2,
      bidCount: 4,
      receivedAtPerfMs: t0,
      serverLastBidAt: Date.now() - 15,
      serverTimeOffsetMs: 0,
      payloadBytes: 412,
    });
    const renderEntry = recordReactRenderPerf({
      lotIndex: 2,
      bidCount: 4,
      listenerReceivedPerfMs: t0,
    });

    expect(listenerEntry.correlationKey).toBe('lot_2_b_4');
    expect(listenerEntry.payloadBytes).toBe(412);
    expect(renderEntry?.reactUpdateMs).toBeGreaterThanOrEqual(0);
    expect(getBidPerfTelemetry().some((e) => e.correlationKey === 'lot_2_b_4')).toBe(true);
  });
});
