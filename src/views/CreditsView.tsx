import { FilmReelIcon } from '../components/Icons';

interface CreditsViewProps {
  onBack: () => void;
}

export function CreditsView({ onBack }: CreditsViewProps) {
  return (
    <div className="min-h-screen bg-[#0E0B14] text-[#F6F1E7] flex flex-col justify-between p-6 sm:p-10">
      <header className="max-w-4xl w-full mx-auto flex items-center justify-between border-b border-[#261F34] pb-5">
        <div className="flex items-center gap-3">
          <FilmReelIcon className="w-7 h-7 text-[#FFB000]" />
          <div>
            <span className="text-[11px] font-extrabold tracking-[0.24em] uppercase text-[#FFB000] block">
              DATA & LEGAL ATTRIBUTION
            </span>
            <h1 className="font-display-condensed text-3xl sm:text-5xl uppercase leading-none">
              Credits
            </h1>
          </div>
        </div>

        <button
          type="button"
          onClick={onBack}
          className="px-4 py-2 border border-[#FFB000] text-[#FFB000] hover:bg-[#FFB000] hover:text-[#17121E] text-xs font-extrabold uppercase tracking-wider cursor-pointer"
        >
          Back to Theatre
        </button>
      </header>

      <main className="max-w-4xl w-full mx-auto my-8 space-y-6">
        {/* Non-Commercial Notice */}
        <section className="ticket-stub p-6 sm:p-8 border-2 border-[#FFB000]">
          <div className="text-xs font-extrabold tracking-[0.2em] uppercase text-[#E0245E]">
            NON-COMMERCIAL PARTY GAME
          </div>
          <h2 className="font-display-condensed text-3xl uppercase mt-2 text-[#17121E]">
            First Day First Show
          </h2>
          <p className="text-sm sm:text-base text-[#17121E]/85 mt-2 leading-relaxed">
            First Day First Show — Indian Heroines Auction is a free, strictly non-commercial
            private party game built for friends to run live IPL-style casting auctions at home. No
            profiles or scores are sold, monetized, or redistributed as a public database.
          </p>
        </section>

        {/* TMDB Attribution */}
        <section className="border-2 border-[#261F34] bg-[#16121F] p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center gap-6">
          <img
            src="/assets/tmdb-logo.svg"
            alt="The Movie Database (TMDB)"
            className="h-9 w-auto shrink-0 self-start sm:self-center"
          />
          <div>
            <h3 className="font-display-condensed text-2xl uppercase text-[#F6F1E7]">
              The Movie Database (TMDB)
            </h3>
            <p className="text-sm text-[#EAE1D0] mt-1">
              This product uses the TMDB API but is not endorsed or certified by TMDB.
            </p>
            <p className="text-xs text-[#A79FB5] mt-1">
              Film metadata, cast/crew credits, posters, and backdrops are sourced at build time
              from TMDB.
            </p>
          </div>
        </section>

        {/* IMDb Non-Commercial Dataset Attribution */}
        <section className="border-2 border-[#261F34] bg-[#16121F] p-6 sm:p-8">
          <div className="inline-block px-2.5 py-1 bg-[#FFB000] text-[#17121E] font-display-condensed text-lg uppercase tracking-wider">
            IMDb
          </div>
          <h3 className="font-display-condensed text-2xl uppercase text-[#F6F1E7] mt-3">
            IMDb Non-Commercial Datasets
          </h3>
          <p className="text-sm text-[#EAE1D0] mt-1">
            Information courtesy of IMDb (
            <a
              href="https://www.imdb.com"
              target="_blank"
              rel="noreferrer"
              className="underline text-[#FFB000] hover:text-[#ffc133]"
            >
              https://www.imdb.com
            </a>
            ). Used with permission.
          </p>
          <p className="text-xs text-[#A79FB5] mt-1">
            All IMDb ratings and vote thresholds are sourced uniformly from IMDb&apos;s official
            non-commercial dataset (<code>title.ratings.tsv.gz</code>) and remain sealed server-side
            until the finale.
          </p>
        </section>

        {/* OMDb Attribution */}
        <section className="border-2 border-[#261F34] bg-[#16121F] p-6 sm:p-8">
          <h3 className="font-display-condensed text-2xl uppercase text-[#F6F1E7]">
            OMDb API
          </h3>
          <p className="text-sm text-[#EAE1D0] mt-1">
            The Open Movie Database (OMDb API) was used during development and seed verification for
            IMDb cross-referencing.
          </p>
        </section>

        {/* Affiliation & Takedown Note */}
        <section className="border-2 border-[#261F34] bg-[#16121F] p-6 sm:p-8">
          <h3 className="font-display-condensed text-2xl uppercase text-[#FFB000]">
            Respect &amp; Takedown Policy
          </h3>
          <p className="text-sm text-[#EAE1D0] mt-1">
            Not affiliated with or endorsed by any person shown.
          </p>
          <p className="text-sm text-[#A79FB5] mt-2">
            Want a name removed? Tell the host. Removed names are added to{' '}
            <code className="text-[#F6F1E7]">removed.json</code> and excluded by the seed script.
          </p>
        </section>
      </main>

      <footer className="max-w-4xl w-full mx-auto border-t border-[#261F34] pt-4 text-xs text-[#A79FB5] flex flex-wrap justify-between gap-2">
        <span>THE TV IS THE THEATRE. YOUR PHONE IS THE PADDLE.</span>
        <span>Non-Commercial Project</span>
      </footer>
    </div>
  );
}
