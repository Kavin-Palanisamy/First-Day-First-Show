import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AUCTION_SET_ORDER, type AuctionSet, type HeroinePublic } from './heroineTypes';
import {
  applyAdvanceLotTransition,
  applySkipHeroineTransition,
  applySkipSetTransition,
  buildLiveBidForLot,
  computeRemainingBasePricesQuarterCr,
} from './lotTransitions';
import {
  ALLOWED_LOT_DURATION_SECONDS,
  MULTIPLAYER_BASE_PRICE_QUARTER_CR,
  MULTIPLAYER_CURRENT_UNIT_VERSION,
  MULTIPLAYER_LOT_DURATION_MS,
  MULTIPLAYER_MAX_SIGNINGS,
  MULTIPLAYER_MIN_SIGNINGS,
  MULTIPLAYER_STARTING_PURSE_CR,
  MULTIPLAYER_STARTING_PURSE_QUARTER_CR,
  canJoinRoom,
  canStartAuction,
  checkAuctionCapacityFeasibility,
  computeMultiplayerLeaderboard,
  getLiveBidDeadlineMs,
  normalizeLotDurationMs,
  shuffleHeroinesBySet,
} from './multiplayerRules';
import type { CompletedLotRecord, RoomMetadata, RoomPlayer, RoomState } from './multiplayerTypes';
import { orderLeaderboardForCeremony } from '../views/AwardsNightView';

function makeHeroine(id: string, name: string, set: AuctionSet, popularityTier: 1 | 2 | 3 = 2): HeroinePublic {
  return {
    id,
    tmdbPersonId: Number(id.replace(/\D/g, '')) || 100,
    imdbNameId: 'nm0000100',
    name,
    primaryIndustry: 'Tamil',
    alsoIn: [],
    debutYear: 2015,
    era: 'Rising',
    profilePath: '/sample.jpg',
    backdrop: null,
    popularityTier,
    set,
    knownFor: [],
  };
}

function makeRoomV2(params: {
  playerCount?: number;
  lotDurationMs?: number;
  heroines?: HeroinePublic[];
  seed?: string;
} = {}): { room: RoomState; heroineById: Map<string, HeroinePublic> } {
  const playerCount = params.playerCount ?? 8;
  const lotDurationMs = params.lotDurationMs ?? MULTIPLAYER_LOT_DURATION_MS;

  const catalogList: HeroinePublic[] =
    params.heroines ?? [
      makeHeroine('s1_a', 'Nayanthara', 'Trending South Indian Heroines', 3),
      makeHeroine('s1_b', 'Sai Pallavi', 'Trending South Indian Heroines', 3),
      makeHeroine('s1_c', 'Trisha', 'Trending South Indian Heroines', 2),
      makeHeroine('s2_a', 'Simran', 'Golden Era Stars', 2),
      makeHeroine('s2_b', 'Jyothika', 'Golden Era Stars', 2),
      makeHeroine('s3_a', 'Alia Bhatt', 'Indian Icons', 3),
      makeHeroine('s4_a', 'Kayadu Lohar', 'Rising South Stars', 1),
      makeHeroine('s5_a', 'Triptii Dimri', 'Rising Indian Stars', 1),
    ];

  const heroineById = new Map(catalogList.map((h) => [h.id, h]));
  const players: Record<string, RoomPlayer> = {};
  for (let i = 0; i < playerCount; i++) {
    const uid = `u${i + 1}`;
    players[uid] = {
      uid,
      studioId: `studio_${i + 1}`,
      playerName: i === 0 ? 'Host' : `Producer ${i + 1}`,
      studioName: `Studio ${i + 1}`,
      role: i === 0 ? 'host' : 'player',
      joinOrder: i,
      purseQuarterCr: MULTIPLAYER_STARTING_PURSE_QUARTER_CR,
      signedIds: [],
      signedCount: 0,
      locked: false,
      online: true,
      lastSeen: 1_000_000,
    };
  }

  const shuffled = shuffleHeroinesBySet(catalogList, params.seed ?? 'fixed_test_seed');
  const progress = {
    lotOrder: shuffled.lotOrder,
    currentIndex: 0,
    processedCount: 0,
    passedHeroineIds: [] as string[],
    skippedHeroineIds: [] as string[],
    reopenedPhase: false,
    shuffleSeed: shuffled.shuffleSeed,
  };
  const firstHeroine = heroineById.get(progress.lotOrder[0])!;
  const rem = computeRemainingBasePricesQuarterCr(progress);
  const liveBid = buildLiveBidForLot({
    heroine: firstHeroine,
    lotIndex: 0,
    remainingBasePricesQuarterCr: rem,
    serverNowMs: 1_000_000,
    lotDurationMs,
    unitVersion: MULTIPLAYER_CURRENT_UNIT_VERSION,
  });

  const room: RoomState = {
    metadata: {
      roomCode: 'FINAL6',
      hostUid: 'u1',
      status: 'active',
      unitVersion: MULTIPLAYER_CURRENT_UNIT_VERSION,
      maxPlayers: null,
      startingPurse: MULTIPLAYER_STARTING_PURSE_CR,
      minimumHeroines: MULTIPLAYER_MIN_SIGNINGS,
      maximumHeroines: MULTIPLAYER_MAX_SIGNINGS,
      lotDurationMs,
      createdAt: 990_000,
      startedAt: 1_000_000,
    },
    players,
    liveBid,
    auction: {
      currentLot: {
        lotIndex: 0,
        heroineId: firstHeroine.id,
        set: firstHeroine.set,
        status: 'open',
        basePriceQuarterCr: MULTIPLAYER_BASE_PRICE_QUARTER_CR,
        currentPriceQuarterCr: MULTIPLAYER_BASE_PRICE_QUARTER_CR,
        highestBidderUid: null,
        highestBidderStudioName: null,
        bidCount: 0,
        endsAt: 1_000_000 + lotDurationMs,
        passedUids: [],
      },
      bidHistory: {},
      completedLots: {},
      activity: {},
      progress,
    },
  };

  return { room, heroineById };
}

describe('Final Six Improvements (Phase 1–6 Verification)', () => {
  it('Phase 1: removes 5-player cap (>5 joins) while checking auction capacity feasibility against min squad size', () => {
    const meta: RoomMetadata = {
      roomCode: 'OPEN08',
      hostUid: 'u1',
      status: 'waiting',
      unitVersion: 2,
      maxPlayers: null,
      startingPurse: 100,
      minimumHeroines: 15,
      maximumHeroines: 20,
      createdAt: 1000,
    };

    const players: Record<string, RoomPlayer> = {};
    for (let i = 0; i < 12; i++) {
      const uid = `u${i + 1}`;
      expect(canJoinRoom(meta, players, uid)).toEqual({ allowed: true, reason: null });
      players[uid] = {
        uid,
        studioId: `studio_${i + 1}`,
        playerName: `Player ${i + 1}`,
        studioName: `Studio ${i + 1}`,
        role: i === 0 ? 'host' : 'player',
        joinOrder: i,
        purseQuarterCr: 400,
        signedIds: [],
        signedCount: 0,
        locked: false,
        online: true,
        lastSeen: 1000,
      };
    }

    // Duplicate join still blocked
    expect(canJoinRoom(meta, players, 'u7').allowed).toBe(false);

    // 194 verified heroines can sustain 12 studios (180 required) but NOT 13 studios (195 required)
    const cap12 = checkAuctionCapacityFeasibility({ eligibleHeroineCount: 194, studioCount: 12 });
    expect(cap12.feasible).toBe(true);
    expect(cap12.maxFeasibleStudios).toBe(12);
    expect(cap12.requiredHeroines).toBe(180);

    const cap13 = checkAuctionCapacityFeasibility({ eligibleHeroineCount: 194, studioCount: 13 });
    expect(cap13.feasible).toBe(false);
    expect(cap13.maxFeasibleStudios).toBe(12);
    expect(cap13.reason).toContain('Not enough eligible heroines');

    expect(canStartAuction(meta, players, 'u1', 194).allowed).toBe(true);
    players.u13 = {
      ...players.u12,
      uid: 'u13',
      studioId: 'studio_13',
      joinOrder: 12,
      role: 'player',
    };
    expect(canStartAuction(meta, players, 'u1', 194).allowed).toBe(false);
  });

  it('Phase 2: strictly enforces host-selected timer options [5, 10, 15, 20]s and computes exact deadlines', () => {
    expect(ALLOWED_LOT_DURATION_SECONDS).toEqual([5, 10, 15, 20]);
    expect(normalizeLotDurationMs(undefined)).toBe(10_000);
    expect(normalizeLotDurationMs(5, true)).toBe(5_000);
    expect(normalizeLotDurationMs(10, true)).toBe(10_000);
    expect(normalizeLotDurationMs(15, true)).toBe(15_000);
    expect(normalizeLotDurationMs(20, true)).toBe(20_000);
    expect(normalizeLotDurationMs(5000, true)).toBe(5_000);
    expect(normalizeLotDurationMs(20000, true)).toBe(20_000);

    for (const invalid of [3, 7, 12, 25, 30, 0, -5]) {
      expect(() => normalizeLotDurationMs(invalid, true)).toThrow(/5, 10, 15, or 20/);
    }
    expect(() => normalizeLotDurationMs(Number.NaN, true)).toThrow(/Invalid lot timer duration/);

    const { room, heroineById } = makeRoomV2({ lotDurationMs: 15_000 });
    expect(getLiveBidDeadlineMs(room.liveBid!, 15_000)).toBe(1_015_000);

    // Bid arrives at +5s -> deadline extends strictly by +15s (not hardcoded 10s!)
    room.liveBid!.bidState.highestBidderUid = 'u2';
    room.liveBid!.bidState.highestBidderStudioName = 'Studio 2';
    room.liveBid!.bidState.bidCount = 1;
    room.liveBid!.bidState.lastBidAt = 1_005_000;
    expect(getLiveBidDeadlineMs(room.liveBid!, 15_000)).toBe(1_020_000);

    // Subsequent lot also uses room.metadata.lotDurationMs
    room.auction!.currentLot!.status = 'closed';
    room.auction!.currentLot!.closedAt = 1_021_000;
    const adv = applyAdvanceLotTransition(room, {
      uid: 'u1',
      fromLotIndex: 0,
      heroineById,
      serverNowMs: 1_023_000,
    });
    expect('nextState' in adv).toBe(true);
    if ('nextState' in adv) {
      expect(adv.nextState.liveBid!.bidState.initialEndsAt).toBe(1_038_000);
    }
  });

  it('Phase 2 & Phase 5 security: server rejects non-host timer edits and non-host skips (403), and RTDB restricts timer values', () => {
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'database.rules.json'), 'utf8');
    expect(rules).toContain('liveBid');
    expect(rules).toContain('bidState');
    expect(rules).toContain('passes');
    expect(rules).toContain('5000');
    expect(rules).toContain('15000');
    expect(rules).toContain('20000');
    expect(rules).not.toContain('slotUids');

    const updateTimerSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'netlify/functions/update-timer.ts'),
      'utf8',
    );
    expect(updateTimerSrc).toContain('current.metadata.hostUid !== uid');
    expect(updateTimerSrc).toContain('403');

    const { room, heroineById } = makeRoomV2();
    const skipHeroineNonHost = applySkipHeroineTransition(room, {
      uid: 'u2',
      requestedLotIndex: 0,
      heroineById,
      serverNowMs: 1_002_000,
    });
    expect(skipHeroineNonHost).toEqual({
      abortReason: 'Only the room host can skip a heroine.',
      statusCode: 403,
    });

    const skipSetNonHost = applySkipSetTransition(room, {
      uid: 'u2',
      targetSet: 'Trending South Indian Heroines',
      heroineById,
      serverNowMs: 1_002_000,
    });
    expect(skipSetNonHost).toEqual({
      abortReason: 'Only the room host can skip an entire set.',
      statusCode: 403,
    });
  });

  it('Phase 3: shuffles heroines independently within each set deterministically without duplicates', () => {
    const heroines: HeroinePublic[] = [];
    for (const setName of AUCTION_SET_ORDER) {
      for (let i = 0; i < 8; i++) {
        heroines.push(makeHeroine(`${setName}_${i}`, `Heroine ${setName} ${i}`, setName));
      }
    }

    const runA = shuffleHeroinesBySet(heroines, 'seed_alpha');
    const runASecond = shuffleHeroinesBySet(heroines, 'seed_alpha');
    const runB = shuffleHeroinesBySet(heroines, 'seed_beta');

    // Deterministic for same seed (matches reload persistence)
    expect(runA.lotOrder).toEqual(runASecond.lotOrder);
    expect(runA.shuffleSeed).toBe('seed_alpha');
    // Different seed produces distinct permutation
    expect(runA.lotOrder).not.toEqual(runB.lotOrder);
    // Exact 40 unique items, never missing or duplicated
    expect(runA.lotOrder.length).toBe(40);
    expect(new Set(runA.lotOrder).size).toBe(40);

    // Every item stays strictly inside its 8-item set block in AUCTION_SET_ORDER sequence
    AUCTION_SET_ORDER.forEach((expectedSet, setIdx) => {
      const slice = runA.orderedHeroines.slice(setIdx * 8, (setIdx + 1) * 8);
      expect(slice.every((h) => h.set === expectedSet)).toBe(true);
    });
  });

  it('Phase 4: applies .no-bid-select cleanly without blocking form inputs or chat', () => {
    const tokensCss = fs.readFileSync(path.resolve(process.cwd(), 'src/styles/tokens.css'), 'utf8');
    expect(tokensCss).toContain('.no-bid-select');
    expect(tokensCss).toContain('user-select: none');
    expect(tokensCss).toContain('-webkit-user-select: none');
    expect(tokensCss).not.toMatch(/body\s*\{[^}]*user-select:\s*none/);
    expect(tokensCss).not.toMatch(/\*\s*\{[^}]*user-select:\s*none/);

    const activitySrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ActivityCentre.tsx'),
      'utf8',
    );
    expect(activitySrc).not.toContain('no-bid-select');
  });

  it('Phase 5: host Skip Heroine voids active bids with zero purse deduction, prevents reappearance, and handles idempotency', () => {
    const { room, heroineById } = makeRoomV2({ seed: 'skip_heroine_seed' });
    const firstId = room.auction?.progress?.lotOrder[0] ?? '';
    const secondId = room.auction?.progress?.lotOrder[1] ?? '';

    // u2 placed ₹3.50 Cr (14 quarter-Cr) on the active lot before host skips
    room.liveBid!.bidState.highestBidderUid = 'u2';
    room.liveBid!.bidState.highestBidderStudioName = 'Studio 2';
    room.liveBid!.bidState.currentPriceQuarterCr = 14;
    room.liveBid!.bidState.bidCount = 4;
    room.liveBid!.bidState.lastBidAt = 1_003_000;

    const skipped = applySkipHeroineTransition(room, {
      uid: 'u1',
      requestedLotIndex: 0,
      heroineById,
      serverNowMs: 1_004_000,
    });
    expect('nextState' in skipped).toBe(true);
    if (!('nextState' in skipped)) return;

    expect(skipped.result.alreadySkipped).toBe(false);
    expect(skipped.result.skippedHeroineId).toBe(firstId);
    expect(skipped.result.voidedBidCount).toBe(4);
    expect(skipped.result.voidedStudioName).toBe('Studio 2');
    expect(skipped.result.nextLotIndex).toBe(1);
    expect(skipped.result.nextHeroineId).toBe(secondId);

    // Purse & squad untouched!
    expect(skipped.nextState.players.u2.purseQuarterCr).toBe(MULTIPLAYER_STARTING_PURSE_QUARTER_CR);
    expect(skipped.nextState.players.u2.signedIds).toEqual([]);
    expect(skipped.nextState.auction!.completedLots?.lot_0?.outcome).toBe('SKIPPED');
    expect(skipped.nextState.auction!.completedLots?.lot_0).toMatchObject({
      heroineId: firstId,
      outcome: 'SKIPPED',
      finalPriceQuarterCr: 0,
      winnerUid: null,
      bidCount: 4,
    });
    expect(skipped.nextState.auction!.progress?.skippedHeroineIds).toEqual([firstId]);
    expect(skipped.nextState.auction!.progress?.passedHeroineIds).not.toContain(firstId);
    expect(skipped.nextState.liveBid!.bidState.lotIndex).toBe(1);
    expect(skipped.nextState.liveBid!.bidState.heroineId).toBe(secondId);

    // Retrying skip on stale lotIndex 0 is safely idempotent (does NOT skip lot 1)
    const duplicate = applySkipHeroineTransition(skipped.nextState, {
      uid: 'u1',
      requestedLotIndex: 0,
      heroineById,
      serverNowMs: 1_004_500,
    });
    expect('result' in duplicate).toBe(true);
    if ('nextState' in duplicate) {
      expect(duplicate.result.alreadySkipped).toBe(true);
      expect(duplicate.nextState.liveBid!.bidState.lotIndex).toBe(1);
    }
  });

  it('Phase 5: host Skip Set marks all remaining heroines in the set SKIPPED with zero purse change and jumps to Set 2', () => {
    const { room, heroineById } = makeRoomV2({ seed: 'skip_set_seed' });
    // Set 1 has 3 heroines (s1_a, s1_b, s1_c), then Set 2 starts
    room.liveBid!.bidState.highestBidderUid = 'u3';
    room.liveBid!.bidState.highestBidderStudioName = 'Studio 3';
    room.liveBid!.bidState.currentPriceQuarterCr = 10;
    room.liveBid!.bidState.bidCount = 2;

    const skippedSet = applySkipSetTransition(room, {
      uid: 'u1',
      targetSet: 'Trending South Indian Heroines',
      heroineById,
      serverNowMs: 1_005_000,
    });
    expect('nextState' in skippedSet).toBe(true);
    if (!('nextState' in skippedSet)) return;

    expect(skippedSet.result.skippedSet).toBe('Trending South Indian Heroines');
    expect(skippedSet.result.skippedCount).toBe(3);
    expect(skippedSet.result.voidedBidCount).toBe(2);
    expect(skippedSet.result.nextLotIndex).toBe(3);

    // Zero purse deduction on u3
    expect(skippedSet.nextState.players.u3.purseQuarterCr).toBe(MULTIPLAYER_STARTING_PURSE_QUARTER_CR);
    expect(skippedSet.nextState.players.u3.signedIds).toEqual([]);
    // Next opened heroine must belong to Golden Era Stars (Set 2)
    const nextHeroine = heroineById.get(skippedSet.result.nextHeroineId!)!;
    expect(nextHeroine.set).toBe('Golden Era Stars');
    expect(skippedSet.nextState.auction!.completedLots?.lot_0.outcome).toBe('SKIPPED');
    expect(skippedSet.nextState.auction!.completedLots?.lot_1.outcome).toBe('SKIPPED');
    expect(skippedSet.nextState.auction!.completedLots?.lot_2.outcome).toBe('SKIPPED');
  });

  it('Phase 6: computes Champion rankings, total expenditure, Best Signing, and last-to-first ceremony order', () => {
    const scores: Record<string, number> = {};
    const heroines = new Map<string, HeroinePublic>();
    const players: Record<string, RoomPlayer> = {};
    const completedLots: Record<string, CompletedLotRecord> = {};

    for (let p = 0; p < 4; p++) {
      const uid = `u${p + 1}`;
      const signedIds: string[] = [];
      for (let k = 0; k < 15; k++) {
        const id = `h_${p}_${k}`;
        const h = makeHeroine(
          id,
          k === 0 ? `Star ${p + 1}` : `Actor ${p}_${k}`,
          'Trending South Indian Heroines',
        );
        heroines.set(id, h);
        scores[id] = k === 0 ? 9.5 : 8 - p * 0.5;
        signedIds.push(id);
        completedLots[`lot_${p * 20 + k}`] = {
          lotIndex: p * 20 + k,
          heroineId: id,
          set: h.set,
          outcome: 'SIGNED',
          finalPriceQuarterCr: k === 0 ? 20 : 4,
          winnerUid: uid,
          winnerStudioName: `Studio ${p + 1}`,
          bidCount: 2,
          closedAt: 1000,
        };
      }
      players[uid] = {
        uid,
        studioId: `studio_${p + 1}`,
        playerName: `Player ${p + 1}`,
        studioName: `Studio ${p + 1}`,
        role: p === 0 ? 'host' : 'player',
        joinOrder: p,
        purseQuarterCr: 400 - (p + 1) * 40,
        signedIds,
        signedCount: 15,
        locked: true,
        online: true,
        lastSeen: 1000,
      };
    }

    const leaderboard = computeMultiplayerLeaderboard(players, scores, 2, completedLots, heroines);
    expect(leaderboard[0].rank).toBe(1);
    expect(leaderboard[0].rankLabel).toBe('CHAMPION STUDIO');
    expect(leaderboard[0].uid).toBe('u1');
    expect(leaderboard[0].bestSigningName).toBe('Star 1');
    expect(leaderboard[0].bestSigningPriceQuarterCr).toBe(20);
    expect(leaderboard[0].totalSpentQuarterCr).toBe(40);
    expect(leaderboard[3].rankLabel).toBe('4TH PLACE');

    // Awards Night reveals from last place (4th) to Champion (1st)
    const ceremony = orderLeaderboardForCeremony(leaderboard);
    expect(ceremony.map((entry) => entry.rank)).toEqual([4, 3, 2, 1]);
    expect(ceremony[ceremony.length - 1].rankLabel).toBe('CHAMPION STUDIO');
  });
});
