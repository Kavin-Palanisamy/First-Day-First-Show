import { AuctionSetNav } from '../components/AuctionSetNav';
import { FilmReelIcon, GavelIcon, TicketIcon } from '../components/Icons';
import { isFirebaseConfigured } from '../firebase/client';

interface HomeViewProps {
  onCreateRoom: () => void;
  onJoinRoom: () => void;
  onOpenSets: () => void;
  onOpenCredits: () => void;
}

export function HomeView({ onCreateRoom, onJoinRoom, onOpenSets, onOpenCredits }: HomeViewProps) {
  const configured = isFirebaseConfigured();

  return (
    <div className="relative min-h-screen bg-[#0E0B14] text-[#F6F1E7] flex flex-col justify-between p-5 sm:p-10 overflow-hidden">
      {/* Warm Projector Spotlight Cone */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 opacity-30"
        style={{
          background:
            'conic-gradient(from 165deg at 50% -12%, rgba(255,176,0,0.45) 0deg, rgba(246,241,231,0.12) 15deg, rgba(14,11,20,0) 34deg)',
        }}
      />

      <header className="relative z-10 max-w-6xl w-full mx-auto flex items-center justify-between gap-4 border-b border-[#261F34] pb-5">
        <div className="flex items-center gap-3">
          <div className="px-3 py-1 bg-[#FFB000] text-[#17121E] font-display-condensed text-xl uppercase tracking-wide">
            FDFS
          </div>
          <span className="text-xs font-extrabold tracking-[0.22em] uppercase text-[#FFB000]">
            MULTIPLAYER ROOMS • LIVE CASTING AUCTION
          </span>
        </div>
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={onOpenSets}
            className="text-xs font-bold uppercase tracking-wider text-[#FFB000] hover:underline cursor-pointer"
          >
            All Five Sets
          </button>
          <button
            type="button"
            onClick={onOpenCredits}
            className="text-xs font-bold uppercase tracking-wider text-[#A79FB5] hover:text-[#FFB000] underline cursor-pointer"
          >
            Credits
          </button>
        </div>
      </header>

      <main className="relative z-10 max-w-5xl w-full mx-auto my-10 text-center">
        <FilmReelIcon className="w-12 h-12 text-[#FFB000] mx-auto" />
        <div className="mt-4 text-xs sm:text-sm font-extrabold tracking-[0.28em] uppercase text-[#FFB000]">
          FIRST DAY FIRST SHOW
        </div>
        <h1
          className="font-display-condensed uppercase text-[#F6F1E7] leading-[0.92] mt-2"
          style={{ fontSize: 'clamp(3rem, 7vw, 6.2rem)' }}
        >
          Indian Heroines Auction
        </h1>
        <p className="mt-4 text-sm sm:text-lg text-[#EAE1D0]/85 max-w-2xl mx-auto">
          The TV is the theatre. Your phone is the paddle. Create a room, invite friends on
          WhatsApp, and compete with ₹100 Cr play money to sign your dream cast.
        </p>

        <div className="mt-9 flex flex-col sm:flex-row items-center justify-center gap-4">
          <button
            type="button"
            onClick={onCreateRoom}
            className="w-full sm:w-auto px-10 py-4 bg-[#FFB000] hover:bg-[#ffc133] text-[#17121E] font-display-condensed text-3xl uppercase tracking-wide flex items-center justify-center gap-3 shadow-[0_12px_32px_rgba(255,176,0,0.28)] cursor-pointer"
          >
            <GavelIcon className="w-7 h-7" />
            <span>Create Auction Room</span>
          </button>

          <button
            type="button"
            onClick={onJoinRoom}
            className="w-full sm:w-auto px-10 py-4 border-2 border-[#F6F1E7]/50 hover:border-[#FFB000] bg-[#16121F] text-[#F6F1E7] font-display-condensed text-3xl uppercase tracking-wide flex items-center justify-center gap-3 cursor-pointer"
          >
            <TicketIcon className="w-7 h-7 text-[#FFB000]" />
            <span>Join Auction Room</span>
          </button>
        </div>

        <div className="mt-10 max-w-5xl mx-auto">
          <AuctionSetNav activeSet="Trending South Indian Heroines" />
        </div>

        {!configured && (
          <div className="mt-6 max-w-2xl mx-auto p-3.5 border border-[#E0245E]/70 bg-[#16121F] text-xs text-[#EAE1D0]">
            Firebase client environment variables (<code className="text-[#FFB000]">VITE_FIREBASE_*</code>)
            are not fully configured. See <code className="text-[#FFB000]">FIREBASE_SETUP.md</code> to connect live rooms.
          </div>
        )}
      </main>

      <footer className="relative z-10 max-w-6xl w-full mx-auto border-t border-[#261F34] pt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-[#A79FB5]">
        <span>₹100 Cr Purse • Min 15 / Max 20 Signings • No AI Studios</span>
        <span>Private, Non-Commercial Party Game</span>
      </footer>
    </div>
  );
}
