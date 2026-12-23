import 'dotenv/config';
import { execFile } from 'node:child_process';
import dns from 'node:dns';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { Agent, fetch as undiciFetch } from 'undici';
import {
  assignAuctionSet,
  classifyEra,
  computePopularityTier,
  isBlockedByRemovedList,
  normalizePersonName,
} from '../src/engine/heroineRules';
import type { HeroinePublic, Industry, RemovedBlocklist } from '../src/engine/heroineTypes';
import {
  EXTRA_HEROINE_DISCOVER_PASSES,
  HEROINE_POOL_TARGETS,
  INDUSTRY_TO_ISO,
} from './seedConfig';

const execFileAsync = promisify(execFile);

const ROOT = process.cwd();
const CACHE_DIR = path.join(ROOT, '.seed-cache');
const FILM_CACHE_PATH = path.join(CACHE_DIR, 'seed-cache.json');
const CREDITS_CACHE_PATH = path.join(CACHE_DIR, 'credits-cache.json');
const PERSONS_CACHE_PATH = path.join(CACHE_DIR, 'persons-cache.json');
const REMOVED_PATH = path.join(ROOT, 'removed.json');
const PUBLIC_HEROINES_PATH = path.join(ROOT, 'public', 'heroines.json');
const CONTACT_SHEET_PATH = path.join(ROOT, 'reports', 'heroine-contact-sheet.html');

const TMDB_BASE = 'https://api.themoviedb.org/3';
const TMDB_API_HOST = 'api.themoviedb.org';
const TMDB_IMG_W500 = 'https://image.tmdb.org/t/p/w500';

const DNS_TTL_MS = 5 * 60 * 1000;
let dnsCache: { ips: string[]; expiresAt: number } | null = null;

async function resolveViaServer(server: string, hostname: string): Promise<string[]> {
  try {
    const resolver = new dns.promises.Resolver();
    resolver.setServers([server]);
    const ips = await resolver.resolve4(hostname);
    if (ips.length > 0) return ips;
  } catch {
    // Fall back to OS DNS client query against the same explicit server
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
  let cloudflareErr: unknown;
  try {
    ips = await resolveViaServer('1.1.1.1', hostname);
  } catch (err) {
    cloudflareErr = err;
  }
  if (ips.length === 0) {
    try {
      ips = await resolveViaServer('8.8.8.8', hostname);
    } catch (googleErr) {
      throw new Error(
        `DNS resolution failed for ${hostname} via 1.1.1.1 (${cloudflareErr instanceof Error ? cloudflareErr.message : String(cloudflareErr)}) and 8.8.8.8 (${googleErr instanceof Error ? googleErr.message : String(googleErr)})`,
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

const INITIAL_SEED_CANDIDATES = [
  'Sai Pallavi',
  'Sreeleela',
  'Rashmika Mandanna',
  'Nayanthara',
  'Trisha Krishnan',
  'Samantha Ruth Prabhu',
  'Keerthy Suresh',
  'Anushka Shetty',
  'Pooja Hegde',
  'Tamannaah Bhatia',
  'Nivetha Thomas',
  'Aishwarya Lekshmi',
];

const ISO_TO_INDUSTRY: Record<string, Industry> = Object.fromEntries(
  Object.entries(INDUSTRY_TO_ISO).map(([ind, iso]) => [iso, ind as Industry]),
) as Record<string, Industry>;

interface CachedMovieEntry {
  tmdbId: number;
  imdbId: string;
  title: string;
  year: number;
  language: Industry;
}

interface TmdbCastCredit {
  id: number;
  name: string;
  gender: number;
  order: number;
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

function getTokenOrFail(): string {
  const token = process.env.TMDB_TOKEN?.trim() ?? '';
  if (!token) {
    console.error('[PROFILES ERROR] TMDB_TOKEN missing in .env.');
    process.exit(1);
  }
  return token;
}

async function fetchJsonOrThrow<T>(url: string, token: string, label: string, retries = 3): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await undiciFetch(url, {
        dispatcher: tmdbDispatcher,
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (res.status === 429) {
        await new Promise((r) => setTimeout(r, 1500 * attempt));
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status} on ${label}`);
      const ct = res.headers.get('content-type') ?? '';
      if (!ct.toLowerCase().includes('json')) {
        throw new Error(`Non-JSON response on ${label}: ${ct}`);
      }
      return (await res.json()) as T;
    } catch (err) {
      lastErr = err;
      if (attempt < retries) await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
  throw lastErr;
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

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function fetchPersonProfile(
  personId: number,
  token: string,
  cache: Record<string, CachedPersonProfile>,
): Promise<CachedPersonProfile | null> {
  if (cache[String(personId)]) return cache[String(personId)];
  try {
    const data = await fetchJsonOrThrow<{
      id: number;
      name: string;
      gender: number;
      popularity: number;
      profile_path: string | null;
      external_ids?: { imdb_id?: string | null };
      movie_credits?: {
        cast?: {
          release_date?: string;
          original_language?: string;
          adult?: boolean;
        }[];
      };
    }>(
      `${TMDB_BASE}/person/${personId}?append_to_response=external_ids,movie_credits`,
      token,
      `person ${personId}`,
    );

    const industryCounts: Partial<Record<Industry, number>> = {};
    const years: number[] = [];

    for (const credit of data.movie_credits?.cast ?? []) {
      if (credit.adult) continue;
      if (credit.release_date && credit.release_date.length >= 4) {
        const y = Number.parseInt(credit.release_date.slice(0, 4), 10);
        if (Number.isFinite(y) && y >= 1930 && y <= 2026) years.push(y);
      }
      const ind = credit.original_language ? ISO_TO_INDUSTRY[credit.original_language] : undefined;
      if (ind) industryCounts[ind] = (industryCounts[ind] ?? 0) + 1;
    }

    const record: CachedPersonProfile = {
      tmdbPersonId: data.id,
      imdbNameId: data.external_ids?.imdb_id?.trim() || null,
      name: data.name,
      gender: data.gender,
      popularity: data.popularity ?? 0,
      profilePath: data.profile_path ?? null,
      debutYear: years.length > 0 ? Math.min(...years) : null,
      industryCounts,
    };
    cache[String(personId)] = record;
    return record;
  } catch {
    return null;
  }
}

function buildRemoteContactSheetHtml(records: HeroinePublic[]): string {
  const cards = records
    .map((h) => {
      const remoteUrl = h.profilePath ? `${TMDB_IMG_W500}${h.profilePath}` : '';
      return `
    <figure class="card">
      <img src="${escapeHtml(remoteUrl)}" alt="${escapeHtml(h.name)}" loading="lazy" decoding="async" />
      <figcaption>
        <div class="name">${escapeHtml(h.name)}</div>
        <div class="meta">${escapeHtml(h.primaryIndustry)} • ${h.era} • ${h.debutYear}</div>
        <div class="id">TMDB #${h.tmdbPersonId}</div>
      </figcaption>
    </figure>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Indian Heroines Contact Sheet (${records.length})</title>
  <style>
    body { margin: 0; padding: 24px; background: #0E0B14; color: #F6F1E7; font-family: system-ui, sans-serif; }
    h1 { margin: 0 0 8px; color: #FFB000; text-transform: uppercase; letter-spacing: 0.04em; }
    p { margin: 0 0 20px; color: #A79FB5; font-size: 14px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 14px; }
    .card { margin: 0; background: #16121F; border: 1px solid #261F34; overflow: hidden; }
    .card img { width: 100%; aspect-ratio: 2 / 3; object-fit: cover; object-position: top; display: block; background: #0E0B14; }
    figcaption { padding: 8px; }
    .name { font-weight: 700; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .meta { font-size: 11px; color: #FFB000; margin-top: 2px; }
    .id { font-size: 10px; color: #A79FB5; margin-top: 2px; font-variant-numeric: tabular-nums; }
  </style>
</head>
<body>
  <h1>Indian Heroines Remote Contact Sheet (${records.length})</h1>
  <p>Images loaded directly from image.tmdb.org (w500). Zero local image files stored.</p>
  <main class="grid">
${cards}
  </main>
</body>
</html>`;
}

async function main() {
  const fromCacheOnly = process.argv.includes('--from-cache');
  const blocklist = await loadJson<RemovedBlocklist>(REMOVED_PATH, {
    imdbNameIds: [],
    tmdbPersonIds: [],
    names: [],
  });
  const personsCache = await loadJson<Record<string, CachedPersonProfile>>(PERSONS_CACHE_PATH, {});

  if (!fromCacheOnly) {
    const token = getTokenOrFail();
    await resolveTmdbIpv4(TMDB_API_HOST);
    await fetchJsonOrThrow(`${TMDB_BASE}/configuration`, token, 'TMDB /configuration');

    const filmCache = await loadJson<{ tmdbById: Record<string, CachedMovieEntry> }>(
      FILM_CACHE_PATH,
      { tmdbById: {} },
    );
    const creditsCache = await loadJson<
      Record<string, { tmdbId: number; top3Women: { tmdbPersonId: number; name: string }[] }>
    >(CREDITS_CACHE_PATH, {});

    const candidateIds = new Set<number>();
    for (const name of INITIAL_SEED_CANDIDATES) {
      const q = new URLSearchParams({ query: name, include_adult: 'false' });
      const search = await fetchJsonOrThrow<{
        results: { id: number; name: string; gender: number; known_for_department?: string }[];
      }>(`${TMDB_BASE}/search/person?${q.toString()}`, token, `search "${name}"`);
      const match =
        search.results.find((r) => r.gender === 1 && r.known_for_department === 'Acting') ??
        search.results.find((r) => r.gender === 1);
      if (match) candidateIds.add(match.id);
    }

    const indianSet = new Set<Industry>(Object.keys(INDUSTRY_TO_ISO) as Industry[]);
    const indianFilms = Object.values(filmCache.tmdbById).filter((m) => indianSet.has(m.language));
    for (let i = 0; i < indianFilms.length; i += 20) {
      const batch = indianFilms.slice(i, i + 20);
      await Promise.all(
        batch.map(async (film) => {
          if (!creditsCache[String(film.tmdbId)]) {
            try {
              const c = await fetchJsonOrThrow<{ cast?: TmdbCastCredit[] }>(
                `${TMDB_BASE}/movie/${film.tmdbId}/credits`,
                token,
                `credits ${film.tmdbId}`,
              );
              creditsCache[String(film.tmdbId)] = {
                tmdbId: film.tmdbId,
                top3Women: (c.cast ?? [])
                  .filter((m) => m.order <= 3 && m.gender === 1)
                  .map((m) => ({ tmdbPersonId: m.id, name: m.name })),
              };
            } catch {
              // ignore transient failure
            }
          }
          for (const w of creditsCache[String(film.tmdbId)]?.top3Women ?? []) {
            candidateIds.add(w.tmdbPersonId);
          }
        }),
      );
    }
    await saveJson(CREDITS_CACHE_PATH, creditsCache);

    for (const pass of EXTRA_HEROINE_DISCOVER_PASSES.slice(0, 6)) {
      const iso = INDUSTRY_TO_ISO[pass.industry];
      for (let page = 1; page <= Math.min(pass.maxPages, 4); page++) {
        try {
          const params = new URLSearchParams({
            include_adult: 'false',
            with_original_language: iso,
            'vote_count.gte': String(pass.minVotes),
            sort_by: 'vote_count.desc',
            page: String(page),
          });
          const disc = await fetchJsonOrThrow<{ results: { id: number }[]; total_pages: number }>(
            `${TMDB_BASE}/discover/movie?${params.toString()}`,
            token,
            `discover ${pass.industry} p${page}`,
          );
          await Promise.all(
            disc.results.map(async (item) => {
              if (!creditsCache[String(item.id)]) {
                try {
                  const c = await fetchJsonOrThrow<{ cast?: TmdbCastCredit[] }>(
                    `${TMDB_BASE}/movie/${item.id}/credits`,
                    token,
                    `credits ${item.id}`,
                  );
                  creditsCache[String(item.id)] = {
                    tmdbId: item.id,
                    top3Women: (c.cast ?? [])
                      .filter((m) => m.order <= 3 && m.gender === 1)
                      .map((m) => ({ tmdbPersonId: m.id, name: m.name })),
                  };
                } catch {
                  // ignore
                }
              }
              for (const w of creditsCache[String(item.id)]?.top3Women ?? []) {
                candidateIds.add(w.tmdbPersonId);
              }
            }),
          );
          if (page >= disc.total_pages) break;
        } catch {
          break;
        }
      }
    }
    await saveJson(CREDITS_CACHE_PATH, creditsCache);

    const ids = [...candidateIds];
    for (let i = 0; i < ids.length; i += 20) {
      await Promise.all(ids.slice(i, i + 20).map((id) => fetchPersonProfile(id, token, personsCache)));
    }
    await saveJson(PERSONS_CACHE_PATH, personsCache);
  }

  // Deduplicate & verify profilePath (no local image downloads, no HEAD timeout rejection)
  const validProfiles: CachedPersonProfile[] = [];
  const seenTmdb = new Set<number>();
  const seenImdb = new Set<string>();
  const seenNames = new Set<string>();
  let missingPhotoCount = 0;

  for (const p of Object.values(personsCache)) {
    if (!p || p.gender !== 1) continue;
    if (seenTmdb.has(p.tmdbPersonId)) continue;
    seenTmdb.add(p.tmdbPersonId);

    if (isBlockedByRemovedList(p, blocklist)) continue;
    if (!p.profilePath) {
      missingPhotoCount += 1;
      continue;
    }
    const entries = Object.entries(p.industryCounts).filter(([, c]) => (c ?? 0) > 0);
    if (entries.length === 0) continue;

    const normName = normalizePersonName(p.name);
    if ((p.imdbNameId && seenImdb.has(p.imdbNameId)) || seenNames.has(normName)) continue;

    if (p.imdbNameId) seenImdb.add(p.imdbNameId);
    seenNames.add(normName);
    validProfiles.push(p);
  }

  const pops = validProfiles.map((p) => p.popularity).sort((a, b) => a - b);
  const p55 = pops[Math.floor(pops.length * 0.55)] ?? 3;
  const p88 = pops[Math.floor(pops.length * 0.88)] ?? 8;

  const exported: HeroinePublic[] = [];
  const usedIds = new Set<number>();

  console.log('\n=== Exported Remote-Image Profile Counts ===');
  for (const cfg of HEROINE_POOL_TARGETS) {
    const matching = validProfiles
      .filter((p) => {
        if (usedIds.has(p.tmdbPersonId)) return false;
        const ranked = Object.entries(p.industryCounts).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0));
        const primary = ranked[0]?.[0] as Industry | undefined;
        return primary ? cfg.industries.includes(primary) : false;
      })
      .sort((a, b) => b.popularity - a.popularity);

    const chosen = matching.slice(0, cfg.target);
    for (const p of chosen) {
      usedIds.add(p.tmdbPersonId);
      const ranked = Object.entries(p.industryCounts)
        .filter(([, c]) => (c ?? 0) > 0)
        .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0));
      const primaryIndustry = ranked[0][0] as Industry;
      const alsoIn = ranked.slice(1).map(([ind]) => ind as Industry);
      const debutYear = p.debutYear ?? 2015;
      const era = classifyEra(debutYear);
      const popularityTier = computePopularityTier(p.popularity, p55, p88);
      const set = assignAuctionSet({ popularityTier, era, primaryIndustry, alsoIn });

      exported.push({
        id: String(p.tmdbPersonId),
        tmdbPersonId: p.tmdbPersonId,
        imdbNameId: p.imdbNameId ?? '',
        name: p.name,
        profilePath: p.profilePath,
        primaryIndustry,
        alsoIn,
        era,
        debutYear,
        set,
        knownFor: [],
        backdrop: null,
        popularityTier,
      });
    }
    const status = chosen.length < cfg.target ? ` [SHORT BY ${cfg.target - chosen.length}]` : ' [TARGET MET]';
    console.log(`  ${cfg.group.padEnd(10)} ${String(chosen.length).padStart(3)} / ${String(cfg.target).padEnd(3)} (available: ${matching.length})${status}`);
  }

  await fs.mkdir(path.dirname(PUBLIC_HEROINES_PATH), { recursive: true });
  await fs.writeFile(PUBLIC_HEROINES_PATH, JSON.stringify(exported, null, 2), 'utf8');
  await fs.mkdir(path.dirname(CONTACT_SHEET_PATH), { recursive: true });
  await fs.writeFile(CONTACT_SHEET_PATH, buildRemoteContactSheetHtml(exported), 'utf8');

  console.log(`\nSaved ${exported.length} remote-image profiles to public/heroines.json (no image files downloaded).`);
  console.log(`Missing profile_path excluded: ${missingPhotoCount}`);
  console.log(`Remote contact sheet written to reports/heroine-contact-sheet.html`);
  await tmdbDispatcher.close();
}

main().catch(async (err) => {
  console.error('[PROFILES ERROR]', err instanceof Error ? err.message : String(err));
  await tmdbDispatcher.close();
  process.exit(1);
});
