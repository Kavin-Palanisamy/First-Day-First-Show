import { useEffect, useMemo, useState } from 'react';
import { getTmdbProfileUrl } from '../data/tmdbImages';
import type { HeroinePublic } from '../engine/heroineTypes';
import { formatQuarterCr, getLeaderboardPurseQuarterCr } from '../engine/multiplayerRules';
import type { LeaderboardEntry } from '../engine/multiplayerTypes';
import { multiplayerApi } from '../firebase/api';

interface AwardsNightViewProps {
  roomCode: string;
  heroines: HeroinePublic[];
  onHome: () => void;
}

export function AwardsNightView({ roomCode, heroines, onHome }: AwardsNightViewProps) {
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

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
        if (!cancelled) setLeaderboard(res.leaderboard);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [roomCode]);

  return (
    <div className="min-h-screen bg-[#0E0B14] text-[#F6F1E7] p-6 sm:p-10">
      <header className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-4 border-b border-[#261F34] pb-5">
        <div>
          <div className="text-xs font-extrabold tracking-[0.26em] uppercase text-[#FFB000]">
            AWARDS NIGHT FINALE • ROOM {roomCode}
          </div>
          <h1 className="font-display-condensed text-4xl sm:text-6xl uppercase leading-none mt-1">
            Final Leaderboard
          </h1>
        </div>
        <button
          type="button"
          onClick={onHome}
          className="px-5 py-2.5 bg-[#FFB000] text-[#17121E] font-extrabold text-xs uppercase tracking-wider cursor-pointer"
        >
          Back Home
        </button>
      </header>

      <main className="max-w-6xl mx-auto my-8 space-y-5">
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

        {leaderboard?.map((entry) => (
          <div
            key={entry.uid}
            className={`p-6 border-2 ${
              entry.rank === 1
                ? 'ticket-stub border-[#FFB000]'
                : 'ticket-stub-dark border-[#2C243D]'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <div
                  className={`text-xs font-extrabold tracking-[0.22em] uppercase ${
                    entry.rank === 1 ? 'text-[#E0245E]' : 'text-[#FFB000]'
                  }`}
                >
                  {entry.rankLabel}
                </div>
                <div
                  className={`font-display-condensed text-3xl sm:text-4xl uppercase leading-none mt-1 ${
                    entry.rank === 1 ? 'text-[#17121E]' : 'text-[#F6F1E7]'
                  }`}
                >
                  {entry.studioName}
                </div>
                <div className={`text-xs mt-1 ${entry.rank === 1 ? 'text-[#17121E]/75' : 'text-[#A79FB5]'}`}>
                  {entry.playerName} • {entry.signedCount} Signed • ₹{formatQuarterCr(getLeaderboardPurseQuarterCr(entry))} Cr Left
                </div>
              </div>

              <div className="text-right">
                <div className={`text-[10px] font-extrabold uppercase tracking-wider ${entry.rank === 1 ? 'text-[#17121E]/70' : 'text-[#A79FB5]'}`}>
                  Squad Worth (Best 15)
                </div>
                <div className={`font-display-condensed text-4xl sm:text-5xl tabular-money leading-none ${entry.rank === 1 ? 'text-[#17121E]' : 'text-[#FFB000]'}`}>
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
          </div>
        ))}
      </main>
    </div>
  );
}
