import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import type { MoviePublic } from '../engine/auctionRules';
import { FilmReelIcon } from './Icons';

interface PosterCutoutProps {
  movie: MoviePublic;
  soldToStudioName?: string | null;
  unsold?: boolean;
}

export function PosterCutout({
  movie,
  soldToStudioName = null,
  unsold = false,
}: PosterCutoutProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [movie.id]);

  return (
    <div className="relative flex flex-col items-center">
      {/* Warm Stage Overhead Rim Light */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-8 left-1/2 -translate-x-1/2 w-[85%] h-24 opacity-35"
        style={{
          background:
            'radial-gradient(ellipse at center, rgba(255,176,0,0.45) 0%, rgba(14,11,20,0) 70%)',
        }}
      />

      {/* Tall Cut-Out Frame */}
      <div className="relative w-[240px] sm:w-[300px] lg:w-[360px] aspect-[2/3] bg-[#16121F] border-2 border-[#F6F1E7]/25 shadow-[0_24px_60px_rgba(0,0,0,0.85)] overflow-hidden">
        {!imgFailed ? (
          <img
            src={movie.poster}
            alt={`${movie.title} theatrical poster`}
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover block"
          />
        ) : (
          /* Designed Theatre Title Card Fallback */
          <div className="w-full h-full flex flex-col justify-between p-6 bg-[#16121F] border-4 border-double border-[#FFB000]/70 text-center">
            <div className="flex items-center justify-between text-[11px] font-bold tracking-[0.2em] uppercase text-[#FFB000]">
              <span>{movie.language}</span>
              <span>{movie.year}</span>
            </div>
            <div className="flex flex-col items-center gap-3 my-auto">
              <FilmReelIcon className="w-10 h-10 text-[#FFB000]" />
              <div className="font-display-condensed text-3xl sm:text-4xl leading-none uppercase text-[#F6F1E7]">
                {movie.title}
              </div>
              <div className="w-16 h-0.5 bg-[#E0245E]" />
              <div className="text-xs font-semibold uppercase tracking-[0.16em] text-[#A79FB5]">
                Dir. {movie.director}
              </div>
            </div>
            <div className="text-[10px] font-bold tracking-[0.22em] uppercase text-[#A79FB5]">
              FIRST DAY FIRST SHOW EDITION
            </div>
          </div>
        )}

        {/* SOLD Stamp Overlay */}
        {soldToStudioName && (
          <motion.div
            initial={{ scale: 1.5, opacity: 0, rotate: -14 }}
            animate={{ scale: 1, opacity: 1, rotate: -8 }}
            transition={{ type: 'spring', stiffness: 460, damping: 22 }}
            className="absolute inset-0 flex items-center justify-center bg-[#0E0B14]/45 p-4"
          >
            <div className="border-4 border-[#FFB000] bg-[#16121F]/95 px-5 py-3 text-center shadow-[0_12px_32px_rgba(0,0,0,0.85)]">
              <div className="font-display-condensed text-4xl sm:text-5xl text-[#FFB000] leading-none tracking-wider uppercase">
                SOLD
              </div>
              <div className="mt-1 text-xs sm:text-sm font-extrabold tracking-[0.16em] uppercase text-[#F6F1E7]">
                {soldToStudioName}
              </div>
            </div>
          </motion.div>
        )}

        {/* UNSOLD Stamp Overlay */}
        {unsold && (
          <motion.div
            initial={{ scale: 1.35, opacity: 0, rotate: 8 }}
            animate={{ scale: 1, opacity: 1, rotate: 5 }}
            transition={{ type: 'spring', stiffness: 420, damping: 24 }}
            className="absolute inset-0 flex items-center justify-center bg-[#0E0B14]/65 p-4"
          >
            <div className="border-4 border-[#E0245E] bg-[#16121F]/95 px-5 py-3 text-center">
              <div className="font-display-condensed text-4xl text-[#E0245E] leading-none tracking-wider uppercase">
                UNSOLD
              </div>
              <div className="mt-1 text-[11px] font-bold tracking-[0.18em] uppercase text-[#F6F1E7]">
                BACK IN THE VAULT
              </div>
            </div>
          </motion.div>
        )}
      </div>

      {/* Theatre Stage Plinth */}
      <div className="w-[270px] sm:w-[340px] lg:w-[400px] h-4 bg-[#261F34] border-t-2 border-[#FFB000]/70 shadow-[0_8px_24px_rgba(0,0,0,0.9)]" />
    </div>
  );
}
