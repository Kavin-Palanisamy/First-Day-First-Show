import { AnimatePresence, motion } from 'framer-motion';
import { formatCrores } from '../engine/auctionRules';

interface MechanicalPriceProps {
  amount: number;
  label: string;
  isUrgent?: boolean;
  compact?: boolean;
}

export function MechanicalPrice({
  amount,
  label,
  isUrgent = false,
  compact = false,
}: MechanicalPriceProps) {
  const formatted = formatCrores(amount);

  return (
    <div className="flex flex-col min-w-0 no-bid-select">
      <span className="text-[11px] sm:text-xs font-bold tracking-[0.2em] uppercase text-[#A79FB5] mb-1">
        {label}
      </span>
      <div className="flex items-baseline gap-1.5 sm:gap-2 overflow-hidden">
        <span
          className={`font-display-condensed text-[#FFB000] leading-none ${
            compact ? 'text-2xl sm:text-3xl' : 'text-3xl sm:text-5xl'
          }`}
        >
          ₹
        </span>
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={formatted}
            initial={{ y: '55%', opacity: 0 }}
            animate={{ y: '0%', opacity: 1 }}
            exit={{ y: '-55%', opacity: 0 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className={`font-display-condensed tabular-money leading-[0.88] tracking-tight ${
              isUrgent ? 'text-[#E0245E]' : 'text-[#F6F1E7]'
            }`}
            style={{
              fontSize: compact
                ? 'clamp(2.5rem, 3.6vw, 3.5rem)'
                : 'clamp(3.25rem, 6.2vw, 7.25rem)',
            }}
          >
            {formatted}
          </motion.span>
        </AnimatePresence>
        <span
          className={`font-display-condensed text-[#F6F1E7]/85 leading-none uppercase ${
            compact ? 'text-xl sm:text-2xl' : 'text-2xl sm:text-4xl'
          }`}
        >
          Cr
        </span>
      </div>
    </div>
  );
}
