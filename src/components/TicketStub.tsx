import { motion } from 'framer-motion';
import {
  MAX_SQUAD_SIZE,
  TARGET_SQUAD_SIZE,
  formatCrores,
  type StudioState,
} from '../engine/auctionRules';

interface TicketStubProps {
  studio: StudioState;
  index: number;
  isLeading: boolean;
  canBid?: boolean;
  disabledReason?: string | null;
  nextBidAmount?: number;
  interactive?: boolean;
  actionVerb?: 'BID' | 'SIGN';
  onBid?: () => void;
}

export function TicketStub({
  studio,
  index,
  isLeading,
  canBid = false,
  disabledReason = null,
  nextBidAmount,
  interactive = false,
  actionVerb = 'BID',
  onBid,
}: TicketStubProps) {
  const filledCount = studio.movieIds.length;
  const ticketClass = isLeading ? 'ticket-stub' : 'ticket-stub-dark';

  const content = (
    <div
      className={`${ticketClass} relative flex flex-col justify-between px-4 py-3 border transition-colors duration-150 min-w-[168px] sm:min-w-[186px] ${
        isLeading
          ? 'border-[#FFB000] shadow-[0_0_28px_rgba(255,176,0,0.35)]'
          : canBid
            ? 'border-[#3B314E] hover:border-[#FFB000]'
            : 'border-[#261F34]'
      }`}
    >
      {/* Top Row: Studio Index + Leading/Bid Badge */}
      <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-dashed border-current/25">
        <span
          className={`text-[11px] font-bold tracking-[0.14em] uppercase tabular-money ${
            isLeading ? 'text-[#E0245E]' : 'text-[#A79FB5]'
          }`}
        >
          {interactive ? `[${index + 1}] ` : ''}ST-{String(index + 1).padStart(2, '0')}
        </span>
        {isLeading ? (
          <span className="px-1.5 py-0.5 text-[10px] font-extrabold tracking-widest uppercase bg-[#E0245E] text-[#F6F1E7] rounded-[2px]">
            LEADING
          </span>
        ) : interactive && canBid && nextBidAmount !== undefined ? (
          <span className="px-1.5 py-0.5 text-[10px] font-extrabold tracking-wider uppercase bg-[#FFB000] text-[#17121E] rounded-[2px] tabular-money">
            {actionVerb} ₹{formatCrores(nextBidAmount)}
          </span>
        ) : (
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#A79FB5]">
            {filledCount}/{MAX_SQUAD_SIZE}
          </span>
        )}
      </div>

      {/* Studio Name */}
      <div className="py-1.5">
        <div
          className={`font-display-condensed text-lg sm:text-xl leading-tight truncate uppercase ${
            isLeading ? 'text-[#17121E]' : 'text-[#F6F1E7]'
          }`}
          title={studio.name}
        >
          {studio.name}
        </div>
      </div>

      {/* Bottom Row: Purse + 5 Mandatory & 3 Optional Slot Dots */}
      <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-dashed border-current/25">
        <div
          className={`font-display-condensed text-xl sm:text-2xl leading-none tabular-money ${
            isLeading ? 'text-[#17121E]' : 'text-[#FFB000]'
          }`}
        >
          ₹{formatCrores(studio.purse)}
          <span className="text-xs font-bold ml-0.5 opacity-80">Cr</span>
        </div>

        <div
          className="flex items-center gap-1"
          aria-label={`${filledCount} of ${TARGET_SQUAD_SIZE} target films, max ${MAX_SQUAD_SIZE}`}
        >
          {Array.from({ length: MAX_SQUAD_SIZE }).map((_, slotIdx) => {
            const isFilled = slotIdx < filledCount;
            const isMandatory = slotIdx < TARGET_SQUAD_SIZE;
            return (
              <span
                key={slotIdx}
                className={`inline-block rounded-full ${
                  isMandatory ? 'w-2.5 h-2.5' : 'w-2 h-2'
                } ${
                  isFilled
                    ? isLeading
                      ? 'bg-[#1FA67A] ring-1 ring-[#17121E]'
                      : 'bg-[#1FA67A]'
                    : isMandatory
                      ? isLeading
                        ? 'border-[1.5px] border-[#17121E]/60'
                        : 'border-[1.5px] border-[#F6F1E7]/45'
                      : isLeading
                        ? 'border border-[#17121E]/30'
                        : 'border border-[#A79FB5]/30'
                }`}
              />
            );
          })}
        </div>
      </div>

      {/* Subtle Disabled Reason when hovering or blocked */}
      {interactive && !isLeading && !canBid && disabledReason && (
        <div className="mt-1 text-[10px] font-semibold tracking-wide text-[#E0245E] truncate">
          {disabledReason}
        </div>
      )}
    </div>
  );

  if (interactive) {
    return (
      <motion.button
        type="button"
        onClick={onBid}
        disabled={!canBid}
        animate={{ y: isLeading ? -12 : 0 }}
        whileTap={canBid ? { scale: 0.97 } : undefined}
        transition={{ type: 'spring', stiffness: 420, damping: 24 }}
        className={`text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FFB000] rounded-[3px] ${
          canBid ? 'cursor-pointer' : 'cursor-not-allowed opacity-90'
        }`}
        aria-label={`${actionVerb} for ${studio.name}${canBid ? `, ₹${nextBidAmount} Cr` : `, ${disabledReason ?? 'unavailable'}`}`}
      >
        {content}
      </motion.button>
    );
  }

  return (
    <motion.div
      animate={{ y: isLeading ? -12 : 0 }}
      transition={{ type: 'spring', stiffness: 420, damping: 24 }}
    >
      {content}
    </motion.div>
  );
}
