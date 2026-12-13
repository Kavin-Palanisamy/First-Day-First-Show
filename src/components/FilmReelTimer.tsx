import { LOT_DURATION_MS } from '../engine/auctionRules';

interface FilmReelTimerProps {
  remainingMs: number;
  isOpen: boolean;
  hasBids: boolean;
}

export function FilmReelTimer({ remainingMs, isOpen, hasBids }: FilmReelTimerProps) {
  const clampedMs = Math.max(0, Math.min(LOT_DURATION_MS, remainingMs));
  const secondsLeft = Math.ceil(clampedMs / 1000);
  const progress = clampedMs / LOT_DURATION_MS;
  const isUrgent = isOpen && clampedMs > 0 && clampedMs <= 3000;

  const radius = 58;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference * (1 - progress);

  const urgencyLabel = !isOpen
    ? hasBids
      ? 'HAMMER DOWN'
      : 'PASSED'
    : clampedMs <= 1200
      ? 'GOING TWICE…'
      : clampedMs <= 3000
        ? 'GOING ONCE…'
        : 'ON THE BLOCK';

  return (
    <div className="flex items-center gap-4">
      <div className="relative w-32 h-32 sm:w-36 sm:h-36 flex items-center justify-center shrink-0">
        <svg viewBox="0 0 140 140" className="w-full h-full -rotate-90">
          {/* Outer film-reel sprocket ring */}
          <circle
            cx="70"
            cy="70"
            r="65"
            fill="none"
            stroke="#261F34"
            strokeWidth="3"
            strokeDasharray="4 6"
          />
          {/* Track ring */}
          <circle
            cx="70"
            cy="70"
            r={radius}
            fill="#16121F"
            stroke="#261F34"
            strokeWidth="8"
          />
          {/* Countdown progress arc */}
          <circle
            cx="70"
            cy="70"
            r={radius}
            fill="none"
            stroke={isUrgent ? '#E0245E' : '#FFB000'}
            strokeWidth="8"
            strokeLinecap="butt"
            strokeDasharray={circumference}
            strokeDashoffset={strokeDashoffset}
            className="transition-[stroke] duration-150"
          />
        </svg>

        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span
            className={`font-display-condensed text-4xl sm:text-5xl leading-none tabular-money ${
              isUrgent ? 'text-[#E0245E]' : 'text-[#F6F1E7]'
            }`}
          >
            {isOpen ? `${secondsLeft}s` : '0s'}
          </span>
          <span className="text-[10px] font-bold tracking-[0.18em] uppercase text-[#A79FB5] mt-1">
            CLOCK
          </span>
        </div>
      </div>

      <div className="flex flex-col">
        <span
          className={`text-xs sm:text-sm font-extrabold tracking-[0.2em] uppercase ${
            isUrgent ? 'text-[#E0245E]' : 'text-[#FFB000]'
          }`}
        >
          {urgencyLabel}
        </span>
        <span className="text-xs text-[#A79FB5] mt-1 max-w-[16ch]">
          {isOpen
            ? '10s clock resets on every valid bid'
            : hasBids
              ? 'Sold to highest studio'
              : 'No opening bid placed'}
        </span>
      </div>
    </div>
  );
}
