import { describe, expect, it } from 'vitest';
import {
  HttpError,
  runRoomTransaction,
  type TransactionRefLike,
} from '../../netlify/functions/_shared/firebaseAdmin';
import {
  MULTIPLAYER_LOT_DURATION_MS,
  MULTIPLAYER_STARTING_PURSE_HALF_CR,
  canStartAuction,
  validatePlayerBid,
} from './multiplayerRules';
import type { RoomState } from './multiplayerTypes';

function createColdCacheRef(
  initialState: RoomState | null,
  options?: { simulateColdNull?: boolean; injectConcurrentUpdateOnFirstCommit?: (state: RoomState) => RoomState },
): TransactionRefLike<RoomState> & { getState: () => RoomState | null } {
  let serverState: RoomState | null = initialState
    ? (JSON.parse(JSON.stringify(initialState)) as RoomState)
    : null;

  return {
    getState: () => (serverState ? (JSON.parse(JSON.stringify(serverState)) as RoomState) : null),
    async get() {
      return {
        exists: () => serverState !== null,
        val: () => (serverState ? (JSON.parse(JSON.stringify(serverState)) as RoomState) : null),
      };
    },
    async transaction(update) {
      let currentInput: RoomState | null = options?.simulateColdNull ? null : serverState;
      let attempts = 0;

      while (attempts < 4) {
        attempts += 1;
        const proposed = update(
          currentInput ? (JSON.parse(JSON.stringify(currentInput)) as RoomState) : null,
        );
        if (proposed === undefined) {
          return {
            committed: false,
            snapshot: { val: () => serverState },
          };
        }

        // Simulate concurrent update arriving before commit on attempt 1
        if (attempts === 1 && options?.injectConcurrentUpdateOnFirstCommit && serverState) {
          serverState = options.injectConcurrentUpdateOnFirstCommit(
            JSON.parse(JSON.stringify(serverState)) as RoomState,
          );
          currentInput = serverState;
          continue;
        }

        serverState = JSON.parse(JSON.stringify(proposed)) as RoomState;
        return {
          committed: true,
          snapshot: { val: () => JSON.parse(JSON.stringify(serverState)) as RoomState },
        };
      }

      return { committed: false, snapshot: { val: () => serverState } };
    },
  };
}

function makeWaitingRoom(): RoomState {
  return {
    metadata: {
      roomCode: 'AB12CD',
      hostUid: 'u1',
      status: 'waiting',
      maxPlayers: 5,
      startingPurse: 100,
      minimumHeroines: 15,
      maximumHeroines: 20,
      createdAt: 1000,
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
        signedIds: [],
        locked: false,
        online: true,
        lastSeen: 1000,
      },
      u2: {
        uid: 'u2',
        studioId: 'studio_2',
        playerName: 'Guest',
        studioName: 'Cauvery Pictures',
        role: 'player',
        joinOrder: 1,
        purseHalfCr: MULTIPLAYER_STARTING_PURSE_HALF_CR,
        signedIds: [],
        locked: false,
        online: true,
        lastSeen: 1000,
      },
    },
  };
}

describe('runRoomTransaction — cold-cache & retry safety (all 10 scenarios)', () => {
  it('1, 2, 3 & 9. starts auction with cold null, accepts first bid, outbid by u2, and advances cleanly', async () => {
    const ref = createColdCacheRef(makeWaitingRoom(), { simulateColdNull: true });

    // 1. Start auction
    const startRes = await runRoomTransaction(ref, (current, now) => {
      const check = canStartAuction(current.metadata, current.players, 'u1');
      if (!check.allowed) return { abortReason: check.reason! };
      current.metadata.status = 'active';
      current.metadata.startedAt = now;
      current.auction = {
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
          endsAt: now + MULTIPLAYER_LOT_DURATION_MS,
        },
        bidHistory: {},
        progress: {
          lotOrder: ['h1', 'h2'],
          currentIndex: 0,
          processedCount: 0,
          passedHeroineIds: [],
          reopenedPhase: false,
        },
      };
      return { nextState: current, result: true };
    });
    expect(startRes.committedRoom.metadata.status).toBe('active');
    expect(startRes.committedRoom.auction?.currentLot?.heroineId).toBe('h1');
    expect(startRes.committedRoom.auction?.currentLot?.endsAt).toBeGreaterThan(Date.now() - 1000);

    // 2. First bid succeeds even when Firebase delivers null on callback #1
    const bid1 = await runRoomTransaction(ref, (current, now) => {
      const lot = current.auction!.currentLot!;
      const check = validatePlayerBid({
        roomStatus: current.metadata.status,
        player: current.players.u1,
        lot,
        requestedLotIndex: 0,
        requestedAmountHalfCr: 6,
        remainingBasePricesHalfCr: [2],
        serverNowMs: now,
      });
      if (!check.allowed) return { abortReason: check.reason! };
      lot.currentPriceHalfCr! = check.nextAmountHalfCr;
      lot.highestBidderUid = 'u1';
      lot.highestBidderStudioName = current.players.u1.studioName;
      lot.bidCount += 1;
      lot.endsAt = now + MULTIPLAYER_LOT_DURATION_MS;
      return { nextState: current, result: check.nextAmountHalfCr };
    });
    expect(bid1.result).toBe(6);

    // 3. Second player outbids first (+0.5 Cr -> 7 half-Cr)
    const bid2 = await runRoomTransaction(ref, (current, now) => {
      const lot = current.auction!.currentLot!;
      const check = validatePlayerBid({
        roomStatus: current.metadata.status,
        player: current.players.u2,
        lot,
        requestedLotIndex: 0,
        requestedAmountHalfCr: 7,
        remainingBasePricesHalfCr: [2],
        serverNowMs: now,
      });
      if (!check.allowed) return { abortReason: check.reason! };
      lot.currentPriceHalfCr! = check.nextAmountHalfCr;
      lot.highestBidderUid = 'u2';
      lot.highestBidderStudioName = current.players.u2.studioName;
      lot.bidCount += 1;
      lot.endsAt = now + MULTIPLAYER_LOT_DURATION_MS;
      return { nextState: current, result: check.nextAmountHalfCr };
    });
    expect(bid2.result).toBe(7);
    expect(bid2.committedRoom.auction?.currentLot?.highestBidderUid).toBe('u2');

    // 9. Close lot 0 and advance to lot 1 ('h2')
    await runRoomTransaction(ref, (current) => {
      const lot = current.auction!.currentLot!;
      lot.status = 'closed';
      current.players.u2.purseHalfCr! -= lot.currentPriceHalfCr!;
      current.players.u2.signedIds.push(lot.heroineId);
      return { nextState: current, result: 'SIGNED' };
    });
    const adv = await runRoomTransaction(ref, (current, now) => {
      const progress = current.auction!.progress!;
      progress.currentIndex += 1;
      current.auction!.currentLot = {
        lotIndex: 1,
        heroineId: progress.lotOrder[progress.currentIndex],
        set: 'Trending South Indian Heroines',
        status: 'open',
        basePriceHalfCr: 4,
        currentPriceHalfCr: 4,
        highestBidderUid: null,
        highestBidderStudioName: null,
        bidCount: 0,
        endsAt: now + MULTIPLAYER_LOT_DURATION_MS,
      };
      return { nextState: current, result: 'h2' };
    });
    expect(adv.committedRoom.auction?.currentLot?.heroineId).toBe('h2');
    expect(adv.committedRoom.auction?.currentLot?.lotIndex).toBe(1);
  });

  it('4, 5, 6 & 8. rejects invalid lot index, expired deadline, insufficient purse, and double close', async () => {
    const room = makeWaitingRoom();
    room.metadata.status = 'active';
    room.players.u1.purseHalfCr = 2; // ₹1 Cr left
    room.auction = {
      currentLot: {
        lotIndex: 3,
        heroineId: 'h4',
        set: 'Trending South Indian Heroines',
        status: 'open',
        basePriceHalfCr: 6,
        currentPriceHalfCr: 6,
        highestBidderUid: null,
        highestBidderStudioName: null,
        bidCount: 0,
        endsAt: Date.now() - 500, // expired
      },
      bidHistory: {},
      progress: {
        lotOrder: ['h4'],
        currentIndex: 0,
        processedCount: 0,
        passedHeroineIds: [],
        reopenedPhase: false,
      },
    };
    const ref = createColdCacheRef(room, { simulateColdNull: true });

    // Invalid lot index
    await expect(
      runRoomTransaction(ref, (current) => {
        if (current.auction!.currentLot!.lotIndex !== 2) {
          return { abortReason: 'Lot index mismatch (expected 3, got 2).' };
        }
        return { nextState: current, result: true };
      }),
    ).rejects.toThrow(/Lot index mismatch/);

    // Expired deadline
    await expect(
      runRoomTransaction(ref, (current, now) => {
        const check = validatePlayerBid({
          roomStatus: current.metadata.status,
          player: current.players.u2,
          lot: current.auction!.currentLot,
          requestedLotIndex: 3,
          remainingBasePricesHalfCr: [],
          serverNowMs: now,
        });
        return check.allowed ? { nextState: current, result: true } : { abortReason: check.reason! };
      }),
    ).rejects.toThrow(/deadline/i);

    // Insufficient purse
    await expect(
      runRoomTransaction(ref, (current) => {
        const lot = current.auction!.currentLot!;
        lot.endsAt = Date.now() + 10_000;
        const check = validatePlayerBid({
          roomStatus: current.metadata.status,
          player: current.players.u1,
          lot,
          requestedLotIndex: 3,
          remainingBasePricesHalfCr: [],
          serverNowMs: Date.now(),
        });
        return check.allowed ? { nextState: current, result: true } : { abortReason: check.reason! };
      }),
    ).rejects.toThrow(/Insufficient purse/i);

    // Close once succeeds, closing twice rejects
    await runRoomTransaction(ref, (current) => {
      const lot = current.auction!.currentLot!;
      if (lot.status !== 'open') return { abortReason: 'Lot is already closed.' };
      lot.status = 'closed';
      return { nextState: current, result: 'closed' };
    });
    await expect(
      runRoomTransaction(ref, (current) => {
        const lot = current.auction!.currentLot!;
        if (lot.status !== 'open') return { abortReason: 'Lot is already closed.' };
        lot.status = 'closed';
        return { nextState: current, result: 'closed' };
      }),
    ).rejects.toThrow(/already closed/i);
  });

  it('7 & 10. handles concurrent updates via retry without losing valid state', async () => {
    const room = makeWaitingRoom();
    room.metadata.status = 'active';
    room.auction = {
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
        endsAt: Date.now() + 10_000,
      },
      bidHistory: {},
      progress: {
        lotOrder: ['h1'],
        currentIndex: 0,
        processedCount: 0,
        passedHeroineIds: [],
        reopenedPhase: false,
      },
    };

    const ref = createColdCacheRef(room, {
      simulateColdNull: true,
      injectConcurrentUpdateOnFirstCommit: (server) => {
        // u2 sneaks in the opening bid before u1 commits
        server.auction!.currentLot!.currentPriceHalfCr = 6;
        server.auction!.currentLot!.highestBidderUid = 'u2';
        server.auction!.currentLot!.highestBidderStudioName = 'Cauvery Pictures';
        server.auction!.currentLot!.bidCount = 1;
        return server;
      },
    });

    const out = await runRoomTransaction(ref, (current, now) => {
      const lot = current.auction!.currentLot!;
      const check = validatePlayerBid({
        roomStatus: current.metadata.status,
        player: current.players.u1,
        lot,
        requestedLotIndex: 0,
        remainingBasePricesHalfCr: [],
        serverNowMs: now,
      });
      if (!check.allowed) return { abortReason: check.reason! };
      lot.currentPriceHalfCr! = check.nextAmountHalfCr;
      lot.highestBidderUid = 'u1';
      lot.highestBidderStudioName = 'Madras Talkies';
      lot.bidCount += 1;
      return { nextState: current, result: check.nextAmountHalfCr };
    });

    // Retry saw u2's opening ₹3 Cr (6) and cleanly placed u1 at ₹3.5 Cr (7)
    expect(out.result).toBe(7);
    expect(out.committedRoom.auction?.currentLot?.bidCount).toBe(2);
    expect(out.committedRoom.auction?.currentLot?.highestBidderUid).toBe('u1');
  });

  it('returns 404 when room does not exist', async () => {
    const missingRef = createColdCacheRef(null);
    await expect(
      runRoomTransaction(missingRef, (current) => ({ nextState: current, result: true })),
    ).rejects.toThrow(HttpError);
  });
});
