import { memo, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { getTmdbProfileUrl } from '../data/tmdbImages';
import type { AuctionSet, HeroinePublic } from '../engine/heroineTypes';
import {
  MULTIPLAYER_MAX_SIGNINGS,
  MULTIPLAYER_MIN_SIGNINGS,
  MULTIPLAYER_STARTING_PURSE_QUARTER_CR,
  formatQuarterCr,
  getCompletedLotFinalPriceQuarterCr,
  getPlayerPurseQuarterCr,
} from '../engine/multiplayerRules';
import type { CompletedLotRecord, RoomPlayer } from '../engine/multiplayerTypes';

export interface SignedHeroineSummary {
  signingOrder: number;
  heroineId: string;
  name: string;
  primaryIndustry: string;
  set: AuctionSet | 'Unknown';
  profilePath: string | null;
  purchasePriceQuarterCr: number;
}

export interface StudioTeamSummary {
  studioKey: string;
  studioId: string;
  studioName: string;
  playerName: string;
  joinOrder: number;
  remainingPurseQuarterCr: number;
  totalSpentQuarterCr: number;
  signedCount: number;
  completionPercent: number;
  minRequired: number;
  maxAllowed: number;
  locked: boolean;
  online: boolean;
  isLeadingCurrentLot: boolean;
  collection: SignedHeroineSummary[];
}

/**
 * Pure helper that builds sanitized room-wide Team Centre summaries.
 * Never exposes Firebase UIDs, emails, or private Career Scores.
 */
export function buildTeamCentreSummaries(params: {
  players: RoomPlayer[];
  completedLots?: Record<string, CompletedLotRecord>;
  heroineById: Map<string, HeroinePublic>;
  unitVersion?: 1 | 2;
  leadingStudioName?: string | null;
}): StudioTeamSummary[] {
  const { players, completedLots, heroineById, unitVersion, leadingStudioName } = params;

  const priceByHeroineId = new Map<string, number>();
  if (completedLots) {
    for (const lot of Object.values(completedLots)) {
      if (lot.outcome === 'SIGNED') {
        priceByHeroineId.set(
          lot.heroineId,
          getCompletedLotFinalPriceQuarterCr(lot, unitVersion),
        );
      }
    }
  }

  return [...players]
    .sort((a, b) => a.joinOrder - b.joinOrder)
    .map((p) => {
      const remainingPurseQuarterCr = getPlayerPurseQuarterCr(p, unitVersion);
      const totalSpentQuarterCr = Math.max(
        0,
        MULTIPLAYER_STARTING_PURSE_QUARTER_CR - remainingPurseQuarterCr,
      );
      const signedIds = p.signedIds ?? [];
      const collection: SignedHeroineSummary[] = signedIds.map((hid, idx) => {
        const h = heroineById.get(hid);
        return {
          signingOrder: idx + 1,
          heroineId: hid,
          name: h?.name ?? hid,
          primaryIndustry: h?.primaryIndustry ?? 'Indian Cinema',
          set: h?.set ?? 'Unknown',
          profilePath: h?.profilePath ?? null,
          purchasePriceQuarterCr: priceByHeroineId.get(hid) ?? 0,
        };
      });

      return {
        studioKey: p.studioId || `studio_${p.joinOrder + 1}`,
        studioId: p.studioId,
        studioName: p.studioName,
        playerName: p.playerName,
        joinOrder: p.joinOrder,
        remainingPurseQuarterCr,
        totalSpentQuarterCr,
        signedCount: signedIds.length,
        completionPercent: Math.min(
          100,
          Math.round((signedIds.length / MULTIPLAYER_MIN_SIGNINGS) * 100),
        ),
        minRequired: MULTIPLAYER_MIN_SIGNINGS,
        maxAllowed: MULTIPLAYER_MAX_SIGNINGS,
        locked: Boolean(p.locked),
        online: Boolean(p.online),
        isLeadingCurrentLot: Boolean(leadingStudioName && leadingStudioName === p.studioName),
        collection,
      };
    });
}

interface TeamCentreProps {
  players: RoomPlayer[];
  completedLots?: Record<string, CompletedLotRecord>;
  heroineById: Map<string, HeroinePublic>;
  unitVersion?: 1 | 2;
  leadingStudioName?: string | null;
  myStudioName?: string;
  auctionStatus?: string;
}

export const TeamCentre = memo(function TeamCentre({
  players,
  completedLots,
  heroineById,
  unitVersion,
  leadingStudioName,
  myStudioName,
  auctionStatus,
}: TeamCentreProps) {
  const [selectedStudioKey, setSelectedStudioKey] = useState<string | null>(null);

  const teams = useMemo(
    () =>
      buildTeamCentreSummaries({
        players,
        completedLots,
        heroineById,
        unitVersion,
        leadingStudioName,
      }),
    [players, completedLots, heroineById, unitVersion, leadingStudioName],
  );

  const selectedTeam = useMemo(
    () => teams.find((t) => t.studioKey === selectedStudioKey) ?? null,
    [teams, selectedStudioKey],
  );

  return (
    <section aria-label="Team Centre" className="w-full max-w-6xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <div className="text-[10px] font-extrabold tracking-[0.22em] uppercase text-[#FFB000]">
            Room Studios & Squads
          </div>
          <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight text-[#F6F1E7]">
            TEAM CENTRE
          </h2>
        </div>
        {auctionStatus && (
          <span className="px-2.5 py-1 border border-[#261F34] bg-[#16121F] text-[10px] font-extrabold uppercase tracking-[0.18em] text-[#A79FB5]">
            Status: <span className="text-[#FFB000]">{auctionStatus}</span>
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {teams.map((team) => {
          const isMine = myStudioName === team.studioName;
          return (
            <button
              key={team.studioKey}
              type="button"
              onClick={() => setSelectedStudioKey(team.studioKey)}
              className={`text-left border p-4 transition cursor-pointer ${
                team.isLeadingCurrentLot
                  ? 'border-[#FFB000] bg-[#17121E]'
                  : isMine
                    ? 'border-[#1FA67A]/70 bg-[#16121F] hover:border-[#1FA67A]'
                    : 'border-[#261F34] bg-[#16121F] hover:border-[#FFB000]/60'
              }`}
            >
              <div className="flex items-start justify-between gap-2 mb-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-block w-2 h-2 rounded-full ${
                        team.online ? 'bg-[#1FA67A]' : 'bg-[#A79FB5]/40'
                      }`}
                    />
                    <span className="text-base font-extrabold text-[#F6F1E7] truncate">
                      {team.studioName}
                    </span>
                    {isMine && (
                      <span className="px-1.5 py-0.5 bg-[#1FA67A]/20 text-[#1FA67A] text-[9px] font-extrabold uppercase tracking-wider">
                        YOU
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-[#A79FB5] mt-0.5 truncate">
                    Producer: {team.playerName}
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0">
                  {team.isLeadingCurrentLot && (
                    <span className="px-1.5 py-0.5 bg-[#FFB000] text-[#17121E] text-[9px] font-extrabold uppercase tracking-wider">
                      LEADING
                    </span>
                  )}
                  {team.locked && (
                    <span className="px-1.5 py-0.5 bg-[#1FA67A] text-[#0E0B14] text-[9px] font-extrabold uppercase tracking-wider">
                      LOCKED
                    </span>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 border-y border-[#261F34] py-2.5 mb-3 tabular-money">
                <div>
                  <div className="text-[9px] font-bold uppercase tracking-wider text-[#A79FB5]">
                    Purse Left
                  </div>
                  <div className="text-sm font-extrabold text-[#FFB000]">
                    ₹{formatQuarterCr(team.remainingPurseQuarterCr)} Cr
                  </div>
                </div>
                <div>
                  <div className="text-[9px] font-bold uppercase tracking-wider text-[#A79FB5]">
                    Spent
                  </div>
                  <div className="text-sm font-bold text-[#F6F1E7]">
                    ₹{formatQuarterCr(team.totalSpentQuarterCr)} Cr
                  </div>
                </div>
                <div>
                  <div className="text-[9px] font-bold uppercase tracking-wider text-[#A79FB5]">
                    Signed
                  </div>
                  <div className="text-sm font-extrabold text-[#1FA67A]">
                    {team.signedCount} / {team.maxAllowed}
                  </div>
                </div>
              </div>

              <div className="mb-3">
                <div className="flex items-center justify-between text-[10px] text-[#A79FB5] mb-1 tabular-money">
                  <span>
                    Min {team.minRequired} • Max {team.maxAllowed}
                  </span>
                  <span className="font-bold text-[#F6F1E7]">{team.completionPercent}%</span>
                </div>
                <div className="h-1.5 bg-[#0E0B14] overflow-hidden">
                  <div
                    className="h-full bg-[#1FA67A] transition-all"
                    style={{ width: `${team.completionPercent}%` }}
                  />
                </div>
              </div>

              {team.collection.length === 0 ? (
                <div className="text-[11px] text-[#A79FB5]/70 italic">
                  No heroines signed yet — click to inspect
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <div className="flex -space-x-2 overflow-hidden">
                    {team.collection.slice(0, 6).map((h) => {
                      const img = getTmdbProfileUrl(h.profilePath, 'w185');
                      return img ? (
                        <img
                          key={h.heroineId}
                          src={img}
                          alt={h.name}
                          className="w-7 h-7 rounded-full object-cover border border-[#16121F]"
                        />
                      ) : (
                        <div
                          key={h.heroineId}
                          className="w-7 h-7 rounded-full bg-[#261F34] border border-[#16121F] flex items-center justify-center text-[9px] font-bold text-[#F6F1E7]"
                        >
                          {h.name.slice(0, 1)}
                        </div>
                      );
                    })}
                    {team.collection.length > 6 && (
                      <div className="w-7 h-7 rounded-full bg-[#2C243D] border border-[#16121F] flex items-center justify-center text-[9px] font-extrabold text-[#FFB000]">
                        +{team.collection.length - 6}
                      </div>
                    )}
                  </div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#FFB000]">
                    View Squad →
                  </span>
                </div>
              )}
            </button>
          );
        })}
      </div>

      {/* Detailed Studio Profile Drawer / Modal */}
      <AnimatePresence>
        {selectedTeam && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
            onClick={() => setSelectedStudioKey(null)}
          >
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 12 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-3xl max-h-[85vh] overflow-y-auto border border-[#FFB000]/50 bg-[#0E0B14] p-5 sm:p-6"
            >
              <div className="flex items-start justify-between gap-4 border-b border-[#261F34] pb-4 mb-4">
                <div>
                  <div className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-[#FFB000]">
                    Studio Profile
                  </div>
                  <h3 className="text-2xl font-extrabold text-[#F6F1E7]">
                    {selectedTeam.studioName}
                  </h3>
                  <div className="text-xs text-[#A79FB5] mt-0.5">
                    Producer: {selectedTeam.playerName} • Signed {selectedTeam.signedCount} /{' '}
                    {selectedTeam.maxAllowed} (Min {selectedTeam.minRequired})
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedStudioKey(null)}
                  className="px-3 py-1.5 border border-[#261F34] text-xs font-bold uppercase tracking-wider text-[#F6F1E7] hover:border-[#FFB000]"
                >
                  Close
                </button>
              </div>

              <div className="grid grid-cols-3 gap-3 mb-5 tabular-money">
                <div className="border border-[#261F34] bg-[#16121F] p-3">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#A79FB5]">
                    Remaining Purse
                  </div>
                  <div className="text-lg font-extrabold text-[#FFB000]">
                    ₹{formatQuarterCr(selectedTeam.remainingPurseQuarterCr)} Cr
                  </div>
                </div>
                <div className="border border-[#261F34] bg-[#16121F] p-3">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#A79FB5]">
                    Total Expenditure
                  </div>
                  <div className="text-lg font-extrabold text-[#F6F1E7]">
                    ₹{formatQuarterCr(selectedTeam.totalSpentQuarterCr)} Cr
                  </div>
                </div>
                <div className="border border-[#261F34] bg-[#16121F] p-3">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#A79FB5]">
                    Squad Completion
                  </div>
                  <div className="text-lg font-extrabold text-[#1FA67A]">
                    {selectedTeam.completionPercent}%
                  </div>
                </div>
              </div>

              {selectedTeam.collection.length === 0 ? (
                <div className="border border-[#261F34] bg-[#16121F] p-6 text-center text-sm text-[#A79FB5]">
                  This studio has not signed any heroines yet.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {selectedTeam.collection.map((item) => {
                    const img = getTmdbProfileUrl(item.profilePath, 'w185');
                    return (
                      <div
                        key={item.heroineId}
                        className="flex items-center gap-3 border border-[#261F34] bg-[#16121F] p-3"
                      >
                        <div className="w-12 h-16 shrink-0 bg-[#0E0B14] overflow-hidden border border-[#261F34]">
                          {img ? (
                            <img
                              src={img}
                              alt={item.name}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-xs font-bold text-[#A79FB5]">
                              {item.name.slice(0, 2).toUpperCase()}
                            </div>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-extrabold text-[#A79FB5] tabular-money">
                              #{item.signingOrder}
                            </span>
                            <span className="text-sm font-extrabold text-[#F6F1E7] truncate">
                              {item.name}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#A79FB5] mt-0.5 truncate">
                            {item.set} • {item.primaryIndustry}
                          </div>
                          <div className="text-xs font-extrabold text-[#FFB000] mt-1 tabular-money">
                            ₹{formatQuarterCr(item.purchasePriceQuarterCr)} Cr
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
});
