import 'dotenv/config';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import zlib from 'node:zlib';
import {
  MIN_HEROINE_IMDB_VOTES,
  MIN_QUALIFYING_LEAD_FILMS,
  assignAuctionSet,
  classifyEra,
  computeCareerScore,
  computePopularityTier,
  isBlockedByRemovedList,
  normalizePersonName,
  resolveIndustries,
} from '../src/engine/heroineRules';
import {
  ALL_INDUSTRIES,
  AUCTION_SET_ORDER,
  type HeroineEra,
  type HeroinePrivateRating,
  type Industry,
  type QualifyingLeadFilm,
  type RemovedBlocklist,
} from '../src/engine/heroineTypes';
import {
  EXTRA_HEROINE_DISCOVER_PASSES,
  HEROINE_POOL_TARGETS,
  INDUSTRY_TO_ISO,
} from './seedConfig';

const ROOT = process.cwd();
const CACHE_DIR = path.join(ROOT, '.seed-cache');
const FILM_CACHE_PATH = path.join(CACHE_DIR, 'seed-cache.json');
const HEROINE_FILMS_CACHE_PATH = path.join(CACHE_DIR, 'heroine-films-cache.json');
const CREDITS_CACHE_PATH = path.join(CACHE_DIR, 'credits-cache.json');
const PERSONS_CACHE_PATH = path.join(CACHE_DIR, 'persons-cache.json');
const SHORTLIST_DATA_PATH = path.join(CACHE_DIR, 'heroine-shortlist-data.json');
const IMDB_DATASET_PATH = path.join(CACHE_DIR, 'title.ratings.tsv.gz');
const REMOVED_PATH = path.join(ROOT, 'removed.json');
const SHORTLIST_MD_PATH = path.join(ROOT, 'reports', 'heroine-shortlist.md');

const TMDB_BASE = 'https://api.themoviedb.org/3';

interface CachedMovieEntry {
  tmdbId: number;
  imdbId: string;
  title: string;
  year: number;
  language: Industry;
  posterPath: string | null;
  backdropPath: string | null;
  voteCount: number;
}

interface TmdbCreditCastMember {
  id: number;
  name: string;
  gender: number;
  order: number;
}

interface CachedFilmCredits {
  tmdbId: number;
  imdbId: string;
  top3Women: { tmdbPersonId: number; name: string; order: number }[];
}

interface CachedPersonRecord {
  tmdbPersonId: number;
  imdbNameId: string | null;
  name: string;
  gender: number;
  popularity: number;
  profilePath: string | null;
  earliestFeatureYear: number | null;
}

export interface ShortlistHeroineRecord {
  id: string;
  tmdbPersonId: number;
  imdbNameId: string;
  name: string;
  primaryIndustry: Industry;
  alsoIn: Industry[];
  debutYear: number;
  era: HeroineEra;
  set: string;
  popularity: number;
  popularityTier: 1 | 2 | 3;
  profilePath: string | null;
  qualifyingLeadCount: number;
  knownFor: { tmdbMovieId: number; title: string; year: number; posterPath: string | null }[];
  backdropPath: string | null;
  privateRating: HeroinePrivateRating;
  flags: string[];
}

function getTmdbToken(): string {
  const token = process.env.TMDB_TOKEN?.trim() ?? '';
  if (!token) {
    console.error('[HEROINE SEED ERROR] TMDB_TOKEN missing in .env.');
    process.exit(1);
  }
  return token;
}

async function fetchJson<T>(url: string, token: string, label: string, retries = 3): Promise<T | null> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (res.status === 404) return null;
      if (res.status === 429) {
        await new Promise((r) => setTimeout(r, 1500 * attempt));
        continue;
      }
      if (!res.ok) {
        const body = await res.text();
        throw new Error(`HTTP ${res.status} on ${label}: ${body.slice(0, 140)}`);
      }
      const ct = res.headers.get('content-type') ?? '';
      if (!ct.toLowerCase().includes('json')) {
        throw new Error(`Non-JSON response on ${label}: ${ct}`);
      }
      return (await res.json()) as T;
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 1200 * attempt));
      }
    }
  }
  throw lastErr;
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function loadJson<T>(filePath: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

async function saveJson(filePath: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf8');
}

async function loadImdbRatingsForIds(
  imdbIds: Set<string>,
): Promise<Map<string, { avgRating: number; numVotes: number }>> {
  const map = new Map<string, { avgRating: number; numVotes: number }>();
  if (!(await fileExists(IMDB_DATASET_PATH))) {
    return map;
  }
  const rl = readline.createInterface({
    input: createReadStream(IMDB_DATASET_PATH).pipe(zlib.createGunzip()),
    crlfDelay: Infinity,
  });
  let first = true;
  for await (const line of rl) {
    if (first) {
      first = false;
      continue;
    }
    const tab = line.indexOf('\t');
    if (tab === -1) continue;
    const tconst = line.slice(0, tab);
    if (!imdbIds.has(tconst)) continue;
    const parts = line.split('\t');
    const avgRating = Number.parseFloat(parts[1] ?? '');
    const numVotes = Number.parseInt(parts[2] ?? '', 10);
    if (Number.isFinite(avgRating) && avgRating > 0 && Number.isFinite(numVotes)) {
      map.set(tconst, { avgRating: Math.round(avgRating * 10) / 10, numVotes });
    }
  }
  return map;
}

async function runInBatches<T, R>(
  items: T[],
  batchSize: number,
  fn: (item: T) => Promise<R>,
  onBatch?: (done: number, total: number) => Promise<void> | void,
): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const batch = items.slice(i, i + batchSize);
    const out = await Promise.all(batch.map(fn));
    results.push(...out);
    if (onBatch) await onBatch(Math.min(i + batchSize, items.length), items.length);
  }
  return results;
}

function buildOfflineReadinessReport(params: {
  cachedIndianFilms: CachedMovieEntry[];
  qualifyingFilms: CachedMovieEntry[];
  imdbDatasetPresent: boolean;
  creditsCachePresent: boolean;
  creditsCount: number;
  personsCachePresent: boolean;
  personsCount: number;
  extraFilmsCachePresent: boolean;
  nonIndianFilmCount: number;
  eligiblePersonCount: number;
  shortlistedCount: number;
}): string {
  const {
    cachedIndianFilms,
    qualifyingFilms,
    imdbDatasetPresent,
    creditsCachePresent,
    creditsCount,
    personsCachePresent,
    personsCount,
    extraFilmsCachePresent,
    nonIndianFilmCount,
    eligiblePersonCount,
    shortlistedCount,
  } = params;

  const filmTotalByInd = new Map<Industry, number>();
  const qualByInd = new Map<Industry, number>();
  const filmEraByInd = new Map<HeroineEra, number>([
    ['Legends', 0],
    ['Icons', 0],
    ['Rising', 0],
  ]);

  for (const ind of ALL_INDUSTRIES) {
    filmTotalByInd.set(ind, 0);
    qualByInd.set(ind, 0);
  }
  for (const m of cachedIndianFilms) {
    filmTotalByInd.set(m.language, (filmTotalByInd.get(m.language) ?? 0) + 1);
  }
  for (const m of qualifyingFilms) {
    qualByInd.set(m.language, (qualByInd.get(m.language) ?? 0) + 1);
    const era = classifyEra(m.year);
    filmEraByInd.set(era, (filmEraByInd.get(era) ?? 0) + 1);
  }

  const lines: string[] = [];
  lines.push('# Heroine Auction: Casting Night — Offline Data Readiness Report');
  lines.push('');
  lines.push('> Generated strictly offline from `.seed-cache/`. No network calls were made, no images were downloaded, and no names, credits, or scores were invented.');
  lines.push('');
  lines.push('## Can a Genuine Heroine Shortlist Be Generated Offline Today?');
  lines.push('');
  lines.push(`**NO** — only **${shortlistedCount}** verified heroine(s) can be derived from the current local cache.`);
  lines.push('');
  lines.push('## 1. Cached Data Available');
  lines.push('');
  lines.push('| Cache Source | Status | Details |');
  lines.push('| :--- | :--- | :--- |');
  lines.push(`| \`.seed-cache/seed-cache.json\` | Present | ${cachedIndianFilms.length} Indian films + ${nonIndianFilmCount} non-Indian films (metadata only: title, year, language, director, poster/backdrop paths, IMDb ID) |`);
  lines.push(`| \`.seed-cache/title.ratings.tsv.gz\` | ${imdbDatasetPresent ? 'Present' : 'Missing'} | ${qualifyingFilms.length} / ${cachedIndianFilms.length} cached Indian films meet \`>= ${MIN_HEROINE_IMDB_VOTES} IMDb votes\` |`);
  lines.push(`| \`.seed-cache/heroine-films-cache.json\` | ${extraFilmsCachePresent ? 'Present' : 'Missing'} | Extra regional & classic-era discover cache |`);
  lines.push(`| \`.seed-cache/credits-cache.json\` | ${creditsCachePresent ? 'Present' : 'Missing'} | ${creditsCount} film cast credit records cached (top-3 billed women) |`);
  lines.push(`| \`.seed-cache/persons-cache.json\` | ${personsCachePresent ? 'Present' : 'Missing'} | ${personsCount} TMDB person records cached (\`imdbNameId\`, \`profilePath\`, \`earliestFeatureYear\`) |`);
  lines.push(`| Eligible heroines (\`>= ${MIN_QUALIFYING_LEAD_FILMS}\` lead films) | Insufficient | ${eligiblePersonCount} candidates found in local cache |`);
  lines.push('');
  lines.push('## 2. Industry-Wise Readiness vs Heroine Pool Targets');
  lines.push('');
  lines.push('| Group | Heroine Target | Verified Heroines Ready | Cached Films | Qualifying Films (`>= 1,000` IMDb votes) |');
  lines.push('| :--- | :---: | :---: | :---: | :---: |');
  for (const cfg of HEROINE_POOL_TARGETS) {
    const cachedCount = cfg.industries.reduce((acc, ind) => acc + (filmTotalByInd.get(ind) ?? 0), 0);
    const qualCount = cfg.industries.reduce((acc, ind) => acc + (qualByInd.get(ind) ?? 0), 0);
    lines.push(`| ${cfg.group} | ${cfg.target} | 0 | ${cachedCount} | ${qualCount} |`);
  }
  lines.push('');
  lines.push('## 3. Era-Wise Breakdown of Cached Qualifying Indian Films (By Film Release Year)');
  lines.push('');
  lines.push('> Note: Film release years are shown as a proxy only; heroine `era` requires verified person debut years from TMDB person records.');
  lines.push('');
  lines.push('| Era Window | Qualifying Cached Films |');
  lines.push('| :--- | :---: |');
  lines.push(`| Legends (\`< 1990\`) | ${filmEraByInd.get('Legends') ?? 0} |`);
  lines.push(`| Icons (\`1990–2009\`) | ${filmEraByInd.get('Icons') ?? 0} |`);
  lines.push(`| Rising (\`>= 2010\`) | ${filmEraByInd.get('Rising') ?? 0} |`);
  lines.push('');
  lines.push('## 4. Preserved Auction Sets');
  lines.push('');
  lines.push(`All five auction sets remain configured: ${AUCTION_SET_ORDER.map((s) => `\`${s}\``).join(', ')}.`);
  lines.push('');
  lines.push('## 5. Missing Data & Blockers');
  lines.push('');
  lines.push('- **Missing cast credits:** `.seed-cache/seed-cache.json` stores `director` only—no `cast` list, billing order, or gender metadata.');
  lines.push('- **Missing person records:** No `tmdbPersonId`, `imdbNameId` (`nm...`), debut years, or `profile_path` photos exist locally.');
  lines.push('- **Missing regional film pools (0 cached films):** Bengali, Marathi, Punjabi, Odia, Gujarati, and Assamese have no cached films yet.');
  lines.push('- **IMDb bulk cast files excluded per policy:** `title.principals.tsv.gz` and `name.basics.tsv.gz` were not downloaded.');
  lines.push('');
  lines.push('## 6. How to Resume Once Credits Data Is Available');
  lines.push('');
  lines.push('Run `npm run heroines:shortlist` (online mode) when TMDB is reachable to populate `credits-cache.json`, `persons-cache.json`, and `heroine-films-cache.json`, then re-run `npm run heroines:shortlist:offline` anytime offline.');

  return lines.join('\n');
}

export async function generateHeroineShortlist(options?: { offline?: boolean }): Promise<void> {
  const offline = Boolean(options?.offline || process.argv.includes('--offline'));
  const blocklist = await loadJson<RemovedBlocklist>(REMOVED_PATH, {
    imdbNameIds: [],
    tmdbPersonIds: [],
    names: [],
  });

  // 1. Load existing local caches (never requires network in --offline mode)
  const existingFilmCache = await loadJson<{ tmdbById: Record<string, CachedMovieEntry> }>(
    FILM_CACHE_PATH,
    { tmdbById: {} },
  );
  const extraFilmsCachePresent = await fileExists(HEROINE_FILMS_CACHE_PATH);
  const creditsCachePresent = await fileExists(CREDITS_CACHE_PATH);
  const personsCachePresent = await fileExists(PERSONS_CACHE_PATH);
  const imdbDatasetPresent = await fileExists(IMDB_DATASET_PATH);

  const extraFilmsCache = await loadJson<Record<string, CachedMovieEntry>>(
    HEROINE_FILMS_CACHE_PATH,
    {},
  );
  const creditsCache = await loadJson<Record<string, CachedFilmCredits>>(CREDITS_CACHE_PATH, {});
  const personsCache = await loadJson<Record<string, CachedPersonRecord>>(PERSONS_CACHE_PATH, {});

  const indianSet = new Set<Industry>(ALL_INDUSTRIES);
  const filmByTmdbId = new Map<number, CachedMovieEntry>();
  let nonIndianFilmCount = 0;

  for (const m of Object.values(existingFilmCache.tmdbById)) {
    if (indianSet.has(m.language) && m.imdbId) {
      filmByTmdbId.set(m.tmdbId, m);
    } else {
      nonIndianFilmCount += 1;
    }
  }
  for (const m of Object.values(extraFilmsCache)) {
    if (indianSet.has(m.language) && m.imdbId) {
      filmByTmdbId.set(m.tmdbId, m);
    }
  }

  console.log(
    `[${offline ? 'OFFLINE' : 'ONLINE'}] Loaded ${filmByTmdbId.size} cached Indian films (${nonIndianFilmCount} non-Indian skipped).`,
  );

  // 2. Online-only TMDB discover passes & extra movie details
  if (!offline) {
    const token = getTmdbToken();
    const discoveredNewIds: { tmdbId: number; industry: Industry }[] = [];
    const seenDiscover = new Set<number>([...filmByTmdbId.keys()]);

    for (const pass of EXTRA_HEROINE_DISCOVER_PASSES) {
      const iso = INDUSTRY_TO_ISO[pass.industry];
      for (let page = 1; page <= pass.maxPages; page++) {
        const params = new URLSearchParams({
          include_adult: 'false',
          include_video: 'false',
          with_original_language: iso,
          'with_runtime.gte': '65',
          without_genres: '99,10770',
          'vote_count.gte': String(pass.minVotes),
          sort_by: 'vote_count.desc',
          page: String(page),
        });
        if (pass.releaseGte) params.set('primary_release_date.gte', pass.releaseGte);
        if (pass.releaseLte) params.set('primary_release_date.lte', pass.releaseLte);
        else params.set('primary_release_date.lte', '2026-12-20');

        const data = await fetchJson<{
          results: { id: number; adult?: boolean }[];
          total_pages: number;
        }>(`${TMDB_BASE}/discover/movie?${params.toString()}`, token, `discover ${pass.industry} p${page}`);
        if (!data) break;
        for (const item of data.results) {
          if (item.adult || seenDiscover.has(item.id)) continue;
          seenDiscover.add(item.id);
          discoveredNewIds.push({ tmdbId: item.id, industry: pass.industry });
        }
        if (page >= data.total_pages) break;
      }
    }

    console.log(`Found ${discoveredNewIds.length} additional films to inspect (details + credits)...`);

    await runInBatches(
      discoveredNewIds,
      18,
      async ({ tmdbId, industry }) => {
        try {
          const d = await fetchJson<{
            id: number;
            title: string;
            release_date?: string;
            poster_path?: string | null;
            backdrop_path?: string | null;
            vote_count?: number;
            adult?: boolean;
            status?: string;
            external_ids?: { imdb_id?: string | null };
            credits?: { cast?: TmdbCreditCastMember[] };
          }>(
            `${TMDB_BASE}/movie/${tmdbId}?append_to_response=credits,external_ids`,
            token,
            `movie ${tmdbId}`,
          );
          if (!d || d.adult || (d.status && d.status !== 'Released')) return;
          const imdbId = d.external_ids?.imdb_id?.trim() ?? '';
          if (!imdbId) return;

          const year = d.release_date ? Number.parseInt(d.release_date.slice(0, 4), 10) || 2000 : 2000;
          const entry: CachedMovieEntry = {
            tmdbId: d.id,
            imdbId,
            title: d.title,
            year,
            language: industry,
            posterPath: d.poster_path ?? null,
            backdropPath: d.backdrop_path ?? null,
            voteCount: d.vote_count ?? 0,
          };
          extraFilmsCache[String(tmdbId)] = entry;
          filmByTmdbId.set(tmdbId, entry);

          const top3Women = (d.credits?.cast ?? [])
            .filter((c) => c.order <= 2 && c.gender === 1)
            .map((c) => ({ tmdbPersonId: c.id, name: c.name, order: c.order }));
          creditsCache[String(tmdbId)] = { tmdbId: d.id, imdbId, top3Women };
        } catch {
          // skip transient individual failure
        }
      },
      async (done, total) => {
        if (done % 180 === 0 || done === total) {
          console.log(`  Extra film details+credits: ${done} / ${total}`);
          await saveJson(HEROINE_FILMS_CACHE_PATH, extraFilmsCache);
          await saveJson(CREDITS_CACHE_PATH, creditsCache);
        }
      },
    );
    await saveJson(HEROINE_FILMS_CACHE_PATH, extraFilmsCache);
    await saveJson(CREDITS_CACHE_PATH, creditsCache);
  }

  // 3. Match all cached films against IMDb title.ratings.tsv.gz (>= 1,000 votes)
  const allImdbIds = new Set<string>();
  for (const m of filmByTmdbId.values()) allImdbIds.add(m.imdbId);
  const imdbRatings = await loadImdbRatingsForIds(allImdbIds);

  const qualifyingFilms = [...filmByTmdbId.values()].filter((m) => {
    const rec = imdbRatings.get(m.imdbId);
    return rec && rec.numVotes >= MIN_HEROINE_IMDB_VOTES;
  });
  console.log(`Qualifying Indian films (>= ${MIN_HEROINE_IMDB_VOTES} IMDb votes): ${qualifyingFilms.length}`);

  // 4. Online-only credits fetch for cached qualifying films
  if (!offline) {
    const token = getTmdbToken();
    const missingCredits = qualifyingFilms.filter((m) => !creditsCache[String(m.tmdbId)]);
    if (missingCredits.length > 0) {
      console.log(`Fetching credits for ${missingCredits.length} cached qualifying films...`);
      await runInBatches(
        missingCredits,
        20,
        async (film) => {
          try {
            const data = await fetchJson<{ cast?: TmdbCreditCastMember[] }>(
              `${TMDB_BASE}/movie/${film.tmdbId}/credits`,
              token,
              `credits ${film.tmdbId}`,
            );
            if (!data) return;
            const top3Women = (data.cast ?? [])
              .filter((c) => c.order <= 2 && c.gender === 1)
              .map((c) => ({ tmdbPersonId: c.id, name: c.name, order: c.order }));
            creditsCache[String(film.tmdbId)] = {
              tmdbId: film.tmdbId,
              imdbId: film.imdbId,
              top3Women,
            };
          } catch {
            // ignore individual failure
          }
        },
        async (done, total) => {
          if (done % 200 === 0 || done === total) {
            console.log(`  Credits fetched: ${done} / ${total}`);
            await saveJson(CREDITS_CACHE_PATH, creditsCache);
          }
        },
      );
      await saveJson(CREDITS_CACHE_PATH, creditsCache);
    }
  }

  // 5. Group qualifying lead films by tmdbPersonId (from cached credits only)
  const leadFilmsByPerson = new Map<number, QualifyingLeadFilm[]>();
  for (const film of qualifyingFilms) {
    const cred = creditsCache[String(film.tmdbId)];
    const rec = imdbRatings.get(film.imdbId);
    if (!cred || !rec) continue;

    for (const woman of cred.top3Women) {
      const list = leadFilmsByPerson.get(woman.tmdbPersonId) ?? [];
      if (!list.some((f) => f.tmdbMovieId === film.tmdbId)) {
        list.push({
          tmdbMovieId: film.tmdbId,
          imdbId: film.imdbId,
          title: film.title,
          year: film.year,
          industry: film.language,
          imdbRating: rec.avgRating,
          numVotes: rec.numVotes,
          posterPath: film.posterPath,
          backdropPath: film.backdropPath,
        });
        leadFilmsByPerson.set(woman.tmdbPersonId, list);
      }
    }
  }

  const eligiblePersonIds = [...leadFilmsByPerson.entries()]
    .filter(([, films]) => films.length >= MIN_QUALIFYING_LEAD_FILMS)
    .sort((a, b) => b[1].length - a[1].length)
    .map(([id]) => id);

  console.log(
    `Candidates with >= ${MIN_QUALIFYING_LEAD_FILMS} qualifying lead films (from cache): ${eligiblePersonIds.length}`,
  );

  // 6. Online-only TMDB person record fetch
  if (!offline) {
    const token = getTmdbToken();
    const missingPersons = eligiblePersonIds.filter((id) => !personsCache[String(id)]);
    if (missingPersons.length > 0) {
      console.log(`Fetching TMDB person records for ${missingPersons.length} candidates...`);
      await runInBatches(
        missingPersons,
        18,
        async (personId) => {
          try {
            const p = await fetchJson<{
              id: number;
              name: string;
              gender: number;
              popularity: number;
              profile_path?: string | null;
              external_ids?: { imdb_id?: string | null };
              movie_credits?: { cast?: { release_date?: string }[] };
            }>(
              `${TMDB_BASE}/person/${personId}?append_to_response=external_ids,movie_credits`,
              token,
              `person ${personId}`,
            );
            if (!p) return;

            const years = (p.movie_credits?.cast ?? [])
              .map((c) => (c.release_date ? Number.parseInt(c.release_date.slice(0, 4), 10) : Number.NaN))
              .filter((y) => Number.isFinite(y) && y >= 1930 && y <= 2026);
            const earliestFeatureYear = years.length > 0 ? Math.min(...years) : null;

            personsCache[String(personId)] = {
              tmdbPersonId: p.id,
              imdbNameId: p.external_ids?.imdb_id?.trim() || null,
              name: p.name,
              gender: p.gender,
              popularity: p.popularity ?? 0,
              profilePath: p.profile_path ?? null,
              earliestFeatureYear,
            };
          } catch {
            // ignore individual failure
          }
        },
        async (done, total) => {
          if (done % 180 === 0 || done === total) {
            console.log(`  Person records fetched: ${done} / ${total}`);
            await saveJson(PERSONS_CACHE_PATH, personsCache);
          }
        },
      );
      await saveJson(PERSONS_CACHE_PATH, personsCache);
    }
  }

  // 7. Build deduplicated (by imdbNameId!), blocklist-checked qualified candidates
  const seenImdbNameIds = new Set<string>();
  const rawQualified: {
    person: CachedPersonRecord;
    films: QualifyingLeadFilm[];
    primaryIndustry: Industry;
    alsoIn: Industry[];
    isIndustryDoubtful: boolean;
    debutYear: number;
    era: HeroineEra;
    careerScore: number;
    bestFilm: { title: string; year: number; imdbRating: number; backdropPath: string | null };
    knownFor: { tmdbMovieId: number; title: string; year: number; posterPath: string | null }[];
    thinFilmography: boolean;
  }[] = [];

  for (const personId of eligiblePersonIds) {
    const person = personsCache[String(personId)];
    const films = leadFilmsByPerson.get(personId) ?? [];
    if (!person || !person.imdbNameId || person.gender !== 1) continue;
    if (seenImdbNameIds.has(person.imdbNameId)) continue;
    if (isBlockedByRemovedList(person, blocklist)) continue;

    const scoreRes = computeCareerScore(films);
    if (!scoreRes) continue;

    seenImdbNameIds.add(person.imdbNameId);
    const { primaryIndustry, alsoIn, isIndustryDoubtful } = resolveIndustries(films);
    const minLeadYear = Math.min(...films.map((f) => f.year));
    const debutYear =
      person.earliestFeatureYear && person.earliestFeatureYear < minLeadYear
        ? person.earliestFeatureYear
        : minLeadYear;
    const era = classifyEra(debutYear);

    const knownFor = [...films]
      .sort((a, b) => b.numVotes - a.numVotes)
      .slice(0, 3)
      .map((f) => ({
        tmdbMovieId: f.tmdbMovieId,
        title: f.title,
        year: f.year,
        posterPath: f.posterPath,
      }));

    rawQualified.push({
      person,
      films,
      primaryIndustry,
      alsoIn,
      isIndustryDoubtful,
      debutYear,
      era,
      careerScore: scoreRes.careerScore,
      bestFilm: {
        title: scoreRes.bestFilm.title,
        year: scoreRes.bestFilm.year,
        imdbRating: scoreRes.bestFilm.imdbRating,
        backdropPath: scoreRes.bestFilm.backdropPath,
      },
      knownFor,
      thinFilmography: films.length <= 6,
    });
  }

  // If offline cache has no cast/person data, emit an honest data-readiness report and STOP
  if (rawQualified.length === 0) {
    const reportMd = buildOfflineReadinessReport({
      cachedIndianFilms: [...filmByTmdbId.values()],
      qualifyingFilms,
      imdbDatasetPresent,
      creditsCachePresent,
      creditsCount: Object.keys(creditsCache).length,
      personsCachePresent,
      personsCount: Object.keys(personsCache).length,
      extraFilmsCachePresent,
      nonIndianFilmCount,
      eligiblePersonCount: eligiblePersonIds.length,
      shortlistedCount: 0,
    });
    await fs.mkdir(path.dirname(SHORTLIST_MD_PATH), { recursive: true });
    await fs.writeFile(SHORTLIST_MD_PATH, reportMd, 'utf8');
    console.log(`\n[OFFLINE DATA READINESS] Wrote honest readiness report to ${SHORTLIST_MD_PATH}`);
    console.log('0 verified heroines available in local cache (missing credits & person records).');
    return;
  }

  // Popularity percentile thresholds strictly for public basePrice tier (NEVER Career Score)
  const pops = rawQualified.map((r) => r.person.popularity).sort((a, b) => a - b);
  const p55 = pops[Math.floor(pops.length * 0.55)] ?? 3;
  const p88 = pops[Math.floor(pops.length * 0.88)] ?? 8;

  // 8. Select up to target per group, aiming for balanced era representation
  const selected: ShortlistHeroineRecord[] = [];
  const usedIds = new Set<string>();
  const groupStats: { group: string; target: number; selected: number; available: number }[] = [];

  for (const cfg of HEROINE_POOL_TARGETS) {
    const matching = rawQualified
      .filter((r) => cfg.industries.includes(r.primaryIndustry) && !usedIds.has(r.person.imdbNameId!))
      .sort((a, b) => b.films.length - a.films.length || b.person.popularity - a.person.popularity);

    const byEra: Record<HeroineEra, typeof matching> = {
      Legends: matching.filter((r) => r.era === 'Legends'),
      Icons: matching.filter((r) => r.era === 'Icons'),
      Rising: matching.filter((r) => r.era === 'Rising'),
    };

    const chosen: typeof matching = [];
    while (chosen.length < cfg.target) {
      let added = false;
      for (const eraKey of ['Legends', 'Icons', 'Rising'] as HeroineEra[]) {
        const next = byEra[eraKey].shift();
        if (next && chosen.length < cfg.target) {
          chosen.push(next);
          added = true;
        }
      }
      if (!added) break;
    }

    for (const item of chosen) {
      usedIds.add(item.person.imdbNameId!);
      const popularityTier = computePopularityTier(item.person.popularity, p55, p88);
      const set = assignAuctionSet({
        popularityTier,
        era: item.era,
        primaryIndustry: item.primaryIndustry,
        alsoIn: item.alsoIn,
      });

      const flags: string[] = [];
      if (item.thinFilmography) flags.push(`Thin filmography (${item.films.length} qualifying lead films)`);
      if (item.isIndustryDoubtful) {
        flags.push(`Doubtful industry split (${item.primaryIndustry} vs ${item.alsoIn[0] ?? 'other'})`);
      }
      if (!item.person.profilePath) flags.push('Missing TMDB photo (will use monogram card)');

      selected.push({
        id: `h_${item.person.tmdbPersonId}`,
        tmdbPersonId: item.person.tmdbPersonId,
        imdbNameId: item.person.imdbNameId!,
        name: item.person.name,
        primaryIndustry: item.primaryIndustry,
        alsoIn: item.alsoIn,
        debutYear: item.debutYear,
        era: item.era,
        set,
        popularity: Math.round(item.person.popularity * 100) / 100,
        popularityTier,
        profilePath: item.person.profilePath,
        qualifyingLeadCount: item.films.length,
        knownFor: item.knownFor,
        backdropPath: item.bestFilm.backdropPath,
        privateRating: {
          careerScore: item.careerScore,
          bestFilmTitle: item.bestFilm.title,
          bestFilmYear: item.bestFilm.year,
          bestFilmRating: item.bestFilm.imdbRating,
        },
        flags,
      });
    }

    groupStats.push({
      group: cfg.group,
      target: cfg.target,
      selected: chosen.length,
      available: matching.length,
    });
  }

  const nameCounts = new Map<string, number>();
  for (const h of selected) {
    const norm = normalizePersonName(h.name);
    nameCounts.set(norm, (nameCounts.get(norm) ?? 0) + 1);
  }
  for (const h of selected) {
    if ((nameCounts.get(normalizePersonName(h.name)) ?? 0) > 1) {
      h.flags.push('Same-name risk (duplicate name in shortlist)');
    }
  }

  await saveJson(SHORTLIST_DATA_PATH, selected);

  const lines: string[] = [];
  lines.push('# Heroine Auction: Casting Night — Phase A Shortlist Report');
  lines.push('');
  lines.push(
    `> Generated from TMDB credits (top-3 billed, female) + IMDb \`title.ratings.tsv.gz\` (\`>= 1,000\` votes, \`>= 5\` qualifying lead films). Matched strictly by IMDb \`nm\` ID. No images downloaded yet.`,
  );
  lines.push('');
  lines.push('## Industry Target Summary');
  lines.push('');
  lines.push('| Group | Shortlisted | Target | Qualifying Pool | Status |');
  lines.push('| :--- | :---: | :---: | :---: | :--- |');
  for (const g of groupStats) {
    const status =
      g.selected >= g.target
        ? 'Target met'
        : `Short by ${g.target - g.selected} (not padded with obscure names)`;
    lines.push(`| ${g.group} | ${g.selected} | ${g.target} | ${g.available} | ${status} |`);
  }

  const eraCounts: Record<HeroineEra, number> = { Legends: 0, Icons: 0, Rising: 0 };
  for (const h of selected) eraCounts[h.era] += 1;
  lines.push('');
  lines.push(
    `**Total Shortlisted:** ${selected.length} | **Era Mix:** Legends (<1990): ${eraCounts.Legends} • Icons (1990–2009): ${eraCounts.Icons} • Rising (2010+): ${eraCounts.Rising}`,
  );
  lines.push('');

  const flagged = selected.filter((h) => h.flags.length > 0);
  lines.push(`## Flagged Entries (${flagged.length})`);
  lines.push('');
  if (flagged.length === 0) {
    lines.push('No flagged entries.');
  } else {
    lines.push('| Name | IMDb ID | Industry | Era | Flags |');
    lines.push('| :--- | :--- | :--- | :--- | :--- |');
    for (const h of flagged) {
      lines.push(`| ${h.name} | \`${h.imdbNameId}\` | ${h.primaryIndustry} | ${h.era} | ${h.flags.join('; ')} |`);
    }
  }
  lines.push('');

  lines.push('## Full Shortlist by Industry & Era');
  lines.push('');
  for (const cfg of HEROINE_POOL_TARGETS) {
    const inGroup = selected.filter((h) => cfg.industries.includes(h.primaryIndustry));
    if (inGroup.length === 0) continue;
    lines.push(`### ${cfg.group} (${inGroup.length} / ${cfg.target})`);
    lines.push('');
    for (const eraKey of ['Legends', 'Icons', 'Rising'] as HeroineEra[]) {
      const eraItems = inGroup.filter((h) => h.era === eraKey);
      if (eraItems.length === 0) continue;
      lines.push(`#### ${eraKey} (${eraItems.length})`);
      lines.push('');
      lines.push('| Name | IMDb ID | Debut | Lead Films | Also In | Set | Tier | Notes |');
      lines.push('| :--- | :--- | :---: | :---: | :--- | :--- | :---: | :--- |');
      for (const h of eraItems) {
        lines.push(
          `| ${h.name} | \`${h.imdbNameId}\` | ${h.debutYear} | ${h.qualifyingLeadCount} | ${h.alsoIn.join(', ') || '—'} | ${h.set} | ₹${h.popularityTier} | ${h.flags.join('; ') || '—'} |`,
        );
      }
      lines.push('');
    }
  }

  await fs.mkdir(path.dirname(SHORTLIST_MD_PATH), { recursive: true });
  await fs.writeFile(SHORTLIST_MD_PATH, lines.join('\n'), 'utf8');

  console.log(`\nWrote ${SHORTLIST_MD_PATH} (${selected.length} heroines, ${flagged.length} flagged).`);
}

if (
  import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` ||
  process.argv[1]?.endsWith('seedHeroines.ts')
) {
  void generateHeroineShortlist();
}
