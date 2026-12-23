import { useState } from 'react';
import {
  MULTIPLAYER_MIN_PLAYERS_TO_START,
  buildInvitationUrl,
  buildWhatsAppShareUrl,
  formatQuarterCr,
  getPlayerPurseQuarterCr,
} from '../engine/multiplayerRules';
import type { RoomState } from '../engine/multiplayerTypes';
import { multiplayerApi } from '../firebase/api';

interface RoomLobbyViewProps {
  room: RoomState;
  currentUid: string;
}

export function RoomLobbyView({ room, currentUid }: RoomLobbyViewProps) {
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const players = Object.values(room.players ?? {}).sort((a, b) => a.joinOrder - b.joinOrder);
  const isHost = room.metadata.hostUid === currentUid;
  const canStart = isHost && players.length >= MULTIPLAYER_MIN_PLAYERS_TO_START;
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

        <span className="px-4 py-2 border-2 border-[#FFB000] bg-[#16121F] text-[#FFB000] text-sm font-extrabold uppercase tracking-wider tabular-money">
          {players.length} / {room.metadata.maxPlayers} STUDIOS JOINED
        </span>
      </header>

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

          {error && (
            <div className="mt-4 p-2.5 border border-[#E0245E] text-xs text-[#E0245E]">
              {error}
            </div>
          )}

          <div className="mt-6 pt-4 border-t border-dashed border-[#17121E]/25">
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
            {isHost && !canStart && (
              <p className="text-[11px] text-[#17121E]/75 mt-2 text-center">
                At least {MULTIPLAYER_MIN_PLAYERS_TO_START} studios must join to start.
              </p>
            )}
          </div>
        </section>
      </main>

      <footer className="max-w-5xl w-full mx-auto border-t border-[#261F34] pt-4 text-xs text-[#A79FB5] flex flex-wrap justify-between gap-2">
        <span>
          {Math.round((room.metadata.lotDurationMs ?? 10_000) / 1000)}s Lot Timer • Min 15 / Max 20 Signings • ₹100 Cr Starting Purse
        </span>
        <span>No AI Studios — Real Participants Only</span>
      </footer>
    </div>
  );
}
