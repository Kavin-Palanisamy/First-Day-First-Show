import { AUCTION_SET_ORDER, type HeroinePublic } from './heroineTypes';
import type {
  CompletedLotRecord,
  CurrentLotState,
  LeaderboardEntry,
  LiveBidCoreState,
  LiveBidState,
  RoomMetadata,
  RoomPlayer,
} from './multiplayerTypes';

export const MULTIPLAYER_MIN_PLAYERS_TO_START = 2;
export const MULTIPLAYER_STARTING_PURSE_CR = 100;
export const MULTIPLAYER_STARTING_PURSE_HALF_CR = 200; // Legacy v1: ₹100 Cr in integer half-Cr units
export const MULTIPLAYER_STARTING_PURSE_QUARTER_CR = 400; // v2: ₹100 Cr in integer quarter-Cr units
export const MULTIPLAYER_BASE_PRICE_QUARTER_CR = 4; // v2: ₹1.00 Cr base price
export const MULTIPLAYER_CURRENT_UNIT_VERSION = 2 as const;
export const MULTIPLAYER_MIN_SIGNINGS = 15;
export const MULTIPLAYER_MAX_SIGNINGS = 20;
export const MULTIPLAYER_LOT_DURATION_MS = 10_000;
export const ALLOWED_LOT_DURATION_SECONDS = [5, 10, 15, 20] as const;
export const ALLOWED_LOT_DURATION_MS = [5000, 10000, 15000, 20000] as const;

export function isValidLotDurationMs(ms: number): boolean {
  return (ALLOWED_LOT_DURATION_MS as readonly number[]).includes(ms);
}

export function normalizeLotDurationMs(secondsOrMs?: number, strict = false): number {
  if (secondsOrMs === undefined || secondsOrMs === null) {
    return MULTIPLAYER_LOT_DURATION_MS;
  }
  if (typeof secondsOrMs !== 'number' || !Number.isFinite(secondsOrMs)) {
    throw new Error('Invalid lot timer duration.');
  }
  const ms = secondsOrMs >= 1000 ? Math.round(secondsOrMs) : Math.round(secondsOrMs * 1000);
  if (isValidLotDurationMs(ms)) {
    return ms;
  }
  if (strict) {
    throw new Error('Allowed auction timers are strictly 5, 10, 15, or 20 seconds.');
  }
  throw new Error('Allowed auction timers are strictly 5, 10, 15, or 20 seconds.');
}

export function getLiveBidCore(
  liveBid: LiveBidState | LiveBidCoreState | null | undefined,
): LiveBidCoreState | null {
  if (!liveBid) return null;
  if ('bidState' in liveBid && liveBid.bidState) {
    return liveBid.bidState;
  }
  return liveBid as LiveBidCoreState;
}

export function getLiveBidPasses(
  liveBid: (LiveBidState | (LiveBidCoreState & { passes?: Record<string, true> })) | null | undefined,
): Record<string, true> | undefined {
  if (!liveBid) return undefined;
  return liveBid.passes;
}

/**
 * Deterministic-capable Fisher-Yates shuffle within each of the 5 auction sets.
 * Preserves the exact 5-set progression order while randomizing heroine order per set.
 */
export function shuffleHeroinesBySet<T extends Pick<HeroinePublic, 'id' | 'set'>>(
  heroines: T[],
  seed?: string,
): { orderedHeroines: T[]; lotOrder: string[]; shuffleSeed: string } {
  const resolvedSeed =
    seed && seed.trim().length > 0 ? seed.trim() : `seed_${generateRoomCode(10)}_${Date.now().toString(36)}`;

  // FNV-1a 32-bit hash -> Mulberry32 PRNG
  let h = 2166136261;
  for (let i = 0; i < resolvedSeed.length; i++) {
    h ^= resolvedSeed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let state = h >>> 0 || 1;
  const nextRand = () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const orderedHeroines: T[] = [];
  const seenIds = new Set<string>();

  for (const setName of AUCTION_SET_ORDER) {
    const bucket = heroines.filter((item) => {
      if (item.set !== setName || seenIds.has(item.id)) return false;
      seenIds.add(item.id);
      return true;
    });
    for (let i = bucket.length - 1; i > 0; i--) {
      const j = Math.floor(nextRand() * (i + 1));
      const tmp = bucket[i];
      bucket[i] = bucket[j];
      bucket[j] = tmp;
    }
    orderedHeroines.push(...bucket);
  }

  return {
    orderedHeroines,
    lotOrder: orderedHeroines.map((item) => item.id),
    shuffleSeed: resolvedSeed,
  };
}
export const MULTIPLAYER_LOT_ADVANCE_DELAY_MS = 1_800;
export const MULTIPLAYER_CLOSE_FAILOVER_DELAY_MS = 1_200;
export const MULTIPLAYER_ADVANCE_FAILOVER_DELAY_MS = 1_200;

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function crToQuarterCr(cr: number): number {
  return Math.round(cr * 4);
}

export function quarterCrToCr(quarterCr: number): number {
  return quarterCr / 4;
}

export function formatQuarterCr(quarterCr: number): string {
  const cr = quarterCrToCr(quarterCr);
  if (quarterCr % 4 === 0) return `${cr}`;
  return cr.toFixed(2);
}

export function formatQuarterCrFixed(quarterCr: number): string {
  return quarterCrToCr(quarterCr).toFixed(2);
}

export function crToHalfCr(cr: number): number {
  return Math.round(cr * 2);
}

export function halfCrToCr(halfCr: number): number {
  return halfCr / 2;
}

export function formatHalfCr(halfCr: number): string {
  const cr = halfCrToCr(halfCr);
  return Number.isInteger(cr) ? `${cr}` : cr.toFixed(1);
}

export function isQuarterCrRoom(metadata?: Pick<RoomMetadata, 'unitVersion'> | null): boolean {
  return metadata?.unitVersion === 2;
}

export function getPlayerPurseQuarterCr(
  player?: Pick<RoomPlayer, 'purseQuarterCr' | 'purseHalfCr'> | null,
  unitVersion?: 1 | 2,
): number {
  if (!player) return 0;
  if (unitVersion === 2 || player.purseQuarterCr !== undefined) {
    return player.purseQuarterCr ?? 0;
  }
  return (player.purseHalfCr ?? 0) * 2;
}

export function getLotCurrentPriceQuarterCr(
  lot?: { currentPriceQuarterCr?: number; currentPriceHalfCr?: number } | null,
  unitVersion?: 1 | 2,
): number {
  if (!lot) return MULTIPLAYER_BASE_PRICE_QUARTER_CR;
  if (unitVersion === 2 || lot.currentPriceQuarterCr !== undefined) {
    return lot.currentPriceQuarterCr ?? MULTIPLAYER_BASE_PRICE_QUARTER_CR;
  }
  return (lot.currentPriceHalfCr ?? 2) * 2;
}

export function getLotBasePriceQuarterCr(
  lot?: { basePriceQuarterCr?: number; basePriceHalfCr?: number } | null,
  unitVersion?: 1 | 2,
): number {
  if (!lot) return MULTIPLAYER_BASE_PRICE_QUARTER_CR;
  if (unitVersion === 2 || lot.basePriceQuarterCr !== undefined) {
    return lot.basePriceQuarterCr ?? MULTIPLAYER_BASE_PRICE_QUARTER_CR;
  }
  return (lot.basePriceHalfCr ?? 2) * 2;
}

export function getCompletedLotFinalPriceQuarterCr(
  record?: { finalPriceQuarterCr?: number; finalPriceHalfCr?: number } | null,
  unitVersion?: 1 | 2,
): number {
  if (!record) return 0;
  if (unitVersion === 2 || record.finalPriceQuarterCr !== undefined) {
    return record.finalPriceQuarterCr ?? 0;
  }
  return (record.finalPriceHalfCr ?? 0) * 2;
}

export function getActivityAmountQuarterCr(
  event?: { amountQuarterCr?: number; amountHalfCr?: number } | null,
  unitVersion?: 1 | 2,
): number | undefined {
  if (!event) return undefined;
  if (event.amountQuarterCr !== undefined) return event.amountQuarterCr;
  if (unitVersion !== 2 && event.amountHalfCr !== undefined) return event.amountHalfCr * 2;
  return undefined;
}

export function getLeaderboardPurseQuarterCr(
  entry?: { remainingPurseQuarterCr?: number; remainingPurseHalfCr?: number } | null,
  unitVersion?: 1 | 2,
): number {
  if (!entry) return 0;
  if (unitVersion === 2 || entry.remainingPurseQuarterCr !== undefined) {
    return entry.remainingPurseQuarterCr ?? 0;
  }
  return (entry.remainingPurseHalfCr ?? 0) * 2;
}

export function generateRoomCode(length = 6): string {
  const bytes = new Uint8Array(length);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let code = '';
  for (let i = 0; i < length; i++) {
    code += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
  }
  return code;
}

export function buildInvitationUrl(origin: string, roomCode: string): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  return `${cleanOrigin}/join/${roomCode.trim().toUpperCase()}`;
}

export function buildWhatsAppShareUrl(roomCode: string, inviteUrl: string): string {
  const text = `Join my First Day First Show — Indian Heroines Auction room (${roomCode})! Open your paddle here: ${inviteUrl}`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

/**
 * Quarter-Cr increment schedule (v2):
 * - Below ₹2 Cr (< 8 quarter-Cr): +₹0.25 Cr (+1)
 * - ₹2 Cr and above (>= 8 quarter-Cr): +₹0.50 Cr (+2)
 */
export function getNextIncrementQuarterCr(currentPriceQuarterCr: number): number {
  return currentPriceQuarterCr < 8 ? 1 : 2;
}

/**
 * Single shared helper for the exact next valid bid in integer quarter-Cr units:
 * - No bid: 4 (₹1.00 Cr)
 * - Current 4..7: +1 (₹1.25, ₹1.50, ₹1.75, ₹2.00 Cr)
 * - Current 8+: +2 (₹2.50, ₹3.00, ₹3.50, ₹4.00 Cr...)
 */
export function getNextBidQuarterCr(currentPriceQuarterCr: number, hasBid: boolean): number {
  if (!hasBid) return MULTIPLAYER_BASE_PRICE_QUARTER_CR;
  return currentPriceQuarterCr + getNextIncrementQuarterCr(currentPriceQuarterCr);
}

/**
 * Legacy v1 increment schedule in integer half-Cr units.
 */
export function getNextIncrementHalfCr(currentHalfCr: number): number {
  if (currentHalfCr < 10) return 1;
  if (currentHalfCr < 30) return 2;
  return 4;
}

export function getNextBidHalfCr(
  currentHalfCr: number,
  basePriceHalfCr: number,
  hasBids: boolean,
): number {
  if (!hasBids) return basePriceHalfCr;
  return currentHalfCr + getNextIncrementHalfCr(currentHalfCr);
}

/**
 * Dynamic mandatory-slot reserve in integer quarter-Cr units (v2):
 * Reserves ₹1 Cr (4 quarter-Cr) per unfilled mandatory slot after winning the current lot.
 */
export function computeDynamicReserveQuarterCr(
  currentSignedCount: number,
  remainingBasePricesQuarterCr: number[],
): number {
  const slotsNeededAfterWin = Math.max(0, MULTIPLAYER_MIN_SIGNINGS - (currentSignedCount + 1));
  if (slotsNeededAfterWin === 0) return 0;

  const sortedCheapest = [...remainingBasePricesQuarterCr].sort((a, b) => a - b);
  let reserve = 0;
  for (let i = 0; i < slotsNeededAfterWin; i++) {
    reserve += sortedCheapest[i] ?? MULTIPLAYER_BASE_PRICE_QUARTER_CR;
  }
  return reserve;
}

export function computeMinReserveTableQuarterCr(
  remainingBasePricesQuarterCr: number[],
): Record<string, number> {
  const sortedCheapest = [...remainingBasePricesQuarterCr].sort((a, b) => a - b);
  const table: Record<string, number> = { '0': 0 };
  let running = 0;
  for (let need = 1; need <= MULTIPLAYER_MIN_SIGNINGS - 1; need++) {
    running += sortedCheapest[need - 1] ?? MULTIPLAYER_BASE_PRICE_QUARTER_CR;
    table[String(need)] = running;
  }
  return table;
}

/**
 * Legacy v1 dynamic mandatory-slot reserve in integer half-Cr units.
 */
export function computeDynamicReserveHalfCr(
  currentSignedCount: number,
  remainingBasePricesHalfCr: number[],
): number {
  const slotsNeededAfterWin = Math.max(0, MULTIPLAYER_MIN_SIGNINGS - (currentSignedCount + 1));
  if (slotsNeededAfterWin === 0) return 0;

  const sortedCheapest = [...remainingBasePricesHalfCr].sort((a, b) => a - b);
  let reserve = 0;
  for (let i = 0; i < slotsNeededAfterWin; i++) {
    reserve += sortedCheapest[i] ?? 2;
  }
  return reserve;
}

export function computeMinReserveTable(remainingBasePricesHalfCr: number[]): Record<string, number> {
  const sortedCheapest = [...remainingBasePricesHalfCr].sort((a, b) => a - b);
  const table: Record<string, number> = { '0': 0 };
  let running = 0;
  for (let need = 1; need <= MULTIPLAYER_MIN_SIGNINGS - 1; need++) {
    running += sortedCheapest[need - 1] ?? 2;
    table[String(need)] = running;
  }
  return table;
}

/**
 * Authoritative deadline for a LiveBidState using server-generated `initialEndsAt`
 * and `ServerValue.TIMESTAMP`-validated `lastBidAt`.
 */
export function getLiveBidDeadlineMs(
  liveBid: Pick<LiveBidCoreState, 'initialEndsAt' | 'lastBidAt'> | LiveBidState,
  lotDurationMs = MULTIPLAYER_LOT_DURATION_MS,
): number {
  const core =
    'bidState' in liveBid && liveBid.bidState ? liveBid.bidState : (liveBid as Pick<LiveBidCoreState, 'initialEndsAt' | 'lastBidAt'>);
  const safeDuration = Math.max(1000, lotDurationMs);
  return core.lastBidAt > 0
    ? Math.max(core.initialEndsAt, core.lastBidAt + safeDuration)
    : core.initialEndsAt;
}

export interface AuctionCapacityFeasibility {
  feasible: boolean;
  maxFeasibleStudios: number;
  requiredHeroines: number;
  eligibleHeroines: number;
  studioCount: number;
  reason: string | null;
}

export function checkAuctionCapacityFeasibility(params: {
  eligibleHeroineCount: number;
  studioCount: number;
  minSquadSize?: number;
}): AuctionCapacityFeasibility {
  const minSquadSize = params.minSquadSize ?? MULTIPLAYER_MIN_SIGNINGS;
  const maxFeasibleStudios = Math.floor(params.eligibleHeroineCount / minSquadSize);
  const requiredHeroines = params.studioCount * minSquadSize;
  const feasible = params.eligibleHeroineCount >= requiredHeroines;
  return {
    feasible,
    maxFeasibleStudios,
    requiredHeroines,
    eligibleHeroines: params.eligibleHeroineCount,
    studioCount: params.studioCount,
    reason: feasible
      ? null
      : `Not enough eligible heroines (${params.eligibleHeroineCount}) for ${params.studioCount} studios × ${minSquadSize} minimum signings (${requiredHeroines} required; max feasible studios: ${maxFeasibleStudios}).`,
  };
}

export function canJoinRoom(
  metadata: RoomMetadata | null,
  players: Record<string, RoomPlayer>,
  uid: string,
): { allowed: boolean; reason: string | null } {
  if (!metadata) {
    return { allowed: false, reason: 'Room not found or expired.' };
  }
  if (metadata.status !== 'waiting') {
    return { allowed: false, reason: 'Auction has already started.' };
  }
  if (players[uid]) {
    return { allowed: false, reason: 'You have already joined this room.' };
  }
  const count = Object.keys(players).length;
  if (metadata.maxPlayers && count >= metadata.maxPlayers) {
    return { allowed: false, reason: `Room is full (${metadata.maxPlayers}/${metadata.maxPlayers} studios).` };
  }
  return { allowed: true, reason: null };
}

export function canStartAuction(
  metadata: RoomMetadata,
  players: Record<string, RoomPlayer>,
  requesterUid: string,
  eligibleHeroineCount?: number,
): { allowed: boolean; reason: string | null } {
  if (metadata.hostUid !== requesterUid) {
    return { allowed: false, reason: 'Only the room host can start the auction.' };
  }
  if (metadata.status !== 'waiting') {
    return { allowed: false, reason: 'Auction has already started.' };
  }
  const count = Object.keys(players).length;
  if (count < MULTIPLAYER_MIN_PLAYERS_TO_START) {
    return {
      allowed: false,
      reason: `At least ${MULTIPLAYER_MIN_PLAYERS_TO_START} studios are required to start.`,
    };
  }
  if (eligibleHeroineCount !== undefined) {
    const cap = checkAuctionCapacityFeasibility({
      eligibleHeroineCount,
      studioCount: count,
    });
    if (!cap.feasible) {
      return { allowed: false, reason: cap.reason };
    }
  }
  return { allowed: true, reason: null };
}

export interface MultiplayerBidCheck {
  allowed: boolean;
  nextAmountQuarterCr?: number;
  reserveQuarterCr?: number;
  nextAmountHalfCr: number;
  reserveHalfCr: number;
  reason: string | null;
}

export function validatePlayerBid(params: {
  roomStatus: RoomMetadata['status'];
  unitVersion?: 1 | 2;
  player: RoomPlayer | undefined;
  lot: CurrentLotState | null | undefined;
  requestedLotIndex: number;
  requestedAmountQuarterCr?: number;
  requestedAmountHalfCr?: number;
  remainingBasePricesQuarterCr?: number[];
  remainingBasePricesHalfCr?: number[];
  serverNowMs: number;
}): MultiplayerBidCheck {
  const {
    roomStatus,
    unitVersion,
    player,
    lot,
    requestedLotIndex,
    requestedAmountQuarterCr,
    requestedAmountHalfCr,
    remainingBasePricesQuarterCr = [],
    remainingBasePricesHalfCr = [],
    serverNowMs,
  } = params;

  const isV2 = unitVersion === 2 || lot?.currentPriceQuarterCr !== undefined || player?.purseQuarterCr !== undefined;
  const fallbackNextQ = lot
    ? getNextBidQuarterCr(getLotCurrentPriceQuarterCr(lot, unitVersion), lot.highestBidderUid !== null)
    : MULTIPLAYER_BASE_PRICE_QUARTER_CR;
  const fallbackNextHalf = lot
    ? getNextBidHalfCr(lot.currentPriceHalfCr ?? 2, lot.basePriceHalfCr ?? 2, lot.highestBidderUid !== null)
    : 2;

  if (!player) {
    return {
      allowed: false,
      nextAmountQuarterCr: fallbackNextQ,
      reserveQuarterCr: 0,
      nextAmountHalfCr: fallbackNextHalf,
      reserveHalfCr: 0,
      reason: 'Not a member of this room.',
    };
  }
  if (roomStatus !== 'active') {
    return {
      allowed: false,
      nextAmountQuarterCr: fallbackNextQ,
      reserveQuarterCr: 0,
      nextAmountHalfCr: fallbackNextHalf,
      reserveHalfCr: 0,
      reason: roomStatus === 'paused' ? 'Auction is paused.' : 'Auction is not active.',
    };
  }
  if (!lot || lot.status !== 'open') {
    return {
      allowed: false,
      nextAmountQuarterCr: fallbackNextQ,
      reserveQuarterCr: 0,
      nextAmountHalfCr: fallbackNextHalf,
      reserveHalfCr: 0,
      reason: 'Lot is closed.',
    };
  }
  if (lot.lotIndex !== requestedLotIndex) {
    return {
      allowed: false,
      nextAmountQuarterCr: fallbackNextQ,
      reserveQuarterCr: 0,
      nextAmountHalfCr: fallbackNextHalf,
      reserveHalfCr: 0,
      reason: 'Stale lot request.',
    };
  }
  if (serverNowMs >= lot.endsAt) {
    return {
      allowed: false,
      nextAmountQuarterCr: fallbackNextQ,
      reserveQuarterCr: 0,
      nextAmountHalfCr: fallbackNextHalf,
      reserveHalfCr: 0,
      reason: 'Bidding deadline has passed.',
    };
  }
  if (player.locked) {
    return {
      allowed: false,
      nextAmountQuarterCr: fallbackNextQ,
      reserveQuarterCr: 0,
      nextAmountHalfCr: fallbackNextHalf,
      reserveHalfCr: 0,
      reason: 'Your squad is locked.',
    };
  }
  const signedCount = player.signedIds?.length ?? 0;
  if (signedCount >= MULTIPLAYER_MAX_SIGNINGS) {
    return {
      allowed: false,
      nextAmountQuarterCr: fallbackNextQ,
      reserveQuarterCr: 0,
      nextAmountHalfCr: fallbackNextHalf,
      reserveHalfCr: 0,
      reason: `Squad full (${MULTIPLAYER_MAX_SIGNINGS}/${MULTIPLAYER_MAX_SIGNINGS}).`,
    };
  }
  if (lot.highestBidderUid === player.uid) {
    return {
      allowed: false,
      nextAmountQuarterCr: fallbackNextQ,
      reserveQuarterCr: 0,
      nextAmountHalfCr: fallbackNextHalf,
      reserveHalfCr: 0,
      reason: "You're leading.",
    };
  }
  if ((lot.passedUids ?? []).includes(player.uid)) {
    return {
      allowed: false,
      nextAmountQuarterCr: fallbackNextQ,
      reserveQuarterCr: 0,
      nextAmountHalfCr: fallbackNextHalf,
      reserveHalfCr: 0,
      reason: 'You passed on this lot.',
    };
  }

  if (isV2) {
    const currentQ = getLotCurrentPriceQuarterCr(lot, 2);
    const nextAmountQuarterCr = getNextBidQuarterCr(currentQ, lot.highestBidderUid !== null);
    if (requestedAmountQuarterCr !== undefined && requestedAmountQuarterCr !== nextAmountQuarterCr) {
      return {
        allowed: false,
        nextAmountQuarterCr,
        reserveQuarterCr: 0,
        nextAmountHalfCr: Math.round(nextAmountQuarterCr / 2),
        reserveHalfCr: 0,
        reason: `Bid must be exactly ₹${formatQuarterCrFixed(nextAmountQuarterCr)} Cr.`,
      };
    }

    const purseQ = getPlayerPurseQuarterCr(player, 2);
    const reserveQuarterCr = computeDynamicReserveQuarterCr(signedCount, remainingBasePricesQuarterCr);
    if (purseQ < nextAmountQuarterCr) {
      return {
        allowed: false,
        nextAmountQuarterCr,
        reserveQuarterCr,
        nextAmountHalfCr: Math.round(nextAmountQuarterCr / 2),
        reserveHalfCr: Math.round(reserveQuarterCr / 2),
        reason: `Insufficient purse (₹${formatQuarterCr(purseQ)} Cr left).`,
      };
    }
    if (purseQ - nextAmountQuarterCr < reserveQuarterCr) {
      return {
        allowed: false,
        nextAmountQuarterCr,
        reserveQuarterCr,
        nextAmountHalfCr: Math.round(nextAmountQuarterCr / 2),
        reserveHalfCr: Math.round(reserveQuarterCr / 2),
        reason: `Keep ₹${formatQuarterCr(reserveQuarterCr)} Cr reserve for ${Math.max(0, MULTIPLAYER_MIN_SIGNINGS - (signedCount + 1))} remaining mandatory slot(s).`,
      };
    }

    return {
      allowed: true,
      nextAmountQuarterCr,
      reserveQuarterCr,
      nextAmountHalfCr: Math.round(nextAmountQuarterCr / 2),
      reserveHalfCr: Math.round(reserveQuarterCr / 2),
      reason: null,
    };
  }

  // Legacy v1 half-Cr path
  const nextAmountHalfCr = getNextBidHalfCr(
    lot.currentPriceHalfCr ?? 2,
    lot.basePriceHalfCr ?? 2,
    lot.highestBidderUid !== null,
  );
  if (requestedAmountHalfCr !== undefined && requestedAmountHalfCr !== nextAmountHalfCr) {
    return {
      allowed: false,
      nextAmountHalfCr,
      reserveHalfCr: 0,
      reason: `Bid must be exactly ₹${formatHalfCr(nextAmountHalfCr)} Cr.`,
    };
  }

  const purseHalf = player.purseHalfCr ?? 0;
  const reserveHalfCr = computeDynamicReserveHalfCr(signedCount, remainingBasePricesHalfCr);
  if (purseHalf < nextAmountHalfCr) {
    return {
      allowed: false,
      nextAmountHalfCr,
      reserveHalfCr,
      reason: `Insufficient purse (₹${formatHalfCr(purseHalf)} Cr left).`,
    };
  }
  if (purseHalf - nextAmountHalfCr < reserveHalfCr) {
    return {
      allowed: false,
      nextAmountHalfCr,
      reserveHalfCr,
      reason: `Keep ₹${formatHalfCr(reserveHalfCr)} Cr reserve for ${Math.max(0, MULTIPLAYER_MIN_SIGNINGS - (signedCount + 1))} remaining mandatory slot(s).`,
    };
  }

  return { allowed: true, nextAmountHalfCr, reserveHalfCr, reason: null };
}

export function canLockSquad(player: RoomPlayer): { allowed: boolean; reason: string | null } {
  if (player.locked) {
    return { allowed: false, reason: 'Squad is already locked.' };
  }
  const signedCount = player.signedIds?.length ?? 0;
  if (signedCount < MULTIPLAYER_MIN_SIGNINGS) {
    return {
      allowed: false,
      reason: `Need at least ${MULTIPLAYER_MIN_SIGNINGS} heroines to lock (${signedCount}/${MULTIPLAYER_MIN_SIGNINGS}).`,
    };
  }
  return { allowed: true, reason: null };
}

export function canFinishAuction(players: Record<string, RoomPlayer>): {
  allowed: boolean;
  reason: string | null;
} {
  const list = Object.values(players);
  if (list.length === 0) {
    return { allowed: false, reason: 'No studios in room.' };
  }
  for (const p of list) {
    const count = p.signedIds?.length ?? 0;
    if (count < MULTIPLAYER_MIN_SIGNINGS) {
      return {
        allowed: false,
        reason: `${p.studioName} has only ${count}/${MULTIPLAYER_MIN_SIGNINGS} heroines signed.`,
      };
    }
    if (!p.locked && count < MULTIPLAYER_MAX_SIGNINGS) {
      return {
        allowed: false,
        reason: `${p.studioName} has not locked their squad yet.`,
      };
    }
  }
  return { allowed: true, reason: null };
}

export function needsReopenedPassedLots(players: Record<string, RoomPlayer>): boolean {
  return Object.values(players).some(
    (p) => (p.signedIds?.length ?? 0) < MULTIPLAYER_MIN_SIGNINGS,
  );
}

export interface PassConsensusState {
  eligibleUids: string[];
  passedEligibleUids: string[];
  passedCount: number;
  eligibleCount: number;
  allEligiblePassed: boolean;
}

/**
 * Computes authoritative PASS consensus for the active lot.
 * - Excludes locked players and full (20/20) squads.
 * - Never counts the current highest bidder as a player who must pass.
 * - Uses actual room participants only.
 */
export function getPassConsensus(
  players: Record<string, RoomPlayer>,
  lot: Pick<CurrentLotState, 'highestBidderUid' | 'passedUids'>,
): PassConsensusState {
  const passedSet = new Set(lot.passedUids ?? []);
  const eligibleUids = Object.values(players)
    .filter((p) => {
      if (p.locked) return false;
      if ((p.signedIds?.length ?? 0) >= MULTIPLAYER_MAX_SIGNINGS) return false;
      if (lot.highestBidderUid && p.uid === lot.highestBidderUid) return false;
      return true;
    })
    .map((p) => p.uid);

  const passedEligibleUids = eligibleUids.filter((uid) => passedSet.has(uid));
  const eligibleCount = eligibleUids.length;
  const passedCount = passedEligibleUids.length;

  return {
    eligibleUids,
    passedEligibleUids,
    passedCount,
    eligibleCount,
    allEligiblePassed: eligibleCount > 0 && passedCount >= eligibleCount,
  };
}

function formatOrdinalRankLabel(rank: number): string {
  if (rank === 1) return 'CHAMPION STUDIO';
  if (rank === 2) return '2ND PLACE';
  if (rank === 3) return '3RD PLACE';
  return `${rank}TH PLACE`;
}

/**
 * Authoritative server-side leaderboard calculation using private Career Scores ONLY.
 * - Primary Squad Worth = sum of Career Scores of the best 15 signed heroines
 * - Tie-break 1 = sum of Career Scores of additional signed heroines (16-20)
 * - Tie-break 2 = remaining purse
 * - Tie-break 3 = joinOrder
 * Also computes total expenditure and each studio's highest-scoring Best Signing
 * (identified without exposing individual numerical Career Scores).
 */
export function computeMultiplayerLeaderboard(
  players: Record<string, RoomPlayer>,
  privateCareerScores: Record<string, number>,
  unitVersion?: 1 | 2,
  completedLots?: Record<string, CompletedLotRecord>,
  heroineById?: Map<string, Pick<HeroinePublic, 'id' | 'name' | 'set'>>,
): LeaderboardEntry[] {
  const priceByHeroineId = new Map<string, number>();
  if (completedLots) {
    for (const lot of Object.values(completedLots)) {
      if (lot.outcome === 'SIGNED') {
        priceByHeroineId.set(lot.heroineId, getCompletedLotFinalPriceQuarterCr(lot, unitVersion));
      }
    }
  }

  const rows = Object.values(players).map((p) => {
    const signedIds = p.signedIds ?? [];
    const scoresDesc = signedIds
      .map((id) => privateCareerScores[id] ?? 0)
      .sort((a, b) => b - a);
    const best15 = scoresDesc.slice(0, MULTIPLAYER_MIN_SIGNINGS);
    const depth = scoresDesc.slice(MULTIPLAYER_MIN_SIGNINGS, MULTIPLAYER_MAX_SIGNINGS);
    const primarySquadWorth = Math.round(best15.reduce((s, v) => s + v, 0) * 100) / 100;
    const depthScore = Math.round(depth.reduce((s, v) => s + v, 0) * 100) / 100;
    const remainingPurseQuarterCr = getPlayerPurseQuarterCr(p, unitVersion);
    const totalSpentQuarterCr = Math.max(
      0,
      MULTIPLAYER_STARTING_PURSE_QUARTER_CR - remainingPurseQuarterCr,
    );

    let bestSigningHeroineId: string | null = null;
    let bestScore = -1;
    for (const id of signedIds) {
      const s = privateCareerScores[id] ?? 0;
      if (s > bestScore) {
        bestScore = s;
        bestSigningHeroineId = id;
      }
    }
    const bestMeta = bestSigningHeroineId ? heroineById?.get(bestSigningHeroineId) : undefined;

    return {
      rank: 0,
      rankLabel: '',
      uid: p.uid,
      studioId: p.studioId,
      studioName: p.studioName,
      playerName: p.playerName,
      signedCount: signedIds.length,
      signedIds,
      totalSpentQuarterCr,
      remainingPurseQuarterCr,
      remainingPurseHalfCr: p.purseHalfCr ?? Math.round(remainingPurseQuarterCr / 2),
      primarySquadWorth,
      depthScore,
      bestSigningHeroineId,
      bestSigningName: bestMeta?.name ?? bestSigningHeroineId,
      bestSigningSet: bestMeta?.set ?? null,
      bestSigningPriceQuarterCr:
        bestSigningHeroineId !== null ? (priceByHeroineId.get(bestSigningHeroineId) ?? null) : null,
      joinOrder: p.joinOrder,
    };
  });

  rows.sort((a, b) => {
    if (b.primarySquadWorth !== a.primarySquadWorth) return b.primarySquadWorth - a.primarySquadWorth;
    if (b.depthScore !== a.depthScore) return b.depthScore - a.depthScore;
    if (b.remainingPurseQuarterCr !== a.remainingPurseQuarterCr) {
      return b.remainingPurseQuarterCr - a.remainingPurseQuarterCr;
    }
    return a.joinOrder - b.joinOrder;
  });

  return rows.map((row, idx) => ({
    rank: idx + 1,
    rankLabel: formatOrdinalRankLabel(idx + 1),
    uid: row.uid,
    studioId: row.studioId,
    studioName: row.studioName,
    playerName: row.playerName,
    signedCount: row.signedCount,
    signedIds: row.signedIds,
    totalSpentQuarterCr: row.totalSpentQuarterCr,
    remainingPurseQuarterCr: row.remainingPurseQuarterCr,
    remainingPurseHalfCr: row.remainingPurseHalfCr,
    primarySquadWorth: row.primarySquadWorth,
    depthScore: row.depthScore,
    bestSigningHeroineId: row.bestSigningHeroineId,
    bestSigningName: row.bestSigningName,
    bestSigningSet: row.bestSigningSet,
    bestSigningPriceQuarterCr: row.bestSigningPriceQuarterCr,
  }));
}
