import { AnimatePresence, motion } from 'framer-motion';
import { formatCrores } from '../engine/auctionRules';

interface MechanicalPriceProps {
  amount: number;
  label: string;
  isUrgent?: boolean;
}

export function MechanicalPrice({ amount, label, isUrgent = false }: MechanicalPriceProps) {
  const formatted = formatCrores(amount);

  return (
    <div className="flex flex-col">
      <span className="text-xs sm:text-sm font-bold tracking-[0.22em] uppercase text-[#A79FB5] mb-1">
        {label}
      </span>
      <div className="flex items-baseline gap-2 sm:gap-3 overflow-hidden">
        <span className="font-display-condensed text-4xl sm:text-6xl text-[#FFB000] leading-none">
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
            style={{ fontSize: 'clamp(4.5rem, 8.2vw, 9rem)' }}
          >
            {formatted}
          </motion.span>
        </AnimatePresence>
        <span className="font-display-condensed text-3xl sm:text-5xl text-[#F6F1E7]/85 leading-none uppercase">
          Cr
        </span>
      </div>
    </div>
  );
}
