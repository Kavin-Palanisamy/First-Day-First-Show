import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = process.cwd();
const MOVIES_PATH = path.join(ROOT, 'public', 'movies.json');
const DIST_DIR = path.join(ROOT, 'dist');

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
      if (/imdbRating/i.test(content)) {
        findings.push(`"imdbRating" identifier found in ${path.relative(ROOT, full)}`);
      }
    }
  }
  return findings;
}

async function main() {
  const issues: string[] = [];

  if (await exists(MOVIES_PATH)) {
    const raw = await fs.readFile(MOVIES_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, unknown>[];
    for (const movie of parsed) {
      if (
        'rating' in movie ||
        'imdbRating' in movie ||
        'ratings' in movie ||
        'vote_average' in movie
      ) {
        issues.push(`Rating key present in public/movies.json for ${String(movie.id ?? movie.title)}`);
      }
    }
  }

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

  console.log('[LEAK CHECK PASSED] No API keys or IMDb ratings in public/ or dist/.');
}

main();
