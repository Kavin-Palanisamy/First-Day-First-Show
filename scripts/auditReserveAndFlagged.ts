import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { createReadStream } from 'node:fs';
import {
  computeCareerScore,
  MIN_HEROINE_IMDB_VOTES,
  MIN_QUALIFYING_LEAD_FILMS,
} from '../src/engine/heroineRules.js';
import type { HeroinePrivateRating, HeroinePublic, Industry } from '../src/engine/heroineTypes.js';

const ROOT = process.cwd();
const CACHE_DIR = path.join(ROOT, '.seed-cache');
const STAGED_DIR = path.join(CACHE_DIR, 'staged-catalogue');

const ISO_TO_INDUSTRY: Record<string, Industry> = {
  ta: 'Tamil',
  te: 'Telugu',
  ml: 'Malayalam',
  kn: 'Kannada',
  hi: 'Hindi',
  bn: 'Bengali',
  mr: 'Marathi',
  pa: 'Punjabi',
  gu: 'Gujarati',
  or: 'Odia',
  as: 'Assamese',
};


interface TmdbPersonCastCredit {
  id: number;
  title?: string;
  original_title?: string;
  original_language?: string;
  release_date?: string;
  adult?: boolean;
  order?: number;
}

interface PersonCacheEntry {
  tmdbPersonId: number;
  imdbNameId: string | null;
  name: string;
  gender: number;
  popularity: number;
  profilePath: string | null;
}

const EXCLUDED_TMDB_IDS = new Set<number>([80385, 2037360]);

function isActingFeatureCredit(c: TmdbPersonCastCredit): boolean {
  if (c.adult) return false;
  if (!c.release_date || c.release_date.length < 4) return false;
  const year = Number.parseInt(c.release_date.slice(0, 4), 10);
  if (!Number.isFinite(year) || year < 1930 || year > 2026) return false;
  return true;
}

function normalizePersonName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

async function loadJson<T>(filePath: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

async function streamImdbRatingsForIds(neededIds: Set<string>): Promise<Map<string, { averageRating: number; numVotes: number }>> {
  const map = new Map<string, { averageRating: number; numVotes: number }>();
  const stream = createReadStream(path.join(CACHE_DIR, 'title.ratings.tsv.gz')).pipe(zlib.createGunzip());
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let isHeader = true;
  for await (const line of rl) {
    if (isHeader) {
      isHeader = false;
      continue;
    }
    const t1 = line.indexOf('\t');
    if (t1 === -1) continue;
    const tconst = line.slice(0, t1);
    if (!neededIds.has(tconst)) continue;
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

interface FilmBreakdown {
  tmdbPersonId: number;
  name: string;
  tamil: number;
  telugu: number;
  malayalam: number;
  kannada: number;
  hindi: number;
  bengali: number;
  marathi: number;
  otherIndian: number;
  southTotal: number;
  restTotal: number;
  indianTotal: number;
  southPct: number;
  classification: 'South India' | 'Rest of India' | 'AMBIGUOUS (50/50)';
  careerScore: number;
  nonIndianQualifying: number;
}

async function main() {
  const activeHeroines = await loadJson<HeroinePublic[]>(path.join(ROOT, 'public', 'heroines.json'), []);
  const activeRatings = await loadJson<Record<string, HeroinePrivateRating>>(
    path.join(ROOT, 'netlify', 'functions', 'heroine-ratings.json'),
    {},
  );
  const stagedHeroines = await loadJson<HeroinePublic[]>(path.join(STAGED_DIR, 'proposed-heroines.json'), []);

  const personsCache = await loadJson<Record<string, PersonCacheEntry>>(path.join(CACHE_DIR, 'persons-cache.json'), {});
  const personCreditsCache = await loadJson<Record<string, { tmdbPersonId: number; cast: TmdbPersonCastCredit[] }>>(
    path.join(CACHE_DIR, 'heroine-person-credits-cache.json'),
    {},
  );
  const externalIdsCache = await loadJson<Record<string, string | null>>(
    path.join(CACHE_DIR, 'movie-external-ids-cache.json'),
    {},
  );
  const searchCache = await loadJson<Record<string, number[]>>(path.join(CACHE_DIR, 'heroine-search-cache.json'), {});
  const creditsCache = await loadJson<Record<string, { top3Women?: { tmdbPersonId: number }[] }>>(
    path.join(CACHE_DIR, 'credits-cache.json'),
    {},
  );
  const prevResearch = await loadJson<{
    selected?: { tmdbPersonId: number }[];
    surplusQualified?: { tmdbPersonId: number }[];
  }>(path.join(CACHE_DIR, 'heroine-replacement-candidates.json'), {});

  const verifiedExistingIds = new Set<number>(
    activeHeroines.filter((h) => Boolean(activeRatings[h.id])).map((h) => h.tmdbPersonId),
  );
  const stagedIds = new Set<number>(stagedHeroines.map((h) => h.tmdbPersonId));

  const candidateIds = new Set<number>();
  for (const item of prevResearch.selected ?? []) candidateIds.add(item.tmdbPersonId);
  for (const item of prevResearch.surplusQualified ?? []) candidateIds.add(item.tmdbPersonId);
  for (const ids of Object.values(searchCache)) for (const id of ids) candidateIds.add(id);
  for (const p of Object.values(personsCache)) if (p && p.gender === 1) candidateIds.add(p.tmdbPersonId);
  for (const c of Object.values(creditsCache)) for (const w of c.top3Women ?? []) candidateIds.add(w.tmdbPersonId);

  const allImdbIds = new Set<string>();
  for (const id of Object.values(externalIdsCache)) if (id) allImdbIds.add(id);
  const imdbRatings = await streamImdbRatingsForIds(allImdbIds);

  const existingVerifiedImdb = new Set<string>();
  const existingVerifiedNames = new Set<string>();
  for (const h of activeHeroines) {
    if (!activeRatings[h.id]) continue;
    if (h.imdbNameId) existingVerifiedImdb.add(h.imdbNameId);
    existingVerifiedNames.add(normalizePersonName(h.name));
  }

  function analyzeCandidate(pid: number): FilmBreakdown | null {
    const p = personsCache[String(pid)];
    const pc = personCreditsCache[String(pid)];
    if (!p || !pc || p.gender !== 1 || !p.profilePath || !p.imdbNameId) return null;

    const allLeadCast = pc.cast.filter((c) => isActingFeatureCredit(c) && (c.order ?? 99) <= 3);
    const seenMovie = new Set<number>();
    const seenImdbTitle = new Set<string>();
    const qualifying: {
      tmdbMovieId: number;
      imdbId: string;
      title: string;
      year: number;
      imdbRating: number;
      numVotes: number;
      backdropPath: string | null;
      lang: string;
    }[] = [];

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
        backdropPath: null,
      });
    }

    const indianQualifying = qualifying.filter((f) => Boolean(ISO_TO_INDUSTRY[f.lang]));
    if (qualifying.length < MIN_QUALIFYING_LEAD_FILMS || indianQualifying.length < 3) return null;

    const scoreRes = computeCareerScore(qualifying);
    if (!scoreRes) return null;

    let tamil = 0;
    let telugu = 0;
    let malayalam = 0;
    let kannada = 0;
    let hindi = 0;
    let bengali = 0;
    let marathi = 0;
    let otherIndian = 0;

    for (const f of indianQualifying) {
      const ind = ISO_TO_INDUSTRY[f.lang]!;
      if (ind === 'Tamil') tamil += 1;
      else if (ind === 'Telugu') telugu += 1;
      else if (ind === 'Malayalam') malayalam += 1;
      else if (ind === 'Kannada') kannada += 1;
      else if (ind === 'Hindi') hindi += 1;
      else if (ind === 'Bengali') bengali += 1;
      else if (ind === 'Marathi') marathi += 1;
      else otherIndian += 1;
    }

    const southTotal = tamil + telugu + malayalam + kannada;
    const restTotal = hindi + bengali + marathi + otherIndian;
    const indianTotal = southTotal + restTotal;
    const southPct = indianTotal > 0 ? Math.round((southTotal / indianTotal) * 1000) / 10 : 0;

    let classification: FilmBreakdown['classification'];
    if (southTotal > restTotal) classification = 'South India';
    else if (restTotal > southTotal) classification = 'Rest of India';
    else classification = 'AMBIGUOUS (50/50)';

    return {
      tmdbPersonId: pid,
      name: p.name,
      tamil,
      telugu,
      malayalam,
      kannada,
      hindi,
      bengali,
      marathi,
      otherIndian,
      southTotal,
      restTotal,
      indianTotal,
      southPct,
      classification,
      careerScore: scoreRes.careerScore,
      nonIndianQualifying: qualifying.length - indianQualifying.length,
    };
  }

  // 1. Analyze the 5 previously flagged cross-industry candidates
  const FLAGGED_IDS = [94567, 230024, 1065777, 229116, 237644];
  const flaggedResults = FLAGGED_IDS.map((id) => analyzeCandidate(id)).filter((x): x is FilmBreakdown => x !== null);

  // 2. Analyze all 70 unused verified reserve candidates (valid, not in active 194, not in staged 279)
  const seenImdb = new Set<string>(existingVerifiedImdb);
  const seenNames = new Set<string>(existingVerifiedNames);
  for (const h of stagedHeroines) {
    if (h.imdbNameId) seenImdb.add(h.imdbNameId);
    seenNames.add(normalizePersonName(h.name));
  }

  const reserveResults: FilmBreakdown[] = [];
  for (const pid of candidateIds) {
    if (verifiedExistingIds.has(pid) || stagedIds.has(pid) || EXCLUDED_TMDB_IDS.has(pid)) continue;
    const p = personsCache[String(pid)];
    if (!p || !p.imdbNameId) continue;
    if (seenImdb.has(p.imdbNameId) || seenNames.has(normalizePersonName(p.name))) continue;
    const res = analyzeCandidate(pid);
    if (!res) continue;
    seenImdb.add(p.imdbNameId);
    seenNames.add(normalizePersonName(p.name));
    reserveResults.push(res);
  }

  const southInReserve = reserveResults.filter((r) => r.classification === 'South India');
  const ambiguousInReserve = reserveResults.filter((r) => r.classification === 'AMBIGUOUS (50/50)');
  const restInReserve = reserveResults.filter((r) => r.classification === 'Rest of India');

  console.log(`Flagged audited: ${flaggedResults.length}`);
  for (const f of flaggedResults) {
    console.log(
      `  [Flagged] ${f.name} (${f.tmdbPersonId}): T=${f.tamil} Te=${f.telugu} M=${f.malayalam} K=${f.kannada} | H=${f.hindi} B=${f.bengali} Ma=${f.marathi} O=${f.otherIndian} -> ${f.southTotal}S/${f.restTotal}R (${f.southPct}% South) => ${f.classification}`,
    );
  }

  console.log(`\nReserve pool audited: ${reserveResults.length}`);
  console.log(`  South India (>50%): ${southInReserve.length}`);
  console.log(`  AMBIGUOUS (50/50):  ${ambiguousInReserve.length}`);
  console.log(`  Rest of India (>50%): ${restInReserve.length}`);

  const lines: string[] = [
    '# Reserve Pool & Cross-Industry Audit Report',
    '',
    '## Summary',
    '',
    `- **Reserve Candidates Audited:** ${reserveResults.length}`,
    `- **Reserve Classified as South India (>50%):** ${southInReserve.length}`,
    `- **Reserve Classified as AMBIGUOUS (50/50):** ${ambiguousInReserve.length}`,
    `- **Reserve Classified as Rest of India (>50%):** ${restInReserve.length}`,
    '',
    '## 5 Previously Flagged Cross-Industry Candidates',
    '',
    '| Name | TMDB ID | Tamil | Telugu | Malayalam | Kannada | Hindi | Bengali | Marathi | Other | South / Rest | South % | Strict >50% Classification |',
    '| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |',
    ...flaggedResults.map(
      (r) =>
        `| ${r.name} | \`${r.tmdbPersonId}\` | ${r.tamil} | ${r.telugu} | ${r.malayalam} | ${r.kannada} | ${r.hindi} | ${r.bengali} | ${r.marathi} | ${r.otherIndian} | ${r.southTotal}S / ${r.restTotal}R | ${r.southPct}% | **${r.classification}** |`,
    ),
    '',
    '## Complete Reserve Pool Breakdown (All 70 Candidates)',
    '',
    '| # | Name | TMDB ID | Tamil | Telugu | Malayalam | Kannada | Hindi | Bengali | Marathi | Other | South / Rest | South % | Classification |',
    '| :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |',
    ...reserveResults.map(
      (r, idx) =>
        `| ${idx + 1} | ${r.name} | \`${r.tmdbPersonId}\` | ${r.tamil} | ${r.telugu} | ${r.malayalam} | ${r.kannada} | ${r.hindi} | ${r.bengali} | ${r.marathi} | ${r.otherIndian} | ${r.southTotal}S / ${r.restTotal}R | ${r.southPct}% | ${r.classification} |`,
    ),
  ];

  await fs.writeFile(path.join(STAGED_DIR, 'reserve-and-flagged-audit.md'), lines.join('\n'), 'utf8');
  console.log('Wrote .seed-cache/staged-catalogue/reserve-and-flagged-audit.md');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
