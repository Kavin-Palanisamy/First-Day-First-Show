import { useState } from 'react';
import {
  ALLOWED_LOT_DURATION_SECONDS,
  MULTIPLAYER_MIN_PLAYERS_TO_START,
  buildInvitationUrl,
  buildWhatsAppShareUrl,
  checkAuctionCapacityFeasibility,
  formatQuarterCr,
  getPlayerPurseQuarterCr,
} from '../engine/multiplayerRules';
import type { RoomState } from '../engine/multiplayerTypes';
import { multiplayerApi } from '../firebase/api';

interface RoomLobbyViewProps {
  room: RoomState;
  currentUid: string;
  eligibleHeroineCount?: number;
}

export function RoomLobbyView({
  room,
  currentUid,
  eligibleHeroineCount,
}: RoomLobbyViewProps) {
  const [starting, setStarting] = useState(false);
  const [updatingTimer, setUpdatingTimer] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const players = Object.values(room.players ?? {}).sort((a, b) => a.joinOrder - b.joinOrder);
  const isHost = room.metadata.hostUid === currentUid;
  const lotDurationSec = Math.round((room.metadata.lotDurationMs ?? 10_000) / 1000);
  const resolvedEligibleCount = eligibleHeroineCount ?? 194;
  const feasibility = checkAuctionCapacityFeasibility({
    eligibleHeroineCount: resolvedEligibleCount,
    studioCount: players.length,
  });
  const canStart =
    isHost && players.length >= MULTIPLAYER_MIN_PLAYERS_TO_START && feasibility.feasible;
  const inviteUrl = buildInvitationUrl(window.location.origin, room.metadata.roomCode);
  const whatsappUrl = buildWhatsAppShareUrl(room.metadata.roomCode, inviteUrl);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const handleTimerSelect = async (sec: number) => {
    if (!isHost || updatingTimer || sec === lotDurationSec) return;
    setError(null);
    setUpdatingTimer(true);
    try {
      await multiplayerApi.updateTimer(room.metadata.roomCode, sec);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setUpdatingTimer(false);
    }
  };

  const handleStart = async () => {
    setError(null);
    setStarting(true);
    try {
      await multiplayerApi.startAuction(room.metadata.roomCode);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0E0B14] text-[#F6F1E7] p-5 sm:p-10 flex flex-col justify-between">
      <header className="max-w-5xl w-full mx-auto flex flex-wrap items-center justify-between gap-4 border-b border-[#261F34] pb-5">
        <div>
          <span className="text-[11px] font-extrabold tracking-[0.24em] uppercase text-[#FFB000]">
            CASTING NIGHT — ROOM LOBBY
          </span>
          <h1 className="font-display-condensed text-4xl sm:text-5xl uppercase leading-none mt-1 tabular-money">
            ROOM {room.metadata.roomCode}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="px-4 py-2 border-2 border-[#FFB000] bg-[#16121F] text-[#FFB000] text-sm font-extrabold uppercase tracking-wider tabular-money">
            {players.length} {players.length === 1 ? 'STUDIO' : 'STUDIOS'} JOINED
          </span>
          <span className="px-3 py-2 border border-[#261F34] bg-[#16121F] text-xs font-bold uppercase tracking-wider text-[#A79FB5] tabular-money">
            Max Feasible: {feasibility.maxFeasibleStudios} Studios ({resolvedEligibleCount} Eligible Heroines)
          </span>
        </div>
      </header>

      {!feasibility.feasible && (
        <div className="max-w-5xl w-full mx-auto mt-4 border-2 border-[#E0245E] bg-[#1A1019] p-4 text-xs sm:text-sm text-[#F6F1E7]">
          <strong className="text-[#E0245E] uppercase tracking-wider block mb-1">
            Minimum Squad Feasibility Warning
          </strong>
          {feasibility.reason}
        </div>
      )}

      <main className="max-w-5xl w-full mx-auto my-8 grid lg:grid-cols-[1.2fr_0.8fr] gap-6 items-start">
        <section className="space-y-3">
          {players.map((p) => (
            <div
              key={p.uid}
              className="ticket-stub-dark border border-[#2C243D] px-5 py-4 flex items-center justify-between gap-4"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                      p.online ? 'bg-[#1FA67A]' : 'bg-[#E0245E]'
                    }`}
                  />
                  <span className="font-display-condensed text-2xl uppercase truncate">
                    {p.studioName}
                  </span>
                  {p.role === 'host' && (
                    <span className="px-1.5 py-0.5 bg-[#FFB000] text-[#17121E] text-[10px] font-extrabold uppercase">
                      HOST
                    </span>
                  )}
                </div>
                <div className="text-xs text-[#A79FB5] mt-0.5">
                  {p.playerName} • {p.online ? 'Connected' : 'Disconnected'}
                </div>
              </div>
              <div className="font-display-condensed text-2xl text-[#FFB000] tabular-money shrink-0">
                ₹{formatQuarterCr(getPlayerPurseQuarterCr(p, room.metadata.unitVersion))} Cr
              </div>
            </div>
          ))}
        </section>

        <section className="ticket-stub border-2 border-[#FFB000] p-6">
          <div className="text-xs font-extrabold tracking-[0.2em] uppercase text-[#E0245E]">
            INVITE FRIENDS
          </div>
          <div className="mt-2 p-2.5 bg-[#EAE1D0] text-[11px] font-semibold text-[#17121E] break-all select-all">
            {inviteUrl}
          </div>

          <div className="mt-4 flex flex-col gap-2.5">
            <button
              type="button"
              onClick={handleCopy}
              className="w-full py-2.5 border border-[#17121E] text-[#17121E] font-extrabold text-xs uppercase tracking-wider cursor-pointer"
            >
              {copied ? 'Link Copied!' : 'Copy Invitation Link'}
            </button>
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noreferrer"
              className="w-full py-2.5 bg-[#1FA67A] text-[#0E0B14] font-extrabold text-xs uppercase tracking-wider text-center block"
            >
              Share via WhatsApp
            </a>
          </div>

          {/* Host-Controlled Auction Timer Selector */}
          <div className="mt-5 pt-4 border-t border-dashed border-[#17121E]/25">
            <div className="flex items-center justify-between text-[11px] font-extrabold uppercase tracking-wider text-[#17121E]">
              <span>Auction Timer</span>
              <span className="text-[#E0245E] tabular-money">{lotDurationSec}s clock</span>
            </div>
            {isHost ? (
              <div className="mt-2 grid grid-cols-4 gap-1.5">
                {ALLOWED_LOT_DURATION_SECONDS.map((sec) => {
                  const selected = sec === lotDurationSec;
                  return (
                    <button
                      key={sec}
                      type="button"
                      disabled={updatingTimer}
                      onClick={() => void handleTimerSelect(sec)}
                      className={`py-2 text-xs font-extrabold uppercase border tabular-money cursor-pointer transition ${
                        selected
                          ? 'bg-[#17121E] border-[#17121E] text-[#FFB000]'
                          : 'bg-[#F6F1E7] border-[#17121E]/30 text-[#17121E] hover:border-[#17121E]'
                      }`}
                    >
                      {sec}s
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="mt-1 text-[11px] text-[#17121E]/75">
                Host configured a {lotDurationSec}-second bid clock per lot.
              </p>
            )}
          </div>

          {error && (
            <div className="mt-4 p-2.5 border border-[#E0245E] text-xs text-[#E0245E]">
              {error}
            </div>
          )}

          <div className="mt-5 pt-4 border-t border-dashed border-[#17121E]/25">
            {isHost ? (
              <button
                type="button"
                disabled={!canStart || starting}
                onClick={handleStart}
                className="w-full py-4 bg-[#E0245E] hover:bg-[#c81d52] disabled:bg-[#17121E]/25 disabled:text-[#17121E]/55 text-[#F6F1E7] font-display-condensed text-3xl uppercase tracking-wide cursor-pointer"
              >
                {starting ? 'Starting…' : 'Start Auction'}
              </button>
            ) : (
              <div className="w-full py-4 text-center bg-[#17121E] text-[#FFB000] font-display-condensed text-2xl uppercase tracking-wide">
                Waiting for Host…
              </div>
            )}
            {isHost && players.length < MULTIPLAYER_MIN_PLAYERS_TO_START && (
              <p className="text-[11px] text-[#17121E]/75 mt-2 text-center">
                At least {MULTIPLAYER_MIN_PLAYERS_TO_START} studios must join to start.
              </p>
            )}
          </div>
        </section>
      </main>

      <footer className="max-w-5xl w-full mx-auto border-t border-[#261F34] pt-4 text-xs text-[#A79FB5] flex flex-wrap justify-between gap-2">
        <span>
          {lotDurationSec}s Lot Timer • Min 15 / Max 20 Signings • ₹100 Cr Starting Purse
        </span>
        <span>No AI Studios — Real Participants Only</span>
      </footer>
    </div>
  );
}
