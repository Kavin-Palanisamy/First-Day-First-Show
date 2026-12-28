import {
  ref,
  runTransaction,
  serverTimestamp,
  set,
  type Database,
} from 'firebase/database';
import {
  MULTIPLAYER_MAX_SIGNINGS,
  formatHalfCr,
  formatQuarterCr,
  getLiveBidCore,
  getLiveBidDeadlineMs,
  getLiveBidPasses,
  getLotCurrentPriceQuarterCr,
  getNextBidHalfCr,
  getNextBidQuarterCr,
  getPlayerPurseQuarterCr,
  isQuarterCrRoom,
} from '../engine/multiplayerRules';
import type { LiveBidCoreState, LiveBidState, RoomMetadata, RoomPlayer } from '../engine/multiplayerTypes';
import { ensureAnonymousUser, getFirebaseClient } from './client';

export interface DirectBidTimings {
  authMs: number;
  clickToTxStartMs: number;
  txMs: number;
  totalClientMs: number;
}

export interface BidPerfEntry {
  correlationKey: string;
  lotIndex: number;
  bidCount: number;
  clickToTxStartMs?: number;
  txMs?: number;
  totalConfirmMs?: number;
  listenerArrivalMs?: number;
  reactUpdateMs?: number;
  otherPlayerVisibilityMs?: number;
  payloadBytes?: number;
}

const perfLog = new Map<string, BidPerfEntry>();
const MAX_PERF_ENTRIES = 50;

function upsertPerf(lotIndex: number, bidCount: number, patch: Partial<BidPerfEntry>): BidPerfEntry {
  const correlationKey = `lot_${lotIndex}_b_${bidCount}`;
  const prev = perfLog.get(correlationKey) ?? { correlationKey, lotIndex, bidCount };
  const next = { ...prev, ...patch };
  perfLog.set(correlationKey, next);
  if (perfLog.size > MAX_PERF_ENTRIES) {
    const oldest = perfLog.keys().next().value;
    if (oldest) perfLog.delete(oldest);
  }
  return next;
}

export function recordListenerUpdatePerf(params: {
  lotIndex: number;
  bidCount: number;
  receivedAtPerfMs: number;
  serverLastBidAt: number;
  serverTimeOffsetMs: number;
  payloadBytes?: number;
}): BidPerfEntry {
  const estClientCommittedMs =
    params.serverLastBidAt > 0
      ? Date.now() - (Date.now() + params.serverTimeOffsetMs - params.serverLastBidAt)
      : 0;
  const visibilityMs =
    params.serverLastBidAt > 0
      ? Math.max(0, Math.round((Date.now() + params.serverTimeOffsetMs - params.serverLastBidAt) * 100) / 100)
      : undefined;
  void estClientCommittedMs;
  return upsertPerf(params.lotIndex, params.bidCount, {
    listenerArrivalMs: Math.round(params.receivedAtPerfMs * 100) / 100,
    ...(visibilityMs !== undefined ? { otherPlayerVisibilityMs: visibilityMs } : {}),
    ...(params.payloadBytes !== undefined ? { payloadBytes: params.payloadBytes } : {}),
  });
}

export function recordReactRenderPerf(params: {
  lotIndex: number;
  bidCount: number;
  listenerReceivedPerfMs: number;
}): BidPerfEntry | null {
  if (params.bidCount <= 0 || params.listenerReceivedPerfMs <= 0) return null;
  const reactUpdateMs = Math.max(
    0,
    Math.round((performance.now() - params.listenerReceivedPerfMs) * 100) / 100,
  );
  return upsertPerf(params.lotIndex, params.bidCount, { reactUpdateMs });
}

export function getBidPerfTelemetry(): BidPerfEntry[] {
  return Array.from(perfLog.values());
}

export interface DirectBidResult {
  lotIndex: number;
  amountQuarterCr?: number;
  amountHalfCr: number;
  bidCount: number;
  timings: DirectBidTimings;
}

export interface DirectPassResult {
  lotIndex: number;
  alreadyPassed: boolean;
  totalClientMs: number;
}

export class LiveBidError extends Error {
  code: 'PRICE_CHANGED' | 'LOT_CLOSED' | 'EXPIRED' | 'REJECTED' | 'PERMISSION_DENIED' | 'ALREADY_PASSED' | 'NETWORK';
  currentPriceQuarterCr?: number;
  currentPriceHalfCr?: number;

  constructor(
    code: LiveBidError['code'],
    message: string,
    currentPriceQuarterCr?: number,
    currentPriceHalfCr?: number,
  ) {
    super(message);
    this.code = code;
    this.currentPriceQuarterCr = currentPriceQuarterCr;
    this.currentPriceHalfCr = currentPriceHalfCr;
  }
}

/**
 * Direct Firebase RTDB transaction for `rooms/{roomCode}/liveBid/bidState`.
 * Operates exclusively on `bidState` so bids never erase or overwrite independent
 * `rooms/{roomCode}/liveBid/passes/{uid}` records and works for any player count.
 *
 * Concurrency & price-safety:
 * - Captures `expectedAmountQuarterCr` / `expectedAmountHalfCr` and `expectedBidCount`
 *   at the moment the user clicks SIGN.
 * - If another player modifies the price or bidCount before this transaction commits,
 *   cleanly aborts with `PRICE_CHANGED` instead of silently increasing the player's bid!
 */
export async function placeDirectBid(params: {
  roomCode: string;
  metadata: RoomMetadata;
  player: RoomPlayer;
  expectedLotIndex: number;
  expectedAmountQuarterCr?: number;
  expectedAmountHalfCr?: number;
  expectedBidCount: number;
  serverTimeOffsetMs: number;
  passes?: Record<string, true>;
  dbOverride?: Database;
  uidOverride?: string;
}): Promise<DirectBidResult> {
  const startTotal = performance.now();
  const {
    roomCode,
    metadata,
    player,
    expectedLotIndex,
    expectedAmountQuarterCr,
    expectedAmountHalfCr,
    expectedBidCount,
    serverTimeOffsetMs,
    passes,
    dbOverride,
    uidOverride,
  } = params;

  const isV2 = isQuarterCrRoom(metadata);

  let uid = uidOverride;
  let authMs = 0;
  if (!uid) {
    const authRes = await ensureAnonymousUser();
    uid = authRes.user.uid;
    authMs = authRes.tokenMs;
  }

  if (passes?.[uid]) {
    throw new LiveBidError('REJECTED', 'You passed on this lot.');
  }

  const db = dbOverride ?? getFirebaseClient().db;
  const bidStateRef = ref(db, `rooms/${roomCode}/liveBid/bidState`);

  let abortReason: { code: LiveBidError['code']; message: string; priceQ?: number; priceHalf?: number } | null = null;
  let acceptedBidCount = expectedBidCount + 1;
  let acceptedPriceQuarterCr = expectedAmountQuarterCr ?? 0;
  let acceptedPriceHalfCr = expectedAmountHalfCr ?? 0;

  const txStart = performance.now();
  const clickToTxStartMs = Math.round((txStart - startTotal) * 100) / 100;
  try {
    const tx = await runTransaction(bidStateRef, (current: LiveBidCoreState | null) => {
      abortReason = null;

      if (!current) {
        abortReason = { code: 'LOT_CLOSED', message: 'Active lot is not available yet.' };
        return undefined;
      }
      if (metadata.status !== 'active' || current.status !== 'open') {
        abortReason = { code: 'LOT_CLOSED', message: 'Lot is already closed.' };
        return undefined;
      }
      if (current.lotIndex !== expectedLotIndex) {
        abortReason = { code: 'LOT_CLOSED', message: 'Auction moved to another heroine.' };
        return undefined;
      }

      const txIsV2 = isV2 || current.currentPriceQuarterCr !== undefined;

      // Abort cleanly if another studio placed a bid since click — never silently overbid
      if (current.bidCount !== expectedBidCount) {
        if (txIsV2) {
          const curQ = getLotCurrentPriceQuarterCr(current, 2);
          const latestNextQ = getNextBidQuarterCr(curQ, Boolean(current.highestBidderUid));
          abortReason = {
            code: 'PRICE_CHANGED',
            message: `Price updated to ₹${formatQuarterCr(curQ)} Cr — confirm ₹${formatQuarterCr(latestNextQ)} Cr to bid.`,
            priceQ: curQ,
          };
        } else {
          const curHalf = current.currentPriceHalfCr ?? 2;
          const latestNext = getNextBidHalfCr(
            curHalf,
            current.basePriceHalfCr ?? 2,
            Boolean(current.highestBidderUid),
          );
          abortReason = {
            code: 'PRICE_CHANGED',
            message: `Price updated to ₹${formatHalfCr(curHalf)} Cr — confirm ₹${formatHalfCr(latestNext)} Cr to bid.`,
            priceHalf: curHalf,
          };
        }
        return undefined;
      }

      const estServerNow = Date.now() + serverTimeOffsetMs;
      const deadline = getLiveBidDeadlineMs(current, metadata.lotDurationMs);
      if (estServerNow >= deadline) {
        abortReason = { code: 'EXPIRED', message: 'Bidding deadline has passed.' };
        return undefined;
      }

      if (player.locked) {
        abortReason = { code: 'REJECTED', message: 'Your squad is locked.' };
        return undefined;
      }
      const signedCount = player.signedCount ?? player.signedIds?.length ?? 0;
      if (signedCount >= MULTIPLAYER_MAX_SIGNINGS) {
        abortReason = { code: 'REJECTED', message: `Squad full (${MULTIPLAYER_MAX_SIGNINGS}/${MULTIPLAYER_MAX_SIGNINGS}).` };
        return undefined;
      }
      if (current.highestBidderUid === uid) {
        abortReason = { code: 'REJECTED', message: "You're already leading." };
        return undefined;
      }

      if (txIsV2) {
        const curQ = getLotCurrentPriceQuarterCr(current, 2);
        const requiredNextQ = getNextBidQuarterCr(curQ, Boolean(current.highestBidderUid));
        if (expectedAmountQuarterCr !== undefined && requiredNextQ !== expectedAmountQuarterCr) {
          abortReason = {
            code: 'PRICE_CHANGED',
            message: `Bid step changed — next valid bid is ₹${formatQuarterCr(requiredNextQ)} Cr.`,
            priceQ: curQ,
          };
          return undefined;
        }

        const need = Math.max(0, 14 - signedCount);
        const reserveQ = current.minReserveByNeedQuarterCr?.[String(need)] ?? 0;
        const purseQ = getPlayerPurseQuarterCr(player, 2);
        if (purseQ < requiredNextQ) {
          abortReason = {
            code: 'REJECTED',
            message: `Insufficient purse (₹${formatQuarterCr(purseQ)} Cr left).`,
          };
          return undefined;
        }
        if (purseQ - requiredNextQ < reserveQ) {
          abortReason = {
            code: 'REJECTED',
            message: `Keep ₹${formatQuarterCr(reserveQ)} Cr reserve for ${need} mandatory slot(s).`,
          };
          return undefined;
        }

        acceptedBidCount = current.bidCount + 1;
        acceptedPriceQuarterCr = requiredNextQ;
        acceptedPriceHalfCr = Math.round(requiredNextQ / 2);

        return {
          ...current,
          currentPriceQuarterCr: requiredNextQ,
          highestBidderUid: uid,
          highestBidderStudioName: player.studioName,
          bidCount: acceptedBidCount,
          lastBidAt: serverTimestamp() as unknown as number,
        };
      }

      const curHalf = current.currentPriceHalfCr ?? 2;
      const requiredNext = getNextBidHalfCr(
        curHalf,
        current.basePriceHalfCr ?? 2,
        Boolean(current.highestBidderUid),
      );
      if (expectedAmountHalfCr !== undefined && requiredNext !== expectedAmountHalfCr) {
        abortReason = {
          code: 'PRICE_CHANGED',
          message: `Bid step changed — next valid bid is ₹${formatHalfCr(requiredNext)} Cr.`,
          priceHalf: curHalf,
        };
        return undefined;
      }

      const need = Math.max(0, 14 - signedCount);
      const reserveHalfCr = current.minReserveByNeed?.[String(need)] ?? 0;
      const purseHalf = player.purseHalfCr ?? 0;
      if (purseHalf < requiredNext) {
        abortReason = {
          code: 'REJECTED',
          message: `Insufficient purse (₹${formatHalfCr(purseHalf)} Cr left).`,
        };
        return undefined;
      }
      if (purseHalf - requiredNext < reserveHalfCr) {
        abortReason = {
          code: 'REJECTED',
          message: `Keep ₹${formatHalfCr(reserveHalfCr)} Cr reserve for ${need} mandatory slot(s).`,
        };
        return undefined;
      }

      acceptedBidCount = current.bidCount + 1;
      acceptedPriceHalfCr = requiredNext;

      return {
        ...current,
        currentPriceHalfCr: requiredNext,
        highestBidderUid: uid,
        highestBidderStudioName: player.studioName,
        bidCount: acceptedBidCount,
        lastBidAt: serverTimestamp() as unknown as number,
      };
    });

    const txMs = Math.round((performance.now() - txStart) * 100) / 100;
    const totalClientMs = Math.round((performance.now() - startTotal) * 100) / 100;

    if (!tx.committed) {
      if (abortReason !== null) {
        const reason: { code: LiveBidError['code']; message: string; priceQ?: number; priceHalf?: number } = abortReason;
        throw new LiveBidError(reason.code, reason.message, reason.priceQ, reason.priceHalf);
      }
      throw new LiveBidError('REJECTED', 'Bid was not accepted. Please retry.');
    }

    upsertPerf(expectedLotIndex, acceptedBidCount, {
      clickToTxStartMs,
      txMs,
      totalConfirmMs: totalClientMs,
    });

    return {
      lotIndex: expectedLotIndex,
      ...(isV2 ? { amountQuarterCr: acceptedPriceQuarterCr } : {}),
      amountHalfCr: acceptedPriceHalfCr,
      bidCount: acceptedBidCount,
      timings: {
        authMs,
        clickToTxStartMs,
        txMs,
        totalClientMs,
      },
    };
  } catch (err) {
    if (err instanceof LiveBidError) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    if (/PERMISSION_DENIED/i.test(msg)) {
      throw new LiveBidError('PERMISSION_DENIED', 'Bid rejected by database security rules.');
    }
    throw new LiveBidError('NETWORK', msg);
  }
}

/**
 * Direct Firebase RTDB write to `rooms/{roomCode}/liveBid/passes/{uid}`.
 * Enforces write-once per player per open lot via RTDB Security Rules.
 */
export async function submitDirectPass(params: {
  roomCode: string;
  liveBid: LiveBidState | LiveBidCoreState;
  player: RoomPlayer;
  dbOverride?: Database;
  uidOverride?: string;
}): Promise<DirectPassResult> {
  const start = performance.now();
  const { roomCode, liveBid, player, dbOverride, uidOverride } = params;

  let uid = uidOverride;
  if (!uid) {
    const authRes = await ensureAnonymousUser();
    uid = authRes.user.uid;
  }

  const core = getLiveBidCore(liveBid);
  const passes = getLiveBidPasses(liveBid);
  if (!core || core.status !== 'open') {
    throw new LiveBidError('LOT_CLOSED', 'Lot is already closed.');
  }
  if (core.highestBidderUid === uid) {
    throw new LiveBidError('REJECTED', 'You are leading — cannot pass while highest bidder.');
  }
  if (player.locked) {
    throw new LiveBidError('REJECTED', 'Your squad is locked.');
  }
  const signedCount = player.signedCount ?? player.signedIds?.length ?? 0;
  if (signedCount >= MULTIPLAYER_MAX_SIGNINGS) {
    throw new LiveBidError('REJECTED', `Squad full (${MULTIPLAYER_MAX_SIGNINGS}/${MULTIPLAYER_MAX_SIGNINGS}).`);
  }
  if (passes?.[uid]) {
    return {
      lotIndex: core.lotIndex,
      alreadyPassed: true,
      totalClientMs: Math.round((performance.now() - start) * 100) / 100,
    };
  }

  const db = dbOverride ?? getFirebaseClient().db;
  const passRef = ref(db, `rooms/${roomCode}/liveBid/passes/${uid}`);

  try {
    await set(passRef, true);
    return {
      lotIndex: core.lotIndex,
      alreadyPassed: false,
      totalClientMs: Math.round((performance.now() - start) * 100) / 100,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/PERMISSION_DENIED/i.test(msg)) {
      throw new LiveBidError(
        'PERMISSION_DENIED',
        'Pass rejected (lot may have closed, expired, or you already passed).',
      );
    }
    throw new LiveBidError('NETWORK', msg);
  }
}
