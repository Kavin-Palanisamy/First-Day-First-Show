import { useEffect } from 'react';
import { motion } from 'framer-motion';
import { AUCTION_SET_ORDER, type AuctionSet } from '../engine/heroineTypes';
import { AuctionSetNav } from './AuctionSetNav';
import { FilmReelIcon } from './Icons';

const SET_META: Record<
  AuctionSet,
  { eyebrow: string; description: string; accent: string; beamOpacity: number }
> = {
  'Trending South Indian Heroines': {
    eyebrow: 'GRAND OPENING CEREMONY',
    description: 'Currently trending South Indian heroines open the auction floor.',
    accent: '#FFB000',
    beamOpacity: 0.42,
  },
  'Golden Era Stars': {
    eyebrow: '2000–2015 PROMINENCE',
    description: 'Established and celebrated heroines of the golden 2000–2015 era.',
    accent: '#F6F1E7',
    beamOpacity: 0.28,
  },
  'Indian Icons': {
    eyebrow: 'PAN-INDIAN SPOTLIGHT',
    description: 'Famous heroines from Hindi, Bengali, Marathi, Punjabi & regional cinema.',
    accent: '#E0245E',
    beamOpacity: 0.3,
  },
  'Rising South Stars': {
    eyebrow: 'SOUTHERN NEW WAVE',
    description: 'Emerging and rising heroines across Tamil, Telugu, Malayalam & Kannada cinema.',
    accent: '#1FA67A',
    beamOpacity: 0.3,
  },
  'Rising Indian Stars': {
    eyebrow: 'NEW GENERATION',
    description: 'Emerging and rising heroines from across the rest of Indian cinema.',
    accent: '#FFB000',
    beamOpacity: 0.32,
  },
};

interface SetIntroCardProps {
  set: AuctionSet;
  lotCount: number;
  onContinue: () => void;
}

export function SetIntroCard({ set, lotCount, onContinue }: SetIntroCardProps) {
  const setIndex = AUCTION_SET_ORDER.indexOf(set);
  const meta = SET_META[set];
  const isOpeningCeremony = set === 'Trending South Indian Heroines';

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' || e.code === 'Enter') {
        e.preventDefault();
        onContinue();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onContinue]);

  return (
    <div className="relative min-h-screen bg-[#0E0B14] text-[#F6F1E7] flex items-center justify-center p-6 overflow-hidden">
      {/* Primary Projector Beam Sweep (transform/opacity only) */}
      <motion.div
        aria-hidden="true"
        initial={{ opacity: 0, scaleY: 0.72 }}
        animate={{ opacity: meta.beamOpacity, scaleY: 1 }}
        transition={{ duration: isOpeningCeremony ? 0.8 : 0.5, ease: [0.22, 1, 0.36, 1] }}
        className="pointer-events-none fixed inset-0"
        style={{
          background:
            'conic-gradient(from 165deg at 50% -10%, rgba(255,176,0,0.48) 0deg, rgba(246,241,231,0.16) 15deg, rgba(14,11,20,0) 34deg)',
        }}
      />

      {/* Extra Dual Spotlights for MARQUEE ICONS Opening Ceremony */}
      {isOpeningCeremony && (
        <>
          <motion.div
            aria-hidden="true"
            initial={{ opacity: 0, x: -40 }}
            animate={{ opacity: 0.28, x: 0 }}
            transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
            className="pointer-events-none fixed inset-0"
            style={{
              background:
                'conic-gradient(from 125deg at 0% 0%, rgba(255,176,0,0.36) 0deg, rgba(14,11,20,0) 26deg)',
            }}
          />
          <motion.div
            aria-hidden="true"
            initial={{ opacity: 0, x: 40 }}
            animate={{ opacity: 0.28, x: 0 }}
            transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
            className="pointer-events-none fixed inset-0"
            style={{
              background:
                'conic-gradient(from 208deg at 100% 0%, rgba(224,36,94,0.3) 0deg, rgba(14,11,20,0) 26deg)',
            }}
          />
        </>
      )}

      <motion.div
        key={set}
        initial={{ opacity: 0, y: 26, scale: 0.95 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: -18 }}
        transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
        className={`relative z-10 ticket-stub-dark border-2 max-w-4xl w-full p-8 sm:p-12 text-center shadow-[0_28px_80px_rgba(0,0,0,0.9)] ${
          isOpeningCeremony ? 'border-[#FFB000]' : 'border-[#2C243D]'
        }`}
      >
        <div className="mb-7">
          <AuctionSetNav
            activeSet={set}
            completedSets={AUCTION_SET_ORDER.slice(0, Math.max(0, setIndex))}
          />
        </div>

        <FilmReelIcon
          className={`mx-auto ${isOpeningCeremony ? 'w-14 h-14' : 'w-11 h-11'}`}
          style={{ color: meta.accent }}
        />

        <div
          className="text-xs font-extrabold tracking-[0.28em] uppercase mt-4 tabular-money"
          style={{ color: meta.accent }}
        >
          {meta.eyebrow} • SET {String(setIndex + 1).padStart(2, '0')} OF{' '}
          {String(AUCTION_SET_ORDER.length).padStart(2, '0')} • {lotCount} LOT
          {lotCount === 1 ? '' : 'S'}
        </div>

        <h1
          className="font-display-condensed uppercase text-[#F6F1E7] mt-2 leading-[0.95]"
          style={{
            fontSize: isOpeningCeremony
              ? 'clamp(3.2rem, 6.4vw, 6rem)'
              : 'clamp(2.8rem, 5.2vw, 4.75rem)',
          }}
        >
          {set}
        </h1>

        <p className="text-sm sm:text-lg text-[#EAE1D0]/85 mt-3 max-w-2xl mx-auto">
          {meta.description}
        </p>

        <button
          type="button"
          onClick={onContinue}
          className="mt-8 px-9 py-3.5 bg-[#FFB000] hover:bg-[#ffc133] text-[#17121E] font-display-condensed text-2xl sm:text-3xl uppercase tracking-wide cursor-pointer"
        >
          {isOpeningCeremony ? 'Open Marquee Icons [Space]' : `Begin ${set} [Space]`}
        </button>
      </motion.div>
    </div>
  );
}
