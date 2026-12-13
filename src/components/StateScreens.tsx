import { FilmReelIcon, ProjectorIcon } from './Icons';

export function LoadingStage({ message = 'Warming up the 35mm projector…' }: { message?: string }) {
  return (
    <div className="min-h-screen bg-[#0E0B14] text-[#F6F1E7] flex flex-col items-center justify-center px-6 text-center">
      <div className="border-2 border-[#261F34] bg-[#16121F] px-8 py-10 max-w-md w-full">
        <FilmReelIcon className="w-14 h-14 text-[#FFB000] mx-auto animate-spin" style={{ animationDuration: '4s' }} />
        <h1 className="font-display-condensed text-4xl uppercase tracking-wide mt-5">
          First Day First Show
        </h1>
        <p className="text-sm text-[#A79FB5] mt-2 tracking-wide">{message}</p>
      </div>
    </div>
  );
}

export function EmptySeedState({ error }: { error?: string | null }) {
  return (
    <div className="min-h-screen bg-[#0E0B14] text-[#F6F1E7] flex flex-col items-center justify-center px-6 py-12">
      <div className="ticket-stub-dark border-2 border-[#FFB000] max-w-xl w-full p-8 sm:p-10">
        <div className="flex items-center gap-3 text-[#FFB000]">
          <ProjectorIcon className="w-8 h-8 shrink-0" />
          <span className="text-xs font-extrabold tracking-[0.22em] uppercase">
            REEL VAULT EMPTY
          </span>
        </div>

        <h1 className="font-display-condensed text-4xl sm:text-5xl uppercase mt-4 leading-none">
          Seed Real Films Before Curtain Up
        </h1>

        <p className="text-sm sm:text-base text-[#A79FB5] mt-4 leading-relaxed">
          No seeded film catalog was found in <code className="text-[#F6F1E7] bg-[#0E0B14] px-1.5 py-0.5 rounded-[2px]">public/movies.json</code>.
          Per project rules, placeholder ratings or fake posters are never generated.
        </p>

        {error && (
          <div className="mt-4 p-3 border border-[#E0245E] bg-[#0E0B14] text-xs text-[#E0245E]">
            {error}
          </div>
        )}

        <div className="mt-6 border-t border-dashed border-[#A79FB5]/30 pt-5 text-sm space-y-2 text-[#EAE1D0]">
          <div className="font-bold uppercase tracking-wider text-xs text-[#FFB000]">
            Setup Steps
          </div>
          <p>
            1. Add <code className="text-[#FFB000]">TMDB_TOKEN</code> and{' '}
            <code className="text-[#FFB000]">OMDB_KEY</code> to <code className="text-[#F6F1E7]">.env</code>.
          </p>
          <p>
            2. Run <code className="text-[#1FA67A]">npm run seed</code> to fetch film metadata,
            local posters/backdrops, and private IMDb ratings.
          </p>
          <p>3. Reload this theatre screen.</p>
        </div>
      </div>
    </div>
  );
}

export function ReconnectingBanner() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-4 left-1/2 -translate-x-1/2 z-50 border-2 border-[#E0245E] bg-[#16121F] text-[#F6F1E7] px-5 py-2.5 flex items-center gap-3 shadow-[0_12px_32px_rgba(0,0,0,0.85)]"
    >
      <span className="w-2.5 h-2.5 rounded-full bg-[#E0245E]" />
      <span className="text-xs font-extrabold tracking-[0.18em] uppercase">
        RECONNECTING TO THEATRE ROOM…
      </span>
    </div>
  );
}
