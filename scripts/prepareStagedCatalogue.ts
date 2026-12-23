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
  classifyEra,
  computeCareerScore,
  computePopularityTier,
  isBlockedByRemovedList,
  normalizePersonName,
} from '../src/engine/heroineRules';
import {
  AUCTION_SET_ORDER,
  SOUTH_INDUSTRIES,
  
  type HeroinePrivateRating,
  type HeroinePublic,
  type Industry,
  type QualifyingLeadFilm,
  type RemovedBlocklist,
} from '../src/engine/heroineTypes';
import { INDUSTRY_TO_ISO } from './seedConfig';

const execFileAsync = promisify(execFile);

const ROOT = process.cwd();
const CACHE_DIR = path.join(ROOT, '.seed-cache');
const STAGED_DIR = path.join(CACHE_DIR, 'staged-catalogue');
const PERSONS_CACHE_PATH = path.join(CACHE_DIR, 'persons-cache.json');
const PERSON_CREDITS_CACHE_PATH = path.join(CACHE_DIR, 'heroine-person-credits-cache.json');
const MOVIE_EXTERNAL_IDS_CACHE_PATH = path.join(CACHE_DIR, 'movie-external-ids-cache.json');
const CREDITS_CACHE_PATH = path.join(CACHE_DIR, 'credits-cache.json');
const SEARCH_CACHE_PATH = path.join(CACHE_DIR, 'person-search-cache.json');
const IMDB_RATINGS_PATH = path.join(CACHE_DIR, 'title.ratings.tsv.gz');
const REMOVED_PATH = path.join(ROOT, 'removed.json');
const PUBLIC_HEROINES_PATH = path.join(ROOT, 'public', 'heroines.json');
const PRIVATE_HEROINE_RATINGS_PATH = path.join(ROOT, 'netlify', 'functions', 'heroine-ratings.json');
const CANDIDATES_JSON_PATH = path.join(CACHE_DIR, 'heroine-replacement-candidates.json');

const STAGED_HEROINES_PATH = path.join(STAGED_DIR, 'proposed-heroines.json');
const STAGED_RATINGS_PATH = path.join(STAGED_DIR, 'proposed-heroine-ratings.json');
const STAGED_VALIDATION_MD = path.join(STAGED_DIR, 'final-catalogue-validation.md');

const TMDB_BASE = 'https://api.themoviedb.org/3';
const TMDB_API_HOST = 'api.themoviedb.org';

const ISO_TO_INDUSTRY: Record<string, Industry> = Object.fromEntries(
  Object.entries(INDUSTRY_TO_ISO).map(([ind, iso]) => [iso, ind as Industry]),
) as Record<string, Industry>;

const INDIAN_ISO_SET = new Set<string>(Object.values(INDUSTRY_TO_ISO));
const EXCLUDED_TMDB_IDS = new Set<number>([80385, 2037360]);

// Extra documented South Indian heroines to check via TMDB /search/person
const EXTRA_SOUTH_SEARCHES: string[] = [
  'Simran', 'Jyothika', 'Kushboo', 'Meena', 'Roja', 'Sanghavi', 'Rambha', 'Devayani',
  'Revathi', 'Suhasini', 'Radhika Sarathkumar', 'Nadhiya', 'Bhanupriya', 'Shobana',
  'Gautami', 'Kausalya', 'Gopika', 'Vedhika', 'Oviya', 'Sai Dhanshika', 'Janani Iyer',
  'Remya Nambeesan', 'Varalaxmi Sarathkumar', 'Raiza Wilson', 'Gayathrie', 'Sunainaa',
  'Mahima Nambiar', 'Catherine Tresa', 'Dushara Vijayan', 'Mirnalini Ravi', 'Aishwarya Rajesh',
  'Malavika Mohanan', 'Kalyani Priyadarshan', 'Nithya Menen', 'Nazriya Nazim',
  'Soundarya', 'Ramya Krishnan', 'Jaya Prada', 'Jayasudha', 'Anjali', 'Swathi Reddy',
  'Shriya Saran', 'Hansika Motwani', 'Raashii Khanna', 'Lavanya Tripathi', 'Ritu Varma',
  'Krithi Shetty', 'Priyanka Mohan', 'Meenakshi Chaudhary', 'Sruthi Hariharan', 'Shraddha Srinath',
  'Rukmini Vasanth', 'Ashika Ranganath', 'Pranitha Subhash', 'Kriti Kharbanda',
  'Meera Jasmine', 'Samvrutha Sunil', 'Mamta Mohandas', 'Shweta Menon', 'Rima Kallingal',
  'Miya George', 'Rajisha Vijayan', 'Nimisha Sajayan', 'Darshana Rajendran', 'Anaswara Rajan',
  'Mamitha Baiju', 'Nikhila Vimal', 'Samyuktha Menon', 'Nivetha Pethuraj', 'Regina Cassandra',
  'Reba Monica John', 'Sreeleela', 'Vaishnavi Chaitanya', 'Gouri G Kishan', 'Aishwarya Lekshmi',
  'Tanya Ravichandran', 'Raveena Ravi', 'Aparna Balamurali', 'Lijomol Jose', 'Anna Ben',
  'Samyuktha', 'Priya Prakash Varrier', 'Vincy Aloshious', 'Aparna Gopinath', 'Madhoo',
  'Sangeetha', 'Laila', 'Mumtaz', 'Nagma', 'Kiran Rathod', 'Sonia Agarwal', 'Sandhya',
  'Bhumika Chawla', 'Sneha', 'Genelia', 'Ileana', 'Asin', 'Taapsee Pannu',
];

const SET_TARGETS: Record<string, number> = {
  'Marquee Icons': 36,
  Legends: 39,
  'South Stars': 110,
  'Pan-India Stars': 54,
  'Rising Stars': 61,
};

const DNS_TTL_MS = 5 * 60 * 1000;
let dnsCache: { ips: string[]; expiresAt: number } | null = null;

async function resolveViaServer(server: string, hostname: string): Promise<string[]> {
  try {
    const resolver = new dns.promises.Resolver();
    resolver.setServers([server]);
    const ips = await resolver.resolve4(hostname);
    if (ips.length > 0) return ips;
  } catch {
    // Fallback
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
      .map((l) => l.trim())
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
    // ignore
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

async function fetchJson<T>(url: string, token: string, label: string, retries = 5): Promise<T | null> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await undiciFetch(url, {
        dispatcher: tmdbDispatcher,
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(20_000),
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
      if (attempt < retries) await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
  console.warn(`[WARN] Skipping ${label}: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`);
  return null;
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
  industryCounts: Partial<Record<Industry, number>>;
}

interface CachedPersonCreditsEntry {
  tmdbPersonId: number;
  fetchedAt: number;
  cast: TmdbPersonCastCredit[];
}

function isActingFeatureCredit(credit: TmdbPersonCastCredit): boolean {
  if (!credit || !credit.id || credit.adult) return false;
  if (credit.genre_ids?.includes(99)) return false;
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

/**
 * Classifies a candidate consistently from her verified qualifying lead filmography
 * (falling back to all lead-billed Indian credits only to break exact ties).
 * Never forces a Hindi actress into South India.
 */
function classifyFromQualifyingLeadFilms(
  qualifyingFilms: { lang: string; numVotes: number }[],
  allLeadCast: TmdbPersonCastCredit[],
): {
  primaryIndustry: Industry;
  alsoIn: Industry[];
  isSouth: boolean;
  ambiguousCrossIndustry: boolean;
  southQualifyingCount: number;
  restQualifyingCount: number;
} {
  const qualCounts = new Map<Industry, number>();
  let southQualifyingCount = 0;
  let restQualifyingCount = 0;

  for (const f of qualifyingFilms) {
    const ind = ISO_TO_INDUSTRY[f.lang];
    if (!ind) continue;
    qualCounts.set(ind, (qualCounts.get(ind) ?? 0) + 1);
    if (SOUTH_INDUSTRIES.includes(ind)) southQualifyingCount += 1;
    else restQualifyingCount += 1;
  }

  // Fallback counts across all lead-billed (order<=3) Indian credits for tie-breaking
  const allLeadCounts = new Map<Industry, number>();
  for (const c of allLeadCast) {
    const ind = c.original_language ? ISO_TO_INDUSTRY[c.original_language] : undefined;
    if (ind) allLeadCounts.set(ind, (allLeadCounts.get(ind) ?? 0) + 1);
  }

  const exactTie = southQualifyingCount === restQualifyingCount;
  const ambiguousCrossIndustry =
    exactTie ||
    (southQualifyingCount >= 2 &&
      restQualifyingCount >= 2 &&
      Math.abs(southQualifyingCount - restQualifyingCount) <= 1);

  // Determine region strictly from complete qualifying lead filmography (>50% rule).
  // Exact 50/50 ties are flagged ambiguous and never forced into South India.
  const targetIsSouth = !exactTie && southQualifyingCount > restQualifyingCount;

  const ranked = [...qualCounts.entries()].sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    return (allLeadCounts.get(b[0]) ?? 0) - (allLeadCounts.get(a[0]) ?? 0);
  });

  const primaryPool = ranked.filter(([ind]) => SOUTH_INDUSTRIES.includes(ind) === targetIsSouth);
  const primaryIndustry = (primaryPool[0]?.[0] ?? ranked[0]?.[0] ?? 'Hindi') as Industry;
  const alsoIn = ranked.map(([ind]) => ind).filter((ind) => ind !== primaryIndustry);

  return {
    primaryIndustry,
    alsoIn,
    isSouth: SOUTH_INDUSTRIES.includes(primaryIndustry),
    ambiguousCrossIndustry,
    southQualifyingCount,
    restQualifyingCount,
  };
}

async function main(): Promise<void> {
  const token = process.env.TMDB_TOKEN?.trim() ?? '';
  if (!token) throw new Error('TMDB_TOKEN missing in .env.');

  const activeHeroines = await loadJson<HeroinePublic[]>(PUBLIC_HEROINES_PATH, []);
  const activeRatings = await loadJson<Record<string, HeroinePrivateRating>>(PRIVATE_HEROINE_RATINGS_PATH, {});
  const blocklist = await loadJson<RemovedBlocklist>(REMOVED_PATH, {
    imdbNameIds: [],
    tmdbPersonIds: [],
    names: [],
  });
  const personsCache = await loadJson<Record<string, CachedPersonProfile>>(PERSONS_CACHE_PATH, {});
  const personCreditsCache = await loadJson<Record<string, CachedPersonCreditsEntry>>(
    PERSON_CREDITS_CACHE_PATH,
    {},
  );
  const externalIdsCache = await loadJson<Record<string, string | null>>(
    MOVIE_EXTERNAL_IDS_CACHE_PATH,
    {},
  );
  const creditsCache = await loadJson<
    Record<string, { tmdbId: number; top3Women?: { tmdbPersonId: number; name: string }[] }>
  >(CREDITS_CACHE_PATH, {});
  const searchCache = await loadJson<Record<string, number[]>>(SEARCH_CACHE_PATH, {});
  const prevResearch = await loadJson<{
    selected?: { tmdbPersonId: number }[];
    surplusQualified?: { tmdbPersonId: number }[];
  }>(CANDIDATES_JSON_PATH, {});

  // 1. Separate the 194 verified active heroines from the 106 unresolved active heroines
  const verifiedExisting = activeHeroines.filter((h) => Boolean(activeRatings[h.id]));
  const existingVerifiedIds = new Set(verifiedExisting.map((h) => h.tmdbPersonId));
  const existingVerifiedImdb = new Set(verifiedExisting.map((h) => h.imdbNameId).filter(Boolean));
  const existingVerifiedNames = new Set(verifiedExisting.map((h) => normalizePersonName(h.name)));

  const existingSouthCount = verifiedExisting.filter((h) => SOUTH_INDUSTRIES.includes(h.primaryIndustry)).length;
  const existingRestCount = verifiedExisting.length - existingSouthCount;
  const southStillNeeded = 210 - existingSouthCount; // 80
  const restStillNeeded = 90 - existingRestCount; // 26

  console.log(
    `Verified active heroines: ${verifiedExisting.length} (South: ${existingSouthCount}, Rest: ${existingRestCount})`,
  );
  console.log(`Replacements needed: ${southStillNeeded + restStillNeeded} (South: ${southStillNeeded}, Rest: ${restStillNeeded})`);

  // 2. Discover additional South Indian heroines via EXTRA_SOUTH_SEARCHES + existing pool
  const newSearches = [...new Set(EXTRA_SOUTH_SEARCHES)].filter(
    (q) => !existingVerifiedNames.has(normalizePersonName(q)) && searchCache[q] === undefined,
  );
  console.log(`[Discovery] Running ${newSearches.length} targeted South Indian person searches...`);
  if (newSearches.length > 0) {
    await runPool(
      newSearches,
      8,
      async (query) => {
        const res = await fetchJson<{
          results?: { id: number; gender?: number; known_for_department?: string; profile_path?: string | null }[];
        }>(
          `${TMDB_BASE}/search/person?query=${encodeURIComponent(query)}&include_adult=false&page=1`,
          token,
          `search/${query}`,
        );
        searchCache[query] = (res?.results ?? [])
          .filter((r) => r.gender === 1 && r.known_for_department === 'Acting' && r.profile_path)
          .slice(0, 3)
          .map((r) => r.id);
      },
      async () => {
        await saveJson(SEARCH_CACHE_PATH, searchCache);
      },
    );
    await saveJson(SEARCH_CACHE_PATH, searchCache);
  }

  // 2B: Deep South Indian /discover/movie passes (ta, te, ml, kn) to close remaining South slots
  const deepSouthPasses: { industry: Industry; startPage: number; endPage: number; minVotes: number }[] = [
    { industry: 'Tamil', startPage: 23, endPage: 42, minVotes: 6 },
    { industry: 'Telugu', startPage: 23, endPage: 42, minVotes: 6 },
    { industry: 'Malayalam', startPage: 19, endPage: 36, minVotes: 6 },
    { industry: 'Kannada', startPage: 19, endPage: 32, minVotes: 4 },
  ];
  const uncachedSouthMovieIds = new Set<number>();
  for (const pass of deepSouthPasses) {
    const iso = INDUSTRY_TO_ISO[pass.industry];
    for (let page = pass.startPage; page <= pass.endPage; page++) {
      const qs = new URLSearchParams({
        include_adult: 'false',
        with_origin_country: 'IN',
        with_original_language: iso,
        'vote_count.gte': String(pass.minVotes),
        sort_by: 'vote_count.desc',
        page: String(page),
      });
      const disc = await fetchJson<{ results: { id: number }[]; total_pages: number }>(
        `${TMDB_BASE}/discover/movie?${qs.toString()}`,
        token,
        `discover/${pass.industry}/p${page}`,
      );
      if (!disc) break;
      for (const m of disc.results) {
        if (!creditsCache[String(m.id)]) uncachedSouthMovieIds.add(m.id);
      }
      if (page >= disc.total_pages) break;
    }
  }
  console.log(`[Discovery] Deep South movies needing credits fetch: ${uncachedSouthMovieIds.size}`);
  if (uncachedSouthMovieIds.size > 0) {
    await runPool(
      [...uncachedSouthMovieIds],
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
      },
      async (done, total) => {
        if (done % 100 === 0 || done === total) {
          console.log(`  Fetched South movie credits: ${done} / ${total}`);
          await saveJson(CREDITS_CACHE_PATH, creditsCache);
        }
      },
    );
    await saveJson(CREDITS_CACHE_PATH, creditsCache);
  }

  // Gather all non-active candidate IDs
  const candidateIds = new Set<number>();
  for (const item of prevResearch.selected ?? []) candidateIds.add(item.tmdbPersonId);
  for (const item of prevResearch.surplusQualified ?? []) candidateIds.add(item.tmdbPersonId);
  for (const ids of Object.values(searchCache)) {
    for (const id of ids) candidateIds.add(id);
  }
  for (const p of Object.values(personsCache)) {
    if (p && p.gender === 1) candidateIds.add(p.tmdbPersonId);
  }
  for (const c of Object.values(creditsCache)) {
    for (const w of c.top3Women ?? []) candidateIds.add(w.tmdbPersonId);
  }

  // Fetch missing person records
  const uncachedPersons = [...candidateIds].filter(
    (id) => !existingVerifiedIds.has(id) && (!personsCache[String(id)] || !personCreditsCache[String(id)]),
  );
  console.log(`[Discovery] Candidate pool: ${candidateIds.size}; fetching details for ${uncachedPersons.length}...`);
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
          years.push(Number.parseInt(credit.release_date!.slice(0, 4), 10));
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
          debutYear: years.length > 0 ? Math.min(...years) : null,
          industryCounts,
        };
        personCreditsCache[String(personId)] = { tmdbPersonId: data.id, fetchedAt: Date.now(), cast };
      },
      async () => {
        await saveJson(PERSONS_CACHE_PATH, personsCache);
        await saveJson(PERSON_CREDITS_CACHE_PATH, personCreditsCache);
      },
    );
    await saveJson(PERSONS_CACHE_PATH, personsCache);
    await saveJson(PERSON_CREDITS_CACHE_PATH, personCreditsCache);
  }

  // Fetch missing external_ids for all lead-billed credits of candidates
  const neededMovieIds = new Set<number>();
  for (const pid of candidateIds) {
    if (existingVerifiedIds.has(pid) || EXCLUDED_TMDB_IDS.has(pid)) continue;
    const p = personsCache[String(pid)];
    const pc = personCreditsCache[String(pid)];
    if (!p || !pc || p.gender !== 1 || !p.profilePath || !p.imdbNameId) continue;
    const lead = pc.cast.filter((c) => isActingFeatureCredit(c) && (c.order ?? 99) <= 3);
    if (lead.length < MIN_QUALIFYING_LEAD_FILMS) continue;
    for (const c of lead) {
      if (lead.length > 60 && (c.vote_count ?? 0) === 0) continue;
      if (externalIdsCache[String(c.id)] === undefined) neededMovieIds.add(c.id);
    }
  }
  console.log(`[Discovery] Fetching ${neededMovieIds.size} missing movie external_ids...`);
  if (neededMovieIds.size > 0) {
    await runPool(
      [...neededMovieIds],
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

  // 3. Stream IMDb ratings & validate every replacement candidate
  const allImdbIds = new Set<string>();
  for (const id of Object.values(externalIdsCache)) if (id) allImdbIds.add(id);
  const imdbRatings = await streamImdbRatingsForIds(allImdbIds);

  const existingPops = activeHeroines
    .map((h) => personsCache[String(h.tmdbPersonId)]?.popularity ?? 0)
    .sort((a, b) => a - b);
  const p55 = existingPops[Math.floor(existingPops.length * 0.55)] ?? 3;
  const p88 = existingPops[Math.floor(existingPops.length * 0.88)] ?? 8;

  interface StagedReplacement {
    heroine: HeroinePublic;
    rating: HeroinePrivateRating;
    popularity: number;
    totalCredits: number;
    isSouth: boolean;
    ambiguousCrossIndustry: boolean;
    southQualifyingCount: number;
    restQualifyingCount: number;
    qualifyingFilmCount: number;
    selected5Films: { title: string; year: number; imdbId: string; numVotes: number; imdbRating: number }[];
  }

  const verifiedPool: StagedReplacement[] = [];
  const seenImdb = new Set<string>(existingVerifiedImdb);
  const seenNames = new Set<string>(existingVerifiedNames);
  const unresolvedList: { tmdbPersonId: number; name: string; reason: string }[] = [];

  for (const pid of candidateIds) {
    if (existingVerifiedIds.has(pid)) continue;
    if (EXCLUDED_TMDB_IDS.has(pid)) continue;
    const p = personsCache[String(pid)];
    const pc = personCreditsCache[String(pid)];
    if (!p || !pc || p.gender !== 1 || !p.profilePath || !p.imdbNameId) continue;
    if (isBlockedByRemovedList(p, blocklist)) continue;
    if (seenImdb.has(p.imdbNameId)) continue;
    const norm = normalizePersonName(p.name);
    if (seenNames.has(norm)) continue;

    const allLeadCast = pc.cast.filter((c) => isActingFeatureCredit(c) && (c.order ?? 99) <= 3);
    const seenMovie = new Set<number>();
    const seenImdbTitle = new Set<string>();
    const qualifying: (Pick<
      QualifyingLeadFilm,
      'tmdbMovieId' | 'imdbId' | 'title' | 'year' | 'imdbRating' | 'numVotes' | 'backdropPath'
    > & { lang: string })[] = [];

    for (const c of allLeadCast) {
      if (seenMovie.has(c.id)) continue;
      seenMovie.add(c.id);
      const imdbId = externalIdsCache[String(c.id)];
      if (!imdbId || seenImdbTitle.has(imdbId)) continue;
      const rec = imdbRatings.get(imdbId);
      if (!rec || rec.numVotes < MIN_HEROINE_IMDB_VOTES) continue;
      seenImdbTitle.add(imdbId);
      qualifying.push({
        tmdbMovieId: c.id,
        imdbId,
        title: c.title || c.original_title || imdbId,
        year: Number.parseInt(c.release_date!.slice(0, 4), 10) || 2000,
        lang: c.original_language ?? 'unknown',
        imdbRating: rec.averageRating,
        numVotes: rec.numVotes,
        backdropPath: c.backdrop_path ?? null,
      });
    }

    const indianQualifying = qualifying.filter((f) => INDIAN_ISO_SET.has(f.lang));
    if (qualifying.length < MIN_QUALIFYING_LEAD_FILMS || indianQualifying.length < 3) {
      unresolvedList.push({
        tmdbPersonId: pid,
        name: p.name,
        reason: `Qualifying films ${qualifying.length}/5 (Indian ${indianQualifying.length})`,
      });
      continue;
    }

    const scoreRes = computeCareerScore(qualifying);
    if (!scoreRes) continue;

    const cls = classifyFromQualifyingLeadFilms(qualifying, allLeadCast);
    seenImdb.add(p.imdbNameId);
    seenNames.add(norm);

    const debutYear = p.debutYear ?? Math.min(...qualifying.map((f) => f.year));
    const era = classifyEra(debutYear);
    const popularityTier = computePopularityTier(p.popularity, p55, p88);
    const totalCredits = Object.values(p.industryCounts).reduce((s, c) => s + (c ?? 0), 0);
    const top5Full = [...qualifying].sort((a, b) => b.numVotes - a.numVotes).slice(0, 5);

    verifiedPool.push({
      heroine: {
        id: String(p.tmdbPersonId),
        tmdbPersonId: p.tmdbPersonId,
        imdbNameId: p.imdbNameId,
        name: p.name,
        profilePath: p.profilePath,
        primaryIndustry: cls.primaryIndustry,
        alsoIn: cls.alsoIn,
        debutYear,
        era,
        set: 'South Stars' as HeroinePublic['set'], // Reclassified cleanly via reclassifySets.ts logic below
        knownFor: [],
        backdrop: null,
        popularityTier,
      },
      rating: {
        careerScore: scoreRes.careerScore,
        bestFilmTitle: scoreRes.bestFilm.title,
        bestFilmYear: scoreRes.bestFilm.year,
        bestFilmRating: scoreRes.bestFilm.imdbRating,
      },
      popularity: p.popularity,
      totalCredits,
      isSouth: cls.isSouth,
      ambiguousCrossIndustry: cls.ambiguousCrossIndustry,
      southQualifyingCount: cls.southQualifyingCount,
      restQualifyingCount: cls.restQualifyingCount,
      qualifyingFilmCount: qualifying.length,
      selected5Films: top5Full.map((f) => ({
        title: f.title,
        year: f.year,
        imdbId: f.imdbId,
        numVotes: f.numVotes,
        imdbRating: f.imdbRating,
      })),
    });
  }

  verifiedPool.sort((a, b) => b.popularity - a.popularity || b.qualifyingFilmCount - a.qualifyingFilmCount);
  const southPool = verifiedPool.filter((c) => c.southQualifyingCount > c.restQualifyingCount);
  const restPool = verifiedPool.filter((c) => c.restQualifyingCount > c.southQualifyingCount);

  console.log(`\nVerified candidate pool: ${verifiedPool.length} (South: ${southPool.length}, Rest: ${restPool.length})`);

  // Select up to exact 80 South + 26 Rest replacements
  const chosenSouth = southPool.slice(0, southStillNeeded);
  const chosenRest = restPool.slice(0, restStillNeeded);
  const chosenReplacements = [...chosenSouth, ...chosenRest];

  // Combine 194 verified existing + chosen replacements
  const combinedItems: {
    heroine: HeroinePublic;
    rating: HeroinePrivateRating;
    popularity: number;
    totalCredits: number;
    isReplacement: boolean;
    replacementMeta?: StagedReplacement;
  }[] = [
    ...verifiedExisting.map((h) => {
      const meta = personsCache[String(h.tmdbPersonId)];
      const totalCredits = Object.values(meta?.industryCounts ?? {}).reduce((s, c) => s + (c ?? 0), 0);
      return {
        heroine: { ...h },
        rating: activeRatings[h.id],
        popularity: meta?.popularity ?? 0,
        totalCredits,
        isReplacement: false,
      };
    }),
    ...chosenReplacements.map((r) => ({
      heroine: { ...r.heroine },
      rating: r.rating,
      popularity: r.popularity,
      totalCredits: r.totalCredits,
      isReplacement: true,
      replacementMeta: r,
    })),
  ];

  // 4. Exact reclassifySets.ts Auction Set Assignment across the combined catalogue
  // Step 4a: Top 36 headline actresses -> Marquee Icons
  const marqueeSorted = [...combinedItems]
    .filter((e) => e.totalCredits >= 8 || e.heroine.debutYear <= 2020)
    .sort((a, b) => b.popularity - a.popularity || b.totalCredits - a.totalCredits)
    .slice(0, SET_TARGETS['Marquee Icons']);
  const marqueeIds = new Set(marqueeSorted.map((c) => c.heroine.id));

  for (const item of combinedItems) {
    const h = item.heroine;
    if (marqueeIds.has(h.id)) {
      h.set = 'Marquee Icons' as HeroinePublic['set'];
    } else if (h.era === 'Legends') {
      h.set = 'Legends' as HeroinePublic['set'];
    } else if (h.debutYear >= 2016) {
      h.set = 'Rising Stars' as HeroinePublic['set'];
    } else if (SOUTH_INDUSTRIES.includes(h.primaryIndustry)) {
      h.set = 'South Stars' as HeroinePublic['set'];
    } else {
      h.set = 'Pan-India Stars' as HeroinePublic['set'];
    }
  }

  combinedItems.sort((a, b) => {
    const sa = AUCTION_SET_ORDER.indexOf(a.heroine.set);
    const sb = AUCTION_SET_ORDER.indexOf(b.heroine.set);
    if (sa !== sb) return sa - sb;
    return b.popularity - a.popularity || b.totalCredits - a.totalCredits;
  });

  const proposedHeroines = combinedItems.map((i) => i.heroine);
  const proposedRatings: Record<string, HeroinePrivateRating> = {};
  for (const item of combinedItems) {
    proposedRatings[item.heroine.id] = item.rating;
  }

  const finalSetCounts: Record<string, number> = {
    'Marquee Icons': 0,
    Legends: 0,
    'South Stars': 0,
    'Pan-India Stars': 0,
    'Rising Stars': 0,
  };
  const finalIndCounts: Record<string, number> = {};
  for (const h of proposedHeroines) {
    finalSetCounts[h.set] += 1;
    finalIndCounts[h.primaryIndustry] = (finalIndCounts[h.primaryIndustry] ?? 0) + 1;
  }
  const finalSouth = proposedHeroines.filter((h) => SOUTH_INDUSTRIES.includes(h.primaryIndustry)).length;
  const finalRest = proposedHeroines.length - finalSouth;
  const chosenIds = new Set(chosenReplacements.map((c) => c.heroine.tmdbPersonId));
  const reservePool = verifiedPool.filter((c) => !chosenIds.has(c.heroine.tmdbPersonId));

  // Save staged files strictly under .seed-cache/staged-catalogue/
  await saveJson(STAGED_HEROINES_PATH, proposedHeroines);
  await saveJson(STAGED_RATINGS_PATH, proposedRatings);

  const md: string[] = [
    '# Staged 300-Heroine Catalogue Validation Report',
    '',
    '> **STAGED ONLY:** Active `public/heroines.json` and `netlify/functions/heroine-ratings.json` were NOT modified.',
    '',
    '## Catalogue Summary',
    '',
    `- **Total Staged Heroines:** ${proposedHeroines.length} / 300`,
    `- **Verified Existing Retained:** ${verifiedExisting.length}`,
    `- **Verified Replacements Added:** ${chosenReplacements.length} / ${southStillNeeded + restStillNeeded}`,
    `- **South India Total:** ${finalSouth} / 210 (shortfall: ${Math.max(0, 210 - finalSouth)})`,
    `- **Rest of India Total:** ${finalRest} / 90 (shortfall: ${Math.max(0, 90 - finalRest)})`,
    `- **Private Ratings Coverage:** ${Object.keys(proposedRatings).length} / ${proposedHeroines.length} (100% of staged heroines scored via exact Career Score formula)`,
    `- **Remaining Reserve Pool (Verified & Unused):** ${reservePool.length} (South: ${reservePool.filter((r) => r.isSouth).length}, Rest: ${reservePool.filter((r) => !r.isSouth).length})`,
    '',
    '## Auction Set Distribution vs Targets',
    '',
    '| Set | Target | Staged Count | Delta |',
    '| :--- | :---: | :---: | :---: |',
    ...AUCTION_SET_ORDER.map(
      (s) => `| **${s}** | ${SET_TARGETS[s]} | ${finalSetCounts[s]} | ${finalSetCounts[s] - SET_TARGETS[s]} |`,
    ),
    '',
    '## Industry Distribution',
    '',
    '| Industry | Staged Count |',
    '| :--- | :---: |',
    ...Object.entries(finalIndCounts)
      .sort((a, b) => b[1] - a[1])
      .map(([ind, cnt]) => `| ${ind} | ${cnt} |`),
    '',
    '## Selected Replacements',
    '',
    '| # | Name | TMDB ID | Primary Industry | Proposed Set | Qual (S/R) | Ambiguous? | Career Score |',
    '| :---: | :--- | :---: | :--- | :--- | :---: | :---: | :---: |',
    ...chosenReplacements.map(
      (c, i) =>
        `| ${i + 1} | ${c.heroine.name} | \`${c.heroine.tmdbPersonId}\` | ${c.heroine.primaryIndustry} | ${c.heroine.set} | ${c.southQualifyingCount}S/${c.restQualifyingCount}R | ${c.ambiguousCrossIndustry ? 'YES' : 'No'} | ${c.rating.careerScore.toFixed(2)} |`,
    ),
    '',
  ];

  await fsp.mkdir(STAGED_DIR, { recursive: true });
  await fsp.writeFile(STAGED_VALIDATION_MD, md.join('\n'), 'utf8');

  console.log('\n=== Staged Catalogue Results ===');
  console.log(`  Staged total: ${proposedHeroines.length} (South: ${finalSouth}, Rest: ${finalRest})`);
  console.log(`  Set counts: ${JSON.stringify(finalSetCounts)}`);
  console.log(`  Industry counts: ${JSON.stringify(finalIndCounts)}`);
  console.log(`  Reserve pool remaining: ${reservePool.length}`);
  console.log(`  Staged files written to ${path.relative(ROOT, STAGED_DIR)}`);

  await tmdbDispatcher.close();
}

main().catch(async (err) => {
  console.error('[STAGED CATALOGUE ERROR]', err instanceof Error ? err.message : String(err));
  await tmdbDispatcher.close();
  process.exit(1);
});
