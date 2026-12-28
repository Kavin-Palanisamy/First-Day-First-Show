import { AUCTION_SET_ORDER, type AuctionSet } from '../engine/heroineTypes';

interface AuctionSetNavProps {
  activeSet?: AuctionSet | null;
  completedSets?: AuctionSet[];
}

export function AuctionSetNav({
  activeSet = null,
  completedSets = [],
}: AuctionSetNavProps) {
  const completed = new Set(completedSets);

  return (
    <nav
      aria-label="Auction sets"
      className="w-full grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-3"
    >
      {AUCTION_SET_ORDER.map((setName, idx) => {
        const isActive = activeSet === setName;
        const isDone = completed.has(setName) && !isActive;
        const isLastOnMobile = idx === AUCTION_SET_ORDER.length - 1;

        return (
          <div
            key={setName}
            aria-current={isActive ? 'step' : undefined}
            className={`min-w-0 flex flex-col items-center justify-center text-center px-3 py-2.5 border transition-colors ${
              isLastOnMobile ? 'col-span-2 sm:col-span-1' : ''
            } ${
              isActive
                ? 'bg-[#FFB000] text-[#17121E] border-[#FFB000] shadow-[0_0_20px_rgba(255,176,0,0.22)]'
                : isDone
                  ? 'bg-[#1FA67A]/15 text-[#1FA67A] border-[#1FA67A]/55'
                  : 'bg-[#0E0B14] text-[#EAE1D0] border-[#2C243D]'
            }`}
          >
            <span
              className={`text-[10px] font-extrabold tracking-[0.18em] uppercase tabular-money ${
                isActive ? 'text-[#17121E]/75' : isDone ? 'text-[#1FA67A]' : 'text-[#A79FB5]'
              }`}
            >
              SET {String(idx + 1).padStart(2, '0')}
            </span>
            <span className="mt-0.5 font-display-bold text-[11px] sm:text-xs tracking-[0.05em] leading-tight uppercase text-center break-words max-w-full">
              {setName}
            </span>
          </div>
        );
      })}
    </nav>
  );
}
