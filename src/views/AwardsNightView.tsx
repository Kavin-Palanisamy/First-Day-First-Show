import { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { getTmdbProfileUrl } from '../data/tmdbImages';
import type { HeroinePublic } from '../engine/heroineTypes';
import {
  MULTIPLAYER_STARTING_PURSE_QUARTER_CR,
  formatQuarterCr,
  getLeaderboardPurseQuarterCr,
} from '../engine/multiplayerRules';
import type { LeaderboardEntry } from '../engine/multiplayerTypes';
import { multiplayerApi } from '../firebase/api';

interface AwardsNightViewProps {
  roomCode: string;
  heroines: HeroinePublic[];
  onHome: () => void;
}

/**
 * Pure helper ordering final rankings from last place to first place so the
 * Awards Night ceremony reveals the Winning Studio last.
 */
export function orderLeaderboardForCeremony(leaderboard: LeaderboardEntry[]): LeaderboardEntry[] {
  return [...leaderboard].sort((a, b) => b.rank - a.rank);
}

function TrophyEmblem() {
  return (
    <motion.div
      initial={{ scale: 0.4, rotate: -14, opacity: 0 }}
      animate={{ scale: 1, rotate: 0, opacity: 1 }}
      transition={{ type: 'spring', stiffness: 260, damping: 16 }}
      className="w-20 h-20 mx-auto rounded-full bg-[#FFB000]/15 border-2 border-[#FFB000] flex items-center justify-center shadow-[0_0_40px_rgba(255,176,0,0.35)]"
      aria-hidden="true"
    >
      <svg viewBox="0 0 24 24" className="w-11 h-11 text-[#FFB000]" fill="currentColor">
        <path d="M5 4h14v3a4 4 0 0 1-3.1 3.9A5.01 5.01 0 0 1 13 13.9V17h3v2H8v-2h3v-3.1a5.01 5.01 0 0 1-2.9-3A4 4 0 0 1 5 7V4Zm-2 2h1v3.5A2.5 2.5 0 0 1 2 7V6h1Zm18 0h1v1a2.5 2.5 0 0 1-2 2.5V6h1ZM8 21h8v1H8v-1Z" />
      </svg>
    </motion.div>
  );
}

export function AwardsNightView({ roomCode, heroines, onHome }: AwardsNightViewProps) {
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revealedCount, setRevealedCount] = useState<number>(0);

  const heroineById = useMemo(() => {
    const map = new Map<string, HeroinePublic>();
    for (const h of heroines) map.set(h.id, h);
    return map;
  }, [heroines]);

  useEffect(() => {
    let cancelled = false;
    multiplayerApi
      .getResults(roomCode)
      .then((res) => {
        if (!cancelled) {
          setLeaderboard(res.leaderboard);
          setRevealedCount(res.leaderboard.length > 0 ? 1 : 0);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [roomCode]);

  const ceremonyOrder = useMemo(
    () => (leaderboard ? orderLeaderboardForCeremony(leaderboard) : []),
    [leaderboard],
  );

  // Auto-step ceremony reveal from last place up to Champion Studio
  useEffect(() => {
    if (!leaderboard || revealedCount >= leaderboard.length) return;
    const delayMs = revealedCount === leaderboard.length - 1 ? 1500 : 1100;
    const timer = window.setTimeout(() => {
      setRevealedCount((c) => Math.min(leaderboard.length, c + 1));
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [leaderboard, revealedCount]);

  const totalStudios = leaderboard?.length ?? 0;
  const champion = leaderboard?.[0] ?? null;
  const championRevealed = totalStudios > 0 && revealedCount >= totalStudios;
  const revealedItems = useMemo(
    () => ceremonyOrder.slice(0, revealedCount).reverse(),
    [ceremonyOrder, revealedCount],
  );

  const replayReveal = () => {
    if (!leaderboard || leaderboard.length === 0) return;
    setRevealedCount(1);
  };

  const revealAll = () => {
    if (!leaderboard) return;
    setRevealedCount(leaderboard.length);
  };

  return (
    <div className="min-h-screen bg-[#0E0B14] text-[#F6F1E7] p-6 sm:p-10">
      <header className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-4 border-b border-[#261F34] pb-5">
        <div>
          <div className="text-xs font-extrabold tracking-[0.26em] uppercase text-[#FFB000]">
            AWARDS NIGHT FINALE • ROOM {roomCode}
          </div>
          <h1 className="font-display-condensed text-4xl sm:text-6xl uppercase leading-none mt-1">
            Champion Ceremony
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {leaderboard && !championRevealed && (
            <button
              type="button"
              onClick={revealAll}
              className="px-4 py-2.5 border border-[#FFB000] text-[#FFB000] hover:bg-[#FFB000] hover:text-[#17121E] font-extrabold text-xs uppercase tracking-wider cursor-pointer"
            >
              Reveal All
            </button>
          )}
          {leaderboard && championRevealed && (
            <button
              type="button"
              onClick={replayReveal}
              className="px-4 py-2.5 border border-[#FFB000] text-[#FFB000] hover:bg-[#FFB000] hover:text-[#17121E] font-extrabold text-xs uppercase tracking-wider cursor-pointer"
            >
              Replay Reveal
            </button>
          )}
          <button
            type="button"
            onClick={onHome}
            className="px-5 py-2.5 bg-[#FFB000] text-[#17121E] font-extrabold text-xs uppercase tracking-wider cursor-pointer"
          >
            Return Home
          </button>
        </div>
      </header>

      <main className="max-w-6xl mx-auto my-8 space-y-6">
        {error && (
          <div className="p-4 border border-[#E0245E] bg-[#16121F] text-sm text-[#E0245E]">
            {error}
          </div>
        )}

        {leaderboard === null && !error && (
          <div className="text-center text-sm text-[#A79FB5] py-12">
            Unsealing server-verified Career Scores…
          </div>
        )}

        {/* Dramatic Champion Reveal Stage (shown after last place -> runner-up countdown) */}
        <AnimatePresence>
          {championRevealed && champion && (
            <motion.section
              key="champion-hero"
              initial={{ opacity: 0, scale: 0.94, y: 18 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
              aria-label="Champion Announcement"
              className="relative overflow-hidden border-2 border-[#FFB000] bg-[#16121F] p-7 sm:p-10 text-center shadow-[0_24px_70px_rgba(255,176,0,0.22)]"
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 opacity-35"
                style={{
                  background:
                    'radial-gradient(circle at 50% 0%, rgba(255,176,0,0.45) 0%, rgba(14,11,20,0) 65%)',
                }}
              />
              <div className="relative z-10">
                <TrophyEmblem />
                <div className="mt-4 text-xs font-extrabold tracking-[0.3em] uppercase text-[#FFB000]">
                  GRAND CASTING CHAMPION
                </div>
                <h2 className="font-display-condensed text-5xl sm:text-7xl uppercase text-[#F6F1E7] leading-none mt-2">
                  {champion.studioName}
                </h2>
                <div className="text-sm text-[#EAE1D0]/85 mt-1">
                  Producer: <span className="font-bold text-[#FFB000]">{champion.playerName}</span>
                </div>

                <div className="mt-6 grid grid-cols-2 sm:grid-cols-4 gap-3 max-w-4xl mx-auto tabular-money">
                  <div className="border border-[#261F34] bg-[#0E0B14] p-3">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[#A79FB5]">
                      Squad Worth
                    </div>
                    <div className="font-display-condensed text-3xl text-[#FFB000]">
                      {champion.primarySquadWorth.toFixed(2)}
                    </div>
                  </div>
                  <div className="border border-[#261F34] bg-[#0E0B14] p-3">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[#A79FB5]">
                      Heroines Signed
                    </div>
                    <div className="font-display-condensed text-3xl text-[#1FA67A]">
                      {champion.signedCount}
                    </div>
                  </div>
                  <div className="border border-[#261F34] bg-[#0E0B14] p-3">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[#A79FB5]">
                      Total Spent
                    </div>
                    <div className="font-display-condensed text-3xl text-[#F6F1E7]">
                      ₹
                      {formatQuarterCr(
                        champion.totalSpentQuarterCr ??
                          Math.max(
                            0,
                            MULTIPLAYER_STARTING_PURSE_QUARTER_CR -
                              getLeaderboardPurseQuarterCr(champion),
                          ),
                      )}{' '}
                      Cr
                    </div>
                  </div>
                  <div className="border border-[#261F34] bg-[#0E0B14] p-3">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[#A79FB5]">
                      Remaining Purse
                    </div>
                    <div className="font-display-condensed text-3xl text-[#FFB000]">
                      ₹{formatQuarterCr(getLeaderboardPurseQuarterCr(champion))} Cr
                    </div>
                  </div>
                </div>

                {champion.bestSigningName && (
                  <div className="mt-4 inline-flex flex-wrap items-center justify-center gap-2 px-4 py-2 border border-[#FFB000]/40 bg-[#0E0B14] text-xs">
                    <span className="font-extrabold uppercase tracking-wider text-[#FFB000]">
                      Best Signing:
                    </span>
                    <span className="font-bold text-[#F6F1E7]">{champion.bestSigningName}</span>
                    {champion.bestSigningSet && (
                      <span className="text-[#A79FB5]">({champion.bestSigningSet})</span>
                    )}
                    {champion.bestSigningPriceQuarterCr != null && (
                      <span className="font-bold text-[#1FA67A] tabular-money">
                        ₹{formatQuarterCr(champion.bestSigningPriceQuarterCr)} Cr
                      </span>
                    )}
                  </div>
                )}
              </div>
            </motion.section>
          )}
        </AnimatePresence>

        {/* Ceremony Reveal Progress Indicator */}
        {leaderboard && !championRevealed && (
          <div className="border border-[#FFB000]/50 bg-[#16121F] px-5 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-extrabold uppercase tracking-[0.2em] text-[#FFB000]">
              Revealing Final Rankings ({revealedCount} / {totalStudios}) — Champion Revealed Last…
            </span>
            <button
              type="button"
              onClick={() => setRevealedCount((c) => Math.min(totalStudios, c + 1))}
              className="px-3 py-1 bg-[#FFB000] text-[#17121E] font-extrabold uppercase tracking-wider cursor-pointer"
            >
              Reveal Next Studio
            </button>
          </div>
        )}

        {/* Complete Final Rankings (revealed last place -> 1st place) */}
        <div className="space-y-4">
          {revealedItems.map((entry) => {
            const remainingQ = getLeaderboardPurseQuarterCr(entry);
            const spentQ =
              entry.totalSpentQuarterCr ??
              Math.max(0, MULTIPLAYER_STARTING_PURSE_QUARTER_CR - remainingQ);
            const isChampion = entry.rank === 1;

            return (
              <motion.div
                key={entry.uid}
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35 }}
                className={`p-6 border-2 ${
                  isChampion ? 'ticket-stub border-[#FFB000]' : 'ticket-stub-dark border-[#2C243D]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div
                      className={`text-xs font-extrabold tracking-[0.22em] uppercase ${
                        isChampion ? 'text-[#E0245E]' : 'text-[#FFB000]'
                      }`}
                    >
                      #{entry.rank} • {entry.rankLabel}
                    </div>
                    <div
                      className={`font-display-condensed text-3xl sm:text-4xl uppercase leading-none mt-1 ${
                        isChampion ? 'text-[#17121E]' : 'text-[#F6F1E7]'
                      }`}
                    >
                      {entry.studioName}
                    </div>
                    <div
                      className={`text-xs mt-1 tabular-money ${
                        isChampion ? 'text-[#17121E]/80' : 'text-[#A79FB5]'
                      }`}
                    >
                      Producer: {entry.playerName} • {entry.signedCount} Signed • Spent ₹
                      {formatQuarterCr(spentQ)} Cr • ₹{formatQuarterCr(remainingQ)} Cr Left
                    </div>
                    {entry.bestSigningName && (
                      <div
                        className={`text-[11px] font-bold mt-1 ${
                          isChampion ? 'text-[#17121E]' : 'text-[#1FA67A]'
                        }`}
                      >
                        Best Signing: {entry.bestSigningName}
                        {entry.bestSigningPriceQuarterCr != null
                          ? ` (₹${formatQuarterCr(entry.bestSigningPriceQuarterCr)} Cr)`
                          : ''}
                      </div>
                    )}
                  </div>

                  <div className="text-right">
                    <div
                      className={`text-[10px] font-extrabold uppercase tracking-wider ${
                        isChampion ? 'text-[#17121E]/70' : 'text-[#A79FB5]'
                      }`}
                    >
                      Squad Worth (Best 15)
                    </div>
                    <div
                      className={`font-display-condensed text-4xl sm:text-5xl tabular-money leading-none ${
                        isChampion ? 'text-[#17121E]' : 'text-[#FFB000]'
                      }`}
                    >
                      {entry.primarySquadWorth.toFixed(2)}
                    </div>
                  </div>
                </div>

                <div className="mt-4 flex gap-2 overflow-x-auto pb-1">
                  {entry.signedIds.map((id) => {
                    const h = heroineById.get(id);
                    const img = getTmdbProfileUrl(h?.profilePath, 'w185');
                    return (
                      <div key={id} className="w-16 shrink-0 text-center">
                        {img ? (
                          <img
                            src={img}
                            alt={h?.name ?? id}
                            loading="lazy"
                            className="w-16 aspect-[2/3] object-cover object-top border border-current/20"
                          />
                        ) : (
                          <div className="w-16 aspect-[2/3] bg-[#0E0B14] border border-current/20 flex items-center justify-center text-[10px] text-[#A79FB5]">
                            {h?.name?.slice(0, 2) ?? '??'}
                          </div>
                        )}
                        <div className="text-[10px] truncate mt-1">{h?.name ?? id}</div>
                      </div>
                    );
                  })}
                </div>
              </motion.div>
            );
          })}
        </div>
      </main>
    </div>
  );
}
