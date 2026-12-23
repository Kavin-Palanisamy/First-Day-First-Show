import { useState, type FormEvent } from 'react';
import { multiplayerApi } from '../firebase/api';

interface JoinRoomViewProps {
  initialRoomCode?: string;
  onBack: () => void;
  onJoined: (roomCode: string) => void;
}

export function JoinRoomView({ initialRoomCode = '', onBack, onJoined }: JoinRoomViewProps) {
  const [roomCode, setRoomCode] = useState(initialRoomCode.toUpperCase());
  const [playerName, setPlayerName] = useState('');
  const [studioName, setStudioName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const code = roomCode.trim().toUpperCase();
    const pName = playerName.trim();
    const sName = studioName.trim();

    if (!/^[A-Z2-9]{6}$/.test(code)) {
      setError('Enter a valid 6-character room code.');
      return;
    }
    if (!pName || !sName) {
      setError('Enter both your player name and studio name.');
      return;
    }

    setSubmitting(true);
    try {
      await multiplayerApi.joinRoom(code, pName, sName);
      onJoined(code);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0E0B14] text-[#F6F1E7] flex items-center justify-center p-5">
      <form
        onSubmit={handleSubmit}
        className="ticket-stub-dark border-2 border-[#FFB000] max-w-lg w-full p-7 sm:p-9"
      >
        <div className="text-xs font-extrabold tracking-[0.22em] uppercase text-[#FFB000]">
          INDIAN HEROINES AUCTION
        </div>
        <h1 className="font-display-condensed text-4xl sm:text-5xl uppercase mt-1 leading-none">
          Join Casting Night
        </h1>
        <p className="text-xs sm:text-sm text-[#A79FB5] mt-2">
          Max 5 studios per room. Every joined studio starts with ₹100 Cr play money.
        </p>

        <div className="mt-6 space-y-4">
          <label className="block">
            <span className="text-xs font-bold uppercase tracking-wider text-[#EAE1D0]">
              Room Code
            </span>
            <input
              type="text"
              maxLength={6}
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
              placeholder="e.g. AB12CD"
              className="mt-1.5 w-full bg-[#0E0B14] border border-[#2C243D] focus:border-[#FFB000] px-4 py-3 text-lg font-extrabold tracking-[0.22em] uppercase text-[#FFB000] tabular-money focus:outline-none"
            />
          </label>

          <label className="block">
            <span className="text-xs font-bold uppercase tracking-wider text-[#EAE1D0]">
              Player Name
            </span>
            <input
              type="text"
              maxLength={32}
              value={playerName}
              onChange={(e) => setPlayerName(e.target.value)}
              placeholder="Your name"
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
              placeholder="e.g. Cauvery Pictures"
              className="mt-1.5 w-full bg-[#0E0B14] border border-[#2C243D] focus:border-[#FFB000] px-4 py-3 text-sm font-semibold text-[#F6F1E7] focus:outline-none"
            />
          </label>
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
            {submitting ? 'Joining…' : 'Join Room'}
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
