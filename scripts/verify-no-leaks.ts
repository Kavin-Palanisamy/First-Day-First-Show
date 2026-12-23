import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = process.cwd();
const MOVIES_PATH = path.join(ROOT, 'public', 'movies.json');
const HEROINES_PATH = path.join(ROOT, 'public', 'heroines.json');
const DIST_DIR = path.join(ROOT, 'dist');

const FORBIDDEN_PUBLIC_KEYS = [
  'rating',
  'imdbRating',
  'ratings',
  'vote_average',
  'careerScore',
  'bestFilmRating',
  'bestFilmTitle',
  'bestFilmYear',
];

async function exists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function scanDirForLeaks(dir: string, forbiddenLiterals: string[]): Promise<string[]> {
  const findings: string[] = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      findings.push(...(await scanDirForLeaks(full, forbiddenLiterals)));
    } else if (/\.(js|css|html|json)$/i.test(entry.name)) {
      const content = await fs.readFile(full, 'utf8');
      for (const secret of forbiddenLiterals) {
        if (secret && content.includes(secret)) {
          findings.push(`Forbidden string leaked in ${path.relative(ROOT, full)}`);
        }
      }
      if (/imdbRating|careerScore|bestFilmRating/i.test(content)) {
        findings.push(`Hidden rating/score identifier found in ${path.relative(ROOT, full)}`);
      }
    }
  }
  return findings;
}

async function checkPublicJsonForLeaks(filePath: string, label: string): Promise<string[]> {
  const issues: string[] = [];
  if (!(await exists(filePath))) return issues;
  const raw = await fs.readFile(filePath, 'utf8');
  const parsed = JSON.parse(raw) as Record<string, unknown>[];
  for (const item of parsed) {
    for (const key of FORBIDDEN_PUBLIC_KEYS) {
      if (key in item) {
        issues.push(`Forbidden key "${key}" present in ${label} for ${String(item.id ?? item.name ?? item.title)}`);
      }
    }
    if (Array.isArray(item.knownFor)) {
      for (const credit of item.knownFor as Record<string, unknown>[]) {
        for (const key of FORBIDDEN_PUBLIC_KEYS) {
          if (key in credit) {
            issues.push(`Forbidden key "${key}" in knownFor for ${String(item.id ?? item.name)} in ${label}`);
          }
        }
      }
    }
  }
  return issues;
}

async function main() {
  const issues: string[] = [];

  issues.push(...(await checkPublicJsonForLeaks(MOVIES_PATH, 'public/movies.json')));
  issues.push(...(await checkPublicJsonForLeaks(HEROINES_PATH, 'public/heroines.json')));

  if (await exists(path.join(ROOT, 'public', 'ratings.json'))) {
    issues.push('public/ratings.json must NEVER exist in public/');
  }

  if (await exists(path.join(ROOT, 'public', 'seed-cache.json'))) {
    issues.push('seed-cache.json must NEVER exist in public/');
  }

  if (await exists(DIST_DIR)) {
    const secrets = [process.env.TMDB_TOKEN?.trim() ?? '', process.env.OMDB_KEY?.trim() ?? ''].filter(
      (s) => s.length >= 6,
    );
    issues.push(...(await scanDirForLeaks(DIST_DIR, secrets)));
  }

  if (issues.length > 0) {
    console.error('[LEAK CHECK FAILED]');
    for (const issue of issues) console.error(`  - ${issue}`);
    process.exit(1);
  }

  console.log('[LEAK CHECK PASSED] No API keys, IMDb ratings, or Career Scores in public/ or dist/.');
}

main();
