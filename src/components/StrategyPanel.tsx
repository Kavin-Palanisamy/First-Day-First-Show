import { memo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AUCTION_SET_ORDER } from '../engine/heroineTypes';
import { formatHalfCr } from '../engine/multiplayerRules';
import type { BidRiskLevel, StudioStrategySnapshot } from '../engine/strategyEngine';

interface StrategyPanelProps {
  snapshot: StudioStrategySnapshot;
}

type StrategyTab = 'advisor' | 'squad' | 'upcoming' | 'studios';

const RISK_STYLES: Record<BidRiskLevel, { badge: string; border: string; text: string }> = {
  SAFE: {
    badge: 'bg-[#1FA67A] text-[#0E0B14]',
    border: 'border-[#1FA67A]/60',
    text: 'text-[#1FA67A]',
  },
  MODERATE: {
    badge: 'bg-[#FFB000] text-[#17121E]',
    border: 'border-[#FFB000]/60',
    text: 'text-[#FFB000]',
  },
  RISKY: {
    badge: 'bg-[#E0245E] text-[#F6F1E7]',
    border: 'border-[#E0245E]/70',
    text: 'text-[#E0245E]',
  },
};

export const StrategyPanel = memo(function StrategyPanel({ snapshot }: StrategyPanelProps) {
  const [expanded, setExpanded] = useState(false);
  const [tab, setTab] = useState<StrategyTab>('advisor');

  const { mySquad, allSquads, upcoming, bidAdvice } = snapshot;
  const riskStyle = bidAdvice ? RISK_STYLES[bidAdvice.level] : null;

  return (
    <section
      aria-label="Smart Auction Strategy Engine"
      className="w-full border border-[#2C243D] bg-[#14101D] text-[#F6F1E7]"
    >
      {/* Compact Always-Visible Summary Strip */}
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="w-full px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 cursor-pointer hover:bg-[#1B1627] transition-colors text-left"
      >
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <span className="text-[10px] font-extrabold tracking-[0.22em] uppercase text-[#FFB000]">
            SMART STRATEGY
          </span>

          {bidAdvice && riskStyle && (
            <span
              className={`px-2 py-0.5 text-[10px] font-extrabold tracking-[0.14em] uppercase ${riskStyle.badge}`}
            >
              {bidAdvice.level}
            </span>
          )}

          {mySquad && (
            <span className="text-xs text-[#EAE1D0] tabular-money">
              {mySquad.signedCount}/{mySquad.minRequiredSquadSize} min •{' '}
              {mySquad.avgBudgetPerRequiredHalfCr !== null
                ? `₹${formatHalfCr(mySquad.avgBudgetPerRequiredHalfCr)} Cr avg/slot`
                : 'Min squad complete'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#A79FB5] tabular-money">
          <span className="hidden sm:inline">{upcoming.remainingLots} lots left</span>
          <span className="text-[#FFB000]">{expanded ? 'HIDE ▲' : 'INSIGHTS ▼'}</span>
        </div>
      </button>

      {/* Expandable Drawer */}
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            key="strategy-body"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            className="border-t border-[#261F34] px-4 py-3.5"
          >
            {/* Tab Bar */}
            <div className="flex flex-wrap items-center gap-1.5 pb-3 border-b border-[#261F34]">
              {(
                [
                  { id: 'advisor', label: 'Bid Advisor' },
                  { id: 'squad', label: 'My Squad' },
                  { id: 'upcoming', label: 'Upcoming Pool' },
                  { id: 'studios', label: 'All Studios' },
                ] as const
              ).map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`px-3 py-1 text-[11px] font-extrabold uppercase tracking-[0.14em] cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#FFB000] text-[#17121E]'
                        : 'border border-[#2C243D] text-[#A79FB5] hover:text-[#F6F1E7]'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            {/* Tab Content */}
            <div className="pt-3">
              {tab === 'advisor' && (
                <div className="grid grid-cols-1 lg:grid-cols-[1.2fr_1fr] gap-4 items-start">
                  {bidAdvice && riskStyle ? (
                    <div className={`border ${riskStyle.border} bg-[#0E0B14] p-3.5`}>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className={`px-2 py-0.5 text-[10px] font-extrabold uppercase ${riskStyle.badge}`}>
                            {bidAdvice.level}
                          </span>
                          <span className={`font-display-condensed text-lg uppercase ${riskStyle.text}`}>
                            {bidAdvice.headline}
                          </span>
                        </div>
                        <span className="font-display-condensed text-xl text-[#F6F1E7] tabular-money">
                          ₹{formatHalfCr(bidAdvice.proposedBidHalfCr)} Cr
                        </span>
                      </div>
                      <p className="mt-2 text-xs text-[#EAE1D0]/90">{bidAdvice.summary}</p>
                      <p className="mt-1.5 text-[10px] uppercase tracking-[0.14em] text-[#A79FB5]">
                        Advisory only — never blocks a valid bid
                      </p>
                    </div>
                  ) : (
                    <div className="border border-[#261F34] bg-[#0E0B14] p-3.5 text-xs text-[#A79FB5]">
                      No active bid recommendation available right now.
                    </div>
                  )}

                  {bidAdvice && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-2.5 text-xs">
                      <StatBox
                        label="Purse After Bid"
                        value={`₹${formatHalfCr(Math.max(0, bidAdvice.purseAfterBidHalfCr))} Cr`}
                        tone={bidAdvice.purseAfterBidHalfCr < 0 ? 'kumkum' : 'screen'}
                      />
                      <StatBox
                        label="Future Reserve"
                        value={`₹${formatHalfCr(bidAdvice.futureReserveHalfCr)} Cr`}
                        tone="marigold"
                      />
                      <StatBox
                        label="Cushion Above Reserve"
                        value={`₹${formatHalfCr(Math.max(0, bidAdvice.discretionaryAfterBidHalfCr))} Cr`}
                        tone={bidAdvice.discretionaryAfterBidHalfCr < 6 ? 'kumkum' : 'leaf'}
                      />
                      <StatBox
                        label="Slots Left After Bid"
                        value={`${bidAdvice.slotsRemainingAfterBid} min`}
                        tone="screen"
                      />
                    </div>
                  )}
                </div>
              )}

              {tab === 'squad' && mySquad && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-2.5">
                    <StatBox
                      label="Purse Left"
                      value={`₹${formatHalfCr(mySquad.remainingPurseHalfCr)} Cr`}
                      tone="marigold"
                    />
                    <StatBox
                      label="Signed"
                      value={`${mySquad.signedCount} / ${mySquad.maxSquadSize}`}
                      tone="screen"
                    />
                    <StatBox
                      label="Min Required Left"
                      value={`${mySquad.minAdditionalRequired}`}
                      tone={mySquad.minAdditionalRequired === 0 ? 'leaf' : 'screen'}
                    />
                    <StatBox
                      label="Avg / Required"
                      value={
                        mySquad.avgBudgetPerRequiredHalfCr !== null
                          ? `₹${formatHalfCr(mySquad.avgBudgetPerRequiredHalfCr)} Cr`
                          : 'Done'
                      }
                      tone="leaf"
                    />
                    <StatBox
                      label="Completion"
                      value={`${mySquad.completionPercent}%`}
                      tone="marigold"
                    />
                  </div>

                  {/* Completion bar */}
                  <div className="w-full h-2 bg-[#261F34] overflow-hidden">
                    <motion.div
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: mySquad.completionPercent / 100 }}
                      transition={{ duration: 0.25 }}
                      style={{ transformOrigin: 'left' }}
                      className={`h-full w-full ${
                        mySquad.completionPercent >= 100 ? 'bg-[#1FA67A]' : 'bg-[#FFB000]'
                      }`}
                    />
                  </div>

                  {/* Category breakdown */}
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    {AUCTION_SET_ORDER.map((setName) => {
                      const count = mySquad.categoryCounts[setName] ?? 0;
                      const isLow = mySquad.underrepresentedCategories.includes(setName);
                      return (
                        <div
                          key={setName}
                          className={`border px-2.5 py-2 ${
                            isLow
                              ? 'border-[#E0245E]/50 bg-[#1A1019]'
                              : 'border-[#261F34] bg-[#0E0B14]'
                          }`}
                        >
                          <div className="text-[10px] font-bold uppercase tracking-wider text-[#A79FB5] truncate">
                            {setName}
                          </div>
                          <div className="font-display-condensed text-2xl tabular-money mt-0.5 text-[#F6F1E7]">
                            {count}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {mySquad.suggestions[0] && (
                    <div className="text-xs text-[#EAE1D0]/90 border-l-2 border-[#FFB000] pl-3">
                      {mySquad.suggestions[0]}
                    </div>
                  )}
                </div>
              )}

              {tab === 'upcoming' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <StatBox
                      label="Remaining Heroines"
                      value={`${upcoming.remainingHeroines}`}
                      tone="marigold"
                    />
                    <StatBox
                      label="Remaining Lots"
                      value={`${upcoming.remainingLots}`}
                      tone="screen"
                    />
                    <StatBox
                      label="Processed"
                      value={`${upcoming.completedLots} / ${upcoming.totalLots}`}
                      tone="leaf"
                    />
                    <StatBox
                      label="Progress"
                      value={`${upcoming.progressPercent}%`}
                      tone="marigold"
                    />
                  </div>

                  <div className="w-full h-2 bg-[#261F34] overflow-hidden">
                    <motion.div
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: upcoming.progressPercent / 100 }}
                      transition={{ duration: 0.25 }}
                      style={{ transformOrigin: 'left' }}
                      className="h-full w-full bg-[#1FA67A]"
                    />
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    {AUCTION_SET_ORDER.map((setName) => (
                      <div key={setName} className="border border-[#261F34] bg-[#0E0B14] px-2.5 py-2">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-[#A79FB5] truncate">
                          {setName}
                        </div>
                        <div className="font-display-condensed text-2xl tabular-money mt-0.5 text-[#FFB000]">
                          {upcoming.remainingCategoryCounts[setName] ?? 0}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {tab === 'studios' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                  {allSquads.map((s) => (
                    <div
                      key={s.uid}
                      className={`border px-3 py-2 bg-[#0E0B14] ${
                        mySquad?.uid === s.uid ? 'border-[#FFB000]' : 'border-[#261F34]'
                      }`}
                    >
                      <div className="font-display-condensed text-base uppercase truncate text-[#F6F1E7]">
                        {s.studioName}
                      </div>
                      <div className="mt-1 flex items-baseline justify-between text-xs tabular-money">
                        <span className="text-[#FFB000] font-bold">
                          ₹{formatHalfCr(s.remainingPurseHalfCr)} Cr
                        </span>
                        <span className="text-[#1FA67A] font-bold">
                          {s.signedCount}/{s.minRequiredSquadSize} ({s.completionPercent}%)
                        </span>
                      </div>
                      <div className="mt-0.5 text-[10px] text-[#A79FB5] tabular-money">
                        {s.avgBudgetPerRequiredHalfCr !== null
                          ? `₹${formatHalfCr(s.avgBudgetPerRequiredHalfCr)} Cr avg/req • ${s.remainingAvailableSlots} slots left`
                          : `Min met • ${s.remainingAvailableSlots} depth slot(s) left`}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
});

function StatBox({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: 'screen' | 'marigold' | 'kumkum' | 'leaf';
}) {
  const color =
    tone === 'marigold'
      ? 'text-[#FFB000]'
      : tone === 'kumkum'
        ? 'text-[#E0245E]'
        : tone === 'leaf'
          ? 'text-[#1FA67A]'
          : 'text-[#F6F1E7]';

  return (
    <div className="border border-[#261F34] bg-[#0E0B14] px-3 py-2">
      <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#A79FB5] truncate">
        {label}
      </div>
      <div className={`font-display-condensed text-xl tabular-money mt-0.5 ${color}`}>
        {value}
      </div>
    </div>
  );
}

export { StatBox };
