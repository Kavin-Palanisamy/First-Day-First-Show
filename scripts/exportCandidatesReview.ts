import fs from 'node:fs/promises';
import path from 'node:path';
import {
  classifyEra,
  isBlockedByRemovedList,
  normalizePersonName,
} from '../src/engine/heroineRules';
import type { Industry, RemovedBlocklist } from '../src/engine/heroineTypes';
import { HEROINE_POOL_TARGETS } from './seedConfig';

const ROOT = process.cwd();
const PERSONS_CACHE_PATH = path.join(ROOT, '.seed-cache', 'persons-cache.json');
const REMOVED_PATH = path.join(ROOT, 'removed.json');
const OUT_MD = path.join(ROOT, 'reports', 'heroine-candidates-review.md');
const OUT_CSV = path.join(ROOT, 'reports', 'heroine-candidates-review.csv');

const TMDB_IMG_H632 = 'https://image.tmdb.org/t/p/h632';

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

function csvEscape(value: string | number | null | undefined): string {
  const s = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

async function probeImageHead(
  url: string,
): Promise<{ ok: boolean; status: number; bytes: number | null; contentType: string }> {
  try {
    const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(10_000) });
    const len = Number.parseInt(res.headers.get('content-length') ?? '', 10);
    const ct = res.headers.get('content-type') ?? '';
    return {
      ok: res.ok && ct.toLowerCase().startsWith('image/'),
      status: res.status,
      bytes: Number.isFinite(len) && len > 0 ? len : null,
      contentType: ct,
    };
  } catch {
    return { ok: false, status: 0, bytes: null, contentType: '' };
  }
}

async function main() {
  const rawPersons = JSON.parse(await fs.readFile(PERSONS_CACHE_PATH, 'utf8')) as Record<
    string,
    CachedPersonProfile
  >;
  let blocklist: RemovedBlocklist = { imdbNameIds: [], tmdbPersonIds: [], names: [] };
  try {
    blocklist = JSON.parse(await fs.readFile(REMOVED_PATH, 'utf8')) as RemovedBlocklist;
  } catch {
    // default empty
  }

  const allRecords = Object.values(rawPersons);
  const seenTmdbIds = new Set<number>();
  const seenImdbIds = new Set<string>();
  const seenNames = new Set<string>();

  let duplicatesRemoved = 0;
  let withoutPhotoCount = 0;
  let blockedCount = 0;
  let nonFemaleOrNoCredits = 0;

  const uniqueWithPhoto: {
    person: CachedPersonProfile;
    primaryIndustry: Industry;
    alsoIn: Industry[];
    totalCredits: number;
    era: string;
  }[] = [];

  for (const p of allRecords) {
    if (seenTmdbIds.has(p.tmdbPersonId)) {
      duplicatesRemoved += 1;
      continue;
    }
    seenTmdbIds.add(p.tmdbPersonId);

    if (p.gender !== 1) {
      nonFemaleOrNoCredits += 1;
      continue;
    }

    const entries = Object.entries(p.industryCounts)
      .filter(([, c]) => (c ?? 0) > 0)
      .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0));
    if (entries.length === 0) {
      nonFemaleOrNoCredits += 1;
      continue;
    }

    if (isBlockedByRemovedList(p, blocklist)) {
      blockedCount += 1;
      continue;
    }

    const normName = normalizePersonName(p.name);
    if ((p.imdbNameId && seenImdbIds.has(p.imdbNameId)) || seenNames.has(normName)) {
      duplicatesRemoved += 1;
      continue;
    }

    if (!p.profilePath) {
      withoutPhotoCount += 1;
      continue;
    }

    if (p.imdbNameId) seenImdbIds.add(p.imdbNameId);
    seenNames.add(normName);

    const primaryIndustry = entries[0][0] as Industry;
    const alsoIn = entries.slice(1).map(([ind]) => ind as Industry);
    const totalCredits = entries.reduce((sum, [, c]) => sum + (c ?? 0), 0);
    const era = p.debutYear ? classifyEra(p.debutYear) : 'Unknown';

    uniqueWithPhoto.push({ person: p, primaryIndustry, alsoIn, totalCredits, era });
  }

  // Select up to target per group (70% South 210 / 30% Rest 90)
  const selected: typeof uniqueWithPhoto = [];
  const usedTmdb = new Set<number>();
  const industryStats: { group: string; target: number; selected: number; available: number }[] = [];

  for (const cfg of HEROINE_POOL_TARGETS) {
    const matching = uniqueWithPhoto
      .filter((item) => !usedTmdb.has(item.person.tmdbPersonId) && cfg.industries.includes(item.primaryIndustry))
      .sort((a, b) => b.person.popularity - a.person.popularity);

    const chosen = matching.slice(0, cfg.target);
    for (const item of chosen) {
      usedTmdb.add(item.person.tmdbPersonId);
      selected.push(item);
    }

    industryStats.push({
      group: cfg.group,
      target: cfg.target,
      selected: chosen.length,
      available: matching.length,
    });
  }

  // HEAD-check every selected h632 portrait URL (no image downloads!)
  console.log(`Checking HEAD accessibility for ${selected.length} h632 TMDB portrait URLs...`);
  const headResults = new Map<number, { ok: boolean; status: number; bytes: number | null }>();
  let totalEstimatedBytes = 0;
  let accessibleCount = 0;
  let inaccessibleCount = 0;

  for (let i = 0; i < selected.length; i += 25) {
    const batch = selected.slice(i, i + 25);
    const out = await Promise.all(
      batch.map((item) => probeImageHead(`${TMDB_IMG_H632}${item.person.profilePath}`)),
    );
    for (let j = 0; j < batch.length; j++) {
      const id = batch[j].person.tmdbPersonId;
      const r = out[j];
      headResults.set(id, { ok: r.ok, status: r.status, bytes: r.bytes });
      if (r.ok) {
        accessibleCount += 1;
        totalEstimatedBytes += r.bytes ?? 52_000;
      } else {
        inaccessibleCount += 1;
      }
    }
  }

  // Write CSV
  const csvRows: string[] = [
    [
      'Serial No',
      'Heroine Name',
      'TMDB Person ID',
      'IMDb Name ID',
      'Primary Industry',
      'Other Industries',
      'Era',
      'Debut Year',
      'Verified Acting Credits',
      'Photo Status',
      'Est Bytes',
    ].join(','),
  ];

  selected.forEach((item, idx) => {
    const hr = headResults.get(item.person.tmdbPersonId);
    const photoStatus = hr?.ok ? `Available (HTTP ${hr.status})` : `Inaccessible (HTTP ${hr?.status ?? 0})`;
    csvRows.push(
      [
        idx + 1,
        item.person.name,
        item.person.tmdbPersonId,
        item.person.imdbNameId ?? '',
        item.primaryIndustry,
        item.alsoIn.join(' | '),
        item.era,
        item.person.debutYear ?? '',
        item.totalCredits,
        photoStatus,
        hr?.bytes ?? '',
      ]
        .map(csvEscape)
        .join(','),
    );
  });

  await fs.mkdir(path.dirname(OUT_CSV), { recursive: true });
  await fs.writeFile(OUT_CSV, csvRows.join('\n'), 'utf8');

  // Write Markdown Review Report
  const missingTargets = industryStats.filter((g) => g.selected < g.target);
  const md: string[] = [];
  md.push('# Indian Heroines Auction — 300-Candidate Review Report');
  md.push('');
  md.push('> Verified via TMDB API (custom DNS `1.1.1.1` / `8.8.8.8`, TLS/SNI preserved). **No photographs downloaded yet.** No private IMDb ratings or Career Scores included.');
  md.push('');
  md.push('## Summary');
  md.push('');
  md.push(`- **Total cached person records inspected:** ${allRecords.length}`);
  md.push(`- **Total unique verified candidates with photo:** ${uniqueWithPhoto.length}`);
  md.push(`- **Selected for review report:** ${selected.length} / 300`);
  md.push(`- **Accessible \`h632\` image URLs (HEAD check):** ${accessibleCount} / ${selected.length} (inaccessible: ${inaccessibleCount})`);
  md.push(`- **Candidates excluded (no TMDB photograph):** ${withoutPhotoCount}`);
  md.push(`- **Duplicate records removed:** ${duplicatesRemoved}`);
  md.push(`- **Non-female / no qualifying Indian credits excluded:** ${nonFemaleOrNoCredits}`);
  md.push(`- **Excluded via \`removed.json\`:** ${blockedCount}`);
  md.push(`- **Estimated image storage (\`h632\`):** ${(totalEstimatedBytes / 1024 / 1024).toFixed(2)} MB`);
  md.push('');
  md.push('## Industry-Wise Counts (70% South / 30% Rest of India)');
  md.push('');
  md.push('| Group | Selected | Target | Available Unique Pool | Status |');
  md.push('| :--- | :---: | :---: | :---: | :--- |');
  for (const g of industryStats) {
    const status = g.selected >= g.target ? 'Target met' : `Short by ${g.target - g.selected}`;
    md.push(`| ${g.group} | ${g.selected} | ${g.target} | ${g.available} | ${status} |`);
  }
  md.push('');
  md.push(`**Missing industry targets:** ${missingTargets.length === 0 ? 'None — all 9 groups met their target.' : missingTargets.map((m) => `${m.group} (short by ${m.target - m.selected})`).join(', ')}`);
  md.push('');
  md.push('## Candidate List (Manual Review Before Downloading Images)');
  md.push('');
  md.push('| # | Heroine Name | TMDB ID | Primary Industry | Other Industries | Debut Year | Photo Availability | Verified Credits |');
  md.push('| :---: | :--- | :---: | :--- | :--- | :---: | :--- | :---: |');
  selected.forEach((item, idx) => {
    const hr = headResults.get(item.person.tmdbPersonId);
    const status = hr?.ok ? `OK (HTTP ${hr.status})` : `Inaccessible (${hr?.status ?? 0})`;
    md.push(
      `| ${idx + 1} | ${item.person.name} | \`${item.person.tmdbPersonId}\` | ${item.primaryIndustry} | ${item.alsoIn.join(', ') || '—'} | ${item.person.debutYear ?? '—'} | ${status} | ${item.totalCredits} |`,
    );
  });

  await fs.writeFile(OUT_MD, md.join('\n'), 'utf8');

  console.log(`\nWrote ${OUT_MD}`);
  console.log(`Wrote ${OUT_CSV}`);
  console.log(`Unique verified with photo: ${uniqueWithPhoto.length}`);
  console.log(`Selected: ${selected.length} / 300 | Accessible URLs: ${accessibleCount} | Inaccessible: ${inaccessibleCount}`);
  console.log(`Without photo excluded: ${withoutPhotoCount} | Duplicates removed: ${duplicatesRemoved}`);
  console.log(`Estimated storage (h632): ${(totalEstimatedBytes / 1024 / 1024).toFixed(2)} MB`);
}

main();
