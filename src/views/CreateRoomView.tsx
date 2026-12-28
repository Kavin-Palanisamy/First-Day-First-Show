import { useState, type FormEvent } from 'react';
import {
  ALLOWED_LOT_DURATION_SECONDS,
  buildInvitationUrl,
  buildWhatsAppShareUrl,
} from '../engine/multiplayerRules';
import { multiplayerApi } from '../firebase/api';

interface CreateRoomViewProps {
  onBack: () => void;
  onRoomCreated: (roomCode: string) => void;
}

export function CreateRoomView({ onBack, onRoomCreated }: CreateRoomViewProps) {
  const [playerName, setPlayerName] = useState('');
  const [studioName, setStudioName] = useState('');
  const [lotDurationSeconds, setLotDurationSeconds] = useState<number>(10);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdCode, setCreatedCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const pName = playerName.trim();
    const sName = studioName.trim();
    if (!pName || !sName) {
      setError('Enter both your player name and studio name.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await multiplayerApi.createRoom(pName, sName, lotDurationSeconds);
      setCreatedCode(res.roomCode);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  if (createdCode) {
    const inviteUrl = buildInvitationUrl(window.location.origin, createdCode);
    const whatsappUrl = buildWhatsAppShareUrl(createdCode, inviteUrl);

    const handleCopy = async () => {
      try {
        await navigator.clipboard.writeText(inviteUrl);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      } catch {
        setCopied(false);
      }
    };

    return (
      <div className="min-h-screen bg-[#0E0B14] text-[#F6F1E7] flex items-center justify-center p-5">
        <div className="ticket-stub-dark border-2 border-[#FFB000] max-w-xl w-full p-8 text-center">
          <div className="text-xs font-extrabold tracking-[0.24em] uppercase text-[#1FA67A]">
            ROOM CREATED SUCCESSFULLY
          </div>
          <h1 className="font-display-condensed text-5xl sm:text-6xl uppercase text-[#FFB000] mt-2 tracking-widest tabular-money">
            {createdCode}
          </h1>
          <p className="text-sm text-[#A79FB5] mt-2">
            Share this invitation link with participating studios before starting the auction.
          </p>

          <div className="mt-5 p-3 border border-[#261F34] bg-[#0E0B14] text-xs text-[#EAE1D0] break-all select-all">
            {inviteUrl}
          </div>

          <div className="mt-6 flex flex-col gap-3">
            <button
              type="button"
              onClick={handleCopy}
              className="w-full py-3 border border-[#FFB000] text-[#FFB000] hover:bg-[#FFB000] hover:text-[#17121E] font-extrabold text-xs uppercase tracking-wider cursor-pointer"
            >
              {copied ? 'Invitation Link Copied!' : 'Copy Invitation Link'}
            </button>

            <a
              href={whatsappUrl}
              target="_blank"
              rel="noreferrer"
              className="w-full py-3 bg-[#1FA67A] hover:bg-[#23bc8a] text-[#0E0B14] font-extrabold text-xs uppercase tracking-wider block"
            >
              Share via WhatsApp
            </a>

            <button
              type="button"
              onClick={() => onRoomCreated(createdCode)}
              className="w-full py-4 bg-[#FFB000] hover:bg-[#ffc133] text-[#17121E] font-display-condensed text-2xl uppercase tracking-wide cursor-pointer"
            >
              Open Room Lobby
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0E0B14] text-[#F6F1E7] flex items-center justify-center p-5">
      <form
        onSubmit={handleSubmit}
        className="ticket-stub-dark border-2 border-[#FFB000] max-w-lg w-full p-7 sm:p-9"
      >
        <div className="text-xs font-extrabold tracking-[0.22em] uppercase text-[#FFB000]">
          HOST STUDIO SETUP
        </div>
        <h1 className="font-display-condensed text-4xl sm:text-5xl uppercase mt-1 leading-none">
          Create Auction Room
        </h1>
        <p className="text-xs sm:text-sm text-[#A79FB5] mt-2">
          You join as Player 01 and compete alongside participating studios. Purse: ₹100 Cr play money.
        </p>

        <div className="mt-6 space-y-4">
          <label className="block">
            <span className="text-xs font-bold uppercase tracking-wider text-[#EAE1D0]">
              Player Name
            </span>
            <input
              type="text"
              maxLength={32}
              value={playerName}
              onChange={(e) => setPlayerName(e.target.value)}
              placeholder="e.g. Kavin"
              className="mt-1.5 w-full bg-[#0E0B14] border border-[#2C243D] focus:border-[#FFB000] px-4 py-3 text-sm font-semibold text-[#F6F1E7] focus:outline-none"
            />
          </label>

          <label className="block">
            <span className="text-xs font-bold uppercase tracking-wider text-[#EAE1D0]">
              Studio Name
            </span>
            <input
              type="text"
              maxLength={36}
              value={studioName}
              onChange={(e) => setStudioName(e.target.value)}
              placeholder="e.g. Madras Talkies"
              className="mt-1.5 w-full bg-[#0E0B14] border border-[#2C243D] focus:border-[#FFB000] px-4 py-3 text-sm font-semibold text-[#F6F1E7] focus:outline-none"
            />
          </label>

          <div>
            <span className="block text-xs font-bold uppercase tracking-wider text-[#EAE1D0]">
              Auction Lot Timer
            </span>
            <div className="mt-1.5 grid grid-cols-4 gap-2">
              {ALLOWED_LOT_DURATION_SECONDS.map((sec) => {
                const selected = lotDurationSeconds === sec;
                return (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => setLotDurationSeconds(sec)}
                    className={`py-2.5 text-sm font-extrabold tabular-money border transition cursor-pointer ${
                      selected
                        ? 'bg-[#FFB000] border-[#FFB000] text-[#17121E]'
                        : 'bg-[#0E0B14] border-[#2C243D] text-[#EAE1D0] hover:border-[#FFB000]'
                    }`}
                  >
                    {sec}s
                  </button>
                );
              })}
            </div>
            <p className="mt-1 text-[11px] text-[#A79FB5]">
              Countdown resets to {lotDurationSeconds}s on every valid bid.
            </p>
          </div>
        </div>

        {error && (
          <div className="mt-4 p-3 border border-[#E0245E] bg-[#0E0B14] text-xs text-[#E0245E]">
            {error}
          </div>
        )}

        <div className="mt-6 flex flex-col gap-3">
          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3.5 bg-[#FFB000] hover:bg-[#ffc133] disabled:opacity-60 text-[#17121E] font-display-condensed text-2xl uppercase tracking-wide cursor-pointer"
          >
            {submitting ? 'Creating Room…' : 'Create Room'}
          </button>
          <button
            type="button"
            onClick={onBack}
            className="w-full py-2.5 border border-[#2C243D] text-xs font-bold uppercase tracking-wider text-[#A79FB5] hover:text-[#F6F1E7] cursor-pointer"
          >
            Back
          </button>
        </div>
      </form>
    </div>
  );
}
