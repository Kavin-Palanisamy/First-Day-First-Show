import { useCallback, useEffect, useMemo, useState } from 'react';
import { theatreAudio } from '../audio/theatreAudio';
import { FilmReelTimer } from '../components/FilmReelTimer';
import {
  FilmReelIcon,
  ForwardSkipIcon,
  GavelIcon,
  SoundOffIcon,
  SoundOnIcon,
  TicketIcon,
} from '../components/Icons';
import { MechanicalPrice } from '../components/MechanicalPrice';
import { PosterCutout } from '../components/PosterCutout';
import { TicketStub } from '../components/TicketStub';
import { preloadCurrentAndNextLots } from '../data/imageLoader';
import {
  LOT_DURATION_MS,
  MAX_PLAYERS,
  STARTING_PURSE_CR,
  canStudioBid,
  formatCrores,
  roundCrores,
  type LotState,
  type MovieLanguage,
  type MoviePublic,
  type StudioState,
} from '../engine/auctionRules';

const ALL_LANGUAGES: MovieLanguage[] = [
  'Tamil',
  'Hindi',
  'English',
  'Telugu',
  'Malayalam',
  'Kannada',
  'Korean',
];

const DEFAULT_STUDIO_NAMES = [
  'Madras Talkies',
  'Cauvery Pictures',
  'Nilgiri Reels',
  'Vadapalani Studios',
  'Marina Frames',
  'Chettinad Cinema',
  'Kaveri Crest',
  'T.Nagar Theatres',
];

function shuffleMovies(list: MoviePublic[]): MoviePublic[] {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

interface StageTVProps {
  movies: MoviePublic[];
  onOpenCredits: () => void;
}

export function StageTV({ movies, onOpenCredits }: StageTVProps) {
  const [phase, setPhase] = useState<'setup' | 'live' | 'intermission'>('setup');
  const [studioNames, setStudioNames] = useState<string[]>(DEFAULT_STUDIO_NAMES.slice(0, 4));
  const [selectedLanguages, setSelectedLanguages] = useState<MovieLanguage[]>(ALL_LANGUAGES);
  const [lotTargetCount, setLotTargetCount] = useState<number>(Math.min(30, movies.length));
  const [deck, setDeck] = useState<MoviePublic[]>([]);
  const [studios, setStudios] = useState<StudioState[]>([]);
  const [lot, setLot] = useState<LotState | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [soundOn, setSoundOn] = useState<boolean>(false);
  const [backdropFailed, setBackdropFailed] = useState<boolean>(false);
  const [lastHeartbeatSecond, setLastHeartbeatSecond] = useState<number>(-1);

  const languageCounts = useMemo(() => {
    const counts = new Map<MovieLanguage, number>();
    for (const lang of ALL_LANGUAGES) counts.set(lang, 0);
    for (const m of movies) counts.set(m.language, (counts.get(m.language) ?? 0) + 1);
    return counts;
  }, [movies]);

  const filteredMovies = useMemo(() => {
    const allowed = new Set(selectedLanguages);
    return movies.filter((m) => allowed.has(m.language));
  }, [movies, selectedLanguages]);

  useEffect(() => {
    if (filteredMovies.length > 0 && lotTargetCount > filteredMovies.length) {
      setLotTargetCount(filteredMovies.length);
    } else if (filteredMovies.length > 0 && lotTargetCount === 0) {
      setLotTargetCount(Math.min(30, filteredMovies.length));
    }
  }, [filteredMovies.length, lotTargetCount]);

  const currentMovie = lot ? deck[lot.index] ?? null : null;
  const nextMovie = lot ? deck[lot.index + 1] ?? null : null;

  useEffect(() => {
    setBackdropFailed(false);
  }, [currentMovie?.id]);

  // Preload ONLY current + next 2 lots
  useEffect(() => {
    if (phase === 'live' && lot) {
      preloadCurrentAndNextLots(deck, lot.index);
    }
  }, [phase, lot?.index, deck]);

  const toggleLanguage = useCallback((lang: MovieLanguage) => {
    setSelectedLanguages((prev) =>
      prev.includes(lang) ? prev.filter((l) => l !== lang) : [...prev, lang],
    );
  }, []);

  const startAuction = useCallback(() => {
    if (filteredMovies.length === 0) return;
    const drawCount = Math.min(Math.max(1, lotTargetCount), filteredMovies.length);
    const shuffled = shuffleMovies(filteredMovies).slice(0, drawCount);
    const initialStudios: StudioState[] = studioNames.map((rawName, idx) => ({
      id: `studio_${idx + 1}`,
      name: rawName.trim() || `Studio ${idx + 1}`,
      purse: STARTING_PURSE_CR,
      movieIds: [],
      joinOrder: idx,
    }));

    const firstMovie = shuffled[0];
    if (!firstMovie) return;

    const startTime = Date.now();
    setDeck(shuffled);
    setStudios(initialStudios);
    setLot({
      index: 0,
      movieId: firstMovie.id,
      status: 'open',
      basePrice: firstMovie.basePrice,
      currentPrice: firstMovie.basePrice,
      currentBidderId: null,
      bidCount: 0,
      endsAt: startTime + LOT_DURATION_MS,
    });
    setNowMs(startTime);
    setLastHeartbeatSecond(-1);
    setPhase('live');
  }, [filteredMovies, lotTargetCount, studioNames]);

  const closeCurrentLot = useCallback(() => {
    setLot((prev) => {
      if (!prev || prev.status === 'closed') return prev;

      if (prev.currentBidderId) {
        theatreAudio.playSoldBell();
        setStudios((currentStudios) =>
          currentStudios.map((studio) =>
            studio.id === prev.currentBidderId
              ? {
                  ...studio,
                  purse: roundCrores(studio.purse - prev.currentPrice),
                  movieIds: [...studio.movieIds, prev.movieId],
                }
              : studio,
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
    const nextFilm = deck[nextIdx];
    const startTime = Date.now();
    setLot({
      index: nextIdx,
      movieId: nextFilm.id,
      status: 'open',
      basePrice: nextFilm.basePrice,
      currentPrice: nextFilm.basePrice,
      currentBidderId: null,
      bidCount: 0,
      endsAt: startTime + LOT_DURATION_MS,
    });
    setNowMs(startTime);
    setLastHeartbeatSecond(-1);
  }, [lot, deck]);

  const handlePlaceBid = useCallback(
    (studioId: string) => {
      if (!lot || lot.status !== 'open') return;
      const studio = studios.find((s) => s.id === studioId);
      if (!studio) return;

      const check = canStudioBid(studio, lot);
      if (!check.allowed) return;

      const bidTime = Date.now();
      theatreAudio.playBidTick();
      setLot((prev) => {
        if (!prev || prev.status !== 'open') return prev;
        return {
          ...prev,
          currentPrice: check.nextAmount,
          currentBidderId: studio.id,
          bidCount: prev.bidCount + 1,
          endsAt: bidTime + LOT_DURATION_MS,
        };
      });
      setNowMs(bidTime);
      setLastHeartbeatSecond(-1);
    },
    [lot, studios],
  );

  // Live 100ms clock tick for countdown ring & automatic lot close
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
    const next = theatreAudio.unlockAndEnable(!soundOn);
    setSoundOn(next);
  }, [soundOn]);

  // Keyboard shortcuts for TV host / single-device play
  useEffect(() => {
    if (phase !== 'live' || !lot) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      if (e.key >= '1' && e.key <= '8') {
        const idx = Number.parseInt(e.key, 10) - 1;
        const target = studios[idx];
        if (target) {
          e.preventDefault();
          handlePlaceBid(target.id);
        }
      } else if (e.code === 'Space') {
        e.preventDefault();
        if (lot.status === 'open') {
          closeCurrentLot();
        } else {
          advanceToNextLot();
        }
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        toggleSound();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [phase, lot, studios, handlePlaceBid, closeCurrentLot, advanceToNextLot, toggleSound]);

  const leadingStudio = useMemo(
    () => studios.find((s) => s.id === lot?.currentBidderId) ?? null,
    [studios, lot?.currentBidderId],
  );

  const movieMap = useMemo(() => {
    const map = new Map<string, MoviePublic>();
    for (const m of movies) map.set(m.id, m);
    return map;
  }, [movies]);

  // SETUP SCREEN (Single-Device Party Launch)
  if (phase === 'setup') {
    return (
      <div className="min-h-screen bg-[#0E0B14] text-[#F6F1E7] flex flex-col justify-between p-5 sm:p-10">
        <header className="max-w-6xl w-full mx-auto flex flex-wrap items-center justify-between gap-4 border-b border-[#261F34] pb-5">
          <div className="flex items-center gap-3">
            <FilmReelIcon className="w-8 h-8 text-[#FFB000]" />
            <div>
              <span className="text-[11px] font-extrabold tracking-[0.24em] uppercase text-[#FFB000] block">
                SINGLE-SCREEN THEATRE EDITION
              </span>
              <h1 className="font-display-condensed text-3xl sm:text-5xl uppercase leading-none">
                First Day First Show
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="px-3 py-1.5 border border-[#261F34] bg-[#16121F] text-xs font-bold tracking-wider uppercase text-[#EAE1D0] tabular-money">
              {movies.length} FILMS IN VAULT
            </span>
            <button
              type="button"
              onClick={toggleSound}
              className="px-3 py-1.5 border border-[#261F34] bg-[#16121F] hover:border-[#FFB000] text-xs font-bold uppercase tracking-wider flex items-center gap-2 cursor-pointer"
            >
              {soundOn ? <SoundOnIcon className="w-4 h-4 text-[#1FA67A]" /> : <SoundOffIcon className="w-4 h-4 text-[#A79FB5]" />}
              <span>{soundOn ? 'Sound On' : 'Sound Off'}</span>
            </button>
          </div>
        </header>

        <main className="max-w-6xl w-full mx-auto my-8 grid lg:grid-cols-[1.2fr_0.8fr] gap-8 items-start">
          {/* Studio Lineup */}
          <section className="border-2 border-[#261F34] bg-[#16121F] p-5 sm:p-7">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
              <div>
                <h2 className="font-display-condensed text-2xl sm:text-3xl uppercase text-[#FFB000]">
                  Rival Studios ({studioNames.length}/{MAX_PLAYERS})
                </h2>
                <p className="text-xs sm:text-sm text-[#A79FB5] mt-0.5">
                  Each studio starts with ₹100 Cr. Aim for 5 films (max 8).
                </p>
              </div>
              <div className="flex items-center gap-2">
                {studioNames.length > 2 && (
                  <button
                    type="button"
                    onClick={() => setStudioNames((prev) => prev.slice(0, -1))}
                    className="px-3 py-1.5 border border-[#261F34] hover:border-[#E0245E] text-xs font-bold uppercase tracking-wider cursor-pointer"
                  >
                    - Remove
                  </button>
                )}
                {studioNames.length < MAX_PLAYERS && (
                  <button
                    type="button"
                    onClick={() =>
                      setStudioNames((prev) => [
                        ...prev,
                        DEFAULT_STUDIO_NAMES[prev.length] ?? `Studio ${prev.length + 1}`,
                      ])
                    }
                    className="px-3 py-1.5 border border-[#FFB000] text-[#FFB000] hover:bg-[#FFB000] hover:text-[#17121E] text-xs font-bold uppercase tracking-wider cursor-pointer"
                  >
                    + Add Studio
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
                    aria-label={`Studio ${idx + 1} name`}
                  />
                </label>
              ))}
            </div>
          </section>

          {/* Showtime Settings & Launch */}
          <section className="ticket-stub p-6 sm:p-8 border-2 border-[#FFB000]">
            <div className="flex items-center justify-between border-b border-dashed border-[#17121E]/25 pb-3">
              <span className="text-xs font-extrabold tracking-[0.2em] uppercase text-[#E0245E]">
                MATINEE BILLING
              </span>
              <TicketIcon className="w-5 h-5 text-[#17121E]" />
            </div>

            <h2 className="font-display-condensed text-3xl sm:text-4xl uppercase mt-4 leading-none text-[#17121E]">
              Single-Device Stage
            </h2>
            <p className="text-sm text-[#17121E]/80 mt-2 leading-relaxed">
              Click any studio stub or press keys <strong className="font-extrabold">1–{studioNames.length}</strong> to
              bid on the Big Screen. Ratings stay sealed in the vault until the Awards Night Finale.
            </p>

            <div className="mt-5">
              <div className="flex items-center justify-between text-xs font-extrabold uppercase tracking-wider text-[#17121E] mb-2">
                <span>Language Pool ({filteredMovies.length} ready)</span>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedLanguages(
                      selectedLanguages.length === ALL_LANGUAGES.length ? [] : ALL_LANGUAGES,
                    )
                  }
                  className="underline text-[11px] font-bold uppercase cursor-pointer"
                >
                  {selectedLanguages.length === ALL_LANGUAGES.length ? 'Clear All' : 'Select All'}
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ALL_LANGUAGES.map((lang) => {
                  const count = languageCounts.get(lang) ?? 0;
                  const active = selectedLanguages.includes(lang);
                  return (
                    <button
                      key={lang}
                      type="button"
                      disabled={count === 0}
                      onClick={() => toggleLanguage(lang)}
                      className={`px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wider border tabular-money cursor-pointer ${
                        count === 0
                          ? 'opacity-35 border-[#17121E]/20 text-[#17121E] cursor-not-allowed'
                          : active
                            ? 'bg-[#17121E] text-[#FFB000] border-[#17121E]'
                            : 'bg-transparent text-[#17121E] border-[#17121E]/35 hover:border-[#17121E]'
                      }`}
                    >
                      {lang} ({count})
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-5">
              <div className="flex items-center justify-between text-xs font-extrabold uppercase tracking-wider text-[#17121E] mb-2">
                <span>Random Lots Drawn</span>
                <span className="tabular-money">{Math.min(lotTargetCount, filteredMovies.length)} Films</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {[15, 30, 50, filteredMovies.length]
                  .filter(
                    (n, idx, arr) => n > 0 && n <= filteredMovies.length && arr.indexOf(n) === idx,
                  )
                  .map((count) => (
                    <button
                      key={count}
                      type="button"
                      onClick={() => setLotTargetCount(count)}
                      className={`px-3 py-1.5 text-xs font-extrabold uppercase tracking-wider border tabular-money cursor-pointer ${
                        lotTargetCount === count
                          ? 'bg-[#17121E] text-[#FFB000] border-[#17121E]'
                          : 'bg-transparent text-[#17121E] border-[#17121E]/35 hover:border-[#17121E]'
                      }`}
                    >
                      {count === filteredMovies.length ? `All (${count})` : count}
                    </button>
                  ))}
              </div>
            </div>

            <button
              type="button"
              disabled={filteredMovies.length === 0}
              onClick={startAuction}
              className={`mt-7 w-full font-display-condensed text-3xl uppercase py-4 tracking-wide flex items-center justify-center gap-3 ${
                filteredMovies.length === 0
                  ? 'bg-[#17121E]/30 text-[#17121E]/60 cursor-not-allowed'
                  : 'bg-[#E0245E] hover:bg-[#c81d52] text-[#F6F1E7] shadow-[0_10px_24px_rgba(224,36,94,0.35)] cursor-pointer'
              }`}
            >
              <GavelIcon className="w-7 h-7" />
              <span>
                {filteredMovies.length === 0 ? 'Select at least 1 language' : 'Open The Curtains'}
              </span>
            </button>
          </section>
        </main>

        <footer className="max-w-6xl w-full mx-auto border-t border-[#261F34] pt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-[#A79FB5]">
          <span>THE TV IS THE THEATRE. YOUR PHONE IS THE PADDLE.</span>
          <div className="flex items-center gap-4">
            <span>Hotkeys: 1–{studioNames.length} Bid • Space Close/Next • M Sound</span>
            <button
              type="button"
              onClick={onOpenCredits}
              className="underline text-[#FFB000] hover:text-[#ffc133] font-bold uppercase tracking-wider cursor-pointer"
            >
              Credits &amp; Attribution
            </button>
          </div>
        </footer>
      </div>
    );
  }

  // INTERMISSION / END OF PHASE 1 LOCAL REEL SUMMARY (Ratings remain hidden)
  if (phase === 'intermission') {
    return (
      <div className="min-h-screen bg-[#0E0B14] text-[#F6F1E7] p-6 sm:p-10 flex flex-col justify-between">
        <header className="max-w-6xl w-full mx-auto flex flex-wrap items-center justify-between gap-4 border-b border-[#261F34] pb-5">
          <div>
            <span className="text-xs font-extrabold tracking-[0.22em] uppercase text-[#FFB000]">
              AUCTION REEL COMPLETE
            </span>
            <h1 className="font-display-condensed text-4xl sm:text-5xl uppercase mt-1">
              Studio Rosters Locked
            </h1>
          </div>
          <button
            type="button"
            onClick={() => setPhase('setup')}
            className="px-5 py-3 bg-[#FFB000] text-[#17121E] font-display-condensed text-2xl uppercase tracking-wide cursor-pointer"
          >
            New Screening
          </button>
        </header>

        <main className="max-w-6xl w-full mx-auto my-8 grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {studios.map((studio) => (
            <div key={studio.id} className="ticket-stub-dark border border-[#261F34] p-5 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between border-b border-dashed border-[#A79FB5]/30 pb-2">
                  <span className="font-display-condensed text-2xl uppercase text-[#F6F1E7]">
                    {studio.name}
                  </span>
                  <span className="font-display-condensed text-xl text-[#FFB000] tabular-money">
                    ₹{formatCrores(studio.purse)} Cr
                  </span>
                </div>
                <ul className="mt-3 space-y-1.5 text-xs text-[#EAE1D0]">
                  {studio.movieIds.length === 0 ? (
                    <li className="text-[#A79FB5] italic">No films acquired</li>
                  ) : (
                    studio.movieIds.map((id) => {
                      const film = movieMap.get(id);
                      return (
                        <li key={id} className="flex items-center justify-between gap-2">
                          <span className="truncate font-semibold">{film?.title ?? id}</span>
                          <span className="text-[#A79FB5] shrink-0">{film?.year}</span>
                        </li>
                      );
                    })
                  )}
                </ul>
              </div>
              <div className="mt-4 pt-2 border-t border-dashed border-[#A79FB5]/30 text-[11px] font-bold uppercase tracking-wider text-[#1FA67A]">
                {studio.movieIds.length} Films • Ratings Sealed Until Finale
              </div>
            </div>
          ))}
        </main>

        <footer className="max-w-6xl w-full mx-auto text-xs text-[#A79FB5] border-t border-[#261F34] pt-4">
          IMDb ratings are never exposed during bidding—Awards Night Finale arrives in Phase 3.
        </footer>
      </div>
    );
  }

  if (!lot || !currentMovie) return null;

  const remainingMs = Math.max(0, lot.endsAt - nowMs);
  const isUrgent = lot.status === 'open' && remainingMs > 0 && remainingMs <= 3000;
  const hasBids = lot.currentBidderId !== null;

  return (
    <div className="relative min-h-screen w-full bg-[#0E0B14] text-[#F6F1E7] overflow-hidden flex flex-col justify-between">
      {/* Full-Bleed Darkened Backdrop with Slow Cinema Drift */}
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
        {currentMovie.backdrop && !backdropFailed && (
          <img
            key={currentMovie.id}
            src={currentMovie.backdrop}
            alt=""
            onError={() => setBackdropFailed(true)}
            className="w-full h-full object-cover opacity-35 animate-backdrop-drift"
          />
        )}
        {/* Dark Auditorium Vignette (No purple gradients, no glass blur) */}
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
            <div className="text-[11px] font-extrabold tracking-[0.22em] uppercase text-[#FFB000] tabular-money">
              LOT {String(lot.index + 1).padStart(2, '0')} OF {String(deck.length).padStart(2, '0')}
            </div>
            <div className="text-xs text-[#A79FB5] hidden sm:block">
              Base Price ₹{lot.basePrice} Cr • Single-Device Host Stage
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          {nextMovie && (
            <div className="hidden md:flex items-center gap-2 px-3 py-1.5 border border-[#261F34] bg-[#16121F] text-xs text-[#A79FB5]">
              <span className="uppercase tracking-widest text-[10px] font-bold text-[#FFB000]">
                NEXT REEL:
              </span>
              <span className="font-semibold text-[#F6F1E7] max-w-[20ch] truncate">
                {nextMovie.title}
              </span>
            </div>
          )}

          <button
            type="button"
            onClick={toggleSound}
            aria-label={soundOn ? 'Mute theatre audio' : 'Unmute theatre audio'}
            className="px-3 py-1.5 border border-[#261F34] bg-[#16121F] hover:border-[#FFB000] text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
          >
            {soundOn ? (
              <SoundOnIcon className="w-4 h-4 text-[#1FA67A]" />
            ) : (
              <SoundOffIcon className="w-4 h-4 text-[#A79FB5]" />
            )}
            <span className="hidden sm:inline">{soundOn ? 'Sound On' : 'Muted'}</span>
          </button>

          {lot.status === 'open' ? (
            <button
              type="button"
              onClick={closeCurrentLot}
              className="px-3 py-1.5 border border-[#261F34] bg-[#16121F] hover:border-[#E0245E] text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
            >
              <ForwardSkipIcon className="w-4 h-4 text-[#FFB000]" />
              <span>{hasBids ? 'Hammer Now' : 'Pass Lot'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={advanceToNextLot}
              className="px-4 py-1.5 bg-[#FFB000] text-[#17121E] font-extrabold text-xs uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
            >
              <ForwardSkipIcon className="w-4 h-4" />
              <span>{lot.index + 1 >= deck.length ? 'Finish Reel' : 'Next Reel'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setPhase('setup')}
            className="px-3 py-1.5 border border-[#261F34] bg-[#16121F] hover:border-[#F6F1E7] text-xs font-bold uppercase tracking-wider cursor-pointer"
          >
            Lobby
          </button>
        </div>
      </header>

      {/* Main Stage: Left Cut-Out + Right Title & Giant Price */}
      <main className="relative z-10 w-full max-w-[1720px] mx-auto px-4 sm:px-8 py-4 sm:py-6 flex-1 flex items-center">
        <div className="w-full grid grid-cols-1 lg:grid-cols-[auto_1fr] gap-8 lg:gap-14 items-center">
          {/* Left: Poster Cut-Out on Stage */}
          <div className="flex justify-center">
            <PosterCutout
              movie={currentMovie}
              soldToStudioName={lot.status === 'closed' && leadingStudio ? leadingStudio.name : null}
              unsold={lot.status === 'closed' && !leadingStudio}
            />
          </div>

          {/* Right: Film Info + Giant Price + Film-Reel Ring */}
          <div className="flex flex-col items-start min-w-0">
            {/* Language / Year / Genres Strip */}
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <span className="px-2.5 py-1 bg-[#E0245E] text-[#F6F1E7] text-xs font-extrabold tracking-[0.18em] uppercase">
                {currentMovie.language}
              </span>
              <span className="px-2.5 py-1 border border-[#F6F1E7]/25 bg-[#16121F] text-xs font-bold tracking-[0.15em] uppercase tabular-money">
                {currentMovie.year}
              </span>
              {currentMovie.genres.map((genre) => (
                <span
                  key={genre}
                  className="px-2.5 py-1 border border-[#261F34] bg-[#16121F] text-xs font-semibold uppercase tracking-wider text-[#EAE1D0]"
                >
                  {genre}
                </span>
              ))}
            </div>

            {/* Huge Condensed Film Title */}
            <h1
              className="font-display-condensed uppercase text-[#F6F1E7] leading-[0.95] tracking-tight break-words max-w-full"
              style={{ fontSize: 'clamp(2.4rem, 4.4vw, 4.75rem)' }}
            >
              {currentMovie.title}
            </h1>

            <p className="text-base sm:text-xl font-medium text-[#EAE1D0]/85 mt-2">
              Directed by <span className="text-[#FFB000] font-bold">{currentMovie.director}</span>
            </p>

            {/* Price + Film-Reel Countdown Ring */}
            <div className="mt-6 sm:mt-8 w-full flex flex-wrap items-center gap-6 sm:gap-12 border-y border-[#261F34] py-5 sm:py-6">
              <MechanicalPrice
                amount={lot.currentPrice}
                label={hasBids ? 'Current Highest Bid' : 'Opening Base Price'}
                isUrgent={isUrgent}
              />

              <FilmReelTimer
                remainingMs={remainingMs}
                isOpen={lot.status === 'open'}
                hasBids={hasBids}
              />
            </div>

            {/* Leading Studio Banner / Post-Lot Action */}
            <div className="mt-5 w-full flex flex-wrap items-center justify-between gap-4">
              {leadingStudio ? (
                <div className="flex items-center gap-3 px-4 py-2.5 bg-[#16121F] border-l-4 border-[#FFB000]">
                  <span className="text-xs font-extrabold tracking-[0.18em] uppercase text-[#FFB000]">
                    {lot.status === 'open' ? 'LEADING STUDIO' : 'WINNING STUDIO'}
                  </span>
                  <span className="font-display-condensed text-2xl sm:text-3xl uppercase text-[#F6F1E7]">
                    {leadingStudio.name}
                  </span>
                </div>
              ) : (
                <div className="flex items-center gap-3 px-4 py-2.5 bg-[#16121F] border-l-4 border-[#A79FB5]/50">
                  <span className="text-xs sm:text-sm font-bold tracking-wider uppercase text-[#A79FB5]">
                    {lot.status === 'open'
                      ? `Tap a studio ticket below (or press 1–${studios.length}) to open at ₹${lot.basePrice} Cr`
                      : 'Unsold — No studio placed an opening bid'}
                  </span>
                </div>
              )}

              {lot.status === 'closed' && (
                <button
                  type="button"
                  onClick={advanceToNextLot}
                  className="px-6 py-3 bg-[#FFB000] hover:bg-[#ffc133] text-[#17121E] font-display-condensed text-2xl sm:text-3xl uppercase tracking-wide cursor-pointer"
                >
                  {lot.index + 1 >= deck.length ? 'View Locked Rosters' : 'Next Film [Space]'}
                </button>
              )}
            </div>
          </div>
        </div>
      </main>

      {/* Bottom Studio Ticket Strip */}
      <footer className="relative z-10 w-full max-w-[1720px] mx-auto px-4 sm:px-8 pb-4 sm:pb-6 pt-2">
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
                onBid={() => handlePlaceBid(studio.id)}
              />
            );
          })}
        </div>
      </footer>
    </div>
  );
}
