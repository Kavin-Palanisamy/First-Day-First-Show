import { describe, expect, it } from 'vitest';
import {
  runRoomTransaction,
  type TransactionRefLike,
} from '../../netlify/functions/_shared/firebaseAdmin';
import type { HeroinePublic } from './heroineTypes';
import {
  MAX_ACTIVITY_EVENTS,
  appendActivityEvent,
  applyAdvanceLotTransition,
  applyPassLotTransition,
} from './lotTransitions';
import {
  MULTIPLAYER_LOT_ADVANCE_DELAY_MS,
  MULTIPLAYER_LOT_DURATION_MS,
  MULTIPLAYER_STARTING_PURSE_HALF_CR,
  getPassConsensus,
  validatePlayerBid,
} from './multiplayerRules';
import type { RoomPlayer, RoomState } from './multiplayerTypes';

const TEST_HEROINES: (Pick<HeroinePublic, 'id' | 'set' | 'popularityTier'> & { name: string })[] = [
  { id: 'h1', name: 'Heroine One', set: 'Trending South Indian Heroines', popularityTier: 3 },
  { id: 'h2', name: 'Heroine Two', set: 'Golden Era Stars', popularityTier: 2 },
];
const HEROINE_MAP = new Map(TEST_HEROINES.map((h) => [h.id, h]));

function makeFivePlayerRoom(endsAt = 1_010_000): RoomState {
  const players: Record<string, RoomPlayer> = {};
  for (let i = 1; i <= 5; i++) {
    const uid = `u${i}`;
    players[uid] = {
      uid,
      studioId: `studio_${i}`,
      playerName: `Player ${i}`,
      studioName: `Studio ${i}`,
      role: i === 1 ? 'host' : 'player',
      joinOrder: i - 1,
      purseHalfCr: MULTIPLAYER_STARTING_PURSE_HALF_CR,
      signedIds: [],
      locked: false,
      online: true,
      lastSeen: 1_000_000,
    };
  }
  return {
    metadata: {
      roomCode: 'PASS05',
      hostUid: 'u1',
      status: 'active',
      maxPlayers: 5,
      startingPurse: 100,
      minimumHeroines: 15,
      maximumHeroines: 20,
      createdAt: 990_000,
      startedAt: 1_000_000,
    },
    players,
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
        endsAt,
        passedUids: [],
      },
      bidHistory: {},
      completedLots: {},
      activity: {},
      progress: {
        lotOrder: ['h1', 'h2'],
        currentIndex: 0,
        processedCount: 0,
        passedHeroineIds: [],
        reopenedPhase: false,
      },
    },
  };
}

function makeInstrumentedRef(
  initial: RoomState,
  options?: { returnNullOnFirstTxCall?: boolean },
): TransactionRefLike<RoomState> & { getCalls: () => number; read: () => RoomState } {
  let state = JSON.parse(JSON.stringify(initial)) as RoomState;
  let getCount = 0;
  let injectedNull = false;

  return {
    getCalls: () => getCount,
    read: () => JSON.parse(JSON.stringify(state)) as RoomState,
    async get() {
      getCount += 1;
      return {
        exists: () => true,
        val: () => JSON.parse(JSON.stringify(state)) as RoomState,
      };
    },
    async transaction(update) {
      const passNull = Boolean(options?.returnNullOnFirstTxCall && !injectedNull);
      if (passNull) injectedNull = true;
      const next = update(passNull ? null : (JSON.parse(JSON.stringify(state)) as RoomState));
      if (next === undefined) {
        return { committed: false, snapshot: { val: () => state } };
      }
      state = JSON.parse(JSON.stringify(next)) as RoomState;
      return {
        committed: true,
        snapshot: { val: () => JSON.parse(JSON.stringify(state)) as RoomState },
      };
    },
  };
}

describe('PASS consensus, hot-path optimization & bounded activity', () => {
  it('handles duplicate pass requests idempotently and blocks bidding after passing', () => {
    const room = makeFivePlayerRoom();
    const p1 = applyPassLotTransition(room, {
      uid: 'u1',
      requestedLotIndex: 0,
      heroineName: 'Heroine One',
      serverNowMs: 1_002_000,
    });
    expect('nextState' in p1).toBe(true);
    if (!('nextState' in p1)) return;
    expect(p1.result.passedCount).toBe(1);
    expect(p1.result.eligibleCount).toBe(5);
    expect(p1.result.closedEarly).toBe(false);

    // Duplicate pass from u1
    const dup = applyPassLotTransition(p1.nextState, {
      uid: 'u1',
      requestedLotIndex: 0,
      heroineName: 'Heroine One',
      serverNowMs: 1_002_500,
    });
    expect('nextState' in dup).toBe(true);
    if (!('nextState' in dup)) return;
    expect(dup.result.alreadyPassed).toBe(true);
    expect(dup.result.passedCount).toBe(1);

    // u1 attempts to bid after passing — rejected
    const bidCheck = validatePlayerBid({
      roomStatus: 'active',
      player: dup.nextState.players.u1,
      lot: dup.nextState.auction!.currentLot,
      requestedLotIndex: 0,
      remainingBasePricesHalfCr: [2],
      serverNowMs: 1_003_000,
    });
    expect(bidCheck.allowed).toBe(false);
    expect(bidCheck.reason).toMatch(/passed/i);
  });

  it('closes lot early as PASSED when all 5 eligible players pass without bids', async () => {
    const ref = makeInstrumentedRef(makeFivePlayerRoom(Date.now() + 10_000));
    const results = await Promise.all(
      ['u1', 'u2', 'u3', 'u4', 'u5'].map((uid) =>
        runRoomTransaction(ref, (current, now) =>
          applyPassLotTransition(current, {
            uid,
            requestedLotIndex: 0,
            heroineName: 'Heroine One',
            serverNowMs: now,
          }),
        ),
      ),
    );

    const earlyCloses = results.filter((r) => r.result.closedEarly);
    expect(earlyCloses.length).toBe(1);
    const final = ref.read();
    expect(final.auction!.currentLot!.status).toBe('closed');
    expect(final.auction!.currentLot!.outcome).toBe('PASSED');
    expect(final.auction!.progress!.passedHeroineIds).toEqual(['h1']);
    expect(Object.keys(final.auction!.completedLots!)).toEqual(['lot_0']);
  });

  it('excludes highest bidder from pass denominator and signs winner when all 4 competitors pass', () => {
    let room = makeFivePlayerRoom();
    room.auction!.currentLot!.highestBidderUid = 'u1';
    room.auction!.currentLot!.highestBidderStudioName = 'Studio 1';
    room.auction!.currentLot!.currentPriceHalfCr = 8;
    room.auction!.currentLot!.bidCount = 3;

    const initialConsensus = getPassConsensus(room.players, room.auction!.currentLot!);
    expect(initialConsensus.eligibleCount).toBe(4);
    expect(initialConsensus.eligibleUids).not.toContain('u1');

    // Highest bidder cannot pass
    const leaderPass = applyPassLotTransition(room, {
      uid: 'u1',
      requestedLotIndex: 0,
      serverNowMs: 1_002_000,
    });
    expect('abortReason' in leaderPass).toBe(true);

    // 3 competitors pass -> still open
    for (const uid of ['u2', 'u3', 'u4']) {
      const r = applyPassLotTransition(room, { uid, requestedLotIndex: 0, serverNowMs: 1_002_500 });
      if (!('nextState' in r)) throw new Error('expected pass ok');
      expect(r.result.closedEarly).toBe(false);
      room = r.nextState;
    }

    // 4th competitor passes -> closes early as SIGNED for u1!
    const last = applyPassLotTransition(room, { uid: 'u5', requestedLotIndex: 0, serverNowMs: 1_003_000 });
    expect('nextState' in last).toBe(true);
    if (!('nextState' in last)) return;
    expect(last.result.closedEarly).toBe(true);
    expect(last.result.outcome).toBe('SIGNED');
    expect(last.result.winnerName).toBe('Studio 1');
    expect(last.nextState.players.u1.purseHalfCr).toBe(MULTIPLAYER_STARTING_PURSE_HALF_CR - 8);
    expect(last.nextState.players.u1.signedIds).toEqual(['h1']);

    // Advancing resets passedUids cleanly for Lot 2
    const adv = applyAdvanceLotTransition(last.nextState, {
      uid: 'u1',
      fromLotIndex: 0,
      heroineById: HEROINE_MAP,
      serverNowMs: 1_003_000 + MULTIPLAYER_LOT_ADVANCE_DELAY_MS,
    });
    if (!('nextState' in adv)) throw new Error('expected advance ok');
    expect(adv.nextState.auction!.currentLot!.passedUids).toEqual([]);
  });

  it('ignores stale pass request for an earlier lot without affecting current lot', () => {
    const room = makeFivePlayerRoom();
    room.auction!.currentLot!.lotIndex = 1;
    room.auction!.currentLot!.heroineId = 'h2';
    room.auction!.currentLot!.endsAt = 1_020_000;

    const stale = applyPassLotTransition(room, {
      uid: 'u2',
      requestedLotIndex: 0, // old lot!
      serverNowMs: 1_012_000,
    });
    expect('nextState' in stale).toBe(true);
    if (!('nextState' in stale)) return;
    expect(stale.result.alreadyPassed).toBe(true);
    expect(stale.nextState.auction!.currentLot!.passedUids).toEqual([]);
    expect(stale.nextState.auction!.currentLot!.lotIndex).toBe(1);
  });

  it('skips redundant roomRef.get() on warm invocations and falls back safely on unexpected null', async () => {
    const roomKey = `WARM_${Date.now()}`;
    const ref1 = makeInstrumentedRef(makeFivePlayerRoom(Date.now() + MULTIPLAYER_LOT_DURATION_MS));

    // Cold call -> uses pre-read (getCalls = 1)
    const cold = await runRoomTransaction(
      ref1,
      (curr) => ({ nextState: curr, result: 'ok' }),
      { roomKey, skipPreReadIfWarm: true },
    );
    expect(cold.usedPreRead).toBe(true);
    expect(ref1.getCalls()).toBe(1);

    // Warm call -> skips pre-read (getCalls stays 1!)
    const warm = await runRoomTransaction(
      ref1,
      (curr) => ({ nextState: curr, result: 'ok' }),
      { roomKey, skipPreReadIfWarm: true },
    );
    expect(warm.usedPreRead).toBe(false);
    expect(ref1.getCalls()).toBe(1);

    // Unexpected null on warm instance -> cleanly falls back to get() and succeeds
    const ref2 = makeInstrumentedRef(makeFivePlayerRoom(Date.now() + MULTIPLAYER_LOT_DURATION_MS), {
      returnNullOnFirstTxCall: true,
    });
    const fallback = await runRoomTransaction(
      ref2,
      (curr) => ({ nextState: curr, result: 'recovered' }),
      { roomKey, skipPreReadIfWarm: true },
    );
    expect(fallback.result).toBe('recovered');
    expect(fallback.usedPreRead).toBe(true);
    expect(ref2.getCalls()).toBe(1);
  });

  it('deduplicates and bounds activity history to MAX_ACTIVITY_EVENTS', () => {
    const room = makeFivePlayerRoom();
    for (let i = 0; i < MAX_ACTIVITY_EVENTS + 15; i++) {
      appendActivityEvent(room, {
        id: `ev_${i}`,
        type: 'BID_PLACED',
        at: 1_000_000 + i,
        message: `Event ${i}`,
      });
    }
    // Re-inserting an existing ID (reconnect/retry) must not duplicate
    appendActivityEvent(room, {
      id: `ev_${MAX_ACTIVITY_EVENTS + 14}`,
      type: 'BID_PLACED',
      at: 2_000_000,
      message: 'Duplicate',
    });

    const keys = Object.keys(room.auction!.activity!);
    expect(keys.length).toBe(MAX_ACTIVITY_EVENTS);
    expect(room.auction!.activity![`ev_${MAX_ACTIVITY_EVENTS + 14}`].message).not.toBe('Duplicate');
  });
});
