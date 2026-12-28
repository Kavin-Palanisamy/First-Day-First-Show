import { LOT_DURATION_MS } from '../engine/auctionRules';

interface FilmReelTimerProps {
  remainingMs: number;
  durationMs?: number;
  isOpen: boolean;
  hasBids: boolean;
  compact?: boolean;
  openSubtext?: string;
  closedWithLeaderSubtext?: string;
  closedEmptySubtext?: string;
}

export function FilmReelTimer({
  remainingMs,
  durationMs = LOT_DURATION_MS,
  isOpen,
  hasBids,
  compact = false,
  openSubtext,
  closedWithLeaderSubtext = 'Signed by highest studio',
  closedEmptySubtext = 'No studio signed this lot',
}: FilmReelTimerProps) {
  const safeDuration = Math.max(1000, durationMs);
  const clampedMs = Math.max(0, Math.min(safeDuration, remainingMs));
  const secondsLeft = Math.ceil(clampedMs / 1000);
  const progress = clampedMs / safeDuration;
  const isUrgent = isOpen && clampedMs > 0 && clampedMs <= 3000;
  const resolvedOpenSubtext =
    openSubtext ?? `${Math.round(safeDuration / 1000)}s clock resets on every valid bid`;

  const radius = 58;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference * (1 - progress);

  const urgencyLabel = !isOpen
    ? hasBids
      ? 'HAMMER DOWN'
      : 'PASSED'
    : clampedMs === 0
      ? 'CLOSING LOT…'
      : clampedMs <= 1200
        ? 'GOING TWICE…'
        : clampedMs <= 3000
          ? 'GOING ONCE…'
          : 'ON THE BLOCK';

  return (
    <div className={`flex items-center min-w-0 no-bid-select ${compact ? 'gap-2.5' : 'gap-4'}`}>
      <div
        className={`relative flex items-center justify-center shrink-0 ${
          compact ? 'w-20 h-20' : 'w-28 h-28 sm:w-32 sm:h-32'
        }`}
      >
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
            className={`font-display-condensed leading-none tabular-money ${
              compact ? 'text-2xl' : 'text-3xl sm:text-4xl'
            } ${isUrgent ? 'text-[#E0245E]' : 'text-[#F6F1E7]'}`}
          >
            {isOpen ? `${secondsLeft}s` : '0s'}
          </span>
          <span className="text-[9px] font-bold tracking-[0.16em] uppercase text-[#A79FB5] mt-0.5">
            CLOCK
          </span>
        </div>
      </div>

      <div className="flex flex-col min-w-0">
        <span
          className={`font-extrabold tracking-[0.16em] uppercase leading-tight ${
            compact ? 'text-[11px]' : 'text-xs sm:text-sm'
          } ${isUrgent ? 'text-[#E0245E]' : 'text-[#FFB000]'}`}
        >
          {urgencyLabel}
        </span>
        <span className={`text-[11px] text-[#A79FB5] mt-1 ${compact ? 'max-w-[13ch]' : 'max-w-[16ch]'}`}>
          {isOpen
            ? resolvedOpenSubtext
            : hasBids
              ? closedWithLeaderSubtext
              : closedEmptySubtext}
        </span>
      </div>
    </div>
  );
}
