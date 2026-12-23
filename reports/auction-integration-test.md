# Indian Heroines Auction — Integration & Data Validation Report

> Generated from automated verification of `public/heroines.json`, auction rules, remote TMDB URL construction, production build, and leak check. No photographs were downloaded, no profiles were fabricated, and no Firebase multiplayer code was started.

## Summary Results
- **Test Suite (`npm test`):** **PASS — 31 / 31 tests** (`5` test files)
  - `src/engine/heroineIntegration.test.ts` — 7 passed
  - `src/engine/auctionRules.test.ts` — 13 passed
  - `src/engine/heroineRules.test.ts` — 7 passed
  - `src/data/safeFetchJson.test.ts` — 2 passed
  - `src/data/tmdbImages.test.ts` — 2 passed
- **Build & Leak Check (`npm run build`):** **PASS**
  - `tsc -b` passed
  - `vite build` passed (`dist/assets/index-DXO9wP3s.js`, `401.15 kB`; `dist/assets/index-CvDqHwOc.css`, `31.41 kB`)
  - `verify:leaks`: `[LEAK CHECK PASSED] No API keys, IMDb ratings, or Career Scores in public/ or dist/.`
- **Local Heroine Image Files (`public/heroine-profiles/`):** `false` (none stored locally)
- **Private Ratings File (`netlify/functions/ratings.json`):** `true` (kept protected outside `public/` and `dist/`)

---

## 16-Point Checklist

| # | Check | Status | Observed Result |
| :---: | :--- | :---: | :--- |
| 1 | All 300 profiles load successfully | PASS | `public/heroines.json` parses cleanly with `300` records |
| 2 | All 9 industry distributions | PASS | South `210` (`Tamil 80`, `Telugu 60`, `Malayalam 40`, `Kannada 30`), Rest `90` (`Hindi 55`, `Bengali 15`, `Marathi 10`, `Punjabi 5`, `Other 5` = `Gujarati 4`, `Odia 1`) |
| 3 | No duplicate TMDB person IDs | PASS | `0` duplicate `tmdbPersonId`, `id`, `imdbNameId`, or normalized `name` |
| 4 | Every image URL uses TMDB image CDN | PASS | All `300` produce `https://image.tmdb.org/t/p/w500/...` and `h632` `srcSet` |
| 5 | Image fallbacks work | PASS | `getTmdbProfileUrl(null)` returns `null`; `HeroineCutout` renders monogram card on missing or errored image |
| 6 | All 5 auction sets present | PASS | `Marquee: 70`, `Legends: 32`, `South Stars: 8`, `Pan-India: 139`, `Rising Stars: 51` |
| 7 | Each heroine belongs to one auction lot | PASS | Partition across all 5 sets covers `300` unique IDs with `0` overlap |
| 8 | Photograph & name prominent | PASS | Non-empty `name` and `profilePath` on all `300` records; rendered in `HeroineCutout` + `HeroineStageTV` |
| 9 | ₹100 Cr studio purse | PASS | `STARTING_PURSE_CR === 100` |
| 10 | Eight studio panels | PASS | `MAX_PLAYERS === 8`; `HeroineStageTV` defaults to 8 studio `TicketStub` panels |
| 11 | Bidding increments | PASS | `+0.5` below `₹5 Cr`, `+1` from `₹5` to `< ₹15 Cr`, `+2` at `₹15 Cr+` |
| 12 | 10-second countdown | PASS | `LOT_DURATION_MS === 10_000`, reset on every valid bid |
| 13 | SIGNED & PASSED outcomes | PASS | `SIGNED` deducts exact purse & records signed ID; `PASSED` leaves purse & roster unchanged |
| 14 | NEXT HEROINE transitions | PASS | Verified set-ordered progression across all 5 sets with no duplicate lots |
| 15 | Purse deductions & signing limits | PASS | Reserve `₹1 Cr` per unfilled slot up to `5`, max `8` signed enforced |
| 16 | Private scoring stays private | PASS | `0` forbidden rating/score keys in `public/heroines.json` and `dist/`; `scoreProducerCast` uses best `5` Career Scores |

---

## Distribution Snapshot (`public/heroines.json`)
- **Era Mix:** `Legends (<1990): 42` • `Icons (1990–2009): 121` • `Rising (2010+): 137`
- **Base Price Tiers (from TMDB popularity only):** `₹1 Cr: 91` • `₹2 Cr: 139` • `₹3 Cr: 70`

## Notes & Manual Visual Check
- **No automated failures.**
- **Balance note:** `South Stars` currently has `8` heroines because many South Indian actresses with multiple cross-industry credits are classified into `Pan-India` (`139`). This follows the existing `assignAuctionSet()` rule without modifying auction rules.
- **Manual visual check pending:** Per `AGENTS.md`, Chrome remote debugging is not used. Please refresh `/` in your browser to inspect remote TMDB portrait rendering, spotlight framing, and mobile/desktop layouts directly.
