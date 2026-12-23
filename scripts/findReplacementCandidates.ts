type AuctionSet = 'Marquee Icons' | 'Legends' | 'South Stars' | 'Pan-India Stars' | 'Rising Stars';
import 'dotenv/config';
import { execFile } from 'node:child_process';
import dns from 'node:dns';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { Agent, fetch as undiciFetch } from 'undici';
import {
  MIN_HEROINE_IMDB_VOTES,
  MIN_QUALIFYING_LEAD_FILMS,
  assignAuctionSet,
  classifyEra,
  computeCareerScore,
  computePopularityTier,
  isBlockedByRemovedList,
  normalizePersonName,
} from '../src/engine/heroineRules';
import {
  ALL_INDUSTRIES,
  AUCTION_SET_ORDER,
  
  type HeroinePublic,
  type Industry,
  type QualifyingLeadFilm,
  type RemovedBlocklist,
} from '../src/engine/heroineTypes';
import { HEROINE_POOL_TARGETS, INDUSTRY_TO_ISO } from './seedConfig';

const execFileAsync = promisify(execFile);

const ROOT = process.cwd();
const CACHE_DIR = path.join(ROOT, '.seed-cache');
const FILM_CACHE_PATH = path.join(CACHE_DIR, 'seed-cache.json');
const CREDITS_CACHE_PATH = path.join(CACHE_DIR, 'credits-cache.json');
const PERSONS_CACHE_PATH = path.join(CACHE_DIR, 'persons-cache.json');
const PERSON_CREDITS_CACHE_PATH = path.join(CACHE_DIR, 'heroine-person-credits-cache.json');
const MOVIE_EXTERNAL_IDS_CACHE_PATH = path.join(CACHE_DIR, 'movie-external-ids-cache.json');
const SEARCH_CACHE_PATH = path.join(CACHE_DIR, 'person-search-cache.json');
const IMDB_RATINGS_PATH = path.join(CACHE_DIR, 'title.ratings.tsv.gz');
const REMOVED_PATH = path.join(ROOT, 'removed.json');
const PUBLIC_HEROINES_PATH = path.join(ROOT, 'public', 'heroines.json');
const PRIVATE_HEROINE_RATINGS_PATH = path.join(ROOT, 'netlify', 'functions', 'heroine-ratings.json');

const PRIVATE_CANDIDATES_MD = path.join(CACHE_DIR, 'heroine-replacement-candidates.md');
const PRIVATE_CANDIDATES_JSON = path.join(CACHE_DIR, 'heroine-replacement-candidates.json');
const PUBLIC_SUMMARY_MD = path.join(ROOT, 'reports', 'heroine-replacement-summary.md');

const TMDB_BASE = 'https://api.themoviedb.org/3';
const TMDB_API_HOST = 'api.themoviedb.org';

const ISO_TO_INDUSTRY: Record<string, Industry> = Object.fromEntries(
  Object.entries(INDUSTRY_TO_ISO).map(([ind, iso]) => [iso, ind as Industry]),
) as Record<string, Industry>;

const INDIAN_ISO_SET = new Set<string>(Object.values(INDUSTRY_TO_ISO));

// Explicit exclusions requested by manual review
const EXCLUDED_TMDB_IDS = new Set<number>([
  80385, // Rachel Shelley — primarily UK/Western filmography (1 Indian film)
  2037360, // Quazi Nawshaba Ahmed — Bangladeshi cinema
]);

// Search names specifically targeting our remaining regional shortages;
// every candidate is independently verified by TMDB person details, order<=3 credits,
// Indian-cinema share, and IMDb >=1,000-vote dataset before acceptance.
const REGIONAL_SEARCH_QUERIES: string[] = [
  // Kannada
  'Ramya', 'Divya Spandana', 'Rakshita', 'Malashri', 'Sudharani', 'Shruti',
  'Aindrita Ray', 'Ragini Dwivedi', 'Radhika Kumaraswamy', 'Ashika Ranganath',
  'Sruthi Hariharan', 'Shraddha Srinath', 'Manvita Kamath', 'Kriti Kharbanda',
  'Meghana Raj', 'Harshika Poonacha', 'Aditi Prabhudeva', 'Rukmini Vasanth',
  'Rachita Ram', 'Nishvika Naidu', 'Pranitha Subhash', 'Sanjjanaa Galrani',
  'Amulya', 'Deepa Sannidhi', 'Lakshmi', 'Bharathi Vishnuvardhan', 'Aarathi',
  'Sangeetha Bhat', 'Shubha Poonja', 'Nidhi Subbaiah', 'Chaithra J Achar',
  // Tamil
  'Sneha', 'Laila', 'Simran', 'Kushboo Sundar', 'Meena', 'Roja', 'Sanghavi',
  'Rambha', 'Devayani', 'Revathi', 'Suhasini Maniratnam', 'Radhika Sarathkumar',
  'Nadhiya', 'Bhanupriya', 'Shobana', 'Gautami', 'Kausalya', 'Gopika',
  'Bhavana', 'Vedhika', 'Oviya', 'Sai Dhanshika', 'Janani', 'Remya Nambeesan',
  'Iniya', 'Varalaxmi Sarathkumar', 'Raiza Wilson', 'Gayathrie Shankar',
  'Sunainaa', 'Mahima Nambiar', 'Nikki Galrani', 'Catherine Tresa', 'Dushara Vijayan',
  'Shamna Kasim', 'Sangeetha', 'Sridevi', 'Heera Rajagopal', 'Kanakalatha',
  // Telugu
  'Soundarya', 'Ramya Krishnan', 'Aamani', 'Jaya Prada', 'Jayasudha', 'Jamuna',
  'Anjali', 'Swathi Reddy', "Genelia D'Souza", "Ileana D'Cruz", 'Charmme Kaur',
  'Shriya Saran', 'Hansika Motwani', 'Tapsee Pannu', 'Raashii Khanna',
  'Lavanya Tripathi', 'Ritu Varma', 'Hebah Patel', 'Payal Rajput', 'Nidhhi Agerwal',
  'Nabha Natesh', 'Krithi Shetty', 'Faria Abdullah', 'Meenakshi Chaudhary',
  'Priyanka Mohan', 'Sneha Ullal', 'Sonal Chauhan', 'Eesha Rebba',
  // Malayalam
  'Navya Nair', 'Meera Jasmine', 'Samvrutha Sunil', 'Lena', 'Mamta Mohandas',
  'Shweta Menon', 'Rima Kallingal', 'Ann Augustine', 'Miya George', 'Nimisha Sajayan',
  'Rajisha Vijayan', 'Darshana Rajendran', 'Grace Antony', 'Anaswara Rajan',
  'Mamitha Baiju', 'Nikhila Vimal',
  // Marathi
  'Sonali Kulkarni', 'Sai Tamhankar', 'Amruta Subhash', 'Sonalee Kulkarni',
  'Spruha Joshi', 'Priya Bapat', 'Prajakta Mali', 'Tejaswini Pandit',
  'Mithila Palkar', 'Amruta Khanvilkar', 'Vaidehi Parashurami', 'Pooja Sawant',
  'Mrinal Kulkarni', 'Ashwini Bhave', 'Renuka Shahane', 'Supriya Pilgaonkar',
  'Prarthana Behere', 'Urmila Kothare', 'Mukta Barve', 'Neha Joshi',
  // Bengali
  'Aparna Sen', 'Suchitra Sen', 'Sharmila Tagore', 'Moushumi Chatterjee',
  'Rakhee Gulzar', 'Rituparna Sengupta', 'Koel Mallick', 'Subhashree Ganguly',
  'Mimi Chakraborty', 'Nusrat Jahan', 'Srabanti Chatterjee', 'Swastika Mukherjee',
  'Raima Sen', 'Moon Moon Sen', 'Paoli Dam', 'Rukmini Maitra', 'Sohini Sarkar',
  'Tanushree Chakraborty', 'Ishaa Saha', 'Arpita Chatterjee', 'Debashree Roy',
  // Gujarati / Odia / Assamese
  'Manasi Parekh', 'Deeksha Joshi', 'Shraddha Dangar', 'Esha Kansara',
  'Janki Bodiwala', 'Monal Gajjar', 'Seema Biswas', 'Nandita Das',
  'Zerifa Wahid', 'Archita Sahu', 'Barsha Priyadarshini', 'Anu Choudhury',
];

const DNS_TTL_MS = 5 * 60 * 1000;
let dnsCache: { ips: string[]; expiresAt: number } | null = null;

async function resolveViaServer(server: string, hostname: string): Promise<string[]> {
  try {
    const resolver = new dns.promises.Resolver();
    resolver.setServers([server]);
    const ips = await resolver.resolve4(hostname);
    if (ips.length > 0) return ips;
  } catch {
    // Fallback to OS resolver
  }
  if (process.platform === 'win32') {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `Resolve-DnsName -Name '${hostname.replace(/'/g, '')}' -Server '${server}' -Type A -ErrorAction Stop | Where-Object { $_.IPAddress } | ForEach-Object { $_.IPAddress }`,
      ],
      { timeout: 10_000 },
    );
    return stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((ip) => /^\d{1,3}(\.\d{1,3}){3}$/.test(ip));
  }
  return [];
}

async function resolveTmdbIpv4(hostname: string): Promise<string[]> {
  const now = Date.now();
  if (dnsCache && dnsCache.expiresAt > now && dnsCache.ips.length > 0) return dnsCache.ips;
  let ips: string[] = [];
  try {
    ips = await resolveViaServer('1.1.1.1', hostname);
  } catch {
    // fallback below
  }
  if (ips.length === 0) ips = await resolveViaServer('8.8.8.8', hostname);
  dnsCache = { ips, expiresAt: now + DNS_TTL_MS };
  return ips;
}

const tmdbDispatcher = new Agent({
  connect: {
    lookup: (hostname, options, callback) => {
      if (hostname !== TMDB_API_HOST) {
        dns.lookup(hostname, options, callback);
        return;
      }
      resolveTmdbIpv4(hostname)
        .then((ips) => {
          if (options.all) callback(null, ips.map((address) => ({ address, family: 4 })));
          else callback(null, ips[0], 4);
        })
        .catch((err: unknown) =>
          callback(err instanceof Error ? err : new Error(String(err)), '', 4),
        );
    },
  },
});

function getTmdbTokenOrFail(): string {
  const token = process.env.TMDB_TOKEN?.trim() ?? '';
  if (!token) throw new Error('TMDB_TOKEN missing in .env.');
  return token;
}

async function fetchJson<T>(url: string, token: string, label: string, retries = 4): Promise<T | null> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await undiciFetch(url, {
        dispatcher: tmdbDispatcher,
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (res.status === 404) return null;
      if (res.status === 429 || res.status >= 500) {
        await new Promise((r) => setTimeout(r, 800 * Math.pow(2, attempt - 1)));
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status} on ${label}`);
      const ct = res.headers.get('content-type') ?? '';
      if (!ct.toLowerCase().includes('json')) throw new Error(`Non-JSON response on ${label}: ${ct}`);
      return (await res.json()) as T;
    } catch (err) {
      lastErr = err;
      if (attempt < retries) await new Promise((r) => setTimeout(r, 800 * Math.pow(2, attempt - 1)));
    }
  }
  throw lastErr;
}

async function loadJson<T>(filePath: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fsp.readFile(filePath, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

async function saveJson(filePath: string, data: unknown): Promise<void> {
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  await fsp.writeFile(filePath, JSON.stringify(data, null, 2), 'utf8');
}

interface TmdbPersonCastCredit {
  id: number;
  title?: string;
  original_title?: string;
  release_date?: string;
  original_language?: string;
  genre_ids?: number[];
  adult?: boolean;
  character?: string;
  order?: number;
  vote_count?: number;
  backdrop_path?: string | null;
  poster_path?: string | null;
}

interface CachedPersonProfile {
  tmdbPersonId: number;
  imdbNameId: string | null;
  name: string;
  gender: number;
  popularity: number;
  profilePath: string | null;
  debutYear: number | null;
  placeOfBirth?: string | null;
  industryCounts: Partial<Record<Industry, number>>;
}

interface CachedPersonCreditsEntry {
  tmdbPersonId: number;
  fetchedAt: number;
  cast: TmdbPersonCastCredit[];
}

function isActingFeatureCredit(credit: TmdbPersonCastCredit): boolean {
  if (!credit || !credit.id || credit.adult) return false;
  if (credit.genre_ids?.includes(99)) return false; // Exclude documentaries
  if (!credit.release_date || credit.release_date.length < 4) return false;
  const year = Number.parseInt(credit.release_date.slice(0, 4), 10);
  if (!Number.isFinite(year) || year < 1930 || year > 2026) return false;
  const ch = (credit.character ?? '').trim().toLowerCase();
  if (ch && /\b(self|archive footage|uncredited|host|anchor|narrator|guest)\b/.test(ch)) return false;
  return true;
}

async function streamImdbRatingsForIds(
  wanted: Set<string>,
): Promise<Map<string, { averageRating: number; numVotes: number }>> {
  const map = new Map<string, { averageRating: number; numVotes: number }>();
  if (wanted.size === 0 || !fs.existsSync(IMDB_RATINGS_PATH)) return map;
  const stream = fs.createReadStream(IMDB_RATINGS_PATH).pipe(zlib.createGunzip());
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let header = true;
  for await (const line of rl) {
    if (header) {
      header = false;
      continue;
    }
    const t1 = line.indexOf('\t');
    if (t1 === -1) continue;
    const tconst = line.slice(0, t1);
    if (!wanted.has(tconst)) continue;
    const t2 = line.indexOf('\t', t1 + 1);
    if (t2 === -1) continue;
    const rating = Number.parseFloat(line.slice(t1 + 1, t2));
    const votes = Number.parseInt(line.slice(t2 + 1), 10);
    if (Number.isFinite(rating) && rating > 0 && Number.isFinite(votes) && votes > 0) {
      map.set(tconst, { averageRating: rating, numVotes: votes });
    }
  }
  return map;
}

async function runPool<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
  onCheckpoint?: (done: number, total: number) => Promise<void>,
): Promise<void> {
  let cursor = 0;
  let done = 0;
  async function next() {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx]);
      done += 1;
      if (onCheckpoint && (done % 50 === 0 || done === items.length)) {
        await onCheckpoint(done, items.length);
      }
      await new Promise((r) => setTimeout(r, 35));
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, () => next()));
}

async function main(): Promise<void> {
  const token = getTmdbTokenOrFail();
  const heroines = await loadJson<HeroinePublic[]>(PUBLIC_HEROINES_PATH, []);
  const verifiedRatings = await loadJson<Record<string, unknown>>(PRIVATE_HEROINE_RATINGS_PATH, {});
  const blocklist = await loadJson<RemovedBlocklist>(REMOVED_PATH, {
    imdbNameIds: [],
    tmdbPersonIds: [],
    names: [],
  });

  const seedCache = await loadJson<{ tmdbById?: Record<string, { imdbId?: string }> }>(
    FILM_CACHE_PATH,
    {},
  );
  const creditsCache = await loadJson<
    Record<string, { tmdbId: number; imdbId?: string; top3Women?: { tmdbPersonId: number; name: string }[] }>
  >(CREDITS_CACHE_PATH, {});
  const personsCache = await loadJson<Record<string, CachedPersonProfile>>(PERSONS_CACHE_PATH, {});
  const personCreditsCache = await loadJson<Record<string, CachedPersonCreditsEntry>>(
    PERSON_CREDITS_CACHE_PATH,
    {},
  );
  const externalIdsCache = await loadJson<Record<string, string | null>>(
    MOVIE_EXTERNAL_IDS_CACHE_PATH,
    {},
  );
  const searchCache = await loadJson<Record<string, number[]>>(SEARCH_CACHE_PATH, {});

  for (const [mid, m] of Object.entries(seedCache.tmdbById ?? {})) {
    if (m.imdbId && externalIdsCache[mid] === undefined) externalIdsCache[mid] = m.imdbId;
  }
  for (const [mid, c] of Object.entries(creditsCache)) {
    if (c.imdbId && externalIdsCache[mid] === undefined) externalIdsCache[mid] = c.imdbId;
  }

  // PHASE 1: Coverage Gaps
  const setStatus: Record<string, { target: number; verified: number; unresolved: number }> = {
    'Marquee Icons': { target: 0, verified: 0, unresolved: 0 },
    Legends: { target: 0, verified: 0, unresolved: 0 },
    'South Stars': { target: 0, verified: 0, unresolved: 0 },
    'Pan-India Stars': { target: 0, verified: 0, unresolved: 0 },
    'Rising Stars': { target: 0, verified: 0, unresolved: 0 },
  };
  const industryNeed = new Map<Industry, number>();
  const existingPersonIds = new Set<number>();
  const existingImdbNames = new Set<string>();
  const existingNormNames = new Set<string>();

  for (const h of heroines) {
    existingPersonIds.add(h.tmdbPersonId);
    if (h.imdbNameId) existingImdbNames.add(h.imdbNameId);
    existingNormNames.add(normalizePersonName(h.name));
    const ok = Boolean(verifiedRatings[h.id]);
    setStatus[h.set].target += 1;
    setStatus[h.set][ok ? 'verified' : 'unresolved'] += 1;
    if (!ok) {
      industryNeed.set(h.primaryIndustry, (industryNeed.get(h.primaryIndustry) ?? 0) + 1);
    }
  }

  // Track candidate seed IDs from all cached sources + new deep regional discovery + regional search queries
  const candidatePersonIds = new Set<number>();
  for (const p of Object.values(personsCache)) {
    if (p && p.gender === 1 && !existingPersonIds.has(p.tmdbPersonId)) candidatePersonIds.add(p.tmdbPersonId);
  }
  for (const c of Object.values(creditsCache)) {
    for (const w of c.top3Women ?? []) {
      if (!existingPersonIds.has(w.tmdbPersonId)) candidatePersonIds.add(w.tmdbPersonId);
    }
  }

  // 2A: Targeted TMDB /search/person for documented shortage-industry Indian heroines
  const uniqueSearchNames = [...new Set(REGIONAL_SEARCH_QUERIES)].filter(
    (q) => !existingNormNames.has(normalizePersonName(q)) && searchCache[q] === undefined,
  );
  console.log(`[Phase 2A] Running ${uniqueSearchNames.length} new regional person searches...`);
  if (uniqueSearchNames.length > 0) {
    await runPool(
      uniqueSearchNames,
      8,
      async (query) => {
        const res = await fetchJson<{
          results?: { id: number; gender?: number; known_for_department?: string; profile_path?: string | null }[];
        }>(
          `${TMDB_BASE}/search/person?query=${encodeURIComponent(query)}&include_adult=false&page=1`,
          token,
          `search/${query}`,
        );
        const ids = (res?.results ?? [])
          .filter((r) => r.gender === 1 && r.known_for_department === 'Acting' && r.profile_path)
          .slice(0, 3)
          .map((r) => r.id);
        searchCache[query] = ids;
      },
      async (done, total) => {
        if (done % 50 === 0 || done === total) {
          console.log(`  Person searches: ${done} / ${total}`);
          await saveJson(SEARCH_CACHE_PATH, searchCache);
        }
      },
    );
    await saveJson(SEARCH_CACHE_PATH, searchCache);
  }
  for (const ids of Object.values(searchCache)) {
    for (const id of ids) {
      if (!existingPersonIds.has(id)) candidatePersonIds.add(id);
    }
  }

  // 2B: Deep Indian-origin /discover/movie passes (`with_origin_country=IN` excludes non-Indian bn/ta/etc!)
  const deepDiscoverPasses: {
    industry: Industry;
    pages: number;
    minVotes: number;
    releaseGte?: string;
    releaseLte?: string;
  }[] = [
    { industry: 'Kannada', pages: 10, minVotes: 5, releaseLte: '2010-12-31' },
    { industry: 'Kannada', pages: 12, minVotes: 5, releaseGte: '2011-01-01' },
    { industry: 'Tamil', pages: 10, minVotes: 12, releaseLte: '2005-12-31' },
    { industry: 'Tamil', pages: 12, minVotes: 15, releaseGte: '2006-01-01', releaseLte: '2017-12-31' },
    { industry: 'Telugu', pages: 10, minVotes: 10, releaseLte: '2007-12-31' },
    { industry: 'Telugu', pages: 12, minVotes: 12, releaseGte: '2008-01-01' },
    { industry: 'Malayalam', pages: 8, minVotes: 10 },
    { industry: 'Marathi', pages: 12, minVotes: 5 },
    { industry: 'Bengali', pages: 10, minVotes: 6 },
    { industry: 'Gujarati', pages: 6, minVotes: 4 },
    { industry: 'Odia', pages: 4, minVotes: 3 },
    { industry: 'Assamese', pages: 4, minVotes: 3 },
  ];

  const discoveredMovieIds = new Set<number>();
  for (const pass of deepDiscoverPasses) {
    const iso = INDUSTRY_TO_ISO[pass.industry];
    for (let page = 1; page <= pass.pages; page++) {
      const qs = new URLSearchParams({
        include_adult: 'false',
        with_origin_country: 'IN',
        with_original_language: iso,
        'vote_count.gte': String(pass.minVotes),
        sort_by: 'vote_count.desc',
        page: String(page),
      });
      if (pass.releaseGte) qs.set('primary_release_date.gte', pass.releaseGte);
      if (pass.releaseLte) qs.set('primary_release_date.lte', pass.releaseLte);

      const disc = await fetchJson<{ results: { id: number }[]; total_pages: number }>(
        `${TMDB_BASE}/discover/movie?${qs.toString()}`,
        token,
        `discover/${pass.industry}/p${page}`,
      );
      if (!disc) break;
      for (const m of disc.results) {
        if (!creditsCache[String(m.id)]) discoveredMovieIds.add(m.id);
        else {
          for (const w of creditsCache[String(m.id)].top3Women ?? []) {
            if (!existingPersonIds.has(w.tmdbPersonId)) candidatePersonIds.add(w.tmdbPersonId);
          }
        }
      }
      if (page >= disc.total_pages) break;
    }
  }

  console.log(`[Phase 2B] New IN-origin movies needing credits fetch: ${discoveredMovieIds.size}`);
  if (discoveredMovieIds.size > 0) {
    await runPool(
      [...discoveredMovieIds],
      10,
      async (movieId) => {
        const c = await fetchJson<{
          cast?: { id: number; name: string; gender: number; order: number }[];
        }>(`${TMDB_BASE}/movie/${movieId}/credits`, token, `movie/${movieId}/credits`);
        if (!c) return;
        const top3Women = (c.cast ?? [])
          .filter((m) => m.order <= 3 && m.gender === 1)
          .map((m) => ({ tmdbPersonId: m.id, name: m.name }));
        creditsCache[String(movieId)] = { tmdbId: movieId, top3Women };
        for (const w of top3Women) {
          if (!existingPersonIds.has(w.tmdbPersonId)) candidatePersonIds.add(w.tmdbPersonId);
        }
      },
      async (done, total) => {
        if (done % 150 === 0 || done === total) {
          console.log(`  Fetched movie credits: ${done} / ${total}`);
          await saveJson(CREDITS_CACHE_PATH, creditsCache);
        }
      },
    );
    await saveJson(CREDITS_CACHE_PATH, creditsCache);
  }

  // 2C: Fetch person details + movie_credits for every uncached candidate
  const uncachedPersons = [...candidatePersonIds].filter(
    (id) => !existingPersonIds.has(id) && (!personsCache[String(id)] || !personCreditsCache[String(id)]),
  );
  console.log(
    `[Phase 2C] Expanded candidate pool: ${candidatePersonIds.size}; fetching details for ${uncachedPersons.length}...`,
  );
  if (uncachedPersons.length > 0) {
    await runPool(
      uncachedPersons,
      8,
      async (personId) => {
        const data = await fetchJson<{
          id: number;
          name: string;
          gender: number;
          popularity: number;
          profile_path: string | null;
          place_of_birth?: string | null;
          external_ids?: { imdb_id?: string | null };
          movie_credits?: { cast?: TmdbPersonCastCredit[] };
        }>(
          `${TMDB_BASE}/person/${personId}?append_to_response=external_ids,movie_credits`,
          token,
          `person/${personId}`,
        );
        if (!data) return;
        const industryCounts: Partial<Record<Industry, number>> = {};
        const years: number[] = [];
        const cast = data.movie_credits?.cast ?? [];
        for (const credit of cast) {
          if (!isActingFeatureCredit(credit)) continue;
          const y = Number.parseInt(credit.release_date!.slice(0, 4), 10);
          years.push(y);
          const ind = credit.original_language ? ISO_TO_INDUSTRY[credit.original_language] : undefined;
          if (ind) industryCounts[ind] = (industryCounts[ind] ?? 0) + 1;
        }
        personsCache[String(personId)] = {
          tmdbPersonId: data.id,
          imdbNameId: data.external_ids?.imdb_id?.trim() || null,
          name: data.name,
          gender: data.gender,
          popularity: data.popularity ?? 0,
          profilePath: data.profile_path ?? null,
          placeOfBirth: data.place_of_birth ?? null,
          debutYear: years.length > 0 ? Math.min(...years) : null,
          industryCounts,
        };
        personCreditsCache[String(personId)] = {
          tmdbPersonId: data.id,
          fetchedAt: Date.now(),
          cast,
        };
      },
      async (done, total) => {
        if (done % 100 === 0 || done === total) {
          console.log(`  Fetched profiles: ${done} / ${total}`);
          await saveJson(PERSONS_CACHE_PATH, personsCache);
          await saveJson(PERSON_CREDITS_CACHE_PATH, personCreditsCache);
        }
      },
    );
    await saveJson(PERSONS_CACHE_PATH, personsCache);
    await saveJson(PERSON_CREDITS_CACHE_PATH, personCreditsCache);
  }

  // Track rejected candidates with exact reasons
  interface RejectedCandidate {
    tmdbPersonId: number;
    name: string;
    primaryIndustry: string;
    reason: string;
  }
  const rejected: RejectedCandidate[] = [];
  const candidatesForExtIds: CachedPersonProfile[] = [];
  const neededMovieIds = new Set<number>();

  for (const pid of candidatePersonIds) {
    if (existingPersonIds.has(pid)) continue;
    const p = personsCache[String(pid)];
    const pc = personCreditsCache[String(pid)];
    if (!p || !pc) continue;

    if (p.gender !== 1) {
      rejected.push({ tmdbPersonId: pid, name: p.name, primaryIndustry: '—', reason: 'Not gender=1 acting heroine' });
      continue;
    }
    if (EXCLUDED_TMDB_IDS.has(pid)) {
      rejected.push({ tmdbPersonId: pid, name: p.name, primaryIndustry: 'Excluded', reason: 'Excluded manually (non-Indian-cinema focus)' });
      continue;
    }
    if (isBlockedByRemovedList(p, blocklist)) {
      rejected.push({ tmdbPersonId: pid, name: p.name, primaryIndustry: 'Blocked', reason: 'In removed.json blocklist' });
      continue;
    }
    if (!p.profilePath) {
      rejected.push({ tmdbPersonId: pid, name: p.name, primaryIndustry: '—', reason: 'Missing verified profile image' });
      continue;
    }
    if (!p.imdbNameId) {
      rejected.push({ tmdbPersonId: pid, name: p.name, primaryIndustry: '—', reason: 'Missing IMDb name ID (nm)' });
      continue;
    }
    if (existingImdbNames.has(p.imdbNameId) || existingNormNames.has(normalizePersonName(p.name))) {
      rejected.push({ tmdbPersonId: pid, name: p.name, primaryIndustry: '—', reason: 'Duplicate of existing active heroine' });
      continue;
    }

    const indianCreditEntries = Object.entries(p.industryCounts).filter(([, c]) => (c ?? 0) > 0);
    const totalIndianCredits = indianCreditEntries.reduce((s, [, c]) => s + (c ?? 0), 0);
    const primaryInd = indianCreditEntries.sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))[0]?.[0] ?? 'None';
    if (totalIndianCredits < 3) {
      rejected.push({
        tmdbPersonId: pid,
        name: p.name,
        primaryIndustry: primaryInd,
        reason: `Insufficient Indian-cinema credits (${totalIndianCredits})`,
      });
      continue;
    }

    const leadCredits = pc.cast.filter((c) => isActingFeatureCredit(c) && (c.order ?? 99) <= 3);
    if (leadCredits.length < MIN_QUALIFYING_LEAD_FILMS) {
      rejected.push({
        tmdbPersonId: pid,
        name: p.name,
        primaryIndustry: primaryInd,
        reason: `Fewer than 5 lead-billed (order <= 3) credits (${leadCredits.length})`,
      });
      continue;
    }

    candidatesForExtIds.push(p);
    for (const c of leadCredits) {
      // Skip obvious obscure titles with 0 TMDB votes if there are >60 credits to avoid thousands of empty external_id lookups
      if (leadCredits.length > 60 && (c.vote_count ?? 0) === 0) continue;
      neededMovieIds.add(c.id);
    }
  }

  const missingExt = [...neededMovieIds].filter((id) => externalIdsCache[String(id)] === undefined);
  console.log(
    `[Phase 2D] Pre-qualified Indian candidates: ${candidatesForExtIds.length}; fetching ${missingExt.length} missing movie external_ids...`,
  );
  if (missingExt.length > 0) {
    await runPool(
      missingExt,
      10,
      async (mid) => {
        const res = await fetchJson<{ imdb_id?: string | null }>(
          `${TMDB_BASE}/movie/${mid}/external_ids`,
          token,
          `movie/${mid}/external_ids`,
        );
        externalIdsCache[String(mid)] = res?.imdb_id?.trim() || null;
      },
      async (done, total) => {
        if (done % 150 === 0 || done === total) {
          console.log(`  Fetched external_ids: ${done} / ${total}`);
          await saveJson(MOVIE_EXTERNAL_IDS_CACHE_PATH, externalIdsCache);
        }
      },
    );
    await saveJson(MOVIE_EXTERNAL_IDS_CACHE_PATH, externalIdsCache);
  }

  // PHASE 3: Stream IMDb ratings & strictly validate
  const allImdbIds = new Set<string>();
  for (const id of Object.values(externalIdsCache)) {
    if (id) allImdbIds.add(id);
  }
  const imdbRatings = await streamImdbRatingsForIds(allImdbIds);

  const existingPops = heroines
    .map((h) => personsCache[String(h.tmdbPersonId)]?.popularity ?? 0)
    .sort((a, b) => a - b);
  const p55 = existingPops[Math.floor(existingPops.length * 0.55)] ?? 3;
  const p88 = existingPops[Math.floor(existingPops.length * 0.88)] ?? 8;

  interface VerifiedCandidate {
    tmdbPersonId: number;
    imdbNameId: string;
    name: string;
    profilePath: string;
    primaryIndustry: Industry;
    alsoIn: Industry[];
    debutYear: number;
    era: HeroinePublic['era'];
    proposedSet: AuctionSet;
    popularity: number;
    popularityTier: 1 | 2 | 3;
    qualifyingFilmCount: number;
    indianQualifyingCount: number;
    selected5Films: {
      tmdbMovieId: number;
      imdbId: string;
      title: string;
      year: number;
      language: string;
      numVotes: number;
      imdbRating: number;
    }[];
    bestFilmTitle: string;
    bestFilmYear: number;
    bestFilmRating: number;
    careerScore: number;
  }

  const allQualified: VerifiedCandidate[] = [];
  const seenCandidateImdb = new Set<string>();
  const seenCandidateNames = new Set<string>();

  for (const p of candidatesForExtIds) {
    const pc = personCreditsCache[String(p.tmdbPersonId)];
    const rankedInd = Object.entries(p.industryCounts)
      .filter(([, count]) => (count ?? 0) > 0)
      .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0));
    const primaryIndustry = rankedInd[0][0] as Industry;
    const alsoIn = rankedInd.slice(1).map(([ind]) => ind as Industry);

    if (!p.imdbNameId || seenCandidateImdb.has(p.imdbNameId)) {
      rejected.push({ tmdbPersonId: p.tmdbPersonId, name: p.name, primaryIndustry, reason: 'Duplicate IMDb name ID' });
      continue;
    }
    const norm = normalizePersonName(p.name);
    if (seenCandidateNames.has(norm)) {
      rejected.push({ tmdbPersonId: p.tmdbPersonId, name: p.name, primaryIndustry, reason: 'Duplicate normalized name' });
      continue;
    }

    const seenMovie = new Set<number>();
    const seenImdbTitle = new Set<string>();
    const qualifying: (Pick<
      QualifyingLeadFilm,
      'tmdbMovieId' | 'imdbId' | 'title' | 'year' | 'imdbRating' | 'numVotes' | 'backdropPath'
    > & { lang: string })[] = [];

    for (const c of pc.cast) {
      if (!isActingFeatureCredit(c) || (c.order ?? 99) > 3) continue;
      if (seenMovie.has(c.id)) continue;
      seenMovie.add(c.id);
      const imdbId = externalIdsCache[String(c.id)];
      if (!imdbId || seenImdbTitle.has(imdbId)) continue;
      const rec = imdbRatings.get(imdbId);
      if (!rec || rec.numVotes < MIN_HEROINE_IMDB_VOTES) continue;
      seenImdbTitle.add(imdbId);

      const year = Number.parseInt(c.release_date!.slice(0, 4), 10) || 2000;
      qualifying.push({
        tmdbMovieId: c.id,
        imdbId,
        title: c.title || c.original_title || imdbId,
        year,
        lang: c.original_language ?? 'unknown',
        imdbRating: rec.averageRating,
        numVotes: rec.numVotes,
        backdropPath: c.backdrop_path ?? null,
      });
    }

    const indianQualifying = qualifying.filter((f) => INDIAN_ISO_SET.has(f.lang));
    if (qualifying.length < MIN_QUALIFYING_LEAD_FILMS) {
      rejected.push({
        tmdbPersonId: p.tmdbPersonId,
        name: p.name,
        primaryIndustry,
        reason: `Only ${qualifying.length}/5 qualifying lead films (>=1,000 IMDb votes)`,
      });
      continue;
    }
    // Verify Indian-cinema relevance independently: require >= 3 qualifying films in Indian languages
    if (indianQualifying.length < 3) {
      rejected.push({
        tmdbPersonId: p.tmdbPersonId,
        name: p.name,
        primaryIndustry,
        reason: `Non-Indian-cinema focus (only ${indianQualifying.length}/${qualifying.length} qualifying films in Indian languages)`,
      });
      continue;
    }

    const scoreRes = computeCareerScore(qualifying);
    if (!scoreRes) continue;

    seenCandidateImdb.add(p.imdbNameId);
    seenCandidateNames.add(norm);

    const debutYear = p.debutYear ?? Math.min(...qualifying.map((f) => f.year));
    const era = classifyEra(debutYear);
    const popularityTier = computePopularityTier(p.popularity, p55, p88);
    const proposedSet = assignAuctionSet({ popularityTier, era, primaryIndustry, alsoIn, debutYear });
    const top5Full = [...qualifying]
      .sort((a, b) => b.numVotes - a.numVotes)
      .slice(0, MIN_QUALIFYING_LEAD_FILMS);

    allQualified.push({
      tmdbPersonId: p.tmdbPersonId,
      imdbNameId: p.imdbNameId,
      name: p.name,
      profilePath: p.profilePath!,
      primaryIndustry,
      alsoIn,
      debutYear,
      era,
      proposedSet: proposedSet as AuctionSet,
      popularity: p.popularity,
      popularityTier,
      qualifyingFilmCount: qualifying.length,
      indianQualifyingCount: indianQualifying.length,
      selected5Films: top5Full.map((f) => ({
        tmdbMovieId: f.tmdbMovieId,
        imdbId: f.imdbId,
        title: f.title,
        year: f.year,
        language: f.lang,
        numVotes: f.numVotes,
        imdbRating: f.imdbRating,
      })),
      bestFilmTitle: scoreRes.bestFilm.title,
      bestFilmYear: scoreRes.bestFilm.year,
      bestFilmRating: scoreRes.bestFilm.imdbRating,
      careerScore: scoreRes.careerScore,
    });
  }

  allQualified.sort((a, b) => b.popularity - a.popularity || b.qualifyingFilmCount - a.qualifyingFilmCount);

  // Count full qualified pool by industry
  const qualifiedByIndustry: Record<string, number> = {};
  for (const ind of ALL_INDUSTRIES) {
    qualifiedByIndustry[ind] = allQualified.filter((c) => c.primaryIndustry === ind).length;
  }

  // Select replacements strictly matching the 106 industry gaps (210/90 split)
  const selectedByGroup: Record<string, VerifiedCandidate[]> = {};
  const shortageByGroup: Record<string, number> = {};
  const selectedAll: VerifiedCandidate[] = [];
  const usedCandidateIds = new Set<number>();

  for (const cfg of HEROINE_POOL_TARGETS) {
    const needCount = cfg.industries.reduce((s, ind) => s + (industryNeed.get(ind) ?? 0), 0);
    const matching = allQualified.filter(
      (c) => !usedCandidateIds.has(c.tmdbPersonId) && cfg.industries.includes(c.primaryIndustry),
    );
    const chosen = matching.slice(0, needCount);
    for (const c of chosen) {
      usedCandidateIds.add(c.tmdbPersonId);
      selectedAll.push(c);
    }
    selectedByGroup[cfg.group] = chosen;
    shortageByGroup[cfg.group] = Math.max(0, needCount - chosen.length);
  }

  const setDist: Record<string, number> = {
    'Marquee Icons': 0,
    Legends: 0,
    'South Stars': 0,
    'Pan-India Stars': 0,
    'Rising Stars': 0,
  };
  for (const c of selectedAll) setDist[c.proposedSet] += 1;

  // Write PRIVATE Candidate Review Report (.seed-cache/heroine-replacement-candidates.md)
  const privMd: string[] = [
    '# Private Replacement Candidates Research Report (With Career Scores)',
    '',
    '> **PRIVATE:** Contains verified IMDb ratings and Career Scores inside gitignored `.seed-cache/`. Do NOT move into `public/` or `dist/`.',
    '',
    `- **Total valid verified replacement pool:** ${allQualified.length}`,
    `- **Selected for unresolved industry slots:** ${selectedAll.length} / 106`,
    `- **Remaining unfilled shortage:** ${106 - selectedAll.length}`,
    `- **Candidates evaluated & rejected:** ${rejected.length}`,
    '',
    '## Regional Coverage Summary',
    '',
    '| Group | Unresolved Needed | Total Verified Pool | Selected Replacements | Remaining Shortage |',
    '| :--- | :---: | :---: | :---: | :---: |',
  ];
  for (const cfg of HEROINE_POOL_TARGETS) {
    const need = cfg.industries.reduce((s, ind) => s + (industryNeed.get(ind) ?? 0), 0);
    const poolCnt = allQualified.filter((c) => cfg.industries.includes(c.primaryIndustry)).length;
    privMd.push(
      `| ${cfg.group} | ${need} | ${poolCnt} | ${selectedByGroup[cfg.group].length} | ${shortageByGroup[cfg.group]} |`,
    );
  }

  privMd.push('', '## Selected Replacement Candidates (All Verified Fields & 5 Selected Films)', '');
  selectedAll.forEach((c, idx) => {
    privMd.push(
      `### ${idx + 1}. ${c.name} (TMDB \`${c.tmdbPersonId}\`, IMDb \`${c.imdbNameId}\`)`,
      `- **Primary Industry:** ${c.primaryIndustry}${c.alsoIn.length ? ` (also in: ${c.alsoIn.join(', ')})` : ''} | **Indian Qualifying Films:** ${c.indianQualifyingCount}/${c.qualifyingFilmCount}`,
      `- **Proposed Set:** ${c.proposedSet} | **Era:** ${c.era} (Debut ${c.debutYear}) | **Base Tier:** ₹${c.popularityTier} Cr`,
      `- **Career Score:** **${c.careerScore.toFixed(2)}** | **Verification:** PASSED`,
      '',
      '| # | Film Title | Year | Lang | IMDb ID | IMDb Votes | IMDb Rating |',
      '| :---: | :--- | :---: | :---: | :---: | :---: | :---: |',
      ...c.selected5Films.map(
        (f, fi) =>
          `| ${fi + 1} | ${f.title} | ${f.year} | \`${f.language}\` | \`${f.imdbId}\` | ${f.numVotes.toLocaleString()} | ${f.imdbRating.toFixed(1)} |`,
      ),
      '',
    );
  });

  privMd.push('', '## Sample Rejected Candidates & Exact Reasons (Non-Exhaustive First 120)', '');
  privMd.push('| TMDB ID | Name | Primary Industry | Rejection Reason |');
  privMd.push('| :--- | :--- | :--- | :--- |');
  for (const r of rejected.slice(0, 120)) {
    privMd.push(`| \`${r.tmdbPersonId}\` | ${r.name} | ${r.primaryIndustry} | ${r.reason} |`);
  }

  await fsp.mkdir(CACHE_DIR, { recursive: true });
  await fsp.writeFile(PRIVATE_CANDIDATES_MD, privMd.join('\n'), 'utf8');
  await saveJson(PRIVATE_CANDIDATES_JSON, {
    generatedAt: new Date().toISOString(),
    totalQualifiedPool: allQualified.length,
    selectedCount: selectedAll.length,
    shortageByGroup,
    qualifiedByIndustry,
    setDistributionOfSelected: setDist,
    selected: selectedAll,
    surplusQualified: allQualified.filter((c) => !usedCandidateIds.has(c.tmdbPersonId)),
    rejectedSummary: {
      totalRejected: rejected.length,
      byReason: rejected.reduce<Record<string, number>>((acc, item) => {
        const key = item.reason.replace(/\d+/g, 'N');
        acc[key] = (acc[key] ?? 0) + 1;
        return acc;
      }, {}),
    },
  });

  // Write score-free tracked summary in reports/
  const pubMd: string[] = [
    '# Heroine Replacement Candidates Summary (Non-Rating)',
    '',
    '> Tracked summary with **no IMDb ratings or Career Scores**. Full 5-film breakdowns, IMDb ratings, Career Scores, and rejected list are stored privately in `.seed-cache/heroine-replacement-candidates.md`.',
    '',
    `- **Unresolved active slots needing replacement:** 106 (South: 80, Rest of India: 26)`,
    `- **Total verified eligible replacement pool:** ${allQualified.length}`,
    `- **Replacements matched to 210/90 industry targets:** ${selectedAll.length} / 106`,
    `- **Remaining unfilled shortage:** ${106 - selectedAll.length}`,
    `- **Excluded non-Indian candidates checked:** Rachel Shelley (\`80385\`), Quazi Nawshaba Ahmed (\`2037360\`), plus ${rejected.length} evaluated non-qualifying profiles`,
    '',
    '## Regional Coverage & Remaining Shortages',
    '',
    '| Group | Unresolved Needed | Total Verified Pool | Selected Replacements | Shortage |',
    '| :--- | :---: | :---: | :---: | :---: |',
  ];
  for (const cfg of HEROINE_POOL_TARGETS) {
    const need = cfg.industries.reduce((s, ind) => s + (industryNeed.get(ind) ?? 0), 0);
    const poolCnt = allQualified.filter((c) => cfg.industries.includes(c.primaryIndustry)).length;
    pubMd.push(
      `| ${cfg.group} | ${need} | ${poolCnt} | ${selectedByGroup[cfg.group].length} | ${shortageByGroup[cfg.group]} |`,
    );
  }
  pubMd.push('', '## Selected Replacements by Proposed Auction Set', '');
  for (const s of AUCTION_SET_ORDER) {
    pubMd.push(`- **${s}:** ${setDist[s]} candidate(s) (target gap: ${setStatus[s].unresolved})`);
  }
  pubMd.push('', '## Verified Selected Candidates Roster (Public Metadata Only)', '');
  pubMd.push('| # | Name | TMDB ID | Primary Industry | Proposed Set | Debut | Qualifying Films (Indian/Total) |');
  pubMd.push('| :---: | :--- | :---: | :--- | :--- | :---: | :---: |');
  selectedAll.forEach((c, idx) => {
    pubMd.push(
      `| ${idx + 1} | ${c.name} | \`${c.tmdbPersonId}\` | ${c.primaryIndustry} | ${c.proposedSet} | ${c.debutYear} | ${c.indianQualifyingCount}/${c.qualifyingFilmCount} |`,
    );
  });

  await fsp.mkdir(path.dirname(PUBLIC_SUMMARY_MD), { recursive: true });
  await fsp.writeFile(PUBLIC_SUMMARY_MD, pubMd.join('\n'), 'utf8');

  console.log('\n=== Expanded Replacement Research Summary ===');
  console.log(`  Total verified eligible pool: ${allQualified.length}`);
  console.log(`  Verified pool by industry: ${JSON.stringify(qualifiedByIndustry)}`);
  console.log(`  Selected for 106 gaps: ${selectedAll.length}`);
  console.log(`  Remaining shortage by group: ${JSON.stringify(shortageByGroup)}`);
  console.log(`  Proposed set distribution of selected: ${JSON.stringify(setDist)}`);
  console.log(`  Total rejected evaluated: ${rejected.length}`);
  console.log(`  Private review report: ${path.relative(ROOT, PRIVATE_CANDIDATES_MD)}`);

  await tmdbDispatcher.close();
}

main().catch(async (err) => {
  console.error('[CANDIDATES ERROR]', err instanceof Error ? err.message : String(err));
  await tmdbDispatcher.close();
  process.exit(1);
});
