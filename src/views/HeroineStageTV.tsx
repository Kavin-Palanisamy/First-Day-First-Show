import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { theatreAudio } from '../audio/theatreAudio';
import { AuctionSetNav } from '../components/AuctionSetNav';
import { FilmReelTimer } from '../components/FilmReelTimer';
import { HeroineCutout } from '../components/HeroineCutout';
import {
  FilmReelIcon,
  ForwardSkipIcon,
  GavelIcon,
  ProjectorIcon,
  SoundOffIcon,
  SoundOnIcon,
  TicketIcon,
} from '../components/Icons';
import { MechanicalPrice } from '../components/MechanicalPrice';
import { SetIntroCard } from '../components/SetIntroCard';
import { TicketStub } from '../components/TicketStub';
import {
  LOT_DURATION_MS,
  MAX_PLAYERS,
  STARTING_PURSE_CR,
  canStudioBid,
  formatCrores,
  roundCrores,
  type LotState,
  type StudioState,
} from '../engine/auctionRules';
import {
  ALL_INDUSTRIES,
  AUCTION_SET_ORDER,
  REST_OF_INDIA_INDUSTRIES,
  SOUTH_INDUSTRIES,
  type AuctionSet,
  type HeroinePublic,
  type Industry,
} from '../engine/heroineTypes';

const DEFAULT_PRODUCER_STUDIOS = [
  'Madras Talkies',
  'Cauvery Pictures',
  'Nilgiri Reels',
  'Vadapalani Studios',
  'Marina Frames',
  'Chettinad Cinema',
  'Kaveri Crest',
  'T.Nagar Theatres',
];

function getOrderedCountNote() {
  return AUCTION_SET_ORDER.length;
}
void getOrderedCountNote;

export type CatalogLoadIssueKind = 'missing' | 'network' | 'invalid_json' | 'empty';

export interface CatalogLoadIssue {
  kind: CatalogLoadIssueKind;
  message: string;
}

interface BidHistoryItem {
  id: string;
  studioName: string;
  amount: number;
}

interface HeroineStageTVProps {
  heroines: HeroinePublic[];
  loadIssue?: CatalogLoadIssue | null;
  onRetryLoad?: () => void;
  onOpenCredits: () => void;
}

export function HeroineStageTV({
  heroines,
  loadIssue = null,
  onRetryLoad,
  onOpenCredits,
}: HeroineStageTVProps) {
  const [phase, setPhase] = useState<'setup' | 'set_intro' | 'live' | 'intermission'>('setup');
  const [studioNames, setStudioNames] = useState<string[]>(DEFAULT_PRODUCER_STUDIOS);
  const [selectedIndustries, setSelectedIndustries] = useState<Industry[]>(ALL_INDUSTRIES);
  const [deck, setDeck] = useState<HeroinePublic[]>([]);
  const [studios, setStudios] = useState<StudioState[]>([]);
  const [lot, setLot] = useState<LotState | null>(null);
  const [bidHistory, setBidHistory] = useState<BidHistoryItem[]>([]);
  const [pendingSet, setPendingSet] = useState<AuctionSet | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [soundOn, setSoundOn] = useState<boolean>(false);
  const [backdropFailed, setBackdropFailed] = useState<boolean>(false);
  const [lastHeartbeatSecond, setLastHeartbeatSecond] = useState<number>(-1);

  const industryCounts = useMemo(() => {
    const counts = new Map<Industry, number>();
    for (const ind of ALL_INDUSTRIES) counts.set(ind, 0);
    for (const h of heroines) counts.set(h.primaryIndustry, (counts.get(h.primaryIndustry) ?? 0) + 1);
    return counts;
  }, [heroines]);

  const filteredHeroines = useMemo(() => {
    const allowed = new Set(selectedIndustries);
    return heroines.filter((h) => allowed.has(h.primaryIndustry));
  }, [heroines, selectedIndustries]);

  const currentHeroine = lot ? deck[lot.index] ?? null : null;

  useEffect(() => {
    setBackdropFailed(false);
  }, [currentHeroine?.id]);

  const toggleIndustry = useCallback((ind: Industry) => {
    setSelectedIndustries((prev) =>
      prev.includes(ind) ? prev.filter((item) => item !== ind) : [...prev, ind],
    );
  }, []);

  const openLotAtIndex = useCallback((targetDeck: HeroinePublic[], index: number) => {
    const h = targetDeck[index];
    if (!h) {
      setPhase('intermission');
      return;
    }
    const startTime = Date.now();
    setLot({
      index,
      movieId: h.id,
      status: 'open',
      basePrice: h.popularityTier,
      currentPrice: h.popularityTier,
      currentBidderId: null,
      bidCount: 0,
      endsAt: startTime + LOT_DURATION_MS,
    });
    setNowMs(startTime);
    setBidHistory([]);
    setLastHeartbeatSecond(-1);
    setPhase('live');
  }, []);

  const startCastingNight = useCallback(() => {
    if (filteredHeroines.length === 0) return;

    const orderedDeck: HeroinePublic[] = [];
    for (const setName of AUCTION_SET_ORDER) {
      // Preserve curated opening order within each set (already sorted by public TMDB popularity)
      const inSet = filteredHeroines.filter((h) => h.set === setName);
      orderedDeck.push(...inSet);
    }

    const initialStudios: StudioState[] = studioNames.map((rawName, idx) => ({
      id: `studio_${idx + 1}`,
      name: rawName.trim() || `Producer ${idx + 1}`,
      purse: STARTING_PURSE_CR,
      movieIds: [],
      joinOrder: idx,
    }));

    setDeck(orderedDeck);
    setStudios(initialStudios);
    if (orderedDeck.length > 0) {
      setPendingSet(orderedDeck[0].set);
      setPhase('set_intro');
    }
  }, [filteredHeroines, studioNames]);

  const closeCurrentLot = useCallback(() => {
    setLot((prev) => {
      if (!prev || prev.status === 'closed') return prev;
      if (prev.currentBidderId) {
        theatreAudio.playSoldBell();
        setStudios((current) =>
          current.map((s) =>
            s.id === prev.currentBidderId
              ? {
                  ...s,
                  purse: roundCrores(s.purse - prev.currentPrice),
                  movieIds: [...s.movieIds, prev.movieId],
                }
              : s,
          ),
        );
      } else {
        theatreAudio.playUnsoldThud();
      }
      return { ...prev, status: 'closed' };
    });
  }, []);

  const advanceToNextLot = useCallback(() => {
    if (!lot) return;
    const nextIdx = lot.index + 1;
    if (nextIdx >= deck.length) {
      setPhase('intermission');
      return;
    }
    const prevSet = deck[lot.index]?.set;
    const nextSet = deck[nextIdx].set;
    if (nextSet !== prevSet) {
      setPendingSet(nextSet);
      setPhase('set_intro');
      return;
    }
    openLotAtIndex(deck, nextIdx);
  }, [lot, deck, openLotAtIndex]);

  const handleSignOffer = useCallback(
    (studioId: string) => {
      if (!lot || lot.status !== 'open') return;
      const studio = studios.find((s) => s.id === studioId);
      if (!studio) return;

      const check = canStudioBid(studio, lot);
      if (!check.allowed) return;

      const offerTime = Date.now();
      theatreAudio.playBidTick();
      setLot((prev) => {
        if (!prev || prev.status !== 'open') return prev;
        return {
          ...prev,
          currentPrice: check.nextAmount,
          currentBidderId: studio.id,
          bidCount: prev.bidCount + 1,
          endsAt: offerTime + LOT_DURATION_MS,
        };
      });
      setBidHistory((prev) => [
        { id: `${offerTime}-${studio.id}`, studioName: studio.name, amount: check.nextAmount },
        ...prev,
      ].slice(0, 5));
      setNowMs(offerTime);
      setLastHeartbeatSecond(-1);
    },
    [lot, studios],
  );

  useEffect(() => {
    if (phase !== 'live' || !lot || lot.status !== 'open') return;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      const remaining = lot.endsAt - current;

      if (remaining > 0 && remaining <= 3000) {
        const sec = Math.ceil(remaining / 1000);
        if (sec !== lastHeartbeatSecond) {
          setLastHeartbeatSecond(sec);
          theatreAudio.playHeartbeat();
        }
      }

      if (remaining <= 0) {
        closeCurrentLot();
      }
    }, 80);
    return () => window.clearInterval(timer);
  }, [phase, lot, closeCurrentLot, lastHeartbeatSecond]);

  const toggleSound = useCallback(() => {
    setSoundOn(theatreAudio.unlockAndEnable(!soundOn));
  }, [soundOn]);

  useEffect(() => {
    if (phase !== 'live' || !lot) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key >= '1' && e.key <= '8') {
        const idx = Number.parseInt(e.key, 10) - 1;
        const target = studios[idx];
        if (target) {
          e.preventDefault();
          handleSignOffer(target.id);
        }
      } else if (e.code === 'Space') {
        e.preventDefault();
        if (lot.status === 'open') closeCurrentLot();
        else advanceToNextLot();
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        toggleSound();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [phase, lot, studios, handleSignOffer, closeCurrentLot, advanceToNextLot, toggleSound]);

  const heroineMap = useMemo(() => {
    const map = new Map<string, HeroinePublic>();
    for (const h of heroines) map.set(h.id, h);
    return map;
  }, [heroines]);

  // Designed Empty & Error States when public/heroines.json is missing, empty, invalid, or unreachable
  if (heroines.length === 0) {
    const kind: CatalogLoadIssueKind = loadIssue?.kind ?? 'empty';
    const isMissingOrEmpty = kind === 'missing' || kind === 'empty';
    const isNetworkError = kind === 'network';
    const isInvalidJson = kind === 'invalid_json';

    const eyebrow = isNetworkError
      ? 'NETWORK CONNECTION ERROR'
      : isInvalidJson
        ? 'INVALID CATALOG RESPONSE'
        : 'FIRST DAY FIRST SHOW • CASTING NIGHT';

    const heading = isNetworkError
      ? 'UNABLE TO REACH CATALOG'
      : isInvalidJson
        ? 'INVALID HEROINE CATALOG'
        : 'CASTING ROSTER AWAITS';

    const subtitle = isNetworkError
      ? 'A temporary network error interrupted loading /heroines.json.'
      : isInvalidJson
        ? 'The server response for /heroines.json was not valid JSON.'
        : 'The stage is ready. The heroines are yet to arrive.';

    return (
      <div className="relative min-h-screen bg-[#0E0B14] text-[#F6F1E7] flex flex-col items-center justify-center px-5 py-10 overflow-hidden">
        {/* Warm Single-Screen Projector Spotlight (no purple gradients, no glass blur) */}
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 opacity-30"
          style={{
            background:
              'conic-gradient(from 166deg at 50% -12%, rgba(255,176,0,0.42) 0deg, rgba(246,241,231,0.12) 14deg, rgba(14,11,20,0) 32deg)',
          }}
        />

        <div
          className={`relative z-10 max-w-4xl w-full bg-[#16121F] border-2 px-6 py-8 sm:px-10 sm:py-10 shadow-[0_28px_80px_rgba(0,0,0,0.9)] ${
            isMissingOrEmpty ? 'border-[#FFB000]' : 'border-[#E0245E]'
          }`}
        >
          {/* Top Marquee Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-dashed border-[#F6F1E7]/20 pb-4">
            <div
              className={`flex items-center gap-3 ${
                isMissingOrEmpty ? 'text-[#FFB000]' : 'text-[#E0245E]'
              }`}
            >
              {isMissingOrEmpty ? (
                <FilmReelIcon className="w-7 h-7 shrink-0" />
              ) : (
                <ProjectorIcon className="w-7 h-7 shrink-0" />
              )}
              <span className="text-[11px] sm:text-xs font-extrabold tracking-[0.22em] uppercase">
                {eyebrow}
              </span>
            </div>

            <span className="px-3 py-1 bg-[#0E0B14] border border-[#FFB000]/60 text-[#FFB000] text-xs font-extrabold tracking-[0.16em] uppercase tabular-money">
              0 / 300 VERIFIED PROFILES
            </span>
          </div>

          {/* Main Heading & Subtitle */}
          <div className="mt-6 text-center sm:text-left">
            <h1 className="font-display-condensed text-5xl sm:text-6xl lg:text-7xl uppercase leading-[0.94] tracking-tight text-[#F6F1E7]">
              {heading}
            </h1>
            <p className="mt-3 text-base sm:text-xl text-[#EAE1D0]/85 font-medium">
              {subtitle}
            </p>
          </div>

          {/* Error Diagnostic Details (shown only for network / invalid_json) */}
          {(isNetworkError || isInvalidJson) && loadIssue?.message && (
            <div className="mt-5 p-3.5 border border-[#E0245E]/70 bg-[#0E0B14] text-xs text-[#E0245E] break-words">
              {loadIssue.message}
            </div>
          )}

          {/* Target Distribution Allocations (clearly labeled as targets, not verified records) */}
          {isMissingOrEmpty && (
            <div className="mt-7">
              <div className="text-[11px] font-extrabold tracking-[0.2em] uppercase text-[#A79FB5] mb-3">
                Target Allocations — Not Actual Verified Records
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="ticket-stub-dark border border-[#2C243D] px-6 py-5">
                  <div className="text-[11px] font-extrabold tracking-[0.2em] uppercase text-[#FFB000]">
                    SOUTH INDIA
                  </div>
                  <div className="mt-1 flex items-baseline gap-2">
                    <span className="font-display-condensed text-5xl leading-none text-[#F6F1E7] tabular-money">
                      210
                    </span>
                    <span className="text-sm font-bold uppercase tracking-wider text-[#A79FB5]">
                      profiles target
                    </span>
                  </div>
                  <div className="mt-2 pt-2 border-t border-dashed border-[#F6F1E7]/15 text-xs text-[#EAE1D0]/80">
                    Tamil 80 • Telugu 60 • Malayalam 40 • Kannada 30
                  </div>
                </div>

                <div className="ticket-stub-dark border border-[#2C243D] px-6 py-5">
                  <div className="text-[11px] font-extrabold tracking-[0.2em] uppercase text-[#1FA67A]">
                    REST OF INDIA
                  </div>
                  <div className="mt-1 flex items-baseline gap-2">
                    <span className="font-display-condensed text-5xl leading-none text-[#F6F1E7] tabular-money">
                      90
                    </span>
                    <span className="text-sm font-bold uppercase tracking-wider text-[#A79FB5]">
                      profiles target
                    </span>
                  </div>
                  <div className="mt-2 pt-2 border-t border-dashed border-[#F6F1E7]/15 text-xs text-[#EAE1D0]/80">
                    Hindi 55 • Bengali 15 • Marathi 10 • Punjabi 5 • Other 5
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Five Independent Auction Set Indicators */}
          <div className="mt-7">
            <div className="text-[11px] font-extrabold tracking-[0.2em] uppercase text-[#A79FB5] mb-3">
              Auction Sets
            </div>
            <AuctionSetNav activeSet="Trending South Indian Heroines" />
          </div>

          {/* Honest Data Readiness Footer */}
          <div className="mt-6 pt-4 border-t border-dashed border-[#F6F1E7]/15 flex flex-wrap items-center justify-between gap-2 text-xs text-[#A79FB5]">
            <span>
              {kind === 'empty'
                ? 'Valid empty catalog loaded (0 verified profiles).'
                : kind === 'missing'
                  ? 'Catalog file /heroines.json not generated yet. Zero fabricated profiles shown.'
                  : 'No placeholder names, photos, or scores are displayed.'}
            </span>
            <span>
              Report: <code className="text-[#FFB000]">reports/heroine-shortlist.md</code>
            </span>
          </div>

          {/* Actions — Retry is primary ONLY on temporary network failures */}
          <div className="mt-6 flex flex-wrap items-center gap-3">
            {isNetworkError && onRetryLoad && (
              <button
                type="button"
                onClick={onRetryLoad}
                className="px-6 py-3 bg-[#FFB000] hover:bg-[#ffc133] text-[#17121E] font-extrabold text-xs uppercase tracking-wider cursor-pointer"
              >
                Retry Loading
              </button>
            )}

            {isInvalidJson && onRetryLoad && (
              <button
                type="button"
                onClick={onRetryLoad}
                className="px-5 py-3 border border-[#E0245E] text-[#E0245E] hover:bg-[#E0245E] hover:text-[#F6F1E7] font-bold text-xs uppercase tracking-wider cursor-pointer"
              >
                Try Again
              </button>
            )}

            <button
              type="button"
              onClick={onOpenCredits}
              className={`px-5 py-3 text-xs font-extrabold uppercase tracking-wider cursor-pointer ${
                isNetworkError || isInvalidJson
                  ? 'border border-[#F6F1E7]/30 text-[#F6F1E7] hover:border-[#FFB000]'
                  : 'bg-[#FFB000] hover:bg-[#ffc133] text-[#17121E]'
              }`}
            >
              Credits &amp; Takedown Note
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (phase === 'set_intro' && pendingSet) {
    const startIdx = deck.findIndex((h) => h.set === pendingSet);
    const setCount = deck.filter((h) => h.set === pendingSet).length;
    return (
      <AnimatePresence mode="wait">
        <SetIntroCard
          key={pendingSet}
          set={pendingSet}
          lotCount={setCount}
          onContinue={() => openLotAtIndex(deck, Math.max(0, startIdx))}
        />
      </AnimatePresence>
    );
  }

  if (phase === 'setup') {
    return (
      <div className="min-h-screen bg-[#0E0B14] text-[#F6F1E7] flex flex-col justify-between p-5 sm:p-10">
        <header className="max-w-6xl w-full mx-auto flex flex-wrap items-center justify-between gap-4 border-b border-[#261F34] pb-5">
          <div className="flex items-center gap-3">
            <FilmReelIcon className="w-8 h-8 text-[#FFB000]" />
            <div>
              <span className="text-[11px] font-extrabold tracking-[0.24em] uppercase text-[#FFB000] block">
                FIRST DAY FIRST SHOW
              </span>
              <h1 className="font-display-condensed text-3xl sm:text-5xl uppercase leading-none">
                Heroine Auction: Casting Night
              </h1>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="px-3 py-1.5 border border-[#261F34] bg-[#16121F] text-xs font-bold tracking-wider uppercase text-[#EAE1D0] tabular-money">
              {heroines.length} IN CAST POOL
            </span>
            <button
              type="button"
              onClick={toggleSound}
              className="px-3 py-1.5 border border-[#261F34] bg-[#16121F] hover:border-[#FFB000] text-xs font-bold uppercase tracking-wider flex items-center gap-2 cursor-pointer"
            >
              {soundOn ? <SoundOnIcon className="w-4 h-4 text-[#1FA67A]" /> : <SoundOffIcon className="w-4 h-4 text-[#A79FB5]" />}
              <span>{soundOn ? 'Sound On' : 'Muted'}</span>
            </button>
          </div>
        </header>

        <main className="max-w-6xl w-full mx-auto my-8 grid lg:grid-cols-[1.2fr_0.8fr] gap-8 items-start">
          <section className="border-2 border-[#261F34] bg-[#16121F] p-5 sm:p-7">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
              <div>
                <h2 className="font-display-condensed text-2xl sm:text-3xl uppercase text-[#FFB000]">
                  Producers ({studioNames.length}/{MAX_PLAYERS})
                </h2>
                <p className="text-xs sm:text-sm text-[#A79FB5] mt-0.5">
                  ₹100 Cr play-money purse each. Sign up to 8 heroines; best 5 Career Scores count.
                </p>
              </div>
              <div className="flex gap-2">
                {studioNames.length > 2 && (
                  <button
                    type="button"
                    onClick={() => setStudioNames((p) => p.slice(0, -1))}
                    className="px-3 py-1.5 border border-[#261F34] hover:border-[#E0245E] text-xs font-bold uppercase cursor-pointer"
                  >
                    - Remove
                  </button>
                )}
                {studioNames.length < MAX_PLAYERS && (
                  <button
                    type="button"
                    onClick={() =>
                      setStudioNames((p) => [
                        ...p,
                        DEFAULT_PRODUCER_STUDIOS[p.length] ?? `Producer ${p.length + 1}`,
                      ])
                    }
                    className="px-3 py-1.5 border border-[#FFB000] text-[#FFB000] hover:bg-[#FFB000] hover:text-[#17121E] text-xs font-bold uppercase cursor-pointer"
                  >
                    + Add Producer
                  </button>
                )}
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              {studioNames.map((name, idx) => (
                <label
                  key={idx}
                  className="flex items-center gap-3 border border-[#261F34] bg-[#0E0B14] px-3.5 py-2.5 focus-within:border-[#FFB000]"
                >
                  <span className="text-xs font-extrabold tracking-widest text-[#FFB000] tabular-money">
                    [{idx + 1}]
                  </span>
                  <input
                    type="text"
                    value={name}
                    maxLength={24}
                    onChange={(e) => {
                      const val = e.target.value;
                      setStudioNames((prev) => prev.map((n, i) => (i === idx ? val : n)));
                    }}
                    className="bg-transparent w-full text-sm font-bold text-[#F6F1E7] focus:outline-none"
                    aria-label={`Producer ${idx + 1} name`}
                  />
                </label>
              ))}
            </div>
          </section>

          <section className="ticket-stub p-6 sm:p-8 border-2 border-[#FFB000]">
            <div className="flex items-center justify-between border-b border-dashed border-[#17121E]/25 pb-3">
              <span className="text-xs font-extrabold tracking-[0.2em] uppercase text-[#E0245E]">
                CASTING NIGHT BILLING
              </span>
              <TicketIcon className="w-5 h-5 text-[#17121E]" />
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display-condensed text-3xl uppercase leading-none text-[#17121E]">
                Industry Filter ({filteredHeroines.length})
              </h2>
              <div className="flex gap-2 text-[10px] font-extrabold uppercase tracking-wider text-[#17121E]">
                <button
                  type="button"
                  onClick={() => setSelectedIndustries(SOUTH_INDUSTRIES)}
                  className="underline cursor-pointer"
                >
                  South
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedIndustries(REST_OF_INDIA_INDUSTRIES)}
                  className="underline cursor-pointer"
                >
                  Rest
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedIndustries(ALL_INDUSTRIES)}
                  className="underline cursor-pointer"
                >
                  All
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedIndustries([])}
                  className="underline cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5">
              {ALL_INDUSTRIES.map((ind) => {
                const count = industryCounts.get(ind) ?? 0;
                const active = selectedIndustries.includes(ind);
                return (
                  <button
                    key={ind}
                    type="button"
                    disabled={count === 0}
                    onClick={() => toggleIndustry(ind)}
                    className={`px-2.5 py-1 text-[11px] font-extrabold uppercase border tabular-money cursor-pointer ${
                      count === 0
                        ? 'opacity-35 border-[#17121E]/20 text-[#17121E] cursor-not-allowed'
                        : active
                          ? 'bg-[#17121E] text-[#FFB000] border-[#17121E]'
                          : 'bg-transparent text-[#17121E] border-[#17121E]/35'
                    }`}
                  >
                    {ind} ({count})
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              disabled={filteredHeroines.length === 0}
              onClick={startCastingNight}
              className={`mt-7 w-full font-display-condensed text-3xl uppercase py-4 tracking-wide flex items-center justify-center gap-3 ${
                filteredHeroines.length === 0
                  ? 'bg-[#17121E]/30 text-[#17121E]/60 cursor-not-allowed'
                  : 'bg-[#E0245E] hover:bg-[#c81d52] text-[#F6F1E7] cursor-pointer'
              }`}
            >
              <GavelIcon className="w-7 h-7" />
              <span>Open Casting Night</span>
            </button>
          </section>
        </main>

        <footer className="max-w-6xl w-full mx-auto border-t border-[#261F34] pt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-[#A79FB5]">
          <span>Private, non-commercial party game. Play money only.</span>
          <div className="flex items-center gap-4">
            <span>Hotkeys: 1–{studioNames.length} Sign • Space Close/Next • M Sound</span>
            <button
              type="button"
              onClick={onOpenCredits}
              className="underline text-[#FFB000] font-bold uppercase tracking-wider cursor-pointer"
            >
              Credits &amp; Takedown Note
            </button>
          </div>
        </footer>
      </div>
    );
  }

  if (phase === 'intermission') {
    return (
      <div className="min-h-screen bg-[#0E0B14] text-[#F6F1E7] p-6 sm:p-10 flex flex-col justify-between">
        <header className="max-w-6xl w-full mx-auto flex flex-wrap items-center justify-between gap-4 border-b border-[#261F34] pb-5">
          <div>
            <span className="text-xs font-extrabold tracking-[0.22em] uppercase text-[#FFB000]">
              CASTING COMPLETE
            </span>
            <h1 className="font-display-condensed text-4xl sm:text-5xl uppercase mt-1">
              Signed Casts Locked
            </h1>
          </div>
          <button
            type="button"
            onClick={() => setPhase('setup')}
            className="px-5 py-3 bg-[#FFB000] text-[#17121E] font-display-condensed text-2xl uppercase cursor-pointer"
          >
            New Screening
          </button>
        </header>
        <main className="max-w-6xl w-full mx-auto my-8 grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {studios.map((studio) => (
            <div key={studio.id} className="ticket-stub-dark border border-[#261F34] p-5 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between border-b border-dashed border-[#A79FB5]/30 pb-2">
                  <span className="font-display-condensed text-2xl uppercase">{studio.name}</span>
                  <span className="font-display-condensed text-xl text-[#FFB000] tabular-money">
                    ₹{formatCrores(studio.purse)} Cr
                  </span>
                </div>
                <ul className="mt-3 space-y-1.5 text-xs text-[#EAE1D0]">
                  {studio.movieIds.length === 0 ? (
                    <li className="text-[#A79FB5] italic">No heroines signed</li>
                  ) : (
                    studio.movieIds.map((id) => {
                      const h = heroineMap.get(id);
                      return (
                        <li key={id} className="flex items-center justify-between gap-2">
                          <span className="truncate font-semibold">{h?.name ?? id}</span>
                          <span className="text-[#A79FB5] shrink-0">{h?.primaryIndustry}</span>
                        </li>
                      );
                    })
                  )}
                </ul>
              </div>
              <div className="mt-4 pt-2 border-t border-dashed border-[#A79FB5]/30 text-[11px] font-bold uppercase tracking-wider text-[#1FA67A]">
                {studio.movieIds.length} Signed • Scores Sealed Until Finale
              </div>
            </div>
          ))}
        </main>
        <footer className="max-w-6xl w-full mx-auto text-xs text-[#A79FB5] border-t border-[#261F34] pt-4">
          Career Scores stay hidden server-side until the Awards Night Finale.
        </footer>
      </div>
    );
  }

  if (!lot || !currentHeroine) return null;

  const remainingMs = Math.max(0, lot.endsAt - nowMs);
  const isUrgent = lot.status === 'open' && remainingMs > 0 && remainingMs <= 3000;
  const hasOffers = lot.currentBidderId !== null;
  const leadingStudio = studios.find((s) => s.id === lot.currentBidderId) ?? null;

  return (
    <div className="relative min-h-screen w-full bg-[#0E0B14] text-[#F6F1E7] overflow-hidden flex flex-col justify-between">
      {/* Full-Bleed Darkened Backdrop with Slow Drift */}
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
        {currentHeroine.backdrop && !backdropFailed && (
          <img
            key={currentHeroine.id}
            src={currentHeroine.backdrop}
            alt=""
            onError={() => setBackdropFailed(true)}
            className="w-full h-full object-cover opacity-35 animate-backdrop-drift"
          />
        )}
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(180deg, rgba(14,11,20,0.88) 0%, rgba(14,11,20,0.68) 45%, rgba(14,11,20,0.96) 100%)',
          }}
        />
        {/* Last 3 Seconds Dimming Overlay */}
        <div
          className="absolute inset-0 bg-[#0E0B14] transition-opacity duration-200"
          style={{ opacity: isUrgent ? 0.35 : 0 }}
        />
      </div>

      {/* Top Theatre Marquee */}
      <header className="relative z-10 w-full max-w-[1720px] mx-auto px-4 sm:px-8 pt-4 sm:pt-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 sm:gap-4">
          <div className="px-3 py-1 bg-[#FFB000] text-[#17121E] font-display-condensed text-lg sm:text-xl uppercase tracking-wide">
            FDFS
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-extrabold tracking-[0.22em] uppercase tabular-money">
              <span className="text-[#FFB000]">INDIAN HEROINES AUCTION</span>
              <span className="text-[#A79FB5]">•</span>
              <span className="text-[#F6F1E7]">
                {currentHeroine.set}
              </span>
              <span className="text-[#A79FB5]">•</span>
              <span className="text-[#EAE1D0]">
                LOT {String(lot.index + 1).padStart(2, '0')} OF {String(deck.length).padStart(2, '0')}
              </span>
            </div>
            <div className="text-xs text-[#A79FB5] hidden sm:block tabular-money">
              Base Price ₹{lot.basePrice} Cr • Single-Device Host Stage
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleSound}
            className="px-3 py-1.5 border border-[#261F34] bg-[#16121F] hover:border-[#FFB000] text-xs font-bold uppercase flex items-center gap-1.5 cursor-pointer"
          >
            {soundOn ? <SoundOnIcon className="w-4 h-4 text-[#1FA67A]" /> : <SoundOffIcon className="w-4 h-4 text-[#A79FB5]" />}
            <span className="hidden sm:inline">{soundOn ? 'Sound On' : 'Muted'}</span>
          </button>
          {lot.status === 'open' ? (
            <button
              type="button"
              onClick={closeCurrentLot}
              className="px-3 py-1.5 border border-[#261F34] bg-[#16121F] hover:border-[#E0245E] text-xs font-bold uppercase flex items-center gap-1.5 cursor-pointer"
            >
              <ForwardSkipIcon className="w-4 h-4 text-[#FFB000]" />
              <span>{hasOffers ? 'Sign Now' : 'Pass Lot'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={advanceToNextLot}
              className="px-4 py-1.5 bg-[#FFB000] text-[#17121E] font-extrabold text-xs uppercase cursor-pointer"
            >
              Next Lot [Space]
            </button>
          )}
          <button
            type="button"
            onClick={() => setPhase('setup')}
            className="px-3 py-1.5 border border-[#261F34] bg-[#16121F] hover:border-[#F6F1E7] text-xs font-bold uppercase cursor-pointer"
          >
            Lobby
          </button>
        </div>
      </header>

      {/* Main Casting Stage */}
      <main className="relative z-10 w-full max-w-[1720px] mx-auto px-4 sm:px-8 py-4 flex-1 flex items-center">
        <AnimatePresence mode="wait">
          <motion.div
            key={currentHeroine.id}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
            className="w-full grid grid-cols-1 lg:grid-cols-[auto_1fr] gap-8 lg:gap-14 items-center"
          >
            <div className="flex justify-center">
              <HeroineCutout
                heroine={currentHeroine}
                signedToStudioName={lot.status === 'closed' && leadingStudio ? leadingStudio.name : null}
                unsigned={lot.status === 'closed' && !leadingStudio}
              />
            </div>

            <div className="flex flex-col items-start min-w-0">
              <div className="flex flex-wrap items-center gap-2 mb-3">
                <span className="px-2.5 py-1 bg-[#E0245E] text-[#F6F1E7] text-xs font-extrabold tracking-[0.18em] uppercase">
                  {currentHeroine.primaryIndustry}
                </span>
                {currentHeroine.alsoIn.map((ind) => (
                  <span
                    key={ind}
                    className="px-2.5 py-1 border border-[#261F34] bg-[#16121F] text-xs font-semibold uppercase text-[#EAE1D0]"
                  >
                    {ind}
                  </span>
                ))}
                <span className="px-2.5 py-1 border border-[#FFB000]/50 bg-[#16121F] text-xs font-bold uppercase text-[#FFB000]">
                  {currentHeroine.era}
                </span>
                <span className="px-2.5 py-1 border border-[#F6F1E7]/25 bg-[#16121F] text-xs font-bold uppercase tabular-money">
                  Debut {currentHeroine.debutYear}
                </span>
              </div>

              <h1
                className="font-display-condensed uppercase text-[#F6F1E7] leading-[0.95] tracking-tight"
                style={{ fontSize: 'clamp(2.4rem, 4.4vw, 4.75rem)' }}
              >
                {currentHeroine.name}
              </h1>

              {/* 3 Known-For Film Posters — Titles & Years Only, ZERO Ratings */}
              <div className="mt-4 w-full">
                <div className="text-[11px] font-extrabold tracking-[0.22em] uppercase text-[#FFB000] mb-2">
                  KNOWN FOR
                </div>
                <div className="flex flex-wrap items-stretch gap-3">
                  {currentHeroine.knownFor.slice(0, 3).map((credit) => (
                    <div
                      key={`${credit.title}-${credit.year}`}
                      className="w-[100px] sm:w-[114px] border border-[#261F34] bg-[#16121F] overflow-hidden"
                    >
                      {credit.poster ? (
                        <img
                          src={credit.poster}
                          alt={`${credit.title} poster`}
                          className="w-full aspect-[2/3] object-cover block"
                        />
                      ) : (
                        <div className="w-full aspect-[2/3] flex items-center justify-center p-2 text-center text-[10px] font-bold uppercase text-[#A79FB5] bg-[#0E0B14]">
                          {credit.title}
                        </div>
                      )}
                      <div className="p-1.5">
                        <div className="text-[11px] font-bold leading-tight truncate text-[#F6F1E7]">
                          {credit.title}
                        </div>
                        <div className="text-[10px] text-[#A79FB5] tabular-money">{credit.year}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="mt-6 w-full flex flex-wrap items-center gap-6 sm:gap-12 border-y border-[#261F34] py-5">
                <MechanicalPrice
                  amount={lot.currentPrice}
                  label={hasOffers ? 'Current Producer Offer' : 'Opening Base Price'}
                  isUrgent={isUrgent}
                />
                <FilmReelTimer
                  remainingMs={remainingMs}
                  isOpen={lot.status === 'open'}
                  hasBids={hasOffers}
                  openSubtext="10s clock resets on every sign offer"
                  closedWithLeaderSubtext="Signed by highest producer"
                  closedEmptySubtext="No studio signed this lot"
                />
              </div>

              <div className="mt-4 w-full flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3 px-4 py-2.5 bg-[#16121F] border-l-4 border-[#FFB000]">
                  <span className="text-xs font-extrabold tracking-[0.18em] uppercase text-[#FFB000]">
                    {leadingStudio
                      ? lot.status === 'open'
                        ? `LEADING TO SIGN: ${leadingStudio.name}`
                        : `SIGNED BY ${leadingStudio.name}`
                      : lot.status === 'open'
                        ? `Tap a studio ticket below (or press 1–${studios.length}) to sign at ₹${lot.basePrice} Cr`
                        : 'PASSED — NO STUDIO SIGNED THIS LOT'}
                  </span>
                </div>

                {lot.status === 'closed' && (
                  <button
                    type="button"
                    onClick={advanceToNextLot}
                    className="px-6 py-3 bg-[#FFB000] hover:bg-[#ffc133] text-[#17121E] font-display-condensed text-2xl sm:text-3xl uppercase tracking-wide cursor-pointer"
                  >
                    {lot.index + 1 >= deck.length ? 'View Signed Casts' : 'Next Heroine [Space]'}
                  </button>
                )}
              </div>

              {/* Recent Bidding Activity */}
              <div className="mt-4 w-full max-w-md border border-[#261F34] bg-[#16121F]/90 px-4 py-3">
                <div className="text-[10px] font-extrabold tracking-[0.2em] uppercase text-[#A79FB5] mb-1.5">
                  Recent Bidding Activity
                </div>
                {bidHistory.length === 0 ? (
                  <div className="text-xs text-[#A79FB5]/80">
                    Waiting for opening offer at ₹{formatCrores(lot.basePrice)} Cr
                  </div>
                ) : (
                  <ul className="space-y-1 text-xs">
                    {bidHistory.map((item, idx) => (
                      <li key={item.id} className="flex items-center justify-between gap-3">
                        <span className={idx === 0 ? 'font-bold text-[#F6F1E7]' : 'text-[#A79FB5]'}>
                          {item.studioName}
                        </span>
                        <span
                          className={`tabular-money font-bold ${
                            idx === 0 ? 'text-[#FFB000]' : 'text-[#EAE1D0]/75'
                          }`}
                        >
                          ₹{formatCrores(item.amount)} Cr
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Bottom Producer Ticket Strip */}
      <footer className="relative z-10 w-full max-w-[1720px] mx-auto px-4 sm:px-8 pb-5 pt-2">
        <div className="flex items-stretch gap-3 overflow-x-auto pb-2 pt-4">
          {studios.map((studio, idx) => {
            const bidCheck = canStudioBid(studio, lot);
            return (
              <TicketStub
                key={studio.id}
                studio={studio}
                index={idx}
                isLeading={lot.currentBidderId === studio.id}
                interactive={true}
                canBid={bidCheck.allowed}
                disabledReason={bidCheck.reason}
                nextBidAmount={bidCheck.nextAmount}
                actionVerb="SIGN"
                onBid={() => handleSignOffer(studio.id)}
              />
            );
          })}
        </div>
      </footer>
    </div>
  );
}
