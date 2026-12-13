import { useEffect, useState } from 'react';
import { MotionConfig } from 'framer-motion';
import { EmptySeedState, LoadingStage } from './components/StateScreens';
import { fetchJsonSafe } from './data/safeFetchJson';
import type { MoviePublic } from './engine/auctionRules';
import { CreditsView } from './views/CreditsView';
import { StageTV } from './views/StageTV';

export function App() {
  const [movies, setMovies] = useState<MoviePublic[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showCredits, setShowCredits] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.location.pathname === '/credits',
  );

  useEffect(() => {
    let cancelled = false;
    async function loadMovies() {
      try {
        const data = await fetchJsonSafe<MoviePublic[]>('/movies.json', { cache: 'no-store' });
        if (!Array.isArray(data) || data.length === 0) {
          throw new Error('public/movies.json contains 0 films.');
        }
        if (!cancelled) {
          setMovies(data);
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : String(err));
          setMovies([]);
        }
      }
    }
    void loadMovies();
    return () => {
      cancelled = true;
    };
  }, []);

  if (showCredits) {
    return (
      <MotionConfig reducedMotion="user">
        <CreditsView
          onBack={() => {
            setShowCredits(false);
            if (window.location.pathname === '/credits') {
              window.history.replaceState(null, '', '/');
            }
          }}
        />
      </MotionConfig>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      {movies === null ? (
        <LoadingStage />
      ) : movies.length === 0 ? (
        <EmptySeedState error={loadError} />
      ) : (
        <StageTV movies={movies} onOpenCredits={() => setShowCredits(true)} />
      )}
    </MotionConfig>
  );
}

export default App;
