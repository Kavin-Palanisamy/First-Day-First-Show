import { describe, expect, it } from 'vitest';
import {
  HttpError,
  classifyUnknownError,
  runRoomTransaction,
  type TransactionRefLike,
} from '../../netlify/functions/_shared/firebaseAdmin';
import {
  MULTIPLAYER_LOT_DURATION_MS,
  MULTIPLAYER_STARTING_PURSE_HALF_CR,
  validatePlayerBid,
} from './multiplayerRules';
import type { RoomPlayer, RoomState } from './multiplayerTypes';

function makeRealistic300HeroineRoom(): RoomState {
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
      locked: false,
      online: true,
      lastSeen: 1_000_000,
    };
  }
  const lotOrder = Array.from({ length: 300 }, (_, i) => `heroine_${i}`);
  return {
    metadata: {
      roomCode: 'BENCH1',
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
        heroineId: lotOrder[0],
        set: 'Trending South Indian Heroines',
        status: 'open',
        basePriceHalfCr: 6,
        currentPriceHalfCr: 6,
        highestBidderUid: null,
        highestBidderStudioName: null,
        bidCount: 0,
        endsAt: Date.now() + MULTIPLAYER_LOT_DURATION_MS,
        passedUids: [],
      },
      bidHistory: {},
      completedLots: {},
      activity: {},
      progress: {
        lotOrder,
        currentIndex: 0,
        processedCount: 0,
        passedHeroineIds: [],
        reopenedPhase: false,
      },
    },
  };
}

function makeSimulatedRef(initial: RoomState): TransactionRefLike<RoomState> & { read: () => RoomState } {
  let state = structuredClone(initial);
  return {
    read: () => structuredClone(state),
    async get() {
      return {
        exists: () => true,
        val: () => structuredClone(state),
      };
    },
    async transaction(update) {
      const next = update(structuredClone(state));
      if (next === undefined) {
        return { committed: false, snapshot: { val: () => state } };
      }
      state = structuredClone(next);
      return {
        committed: true,
        snapshot: { val: () => structuredClone(state) },
      };
    },
  };
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

describe('bidPerformance & reliability', () => {
  it('benchmarks 30 sequential bids with warm pre-read skip and reports min/avg/p50/p95', async () => {
    const ref = makeSimulatedRef(makeRealistic300HeroineRoom());
    const roomKey = `BENCH_${Date.now()}`;
    const txTimes: number[] = [];
    const totalTimes: number[] = [];
    let preReadCount = 0;
    let totalRetries = 0;

    for (let i = 0; i < 30; i++) {
      const uid = `u${(i % 5) + 1}`;
      const res = await runRoomTransaction(
        ref,
        (current, now) => {
          const lot = current.auction!.currentLot!;
          const check = validatePlayerBid({
            roomStatus: current.metadata.status,
            player: current.players[uid],
            lot,
            requestedLotIndex: 0,
            remainingBasePricesHalfCr: [2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2],
            serverNowMs: now,
          });
          if (!check.allowed) return { abortReason: check.reason! };
          lot.currentPriceHalfCr = check.nextAmountHalfCr;
          lot.highestBidderUid = uid;
          lot.highestBidderStudioName = current.players[uid].studioName;
          lot.bidCount += 1;
          lot.endsAt = now + MULTIPLAYER_LOT_DURATION_MS;
          return { nextState: current, result: check.nextAmountHalfCr };
        },
        { roomKey, skipPreReadIfWarm: true },
      );
      if (res.usedPreRead) preReadCount += 1;
      txTimes.push(res.txDurationMs);
      totalTimes.push(res.serverDurationMs);
      totalRetries += res.retryCount;
    }

    const avg = totalTimes.reduce((s, v) => s + v, 0) / totalTimes.length;
    console.info(
      JSON.stringify({
        benchmark: '30_bids_local_tx',
        preReadCount,
        totalRetries,
        minMs: Math.round(Math.min(...totalTimes) * 100) / 100,
        avgMs: Math.round(avg * 100) / 100,
        p50Ms: percentile(totalTimes, 50),
        p95Ms: percentile(totalTimes, 95),
        avgTxMs: Math.round((txTimes.reduce((s, v) => s + v, 0) / txTimes.length) * 100) / 100,
      }),
    );

    expect(preReadCount).toBe(1); // Only bid #1 paid pre-read; 29/30 skipped it!
    expect(totalRetries).toBe(0);
    expect(ref.read().auction!.currentLot!.bidCount).toBe(30);
  });

  it('compares structuredClone vs JSON.parse(JSON.stringify) on a 300-heroine room', () => {
    const room = makeRealistic300HeroineRoom();
    const iterations = 200;

    const jsonStart = performance.now();
    for (let i = 0; i < iterations; i++) {
      JSON.parse(JSON.stringify(room));
    }
    const jsonMs = Math.round((performance.now() - jsonStart) * 100) / 100;

    const scStart = performance.now();
    for (let i = 0; i < iterations; i++) {
      structuredClone(room);
    }
    const scMs = Math.round((performance.now() - scStart) * 100) / 100;

    console.info(JSON.stringify({ cloneBenchmark: '200_iterations_300_heroines', jsonMs, structuredCloneMs: scMs }));
    expect(structuredClone(room).auction!.progress!.lotOrder.length).toBe(300);
  });

  it('classifies HTTP errors accurately (400, 401, 403, 404, 409, 429, 503, 504, 500)', () => {
    expect(new HttpError(400, 'bad').code).toBe('BAD_REQUEST');
    expect(new HttpError(401, 'unauth').code).toBe('UNAUTHORIZED');
    expect(new HttpError(403, 'forbidden').code).toBe('FORBIDDEN');
    expect(new HttpError(404, 'missing').code).toBe('NOT_FOUND');
    expect(new HttpError(409, 'conflict').code).toBe('CONFLICT');
    expect(classifyUnknownError(new Error('Request timed out')).statusCode).toBe(504);
    expect(classifyUnknownError(new Error('quota rate limit exceeded')).statusCode).toBe(429);
    expect(classifyUnknownError(new Error('ECONNRESET from upstream')).statusCode).toBe(503);
    expect(classifyUnknownError(new Error('unexpected bug')).statusCode).toBe(500);
  });

  it('processes 5 simultaneous players cleanly without losing updates', async () => {
    const ref = makeSimulatedRef(makeRealistic300HeroineRoom());
    const results = await Promise.all(
      ['u1', 'u2', 'u3', 'u4', 'u5'].map((uid) =>
        runRoomTransaction(ref, (current, now) => {
          const lot = current.auction!.currentLot!;
          const check = validatePlayerBid({
            roomStatus: current.metadata.status,
            player: current.players[uid],
            lot,
            requestedLotIndex: 0,
            remainingBasePricesHalfCr: [2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2],
            serverNowMs: now,
          });
          if (!check.allowed) return { abortReason: check.reason! };
          lot.currentPriceHalfCr = check.nextAmountHalfCr;
          lot.highestBidderUid = uid;
          lot.highestBidderStudioName = current.players[uid].studioName;
          lot.bidCount += 1;
          return { nextState: current, result: uid };
        }),
      ),
    );
    expect(results.length).toBe(5);
    expect(ref.read().auction!.currentLot!.bidCount).toBe(5);
  });
});
