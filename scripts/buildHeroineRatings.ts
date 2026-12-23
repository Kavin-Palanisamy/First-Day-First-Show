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
  computeCareerScore,
} from '../src/engine/heroineRules';
import type { HeroinePrivateRating, HeroinePublic, QualifyingLeadFilm } from '../src/engine/heroineTypes';

const execFileAsync = promisify(execFile);

const ROOT = process.cwd();
const CACHE_DIR = path.join(ROOT, '.seed-cache');
const FILM_CACHE_PATH = path.join(CACHE_DIR, 'seed-cache.json');
const CREDITS_CACHE_PATH = path.join(CACHE_DIR, 'credits-cache.json');
const PERSON_CREDITS_CACHE_PATH = path.join(CACHE_DIR, 'heroine-person-credits-cache.json');
const MOVIE_EXTERNAL_IDS_CACHE_PATH = path.join(CACHE_DIR, 'movie-external-ids-cache.json');
const IMDB_RATINGS_PATH = path.join(CACHE_DIR, 'title.ratings.tsv.gz');
const PUBLIC_HEROINES_PATH = path.join(ROOT, 'public', 'heroines.json');
const PRIVATE_HEROINE_RATINGS_PATH = path.join(ROOT, 'netlify', 'functions', 'heroine-ratings.json');
const REPORT_PATH = path.join(ROOT, 'reports', 'heroine-ratings-report.md');

const TMDB_BASE = 'https://api.themoviedb.org/3';
const TMDB_API_HOST = 'api.themoviedb.org';

const DNS_TTL_MS = 5 * 60 * 1000;
let dnsCache: { ips: string[]; expiresAt: number } | null = null;

async function resolveViaServer(server: string, hostname: string): Promise<string[]> {
  try {
    const resolver = new dns.promises.Resolver();
    resolver.setServers([server]);
    const ips = await resolver.resolve4(hostname);
    if (ips.length > 0) return ips;
  } catch {
    // Fallback to OS DNS resolver targeting explicit DNS server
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
  if (dnsCache && dnsCache.expiresAt > now && dnsCache.ips.length > 0) {
    return dnsCache.ips;
  }
  let ips: string[] = [];
  let cfErr: unknown;
  try {
    ips = await resolveViaServer('1.1.1.1', hostname);
  } catch (err) {
    cfErr = err;
  }
  if (ips.length === 0) {
    try {
      ips = await resolveViaServer('8.8.8.8', hostname);
    } catch (gErr) {
      throw new Error(
        `DNS resolution failed for ${hostname}: ${cfErr instanceof Error ? cfErr.message : String(cfErr)} / ${gErr instanceof Error ? gErr.message : String(gErr)}`,
      );
    }
  }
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
          if (options.all) {
            callback(null, ips.map((address) => ({ address, family: 4 })));
          } else {
            callback(null, ips[0], 4);
          }
        })
        .catch((err: unknown) => {
          callback(err instanceof Error ? err : new Error(String(err)), '', 4);
        });
    },
  },
});

function getTmdbTokenOrFail(): string {
  const token = process.env.TMDB_TOKEN?.trim() ?? '';
  if (!token) {
    throw new Error('TMDB_TOKEN missing in .env.');
  }
  return token;
}

async function fetchJsonWithBackoff<T>(
  url: string,
  token: string,
  label: string,
  retries = 4,
): Promise<T | null> {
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
        const delayMs = 800 * Math.pow(2, attempt - 1);
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} on ${label}`);
      }
      const ct = res.headers.get('content-type') ?? '';
      if (!ct.toLowerCase().includes('json')) {
        throw new Error(`Non-JSON response on ${label}: ${ct}`);
      }
      return (await res.json()) as T;
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        const delayMs = 800 * Math.pow(2, attempt - 1);
        await new Promise((r) => setTimeout(r, delayMs));
      }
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
  adult?: boolean;
  character?: string;
  order?: number;
  vote_count?: number;
  backdrop_path?: string | null;
  poster_path?: string | null;
}

interface CachedPersonCreditsEntry {
  tmdbPersonId: number;
  fetchedAt: number;
  cast: TmdbPersonCastCredit[];
}

interface CachedFilmSeedEntry {
  tmdbId: number;
  imdbId?: string;
  title?: string;
  year?: number;
  backdropPath?: string | null;
  posterPath?: string | null;
}

function isActingFeatureCredit(credit: TmdbPersonCastCredit): boolean {
  if (!credit || !credit.id || credit.adult) return false;
  if (!credit.release_date || credit.release_date.length < 4) return false;
  const year = Number.parseInt(credit.release_date.slice(0, 4), 10);
  if (!Number.isFinite(year) || year < 1930 || year > 2026) return false;
  const ch = (credit.character ?? '').trim().toLowerCase();
  if (ch && /\b(self|archive footage|uncredited|host|anchor|narrator|guest)\b/.test(ch)) {
    return false;
  }
  return true;
}

async function streamImdbRatingsForIds(
  wantedImdbIds: Set<string>,
): Promise<Map<string, { averageRating: number; numVotes: number }>> {
  if (!fs.existsSync(IMDB_RATINGS_PATH)) {
    throw new Error(`IMDb dataset missing at ${IMDB_RATINGS_PATH}`);
  }
  const map = new Map<string, { averageRating: number; numVotes: number }>();
  if (wantedImdbIds.size === 0) return map;

  const stream = fs.createReadStream(IMDB_RATINGS_PATH).pipe(zlib.createGunzip());
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let isHeader = true;

  for await (const line of rl) {
    if (isHeader) {
      isHeader = false;
      continue;
    }
    const tab1 = line.indexOf('\t');
    if (tab1 === -1) continue;
    const tconst = line.slice(0, tab1);
    if (!wantedImdbIds.has(tconst)) continue;

    const tab2 = line.indexOf('\t', tab1 + 1);
    if (tab2 === -1) continue;
    const rating = Number.parseFloat(line.slice(tab1 + 1, tab2));
    const votes = Number.parseInt(line.slice(tab2 + 1), 10);
    if (Number.isFinite(rating) && rating > 0 && Number.isFinite(votes) && votes > 0) {
      map.set(tconst, { averageRating: rating, numVotes: votes });
    }
  }
  return map;
}

async function runPool<T>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>,
  onCheckpoint?: (done: number, total: number) => Promise<void>,
): Promise<void> {
  let cursor = 0;
  let completed = 0;

  async function next(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx], idx);
      completed += 1;
      if (onCheckpoint && (completed % 25 === 0 || completed === items.length)) {
        await onCheckpoint(completed, items.length);
      }
      // Gentle pacing to avoid TMDB rate bursts
      await new Promise((r) => setTimeout(r, 40));
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, () => next()));
}

async function main(): Promise<void> {
  const token = getTmdbTokenOrFail();
  const heroines = await loadJson<HeroinePublic[]>(PUBLIC_HEROINES_PATH, []);
  if (heroines.length === 0) {
    throw new Error('public/heroines.json is empty or missing.');
  }

  const seedCache = await loadJson<{ tmdbById?: Record<string, CachedFilmSeedEntry> }>(
    FILM_CACHE_PATH,
    {},
  );
  const creditsCache = await loadJson<Record<string, { imdbId?: string }>>(CREDITS_CACHE_PATH, {});
  const personCreditsCache = await loadJson<Record<string, CachedPersonCreditsEntry>>(
    PERSON_CREDITS_CACHE_PATH,
    {},
  );
  const externalIdsCache = await loadJson<Record<string, string | null>>(
    MOVIE_EXTERNAL_IDS_CACHE_PATH,
    {},
  );

  // Pre-seed known TMDB -> IMDb mappings from seed-cache.json & credits-cache.json
  for (const [mid, m] of Object.entries(seedCache.tmdbById ?? {})) {
    if (m.imdbId && externalIdsCache[mid] === undefined) {
      externalIdsCache[mid] = m.imdbId;
    }
  }
  for (const [mid, c] of Object.entries(creditsCache)) {
    if (c.imdbId && externalIdsCache[mid] === undefined) {
      externalIdsCache[mid] = c.imdbId;
    }
  }

  // Phase 1: Fetch missing /person/{id}/movie_credits for all 300 heroines
  const missingPersonCredits = heroines.filter((h) => !personCreditsCache[String(h.tmdbPersonId)]);
  console.log(
    `[Phase 1] Heroines needing TMDB movie_credits fetch: ${missingPersonCredits.length} / ${heroines.length}`,
  );
  if (missingPersonCredits.length > 0) {
    await runPool(
      missingPersonCredits,
      8,
      async (h) => {
        const res = await fetchJsonWithBackoff<{ cast?: TmdbPersonCastCredit[] }>(
          `${TMDB_BASE}/person/${h.tmdbPersonId}/movie_credits?language=en-US`,
          token,
          `person/${h.tmdbPersonId}/movie_credits`,
        );
        if (res) {
          personCreditsCache[String(h.tmdbPersonId)] = {
            tmdbPersonId: h.tmdbPersonId,
            fetchedAt: Date.now(),
            cast: res.cast ?? [],
          };
        }
      },
      async (done, total) => {
        console.log(`  Fetched person movie_credits: ${done} / ${total}`);
        await saveJson(PERSON_CREDITS_CACHE_PATH, personCreditsCache);
      },
    );
    await saveJson(PERSON_CREDITS_CACHE_PATH, personCreditsCache);
  }

  // Phase 2: Collect deduplicated candidate movies across all 300 heroines.
  // Prioritize top acting credits by vote_count (up to 40 per heroine in pass 1 to cover all plausible >=1,000 IMDb vote films).
  const candidateMovieIds = new Set<number>();
  const creditsByHeroineId = new Map<string, TmdbPersonCastCredit[]>();

  for (const h of heroines) {
    const entry = personCreditsCache[String(h.tmdbPersonId)];
    const seenMovie = new Set<number>();
    const acting = (entry?.cast ?? [])
      .filter(isActingFeatureCredit)
      .filter((c) => {
        if (seenMovie.has(c.id)) return false;
        seenMovie.add(c.id);
        return true;
      })
      .sort((a, b) => (b.vote_count ?? 0) - (a.vote_count ?? 0));

    creditsByHeroineId.set(h.id, acting);
    // Include ALL lead-billed credits (order <= 3) so veterans/regional actors aren't clipped,
    // plus top vote_count wider credits for diagnostic reporting.
    const leadAll = acting.filter((c) => (c.order ?? 99) <= 3);
    for (const c of leadAll) {
      candidateMovieIds.add(c.id);
    }
    for (const c of acting.slice(0, 35)) {
      candidateMovieIds.add(c.id);
    }
  }

  const missingExternalIds = [...candidateMovieIds].filter(
    (id) => externalIdsCache[String(id)] === undefined,
  );
  console.log(
    `[Phase 2] Unique candidate films: ${candidateMovieIds.size}; missing external_ids: ${missingExternalIds.length}`,
  );
  if (missingExternalIds.length > 0) {
    await runPool(
      missingExternalIds,
      10,
      async (movieId) => {
        const res = await fetchJsonWithBackoff<{ imdb_id?: string | null }>(
          `${TMDB_BASE}/movie/${movieId}/external_ids`,
          token,
          `movie/${movieId}/external_ids`,
        );
        externalIdsCache[String(movieId)] = res?.imdb_id?.trim() || null;
      },
      async (done, total) => {
        if (done % 150 === 0 || done === total) {
          console.log(`  Fetched movie external_ids: ${done} / ${total}`);
          await saveJson(MOVIE_EXTERNAL_IDS_CACHE_PATH, externalIdsCache);
        }
      },
    );
    await saveJson(MOVIE_EXTERNAL_IDS_CACHE_PATH, externalIdsCache);
  }

  // Phase 3: Stream IMDb title.ratings.tsv.gz once for all resolved IMDb IDs
  const allImdbIds = new Set<string>();
  for (const imdbId of Object.values(externalIdsCache)) {
    if (imdbId) allImdbIds.add(imdbId);
  }
  console.log(`[Phase 3] Matching ${allImdbIds.size} IMDb title IDs against title.ratings.tsv.gz...`);
  const imdbRatings = await streamImdbRatingsForIds(allImdbIds);
  console.log(`  Matched ${imdbRatings.size} IMDb title ratings.`);

  // Phase 4: Score every heroine using exact computeCareerScore formula
  const ratingsOut: Record<string, HeroinePrivateRating> = {};
  const unresolved: {
    id: string;
    name: string;
    industry: string;
    leadQualifyingCount: number;
    allCastQualifyingCount: number;
    allCastScore: number | null;
  }[] = [];

  const scoringSummary = {
    strictLeadCount: 0, // order <= 3 (>= 5 qualifying films)
    extendedCastUsed: 0, // fallback only if we track separately — NOT auto-mixed without check
  };

  for (const h of heroines) {
    const acting = creditsByHeroineId.get(h.id) ?? [];

    const buildQualifying = (filterFn: (c: TmdbPersonCastCredit) => boolean) => {
      const seenImdb = new Set<string>();
      const out: Pick<QualifyingLeadFilm, 'title' | 'year' | 'imdbRating' | 'numVotes' | 'backdropPath'>[] = [];
      for (const c of acting) {
        if (!filterFn(c)) continue;
        const imdbId = externalIdsCache[String(c.id)];
        if (!imdbId || seenImdb.has(imdbId)) continue;
        const ratingRec = imdbRatings.get(imdbId);
        if (!ratingRec || ratingRec.numVotes < MIN_HEROINE_IMDB_VOTES) continue;
        seenImdb.add(imdbId);
        const year = c.release_date ? Number.parseInt(c.release_date.slice(0, 4), 10) || 2000 : 2000;
        out.push({
          title: c.title || c.original_title || imdbId,
          year,
          imdbRating: ratingRec.averageRating,
          numVotes: ratingRec.numVotes,
          backdropPath: c.backdrop_path ?? null,
        });
      }
      return out;
    };

    const strictLeadFilms = buildQualifying((c) => (c.order ?? 99) <= 3);
    const strictScore = computeCareerScore(strictLeadFilms);

    if (strictScore) {
      scoringSummary.strictLeadCount += 1;
      ratingsOut[h.id] = {
        careerScore: strictScore.careerScore,
        bestFilmTitle: strictScore.bestFilm.title,
        bestFilmYear: strictScore.bestFilm.year,
        bestFilmRating: strictScore.bestFilm.imdbRating,
      };
    } else {
      const allCastFilms = buildQualifying(() => true);
      const allScore = computeCareerScore(allCastFilms);
      unresolved.push({
        id: h.id,
        name: h.name,
        industry: h.primaryIndustry,
        leadQualifyingCount: strictLeadFilms.length,
        allCastQualifyingCount: allCastFilms.length,
        allCastScore: allScore?.careerScore ?? null,
      });
    }
  }

  await saveJson(PRIVATE_HEROINE_RATINGS_PATH, ratingsOut);

  // Build concise Markdown report (names & counts only; keep private Career Scores out of reports/ or clearly mark private)
  const lines: string[] = [
    '# Heroine Career Score Generation Report',
    '',
    `- **Total heroines in \`public/heroines.json\`:** ${heroines.length}`,
    `- **Scored via strict lead billing (\`order <= 3\`, \`>= ${MIN_QUALIFYING_LEAD_FILMS}\` films with \`>= ${MIN_HEROINE_IMDB_VOTES}\` IMDb votes):** ${scoringSummary.strictLeadCount}`,
    `- **Unresolved under \`order <= 3\` threshold:** ${unresolved.length}`,
    `- **Candidate unique films resolved:** ${candidateMovieIds.size}`,
    `- **IMDb \`title.ratings.tsv.gz\` matches:** ${imdbRatings.size}`,
    '',
    '## Unresolved Heroines (No Fabricated Scores Written)',
    '',
    '| ID | Name | Primary Industry | Lead Qualifying (`order <= 3`) | All Cast Qualifying |',
    '| :--- | :--- | :--- | :---: | :---: |',
    ...unresolved.map(
      (u) =>
        `| ${u.id} | ${u.name} | ${u.industry} | ${u.leadQualifyingCount} | ${u.allCastQualifyingCount} |`,
    ),
    '',
  ];
  await fsp.mkdir(path.dirname(REPORT_PATH), { recursive: true });
  await fsp.writeFile(REPORT_PATH, lines.join('\n'), 'utf8');

  console.log(`\n=== Career Score Generation Summary ===`);
  console.log(`  Scored (strict lead order <= 3): ${scoringSummary.strictLeadCount} / ${heroines.length}`);
  console.log(`  Unresolved (< 5 qualifying lead films): ${unresolved.length}`);
  if (unresolved.length > 0) {
    console.log(`  Unresolved recoverable if wider cast credits included: ${unresolved.filter((u) => u.allCastScore !== null).length}`);
  }
  console.log(`  Written private dataset to ${path.relative(ROOT, PRIVATE_HEROINE_RATINGS_PATH)}`);
  console.log(`  Written summary report to ${path.relative(ROOT, REPORT_PATH)}`);

  await tmdbDispatcher.close();
}

main().catch(async (err) => {
  console.error('[RATINGS BUILD ERROR]', err instanceof Error ? err.message : String(err));
  await tmdbDispatcher.close();
  process.exit(1);
});
