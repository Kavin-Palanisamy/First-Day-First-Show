import type { AuctionSet } from './heroineTypes';

export type RoomStatus = 'waiting' | 'active' | 'paused' | 'finished';

export interface RoomMetadata {
  roomCode: string;
  hostUid: string;
  status: RoomStatus;
  unitVersion?: 1 | 2;
  maxPlayers?: number | null;
  startingPurse: number;
  minimumHeroines: number;
  maximumHeroines: number;
  lotDurationMs?: number;
  createdAt: number;
  startedAt?: number;
  pausedAt?: number;
  remainingMsOnPause?: number;
  finishedAt?: number;
  slotUids?: Record<string, string>;
}

export interface RoomPlayer {
  uid: string;
  studioId: string;
  playerName: string;
  studioName: string;
  role: 'host' | 'player';
  joinOrder: number;
  purseQuarterCr?: number;
  purseHalfCr?: number;
  signedIds: string[];
  signedCount?: number;
  locked: boolean;
  online: boolean;
  lastSeen: number;
}

export interface CurrentLotState {
  lotIndex: number;
  heroineId: string;
  set: AuctionSet;
  status: 'open' | 'closed';
  basePriceQuarterCr?: number;
  currentPriceQuarterCr?: number;
  basePriceHalfCr?: number;
  currentPriceHalfCr?: number;
  highestBidderUid: string | null;
  highestBidderStudioName: string | null;
  bidCount: number;
  endsAt: number;
  closedAt?: number;
  passedUids?: string[];
  isReopenedRound?: boolean;
  outcome?: 'SIGNED' | 'PASSED' | 'SKIPPED';
}

export type ActivityEventType =
  | 'PLAYER_JOINED'
  | 'BID_PLACED'
  | 'HIGHEST_BIDDER_CHANGED'
  | 'PLAYER_PASSED'
  | 'HEROINE_SIGNED'
  | 'HEROINE_PASSED'
  | 'HEROINE_SKIPPED'
  | 'SET_SKIPPED'
  | 'NEXT_HEROINE_STARTED'
  | 'AUCTION_PAUSED'
  | 'AUCTION_RESUMED'
  | 'AUCTION_COMPLETED';

export interface ActivityEvent {
  id: string;
  type: ActivityEventType;
  lotIndex?: number;
  uid?: string;
  studioName?: string;
  heroineId?: string;
  heroineName?: string;
  amountQuarterCr?: number;
  amountHalfCr?: number;
  at: number;
  message: string;
}

export interface CompletedLotRecord {
  lotIndex: number;
  heroineId: string;
  set: AuctionSet;
  outcome: 'SIGNED' | 'PASSED' | 'SKIPPED';
  finalPriceQuarterCr?: number;
  finalPriceHalfCr?: number;
  winnerUid: string | null;
  winnerStudioName: string | null;
  bidCount: number;
  closedAt: number;
  isReopenedRound?: boolean;
}

export interface BidHistoryRecord {
  id: string;
  lotIndex: number;
  uid: string;
  studioName: string;
  amountQuarterCr?: number;
  amountHalfCr?: number;
  at: number;
}

export interface AuctionProgress {
  lotOrder: string[];
  shuffleSeed?: string;
  currentIndex: number;
  processedCount: number;
  passedHeroineIds: string[];
  skippedHeroineIds?: string[];
  reopenedPhase: boolean;
}

export interface LeaderboardEntry {
  rank: number;
  rankLabel: string;
  uid: string;
  studioId: string;
  studioName: string;
  playerName: string;
  signedCount: number;
  signedIds: string[];
  totalSpentQuarterCr?: number;
  remainingPurseQuarterCr?: number;
  remainingPurseHalfCr?: number;
  primarySquadWorth: number;
  depthScore: number;
  bestSigningHeroineId?: string | null;
  bestSigningName?: string | null;
  bestSigningSet?: AuctionSet | null;
  bestSigningPriceQuarterCr?: number | null;
}

export interface LiveBidCoreState {
  lotIndex: number;
  heroineId: string;
  set: AuctionSet;
  status: 'open' | 'closed';
  basePriceQuarterCr?: number;
  currentPriceQuarterCr?: number;
  minReserveByNeedQuarterCr?: Record<string, number>; // keys "0".."14"
  basePriceHalfCr?: number;
  currentPriceHalfCr?: number;
  highestBidderUid: string; // "" when no bidder yet
  highestBidderStudioName: string; // "" when no bidder yet
  bidCount: number;
  initialEndsAt: number;
  lastBidAt: number; // 0 until first bid; updated via ServerValue.TIMESTAMP
  minReserveByNeed?: Record<string, number>; // legacy v1 keys "0".."14"
}

export interface LiveBidState {
  bidState: LiveBidCoreState;
  passes?: Record<string, true>;
}

export interface RoomChatMessage {
  id: string;
  uid: string;
  studioName: string;
  playerName: string;
  text: string;
  at: number;
}

export interface RoomState {
  metadata: RoomMetadata;
  players: Record<string, RoomPlayer>;
  liveBid?: LiveBidState | null;
  auction?: {
    currentLot?: CurrentLotState | null;
    bidHistory?: Record<string, BidHistoryRecord>;
    completedLots?: Record<string, CompletedLotRecord>;
    activity?: Record<string, ActivityEvent>;
    progress?: AuctionProgress;
  };
  results?: {
    completedAt: number;
    leaderboard: LeaderboardEntry[];
  };
}
