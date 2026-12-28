import { memo, useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { getTmdbProfileSrcSet, getTmdbProfileUrl } from '../data/tmdbImages';
import type { HeroinePublic } from '../engine/heroineTypes';

function getMonogram(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'F';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function MarigoldGarland() {
  return (
    <motion.svg
      initial={{ y: -24, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      transition={{ type: 'spring', stiffness: 320, damping: 20 }}
      viewBox="0 0 280 76"
      aria-hidden="true"
      className="pointer-events-none absolute -top-2 left-0 w-full z-20"
    >
      <path d="M -6 8 Q 140 86 286 8" fill="none" stroke="#1FA67A" strokeWidth="5" />
      {[
        [10, 14, '#FFB000'],
        [34, 24, '#E0245E'],
        [60, 33, '#FFB000'],
        [88, 40, '#CC8400'],
        [116, 44, '#FFB000'],
        [140, 46, '#E0245E'],
        [164, 44, '#FFB000'],
        [192, 40, '#CC8400'],
        [220, 33, '#FFB000'],
        [246, 24, '#E0245E'],
        [270, 14, '#FFB000'],
      ].map(([cx, cy, fill], i) => (
        <g key={i}>
          <circle cx={Number(cx)} cy={Number(cy)} r="10.5" fill={String(fill)} />
          <circle cx={Number(cx)} cy={Number(cy)} r="4.5" fill="#F6F1E7" opacity="0.28" />
        </g>
      ))}
    </motion.svg>
  );
}

interface HeroineCutoutProps {
  heroine: HeroinePublic;
  signedToStudioName?: string | null;
  unsigned?: boolean;
  compact?: boolean;
}

export const HeroineCutout = memo(function HeroineCutout({
  heroine,
  signedToStudioName = null,
  unsigned = false,
  compact = false,
}: HeroineCutoutProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);

  useEffect(() => {
    setImgFailed(false);
    setImgLoaded(false);
  }, [heroine.id, heroine.profilePath]);

  const photoUrl = getTmdbProfileUrl(heroine.profilePath, 'w500');
  const photoSrcSet = getTmdbProfileSrcSet(heroine.profilePath);
  const showPhoto = Boolean(photoUrl) && !imgFailed;

  return (
    <div className="relative flex flex-col items-center no-bid-select">
      {/* Warm Stage Overhead Spotlight Cone (transform/opacity only) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-10 left-1/2 -translate-x-1/2 w-[92%] h-28 opacity-40"
        style={{
          background:
            'radial-gradient(ellipse at center, rgba(255,176,0,0.48) 0%, rgba(14,11,20,0) 70%)',
        }}
      />

      {/* Tall Cut-Out Frame (2:3 portrait proportions) */}
      <div
        className={`relative aspect-[2/3] bg-[#16121F] overflow-hidden ${
          compact
            ? 'w-24 border border-[#F6F1E7]/30 shadow-[0_10px_24px_rgba(0,0,0,0.75)]'
            : 'w-[240px] sm:w-[300px] lg:w-[356px] border-2 border-[#F6F1E7]/30 shadow-[0_26px_64px_rgba(0,0,0,0.88)]'
        }`}
      >
        {showPhoto ? (
          <>
            {!imgLoaded && (
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-[#16121F] flex items-center justify-center"
              >
                <span className="text-[11px] font-bold tracking-[0.2em] uppercase text-[#A79FB5]">
                  Loading portrait…
                </span>
              </div>
            )}
            <img
              src={photoUrl!}
              srcSet={photoSrcSet}
              sizes="(max-width: 640px) 240px, (max-width: 1024px) 300px, 356px"
              alt={`${heroine.name} portrait`}
              loading="lazy"
              decoding="async"
              onLoad={() => setImgLoaded(true)}
              onError={() => setImgFailed(true)}
              className={`w-full h-full object-cover object-top block transition-opacity duration-200 ${
                imgLoaded ? 'opacity-100' : 'opacity-0'
              }`}
            />
          </>
        ) : (
          /* Designed Monogram Card — never uses another person's photo */
          <div className="w-full h-full flex flex-col justify-between p-6 bg-[#16121F] border-4 border-double border-[#FFB000]/75 text-center">
            <div className="flex items-center justify-between text-[11px] font-bold tracking-[0.2em] uppercase text-[#FFB000]">
              <span>{heroine.primaryIndustry}</span>
              <span className="tabular-money">{heroine.debutYear}</span>
            </div>
            <div className="flex flex-col items-center gap-4 my-auto">
              <div className="w-28 h-28 rounded-full border-2 border-[#FFB000] bg-[#0E0B14] flex items-center justify-center font-display-condensed text-5xl text-[#FFB000] shadow-[0_0_32px_rgba(255,176,0,0.18)]">
                {getMonogram(heroine.name)}
              </div>
              <div className="font-display-condensed text-3xl sm:text-4xl leading-none uppercase text-[#F6F1E7]">
                {heroine.name}
              </div>
              <div className="w-16 h-0.5 bg-[#E0245E]" />
              <div className="text-xs font-semibold uppercase tracking-[0.18em] text-[#A79FB5]">
                {heroine.era}
              </div>
            </div>
            <div className="text-[10px] font-bold tracking-[0.22em] uppercase text-[#A79FB5]">
              INDIAN HEROINES AUCTION
            </div>
          </div>
        )}

        {/* Garland on SIGNED */}
        {signedToStudioName && <MarigoldGarland />}

        {/* SIGNED Stamp Overlay */}
        {signedToStudioName && (
          <motion.div
            initial={{ scale: 1.5, opacity: 0, rotate: -14 }}
            animate={{ scale: 1, opacity: 1, rotate: -8 }}
            transition={{ type: 'spring', stiffness: 460, damping: 22 }}
            className="absolute inset-0 flex items-center justify-center bg-[#0E0B14]/45 p-2 z-10"
          >
            <div
              className={`border-[#FFB000] bg-[#16121F]/95 text-center shadow-[0_14px_36px_rgba(0,0,0,0.88)] ${
                compact ? 'border-2 px-2 py-1' : 'border-4 px-6 py-3.5'
              }`}
            >
              <div
                className={`font-display-condensed text-[#FFB000] leading-none tracking-wider uppercase ${
                  compact ? 'text-xl' : 'text-4xl sm:text-5xl'
                }`}
              >
                SIGNED
              </div>
              {!compact && (
                <div className="mt-1 text-xs sm:text-sm font-extrabold tracking-[0.16em] uppercase text-[#F6F1E7]">
                  {signedToStudioName}
                </div>
              )}
            </div>
          </motion.div>
        )}

        {/* PASSED Stamp Overlay */}
        {unsigned && (
          <motion.div
            initial={{ scale: 1.35, opacity: 0, rotate: 8 }}
            animate={{ scale: 1, opacity: 1, rotate: 5 }}
            transition={{ type: 'spring', stiffness: 420, damping: 24 }}
            className="absolute inset-0 flex items-center justify-center bg-[#0E0B14]/68 p-2 z-10"
          >
            <div
              className={`border-[#E0245E] bg-[#16121F]/95 text-center ${
                compact ? 'border-2 px-2 py-1' : 'border-4 px-5 py-3'
              }`}
            >
              <div
                className={`font-display-condensed text-[#E0245E] leading-none tracking-wider uppercase ${
                  compact ? 'text-xl' : 'text-4xl'
                }`}
              >
                PASSED
              </div>
              {!compact && (
                <div className="mt-1 text-[11px] font-bold tracking-[0.18em] uppercase text-[#F6F1E7]">
                  NO STUDIO SIGNED THIS LOT
                </div>
              )}
            </div>
          </motion.div>
        )}
      </div>

      {/* Theatre Stage Plinth */}
      <div
        className={`bg-[#261F34] border-t-2 border-[#FFB000]/75 shadow-[0_8px_24px_rgba(0,0,0,0.9)] ${
          compact ? 'w-28 h-2' : 'w-[276px] sm:w-[344px] lg:w-[400px] h-4'
        }`}
      />
    </div>
  );
});
