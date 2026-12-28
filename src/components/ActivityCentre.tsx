import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { getTmdbProfileUrl } from '../data/tmdbImages';
import type { AuctionSet, HeroinePublic } from '../engine/heroineTypes';
import {
  formatQuarterCr,
  getCompletedLotFinalPriceQuarterCr,
} from '../engine/multiplayerRules';
import type {
  CompletedLotRecord,
  RoomChatMessage,
} from '../engine/multiplayerTypes';
import { MAX_CHAT_MESSAGE_LENGTH, validateChatText } from '../firebase/chat';

export interface AuctionResultFeedItem {
  id: string;
  lotIndex: number;
  heroineId: string;
  heroineName: string;
  profilePath: string | null;
  set: AuctionSet;
  outcome: 'SIGNED' | 'PASSED' | 'SKIPPED';
  winnerStudioName: string | null;
  finalPriceQuarterCr: number;
  closedAt: number;
}

/**
 * Pure helper that extracts ONLY completed HEROINE SIGNED, HEROINE PASSED / UNSOLD,
 * and SKIPPED results from `room.auction.completedLots` (excluding individual bids / lead changes).
 */
export function buildAuctionResultEntries(params: {
  completedLots?: Record<string, CompletedLotRecord>;
  heroineById: Map<string, HeroinePublic>;
  unitVersion?: 1 | 2;
  maxItems?: number;
}): AuctionResultFeedItem[] {
  const { completedLots, heroineById, unitVersion, maxItems = 40 } = params;
  if (!completedLots) return [];

  return Object.values(completedLots)
    .filter(
      (lot) =>
        lot.outcome === 'SIGNED' || lot.outcome === 'PASSED' || lot.outcome === 'SKIPPED',
    )
    .map((lot) => {
      const h = heroineById.get(lot.heroineId);
      return {
        id: `lot_${lot.lotIndex}_${lot.outcome}`,
        lotIndex: lot.lotIndex,
        heroineId: lot.heroineId,
        heroineName: h?.name ?? lot.heroineId,
        profilePath: h?.profilePath ?? null,
        set: lot.set,
        outcome: lot.outcome,
        winnerStudioName: lot.winnerStudioName,
        finalPriceQuarterCr: getCompletedLotFinalPriceQuarterCr(lot, unitVersion),
        closedAt: lot.closedAt,
      };
    })
    .sort((a, b) => b.lotIndex - a.lotIndex || b.closedAt - a.closedAt)
    .slice(0, maxItems);
}

interface ActivityCentreProps {
  completedLots?: Record<string, CompletedLotRecord>;
  heroineById: Map<string, HeroinePublic>;
  unitVersion?: 1 | 2;
  chatMessages: RoomChatMessage[];
  currentUid: string;
  onSendChat: (text: string, clientMessageId: string) => Promise<void>;
  unreadChatCount?: number;
  onChatViewed?: () => void;
  expanded?: boolean;
}

function formatClockTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export const ActivityCentre = memo(function ActivityCentre({
  completedLots,
  heroineById,
  unitVersion,
  chatMessages,
  currentUid,
  onSendChat,
  unreadChatCount = 0,
  onChatViewed,
  expanded = false,
}: ActivityCentreProps) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [isAtBottom, setIsAtBottom] = useState(true);
  const [localUnread, setLocalUnread] = useState(0);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const prevMsgCountRef = useRef(chatMessages.length);
  const submitSeqRef = useRef(0);

  const results = useMemo(
    () => buildAuctionResultEntries({ completedLots, heroineById, unitVersion }),
    [completedLots, heroineById, unitVersion],
  );

  useEffect(() => {
    onChatViewed?.();
  }, [onChatViewed]);

  useEffect(() => {
    const newCount = chatMessages.length - prevMsgCountRef.current;
    prevMsgCountRef.current = chatMessages.length;
    if (newCount <= 0) return;

    if (isAtBottom && chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
      setLocalUnread(0);
    } else {
      setLocalUnread((prev) => prev + newCount);
    }
  }, [chatMessages.length, isAtBottom]);

  const handleChatScroll = () => {
    const el = chatScrollRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 36;
    setIsAtBottom(nearBottom);
    if (nearBottom) {
      setLocalUnread(0);
      onChatViewed?.();
    }
  };

  const scrollToLatest = () => {
    if (!chatScrollRef.current) return;
    chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    setIsAtBottom(true);
    setLocalUnread(0);
    onChatViewed?.();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sending) return;
    const check = validateChatText(draft);
    if (!check.valid) {
      setChatError(check.reason);
      return;
    }

    setChatError(null);
    setSending(true);
    submitSeqRef.current += 1;
    const clientMessageId = `${Date.now()}_${submitSeqRef.current}`;
    try {
      await onSendChat(check.text, clientMessageId);
      setDraft('');
      setTimeout(scrollToLatest, 30);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      setSending(false);
    }
  };

  const displayUnread = Math.max(localUnread, unreadChatCount);

  return (
    <div
      aria-label="Activity Centre and Live Room Chat"
      className={`w-full grid grid-cols-1 ${
        expanded ? 'lg:grid-cols-2 gap-5' : 'gap-4'
      }`}
    >
      {/* SECTION A: AUCTION RESULTS (SIGNED / PASSED ONLY) */}
      <section
        aria-label="Auction Results"
        className="border border-[#261F34] bg-[#16121F] p-4 flex flex-col"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[#261F34] pb-2.5 mb-3">
          <div>
            <div className="text-[10px] font-extrabold tracking-[0.2em] uppercase text-[#FFB000]">
              Section A • Official Settlements
            </div>
            <h2 className="text-base font-extrabold uppercase tracking-wide text-[#F6F1E7]">
              Auction Results
            </h2>
          </div>
          <span className="px-2 py-0.5 bg-[#0E0B14] border border-[#261F34] text-[10px] font-extrabold text-[#A79FB5] tabular-money">
            {results.length} Lots
          </span>
        </div>

        {results.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#A79FB5]">
            Completed signings and passed lots will appear here.
          </div>
        ) : (
          <ul className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
            {results.map((item) => {
              const img = getTmdbProfileUrl(item.profilePath, 'w185');
              const isSigned = item.outcome === 'SIGNED';
              const isSkipped = item.outcome === 'SKIPPED';
              return (
                <li
                  key={item.id}
                  className="flex items-center gap-3 border border-[#261F34] bg-[#0E0B14] p-2.5"
                >
                  <div className="w-11 h-14 shrink-0 bg-[#16121F] border border-[#261F34] overflow-hidden">
                    {img ? (
                      <img
                        src={img}
                        alt={item.heroineName}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[10px] font-bold text-[#A79FB5]">
                        {item.heroineName.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wider shrink-0 ${
                          isSigned
                            ? 'bg-[#1FA67A] text-[#0E0B14]'
                            : isSkipped
                              ? 'bg-[#2C243D] text-[#FFB000]'
                              : 'bg-[#E0245E] text-[#F6F1E7]'
                        }`}
                      >
                        {item.outcome}
                      </span>
                      <span className="text-sm font-extrabold text-[#F6F1E7] truncate">
                        {item.heroineName}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#A79FB5] truncate mt-0.5">
                      {isSigned ? (
                        <>
                          Studio: <span className="text-[#EAE1D0] font-semibold">{item.winnerStudioName}</span>
                        </>
                      ) : isSkipped ? (
                        'Skipped by host (zero purse deducted)'
                      ) : (
                        'Unsold — no studio signed'
                      )}
                    </div>
                    <div className="text-[10px] text-[#A79FB5]/80 truncate">
                      {item.set} • Lot {item.lotIndex + 1}
                    </div>
                  </div>

                  <div className="flex flex-col items-end shrink-0 tabular-money">
                    <span
                      className={`text-sm font-extrabold ${
                        isSigned ? 'text-[#FFB000]' : 'text-[#A79FB5]'
                      }`}
                    >
                      {isSigned ? `₹${formatQuarterCr(item.finalPriceQuarterCr)} Cr` : '—'}
                    </span>
                    <span className="text-[10px] text-[#A79FB5]">
                      {formatClockTime(item.closedAt)}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* SECTION B: LIVE ROOM CHAT */}
      <section
        aria-label="Live Room Chat"
        className="border border-[#261F34] bg-[#16121F] p-4 flex flex-col"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[#261F34] pb-2.5 mb-3">
          <div>
            <div className="text-[10px] font-extrabold tracking-[0.2em] uppercase text-[#1FA67A]">
              Section B • Producers Lounge
            </div>
            <h2 className="text-base font-extrabold uppercase tracking-wide text-[#F6F1E7]">
              Live Room Chat
            </h2>
          </div>
          <div className="flex items-center gap-2">
            {displayUnread > 0 && (
              <button
                type="button"
                onClick={scrollToLatest}
                className="px-2 py-0.5 bg-[#FFB000] text-[#17121E] text-[10px] font-extrabold uppercase tracking-wider cursor-pointer"
              >
                {displayUnread} New ↓
              </button>
            )}
            <span className="px-2 py-0.5 bg-[#1FA67A]/20 text-[#1FA67A] text-[9px] font-extrabold uppercase tracking-[0.16em]">
              LIVE
            </span>
          </div>
        </div>

        <div
          ref={chatScrollRef}
          onScroll={handleChatScroll}
          className="flex-1 min-h-[220px] max-h-[340px] overflow-y-auto space-y-2 pr-1 mb-3"
        >
          {chatMessages.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#A79FB5]">
              No messages yet. Say hello to the rival studios!
            </div>
          ) : (
            chatMessages.map((msg) => {
              const isMine = msg.uid === currentUid;
              return (
                <div
                  key={msg.id}
                  className={`p-2.5 border ${
                    isMine
                      ? 'border-[#1FA67A]/50 bg-[#0E0B14] ml-4'
                      : 'border-[#261F34] bg-[#0E0B14] mr-4'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[10px] mb-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-extrabold uppercase tracking-wider text-[#FFB000] truncate">
                        {msg.studioName}
                      </span>
                      <span className="text-[#A79FB5] truncate">({msg.playerName})</span>
                      {isMine && (
                        <span className="px-1 bg-[#1FA67A]/20 text-[#1FA67A] text-[8px] font-extrabold uppercase">
                          YOU
                        </span>
                      )}
                    </div>
                    <span className="text-[#A79FB5] shrink-0 tabular-money">
                      {formatClockTime(msg.at)}
                    </span>
                  </div>
                  <p className="text-xs text-[#F6F1E7] break-words leading-relaxed">
                    {msg.text}
                  </p>
                </div>
              );
            })
          )}
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-1.5">
          <div className="flex gap-2">
            <input
              type="text"
              value={draft}
              maxLength={MAX_CHAT_MESSAGE_LENGTH}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Message rival studios…"
              aria-label="Room chat message"
              className="flex-1 min-w-0 bg-[#0E0B14] border border-[#261F34] focus:border-[#FFB000] px-3 py-2 text-xs text-[#F6F1E7] outline-none"
            />
            <button
              type="submit"
              disabled={sending || draft.trim().length === 0}
              className="px-4 py-2 bg-[#FFB000] hover:bg-[#ffc133] disabled:opacity-50 text-[#17121E] text-xs font-extrabold uppercase tracking-wider cursor-pointer shrink-0"
            >
              {sending ? 'Sending…' : 'Send'}
            </button>
          </div>
          <div className="flex items-center justify-between text-[10px] text-[#A79FB5] tabular-money">
            <span className="text-[#E0245E]">{chatError ?? ''}</span>
            <span>
              {draft.length}/{MAX_CHAT_MESSAGE_LENGTH}
            </span>
          </div>
        </form>
      </section>
    </div>
  );
});
