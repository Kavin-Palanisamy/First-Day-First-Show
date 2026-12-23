import { describe, expect, it } from 'vitest';
import {
  runRoomTransaction,
  type TransactionRefLike,
} from '../../netlify/functions/_shared/firebaseAdmin';
import type { HeroinePublic } from './heroineTypes';
import { applyAdvanceLotTransition, applyCloseLotTransition } from './lotTransitions';
import {
  MULTIPLAYER_LOT_ADVANCE_DELAY_MS,
  MULTIPLAYER_LOT_DURATION_MS,
  MULTIPLAYER_STARTING_PURSE_HALF_CR,
  validatePlayerBid,
} from './multiplayerRules';
import type { RoomState } from './multiplayerTypes';

const TEST_HEROINES: Pick<HeroinePublic, 'id' | 'set' | 'popularityTier'>[] = [
  { id: 'h1', set: 'Trending South Indian Heroines', popularityTier: 3 },
  { id: 'h2', set: 'Trending South Indian Heroines', popularityTier: 2 },
  { id: 'h3', set: 'Golden Era Stars', popularityTier: 1 },
];

const HEROINE_BY_ID = new Map(TEST_HEROINES.map((h) => [h.id, h]));

function makeFakeRef(
  initial: RoomState,
  onFirstCommit?: (state: RoomState) => RoomState,
): TransactionRefLike<RoomState> & { read: () => RoomState } {
  let state = JSON.parse(JSON.stringify(initial)) as RoomState;
  let injected = false;
  return {
    read: () => JSON.parse(JSON.stringify(state)) as RoomState,
    async get() {
      return {
        exists: () => true,
        val: () => JSON.parse(JSON.stringify(state)) as RoomState,
      };
    },
    async transaction(update) {
      let input: RoomState | null = null; // simulate cold serverless null on first call
      for (let attempt = 0; attempt < 4; attempt++) {
        const next = update(input ? (JSON.parse(JSON.stringify(input)) as RoomState) : null);
        if (next === undefined) {
          return { committed: false, snapshot: { val: () => state } };
        }
        if (onFirstCommit && !injected) {
          injected = true;
          state = onFirstCommit(JSON.parse(JSON.stringify(state)) as RoomState);
          input = state;
          continue;
        }
        state = JSON.parse(JSON.stringify(next)) as RoomState;
        return {
          committed: true,
          snapshot: { val: () => JSON.parse(JSON.stringify(state)) as RoomState },
        };
      }
      return { committed: false, snapshot: { val: () => state } };
    },
  };
}

function makeActiveRoom(options?: {
  lotOrder?: string[];
  endsAt?: number;
  hostOnline?: boolean;
  u1Signed?: string[];
  u2Signed?: string[];
}): RoomState {
  const now = 1_000_000;
  return {
    metadata: {
      roomCode: 'TEST23',
      hostUid: 'u1',
      status: 'active',
      maxPlayers: 5,
      startingPurse: 100,
      minimumHeroines: 15,
      maximumHeroines: 20,
      createdAt: now - 10_000,
      startedAt: now - 5_000,
    },
    players: {
      u1: {
        uid: 'u1',
        studioId: 'studio_1',
        playerName: 'Host',
        studioName: 'Madras Talkies',
        role: 'host',
        joinOrder: 0,
        purseHalfCr: MULTIPLAYER_STARTING_PURSE_HALF_CR,
        signedIds: options?.u1Signed ?? [],
        locked: false,
        online: options?.hostOnline ?? true,
        lastSeen: now,
      },
      u2: {
        uid: 'u2',
        studioId: 'studio_2',
        playerName: 'Guest',
        studioName: 'Cauvery Pictures',
        role: 'player',
        joinOrder: 1,
        purseHalfCr: MULTIPLAYER_STARTING_PURSE_HALF_CR,
        signedIds: options?.u2Signed ?? [],
        locked: false,
        online: true,
        lastSeen: now,
      },
    },
    auction: {
      currentLot: {
        lotIndex: 0,
        heroineId: (options?.lotOrder ?? ['h1', 'h2'])[0],
        set: 'Trending South Indian Heroines',
        status: 'open',
        basePriceHalfCr: 6,
        currentPriceHalfCr: 6,
        highestBidderUid: null,
        highestBidderStudioName: null,
        bidCount: 0,
        endsAt: options?.endsAt ?? now + MULTIPLAYER_LOT_DURATION_MS,
      },
      bidHistory: {},
      completedLots: {},
      progress: {
        lotOrder: options?.lotOrder ?? ['h1', 'h2'],
        currentIndex: 0,
        processedCount: 0,
        passedHeroineIds: [],
        reopenedPhase: false,
      },
    },
  };
}

describe('lotTransitions — complete multiplayer auction lifecycle (12 scenarios)', () => {
  it('1 & 2. first heroine signs successfully and second heroine starts automatically after reveal delay', () => {
    const room = makeActiveRoom({ lotOrder: ['h1', 'h2'], endsAt: 1_010_000 });
    room.auction!.currentLot!.highestBidderUid = 'u1';
    room.auction!.currentLot!.highestBidderStudioName = 'Madras Talkies';
    room.auction!.currentLot!.currentPriceHalfCr = 7;
    room.auction!.currentLot!.bidCount = 2;

    const closeRes = applyCloseLotTransition(room, {
      uid: 'u1',
      requestedLotIndex: 0,
      serverNowMs: 1_010_100,
    });
    expect('nextState' in closeRes).toBe(true);
    if (!('nextState' in closeRes)) return;

    expect(closeRes.result.outcome).toBe('SIGNED');
    expect(closeRes.result.winnerName).toBe('Madras Talkies');
    expect(closeRes.result.alreadyClosed).toBe(false);
    expect(closeRes.nextState.players.u1.purseHalfCr).toBe(MULTIPLAYER_STARTING_PURSE_HALF_CR - 7);
    expect(closeRes.nextState.players.u1.signedIds).toEqual(['h1']);
    expect(closeRes.nextState.auction!.completedLots!['lot_0'].outcome).toBe('SIGNED');

    // Too early to auto-advance before reveal delay
    const earlyAdv = applyAdvanceLotTransition(closeRes.nextState, {
      uid: 'u1',
      fromLotIndex: 0,
      heroineById: HEROINE_BY_ID,
      serverNowMs: 1_010_100 + 200,
    });
    expect('abortReason' in earlyAdv).toBe(true);

    // After reveal delay, second heroine starts automatically
    const advRes = applyAdvanceLotTransition(closeRes.nextState, {
      uid: 'u1',
      fromLotIndex: 0,
      heroineById: HEROINE_BY_ID,
      serverNowMs: 1_010_100 + MULTIPLAYER_LOT_ADVANCE_DELAY_MS,
    });
    expect('nextState' in advRes).toBe(true);
    if (!('nextState' in advRes)) return;

    expect(advRes.result.exhausted).toBe(false);
    expect(advRes.result.lotIndex).toBe(1);
    expect(advRes.result.heroineId).toBe('h2');
    expect(advRes.nextState.auction!.currentLot!.status).toBe('open');
    expect(advRes.nextState.auction!.currentLot!.highestBidderUid).toBeNull();
  });

  it('3. heroine receives no bids — marks PASSED and queues for reopen', () => {
    const room = makeActiveRoom({ lotOrder: ['h1', 'h2'], endsAt: 1_010_000 });
    const closeRes = applyCloseLotTransition(room, {
      uid: 'u1',
      requestedLotIndex: 0,
      serverNowMs: 1_010_050,
    });
    expect('nextState' in closeRes).toBe(true);
    if (!('nextState' in closeRes)) return;

    expect(closeRes.result.outcome).toBe('PASSED');
    expect(closeRes.nextState.players.u1.purseHalfCr).toBe(MULTIPLAYER_STARTING_PURSE_HALF_CR);
    expect(closeRes.nextState.auction!.progress!.passedHeroineIds).toEqual(['h1']);
    expect(closeRes.nextState.auction!.completedLots!['lot_0'].outcome).toBe('PASSED');
  });

  it('4. two players bid simultaneously — atomic retry serializes both bids cleanly', async () => {
    const ref = makeFakeRef(makeActiveRoom({ endsAt: Date.now() + 10_000 }), (server) => {
      server.auction!.currentLot!.highestBidderUid = 'u2';
      server.auction!.currentLot!.highestBidderStudioName = 'Cauvery Pictures';
      server.auction!.currentLot!.currentPriceHalfCr = 6;
      server.auction!.currentLot!.bidCount = 1;
      return server;
    });

    const out = await runRoomTransaction(ref, (current, now) => {
      const lot = current.auction!.currentLot!;
      const check = validatePlayerBid({
        roomStatus: current.metadata.status,
        player: current.players.u1,
        lot,
        requestedLotIndex: 0,
        remainingBasePricesHalfCr: [2],
        serverNowMs: now,
      });
      if (!check.allowed) return { abortReason: check.reason! };
      lot.currentPriceHalfCr! = check.nextAmountHalfCr;
      lot.highestBidderUid = 'u1';
      lot.highestBidderStudioName = current.players.u1.studioName;
      lot.bidCount += 1;
      return { nextState: current, result: check.nextAmountHalfCr };
    });

    expect(out.result).toBe(7); // ₹3.5 Cr after u2's ₹3 Cr
    expect(out.committedRoom.auction!.currentLot!.bidCount).toBe(2);
    expect(out.committedRoom.auction!.currentLot!.highestBidderUid).toBe('u1');
  });

  it('5. two close-lot requests arrive together — idempotent, charged and recorded exactly once', async () => {
    const room = makeActiveRoom({ endsAt: Date.now() - 500 });
    room.auction!.currentLot!.highestBidderUid = 'u2';
    room.auction!.currentLot!.highestBidderStudioName = 'Cauvery Pictures';
    room.auction!.currentLot!.currentPriceHalfCr = 6;
    room.auction!.currentLot!.bidCount = 1;
    const ref = makeFakeRef(room);

    const [r1, r2] = await Promise.all([
      runRoomTransaction(ref, (curr, now) =>
        applyCloseLotTransition(curr, { uid: 'u1', requestedLotIndex: 0, serverNowMs: now }),
      ),
      runRoomTransaction(ref, (curr, now) =>
        applyCloseLotTransition(curr, { uid: 'u2', requestedLotIndex: 0, serverNowMs: now }),
      ),
    ]);

    const outcomes = [r1.result.alreadyClosed, r2.result.alreadyClosed].sort();
    expect(outcomes).toEqual([false, true]);
    const final = ref.read();
    expect(final.players.u2.purseHalfCr).toBe(MULTIPLAYER_STARTING_PURSE_HALF_CR - 6);
    expect(final.players.u2.signedIds).toEqual(['h1']);
    expect(final.auction!.progress!.processedCount).toBe(1);
    expect(Object.keys(final.auction!.completedLots!)).toEqual(['lot_0']);
  });

  it('6. two advance-lot requests arrive together — second is idempotent and never skips a heroine', async () => {
    const room = makeActiveRoom({ lotOrder: ['h1', 'h2', 'h3'], endsAt: Date.now() - 5_000 });
    const closed = applyCloseLotTransition(room, {
      uid: 'u1',
      requestedLotIndex: 0,
      serverNowMs: Date.now() - MULTIPLAYER_LOT_ADVANCE_DELAY_MS - 500,
    });
    if (!('nextState' in closed)) throw new Error('expected close success');
    const ref = makeFakeRef(closed.nextState);

    const [a1, a2] = await Promise.all([
      runRoomTransaction(ref, (curr, now) =>
        applyAdvanceLotTransition(curr, {
          uid: 'u1',
          fromLotIndex: 0,
          heroineById: HEROINE_BY_ID,
          serverNowMs: now,
        }),
      ),
      runRoomTransaction(ref, (curr, now) =>
        applyAdvanceLotTransition(curr, {
          uid: 'u2',
          fromLotIndex: 0,
          heroineById: HEROINE_BY_ID,
          serverNowMs: now,
        }),
      ),
    ]);

    const flags = [a1.result.alreadyAdvanced, a2.result.alreadyAdvanced].sort();
    expect(flags).toEqual([false, true]);
    expect(ref.read().auction!.currentLot!.lotIndex).toBe(1);
    expect(ref.read().auction!.currentLot!.heroineId).toBe('h2'); // h2 was NOT skipped!
  });

  it('7, 8 & 10. stale retry after disconnect/timeout returns idempotent success; refresh sees persisted closed state', () => {
    const room = makeActiveRoom({ lotOrder: ['h1', 'h2'], endsAt: 1_010_000 });
    const c0 = applyCloseLotTransition(room, { uid: 'u1', requestedLotIndex: 0, serverNowMs: 1_010_100 });
    if (!('nextState' in c0)) throw new Error('close failed');

    // Simulate browser refresh reading persisted state
    const refreshedSnapshot = JSON.parse(JSON.stringify(c0.nextState)) as RoomState;
    expect(refreshedSnapshot.auction!.currentLot!.status).toBe('closed');
    expect(refreshedSnapshot.auction!.currentLot!.closedAt).toBe(1_010_100);

    // Advance to lot 1
    const a1 = applyAdvanceLotTransition(refreshedSnapshot, {
      uid: 'u2',
      fromLotIndex: 0,
      heroineById: HEROINE_BY_ID,
      serverNowMs: 1_010_100 + MULTIPLAYER_LOT_ADVANCE_DELAY_MS,
    });
    if (!('nextState' in a1)) throw new Error('advance failed');

    // Delayed timeout retry for closing lot 0 arrives while lot 1 is already active
    const staleCloseRetry = applyCloseLotTransition(a1.nextState, {
      uid: 'u1',
      requestedLotIndex: 0,
      serverNowMs: 1_015_000,
    });
    expect('nextState' in staleCloseRetry).toBe(true);
    if (!('nextState' in staleCloseRetry)) return;
    expect(staleCloseRetry.result.alreadyClosed).toBe(true);
    // Lot 1 must remain untouched and open
    expect(staleCloseRetry.nextState.auction!.currentLot!.lotIndex).toBe(1);
    expect(staleCloseRetry.nextState.auction!.currentLot!.status).toBe('open');
  });

  it('9. host disconnects during auction — non-host player closes expired lot and advances seamlessly', () => {
    const room = makeActiveRoom({ lotOrder: ['h1', 'h2'], endsAt: 1_010_000, hostOnline: false });
    const c0 = applyCloseLotTransition(room, {
      uid: 'u2', // non-host failover
      requestedLotIndex: 0,
      serverNowMs: 1_010_200,
    });
    expect('nextState' in c0).toBe(true);
    if (!('nextState' in c0)) return;

    const a1 = applyAdvanceLotTransition(c0.nextState, {
      uid: 'u2', // non-host failover
      fromLotIndex: 0,
      heroineById: HEROINE_BY_ID,
      serverNowMs: 1_010_200 + MULTIPLAYER_LOT_ADVANCE_DELAY_MS,
    });
    expect('nextState' in a1).toBe(true);
    if (!('nextState' in a1)) return;
    expect(a1.nextState.auction!.currentLot!.heroineId).toBe('h2');
  });

  it('11 & 12. final heroine completes cleanly and completedLots contains every lot exactly once', () => {
    const full15 = Array.from({ length: 15 }, (_, i) => `s${i}`);
    const room = makeActiveRoom({
      lotOrder: ['h1', 'h2'],
      endsAt: 1_010_000,
      u1Signed: full15,
      u2Signed: full15,
    });

    // Close lot 0 (h1)
    const c0 = applyCloseLotTransition(room, { uid: 'u1', requestedLotIndex: 0, serverNowMs: 1_010_100 });
    if (!('nextState' in c0)) throw new Error('close 0 failed');
    const a1 = applyAdvanceLotTransition(c0.nextState, {
      uid: 'u1',
      fromLotIndex: 0,
      heroineById: HEROINE_BY_ID,
      serverNowMs: 1_010_100 + MULTIPLAYER_LOT_ADVANCE_DELAY_MS,
    });
    if (!('nextState' in a1)) throw new Error('advance 1 failed');

    // Close final lot 1 (h2)
    const c1 = applyCloseLotTransition(a1.nextState, {
      uid: 'u1',
      requestedLotIndex: 1,
      serverNowMs: a1.nextState.auction!.currentLot!.endsAt + 100,
    });
    if (!('nextState' in c1)) throw new Error('close 1 failed');

    // Advancing past final lot returns exhausted: true (both players already have 15)
    const done = applyAdvanceLotTransition(c1.nextState, {
      uid: 'u1',
      fromLotIndex: 1,
      heroineById: HEROINE_BY_ID,
      serverNowMs: c1.result.closedAt + MULTIPLAYER_LOT_ADVANCE_DELAY_MS,
    });
    expect('nextState' in done).toBe(true);
    if (!('nextState' in done)) return;

    expect(done.result.exhausted).toBe(true);
    expect(Object.keys(done.nextState.auction!.completedLots!)).toEqual(['lot_0', 'lot_1']);
    expect(done.nextState.auction!.progress!.processedCount).toBe(2);
  });
});
