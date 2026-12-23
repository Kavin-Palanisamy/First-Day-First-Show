import fs from 'node:fs/promises';
import path from 'node:path';
import {
  AUCTION_SET_ORDER,
  SOUTH_INDUSTRIES,
  type AuctionSet,
  type HeroinePublic,
} from '../src/engine/heroineTypes.js';
import type { HeroinePrivateRating } from '../src/engine/heroineTypes.js';

const ROOT = process.cwd();
const PUBLIC_HEROINES_PATH = path.join(ROOT, 'public', 'heroines.json');
const PRIVATE_RATINGS_PATH = path.join(ROOT, 'netlify', 'functions', 'heroine-ratings.json');
const PERSONS_CACHE_PATH = path.join(ROOT, '.seed-cache', 'persons-cache.json');

interface PersonCacheEntry {
  tmdbPersonId: number;
  popularity: number;
  industryCounts?: Record<string, number>;
}

async function main() {
  const heroines = JSON.parse(await fs.readFile(PUBLIC_HEROINES_PATH, 'utf8')) as HeroinePublic[];
  const ratings = JSON.parse(await fs.readFile(PRIVATE_RATINGS_PATH, 'utf8')) as Record<
    string,
    HeroinePrivateRating
  >;
  const persons = JSON.parse(await fs.readFile(PERSONS_CACHE_PATH, 'utf8')) as Record<
    string,
    PersonCacheEntry
  >;

  const enriched = heroines.map((h) => {
    const p = persons[String(h.tmdbPersonId)];
    const totalCredits = Object.values(p?.industryCounts ?? {}).reduce((s, c) => s + (c ?? 0), 0);
    return {
      heroine: { ...h },
      isSouth: SOUTH_INDUSTRIES.includes(h.primaryIndustry),
      pop: p?.popularity ?? 0,
      totalCredits,
      scored: Boolean(ratings[h.id]),
    };
  });

  // Set 1: Trending South Indian Heroines — 36 curated currently trending South Indian heroines
  // (excluding 1960s-1980s historical veterans and lesser-known character actors)
  const TRENDING_SOUTH_IDS = new Set([
    '225312', // Samantha Ruth Prabhu
    '1473119', // Sai Pallavi
    '91548', // Nayanthara
    '1752056', // Rashmika Mandanna
    '116925', // Trisha Krishnan
    '1295762', // Keerthy Suresh
    '85721', // Tamannaah Bhatia
    '113809', // Kajal Aggarwal
    '2476557', // Sreeleela
    '2191938', // Mamitha Baiju
    '587753', // Pooja Hegde
    '88167', // Anushka Shetty
    '2252714', // Rukmini Vasanth
    '2504878', // Meenakshi Chaudhary
    '1470724', // Anupama Parameswaran
    '2243286', // Priyanka Arul Mohan
    '225388', // Nithya Menen
    '1289455', // Malavika Mohanan
    '1946295', // Kalyani Priyadarshan
    '544896', // Krithi Shetty
    '1114583', // Aishwarya Rajesh
    '1171339', // Nazriya Nazim
    '1899034', // Anaswara Rajan
    '147324', // Jyothika
    '145628', // Shriya Saran
    '141705', // Simran
    '1166967', // Regena Cassandrra
    '1107197', // Priyamani
    '1861484', // Aishwarya Lekshmi
    '85883', // Shruti Haasan
    '1142829', // Nivetha Thomas
    '2182257', // Srinidhi Shetty
    '2015323', // Ashika Ranganath
    '1620957', // Aparna Balamurali
    '1178639', // Manju Warrier
    '2578168', // Kayadu Lohar
  ]);

  const southIconIds = new Set(
    enriched
      .filter((x) => x.isSouth && TRENDING_SOUTH_IDS.has(x.heroine.id))
      .map((x) => x.heroine.id),
  );

  // Set 3: Indian Icons — top 54 famous Rest-of-India heroines (Hindi, Bengali, Marathi, etc.)
  const indianIconIds = new Set(
    enriched
      .filter((x) => !x.isSouth && (x.heroine.debutYear <= 2015 || x.heroine.popularityTier >= 2))
      .sort((a, b) => b.pop - a.pop || b.totalCredits - a.totalCredits)
      .slice(0, 54)
      .map((x) => x.heroine.id),
  );

  // Set 2: Golden Era Stars — top 39 established heroines prominent between 2000 and 2015
  const goldenEraIds = new Set(
    enriched
      .filter(
        (x) =>
          !southIconIds.has(x.heroine.id) &&
          !indianIconIds.has(x.heroine.id) &&
          x.heroine.debutYear >= 2000 &&
          x.heroine.debutYear <= 2015 &&
          (x.heroine.popularityTier >= 2 || x.totalCredits >= 15),
      )
      .sort((a, b) => b.pop - a.pop || b.totalCredits - a.totalCredits)
      .slice(0, 39)
      .map((x) => x.heroine.id),
  );

  for (const item of enriched) {
    let nextSet: AuctionSet;
    if (southIconIds.has(item.heroine.id)) {
      nextSet = 'Trending South Indian Heroines';
    } else if (goldenEraIds.has(item.heroine.id)) {
      nextSet = 'Golden Era Stars';
    } else if (indianIconIds.has(item.heroine.id)) {
      nextSet = 'Indian Icons';
    } else if (item.isSouth) {
      nextSet = 'Rising South Stars';
    } else {
      nextSet = 'Rising Indian Stars';
    }
    item.heroine.set = nextSet;
    item.heroine.auctionEligible = item.scored;
  }

  enriched.sort((a, b) => {
    const sa = AUCTION_SET_ORDER.indexOf(a.heroine.set);
    const sb = AUCTION_SET_ORDER.indexOf(b.heroine.set);
    if (sa !== sb) return sa - sb;
    return b.pop - a.pop || b.totalCredits - a.totalCredits;
  });

  const updated = enriched.map((x) => x.heroine);
  await fs.writeFile(PUBLIC_HEROINES_PATH, JSON.stringify(updated, null, 2) + '\n', 'utf8');

  const summary: Record<string, { total: number; eligible: number; south: number; rest: number }> = {};
  for (const s of AUCTION_SET_ORDER) {
    summary[s] = { total: 0, eligible: 0, south: 0, rest: 0 };
  }
  for (const h of updated) {
    summary[h.set].total += 1;
    if (h.auctionEligible) summary[h.set].eligible += 1;
    if (SOUTH_INDUSTRIES.includes(h.primaryIndustry)) summary[h.set].south += 1;
    else summary[h.set].rest += 1;
  }
  console.log('Updated public/heroines.json with 5 reorganized sets:');
  console.table(summary);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
