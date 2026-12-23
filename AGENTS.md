# AGENTS.md — First Day First Show (Heroine Auction: Casting Night)

## Project Protection & Workflow
- Backup of the working movie auction exists at `../first-day-first-show-movies-backup` (without `node_modules`). Do not modify the backup; work only in `first-day-first-show`.
- **Phased workflow:**
  - **Phase A:** Implementation plan & data model -> `reports/heroine-shortlist.md` -> **STOP** for user review before downloading images.
  - **Phase B:** Download images (report total size first) + Big Screen playable on one device -> user inspects screenshots (`1920x1080` and `390x844`) -> **STOP** for review.
  - **Phase C:** Resume Phase 2 (rooms, QR join, phone paddles, RTDB security rules, AI studios) and Phase 3 (signature moments, awards night, credits, Netlify deploy).
- **Do NOT use Chrome remote debugging.** The user tests in the browser and shares screenshots directly.

## Core Concept: Indian Heroines Auction (Single Active Product)
- **THE TV IS THE THEATRE. YOUR PHONE IS THE PADDLE.**
- **Only one auction experience exists on the active website (`/`):** the IPL-style **Indian Heroines Auction**. The old Movie Auction routes (`/movies`), UI, and navigation have been removed from the active site.
- The untouched Movie Auction backup lives separately at `../first-day-first-show-movies-backup` and in Git history. Do not delete either.
- Same live auction rules (`₹100 Cr` play-money purse, hidden Career Scores, best 5 count, max 8 signed, up to 8 studios, tie-break on remaining purse), where lots are verified Indian film heroines and studios are producers building a dream cast.
- **Terminology:** Always use **"SIGN"** and **"SIGNED"** (and **"PASSED"**) — NEVER `"BUY"`, `"BOUGHT"`, or `"SOLD"`.

## Non-Negotiable Respect & Privacy Rules
- Career Scores come **strictly** from IMDb film ratings (`title.ratings.tsv.gz`).
- Never include anything about looks, age, body, relationships, or private life anywhere in UI, data, or copy.
- Show **only** name, photo, film credits (`knownFor[3]`), industry (`primaryIndustry`, `alsoIn`), era, and `debutYear`.
- Never use money-linked language that treats people as property. Emphasize play money for a private party game.
- Non-commercial, private party game only: no ads, no selling, no public marketing with faces.
- **Credits screen requirements:**
  - Official TMDB logo (unmodified from TMDB) + `"This product uses the TMDB API but is not endorsed or certified by TMDB."`
  - IMDb attribution: `"Information courtesy of IMDb (https://www.imdb.com). Used with permission."`
  - OMDb credit (development verification).
  - `"Not affiliated with or endorsed by any person shown."`
  - Takedown note: `"Want a name removed? Tell the host."`
- Honour a `removed.json` blocklist inside `scripts/seed.ts` so any flagged person is excluded at seed time.

## Data Model & Seed Pipeline (`scripts/seed.ts`)
- Reuse `.seed-cache/` (`seed-cache.json` + `title.ratings.tsv.gz`), leak check (`verify-no-leaks.ts`), and Netlify Function gate (`netlify/functions/get-ratings.ts` + `netlify/functions/ratings.json`).
- **Heroine schema (`public/movies.json` or `public/heroines.json` — NO scores/ratings):**
  - `tmdbPersonId`, `imdbNameId` (`nm...`), `name`, `primaryIndustry`, `alsoIn[]`, `debutYear`, `era` (`Legends` < 1990, `Icons` 1990–2009, `Rising` >= 2010), `set` (`Marquee`, `Legends`, `South Stars`, `Pan-India`, `Rising Stars`), `photo` (`h632` local path or `null` -> designed monogram card, never another person's image), `knownFor[3]` (`title`, `year`, `poster` `w185`, NO ratings), `backdrop` (`w780` still from highest-rated lead film, neutral filename), `basePrice` (`1 | 2 | 3` Cr strictly from TMDB `person.popularity`, never Career Score).
- **Target Pool (~300 heroines, configurable):**
  - South (`210`): Tamil `80`, Telugu `60`, Malayalam `40`, Kannada `30`
  - Rest (`90`): Hindi `55`, Bengali `15`, Marathi `10`, Punjabi `5`, Other (Odia/Gujarati/Assamese) `5`
  - If a group has too few qualifying matches (`>= 5` lead films billed top-3 on TMDB, each with `>= 1,000` IMDb votes), report honestly; never pad with obscure names.
- **Career Score (PRIVATE, `netlify/functions/ratings.json` only):**
  - Average IMDb rating of her **top 5 lead films chosen by IMDb vote count** (each `>= 1,000` votes). Never invent a score.
- **Before downloading images:** Write `reports/heroine-shortlist.md` grouped by industry and era, flagging same-name risks, thin filmographies, and doubtful industry assignments. Stop for review.
- **Images:** Keep all downloaded images (`h632` photo, `w185` knownFor posters, `w780` backdrop) out of Git via `.gitignore`, and tell the user total download size before downloading.

## Game Rules & Auction Sets (Carried Over + Extended)
- Starting purse: `₹100 Cr` play money.
- Increments: `+0.5` below `₹5 Cr`, `+1` below `₹15 Cr`, `+2` at `₹15 Cr+`.
- `10` second clock, reset on every bid; keep `₹1 Cr` reserve per unfilled slot up to `5`.
- Auction runs in IPL-style sets (`Marquee`, `Legends`, `South Stars`, `Pan-India`, `Rising Stars`) with a short set intro card before each set, plus a start-screen language filter.
- Studio score = sum of Career Scores of best `5` signed heroines (max `8` signed). Remaining purse breaks ties.

## Design Direction & Quality Bar
- Tamil Nadu first-day-first-show theatre world: Night `#0E0B14`, Screen White `#F6F1E7`, Marigold `#FFB000`, Kumkum `#E0245E`, Leaf `#1FA67A`; `Anek Latin` + `Anek Tamil` condensed display + `tabular-nums`; perforated ticket stubs; no purple gradients, no glassmorphism, no emoji icons.
- 60fps `transform`/`opacity` animations, `prefers-reduced-motion` support, sound toggle off until first tap, readable from 3 metres on TV, designed empty/loading/reconnecting/unsold states, no broken images.
- Unit tests for scoring, 5-film qualification/reserve rules, increments, and leak check.
