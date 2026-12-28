import type { AuctionSet, HeroinePublic } from './heroineTypes';
import {
  MULTIPLAYER_BASE_PRICE_QUARTER_CR,
  MULTIPLAYER_LOT_ADVANCE_DELAY_MS,
  MULTIPLAYER_LOT_DURATION_MS,
  MULTIPLAYER_MAX_SIGNINGS,
  computeMinReserveTable,
  computeMinReserveTableQuarterCr,
  crToHalfCr,
  formatHalfCr,
  formatQuarterCr,
  getLiveBidCore,
  getLiveBidDeadlineMs,
  getLiveBidPasses,
  getLotCurrentPriceQuarterCr,
  getPassConsensus,
  getPlayerPurseQuarterCr,
  isQuarterCrRoom,
  needsReopenedPassedLots,
} from './multiplayerRules';
import type {
  ActivityEvent,
  CompletedLotRecord,
  CurrentLotState,
  LiveBidCoreState,
  LiveBidState,
  RoomPlayer,
  RoomState,
} from './multiplayerTypes';

export const MAX_ACTIVITY_EVENTS = 40;

export interface CloseLotResult {
  outcome: 'SIGNED' | 'PASSED' | 'SKIPPED';
  winnerName: string | null;
  lotIndex: number;
  alreadyClosed: boolean;
  closedAt: number;
}

export interface AdvanceLotResult {
  exhausted: boolean;
  lotIndex: number;
  reopened: boolean;
  alreadyAdvanced: boolean;
  heroineId?: string;
  endsAt?: number;
}

export interface SkipHeroineResult {
  skippedHeroineId: string;
  skippedLotIndex: number;
  voidedBidCount: number;
  voidedStudioName: string | null;
  exhausted: boolean;
  nextLotIndex: number;
  nextHeroineId?: string;
  alreadySkipped: boolean;
}

export interface SkipSetResult {
  skippedSet: AuctionSet;
  skippedCount: number;
  skippedHeroineIds: string[];
  voidedBidCount: number;
  exhausted: boolean;
  nextLotIndex: number;
  nextHeroineId?: string;
}

export interface PassLotResult {
  lotIndex: number;
  alreadyPassed: boolean;
  passedCount: number;
  eligibleCount: number;
  closedEarly: boolean;
  outcome?: 'SIGNED' | 'PASSED' | 'SKIPPED';
  winnerName?: string | null;
  closedAt?: number;
}

export type TransitionOutcome<T> =
  | { nextState: RoomState; result: T }
  | { abortReason: string; statusCode?: number };

export function computeRemainingBasePricesQuarterCr(
  progress: RoomState['auction'] extends infer A
    ? A extends { progress?: infer P }
      ? P
      : never
    : never,
): number[] {
  if (!progress) return [];
  const remainingCount =
    Math.max(0, progress.lotOrder.length - (progress.currentIndex + 1)) +
    (progress.reopenedPhase ? 0 : (progress.passedHeroineIds ?? []).length);
  return Array.from({ length: remainingCount }, () => MULTIPLAYER_BASE_PRICE_QUARTER_CR);
}

export function computeRemainingBasePricesHalfCr(
  progress: RoomState['auction'] extends infer A
    ? A extends { progress?: infer P }
      ? P
      : never
    : never,
  heroineById: Map<string, Pick<HeroinePublic, 'id' | 'popularityTier'>>,
): number[] {
  if (!progress) return [];
  const remainingIds = [
    ...progress.lotOrder.slice(progress.currentIndex + 1),
    ...(progress.reopenedPhase ? [] : progress.passedHeroineIds ?? []),
  ];
  return remainingIds.map((id) => crToHalfCr(heroineById.get(id)?.popularityTier ?? 1));
}

export function buildLiveBidForLot(params: {
  heroine: Pick<HeroinePublic, 'id' | 'set' | 'popularityTier'>;
  lotIndex: number;
  remainingBasePricesQuarterCr?: number[];
  remainingBasePricesHalfCr?: number[];
  serverNowMs: number;
  lotDurationMs?: number;
  unitVersion?: 1 | 2;
}): LiveBidState {
  const lotDurationMs = params.lotDurationMs ?? MULTIPLAYER_LOT_DURATION_MS;
  const unitVersion =
    params.unitVersion ?? (params.remainingBasePricesQuarterCr !== undefined ? 2 : 1);
  if (unitVersion === 2) {
    const bidState: LiveBidCoreState = {
      lotIndex: params.lotIndex,
      heroineId: params.heroine.id,
      set: params.heroine.set,
      status: 'open',
      basePriceQuarterCr: MULTIPLAYER_BASE_PRICE_QUARTER_CR,
      currentPriceQuarterCr: MULTIPLAYER_BASE_PRICE_QUARTER_CR,
      highestBidderUid: '',
      highestBidderStudioName: '',
      bidCount: 0,
      initialEndsAt: params.serverNowMs + lotDurationMs,
      lastBidAt: 0,
      minReserveByNeedQuarterCr: computeMinReserveTableQuarterCr(
        params.remainingBasePricesQuarterCr ?? [],
      ),
    };
    return { bidState };
  }

  const baseHalfCr = crToHalfCr(params.heroine.popularityTier);
  const bidState: LiveBidCoreState = {
    lotIndex: params.lotIndex,
    heroineId: params.heroine.id,
    set: params.heroine.set,
    status: 'open',
    basePriceHalfCr: baseHalfCr,
    currentPriceHalfCr: baseHalfCr,
    highestBidderUid: '',
    highestBidderStudioName: '',
    bidCount: 0,
    initialEndsAt: params.serverNowMs + lotDurationMs,
    lastBidAt: 0,
    minReserveByNeed: computeMinReserveTable(params.remainingBasePricesHalfCr ?? []),
  };
  return { bidState };
}

/**
 * Reconciles `auction.currentLot` with the authoritative `liveBid` hot state
 * (`rooms/{roomCode}/liveBid/bidState` and sibling `passes`) before settlement.
 */
export function syncCurrentLotFromLiveBid(current: RoomState): void {
  const core = getLiveBidCore(current.liveBid);
  const passes = getLiveBidPasses(current.liveBid);
  const lot = current.auction?.currentLot;
  if (!core || !lot || core.lotIndex !== lot.lotIndex) return;

  if (isQuarterCrRoom(current.metadata) || core.currentPriceQuarterCr !== undefined) {
    lot.currentPriceQuarterCr = core.currentPriceQuarterCr;
  } else {
    lot.currentPriceHalfCr = core.currentPriceHalfCr;
  }
  lot.highestBidderUid = core.highestBidderUid ? core.highestBidderUid : null;
  lot.highestBidderStudioName = core.highestBidderStudioName ? core.highestBidderStudioName : null;
  lot.bidCount = core.bidCount;
  lot.endsAt = getLiveBidDeadlineMs(
    core,
    current.metadata.lotDurationMs ?? MULTIPLAYER_LOT_DURATION_MS,
  );
  if (passes) {
    lot.passedUids = Object.keys(passes).filter((k) => passes[k]);
  }
}

/**
 * Appends an activity event with a deterministic ID and keeps only the latest
 * `maxEvents` entries in `room.auction.activity` to avoid unbounded RTDB growth
 * and prevent duplicate events across retries, refreshes, or reconnects.
 */
export function appendActivityEvent(
  current: RoomState,
  event: ActivityEvent,
  maxEvents = MAX_ACTIVITY_EVENTS,
): void {
  if (!current.auction) {
    current.auction = { activity: {} };
  }
  const activity: Record<string, ActivityEvent> = { ...(current.auction.activity ?? {}) };
  if (activity[event.id]) return; // deterministic deduplication
  activity[event.id] = event;

  const entries = Object.values(activity).sort((a, b) => {
    if (b.at !== a.at) return b.at - a.at;
    return b.id.localeCompare(a.id);
  });

  if (entries.length > maxEvents) {
    const trimmed: Record<string, ActivityEvent> = {};
    for (const item of entries.slice(0, maxEvents)) {
      trimmed[item.id] = item;
    }
    current.auction.activity = trimmed;
  } else {
    current.auction.activity = activity;
  }
}

/**
 * Pure, atomic, idempotent state transition for closing the active auction lot.
 * - Syncs any direct client bids/passes from `rooms/{roomCode}/liveBid` first.
 * - Independently verifies deadline expiration OR full PASS consensus before closing.
 * - Closes both `currentLot` and `liveBid`, settles purse/signedIds/signedCount, and writes
 *   the persisted `completedLots` and `activity` entries atomically.
 */
export function applyCloseLotTransition(
  current: RoomState,
  params: {
    uid: string;
    requestedLotIndex?: number;
    force?: boolean;
    forceConsensusClose?: boolean;
    heroineName?: string;
    serverNowMs: number;
  },
): TransitionOutcome<CloseLotResult> {
  const {
    uid,
    requestedLotIndex,
    force = false,
    forceConsensusClose = false,
    heroineName,
    serverNowMs,
  } = params;

  if (!current.players?.[uid]) {
    return { abortReason: 'Player is not authorized in this room.', statusCode: 403 };
  }
  if (!current.auction) {
    return { abortReason: 'Auction has not been initialized.', statusCode: 409 };
  }
  if (!current.auction.currentLot) {
    return { abortReason: 'Current auction lot is missing.', statusCode: 409 };
  }

  // Pull direct RTDB bids/passes from liveBid into currentLot before validation
  syncCurrentLotFromLiveBid(current);

  const lot = current.auction.currentLot;
  const completedLots = current.auction.completedLots ?? {};

  // Handle stale requests for an already-completed earlier lot idempotently
  if (requestedLotIndex !== undefined && requestedLotIndex !== lot.lotIndex) {
    if (requestedLotIndex < lot.lotIndex) {
      const prior = completedLots[`lot_${requestedLotIndex}`];
      return {
        nextState: current,
        result: {
          outcome: prior?.outcome ?? 'PASSED',
          winnerName: prior?.winnerStudioName ?? null,
          lotIndex: requestedLotIndex,
          alreadyClosed: true,
          closedAt: prior?.closedAt ?? serverNowMs,
        },
      };
    }
    return {
      abortReason: `Lot index mismatch (expected ${lot.lotIndex}, got ${requestedLotIndex}).`,
      statusCode: 409,
    };
  }

  // Idempotent return when another client/retry already closed this lot
  if (lot.status === 'closed') {
    const liveCore = getLiveBidCore(current.liveBid);
    if (liveCore && liveCore.lotIndex === lot.lotIndex) {
      liveCore.status = 'closed';
    }
    const existing = completedLots[`lot_${lot.lotIndex}`];
    return {
      nextState: current,
      result: {
        outcome: lot.outcome ?? existing?.outcome ?? 'PASSED',
        winnerName: lot.highestBidderStudioName ?? existing?.winnerStudioName ?? null,
        lotIndex: lot.lotIndex,
        alreadyClosed: true,
        closedAt: lot.closedAt ?? existing?.closedAt ?? serverNowMs,
      },
    };
  }

  if (current.metadata.status !== 'active') {
    return {
      abortReason: `Room is not active (status: ${current.metadata.status}).`,
      statusCode: 409,
    };
  }

  const isHost = current.metadata.hostUid === uid;
  const consensus = getPassConsensus(current.players, lot);
  const consensusReached = forceConsensusClose || consensus.allEligiblePassed;

  if (serverNowMs < lot.endsAt && !(force && isHost) && !consensusReached) {
    return { abortReason: 'Countdown has not expired yet.', statusCode: 409 };
  }

  const progress = current.auction.progress;
  lot.status = 'closed';
  lot.closedAt = serverNowMs;
  const liveCore = getLiveBidCore(current.liveBid);
  if (liveCore && liveCore.lotIndex === lot.lotIndex) {
    liveCore.status = 'closed';
  }

  const isV2 = isQuarterCrRoom(current.metadata);
  let outcome: 'SIGNED' | 'PASSED' = 'PASSED';
  let winnerUid: string | null = null;
  let winnerName: string | null = null;
  const label = heroineName ?? lot.heroineId;

  if (lot.highestBidderUid && current.players[lot.highestBidderUid]) {
    const winner = current.players[lot.highestBidderUid];
    const alreadySigned = Object.values(current.players).some((p) =>
      (p.signedIds ?? []).includes(lot.heroineId),
    );
    if (alreadySigned) {
      return { abortReason: 'Heroine has already been signed.', statusCode: 409 };
    }

    if (isV2) {
      const priceQ = getLotCurrentPriceQuarterCr(lot, 2);
      const purseQ = getPlayerPurseQuarterCr(winner, 2);
      if (purseQ < priceQ) {
        return { abortReason: 'Winning studio has insufficient purse.', statusCode: 409 };
      }
      winner.purseQuarterCr = purseQ - priceQ;
      winner.signedIds = [...(winner.signedIds ?? []), lot.heroineId];
      winner.signedCount = winner.signedIds.length;
      if (winner.signedIds.length >= MULTIPLAYER_MAX_SIGNINGS) {
        winner.locked = true;
      }
      lot.outcome = 'SIGNED';
      outcome = 'SIGNED';
      winnerUid = winner.uid;
      winnerName = winner.studioName;

      appendActivityEvent(current, {
        id: `lot_${lot.lotIndex}_signed`,
        type: 'HEROINE_SIGNED',
        lotIndex: lot.lotIndex,
        uid: winner.uid,
        studioName: winner.studioName,
        heroineId: lot.heroineId,
        heroineName: label,
        amountQuarterCr: priceQ,
        at: serverNowMs,
        message: `${winner.studioName} signed ${label} for ₹${formatQuarterCr(priceQ)} Cr${
          consensusReached ? ' (consensus pass)' : ''
        }.`,
      });
    } else {
      const priceHalf = lot.currentPriceHalfCr ?? 0;
      const purseHalf = winner.purseHalfCr ?? 0;
      if (purseHalf < priceHalf) {
        return { abortReason: 'Winning studio has insufficient purse.', statusCode: 409 };
      }

      winner.purseHalfCr = purseHalf - priceHalf;
      winner.signedIds = [...(winner.signedIds ?? []), lot.heroineId];
      winner.signedCount = winner.signedIds.length;
      if (winner.signedIds.length >= MULTIPLAYER_MAX_SIGNINGS) {
        winner.locked = true;
      }
      lot.outcome = 'SIGNED';
      outcome = 'SIGNED';
      winnerUid = winner.uid;
      winnerName = winner.studioName;

      appendActivityEvent(current, {
        id: `lot_${lot.lotIndex}_signed`,
        type: 'HEROINE_SIGNED',
        lotIndex: lot.lotIndex,
        uid: winner.uid,
        studioName: winner.studioName,
        heroineId: lot.heroineId,
        heroineName: label,
        amountHalfCr: priceHalf,
        at: serverNowMs,
        message: `${winner.studioName} signed ${label} for ₹${formatHalfCr(priceHalf)} Cr${
          consensusReached ? ' (consensus pass)' : ''
        }.`,
      });
    }
  } else {
    lot.outcome = 'PASSED';
    outcome = 'PASSED';
    if (progress) {
      const passed = progress.passedHeroineIds ?? [];
      if (!passed.includes(lot.heroineId)) {
        progress.passedHeroineIds = [...passed, lot.heroineId];
      }
    }

    appendActivityEvent(current, {
      id: `lot_${lot.lotIndex}_passed`,
      type: 'HEROINE_PASSED',
      lotIndex: lot.lotIndex,
      heroineId: lot.heroineId,
      heroineName: label,
      at: serverNowMs,
      message: `${label} passed — no studio signed${consensusReached ? ' (all passed)' : ''}.`,
    });
  }

  const lotKey = `lot_${lot.lotIndex}`;
  if (!current.auction.completedLots) current.auction.completedLots = {};
  if (!current.auction.completedLots[lotKey]) {
    const record: CompletedLotRecord = isV2
      ? {
          lotIndex: lot.lotIndex,
          heroineId: lot.heroineId,
          set: lot.set,
          outcome,
          finalPriceQuarterCr: outcome === 'SIGNED' ? getLotCurrentPriceQuarterCr(lot, 2) : 0,
          winnerUid,
          winnerStudioName: winnerName,
          bidCount: lot.bidCount,
          closedAt: serverNowMs,
          ...(lot.isReopenedRound ? { isReopenedRound: true } : {}),
        }
      : {
          lotIndex: lot.lotIndex,
          heroineId: lot.heroineId,
          set: lot.set,
          outcome,
          finalPriceHalfCr: outcome === 'SIGNED' ? (lot.currentPriceHalfCr ?? 0) : 0,
          winnerUid,
          winnerStudioName: winnerName,
          bidCount: lot.bidCount,
          closedAt: serverNowMs,
          ...(lot.isReopenedRound ? { isReopenedRound: true } : {}),
        };
    current.auction.completedLots[lotKey] = record;
    if (progress) {
      progress.processedCount = (progress.processedCount ?? 0) + 1;
    }
  }

  return {
    nextState: current,
    result: {
      outcome,
      winnerName,
      lotIndex: lot.lotIndex,
      alreadyClosed: false,
      closedAt: serverNowMs,
    },
  };
}

/**
 * Legacy server-side PASS helper retained for unit test & fallback compatibility.
 */
export function applyPassLotTransition(
  current: RoomState,
  params: {
    uid: string;
    requestedLotIndex: number;
    heroineName?: string;
    serverNowMs: number;
  },
): TransitionOutcome<PassLotResult> {
  const { uid, requestedLotIndex, heroineName, serverNowMs } = params;

  const player = current.players?.[uid];
  if (!player) {
    return { abortReason: 'Player is not authorized in this room.', statusCode: 403 };
  }
  if (!current.auction || !current.auction.currentLot) {
    return { abortReason: 'Current auction lot is missing.', statusCode: 409 };
  }

  syncCurrentLotFromLiveBid(current);
  const lot = current.auction.currentLot;

  if (requestedLotIndex < lot.lotIndex) {
    return {
      nextState: current,
      result: {
        lotIndex: requestedLotIndex,
        alreadyPassed: true,
        passedCount: 0,
        eligibleCount: 0,
        closedEarly: false,
      },
    };
  }
  if (requestedLotIndex > lot.lotIndex) {
    return {
      abortReason: `Lot index mismatch (expected ${lot.lotIndex}, got ${requestedLotIndex}).`,
      statusCode: 409,
    };
  }

  if (lot.status !== 'open') {
    const consensus = getPassConsensus(current.players, lot);
    return {
      nextState: current,
      result: {
        lotIndex: lot.lotIndex,
        alreadyPassed: true,
        passedCount: consensus.passedCount,
        eligibleCount: consensus.eligibleCount,
        closedEarly: false,
        outcome: lot.outcome,
        winnerName: lot.highestBidderStudioName,
        closedAt: lot.closedAt,
      },
    };
  }

  if (current.metadata.status !== 'active') {
    return {
      abortReason: `Room is not active (status: ${current.metadata.status}).`,
      statusCode: 409,
    };
  }
  if (serverNowMs >= lot.endsAt) {
    return { abortReason: 'Countdown has expired.', statusCode: 409 };
  }
  if (player.locked) {
    return { abortReason: 'Your squad is locked.', statusCode: 409 };
  }
  if ((player.signedIds?.length ?? 0) >= MULTIPLAYER_MAX_SIGNINGS) {
    return { abortReason: `Squad full (${MULTIPLAYER_MAX_SIGNINGS}/${MULTIPLAYER_MAX_SIGNINGS}).`, statusCode: 409 };
  }
  if (lot.highestBidderUid === uid) {
    return { abortReason: 'You are leading — cannot pass while highest bidder.', statusCode: 409 };
  }

  const existingPassed = lot.passedUids ?? [];
  if (existingPassed.includes(uid)) {
    const consensus = getPassConsensus(current.players, lot);
    return {
      nextState: current,
      result: {
        lotIndex: lot.lotIndex,
        alreadyPassed: true,
        passedCount: consensus.passedCount,
        eligibleCount: consensus.eligibleCount,
        closedEarly: false,
      },
    };
  }

  lot.passedUids = [...existingPassed, uid];
  const liveCore = getLiveBidCore(current.liveBid);
  if (liveCore && liveCore.lotIndex === lot.lotIndex && current.liveBid) {
    current.liveBid.passes = { ...(current.liveBid.passes ?? {}), [uid]: true };
  }
  const label = heroineName ?? lot.heroineId;
  appendActivityEvent(current, {
    id: `lot_${lot.lotIndex}_pass_${uid}`,
    type: 'PLAYER_PASSED',
    lotIndex: lot.lotIndex,
    uid,
    studioName: player.studioName,
    heroineId: lot.heroineId,
    at: serverNowMs,
    message: `${player.studioName} passed on ${label}.`,
  });

  const consensus = getPassConsensus(current.players, lot);
  if (consensus.allEligiblePassed) {
    const closeRes = applyCloseLotTransition(current, {
      uid,
      requestedLotIndex: lot.lotIndex,
      forceConsensusClose: true,
      heroineName,
      serverNowMs,
    });
    if ('abortReason' in closeRes) {
      return closeRes;
    }
    return {
      nextState: closeRes.nextState,
      result: {
        lotIndex: lot.lotIndex,
        alreadyPassed: false,
        passedCount: consensus.passedCount,
        eligibleCount: consensus.eligibleCount,
        closedEarly: true,
        outcome: closeRes.result.outcome,
        winnerName: closeRes.result.winnerName,
        closedAt: closeRes.result.closedAt,
      },
    };
  }

  return {
    nextState: current,
    result: {
      lotIndex: lot.lotIndex,
      alreadyPassed: false,
      passedCount: consensus.passedCount,
      eligibleCount: consensus.eligibleCount,
      closedEarly: false,
    },
  };
}

/**
 * Pure, atomic, idempotent state transition for advancing to the next heroine lot.
 * - Initializes both `auction.currentLot` and `liveBid` synchronously with fresh passes,
 *   reset bidCount, fresh server `initialEndsAt`, and recalculated `minReserveByNeed`.
 */
export function applyAdvanceLotTransition(
  current: RoomState,
  params: {
    uid: string;
    fromLotIndex?: number;
    force?: boolean;
    heroineById: Map<string, Pick<HeroinePublic, 'id' | 'set' | 'popularityTier'> & { name?: string }>;
    serverNowMs: number;
  },
): TransitionOutcome<AdvanceLotResult> {
  const { uid, fromLotIndex, force = false, heroineById, serverNowMs } = params;

  if (!current.players?.[uid]) {
    return { abortReason: 'Player is not authorized in this room.', statusCode: 403 };
  }
  if (current.metadata.status !== 'active') {
    return {
      abortReason: `Room is not active (status: ${current.metadata.status}).`,
      statusCode: 409,
    };
  }
  if (!current.auction || !current.auction.progress) {
    return { abortReason: 'Auction has not been initialized.', statusCode: 409 };
  }

  const currentLot = current.auction.currentLot ?? null;
  const isHost = current.metadata.hostUid === uid;

  // Idempotent guard: if another player/retry already advanced past `fromLotIndex`
  if (fromLotIndex !== undefined && currentLot) {
    if (currentLot.lotIndex > fromLotIndex) {
      return {
        nextState: current,
        result: {
          exhausted: false,
          lotIndex: currentLot.lotIndex,
          reopened: Boolean(currentLot.isReopenedRound),
          alreadyAdvanced: true,
          heroineId: currentLot.heroineId,
          endsAt: currentLot.endsAt,
        },
      };
    }
    if (currentLot.lotIndex < fromLotIndex) {
      return {
        abortReason: `Lot index mismatch (expected ${currentLot.lotIndex}, got ${fromLotIndex}).`,
        statusCode: 409,
      };
    }
  }

  if (currentLot?.status === 'open') {
    return { abortReason: 'Close the current lot before advancing.', statusCode: 409 };
  }

  // Enforce brief reveal window unless host explicitly skips it
  if (
    currentLot?.closedAt !== undefined &&
    !(force && isHost) &&
    serverNowMs < currentLot.closedAt + MULTIPLAYER_LOT_ADVANCE_DELAY_MS
  ) {
    return {
      abortReason: 'Transition reveal delay has not elapsed yet.',
      statusCode: 409,
    };
  }

  const progress = current.auction.progress;
  let nextIdx = progress.currentIndex + 1;
  let nextHeroineId = progress.lotOrder[nextIdx];
  let reopened = false;

  if (!nextHeroineId) {
    const passed = progress.passedHeroineIds ?? [];
    if (needsReopenedPassedLots(current.players) && passed.length > 0) {
      progress.lotOrder = [...passed];
      progress.passedHeroineIds = [];
      progress.currentIndex = 0;
      progress.reopenedPhase = true;
      nextIdx = 0;
      nextHeroineId = progress.lotOrder[0];
      reopened = true;
    } else {
      return {
        nextState: current,
        result: { exhausted: true, lotIndex: -1, reopened: false, alreadyAdvanced: false },
      };
    }
  }

  const heroine = heroineById.get(nextHeroineId);
  if (!heroine) {
    return {
      abortReason: `Heroine ${nextHeroineId} not found in catalogue.`,
      statusCode: 409,
    };
  }

  const isV2 = isQuarterCrRoom(current.metadata);
  const lotDurationMs = current.metadata.lotDurationMs ?? MULTIPLAYER_LOT_DURATION_MS;
  const nextLotIndex = (currentLot?.lotIndex ?? -1) + 1;
  const endsAt = serverNowMs + lotDurationMs;
  progress.currentIndex = nextIdx;

  if (isV2) {
    const remainingBasePricesQuarterCr = computeRemainingBasePricesQuarterCr(progress);
    current.auction.currentLot = {
      lotIndex: nextLotIndex,
      heroineId: heroine.id,
      set: heroine.set,
      status: 'open',
      basePriceQuarterCr: MULTIPLAYER_BASE_PRICE_QUARTER_CR,
      currentPriceQuarterCr: MULTIPLAYER_BASE_PRICE_QUARTER_CR,
      highestBidderUid: null,
      highestBidderStudioName: null,
      bidCount: 0,
      endsAt,
      passedUids: [],
      isReopenedRound: progress.reopenedPhase,
    };

    current.liveBid = buildLiveBidForLot({
      heroine,
      lotIndex: nextLotIndex,
      remainingBasePricesQuarterCr,
      serverNowMs,
      lotDurationMs,
      unitVersion: 2,
    });
  } else {
    const baseHalfCr = crToHalfCr(heroine.popularityTier);
    const remainingBasePricesHalfCr = computeRemainingBasePricesHalfCr(progress, heroineById);

    current.auction.currentLot = {
      lotIndex: nextLotIndex,
      heroineId: heroine.id,
      set: heroine.set,
      status: 'open',
      basePriceHalfCr: baseHalfCr,
      currentPriceHalfCr: baseHalfCr,
      highestBidderUid: null,
      highestBidderStudioName: null,
      bidCount: 0,
      endsAt,
      passedUids: [],
      isReopenedRound: progress.reopenedPhase,
    };

    current.liveBid = buildLiveBidForLot({
      heroine,
      lotIndex: nextLotIndex,
      remainingBasePricesHalfCr,
      serverNowMs,
      lotDurationMs,
      unitVersion: 1,
    });
  }

  appendActivityEvent(current, {
    id: `lot_${nextLotIndex}_started`,
    type: 'NEXT_HEROINE_STARTED',
    lotIndex: nextLotIndex,
    heroineId: heroine.id,
    heroineName: heroine.name ?? heroine.id,
    at: serverNowMs,
    message: `Lot ${nextLotIndex + 1} opened: ${heroine.name ?? heroine.id}${
      progress.reopenedPhase ? ' (reopened)' : ''
    }.`,
  });

  return {
    nextState: current,
    result: {
      exhausted: false,
      lotIndex: nextLotIndex,
      reopened,
      alreadyAdvanced: false,
      heroineId: heroine.id,
      endsAt,
    },
  };
}

function openLotInRoom(params: {
  current: RoomState;
  heroine: Pick<HeroinePublic, 'id' | 'set' | 'popularityTier'> & { name?: string };
  lotIndex: number;
  serverNowMs: number;
}): { endsAt: number } {
  const { current, heroine, lotIndex, serverNowMs } = params;
  const isV2 = isQuarterCrRoom(current.metadata);
  const lotDurationMs = current.metadata.lotDurationMs ?? MULTIPLAYER_LOT_DURATION_MS;
  const endsAt = serverNowMs + lotDurationMs;
  const progress = current.auction!.progress!;

  if (isV2) {
    const remainingBasePricesQuarterCr = computeRemainingBasePricesQuarterCr(progress);
    current.auction!.currentLot = {
      lotIndex,
      heroineId: heroine.id,
      set: heroine.set,
      status: 'open',
      basePriceQuarterCr: MULTIPLAYER_BASE_PRICE_QUARTER_CR,
      currentPriceQuarterCr: MULTIPLAYER_BASE_PRICE_QUARTER_CR,
      highestBidderUid: null,
      highestBidderStudioName: null,
      bidCount: 0,
      endsAt,
      passedUids: [],
      isReopenedRound: progress.reopenedPhase,
    };

    current.liveBid = buildLiveBidForLot({
      heroine,
      lotIndex,
      remainingBasePricesQuarterCr,
      serverNowMs,
      lotDurationMs,
      unitVersion: 2,
    });
  } else {
    const baseHalfCr = crToHalfCr(heroine.popularityTier);
    current.auction!.currentLot = {
      lotIndex,
      heroineId: heroine.id,
      set: heroine.set,
      status: 'open',
      basePriceHalfCr: baseHalfCr,
      currentPriceHalfCr: baseHalfCr,
      highestBidderUid: null,
      highestBidderStudioName: null,
      bidCount: 0,
      endsAt,
      passedUids: [],
      isReopenedRound: progress.reopenedPhase,
    };

    current.liveBid = buildLiveBidForLot({
      heroine,
      lotIndex,
      remainingBasePricesHalfCr: [],
      serverNowMs,
      lotDurationMs,
      unitVersion: 1,
    });
  }

  return { endsAt };
}

/**
 * Host-only atomic transition to SKIP the current heroine lot (voiding any current bids
 * with zero purse deduction and preventing the skipped heroine from reappearing).
 */
export function applySkipHeroineTransition(
  current: RoomState,
  params: {
    uid: string;
    requestedLotIndex?: number;
    heroineName?: string;
    heroineById: Map<string, Pick<HeroinePublic, 'id' | 'set' | 'popularityTier'> & { name?: string }>;
    serverNowMs: number;
  },
): TransitionOutcome<SkipHeroineResult> {
  const { uid, requestedLotIndex, heroineName, heroineById, serverNowMs } = params;
  if (current.metadata.hostUid !== uid) {
    return { abortReason: 'Only the room host can skip a heroine.', statusCode: 403 };
  }
  if (current.metadata.status !== 'active') {
    return { abortReason: `Room is not active (status: ${current.metadata.status}).`, statusCode: 409 };
  }
  if (!current.auction?.currentLot || !current.auction.progress) {
    return { abortReason: 'Auction lot is not active.', statusCode: 409 };
  }

  syncCurrentLotFromLiveBid(current);
  const lot = current.auction.currentLot;
  const progress = current.auction.progress;

  if (requestedLotIndex !== undefined && requestedLotIndex !== lot.lotIndex) {
    if (requestedLotIndex < lot.lotIndex) {
      const prior = current.auction.completedLots?.[`lot_${requestedLotIndex}`];
      if (prior?.outcome === 'SKIPPED') {
        return {
          nextState: current,
          result: {
            skippedHeroineId: prior.heroineId,
            skippedLotIndex: requestedLotIndex,
            voidedBidCount: prior.bidCount,
            voidedStudioName: prior.winnerStudioName,
            exhausted: false,
            nextLotIndex: lot.lotIndex,
            nextHeroineId: lot.heroineId,
            alreadySkipped: true,
          },
        };
      }
      return { abortReason: 'Duplicate or stale skip request — lot already finalized.', statusCode: 409 };
    }
    return { abortReason: `Lot index mismatch (expected ${lot.lotIndex}, got ${requestedLotIndex}).`, statusCode: 409 };
  }

  if (lot.status === 'closed') {
    return { abortReason: 'Current lot is already closed.', statusCode: 409 };
  }

  const voidedBidCount = lot.bidCount;
  const voidedStudioName = lot.highestBidderStudioName;
  const label = heroineName ?? heroineById.get(lot.heroineId)?.name ?? lot.heroineId;

  // Record SKIPPED without deducting any purse or awarding the heroine
  lot.status = 'closed';
  lot.closedAt = serverNowMs;
  lot.outcome = 'SKIPPED';
  const liveCore = getLiveBidCore(current.liveBid);
  if (liveCore && liveCore.lotIndex === lot.lotIndex) {
    liveCore.status = 'closed';
  }

  if (!current.auction.completedLots) current.auction.completedLots = {};
  current.auction.completedLots[`lot_${lot.lotIndex}`] = {
    lotIndex: lot.lotIndex,
    heroineId: lot.heroineId,
    set: lot.set,
    outcome: 'SKIPPED',
    ...(isQuarterCrRoom(current.metadata) ? { finalPriceQuarterCr: 0 } : { finalPriceHalfCr: 0 }),
    winnerUid: null,
    winnerStudioName: null,
    bidCount: voidedBidCount,
    closedAt: serverNowMs,
    ...(lot.isReopenedRound ? { isReopenedRound: true } : {}),
  };

  progress.processedCount = (progress.processedCount ?? 0) + 1;
  progress.skippedHeroineIds = Array.from(new Set([...(progress.skippedHeroineIds ?? []), lot.heroineId]));
  progress.passedHeroineIds = (progress.passedHeroineIds ?? []).filter((id) => id !== lot.heroineId);

  appendActivityEvent(current, {
    id: `lot_${lot.lotIndex}_skipped`,
    type: 'HEROINE_SKIPPED',
    lotIndex: lot.lotIndex,
    heroineId: lot.heroineId,
    heroineName: label,
    at: serverNowMs,
    message:
      voidedBidCount > 0 && voidedStudioName
        ? `Host skipped ${label} (${voidedStudioName}'s bid voided, zero purse deducted).`
        : `Host skipped ${label}.`,
  });

  // Immediately advance to the next remaining heroine in the shuffled order
  let nextIdx = progress.currentIndex + 1;
  let nextHeroineId = progress.lotOrder[nextIdx];
  if (!nextHeroineId) {
    const passed = progress.passedHeroineIds ?? [];
    if (needsReopenedPassedLots(current.players) && passed.length > 0) {
      progress.lotOrder = [...passed];
      progress.passedHeroineIds = [];
      progress.currentIndex = 0;
      progress.reopenedPhase = true;
      nextIdx = 0;
      nextHeroineId = progress.lotOrder[0];
    } else {
      return {
        nextState: current,
        result: {
          skippedHeroineId: lot.heroineId,
          skippedLotIndex: lot.lotIndex,
          voidedBidCount,
          voidedStudioName,
          exhausted: true,
          nextLotIndex: -1,
          alreadySkipped: false,
        },
      };
    }
  }

  const nextHeroine = heroineById.get(nextHeroineId);
  if (!nextHeroine) {
    return { abortReason: `Next heroine ${nextHeroineId} not found in catalogue.`, statusCode: 409 };
  }

  const nextLotIndex = lot.lotIndex + 1;
  progress.currentIndex = nextIdx;
  openLotInRoom({ current, heroine: nextHeroine, lotIndex: nextLotIndex, serverNowMs });

  appendActivityEvent(current, {
    id: `lot_${nextLotIndex}_started`,
    type: 'NEXT_HEROINE_STARTED',
    lotIndex: nextLotIndex,
    heroineId: nextHeroine.id,
    heroineName: nextHeroine.name ?? nextHeroine.id,
    at: serverNowMs,
    message: `Lot ${nextLotIndex + 1} opened: ${nextHeroine.name ?? nextHeroine.id}.`,
  });

  return {
    nextState: current,
    result: {
      skippedHeroineId: lot.heroineId,
      skippedLotIndex: lot.lotIndex,
      voidedBidCount,
      voidedStudioName,
      exhausted: false,
      nextLotIndex,
      nextHeroineId: nextHeroine.id,
      alreadySkipped: false,
    },
  };
}

/**
 * Host-only atomic transition to SKIP the entire current auction set (voiding any
 * bids on the active lot and skipping every remaining heroine in `targetSet`).
 */
export function applySkipSetTransition(
  current: RoomState,
  params: {
    uid: string;
    targetSet?: AuctionSet;
    heroineById: Map<string, Pick<HeroinePublic, 'id' | 'set' | 'popularityTier'> & { name?: string }>;
    serverNowMs: number;
  },
): TransitionOutcome<SkipSetResult> {
  const { uid, targetSet, heroineById, serverNowMs } = params;
  if (current.metadata.hostUid !== uid) {
    return { abortReason: 'Only the room host can skip an entire set.', statusCode: 403 };
  }
  if (current.metadata.status !== 'active') {
    return { abortReason: `Room is not active (status: ${current.metadata.status}).`, statusCode: 409 };
  }
  if (!current.auction?.currentLot || !current.auction.progress) {
    return { abortReason: 'Auction lot is not active.', statusCode: 409 };
  }

  syncCurrentLotFromLiveBid(current);
  const lot = current.auction.currentLot;
  const progress = current.auction.progress;
  const activeSet = targetSet ?? lot.set;

  if (lot.set !== activeSet) {
    return {
      abortReason: `Active set is ${lot.set}, cannot skip ${activeSet}.`,
      statusCode: 409,
    };
  }
  if (lot.status === 'closed') {
    return { abortReason: 'Current lot is already closed.', statusCode: 409 };
  }

  if (!current.auction.completedLots) current.auction.completedLots = {};
  const skippedHeroineIds: string[] = [];
  const voidedBidCount = lot.bidCount;

  // 1. Mark currently open lot as SKIPPED without deducting purse
  lot.status = 'closed';
  lot.closedAt = serverNowMs;
  lot.outcome = 'SKIPPED';
  const liveCore = getLiveBidCore(current.liveBid);
  if (liveCore && liveCore.lotIndex === lot.lotIndex) {
    liveCore.status = 'closed';
  }
  current.auction.completedLots[`lot_${lot.lotIndex}`] = {
    lotIndex: lot.lotIndex,
    heroineId: lot.heroineId,
    set: lot.set,
    outcome: 'SKIPPED',
    ...(isQuarterCrRoom(current.metadata) ? { finalPriceQuarterCr: 0 } : { finalPriceHalfCr: 0 }),
    winnerUid: null,
    winnerStudioName: null,
    bidCount: voidedBidCount,
    closedAt: serverNowMs,
    ...(lot.isReopenedRound ? { isReopenedRound: true } : {}),
  };
  skippedHeroineIds.push(lot.heroineId);
  progress.processedCount = (progress.processedCount ?? 0) + 1;

  // 2. Skip all subsequent remaining heroines belonging to `activeSet`
  let cursorLotIndex = lot.lotIndex;
  let nextIdx = progress.currentIndex + 1;
  while (nextIdx < progress.lotOrder.length) {
    const candidateId = progress.lotOrder[nextIdx];
    const h = heroineById.get(candidateId);
    if (!h || h.set !== activeSet) break;

    cursorLotIndex += 1;
    current.auction.completedLots[`lot_${cursorLotIndex}`] = {
      lotIndex: cursorLotIndex,
      heroineId: candidateId,
      set: activeSet,
      outcome: 'SKIPPED',
      ...(isQuarterCrRoom(current.metadata) ? { finalPriceQuarterCr: 0 } : { finalPriceHalfCr: 0 }),
      winnerUid: null,
      winnerStudioName: null,
      bidCount: 0,
      closedAt: serverNowMs,
      ...(progress.reopenedPhase ? { isReopenedRound: true } : {}),
    };
    skippedHeroineIds.push(candidateId);
    progress.processedCount = (progress.processedCount ?? 0) + 1;
    nextIdx += 1;
  }

  const skippedSetLookup = new Set(skippedHeroineIds);
  progress.skippedHeroineIds = Array.from(
    new Set([...(progress.skippedHeroineIds ?? []), ...skippedHeroineIds]),
  );
  progress.passedHeroineIds = (progress.passedHeroineIds ?? []).filter(
    (id) => !skippedSetLookup.has(id) && heroineById.get(id)?.set !== activeSet,
  );

  appendActivityEvent(current, {
    id: `set_skipped_${lot.lotIndex}_${activeSet.replace(/\s+/g, '_')}`,
    type: 'SET_SKIPPED',
    lotIndex: lot.lotIndex,
    heroineId: lot.heroineId,
    at: serverNowMs,
    message: `Host skipped ${skippedHeroineIds.length} remaining heroine(s) in ${activeSet}${
      voidedBidCount > 0 ? ' (current bids voided)' : ''
    }.`,
  });

  // 3. Advance to the first heroine of the next set (or reopened/exhausted state)
  let nextHeroineId = progress.lotOrder[nextIdx];
  if (!nextHeroineId) {
    const passed = progress.passedHeroineIds ?? [];
    if (needsReopenedPassedLots(current.players) && passed.length > 0) {
      progress.lotOrder = [...passed];
      progress.passedHeroineIds = [];
      progress.currentIndex = 0;
      progress.reopenedPhase = true;
      nextIdx = 0;
      nextHeroineId = progress.lotOrder[0];
    } else {
      progress.currentIndex = progress.lotOrder.length;
      return {
        nextState: current,
        result: {
          skippedSet: activeSet,
          skippedCount: skippedHeroineIds.length,
          skippedHeroineIds,
          voidedBidCount,
          exhausted: true,
          nextLotIndex: -1,
        },
      };
    }
  }

  const nextHeroine = heroineById.get(nextHeroineId);
  if (!nextHeroine) {
    return { abortReason: `Next heroine ${nextHeroineId} not found in catalogue.`, statusCode: 409 };
  }

  const nextLotIndex = cursorLotIndex + 1;
  progress.currentIndex = nextIdx;
  openLotInRoom({ current, heroine: nextHeroine, lotIndex: nextLotIndex, serverNowMs });

  appendActivityEvent(current, {
    id: `lot_${nextLotIndex}_started`,
    type: 'NEXT_HEROINE_STARTED',
    lotIndex: nextLotIndex,
    heroineId: nextHeroine.id,
    heroineName: nextHeroine.name ?? nextHeroine.id,
    at: serverNowMs,
    message: `Lot ${nextLotIndex + 1} opened (${nextHeroine.set}): ${nextHeroine.name ?? nextHeroine.id}.`,
  });

  return {
    nextState: current,
    result: {
      skippedSet: activeSet,
      skippedCount: skippedHeroineIds.length,
      skippedHeroineIds,
      voidedBidCount,
      exhausted: false,
      nextLotIndex,
      nextHeroineId: nextHeroine.id,
    },
  };
}

/**
 * Pure helper that reconstructs current-lot Activity Centre events (active highest bid
 * and all individual PASSes) strictly from authoritative Firebase lot/liveBid state.
 * Used on initial mount and after browser refresh/reconnect so recent lot activity
 * recovers immediately without needing a client-writable activity log in RTDB.
 */
export function reconstructLotActivityEvents(params: {
  lot: Pick<
    CurrentLotState,
    | 'lotIndex'
    | 'heroineId'
    | 'bidCount'
    | 'currentPriceQuarterCr'
    | 'currentPriceHalfCr'
    | 'highestBidderUid'
    | 'highestBidderStudioName'
    | 'endsAt'
    | 'passedUids'
  >;
  players: Record<string, Pick<RoomPlayer, 'studioName'>>;
  heroineName?: string;
  lastBidAt?: number;
  unitVersion?: 1 | 2;
}): Record<string, ActivityEvent> {
  const { lot, players, heroineName, lastBidAt = 0, unitVersion } = params;
  const events: Record<string, ActivityEvent> = {};
  const label = heroineName ?? lot.heroineId;
  const baseAt = lastBidAt > 0 ? lastBidAt : Math.max(0, lot.endsAt - MULTIPLAYER_LOT_DURATION_MS);
  const isV2 = unitVersion === 2 || lot.currentPriceQuarterCr !== undefined;

  if (lot.bidCount > 0 && lot.highestBidderUid && lot.highestBidderStudioName) {
    const id = `lot_${lot.lotIndex}_bid_${lot.bidCount}`;
    const leadChanged = lot.bidCount > 1;
    if (isV2) {
      const priceQ = getLotCurrentPriceQuarterCr(lot, 2);
      events[id] = {
        id,
        type: leadChanged ? 'HIGHEST_BIDDER_CHANGED' : 'BID_PLACED',
        lotIndex: lot.lotIndex,
        uid: lot.highestBidderUid,
        studioName: lot.highestBidderStudioName,
        heroineId: lot.heroineId,
        heroineName: label,
        amountQuarterCr: priceQ,
        at: baseAt,
        message: leadChanged
          ? `${lot.highestBidderStudioName} leads at ₹${formatQuarterCr(priceQ)} Cr for ${label}.`
          : `${lot.highestBidderStudioName} bid ₹${formatQuarterCr(priceQ)} Cr on ${label}.`,
      };
    } else {
      const priceHalf = lot.currentPriceHalfCr ?? 2;
      events[id] = {
        id,
        type: leadChanged ? 'HIGHEST_BIDDER_CHANGED' : 'BID_PLACED',
        lotIndex: lot.lotIndex,
        uid: lot.highestBidderUid,
        studioName: lot.highestBidderStudioName,
        heroineId: lot.heroineId,
        heroineName: label,
        amountHalfCr: priceHalf,
        at: baseAt,
        message: leadChanged
          ? `${lot.highestBidderStudioName} leads at ₹${formatHalfCr(priceHalf)} Cr for ${label}.`
          : `${lot.highestBidderStudioName} bid ₹${formatHalfCr(priceHalf)} Cr on ${label}.`,
      };
    }
  }

  for (const passUid of lot.passedUids ?? []) {
    const id = `lot_${lot.lotIndex}_pass_${passUid}`;
    const studioName = players[passUid]?.studioName ?? passUid;
    events[id] = {
      id,
      type: 'PLAYER_PASSED',
      lotIndex: lot.lotIndex,
      uid: passUid,
      studioName,
      heroineId: lot.heroineId,
      heroineName: label,
      at: baseAt,
      message: `${studioName} passed on ${label}.`,
    };
  }

  return events;
}
