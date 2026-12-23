import { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { getTmdbProfileUrl } from '../data/tmdbImages';
import {
  ALL_INDUSTRIES,
  AUCTION_SET_DESCRIPTIONS,
  AUCTION_SET_ORDER,
  type AuctionSet,
  type HeroinePublic,
  type Industry,
} from '../engine/heroineTypes';
import type { RoomState } from '../engine/multiplayerTypes';

export type RoomHeroineStatus = 'AVAILABLE' | 'CURRENTLY BIDDING' | 'SIGNED' | 'PASSED';

export function getRoomHeroineStatus(
  heroineId: string,
  room?: RoomState | null,
): RoomHeroineStatus | null {
  if (!room) return null;
  if (room.auction?.currentLot?.heroineId === heroineId && room.auction.currentLot.status === 'open') {
    return 'CURRENTLY BIDDING';
  }
  const players = Object.values(room.players ?? {});
  if (players.some((p) => (p.signedIds ?? []).includes(heroineId))) {
    return 'SIGNED';
  }
  if ((room.auction?.progress?.passedHeroineIds ?? []).includes(heroineId)) {
    return 'PASSED';
  }
  return 'AVAILABLE';
}

interface SetsDirectoryViewProps {
  heroines: HeroinePublic[];
  room?: RoomState | null;
  onHome: () => void;
  onBackToRoom?: () => void;
}

export function SetsDirectoryView({
  heroines,
  room,
  onHome,
  onBackToRoom,
}: SetsDirectoryViewProps) {
  const [search, setSearch] = useState('');
  const [selectedIndustry, setSelectedIndustry] = useState<Industry | 'ALL'>('ALL');
  const [selectedSet, setSelectedSet] = useState<AuctionSet | 'ALL'>('ALL');
  const [selectedHeroine, setSelectedHeroine] = useState<HeroinePublic | null>(null);

  const filteredBySet = useMemo(() => {
    const q = search.trim().toLowerCase();
    const grouped = new Map<AuctionSet, HeroinePublic[]>();
    for (const s of AUCTION_SET_ORDER) grouped.set(s, []);

    for (const h of heroines) {
      if (selectedSet !== 'ALL' && h.set !== selectedSet) continue;
      if (
        selectedIndustry !== 'ALL' &&
        h.primaryIndustry !== selectedIndustry &&
        !(h.alsoIn ?? []).includes(selectedIndustry)
      ) {
        continue;
      }
      if (
        q &&
        !h.name.toLowerCase().includes(q) &&
        !h.primaryIndustry.toLowerCase().includes(q)
      ) {
        continue;
      }
      const bucket = grouped.get(h.set);
      if (bucket) bucket.push(h);
    }
    return grouped;
  }, [heroines, search, selectedIndustry, selectedSet]);

  const totalMatches = useMemo(() => {
    let count = 0;
    for (const list of filteredBySet.values()) count += list.length;
    return count;
  }, [filteredBySet]);

  return (
    <div className="min-h-screen bg-[#0E0B14] text-[#F6F1E7] p-5 sm:p-10">
      <header className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4 border-b border-[#261F34] pb-5">
        <div>
          <div className="text-[10px] font-extrabold tracking-[0.26em] uppercase text-[#FFB000]">
            FIRST DAY FIRST SHOW • PUBLIC CATALOGUE
          </div>
          <h1 className="font-display-condensed text-4xl sm:text-5xl uppercase leading-none mt-1">
            All Five Heroine Sets
          </h1>
          <p className="text-xs sm:text-sm text-[#A79FB5] mt-1">
            Explore all {heroines.length} Indian cinema profiles across five curated casting sets.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {onBackToRoom && room && (
            <button
              type="button"
              onClick={onBackToRoom}
              className="px-4 py-2 bg-[#FFB000] text-[#17121E] font-extrabold text-xs uppercase tracking-wider cursor-pointer"
            >
              Back to Room {room.metadata.roomCode}
            </button>
          )}
          <button
            type="button"
            onClick={onHome}
            className="px-4 py-2 border border-[#261F34] hover:border-[#FFB000] bg-[#16121F] text-xs font-bold uppercase tracking-wider text-[#F6F1E7] cursor-pointer"
          >
            Home
          </button>
        </div>
      </header>

      {/* Search & Filters */}
      <section className="max-w-7xl mx-auto my-6 grid grid-cols-1 md:grid-cols-4 gap-3">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search heroine or industry…"
          aria-label="Search heroines"
          className="md:col-span-2 bg-[#16121F] border border-[#261F34] focus:border-[#FFB000] px-3.5 py-2.5 text-sm text-[#F6F1E7] outline-none"
        />
        <select
          value={selectedSet}
          onChange={(e) => setSelectedSet(e.target.value as AuctionSet | 'ALL')}
          aria-label="Filter by auction set"
          className="bg-[#16121F] border border-[#261F34] focus:border-[#FFB000] px-3.5 py-2.5 text-sm text-[#F6F1E7] outline-none"
        >
          <option value="ALL">All Five Sets</option>
          {AUCTION_SET_ORDER.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select
          value={selectedIndustry}
          onChange={(e) => setSelectedIndustry(e.target.value as Industry | 'ALL')}
          aria-label="Filter by industry"
          className="bg-[#16121F] border border-[#261F34] focus:border-[#FFB000] px-3.5 py-2.5 text-sm text-[#F6F1E7] outline-none"
        >
          <option value="ALL">All Industries</option>
          {ALL_INDUSTRIES.map((ind) => (
            <option key={ind} value={ind}>
              {ind}
            </option>
          ))}
        </select>
      </section>

      <div className="max-w-7xl mx-auto text-xs text-[#A79FB5] mb-6 tabular-money">
        Showing <span className="font-bold text-[#F6F1E7]">{totalMatches}</span> of{' '}
        <span className="font-bold text-[#F6F1E7]">{heroines.length}</span> profiles
      </div>

      {/* Five Set Sections */}
      <main className="max-w-7xl mx-auto space-y-10">
        {AUCTION_SET_ORDER.map((setName) => {
          const list = filteredBySet.get(setName) ?? [];
          if (selectedSet !== 'ALL' && selectedSet !== setName) return null;

          return (
            <section key={setName} className="border-t border-[#261F34] pt-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
                <div>
                  <h2 className="font-display-condensed text-3xl uppercase text-[#FFB000] tracking-wide">
                    {setName}
                  </h2>
                  <p className="text-xs sm:text-sm text-[#A79FB5] mt-0.5">
                    {AUCTION_SET_DESCRIPTIONS[setName]}
                  </p>
                </div>
                <span className="px-2.5 py-1 border border-[#261F34] bg-[#16121F] text-xs font-extrabold uppercase tracking-wider text-[#F6F1E7] tabular-money">
                  {list.length} Heroines
                </span>
              </div>

              {list.length === 0 ? (
                <div className="border border-[#261F34] bg-[#16121F] p-5 text-xs text-[#A79FB5]">
                  No heroines match your current filters in {setName}.
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3.5">
                  {list.map((h) => {
                    const img = getTmdbProfileUrl(h.profilePath, 'w185');
                    const roomStatus = getRoomHeroineStatus(h.id, room);
                    return (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => setSelectedHeroine(h)}
                        className="group text-left border border-[#261F34] hover:border-[#FFB000] bg-[#16121F] overflow-hidden transition cursor-pointer flex flex-col"
                      >
                        <div className="relative aspect-[2/3] bg-[#0E0B14] overflow-hidden">
                          {img ? (
                            <img
                              src={img}
                              alt={h.name}
                              loading="lazy"
                              className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center font-display-condensed text-3xl text-[#A79FB5]">
                              {h.name.slice(0, 2).toUpperCase()}
                            </div>
                          )}
                          {roomStatus && (
                            <span
                              className={`absolute top-2 left-2 px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wider ${
                                roomStatus === 'SIGNED'
                                  ? 'bg-[#1FA67A] text-[#0E0B14]'
                                  : roomStatus === 'CURRENTLY BIDDING'
                                    ? 'bg-[#FFB000] text-[#17121E]'
                                    : roomStatus === 'PASSED'
                                      ? 'bg-[#E0245E] text-[#F6F1E7]'
                                      : 'bg-[#0E0B14]/85 text-[#F6F1E7] border border-[#261F34]'
                              }`}
                            >
                              {roomStatus}
                            </span>
                          )}
                        </div>
                        <div className="p-2.5 flex-1 flex flex-col justify-between">
                          <div className="text-sm font-extrabold text-[#F6F1E7] leading-tight line-clamp-2">
                            {h.name}
                          </div>
                          <div className="mt-1.5 flex items-center justify-between gap-1 text-[10px] text-[#A79FB5]">
                            <span className="truncate">{h.primaryIndustry}</span>
                            <span className="tabular-money shrink-0">{h.debutYear}</span>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })}
      </main>

      {/* Heroine Public Detail Modal (strictly NO Career Scores / IMDb ratings) */}
      <AnimatePresence>
        {selectedHeroine && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
            onClick={() => setSelectedHeroine(null)}
          >
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 12 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-xl border border-[#FFB000]/60 bg-[#0E0B14] p-5 sm:p-6"
            >
              <div className="flex flex-col sm:flex-row gap-5">
                <div className="w-36 sm:w-44 aspect-[2/3] shrink-0 bg-[#16121F] border border-[#261F34] overflow-hidden mx-auto sm:mx-0">
                  {getTmdbProfileUrl(selectedHeroine.profilePath, 'w500') ? (
                    <img
                      src={getTmdbProfileUrl(selectedHeroine.profilePath, 'w500')!}
                      alt={selectedHeroine.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center font-display-condensed text-4xl text-[#A79FB5]">
                      {selectedHeroine.name.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-[#FFB000]">
                    {selectedHeroine.set}
                  </div>
                  <h3 className="font-display-condensed text-3xl uppercase text-[#F6F1E7] leading-tight mt-1">
                    {selectedHeroine.name}
                  </h3>

                  <div className="mt-3 space-y-1.5 text-xs text-[#EAE1D0]">
                    <div>
                      <span className="text-[#A79FB5]">Primary Industry:</span>{' '}
                      <span className="font-bold">{selectedHeroine.primaryIndustry}</span>
                    </div>
                    {selectedHeroine.alsoIn && selectedHeroine.alsoIn.length > 0 && (
                      <div>
                        <span className="text-[#A79FB5]">Also Featured In:</span>{' '}
                        <span>{selectedHeroine.alsoIn.join(', ')}</span>
                      </div>
                    )}
                    <div>
                      <span className="text-[#A79FB5]">Debut Year:</span>{' '}
                      <span className="tabular-money">{selectedHeroine.debutYear}</span> ({selectedHeroine.era})
                    </div>
                    <div>
                      <span className="text-[#A79FB5]">Auction Eligibility:</span>{' '}
                      <span
                        className={`font-bold ${
                          selectedHeroine.auctionEligible !== false
                            ? 'text-[#1FA67A]'
                            : 'text-[#FFB000]'
                        }`}
                      >
                        {selectedHeroine.auctionEligible !== false
                          ? 'Eligible for Live Auction'
                          : 'Public Catalogue Profile (Pending Score Verification)'}
                      </span>
                    </div>
                    {room && (
                      <div>
                        <span className="text-[#A79FB5]">Room Status:</span>{' '}
                        <span className="font-bold text-[#FFB000]">
                          {getRoomHeroineStatus(selectedHeroine.id, room)}
                        </span>
                      </div>
                    )}
                  </div>

                  <p className="mt-3 text-xs text-[#A79FB5] leading-relaxed">
                    {AUCTION_SET_DESCRIPTIONS[selectedHeroine.set]}
                  </p>

                  <div className="mt-5 flex justify-end">
                    <button
                      type="button"
                      onClick={() => setSelectedHeroine(null)}
                      className="px-4 py-2 bg-[#FFB000] text-[#17121E] font-extrabold text-xs uppercase tracking-wider cursor-pointer"
                    >
                      Close
                    </button>
                  </div>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
