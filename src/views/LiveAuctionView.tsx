import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getTmdbProfileUrl } from '../data/tmdbImages';
import { ActivityCentre } from '../components/ActivityCentre';
import { FilmReelTimer } from '../components/FilmReelTimer';
import { HeroineCutout } from '../components/HeroineCutout';
import { MechanicalPrice } from '../components/MechanicalPrice';
import { ReconnectingBanner } from '../components/StateScreens';
import { StrategyPanel } from '../components/StrategyPanel';
import { TeamCentre } from '../components/TeamCentre';
import { SetsDirectoryView } from './SetsDirectoryView';
import type { HeroinePublic } from '../engine/heroineTypes';
import {
  MULTIPLAYER_ADVANCE_FAILOVER_DELAY_MS,
  MULTIPLAYER_BASE_PRICE_QUARTER_CR,
  MULTIPLAYER_CLOSE_FAILOVER_DELAY_MS,
  MULTIPLAYER_LOT_ADVANCE_DELAY_MS,
  MULTIPLAYER_LOT_DURATION_MS,
  MULTIPLAYER_MAX_SIGNINGS,
  MULTIPLAYER_MIN_SIGNINGS,
  canFinishAuction,
  crToHalfCr,
  formatHalfCr,
  formatQuarterCr,
  formatQuarterCrFixed,
  getLiveBidCore,
  getLiveBidDeadlineMs,
  getLiveBidPasses,
  getLotBasePriceQuarterCr,
  getLotCurrentPriceQuarterCr,
  getNextBidQuarterCr,
  getPassConsensus,
  getPlayerPurseQuarterCr,
  isQuarterCrRoom,
  quarterCrToCr,
  validatePlayerBid,
} from '../engine/multiplayerRules';
import { buildStudioStrategySnapshot } from '../engine/strategyEngine';
import type { CurrentLotState, LiveBidState, RoomChatMessage, RoomState } from '../engine/multiplayerTypes';
import { multiplayerApi } from '../firebase/api';
import { sendRoomChatMessage } from '../firebase/chat';
import {
  LiveBidError,
  placeDirectBid,
  recordListenerUpdatePerf,
  recordReactRenderPerf,
  submitDirectPass,
} from '../firebase/liveBid';

interface LiveAuctionViewProps {
  room: RoomState;
  liveBid?: LiveBidState | null;
  liveBidReceivedPerfMs?: number;
  chatMessages?: RoomChatMessage[];
  currentUid: string;
  heroines: HeroinePublic[];
  serverTimeOffsetMs: number;
  connected: boolean;
  onSyncState?: () => Promise<void>;
}

export function LiveAuctionView({
  room,
  liveBid: liveBidProp,
  liveBidReceivedPerfMs = 0,
  chatMessages = [],
  currentUid,
  heroines,
  serverTimeOffsetMs,
  connected,
  onSyncState,
}: LiveAuctionViewProps) {
  const [nowMs, setNowMs] = useState(() => Date.now() + serverTimeOffsetMs);
  const [activeTab, setActiveTab] = useState<'live' | 'activity' | 'team' | 'sets'>('live');
  const [mobileDockExpanded, setMobileDockExpanded] = useState(false);
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const prevChatLenRef = useRef(chatMessages.length);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [bidFeedback, setBidFeedback] = useState<{
    state: 'idle' | 'submitting' | 'accepted' | 'rejected';
    amountQuarterCr?: number;
    amountHalfCr?: number;
    message?: string;
  }>({ state: 'idle' });
  const bidFeedbackTimerRef = useRef<number | null>(null);
  const [dismissedMinPrompt, setDismissedMinPrompt] = useState(false);
  const [transitionError, setTransitionError] = useState<string | null>(null);
  const [auctionExhausted, setAuctionExhausted] = useState(false);
  const [skipConfirm, setSkipConfirm] = useState<null | { mode: 'heroine' | 'set' }>(null);

  const closeStateRef = useRef<{ lotIndex: number; inFlight: boolean; attempts: number; nextRetryAt: number }>({
    lotIndex: -1,
    inFlight: false,
    attempts: 0,
    nextRetryAt: 0,
  });
  const advanceStateRef = useRef<{ lotIndex: number; inFlight: boolean; attempts: number; nextRetryAt: number }>({
    lotIndex: -1,
    inFlight: false,
    attempts: 0,
    nextRetryAt: 0,
  });
  const autoFinishTriggeredRef = useRef(false);

  const MAX_AUTO_RETRIES = 4;
  const retryDelayMs = (attempt: number) => Math.min(5000, 800 * Math.pow(2, attempt - 1));

  const heroineById = useMemo(() => {
    const map = new Map<string, HeroinePublic>();
    for (const h of heroines) map.set(h.id, h);
    return map;
  }, [heroines]);

  const rawLot = room.auction?.currentLot ?? null;
  const liveBid = liveBidProp !== undefined ? liveBidProp : room.liveBid ?? null;
  const liveBidCore = useMemo(() => getLiveBidCore(liveBid), [liveBid]);
  const liveBidPasses = useMemo(() => getLiveBidPasses(liveBid), [liveBid]);

  const isV2 = isQuarterCrRoom(room.metadata);
  const lotDurationMs = room.metadata.lotDurationMs ?? MULTIPLAYER_LOT_DURATION_MS;
  const lotDurationSec = Math.round(lotDurationMs / 1000);

  // Single unified lot view: `liveBid/bidState` is the authoritative hot state while lot is open;
  // `liveBid/passes` holds independent PASS records; `auction.currentLot` holds closed settlement metadata.
  const lot: CurrentLotState | null = useMemo(() => {
    if (!rawLot) return null;
    if (!liveBidCore || liveBidCore.lotIndex !== rawLot.lotIndex) return rawLot;
    const isClosed = rawLot.status === 'closed' || liveBidCore.status === 'closed';
    return {
      ...rawLot,
      status: isClosed ? 'closed' : 'open',
      ...(liveBidCore.currentPriceQuarterCr !== undefined
        ? { currentPriceQuarterCr: liveBidCore.currentPriceQuarterCr }
        : {}),
      ...(liveBidCore.basePriceQuarterCr !== undefined
        ? { basePriceQuarterCr: liveBidCore.basePriceQuarterCr }
        : {}),
      ...(liveBidCore.currentPriceHalfCr !== undefined
        ? { currentPriceHalfCr: liveBidCore.currentPriceHalfCr }
        : {}),
      highestBidderUid: liveBidCore.highestBidderUid ? liveBidCore.highestBidderUid : null,
      highestBidderStudioName: liveBidCore.highestBidderStudioName ? liveBidCore.highestBidderStudioName : null,
      bidCount: liveBidCore.bidCount,
      endsAt: getLiveBidDeadlineMs(liveBidCore, lotDurationMs),
      passedUids: liveBidPasses
        ? Object.keys(liveBidPasses).filter((k) => liveBidPasses[k])
        : rawLot.passedUids ?? [],
    };
  }, [rawLot, liveBidCore, liveBidPasses, lotDurationMs]);

  const currentHeroine = lot ? heroineById.get(lot.heroineId) ?? null : null;
  const players = useMemo(
    () => Object.values(room.players ?? {}).sort((a, b) => a.joinOrder - b.joinOrder),
    [room.players],
  );
  const me = room.players?.[currentUid];
  const isHost = room.metadata.hostUid === currentUid;
  const hostOnline = room.players?.[room.metadata.hostUid]?.online ?? true;
  const isPaused = room.metadata.status === 'paused';

  const remainingBasePricesQuarterCr = useMemo(() => {
    const progress = room.auction?.progress;
    if (!progress) return [];
    const remainingCount =
      Math.max(0, progress.lotOrder.length - (progress.currentIndex + 1)) +
      (progress.reopenedPhase ? 0 : (progress.passedHeroineIds ?? []).length);
    return Array.from({ length: remainingCount }, () => MULTIPLAYER_BASE_PRICE_QUARTER_CR);
  }, [room.auction?.progress]);

  const remainingBasePricesHalfCr = useMemo(() => {
    const progress = room.auction?.progress;
    if (!progress) return [];
    const remainingIds = [
      ...progress.lotOrder.slice(progress.currentIndex + 1),
      ...(progress.reopenedPhase ? [] : progress.passedHeroineIds ?? []),
    ];
    return remainingIds.map((id) => crToHalfCr(heroineById.get(id)?.popularityTier ?? 1));
  }, [room.auction?.progress, heroineById]);

  // Reset per-lot error & retry trackers when advancing to a new heroine
  useEffect(() => {
    const idx = lot?.lotIndex ?? -1;
    setActionError(null);
    setTransitionError(null);
    setBidFeedback({ state: 'idle' });
    if (bidFeedbackTimerRef.current !== null) {
      window.clearTimeout(bidFeedbackTimerRef.current);
      bidFeedbackTimerRef.current = null;
    }
    closeStateRef.current = { lotIndex: idx, inFlight: false, attempts: 0, nextRetryAt: 0 };
    advanceStateRef.current = { lotIndex: idx, inFlight: false, attempts: 0, nextRetryAt: 0 };
    if (lot?.status === 'open') {
      setAuctionExhausted(false);
    }
  }, [lot?.lotIndex, lot?.status]);

  useEffect(
    () => () => {
      if (bidFeedbackTimerRef.current !== null) {
        window.clearTimeout(bidFeedbackTimerRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    const delta = chatMessages.length - prevChatLenRef.current;
    prevChatLenRef.current = chatMessages.length;
    if (delta > 0 && activeTab !== 'activity') {
      setUnreadChatCount((c) => c + delta);
    }
  }, [chatMessages.length, activeTab]);

  const handleChatViewed = useCallback(() => {
    setUnreadChatCount(0);
  }, []);

  const handleSendChat = useCallback(
    async (text: string, clientMessageId: string) => {
      if (!me) throw new Error('You are not a member of this room.');
      await sendRoomChatMessage({
        roomCode: room.metadata.roomCode,
        player: me,
        text,
        clientMessageId,
      });
    },
    [me, room.metadata.roomCode],
  );

  // Record listener arrival & React render latency correlated by (lotIndex, bidCount)
  useEffect(() => {
    if (!liveBidCore || liveBidCore.bidCount <= 0) return;
    if (liveBidReceivedPerfMs > 0) {
      recordListenerUpdatePerf({
        lotIndex: liveBidCore.lotIndex,
        bidCount: liveBidCore.bidCount,
        receivedAtPerfMs: liveBidReceivedPerfMs,
        serverLastBidAt: liveBidCore.lastBidAt,
        serverTimeOffsetMs,
        payloadBytes: JSON.stringify(liveBid).length,
      });
      recordReactRenderPerf({
        lotIndex: liveBidCore.lotIndex,
        bidCount: liveBidCore.bidCount,
        listenerReceivedPerfMs: liveBidReceivedPerfMs,
      });
    }
  }, [liveBid, liveBidCore, liveBidReceivedPerfMs, serverTimeOffsetMs]);

  // Synced clock ticker — stops while paused or after final lot exhaustion
  useEffect(() => {
    if (isPaused || auctionExhausted || !lot) return;
    setNowMs(Date.now() + serverTimeOffsetMs);
    const id = window.setInterval(() => {
      setNowMs(Date.now() + serverTimeOffsetMs);
    }, 100);
    return () => window.clearInterval(id);
  }, [serverTimeOffsetMs, isPaused, auctionExhausted, lot?.lotIndex, lot?.status]);

  const finishCheck = useMemo(() => canFinishAuction(room.players ?? {}), [room.players]);

  const passConsensus = useMemo(
    () => (lot ? getPassConsensus(room.players ?? {}, lot) : null),
    [room.players, lot],
  );

  // Automatic, idempotent lot closing on deadline expiry OR when PASS consensus is reached
  useEffect(() => {
    if (!connected || isPaused || !lot || lot.status !== 'open') return;
    const consensusReached = Boolean(passConsensus?.allEligiblePassed);
    const graceMs = isHost ? 50 : !hostOnline ? 150 : MULTIPLAYER_CLOSE_FAILOVER_DELAY_MS;
    if (!consensusReached && nowMs < lot.endsAt + graceMs) return;
    if (consensusReached && !isHost && hostOnline && nowMs < lot.endsAt && !closeStateRef.current.attempts) {
      // Give host ~350ms to fire consensus close first; non-host covers if host lags
      const passWaitGrace = 350;
      if (closeStateRef.current.nextRetryAt === 0) {
        closeStateRef.current.nextRetryAt = nowMs + passWaitGrace;
        return;
      }
      if (nowMs < closeStateRef.current.nextRetryAt) return;
    }

    const state = closeStateRef.current;
    if (state.lotIndex !== lot.lotIndex) {
      closeStateRef.current = { lotIndex: lot.lotIndex, inFlight: false, attempts: 0, nextRetryAt: 0 };
    }
    const active = closeStateRef.current;
    if (active.inFlight || active.attempts >= MAX_AUTO_RETRIES || nowMs < active.nextRetryAt) return;

    active.inFlight = true;
    active.attempts += 1;
    const targetLotIndex = lot.lotIndex;

    void multiplayerApi
      .closeLot(room.metadata.roomCode, targetLotIndex, false)
      .then(() => {
        if (closeStateRef.current.lotIndex === targetLotIndex) {
          closeStateRef.current.inFlight = false;
          setTransitionError(null);
        }
      })
      .catch((err) => {
        if (closeStateRef.current.lotIndex !== targetLotIndex) return;
        closeStateRef.current.inFlight = false;
        const msg = err instanceof Error ? err.message : String(err);
        if (/already closed|lot index mismatch|not expired/i.test(msg)) {
          // Benign race or slightly early client clock — wait a moment before next check
          closeStateRef.current.nextRetryAt = Date.now() + serverTimeOffsetMs + 400;
          return;
        }
        closeStateRef.current.nextRetryAt =
          Date.now() + serverTimeOffsetMs + retryDelayMs(closeStateRef.current.attempts);
        if (closeStateRef.current.attempts >= MAX_AUTO_RETRIES) {
          setTransitionError(`Could not finalize this lot automatically: ${msg}`);
        }
      });
  }, [connected, isHost, hostOnline, isPaused, lot, passConsensus, nowMs, room.metadata.roomCode, serverTimeOffsetMs]);

  // Automatic, idempotent advancement to next heroine with host priority + non-host failover
  useEffect(() => {
    if (!connected || isPaused || auctionExhausted || !lot || lot.status !== 'closed') return;
    const baseClosedAt = lot.closedAt ?? nowMs;
    const failoverMs = isHost ? 50 : !hostOnline ? 150 : MULTIPLAYER_ADVANCE_FAILOVER_DELAY_MS;
    const readyAt = lot.closedAt !== undefined ? baseClosedAt + MULTIPLAYER_LOT_ADVANCE_DELAY_MS + failoverMs : nowMs;
    if (nowMs < readyAt) return;

    const state = advanceStateRef.current;
    if (state.lotIndex !== lot.lotIndex) {
      advanceStateRef.current = { lotIndex: lot.lotIndex, inFlight: false, attempts: 0, nextRetryAt: 0 };
    }
    const active = advanceStateRef.current;
    if (active.inFlight || active.attempts >= MAX_AUTO_RETRIES || nowMs < active.nextRetryAt) return;

    active.inFlight = true;
    active.attempts += 1;
    const targetLotIndex = lot.lotIndex;

    void multiplayerApi
      .advanceLot(room.metadata.roomCode, targetLotIndex, false)
      .then((res) => {
        if (advanceStateRef.current.lotIndex !== targetLotIndex) return;
        advanceStateRef.current.inFlight = false;
        setTransitionError(null);
        if (res.exhausted) {
          setAuctionExhausted(true);
          if (isHost && finishCheck.allowed && !autoFinishTriggeredRef.current) {
            autoFinishTriggeredRef.current = true;
            void multiplayerApi.finishAuction(room.metadata.roomCode).catch((err) => {
              autoFinishTriggeredRef.current = false;
              setTransitionError(err instanceof Error ? err.message : String(err));
            });
          }
        }
      })
      .catch((err) => {
        if (advanceStateRef.current.lotIndex !== targetLotIndex) return;
        advanceStateRef.current.inFlight = false;
        const msg = err instanceof Error ? err.message : String(err);
        if (/close the current lot|reveal delay/i.test(msg)) {
          advanceStateRef.current.nextRetryAt = Date.now() + serverTimeOffsetMs + 500;
          return;
        }
        advanceStateRef.current.nextRetryAt =
          Date.now() + serverTimeOffsetMs + retryDelayMs(advanceStateRef.current.attempts);
        if (advanceStateRef.current.attempts >= MAX_AUTO_RETRIES) {
          setTransitionError(`Could not advance to the next heroine automatically: ${msg}`);
        }
      });
  }, [
    connected,
    isHost,
    hostOnline,
    isPaused,
    auctionExhausted,
    lot,
    nowMs,
    room.metadata.roomCode,
    serverTimeOffsetMs,
    finishCheck.allowed,
  ]);

  // Only flip bidCheck deadline validity on exact expiry crossing — avoids re-running 10x/sec
  const isDeadlineExpired = lot ? nowMs >= lot.endsAt : false;
  const bidCheck = useMemo(
    () =>
      validatePlayerBid({
        roomStatus: room.metadata.status,
        unitVersion: room.metadata.unitVersion,
        player: me,
        lot,
        requestedLotIndex: lot?.lotIndex ?? 0,
        remainingBasePricesQuarterCr,
        remainingBasePricesHalfCr,
        serverNowMs: lot ? (isDeadlineExpired ? lot.endsAt : lot.endsAt - 1) : 0,
      }),
    [room.metadata.status, room.metadata.unitVersion, me, lot, remainingBasePricesQuarterCr, remainingBasePricesHalfCr, isDeadlineExpired],
  );

  // Strategy snapshot updates on room/lot/bid/purse/progress changes — NOT on 100ms timer ticks
  const proposedBidForStrategyQ = lot
    ? getNextBidQuarterCr(
        getLotCurrentPriceQuarterCr(lot, room.metadata.unitVersion),
        lot.highestBidderUid !== null,
      )
    : null;
  const strategySnapshot = useMemo(
    () =>
      buildStudioStrategySnapshot({
        players,
        currentUid,
        progress: room.auction?.progress,
        heroineById,
        proposedBidQuarterCr: lot?.status === 'open' ? proposedBidForStrategyQ : null,
      }),
    [players, currentUid, room.auction?.progress, heroineById, lot?.status, proposedBidForStrategyQ],
  );

  const mySignedCount = me?.signedIds?.length ?? 0;
  const showMinCompletePrompt =
    Boolean(me) &&
    !me!.locked &&
    mySignedCount >= MULTIPLAYER_MIN_SIGNINGS &&
    mySignedCount < MULTIPLAYER_MAX_SIGNINGS &&
    !dismissedMinPrompt;

  const hasPassedThisLot = Boolean(lot && (lot.passedUids ?? []).includes(currentUid));
  const canPassThisLot = Boolean(
    lot &&
      lot.status === 'open' &&
      !isPaused &&
      me &&
      !me.locked &&
      (me.signedIds?.length ?? 0) < MULTIPLAYER_MAX_SIGNINGS &&
      lot.highestBidderUid !== currentUid &&
      !hasPassedThisLot &&
      nowMs < lot.endsAt,
  );

  const handleSyncState = async () => {
    if (!onSyncState || syncing) return;
    setSyncing(true);
    setSyncError(null);
    try {
      await onSyncState();
      setNowMs(Date.now() + serverTimeOffsetMs);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Sync failed.');
    } finally {
      setSyncing(false);
    }
  };

  const handlePlaceBid = async () => {
    if (!lot || !me || !bidCheck.allowed || busy || bidFeedback.state === 'submitting') return;
    // Capture displayed amount & bidCount at click time — never silently increase on race
    const expectedAmountQuarterCr = bidCheck.nextAmountQuarterCr;
    const expectedAmountHalfCr = bidCheck.nextAmountHalfCr;
    const expectedBidCount = lot.bidCount;
    const expectedLotIndex = lot.lotIndex;

    setActionError(null);
    if (bidFeedbackTimerRef.current !== null) {
      window.clearTimeout(bidFeedbackTimerRef.current);
      bidFeedbackTimerRef.current = null;
    }
    setBidFeedback({
      state: 'submitting',
      amountQuarterCr: expectedAmountQuarterCr,
      amountHalfCr: expectedAmountHalfCr,
    });
    setBusy(true);
    try {
      const useDirectLiveBid = Boolean(liveBidCore && liveBidCore.lotIndex === expectedLotIndex);
      let acceptedQ = expectedAmountQuarterCr;
      let acceptedHalf = expectedAmountHalfCr;

      if (useDirectLiveBid) {
        const res = await placeDirectBid({
          roomCode: room.metadata.roomCode,
          metadata: room.metadata,
          player: me,
          expectedLotIndex,
          expectedAmountQuarterCr,
          expectedAmountHalfCr,
          expectedBidCount,
          serverTimeOffsetMs,
          passes: liveBidPasses,
        });
        acceptedQ = res.amountQuarterCr ?? expectedAmountQuarterCr;
        acceptedHalf = res.amountHalfCr;
      } else {
        const res = await multiplayerApi.placeBid(
          room.metadata.roomCode,
          expectedLotIndex,
          expectedAmountHalfCr,
        );
        acceptedHalf = res.amountHalfCr;
      }

      const displayPrice =
        isV2 && acceptedQ !== undefined
          ? formatQuarterCrFixed(acceptedQ)
          : formatHalfCr(acceptedHalf);
      setBidFeedback({
        state: 'accepted',
        amountQuarterCr: acceptedQ,
        amountHalfCr: acceptedHalf,
        message: `Bid accepted at ₹${displayPrice} Cr`,
      });
      bidFeedbackTimerRef.current = window.setTimeout(() => {
        setBidFeedback({ state: 'idle' });
      }, 1200);
    } catch (err) {
      const msg =
        err instanceof LiveBidError || err instanceof Error ? err.message : String(err);
      setBidFeedback({
        state: 'rejected',
        amountQuarterCr: expectedAmountQuarterCr,
        amountHalfCr: expectedAmountHalfCr,
        message: msg,
      });
      setActionError(msg);
    } finally {
      setBusy(false);
    }
  };

  const handlePassLot = async () => {
    if (!lot || !me || !canPassThisLot || busy) return;
    await runAction(async () => {
      if (liveBid && liveBidCore && liveBidCore.lotIndex === lot.lotIndex) {
        await submitDirectPass({
          roomCode: room.metadata.roomCode,
          liveBid,
          player: me,
        });
      } else {
        await multiplayerApi.passLot(room.metadata.roomCode, lot.lotIndex);
      }
    });
  };

  const runAction = async (fn: () => Promise<unknown>) => {
    setActionError(null);
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  if (!lot || !currentHeroine) {
    return (
      <div className="min-h-screen bg-[#0E0B14] text-[#F6F1E7] flex items-center justify-center p-6">
        <div className="text-center">
          <div className="font-display-condensed text-3xl uppercase text-[#FFB000]">
            Preparing Next Heroine Lot…
          </div>
        </div>
      </div>
    );
  }

  const remainingMs = isPaused
    ? room.metadata.remainingMsOnPause ?? 0
    : Math.max(0, lot.endsAt - nowMs);
  const isUrgent = lot.status === 'open' && !isPaused && remainingMs > 0 && remainingMs <= 3000;
  const hasBids = lot.highestBidderUid !== null;

  return (
    <div className="min-h-screen bg-[#0E0B14] text-[#F6F1E7] flex flex-col justify-between">
      {!connected && <ReconnectingBanner />}

      {/* Top Marquee Header */}
      <header className="w-full max-w-[1720px] mx-auto px-4 sm:px-8 pt-4 pb-3 flex flex-wrap items-center justify-between gap-3 border-b border-[#261F34]">
        <div className="flex items-center gap-3">
          <div className="px-3 py-1 bg-[#FFB000] text-[#17121E] font-display-condensed text-lg uppercase">
            FDFS
          </div>
          <div>
            <div className="text-[11px] font-extrabold tracking-[0.2em] uppercase text-[#FFB000] tabular-money">
              {currentHeroine.set} • LOT {lot.lotIndex + 1}
              {lot.isReopenedRound ? ' (REOPENED)' : ''}
            </div>
            <div className="text-xs text-[#A79FB5] tabular-money">
              Room {room.metadata.roomCode} • Base Price ₹
              {formatQuarterCr(getLotBasePriceQuarterCr(lot, room.metadata.unitVersion))} Cr
              {isPaused ? ' • PAUSED' : ''}
            </div>
          </div>
        </div>

        {/* Sync + Host Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {onSyncState && (
            <button
              type="button"
              disabled={syncing}
              onClick={() => void handleSyncState()}
              className="px-3 py-1.5 border border-[#2C243D] hover:border-[#FFB000] text-xs font-bold uppercase cursor-pointer text-[#EAE1D0] disabled:opacity-60"
            >
              {syncing ? 'Syncing…' : 'Sync State'}
            </button>
          )}
          {isHost && (
            <>
            {isPaused ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void runAction(() => multiplayerApi.resumeAuction(room.metadata.roomCode))}
                className="px-3 py-1.5 bg-[#1FA67A] text-[#0E0B14] text-xs font-extrabold uppercase cursor-pointer"
              >
                Resume
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => void runAction(() => multiplayerApi.pauseAuction(room.metadata.roomCode))}
                className="px-3 py-1.5 border border-[#2C243D] text-xs font-bold uppercase cursor-pointer"
              >
                Pause
              </button>
            )}

            {lot.status === 'open' ? (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setSkipConfirm({ mode: 'heroine' })}
                  className="no-bid-select px-3 py-1.5 border border-[#FFB000]/60 text-[#FFB000] hover:bg-[#FFB000] hover:text-[#17121E] text-xs font-bold uppercase cursor-pointer"
                >
                  Skip Heroine
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setSkipConfirm({ mode: 'set' })}
                  className="no-bid-select px-3 py-1.5 border border-[#E0245E]/70 text-[#E0245E] hover:bg-[#E0245E] hover:text-[#F6F1E7] text-xs font-bold uppercase cursor-pointer"
                >
                  Skip Set
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(() =>
                      multiplayerApi.closeLot(room.metadata.roomCode, lot.lotIndex, true),
                    )
                  }
                  className="no-bid-select px-3 py-1.5 border border-[#E0245E] text-[#E0245E] text-xs font-bold uppercase cursor-pointer"
                >
                  Close Lot
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runAction(() =>
                    multiplayerApi.advanceLot(room.metadata.roomCode, lot.lotIndex, true),
                  )
                }
                className="px-4 py-1.5 bg-[#FFB000] text-[#17121E] text-xs font-extrabold uppercase cursor-pointer"
              >
                Next Heroine
              </button>
            )}

            {finishCheck.allowed && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void runAction(() => multiplayerApi.finishAuction(room.metadata.roomCode))}
                className="px-4 py-1.5 bg-[#E0245E] text-[#F6F1E7] text-xs font-extrabold uppercase cursor-pointer"
              >
                Finish Auction
              </button>
            )}
            </>
          )}
        </div>
      </header>

      {/* Theatre Section Navigation */}
      <nav
        aria-label="Auction Sections"
        className="w-full max-w-[1720px] mx-auto px-4 sm:px-8 pt-2.5 flex flex-wrap items-center gap-2 border-b border-[#261F34]/60 pb-2.5"
      >
        {(
          [
            { id: 'live', label: 'LIVE AUCTION' },
            { id: 'activity', label: 'ACTIVITY CENTRE' },
            { id: 'team', label: 'TEAM CENTRE' },
            { id: 'sets', label: 'ALL FIVE SETS' },
          ] as const
        ).map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                if (tab.id === 'activity') setUnreadChatCount(0);
              }}
              className={`px-3.5 py-1.5 text-[11px] font-extrabold uppercase tracking-[0.16em] transition cursor-pointer flex items-center gap-1.5 ${
                isActive
                  ? 'bg-[#FFB000] text-[#17121E]'
                  : 'border border-[#261F34] bg-[#16121F] text-[#A79FB5] hover:border-[#FFB000] hover:text-[#F6F1E7]'
              }`}
            >
              <span>{tab.label}</span>
              {tab.id === 'activity' && unreadChatCount > 0 && !isActive && (
                <span className="px-1.5 py-0.2 bg-[#E0245E] text-[#F6F1E7] text-[9px] font-extrabold rounded-full tabular-money">
                  {unreadChatCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>
      {syncError && (
        <div className="w-full max-w-[1720px] mx-auto px-4 sm:px-8 pt-2">
          <div className="text-xs text-[#E0245E] font-semibold">Sync failed: {syncError}</div>
        </div>
      )}

      {/* Minimum Squad Complete Banner (15 Signings) */}
      {showMinCompletePrompt && (
        <div className="max-w-3xl w-full mx-auto px-4 pt-4">
          <div className="border-2 border-[#1FA67A] bg-[#16121F] p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-extrabold tracking-[0.2em] uppercase text-[#1FA67A]">
                MINIMUM SQUAD COMPLETE ({mySignedCount} / {MULTIPLAYER_MAX_SIGNINGS})
              </div>
              <div className="text-xs text-[#EAE1D0] mt-0.5">
                Continue signing up to 20 heroines or lock your squad now.
              </div>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setDismissedMinPrompt(true)}
                className="px-3 py-2 border border-[#F6F1E7]/30 text-xs font-bold uppercase cursor-pointer"
              >
                Continue Bidding
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void runAction(() => multiplayerApi.lockSquad(room.metadata.roomCode))}
                className="px-4 py-2 bg-[#1FA67A] text-[#0E0B14] text-xs font-extrabold uppercase cursor-pointer"
              >
                Lock My Squad
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Stage */}
      {activeTab === 'live' && (
      <main className="w-full max-w-[1720px] mx-auto px-4 sm:px-8 py-5 flex-1 grid grid-cols-1 lg:grid-cols-[auto_1fr] gap-8 lg:gap-12 items-center">
        <div className="flex justify-center">
          <HeroineCutout
            heroine={currentHeroine}
            signedToStudioName={lot.status === 'closed' && lot.outcome === 'SIGNED' ? lot.highestBidderStudioName : null}
            unsigned={lot.status === 'closed' && lot.outcome === 'PASSED'}
          />
        </div>

        <div className="flex flex-col items-start min-w-0">
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <span className="px-2.5 py-1 bg-[#E0245E] text-[#F6F1E7] text-xs font-extrabold uppercase tracking-wider">
              {currentHeroine.primaryIndustry}
            </span>
            <span className="px-2.5 py-1 border border-[#FFB000]/50 bg-[#16121F] text-xs font-bold uppercase text-[#FFB000]">
              {currentHeroine.era}
            </span>
            <span className="px-2.5 py-1 border border-[#F6F1E7]/25 bg-[#16121F] text-xs font-bold uppercase tabular-money">
              Debut {currentHeroine.debutYear}
            </span>
          </div>

          <h1
            className="font-display-condensed uppercase text-[#F6F1E7] leading-[0.95]"
            style={{ fontSize: 'clamp(2.4rem, 4.4vw, 4.75rem)' }}
          >
            {currentHeroine.name}
          </h1>

          <div className="mt-5 w-full flex flex-wrap items-center gap-6 sm:gap-10 border-y border-[#261F34] py-4">
            <MechanicalPrice
              amount={quarterCrToCr(getLotCurrentPriceQuarterCr(lot, room.metadata.unitVersion))}
              label={hasBids ? 'Current Highest Offer' : 'Opening Base Price'}
              isUrgent={isUrgent}
            />
            <FilmReelTimer
              remainingMs={remainingMs}
              durationMs={lotDurationMs}
              isOpen={lot.status === 'open' && !isPaused}
              hasBids={hasBids}
              openSubtext={`Server-synced ${lotDurationSec}s clock`}
              closedWithLeaderSubtext={
                auctionExhausted
                  ? 'Final lot complete'
                  : 'Next heroine coming up…'
              }
              closedEmptySubtext={
                auctionExhausted
                  ? 'Final lot passed'
                  : 'Passed — next heroine coming up…'
              }
            />
          </div>

          {transitionError && (
            <div className="mt-4 w-full max-w-lg border border-[#E0245E] bg-[#1A1019] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-[#F6F1E7]">{transitionError}</div>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setTransitionError(null);
                  if (lot.status === 'open') {
                    closeStateRef.current.attempts = 0;
                    closeStateRef.current.nextRetryAt = 0;
                    void runAction(() =>
                      multiplayerApi.closeLot(room.metadata.roomCode, lot.lotIndex, false),
                    );
                  } else {
                    advanceStateRef.current.attempts = 0;
                    advanceStateRef.current.nextRetryAt = 0;
                    void runAction(() =>
                      multiplayerApi.advanceLot(room.metadata.roomCode, lot.lotIndex, false),
                    );
                  }
                }}
                className="px-3 py-1.5 bg-[#FFB000] text-[#17121E] text-xs font-extrabold uppercase cursor-pointer"
              >
                {lot.status === 'open' ? 'Retry Close' : 'Retry Next Heroine'}
              </button>
            </div>
          )}

          {/* Primary Sign Paddle + PASS Consensus Controls */}
          <div className="mt-5 w-full max-w-lg space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2.5">
              <button
                type="button"
                disabled={!bidCheck.allowed || busy || bidFeedback.state === 'submitting'}
                onClick={() => void handlePlaceBid()}
                className={`no-bid-select w-full py-5 px-4 font-display-condensed text-3xl sm:text-4xl uppercase tracking-wide ${
                  bidFeedback.state === 'accepted'
                    ? 'bg-[#1FA67A] text-[#0E0B14]'
                    : bidFeedback.state === 'submitting'
                      ? 'bg-[#FFB000]/80 text-[#17121E] cursor-wait'
                      : bidCheck.allowed && !busy
                        ? 'bg-[#FFB000] hover:bg-[#ffc133] text-[#17121E] cursor-pointer shadow-[0_12px_32px_rgba(255,176,0,0.28)]'
                        : 'bg-[#16121F] border-2 border-[#2C243D] text-[#A79FB5] cursor-not-allowed'
                }`}
              >
                {bidFeedback.state === 'submitting' &&
                (bidFeedback.amountQuarterCr !== undefined || bidFeedback.amountHalfCr !== undefined)
                  ? `SUBMITTING ₹${
                      isV2 && bidFeedback.amountQuarterCr !== undefined
                        ? formatQuarterCrFixed(bidFeedback.amountQuarterCr)
                        : formatHalfCr(bidFeedback.amountHalfCr ?? 2)
                    } Cr…`
                  : bidFeedback.state === 'accepted' &&
                      (bidFeedback.amountQuarterCr !== undefined || bidFeedback.amountHalfCr !== undefined)
                    ? `ACCEPTED ₹${
                        isV2 && bidFeedback.amountQuarterCr !== undefined
                          ? formatQuarterCrFixed(bidFeedback.amountQuarterCr)
                          : formatHalfCr(bidFeedback.amountHalfCr ?? 2)
                      } Cr`
                    : bidCheck.allowed
                      ? `SIGN ₹${
                          isV2 && bidCheck.nextAmountQuarterCr !== undefined
                            ? formatQuarterCrFixed(bidCheck.nextAmountQuarterCr)
                            : formatHalfCr(bidCheck.nextAmountHalfCr)
                        } Cr`
                      : bidCheck.reason ?? 'Unavailable'}
              </button>

              {passConsensus && (
                <button
                  type="button"
                  disabled={!canPassThisLot || busy}
                  onClick={() => void handlePassLot()}
                  className={`no-bid-select px-5 py-3 sm:py-5 border text-center uppercase tabular-money ${
                    canPassThisLot && !busy
                      ? 'border-[#E0245E] bg-[#16121F] hover:bg-[#E0245E] text-[#F6F1E7] cursor-pointer'
                      : 'border-[#2C243D] bg-[#16121F] text-[#A79FB5] cursor-not-allowed'
                  }`}
                >
                  <div className="font-display-condensed text-2xl leading-none">
                    {hasPassedThisLot ? 'PASSED' : 'PASS'}
                  </div>
                  <div className="text-[10px] font-extrabold tracking-[0.14em] mt-1">
                    {passConsensus.passedCount}/{passConsensus.eligibleCount}
                  </div>
                </button>
              )}
            </div>

            {bidFeedback.state === 'accepted' && bidFeedback.message && (
              <div className="text-xs text-[#1FA67A] font-semibold">{bidFeedback.message}</div>
            )}
            {actionError && (
              <div className="text-xs text-[#E0245E] font-semibold">{actionError}</div>
            )}
          </div>
        </div>
      </main>
      )}

      {activeTab !== 'live' && (
        <div
          className={`w-full max-w-[1720px] mx-auto px-4 sm:px-8 py-6 flex-1 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_420px] gap-6 items-start pb-28 lg:pb-6`}
        >
          {/* LEFT SIDE: Activity Centre / Team Centre / Public Sets */}
          <div className="min-w-0">
            {activeTab === 'activity' && (
              <ActivityCentre
                completedLots={room.auction?.completedLots}
                heroineById={heroineById}
                unitVersion={room.metadata.unitVersion}
                chatMessages={chatMessages}
                currentUid={currentUid}
                onSendChat={handleSendChat}
                unreadChatCount={unreadChatCount}
                onChatViewed={handleChatViewed}
                expanded
              />
            )}

            {activeTab === 'team' && (
              <TeamCentre
                players={players}
                completedLots={room.auction?.completedLots}
                heroineById={heroineById}
                unitVersion={room.metadata.unitVersion}
                leadingStudioName={lot.highestBidderStudioName}
                myStudioName={me?.studioName}
                auctionStatus={room.metadata.status}
              />
            )}

            {activeTab === 'sets' && (
              <SetsDirectoryView
                heroines={heroines}
                room={room}
                onHome={() => setActiveTab('live')}
                onBackToRoom={() => setActiveTab('live')}
              />
            )}
          </div>

          {/* RIGHT SIDE (DESKTOP): Persistent Sticky Live Auction Panel */}
          <aside
            aria-label="Persistent Live Auction Panel"
            className="hidden lg:block lg:sticky lg:top-4 border-2 border-[#FFB000]/60 bg-[#16121F] p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[#261F34] pb-2.5">
              <div className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-[#FFB000]">
                LIVE AUCTION • LOT {lot.lotIndex + 1}
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('live')}
                className="text-[10px] font-bold uppercase tracking-wider text-[#A79FB5] hover:text-[#FFB000] underline cursor-pointer"
              >
                Full Stage
              </button>
            </div>

            <div className="flex items-start gap-4">
              <div className="shrink-0">
                <HeroineCutout
                  heroine={currentHeroine}
                  signedToStudioName={
                    lot.status === 'closed' && lot.outcome === 'SIGNED'
                      ? lot.highestBidderStudioName
                      : null
                  }
                  unsigned={lot.status === 'closed' && lot.outcome === 'PASSED'}
                  compact
                />
              </div>

              <div className="min-w-0 flex-1">
                <div className="inline-block px-2 py-0.5 bg-[#E0245E] text-[#F6F1E7] text-[10px] font-extrabold uppercase tracking-wider">
                  {currentHeroine.set}
                </div>
                <h2 className="font-display-condensed text-3xl uppercase text-[#F6F1E7] leading-tight mt-1">
                  {currentHeroine.name}
                </h2>
                <div className="text-xs text-[#A79FB5] mt-0.5">
                  {currentHeroine.primaryIndustry} • {currentHeroine.era} ({currentHeroine.debutYear})
                </div>
                <div className="mt-2 text-xs text-[#EAE1D0]">
                  {hasBids && lot.highestBidderStudioName ? (
                    <>
                      Leading:{' '}
                      <span className="font-extrabold text-[#FFB000]">
                        {lot.highestBidderStudioName}
                      </span>
                    </>
                  ) : (
                    <span className="text-[#A79FB5]">No bids yet</span>
                  )}
                </div>
              </div>
            </div>

            <div className="border-y border-[#261F34] py-3 flex flex-wrap items-center justify-between gap-3">
              <MechanicalPrice
                amount={quarterCrToCr(getLotCurrentPriceQuarterCr(lot, room.metadata.unitVersion))}
                label={hasBids ? 'Highest Bid' : 'Base Price'}
                isUrgent={isUrgent}
                compact
              />
              <FilmReelTimer
                remainingMs={remainingMs}
                durationMs={lotDurationMs}
                isOpen={lot.status === 'open' && !isPaused}
                hasBids={hasBids}
                compact
                openSubtext={`${lotDurationSec}s clock`}
                closedWithLeaderSubtext="Next lot…"
                closedEmptySubtext="Passed…"
              />
            </div>

            <div className="grid grid-cols-[1fr_auto] gap-2">
              <button
                type="button"
                disabled={!bidCheck.allowed || busy || bidFeedback.state === 'submitting'}
                onClick={() => void handlePlaceBid()}
                className={`no-bid-select py-3.5 px-3 font-display-condensed text-2xl uppercase tracking-wide ${
                  bidCheck.allowed && !busy
                    ? 'bg-[#FFB000] hover:bg-[#ffc133] text-[#17121E] cursor-pointer'
                    : 'bg-[#0E0B14] border border-[#2C243D] text-[#A79FB5] cursor-not-allowed'
                }`}
              >
                {bidCheck.allowed
                  ? `SIGN ₹${
                      isV2 && bidCheck.nextAmountQuarterCr !== undefined
                        ? formatQuarterCrFixed(bidCheck.nextAmountQuarterCr)
                        : formatHalfCr(bidCheck.nextAmountHalfCr)
                    } Cr`
                  : bidCheck.reason ?? 'Unavailable'}
              </button>

              {passConsensus && (
                <button
                  type="button"
                  disabled={!canPassThisLot || busy}
                  onClick={() => void handlePassLot()}
                  className={`no-bid-select px-4 py-3 border text-center uppercase tabular-money ${
                    canPassThisLot && !busy
                      ? 'border-[#E0245E] bg-[#0E0B14] hover:bg-[#E0245E] text-[#F6F1E7] cursor-pointer'
                      : 'border-[#2C243D] bg-[#0E0B14] text-[#A79FB5] cursor-not-allowed'
                  }`}
                >
                  <div className="font-display-condensed text-xl leading-none">
                    {hasPassedThisLot ? 'PASSED' : 'PASS'}
                  </div>
                  <div className="text-[9px] font-extrabold mt-0.5">
                    {passConsensus.passedCount}/{passConsensus.eligibleCount}
                  </div>
                </button>
              )}
            </div>

            {actionError && (
              <div className="text-xs text-[#E0245E] font-semibold">{actionError}</div>
            )}
          </aside>

          {/* MOBILE: Persistent Compact Auction Dock */}
          <div
            aria-label="Mobile Persistent Auction Dock"
            className="fixed bottom-0 inset-x-0 z-40 lg:hidden border-t-2 border-[#FFB000] bg-[#0E0B14]/95 backdrop-blur px-3 py-2.5 shadow-[0_-8px_24px_rgba(0,0,0,0.6)]"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="relative w-9 h-12 shrink-0 bg-[#16121F] border border-[#261F34] overflow-hidden">
                  {getTmdbProfileUrl(currentHeroine.profilePath, 'w185') ? (
                    <img
                      src={getTmdbProfileUrl(currentHeroine.profilePath, 'w185')!}
                      alt={currentHeroine.name}
                      className="w-full h-full object-cover"
                    />
                  ) : null}
                  {lot.status === 'closed' && lot.outcome === 'SIGNED' && (
                    <span className="absolute inset-0 bg-[#0E0B14]/65 flex items-center justify-center text-[8px] font-extrabold text-[#FFB000] uppercase">
                      SIGNED
                    </span>
                  )}
                  {lot.status === 'closed' && lot.outcome === 'PASSED' && (
                    <span className="absolute inset-0 bg-[#0E0B14]/65 flex items-center justify-center text-[8px] font-extrabold text-[#E0245E] uppercase">
                      PASS
                    </span>
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-extrabold text-[#F6F1E7] truncate">
                      {currentHeroine.name}
                    </span>
                    {lot.status === 'closed' && lot.outcome === 'SIGNED' && (
                      <span className="px-1 py-0.2 bg-[#1FA67A] text-[#0E0B14] text-[8px] font-extrabold uppercase shrink-0">
                        SIGNED
                      </span>
                    )}
                    {lot.status === 'closed' && lot.outcome === 'PASSED' && (
                      <span className="px-1 py-0.2 bg-[#E0245E] text-[#F6F1E7] text-[8px] font-extrabold uppercase shrink-0">
                        PASSED
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-[#A79FB5] truncate tabular-money">
                    ₹{formatQuarterCr(getLotCurrentPriceQuarterCr(lot, room.metadata.unitVersion))} Cr •{' '}
                    {Math.ceil(remainingMs / 1000)}s
                    {lot.highestBidderStudioName ? ` • ${lot.highestBidderStudioName}` : ''}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setMobileDockExpanded((v) => !v)}
                  className="px-2.5 py-1.5 bg-[#FFB000] text-[#17121E] text-[10px] font-extrabold uppercase tracking-wider cursor-pointer"
                >
                  {mobileDockExpanded ? 'Minimize' : 'Bid / Expand'}
                </button>
              </div>
            </div>

            {mobileDockExpanded && (
              <div className="mt-2.5 pt-2.5 border-t border-[#261F34] space-y-2">
                <div className="flex items-center justify-between text-[11px] text-[#A79FB5]">
                  <span>{currentHeroine.set}</span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('live')}
                    className="text-[#FFB000] font-bold uppercase underline cursor-pointer"
                  >
                    Open Full Stage
                  </button>
                </div>
                <div className="grid grid-cols-[1fr_auto] gap-2">
                  <button
                    type="button"
                    disabled={!bidCheck.allowed || busy || bidFeedback.state === 'submitting'}
                    onClick={() => void handlePlaceBid()}
                    className={`no-bid-select py-2.5 px-3 font-display-condensed text-2xl uppercase ${
                      bidCheck.allowed && !busy
                        ? 'bg-[#FFB000] text-[#17121E]'
                        : 'bg-[#16121F] border border-[#2C243D] text-[#A79FB5]'
                    }`}
                  >
                    {bidCheck.allowed
                      ? `SIGN ₹${
                          isV2 && bidCheck.nextAmountQuarterCr !== undefined
                            ? formatQuarterCrFixed(bidCheck.nextAmountQuarterCr)
                            : formatHalfCr(bidCheck.nextAmountHalfCr)
                        } Cr`
                      : bidCheck.reason ?? 'Unavailable'}
                  </button>
                  {passConsensus && (
                    <button
                      type="button"
                      disabled={!canPassThisLot || busy}
                      onClick={() => void handlePassLot()}
                      className={`no-bid-select px-3.5 py-2 border text-center uppercase tabular-money ${
                        canPassThisLot && !busy
                          ? 'border-[#E0245E] bg-[#16121F] text-[#F6F1E7]'
                          : 'border-[#2C243D] bg-[#16121F] text-[#A79FB5]'
                      }`}
                    >
                      <div className="font-display-condensed text-lg leading-none">
                        {hasPassedThisLot ? 'PASSED' : 'PASS'}
                      </div>
                      <div className="text-[9px]">
                        {passConsensus.passedCount}/{passConsensus.eligibleCount}
                      </div>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Smart Strategy Panel + Dynamic Studio Strip */}
      <footer className="w-full max-w-[1720px] mx-auto px-4 sm:px-8 pb-5 pt-2 space-y-3">
        <StrategyPanel snapshot={strategySnapshot} />
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
          {players.map((p) => {
            const isLeading = lot.highestBidderUid === p.uid;
            const isMe = p.uid === currentUid;
            return (
              <div
                key={p.uid}
                className={`px-4 py-3 border ${
                  isLeading
                    ? 'ticket-stub border-[#FFB000]'
                    : 'ticket-stub-dark border-[#2C243D]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[10px] font-extrabold uppercase">
                  <span className={isLeading ? 'text-[#E0245E]' : 'text-[#A79FB5]'}>
                    {isMe ? 'YOU' : p.online ? 'ONLINE' : 'OFFLINE'}
                  </span>
                  <span className={isLeading ? 'text-[#17121E]' : 'text-[#1FA67A]'}>
                    {p.locked ? 'LOCKED' : `${p.signedIds?.length ?? 0}/20`}
                  </span>
                </div>
                <div
                  className={`font-display-condensed text-xl uppercase truncate mt-0.5 ${
                    isLeading ? 'text-[#17121E]' : 'text-[#F6F1E7]'
                  }`}
                >
                  {p.studioName}
                </div>
                <div
                  className={`font-display-condensed text-2xl tabular-money mt-1 ${
                    isLeading ? 'text-[#17121E]' : 'text-[#FFB000]'
                  }`}
                >
                  ₹{formatQuarterCr(getPlayerPurseQuarterCr(p, room.metadata.unitVersion))} Cr
                </div>
              </div>
            );
          })}
        </div>
      </footer>

      {/* Host Skip Confirmation Modal */}
      {skipConfirm && lot && currentHeroine && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
          onClick={() => setSkipConfirm(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md border-2 border-[#E0245E] bg-[#0E0B14] p-6 space-y-4"
          >
            <div className="text-[10px] font-extrabold uppercase tracking-[0.22em] text-[#E0245E]">
              HOST SKIP CONFIRMATION
            </div>
            <h3 className="font-display-condensed text-3xl uppercase text-[#F6F1E7] leading-none">
              {skipConfirm.mode === 'heroine'
                ? `Skip ${currentHeroine.name}?`
                : `Skip Entire ${lot.set} Set?`}
            </h3>
            <p className="text-xs text-[#EAE1D0] leading-relaxed">
              {skipConfirm.mode === 'heroine'
                ? `${currentHeroine.name} will be recorded as SKIPPED and will never reappear in this room. The auction will immediately advance to the next heroine.`
                : `All remaining unauctioned heroines in ${lot.set} (including ${currentHeroine.name}) will be marked SKIPPED and the auction will advance directly to the next set.`}
            </p>

            {hasBids && lot.highestBidderStudioName && (
              <div className="border border-[#E0245E] bg-[#1A1019] p-3 text-xs text-[#F6F1E7]">
                <strong className="text-[#E0245E] uppercase block mb-0.5">
                  Active Bids Will Be Voided
                </strong>
                {lot.highestBidderStudioName} currently holds the highest bid of ₹
                {formatQuarterCr(getLotCurrentPriceQuarterCr(lot, room.metadata.unitVersion))} Cr.
                Skipping will void all bids with zero purse deduction and record the outcome as
                SKIPPED.
              </div>
            )}

            <div className="flex flex-wrap justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setSkipConfirm(null)}
                className="px-4 py-2 border border-[#261F34] text-xs font-bold uppercase text-[#A79FB5] hover:text-[#F6F1E7] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  const mode = skipConfirm.mode;
                  setSkipConfirm(null);
                  void runAction(async () => {
                    if (mode === 'heroine') {
                      await multiplayerApi.skipHeroine(room.metadata.roomCode, lot.lotIndex);
                    } else {
                      await multiplayerApi.skipSet(room.metadata.roomCode, lot.set);
                    }
                  });
                }}
                className="px-4 py-2 bg-[#E0245E] hover:bg-[#c81d52] text-[#F6F1E7] text-xs font-extrabold uppercase tracking-wider cursor-pointer"
              >
                {skipConfirm.mode === 'heroine' ? 'Confirm Skip Heroine' : 'Confirm Skip Set'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
