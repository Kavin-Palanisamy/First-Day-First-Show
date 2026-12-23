# Heroine Auction: Casting Night — Offline Data Readiness Report

> Generated strictly offline from `.seed-cache/`. No network calls were made, no images were downloaded, and no names, credits, or scores were invented.

## Can a Genuine Heroine Shortlist Be Generated Offline Today?

**NO** — only **0** verified heroine(s) can be derived from the current local cache.

## 1. Cached Data Available

| Cache Source | Status | Details |
| :--- | :--- | :--- |
| `.seed-cache/seed-cache.json` | Present | 893 Indian films + 379 non-Indian films (metadata only: title, year, language, director, poster/backdrop paths, IMDb ID) |
| `.seed-cache/title.ratings.tsv.gz` | Present | 886 / 893 cached Indian films meet `>= 1000 IMDb votes` |
| `.seed-cache/heroine-films-cache.json` | Missing | Extra regional & classic-era discover cache |
| `.seed-cache/credits-cache.json` | Missing | 0 film cast credit records cached (top-3 billed women) |
| `.seed-cache/persons-cache.json` | Missing | 0 TMDB person records cached (`imdbNameId`, `profilePath`, `earliestFeatureYear`) |
| Eligible heroines (`>= 5` lead films) | Insufficient | 0 candidates found in local cache |

## 2. Industry-Wise Readiness vs Heroine Pool Targets

| Group | Heroine Target | Verified Heroines Ready | Cached Films | Qualifying Films (`>= 1,000` IMDb votes) |
| :--- | :---: | :---: | :---: | :---: |
| Tamil | 80 | 0 | 328 | 326 |
| Telugu | 60 | 0 | 135 | 135 |
| Malayalam | 40 | 0 | 108 | 108 |
| Kannada | 30 | 0 | 53 | 48 |
| Hindi | 55 | 0 | 269 | 269 |
| Bengali | 15 | 0 | 0 | 0 |
| Marathi | 10 | 0 | 0 | 0 |
| Punjabi | 5 | 0 | 0 | 0 |
| Other | 5 | 0 | 0 | 0 |

## 3. Era-Wise Breakdown of Cached Qualifying Indian Films (By Film Release Year)

> Note: Film release years are shown as a proxy only; heroine `era` requires verified person debut years from TMDB person records.

| Era Window | Qualifying Cached Films |
| :--- | :---: |
| Legends (`< 1990`) | 12 |
| Icons (`1990–2009`) | 175 |
| Rising (`>= 2010`) | 699 |

## 4. Preserved Auction Sets

All five auction sets remain configured: `Marquee`, `Legends`, `South Stars`, `Pan-India`, `Rising Stars`.

## 5. Missing Data & Blockers

- **Missing cast credits:** `.seed-cache/seed-cache.json` stores `director` only—no `cast` list, billing order, or gender metadata.
- **Missing person records:** No `tmdbPersonId`, `imdbNameId` (`nm...`), debut years, or `profile_path` photos exist locally.
- **Missing regional film pools (0 cached films):** Bengali, Marathi, Punjabi, Odia, Gujarati, and Assamese have no cached films yet.
- **IMDb bulk cast files excluded per policy:** `title.principals.tsv.gz` and `name.basics.tsv.gz` were not downloaded.

## 6. How to Resume Once Credits Data Is Available

Run `npm run heroines:shortlist` (online mode) when TMDB is reachable to populate `credits-cache.json`, `persons-cache.json`, and `heroine-films-cache.json`, then re-run `npm run heroines:shortlist:offline` anytime offline.