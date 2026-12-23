type AuctionSet = 'Marquee Icons' | 'Legends' | 'South Stars' | 'Pan-India Stars' | 'Rising Stars';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  AUCTION_SET_ORDER,
  SOUTH_INDUSTRIES,
  
  type HeroinePublic,
  type Industry,
} from '../src/engine/heroineTypes';

const ROOT = process.cwd();
const HEROINES_PATH = path.join(ROOT, 'public', 'heroines.json');
const PERSONS_CACHE_PATH = path.join(ROOT, '.seed-cache', 'persons-cache.json');
const REPORT_PATH = path.join(ROOT, 'reports', 'auction-set-distribution.md');

const MARQUEE_TARGET = 36; // Within requested 30-40 headline range

interface CachedPersonMeta {
  tmdbPersonId: number;
  popularity: number;
  industryCounts: Partial<Record<Industry, number>>;
}

async function main() {
  const heroines = JSON.parse(await fs.readFile(HEROINES_PATH, 'utf8')) as HeroinePublic[];
  const persons = JSON.parse(await fs.readFile(PERSONS_CACHE_PATH, 'utf8')) as Record<
    string,
    CachedPersonMeta
  >;

  if (heroines.length !== 300) {
    console.warn(`Expected 300 heroines, found ${heroines.length}`);
  }

  // Build public-only ranking metrics (TMDB popularity + verified credit count, NEVER IMDb scores)
  const enriched = heroines.map((h) => {
    const meta = persons[String(h.tmdbPersonId)];
    const popularity = meta?.popularity ?? 0;
    const totalCredits = Object.values(meta?.industryCounts ?? {}).reduce(
      (sum, c) => sum + (c ?? 0),
      0,
    );
    return { heroine: h, popularity, totalCredits };
  });

  // 1. Marquee Icons: top 36 headline actresses by public TMDB popularity + established career
  const marqueeCandidates = [...enriched]
    .filter((e) => e.totalCredits >= 8 || e.heroine.debutYear <= 2020)
    .sort((a, b) => b.popularity - a.popularity || b.totalCredits - a.totalCredits)
    .slice(0, MARQUEE_TARGET);

  const marqueeIds = new Set(marqueeCandidates.map((c) => c.heroine.id));

  // 2. Assign every heroine to EXACTLY ONE set
  const assigned: { heroine: HeroinePublic; popularity: number; totalCredits: number }[] = [];
  for (const item of enriched) {
    const h = item.heroine;
    let set: AuctionSet;

    if (marqueeIds.has(h.id)) {
      set = 'Marquee Icons';
    } else if (h.era === 'Legends') {
      set = 'Legends';
    } else if (h.debutYear >= 2016) {
      set = 'Rising Stars';
    } else if (SOUTH_INDUSTRIES.includes(h.primaryIndustry)) {
      // Cross-industry credits do NOT override a South Indian primary industry
      set = 'South Stars';
    } else {
      set = 'Pan-India Stars';
    }

    assigned.push({
      heroine: { ...h, set: set as HeroinePublic['set'] },
      popularity: item.popularity,
      totalCredits: item.totalCredits,
    });
  }

  // 3. Order strictly by AUCTION_SET_ORDER, then TMDB popularity descending within each set
  assigned.sort((a, b) => {
    const sa = AUCTION_SET_ORDER.indexOf(a.heroine.set);
    const sb = AUCTION_SET_ORDER.indexOf(b.heroine.set);
    if (sa !== sb) return sa - sb;
    return b.popularity - a.popularity || b.totalCredits - a.totalCredits;
  });

  const finalHeroines = assigned.map((a) => a.heroine);

  // Verify invariants before saving
  const uniqueIds = new Set(finalHeroines.map((h) => h.id));
  const southCount = finalHeroines.filter((h) => SOUTH_INDUSTRIES.includes(h.primaryIndustry)).length;
  const restCount = finalHeroines.length - southCount;
  if (uniqueIds.size !== finalHeroines.length) {
    throw new Error('Duplicate heroine ID detected after reclassification.');
  }

  await fs.writeFile(HEROINES_PATH, JSON.stringify(finalHeroines, null, 2), 'utf8');

  // Build Markdown report
  const md: string[] = [];
  md.push('# Indian Heroines Auction — Set Distribution & Marquee Shortlist');
  md.push('');
  md.push('> Classified strictly from public verified credits, debut year/era, and public TMDB popularity. **No private IMDb Career Scores used. Zero heroines removed or fabricated.**');
  md.push('');
  md.push('## Summary');
  md.push('');
  md.push(`- **Total unique heroines:** ${finalHeroines.length}`);
  md.push(`- **South Indian primary industry:** ${southCount} (target: 210)`);
  md.push(`- **Rest of India primary industry:** ${restCount} (target: 90)`);
  md.push(`- **Duplicate allocations:** 0`);
  md.push('');
  md.push('## Five-Set Sequence & Counts');
  md.push('');
  md.push('| Order | Set | Count | South | Rest of India |');
  md.push('| :---: | :--- | :---: | :---: | :---: |');
  AUCTION_SET_ORDER.forEach((setName, idx) => {
    const inSet = finalHeroines.filter((h) => h.set === setName);
    const south = inSet.filter((h) => SOUTH_INDUSTRIES.includes(h.primaryIndustry)).length;
    const rest = inSet.length - south;
    md.push(`| ${String(idx + 1).padStart(2, '0')} | **${setName}** | ${inSet.length} | ${south} | ${rest} |`);
  });
  md.push('');
  md.push(`## 01. Marquee Icons Shortlist (${marqueeCandidates.length} Headline Heroines)`);
  md.push('');
  md.push('| Lot | Heroine Name | TMDB ID | Primary Industry | Also In | Debut | Era | Base Price |');
  md.push('| :---: | :--- | :---: | :--- | :--- | :---: | :--- | :---: |');
  finalHeroines
    .filter((h) => (h.set as string) === 'Marquee Icons')
    .forEach((h, idx) => {
      md.push(
        `| ${String(idx + 1).padStart(2, '0')} | ${h.name} | \`${h.tmdbPersonId}\` | ${h.primaryIndustry} | ${h.alsoIn.join(', ') || '—'} | ${h.debutYear} | ${h.era} | ₹${h.popularityTier} Cr |`,
      );
    });
  md.push('');
  md.push('## Full Set × Industry Breakdown');
  md.push('');
  const allIndustries = [
    'Tamil',
    'Telugu',
    'Malayalam',
    'Kannada',
    'Hindi',
    'Bengali',
    'Marathi',
    'Punjabi',
    'Gujarati',
    'Odia',
    'Assamese',
  ] as Industry[];
  md.push(`| Set | ${allIndustries.join(' | ')} | Total |`);
  md.push(`| :--- | ${allIndustries.map(() => ':---:').join(' | ')} | :---: |`);
  for (const setName of AUCTION_SET_ORDER) {
    const inSet = finalHeroines.filter((h) => h.set === setName);
    const row = allIndustries.map(
      (ind) => inSet.filter((h) => h.primaryIndustry === ind).length || '—',
    );
    md.push(`| **${setName}** | ${row.join(' | ')} | **${inSet.length}** |`);
  }

  await fs.mkdir(path.dirname(REPORT_PATH), { recursive: true });
  await fs.writeFile(REPORT_PATH, md.join('\n'), 'utf8');

  console.log(`Reclassified ${finalHeroines.length} heroines (South: ${southCount}, Rest: ${restCount}).`);
  for (const setName of AUCTION_SET_ORDER) {
    console.log(`  ${setName.padEnd(16)} ${finalHeroines.filter((h) => h.set === setName).length}`);
  }
  console.log(`Report written to ${REPORT_PATH}`);
}

main();
