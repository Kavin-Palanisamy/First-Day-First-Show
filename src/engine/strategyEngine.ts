import { AUCTION_SET_ORDER, type AuctionSet, type HeroinePublic } from './heroineTypes';
import {
  MULTIPLAYER_MAX_SIGNINGS,
  MULTIPLAYER_MIN_SIGNINGS,
  computeDynamicReserveHalfCr,
  crToHalfCr,
  formatHalfCr,
  getPlayerPurseQuarterCr,
  quarterCrToCr,
} from './multiplayerRules';
import type { AuctionProgress, RoomPlayer } from './multiplayerTypes';

export type BidRiskLevel = 'SAFE' | 'MODERATE' | 'RISKY';

export interface SquadAnalysis {
  uid: string;
  studioName: string;
  remainingPurseHalfCr: number;
  remainingPurseCr: number;
  signedCount: number;
  minRequiredSquadSize: number;
  maxSquadSize: number;
  remainingAvailableSlots: number;
  minAdditionalRequired: number;
  avgBudgetPerRequiredHalfCr: number | null;
  avgBudgetPerRequiredCr: number | null;
  completionPercent: number;
  categoryCounts: Record<AuctionSet, number>;
  underrepresentedCategories: AuctionSet[];
  suggestions: string[];
}

export interface CompositionAnalysis {
  totalSigned: number;
  unclassifiedCount: number;
  categoryCounts: Record<AuctionSet, number>;
  underrepresentedCategories: AuctionSet[];
  suggestions: string[];
}

export interface BidAdvice {
  level: BidRiskLevel;
  headline: string;
  summary: string;
  proposedBidHalfCr: number;
  purseAfterBidHalfCr: number;
  futureReserveHalfCr: number;
  discretionaryAfterBidHalfCr: number;
  slotsRemainingAfterBid: number;
  avgBudgetPerRemainingRequiredHalfCr: number | null;
}

export interface UpcomingAuctionAnalysis {
  totalLots: number;
  completedLots: number;
  remainingHeroines: number;
  remainingLots: number;
  passedAwaitingReopen: number;
  progressPercent: number;
  remainingCategoryCounts: Record<AuctionSet, number>;
  reopenedPhase: boolean;
}

export interface StudioStrategySnapshot {
  mySquad: SquadAnalysis | null;
  allSquads: SquadAnalysis[];
  upcoming: UpcomingAuctionAnalysis;
  bidAdvice: BidAdvice | null;
}

function emptyCategoryCounts(): Record<AuctionSet, number> {
  return {
    'Trending South Indian Heroines': 0,
    'Golden Era Stars': 0,
    'Indian Icons': 0,
    'Rising South Stars': 0,
    'Rising Indian Stars': 0,
  };
}

function isValidAuctionSet(value: unknown): value is AuctionSet {
  return typeof value === 'string' && (AUCTION_SET_ORDER as string[]).includes(value);
}

/**
 * Analyses a squad's category distribution across the 5 existing AuctionSet values.
 * Never invents categories — unknown/missing heroine IDs are counted in `unclassifiedCount`.
 */
export function analyzeSquadComposition(
  signedIds: string[],
  heroineById: Map<string, Pick<HeroinePublic, 'id' | 'set'>>,
  remainingCategoryCounts?: Record<AuctionSet, number>,
): CompositionAnalysis {
  const categoryCounts = emptyCategoryCounts();
  let unclassifiedCount = 0;

  for (const id of signedIds) {
    const heroine = heroineById.get(id);
    if (heroine && isValidAuctionSet(heroine.set)) {
      categoryCounts[heroine.set] += 1;
    } else {
      unclassifiedCount += 1;
    }
  }

  const candidateSets = remainingCategoryCounts
    ? AUCTION_SET_ORDER.filter((set) => (remainingCategoryCounts[set] ?? 0) > 0 || categoryCounts[set] > 0)
    : AUCTION_SET_ORDER;

  const poolForSuggestions = candidateSets.length > 0 ? candidateSets : AUCTION_SET_ORDER;
  const minCount = Math.min(...poolForSuggestions.map((set) => categoryCounts[set]));
  const maxCount = Math.max(...poolForSuggestions.map((set) => categoryCounts[set]));

  // Identify categories with the fewest signings (all zero-count categories when squad is small,
  // or those trailing the top category by >= 1 when non-uniform).
  const underrepresentedCategories = poolForSuggestions.filter((set) => {
    if (remainingCategoryCounts && (remainingCategoryCounts[set] ?? 0) === 0) return false;
    return categoryCounts[set] === minCount && (minCount === 0 || maxCount - minCount >= 1);
  });

  const suggestions: string[] = [];
  if (signedIds.length === 0) {
    suggestions.push('Squad is empty — look for balanced openings across Marquee Icons and core sets.');
  } else if (underrepresentedCategories.length > 0) {
    const topNames = underrepresentedCategories.slice(0, 2).join(' and ');
    suggestions.push(`Light on ${topNames} — consider balancing with upcoming ${topNames} lots.`);
  } else {
    suggestions.push('Category balance looks healthy across the active sets.');
  }

  return {
    totalSigned: signedIds.length,
    unclassifiedCount,
    categoryCounts,
    underrepresentedCategories,
    suggestions,
  };
}

/**
 * Computes live squad metrics for one studio strictly from public room & catalog state.
 */
export function analyzeStudioSquad(
  player: RoomPlayer,
  heroineById: Map<string, Pick<HeroinePublic, 'id' | 'set'>>,
  remainingCategoryCounts?: Record<AuctionSet, number>,
): SquadAnalysis {
  const signedIds = player.signedIds ?? [];
  const signedCount = signedIds.length;
  const minRequiredSquadSize = MULTIPLAYER_MIN_SIGNINGS;
  const maxSquadSize = MULTIPLAYER_MAX_SIGNINGS;
  const remainingAvailableSlots = Math.max(0, maxSquadSize - signedCount);
  const minAdditionalRequired = Math.max(0, minRequiredSquadSize - signedCount);

  const purseQ = getPlayerPurseQuarterCr(player);
  const purseHalf = player.purseHalfCr ?? Math.round(purseQ / 2);

  const avgBudgetPerRequiredHalfCr =
    minAdditionalRequired > 0
      ? Math.floor(purseHalf / minAdditionalRequired)
      : null;
  const avgBudgetPerRequiredQ =
    minAdditionalRequired > 0
      ? Math.floor(purseQ / minAdditionalRequired)
      : null;

  const completionPercent = Math.min(
    100,
    Math.round((signedCount / minRequiredSquadSize) * 100),
  );

  const composition = analyzeSquadComposition(signedIds, heroineById, remainingCategoryCounts);

  return {
    uid: player.uid,
    studioName: player.studioName,
    remainingPurseHalfCr: purseHalf,
    remainingPurseCr: quarterCrToCr(purseQ),
    signedCount,
    minRequiredSquadSize,
    maxSquadSize,
    remainingAvailableSlots,
    minAdditionalRequired,
    avgBudgetPerRequiredHalfCr,
    avgBudgetPerRequiredCr:
      avgBudgetPerRequiredQ !== null ? quarterCrToCr(avgBudgetPerRequiredQ) : null,
    completionPercent,
    categoryCounts: composition.categoryCounts,
    underrepresentedCategories: composition.underrepresentedCategories,
    suggestions: composition.suggestions,
  };
}

/**
 * Purely advisory real-time bidding recommendation.
 * Never blocks a valid bid — provides SAFE, MODERATE, or RISKY guidance based on:
 * - current purse
 * - proposed bid
 * - mandatory minimum future reserve
 * - remaining required squad slots
 */
export function adviseBid(params: {
  player: RoomPlayer;
  proposedBidHalfCr: number;
  remainingBasePricesHalfCr: number[];
}): BidAdvice {
  const { player, proposedBidHalfCr, remainingBasePricesHalfCr } = params;
  const signedCount = player.signedIds?.length ?? 0;
  const purseHalfCr = player.purseHalfCr ?? Math.round(getPlayerPurseQuarterCr(player) / 2);
  const slotsRemainingAfterBid = Math.max(0, MULTIPLAYER_MIN_SIGNINGS - (signedCount + 1));
  const futureReserveHalfCr = computeDynamicReserveHalfCr(signedCount, remainingBasePricesHalfCr);
  const purseAfterBidHalfCr = purseHalfCr - proposedBidHalfCr;
  const discretionaryAfterBidHalfCr = purseAfterBidHalfCr - futureReserveHalfCr;
  const avgBudgetPerRemainingRequiredHalfCr =
    slotsRemainingAfterBid > 0
      ? Math.floor(Math.max(0, purseAfterBidHalfCr) / slotsRemainingAfterBid)
      : null;

  const avgText =
    avgBudgetPerRemainingRequiredHalfCr !== null
      ? `₹${formatHalfCr(avgBudgetPerRemainingRequiredHalfCr)} Cr avg/slot`
      : 'minimum squad met';

  // Hard financial danger checks
  if (signedCount >= MULTIPLAYER_MAX_SIGNINGS) {
    return {
      level: 'RISKY',
      headline: 'Squad Full',
      summary: `Already at ${MULTIPLAYER_MAX_SIGNINGS}/${MULTIPLAYER_MAX_SIGNINGS} signings.`,
      proposedBidHalfCr,
      purseAfterBidHalfCr,
      futureReserveHalfCr,
      discretionaryAfterBidHalfCr,
      slotsRemainingAfterBid,
      avgBudgetPerRemainingRequiredHalfCr,
    };
  }

  if (purseAfterBidHalfCr < 0 || purseAfterBidHalfCr < futureReserveHalfCr) {
    return {
      level: 'RISKY',
      headline: 'Threatens Reserve',
      summary: `Leaves ₹${formatHalfCr(Math.max(0, purseAfterBidHalfCr))} Cr vs ₹${formatHalfCr(futureReserveHalfCr)} Cr needed for ${slotsRemainingAfterBid} mandatory slot(s).`,
      proposedBidHalfCr,
      purseAfterBidHalfCr,
      futureReserveHalfCr,
      discretionaryAfterBidHalfCr,
      slotsRemainingAfterBid,
      avgBudgetPerRemainingRequiredHalfCr,
    };
  }

  // Tight discretionary cushion or very low average left per mandatory slot (< ₹2 Cr avg or < ₹3 Cr cushion)
  if (
    slotsRemainingAfterBid > 0 &&
    (avgBudgetPerRemainingRequiredHalfCr! < 4 || discretionaryAfterBidHalfCr < 6)
  ) {
    return {
      level: 'RISKY',
      headline: 'Tight Future Budget',
      summary: `Only ₹${formatHalfCr(discretionaryAfterBidHalfCr)} Cr above reserve (${avgText}).`,
      proposedBidHalfCr,
      purseAfterBidHalfCr,
      futureReserveHalfCr,
      discretionaryAfterBidHalfCr,
      slotsRemainingAfterBid,
      avgBudgetPerRemainingRequiredHalfCr,
    };
  }

  // Moderate impact: consumes >= 20% of current purse, or drops avg below ₹5 Cr/slot,
  // or drops purse under ₹5 Cr when already past 15 signings.
  const purseShare = purseHalfCr > 0 ? proposedBidHalfCr / purseHalfCr : 1;
  if (
    (slotsRemainingAfterBid > 0 &&
      (avgBudgetPerRemainingRequiredHalfCr! < 10 || purseShare >= 0.2)) ||
    (slotsRemainingAfterBid === 0 && purseAfterBidHalfCr < 10)
  ) {
    return {
      level: 'MODERATE',
      headline: 'Moderate Impact',
      summary: `Uses ${Math.round(purseShare * 100)}% of purse. Leaves ₹${formatHalfCr(purseAfterBidHalfCr)} Cr (${avgText}).`,
      proposedBidHalfCr,
      purseAfterBidHalfCr,
      futureReserveHalfCr,
      discretionaryAfterBidHalfCr,
      slotsRemainingAfterBid,
      avgBudgetPerRemainingRequiredHalfCr,
    };
  }

  return {
    level: 'SAFE',
    headline: 'Comfortable Spend',
    summary: `Leaves ₹${formatHalfCr(purseAfterBidHalfCr)} Cr with ₹${formatHalfCr(discretionaryAfterBidHalfCr)} Cr cushion (${avgText}).`,
    proposedBidHalfCr,
    purseAfterBidHalfCr,
    futureReserveHalfCr,
    discretionaryAfterBidHalfCr,
    slotsRemainingAfterBid,
    avgBudgetPerRemainingRequiredHalfCr,
  };
}

/**
 * Analyses remaining heroines, lots, progress, and category counts in the upcoming pool.
 */
export function analyzeUpcomingAuction(
  progress: AuctionProgress | undefined,
  heroineById: Map<string, Pick<HeroinePublic, 'id' | 'set'>>,
): UpcomingAuctionAnalysis {
  const remainingCategoryCounts = emptyCategoryCounts();
  if (!progress) {
    return {
      totalLots: 0,
      completedLots: 0,
      remainingHeroines: 0,
      remainingLots: 0,
      passedAwaitingReopen: 0,
      progressPercent: 0,
      remainingCategoryCounts,
      reopenedPhase: false,
    };
  }

  const upcomingIds = progress.lotOrder.slice(progress.currentIndex + 1);
  const passedIds = progress.reopenedPhase ? [] : progress.passedHeroineIds ?? [];
  const seen = new Set<string>();

  for (const id of [...upcomingIds, ...passedIds]) {
    if (seen.has(id)) continue;
    seen.add(id);
    const heroine = heroineById.get(id);
    if (heroine && isValidAuctionSet(heroine.set)) {
      remainingCategoryCounts[heroine.set] += 1;
    }
  }

  const totalLots = progress.lotOrder.length;
  const completedLots = Math.min(totalLots, progress.processedCount ?? 0);
  const remainingLots = upcomingIds.length + passedIds.length;
  const progressPercent =
    totalLots > 0 ? Math.min(100, Math.round((completedLots / totalLots) * 100)) : 0;

  return {
    totalLots,
    completedLots,
    remainingHeroines: seen.size,
    remainingLots,
    passedAwaitingReopen: passedIds.length,
    progressPercent,
    remainingCategoryCounts,
    reopenedPhase: Boolean(progress.reopenedPhase),
  };
}

/**
 * Builds the full real-time strategy snapshot consumed by StrategyPanel.
 */
export function buildStudioStrategySnapshot(params: {
  players: RoomPlayer[];
  currentUid: string;
  progress: AuctionProgress | undefined;
  heroineById: Map<string, Pick<HeroinePublic, 'id' | 'set' | 'popularityTier'>>;
  proposedBidQuarterCr?: number | null;
  proposedBidHalfCr?: number | null;
}): StudioStrategySnapshot {
  const { players, currentUid, progress, heroineById, proposedBidQuarterCr, proposedBidHalfCr } = params;
  const effectiveProposedHalfCr =
    proposedBidHalfCr ?? (proposedBidQuarterCr !== null && proposedBidQuarterCr !== undefined ? Math.round(proposedBidQuarterCr / 2) : null);
  const upcoming = analyzeUpcomingAuction(progress, heroineById);

  const allSquads = players.map((player) =>
    analyzeStudioSquad(player, heroineById, upcoming.remainingCategoryCounts),
  );
  const myPlayer = players.find((p) => p.uid === currentUid) ?? null;
  const mySquad = allSquads.find((s) => s.uid === currentUid) ?? null;

  const remainingBasePricesHalfCr = progress
    ? [
        ...progress.lotOrder.slice(progress.currentIndex + 1),
        ...(progress.reopenedPhase ? [] : progress.passedHeroineIds ?? []),
      ].map((id) => crToHalfCr(heroineById.get(id)?.popularityTier ?? 1))
    : [];

  const bidAdvice =
    myPlayer && effectiveProposedHalfCr !== null
      ? adviseBid({
          player: myPlayer,
          proposedBidHalfCr: effectiveProposedHalfCr,
          remainingBasePricesHalfCr,
        })
      : null;

  return {
    mySquad,
    allSquads,
    upcoming,
    bidAdvice,
  };
}
