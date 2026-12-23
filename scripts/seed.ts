import 'dotenv/config';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import zlib from 'node:zlib';
import { CURATED_MOVIE_CATALOG } from '../src/data/movieCatalog';
import { computeHypeBasePrice, type MovieLanguage, type MoviePublic } from '../src/engine/auctionRules';

const ROOT = process.cwd();
const PUBLIC_DIR = path.join(ROOT, 'public');
const POSTERS_W342_DIR = path.join(PUBLIC_DIR, 'posters', 'w342');
const BACKDROPS_W780_DIR = path.join(PUBLIC_DIR, 'backdrops', 'w780');
const PUBLIC_MOVIES_PATH = path.join(PUBLIC_DIR, 'movies.json');
const PRIVATE_RATINGS_PATH = path.join(ROOT, 'netlify', 'functions', 'ratings.json');
const CACHE_DIR = path.join(ROOT, '.seed-cache');
const CACHE_PATH = path.join(CACHE_DIR, 'seed-cache.json');
const IMDB_DATASET_PATH = path.join(CACHE_DIR, 'title.ratings.tsv.gz');

const TMDB_BASE = 'https://api.themoviedb.org/3';
const TMDB_IMG_BASE = 'https://image.tmdb.org/t/p';
const OMDB_BASE = 'https://www.omdbapi.com';

const MAX_OMDB_PER_DAY = 880; // Strictly under 900/day free-tier safety ceiling
const MIN_IMDB_VOTES = 1000;

interface LanguageQuotaConfig {
  language: MovieLanguage;
  iso: string;
  target: number;
  minVotesMain: number;
  minVotesFlop: number;
  flopShare: number;
}

const LANGUAGE_QUOTAS: LanguageQuotaConfig[] = [
  { language: 'Tamil', iso: 'ta', target: 300, minVotesMain: 25, minVotesFlop: 15, flopShare: 0.15 },
  { language: 'Hindi', iso: 'hi', target: 200, minVotesMain: 80, minVotesFlop: 50, flopShare: 0.15 },
  { language: 'English', iso: 'en', target: 250, minVotesMain: 3000, minVotesFlop: 1500, flopShare: 0.15 },
  { language: 'Telugu', iso: 'te', target: 100, minVotesMain: 25, minVotesFlop: 15, flopShare: 0.15 },
  { language: 'Malayalam', iso: 'ml', target: 80, minVotesMain: 25, minVotesFlop: 15, flopShare: 0.15 },
  { language: 'Kannada', iso: 'kn', target: 40, minVotesMain: 15, minVotesFlop: 12, flopShare: 0.15 },
  { language: 'Kannada', iso: 'kn', target: 40, minVotesMain: 10, minVotesFlop: 10, flopShare: 0.15 },
  { language: 'Korean', iso: 'ko', target: 30, minVotesMain: 400, minVotesFlop: 150, flopShare: 0.15 },
];

interface TmdbDiscoverItem {
  id: number;
  title: string;
  original_title?: string;
  original_language?: string;
  release_date?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  popularity?: number;
  vote_count?: number;
  adult?: boolean;
}

interface TmdbDetailsResult extends TmdbDiscoverItem {
  runtime?: number | null;
  status?: string;
  genres?: { id: number; name: string }[];
  external_ids?: { imdb_id?: string | null };
  credits?: { crew?: { job: string; name: string }[] };
}

interface OmdbResult {
  Response: 'True' | 'False';
  imdbRating?: string;
  imdbVotes?: string;
  Error?: string;
}

interface CachedTmdbFilm {
  tmdbId: number;
  imdbId: string;
  title: string;
  originalTitle?: string;
  year: number;
  language: MovieLanguage;
  genres: string[];
  director: string;
  popularity: number;
  voteCount: number;
  posterPath: string;
  backdropPath: string | null;
  isCurated?: boolean;
}

interface CachedOmdbEntry {
  imdbRating: number | null;
  imdbVotes?: number | null;
  status: 'ok' | 'missing';
  reason?: string;
  fetchedAt: string;
}

interface SeedCache {
  tmdbById: Record<string, CachedTmdbFilm>;
  omdbByImdbId: Record<string, CachedOmdbEntry>;
  discoveredIdsByLang: Partial<Record<MovieLanguage, number[]>>;
  omdbDailyUsage: { date: string; count: number };
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function getEnvOrFail(): { tmdbToken: string; omdbKey: string } {
  const tmdbToken = process.env.TMDB_TOKEN?.trim() ?? '';
  const omdbKey = process.env.OMDB_KEY?.trim() ?? '';

  if (!tmdbToken || !omdbKey) {
    console.error(
      '\n[SEED ERROR] Missing API credentials in .env:\n' +
      (!tmdbToken ? '  - TMDB_TOKEN is missing\n' : '') +
      (!omdbKey ? '  - OMDB_KEY is missing\n' : '') +
      'Stopping immediately. Do NOT invent placeholder ratings or images.\n',
    );
    process.exit(1);
  }
  return { tmdbToken, omdbKey };
}

async function fetchJsonOrStop<T>(url: string, init?: RequestInit, label = url): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (err) {
    console.error(`\n[SEED ERROR] Network failure reaching ${label}:`, err);
    console.error('Stopping immediately because TMDB/OMDb could not be reached.');
    process.exit(1);
  }

  const contentType = response.headers.get('content-type') ?? '';
  const bodyText = await response.text();

  if (response.status === 401 || response.status === 403) {
    console.error(`\n[SEED ERROR] Auth/limit rejected by ${label} (HTTP ${response.status}): ${bodyText}`);
    process.exit(1);
  }

  if (bodyText.trimStart().startsWith('<') || contentType.toLowerCase().includes('text/html')) {
    console.error(
      `\n[SEED ERROR] ${label} returned HTML instead of JSON (HTTP ${response.status}, content-type: ${contentType}):\n${bodyText.slice(0, 200)}`,
    );
    process.exit(1);
  }

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} from ${label}: ${bodyText.slice(0, 160)}`);
  }

  try {
    return JSON.parse(bodyText) as T;
  } catch (err) {
    console.error(
      `\n[SEED ERROR] ${label} returned invalid JSON: ${err instanceof Error ? err.message : String(err)}\nSnippet: ${bodyText.slice(0, 160)}`,
    );
    process.exit(1);
  }
}

async function loadOrInitCache(): Promise<SeedCache> {
  await fs.mkdir(CACHE_DIR, { recursive: true });
  let cache: SeedCache = {
    tmdbById: {},
    omdbByImdbId: {},
    discoveredIdsByLang: {},
    omdbDailyUsage: { date: todayKey(), count: 0 },
  };

  try {
    const raw = await fs.readFile(CACHE_PATH, 'utf8');
    cache = JSON.parse(raw) as SeedCache;
  } catch {
    // fresh cache
  }

  if (cache.omdbDailyUsage?.date !== todayKey()) {
    cache.omdbDailyUsage = { date: todayKey(), count: 0 };
  }

  // Bootstrap from existing public/movies.json + netlify/functions/ratings.json so we don't re-spend quota
  try {
    const moviesRaw = await fs.readFile(PUBLIC_MOVIES_PATH, 'utf8');
    const ratingsRaw = await fs.readFile(PRIVATE_RATINGS_PATH, 'utf8');
    const existingMovies = JSON.parse(moviesRaw) as (MoviePublic & {
      posterW342?: string;
      backdropW780?: string;
    })[];
    const existingRatings = JSON.parse(ratingsRaw) as Record<string, number>;

    for (const m of existingMovies) {
      const rating = existingRatings[m.id];
      if (m.imdbId && typeof rating === 'number' && !cache.omdbByImdbId[m.imdbId]) {
        cache.omdbByImdbId[m.imdbId] = {
          imdbRating: rating,
          status: 'ok',
          fetchedAt: new Date().toISOString(),
        };
      }
    }
  } catch {
    // No prior movies/ratings yet
  }

  return cache;
}

async function saveCache(cache: SeedCache): Promise<void> {
  await fs.writeFile(CACHE_PATH, JSON.stringify(cache, null, 2), 'utf8');
}

async function checkConnectivity(tmdbToken: string, omdbKey: string): Promise<void> {
  console.log('Checking TMDB and OMDb connectivity...');
  await fetchJsonOrStop(
    `${TMDB_BASE}/configuration`,
    { headers: { Authorization: `Bearer ${tmdbToken}` } },
    'TMDB /configuration',
  );
  const omdbProbe = await fetchJsonOrStop<OmdbResult>(
    `${OMDB_BASE}/?i=tt0468569&apikey=${encodeURIComponent(omdbKey)}`,
    undefined,
    'OMDb probe',
  );
  if (omdbProbe.Response === 'False' && /invalid api key/i.test(omdbProbe.Error ?? '')) {
    console.error(`\n[SEED ERROR] OMDb rejected API key: ${omdbProbe.Error}`);
    process.exit(1);
  }
  if (omdbProbe.Response === 'False' && /limit/i.test(omdbProbe.Error ?? '')) {
    console.error(`\n[SEED ERROR] OMDb daily request limit reached: ${omdbProbe.Error}`);
    process.exit(1);
  }
  console.log('TMDB and OMDb reachable.');
}

async function fetchTmdbDetails(
  tmdbId: number,
  language: MovieLanguage,
  tmdbToken: string,
  cache: SeedCache,
  isCurated = false,
): Promise<CachedTmdbFilm | null> {
  const cached = cache.tmdbById[String(tmdbId)];
  if (cached) {
    if (isCurated) cached.isCurated = true;
    return cached;
  }

  const headers = { Authorization: `Bearer ${tmdbToken}` };
  const details = await fetchJsonOrStop<TmdbDetailsResult>(
    `${TMDB_BASE}/movie/${tmdbId}?append_to_response=credits,external_ids`,
    { headers },
    `TMDB details ${tmdbId}`,
  );

  if (details.adult) return null;
  if (details.status && details.status !== 'Released') return null;
  if (typeof details.runtime === 'number' && details.runtime > 0 && details.runtime < 60) {
    return null;
  }

  const imdbId = details.external_ids?.imdb_id?.trim() ?? '';
  if (!imdbId || !details.poster_path) return null;

  const director =
    details.credits?.crew?.find((c) => c.job === 'Director')?.name ?? 'Unknown Director';
  const genres = (details.genres ?? []).slice(0, 3).map((g) => g.name);
  const releaseYear = details.release_date
    ? Number.parseInt(details.release_date.slice(0, 4), 10) || 2000
    : 2000;

  const entry: CachedTmdbFilm = {
    tmdbId: details.id,
    imdbId,
    title: details.title,
    originalTitle:
      details.original_title && details.original_title !== details.title
        ? details.original_title
        : undefined,
    year: releaseYear,
    language,
    genres,
    director,
    popularity: details.popularity ?? 0,
    voteCount: details.vote_count ?? 0,
    posterPath: details.poster_path,
    backdropPath: details.backdrop_path ?? null,
    isCurated,
  };

  cache.tmdbById[String(tmdbId)] = entry;
  return entry;
}

async function resolveCuratedFilms(
  tmdbToken: string,
  cache: SeedCache,
): Promise<Map<MovieLanguage, number[]>> {
  const headers = { Authorization: `Bearer ${tmdbToken}` };
  const curatedByLang = new Map<MovieLanguage, number[]>();
  const existingCuratedCount = Object.values(cache.tmdbById).filter((m) => m.isCurated).length;
  console.log(`Resolving curated base list (${CURATED_MOVIE_CATALOG.length} titles, ${existingCuratedCount} cached)...`);

  for (const entry of CURATED_MOVIE_CATALOG) {
    const quota = LANGUAGE_QUOTAS.find((q) => q.language === entry.language);
    if (!quota) continue;

    // Check if already cached by title+year+language
    const existing = Object.values(cache.tmdbById).find(
      (c) =>
        c.isCurated &&
        c.language === entry.language &&
        (c.title.toLowerCase() === entry.title.toLowerCase() || c.year === entry.year && c.title.toLowerCase().includes(entry.title.toLowerCase())),
    );

    let tmdbId = entry.tmdbId ?? existing?.tmdbId;
    if (!tmdbId) {
      const query = new URLSearchParams({
        query: entry.title,
        year: String(entry.year),
        include_adult: 'false',
      });
      const search = await fetchJsonOrStop<{ results: TmdbDiscoverItem[] }>(
        `${TMDB_BASE}/search/movie?${query.toString()}`,
        { headers },
        `TMDB search "${entry.title}"`,
      );
      const match =
        search.results.find((r) => r.original_language === quota.iso) ?? search.results[0];
      tmdbId = match?.id;
    }

    if (!tmdbId) continue;
    const details = await fetchTmdbDetails(tmdbId, entry.language, tmdbToken, cache, true);
    if (!details) continue;

    const list = curatedByLang.get(entry.language) ?? [];
    if (!list.includes(details.tmdbId)) list.push(details.tmdbId);
    curatedByLang.set(entry.language, list);
  }

  return curatedByLang;
}

async function discoverForLanguage(
  quota: LanguageQuotaConfig,
  curatedIds: number[],
  tmdbToken: string,
  cache: SeedCache,
  refreshDiscover: boolean,
): Promise<{ candidateIds: number[]; totalAvailableMain: number }> {
  const headers = { Authorization: `Bearer ${tmdbToken}` };
  const releaseCutoff = todayKey();
  const desiredBuffer = Math.ceil(quota.target * 1.35);

  const cachedIds = cache.discoveredIdsByLang[quota.language];
  if (!refreshDiscover && cachedIds && cachedIds.length > 0) {
    const merged = [...curatedIds];
    for (const id of cachedIds) {
      if (!merged.includes(id)) merged.push(id);
    }
    return { candidateIds: merged, totalAvailableMain: merged.length };
  }

  const collected: number[] = [...curatedIds];
  const flopTarget = Math.max(2, Math.round(quota.target * quota.flopShare));
  let totalAvailableMain = 0;

  // Pass 1: Recognizable flops (high vote count, vote_average <= 5.6)
  for (let page = 1; page <= 5 && collected.length < curatedIds.length + flopTarget; page++) {
    const params = new URLSearchParams({
      include_adult: 'false',
      include_video: 'false',
      with_original_language: quota.iso,
      'primary_release_date.lte': releaseCutoff,
      'with_runtime.gte': '65',
      without_genres: '99,10770',
      'vote_count.gte': String(quota.minVotesFlop),
      'vote_average.lte': '5.6',
      sort_by: 'vote_count.desc',
      page: String(page),
    });
    const res = await fetchJsonOrStop<{ results: TmdbDiscoverItem[]; total_pages: number }>(
      `${TMDB_BASE}/discover/movie?${params.toString()}`,
      { headers },
      `TMDB discover flops ${quota.language} p${page}`,
    );
    for (const item of res.results) {
      if (!item.poster_path || item.adult) continue;
      if (!collected.includes(item.id)) collected.push(item.id);
      if (collected.length >= curatedIds.length + flopTarget) break;
    }
    if (page >= res.total_pages) break;
  }

  // Pass 2: Main recognizable feature films by vote_count.desc
  for (let page = 1; page <= 25 && collected.length < desiredBuffer; page++) {
    const params = new URLSearchParams({
      include_adult: 'false',
      include_video: 'false',
      with_original_language: quota.iso,
      'primary_release_date.lte': releaseCutoff,
      'with_runtime.gte': '65',
      without_genres: '99,10770',
      'vote_count.gte': String(quota.minVotesMain),
      sort_by: 'vote_count.desc',
      page: String(page),
    });
    const res = await fetchJsonOrStop<{
      results: TmdbDiscoverItem[];
      total_pages: number;
      total_results: number;
    }>(
      `${TMDB_BASE}/discover/movie?${params.toString()}`,
      { headers },
      `TMDB discover ${quota.language} p${page}`,
    );
    if (page === 1) {
      totalAvailableMain = res.total_results;
    }
    for (const item of res.results) {
      if (!item.poster_path || item.adult) continue;
      if (!collected.includes(item.id)) collected.push(item.id);
      if (collected.length >= desiredBuffer) break;
    }
    if (page >= res.total_pages) break;
  }

  cache.discoveredIdsByLang[quota.language] = collected;
  await saveCache(cache);
  return { candidateIds: collected, totalAvailableMain };
}

async function fetchOmdbWithBudget(
  imdbId: string,
  omdbKey: string,
  cache: SeedCache,
): Promise<{ entry: CachedOmdbEntry | null; hitBudget: boolean }> {
  const cached = cache.omdbByImdbId[imdbId];
  if (cached) {
    return { entry: cached, hitBudget: false };
  }

  if (cache.omdbDailyUsage.count >= MAX_OMDB_PER_DAY) {
    return { entry: null, hitBudget: true };
  }

  const res = await fetchJsonOrStop<OmdbResult>(
    `${OMDB_BASE}/?i=${encodeURIComponent(imdbId)}&apikey=${encodeURIComponent(omdbKey)}`,
    undefined,
    `OMDb ${imdbId}`,
  );
  cache.omdbDailyUsage.count += 1;

  if (res.Response === 'False' && /limit/i.test(res.Error ?? '')) {
    await saveCache(cache);
    console.warn(`\n[OMDb LIMIT] OMDb reported daily limit reached after ${cache.omdbDailyUsage.count} requests.`);
    return { entry: null, hitBudget: true };
  }

  const parsedRating = Number.parseFloat(res.imdbRating ?? '');
  const parsedVotes = res.imdbVotes
    ? Number.parseInt(res.imdbVotes.replace(/,/g, ''), 10)
    : Number.NaN;
  const imdbVotes = Number.isFinite(parsedVotes) && parsedVotes >= 0 ? parsedVotes : null;

  const entry: CachedOmdbEntry =
    res.Response === 'True' && Number.isFinite(parsedRating) && parsedRating > 0
      ? {
        imdbRating: Math.round(parsedRating * 10) / 10,
        imdbVotes,
        status: 'ok',
        fetchedAt: new Date().toISOString(),
      }
      : {
        imdbRating: null,
        imdbVotes,
        status: 'missing',
        reason: res.Error ?? res.imdbRating ?? 'N/A',
        fetchedAt: new Date().toISOString(),
      };

  cache.omdbByImdbId[imdbId] = entry;
  return { entry, hitBudget: false };
}

async function probeContentLength(url: string): Promise<number | null> {
  try {
    const res = await fetch(url, { method: 'HEAD' });
    if (!res.ok) return null;
    const len = res.headers.get('content-length');
    if (!len) return null;
    const parsed = Number.parseInt(len, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

async function fileExistsSize(filePath: string): Promise<number | null> {
  try {
    const stat = await fs.stat(filePath);
    return stat.size;
  } catch {
    return null;
  }
}

async function downloadFile(url: string, destPath: string): Promise<number> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${url}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  await fs.writeFile(destPath, buf);
  return buf.byteLength;
}

async function loadImdbDatasetRatings(
  neededImdbIds?: Set<string>,
): Promise<Map<string, { avgRating: number; numVotes: number }>> {
  const map = new Map<string, { avgRating: number; numVotes: number }>();
  try {
    await fs.access(IMDB_DATASET_PATH);
  } catch {
    console.error(
      `\n[SEED ERROR] ${IMDB_DATASET_PATH} not found. Download IMDb title.ratings.tsv.gz first.\n`,
    );
    process.exit(1);
  }

  const rl = readline.createInterface({
    input: createReadStream(IMDB_DATASET_PATH).pipe(zlib.createGunzip()),
    crlfDelay: Infinity,
  });

  let isHeader = true;
  for await (const line of rl) {
    if (isHeader) {
      isHeader = false;
      continue;
    }
    const tab1 = line.indexOf('\t');
    if (tab1 === -1) continue;
    const tconst = line.slice(0, tab1);
    if (neededImdbIds && !neededImdbIds.has(tconst)) continue;

    const parts = line.split('\t');
    const avgRating = Number.parseFloat(parts[1] ?? '');
    const numVotes = Number.parseInt(parts[2] ?? '', 10);
    if (Number.isFinite(avgRating) && avgRating > 0 && Number.isFinite(numVotes)) {
      map.set(tconst, { avgRating: Math.round(avgRating * 10) / 10, numVotes });
    }
  }
  return map;
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const shouldDownload = args.has('--download');
  const refreshDiscover = args.has('--refresh-discover');
  const useImdbDataset = args.has('--use-imdb-dataset');

  const { tmdbToken, omdbKey } = getEnvOrFail();
  await checkConnectivity(tmdbToken, omdbKey);
  if (useImdbDataset) {
    // Only check TMDB when using local IMDb dataset
    console.log('Checking TMDB connectivity...');
    await fetchJsonOrStop(
      `${TMDB_BASE}/configuration`,
      { headers: { Authorization: `Bearer ${tmdbToken}` } },
      'TMDB /configuration',
    );
    console.log('TMDB reachable. Using local IMDb dataset (title.ratings.tsv.gz) for ratings & vote filter.');
  } else {
    await checkConnectivity(tmdbToken, omdbKey);
  }

  const cache = await loadOrInitCache();
  const curatedByLang = await resolveCuratedFilms(tmdbToken, cache);
  await saveCache(cache);

  // Discover candidates for all languages first (refresh Kannada if expanding from 40)
  const candidatesByLang = new Map<MovieLanguage, number[]>();
  for (const quota of LANGUAGE_QUOTAS) {
    const curatedIds = curatedByLang.get(quota.language) ?? [];
    const needsExpandKannada =
      useImdbDataset && quota.language === 'Kannada' && (cache.discoveredIdsByLang.Kannada?.length ?? 0) <= 40;
    const { candidateIds } = await discoverForLanguage(
      quota,
      curatedIds,
      tmdbToken,
      cache,
      refreshDiscover || needsExpandKannada,
    );
    candidatesByLang.set(quota.language, candidateIds);

    // Ensure TMDB details are cached for candidateIds so we know imdbId
    for (const tmdbId of candidateIds) {
      await fetchTmdbDetails(
        tmdbId,
        quota.language,
        tmdbToken,
        cache,
        curatedIds.includes(tmdbId),
      );
    }
  }
  await saveCache(cache);

  // Load IMDb dataset if requested (single source & date, min 1,000 IMDb votes)
  let imdbDataset: Map<string, { avgRating: number; numVotes: number }> | null = null;
  if (useImdbDataset) {
    const needed = new Set<string>();
    for (const film of Object.values(cache.tmdbById)) {
      if (film.imdbId) needed.add(film.imdbId);
    }
    console.log(`Matching ${needed.size} candidate IMDb IDs against title.ratings.tsv.gz (min ${MIN_IMDB_VOTES} votes)...`);
    imdbDataset = await loadImdbDatasetRatings(needed);
  }

  const selectedFilms: CachedTmdbFilm[] = [];
  const selectedRatings = new Map<number, number>();
  const selectedIds = new Set<number>();
  const languageSummary: {
    language: MovieLanguage;
    target: number;
    selected: number;
    discoveredPool: number;
    minVotesMain: number;
    omdbRemaining: number;
  }[] = [];

  let budgetPaused = false;
  let omdbFetchedThisRun = 0;

  for (const quota of LANGUAGE_QUOTAS) {
    const candidateIds = candidatesByLang.get(quota.language) ?? [];
    let countForLang = 0;
    let omdbRemaining = 0;

    for (let idx = 0; idx < candidateIds.length; idx++) {
      const tmdbId = candidateIds[idx];
      if (selectedIds.has(tmdbId)) continue;
      if (countForLang >= quota.target) break;

      const film = cache.tmdbById[String(tmdbId)];
      if (!film) continue;
      if (film.language !== quota.language) continue;

      if (useImdbDataset && imdbDataset) {
        const rec = imdbDataset.get(film.imdbId);
        if (!rec || rec.numVotes < MIN_IMDB_VOTES) continue;

        selectedIds.add(tmdbId);
        selectedFilms.push(film);
        selectedRatings.set(tmdbId, rec.avgRating);
        countForLang += 1;
        continue;
      }

      if (budgetPaused) {
        if (!cache.omdbByImdbId[film.imdbId]) {
          omdbRemaining += 1;
          continue;
        }
      }

      const { entry: omdbEntry, hitBudget } = await fetchOmdbWithBudget(film.imdbId, omdbKey, cache);
      if (hitBudget) {
        budgetPaused = true;
        omdbRemaining += 1;
        continue;
      }

      if (!cache.omdbByImdbId[film.imdbId] || omdbEntry?.fetchedAt) {
        omdbFetchedThisRun += 1;
        if (omdbFetchedThisRun % 15 === 0) {
          await saveCache(cache);
        }
      }

      if (!omdbEntry || omdbEntry.status !== 'ok' || omdbEntry.imdbRating === null) {
        continue;
      }

      selectedIds.add(tmdbId);
      selectedFilms.push(film);
      selectedRatings.set(tmdbId, omdbEntry.imdbRating);
      countForLang += 1;
    }

    await saveCache(cache);
    languageSummary.push({
      language: quota.language,
      target: quota.target,
      selected: countForLang,
      discoveredPool: candidateIds.length,
      minVotesMain: quota.minVotesMain,
      omdbRemaining,
    });
  }

  console.log('\n=== Language Breakdown ===');
  for (const row of languageSummary) {
    const shortage =
      row.selected < row.target
        ? ` [SHORT BY ${row.target - row.selected} — ${row.omdbRemaining > 0 ? 'paused at OMDb daily cap' : `no extra matches above vote thresholds`}]`
        : ' [TARGET MET]';
    console.log(
      `  ${row.language.padEnd(10)} ${String(row.selected).padStart(3)} / ${String(row.target).padEnd(3)} (TMDB candidate pool: ${row.discoveredPool})${shortage}`,
    );
  }
  console.log(`\nTotal verified films ready: ${selectedFilms.length}`);
  if (!useImdbDataset) {
    console.log(
      `OMDb daily usage (${cache.omdbDailyUsage.date}): ${cache.omdbDailyUsage.count} / ${MAX_OMDB_PER_DAY} (cached entries: ${Object.keys(cache.omdbByImdbId).length})`,
    );
    if (budgetPaused) {
      console.log('Paused cleanly before 900/day OMDb ceiling. Re-run tomorrow to resume from cache.');
    }
  }

    // Measure image size on disk vs pending downloads (w342 posters + w780 backdrops ONLY)
    await fs.mkdir(POSTERS_W342_DIR, { recursive: true });
    await fs.mkdir(BACKDROPS_W780_DIR, { recursive: true });

    let existingBytes = 0;
    let existingFiles = 0;
    const pendingDownloads: { url: string; dest: string; kind: 'poster' | 'backdrop' }[] = [];

    for (const film of selectedFilms) {
      const fileBase = `m_${film.tmdbId}.jpg`;
      const posterDest = path.join(POSTERS_W342_DIR, fileBase);
      const posterSize = await fileExistsSize(posterDest);
      if (posterSize !== null) {
        existingBytes += posterSize;
        existingFiles += 1;
      } else {
        pendingDownloads.push({
          url: `${TMDB_IMG_BASE}/w342${film.posterPath}`,
          dest: posterDest,
          kind: 'poster',
        });
      }

      if (film.backdropPath) {
        const backdropDest = path.join(BACKDROPS_W780_DIR, fileBase);
        const backdropSize = await fileExistsSize(backdropDest);
        if (backdropSize !== null) {
          existingBytes += backdropSize;
          existingFiles += 1;
        } else {
          pendingDownloads.push({
            url: `${TMDB_IMG_BASE}/w780${film.backdropPath}`,
            dest: backdropDest,
            kind: 'backdrop',
          });
        }
      }
    }

    // Measure pending download size accurately via HEAD in batches of 30
    let pendingBytes = 0;
    let unmeasuredCount = 0;
    if (pendingDownloads.length > 0) {
      console.log(`\nMeasuring total download size for ${pendingDownloads.length} images (w342 posters + w780 backdrops)...`);
      const samplePosterSizes: number[] = [];
      const sampleBackdropSizes: number[] = [];

      for (let i = 0; i < pendingDownloads.length; i += 30) {
        const batch = pendingDownloads.slice(i, i + 30);
        const sizes = await Promise.all(batch.map((item) => probeContentLength(item.url)));
        for (let j = 0; j < batch.length; j++) {
          const size = sizes[j];
          if (size !== null) {
            pendingBytes += size;
            if (batch[j].kind === 'poster') samplePosterSizes.push(size);
            else sampleBackdropSizes.push(size);
          } else {
            unmeasuredCount += 1;
          }
        }
      }

      if (unmeasuredCount > 0) {
        const avgPoster =
          samplePosterSizes.length > 0
            ? samplePosterSizes.reduce((a, b) => a + b, 0) / samplePosterSizes.length
            : 44_000;
        const avgBackdrop =
          sampleBackdropSizes.length > 0
            ? sampleBackdropSizes.reduce((a, b) => a + b, 0) / sampleBackdropSizes.length
            : 73_000;
        pendingBytes += Math.round(unmeasuredCount * ((avgPoster + avgBackdrop) / 2));
      }
    }

    const totalBytes = existingBytes + pendingBytes;
    console.log('\n=== Image Size Summary (w342 posters + w780 backdrops) ===');
    console.log(`  Already on disk : ${existingFiles} files (${(existingBytes / 1024 / 1024).toFixed(2)} MB)`);
    console.log(`  To download     : ${pendingDownloads.length} files (${(pendingBytes / 1024 / 1024).toFixed(2)} MB)`);
    console.log(`  Combined total  : ${existingFiles + pendingDownloads.length} files (${(totalBytes / 1024 / 1024).toFixed(2)} MB)`);

    if (!shouldDownload) {
      console.log('\n[DRY RUN COMPLETE] Pass --download (`npm run seed:download`) to download images and write the expanded movies.json + ratings.json.');
      return;
    }

    // Download pending images in parallel batches of 20
    if (pendingDownloads.length > 0) {
      console.log(`\nDownloading ${pendingDownloads.length} images...`);
      let done = 0;
      for (let i = 0; i < pendingDownloads.length; i += 20) {
        const batch = pendingDownloads.slice(i, i + 20);
        await Promise.all(batch.map((item) => downloadFile(item.url, item.dest)));
        done += batch.length;
        if (done % 100 === 0 || done === pendingDownloads.length) {
          console.log(`  Downloaded ${done} / ${pendingDownloads.length}`);
        }
      }
    }

    // Write clean MoviePublic[] (NO ratings!) and ratings.json
    await fs.mkdir(path.dirname(PRIVATE_RATINGS_PATH), { recursive: true });
    const publicMovies: MoviePublic[] = [];
    const privateRatings: Record<string, number> = {};
    const keepPosterFiles = new Set<string>();
    const keepBackdropFiles = new Set<string>();

    for (const film of selectedFilms) {
      const id = `m_${film.tmdbId}`;
      const fileBase = `${id}.jpg`;
      const omdbRating = cache.omdbByImdbId[film.imdbId]?.imdbRating;
      if (typeof omdbRating !== 'number') continue;
      const ratingVal = selectedRatings.get(film.tmdbId);
      if (typeof ratingVal !== 'number') continue;

      keepPosterFiles.add(fileBase);
      if (film.backdropPath) keepBackdropFiles.add(fileBase);

      publicMovies.push({
        id,
        tmdbId: film.tmdbId,
        imdbId: film.imdbId,
        title: film.title,
        originalTitle: film.originalTitle,
        year: film.year,
        language: film.language,
        genres: film.genres,
        director: film.director,
        basePrice: computeHypeBasePrice(film.popularity, film.voteCount, film.language),
        poster: `/posters/w342/${fileBase}`,
        backdrop: film.backdropPath ? `/backdrops/w780/${fileBase}` : null,
      });
      privateRatings[id] = omdbRating;
      privateRatings[id] = ratingVal;
    }

    // Remove orphaned images for films excluded by vote cutoff
    for (const [dir, keepSet] of [
      [POSTERS_W342_DIR, keepPosterFiles],
      [BACKDROPS_W780_DIR, keepBackdropFiles],
    ] as const) {
      const existing = await fs.readdir(dir);
      for (const file of existing) {
        if (!keepSet.has(file)) {
          await fs.unlink(path.join(dir, file));
        }
      }
    }

    await fs.writeFile(PUBLIC_MOVIES_PATH, JSON.stringify(publicMovies, null, 2), 'utf8');
    await fs.writeFile(PRIVATE_RATINGS_PATH, JSON.stringify(privateRatings, null, 2), 'utf8');

    console.log(`\nSaved ${publicMovies.length} films to public/movies.json`);
    console.log(`Saved ${Object.keys(privateRatings).length} ratings privately to netlify/functions/ratings.json`);
  }

  main();
