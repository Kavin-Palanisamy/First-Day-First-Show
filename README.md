# First Day First Show — Indian Heroines Auction: Casting Night

> **THE TV IS THE THEATRE. YOUR PHONE IS THE PADDLE.**

An IPL-style live multiplayer casting auction party game for Indian cinema. Studios compete with a ₹100 Cr play-money purse to build squads of 15–20 verified Indian film heroines across five curated auction sets, while Career Scores remain sealed server-side until Awards Night.

![First Day First Show — Home Theatre Screen](docs/screenshots/home-desktop.png)

---

## Screenshots

| Theatre Entry Screen | Host Room Setup & Lot Timer |
| --- | --- |
| ![Home Screen](docs/screenshots/home-desktop.png) | ![Create Auction Room](docs/screenshots/create-room.png) |

---

## Key Features

- **Low-Latency Direct Firebase Bidding (`liveBid`):** Bids execute atomically via Firebase Realtime Database transactions on `rooms/{roomCode}/liveBid/bidState`, while independent write-once PASS flags write to `rooms/{roomCode}/liveBid/passes/{uid}` under strict RTDB Security Rules ([`database.rules.json`](./database.rules.json)).
- **Dynamic Multi-Studio Rooms:** No application-level 5-player cap (`maxPlayers: null`). Minimum-squad feasibility checks (`eligibleHeroines >= studios × 15`) ensure every participating studio can complete a valid 15-heroine squad.
- **Host-Controlled Lot Timer:** Choose `5s`, `10s`, `15s`, or `20s` at room creation or in the Room Lobby; validated by both Netlify Functions and RTDB server-time (`now`) rules.
- **Five IPL-Style Auction Sets (Per-Set Shuffled Order):**
  1. **Set 01:** Trending South Indian Heroines
  2. **Set 02:** Golden Era Stars
  3. **Set 03:** Indian Icons
  4. **Set 04:** Rising South Stars
  5. **Set 05:** Rising Indian Stars
  Heroine order is Fisher-Yates shuffled independently inside each set at auction start and persisted for reload consistency.
- **Quarter-Cr Financial System & Dynamic Reserve:** ₹100 Cr starting purse (`400` integer quarter-Cr units), `+0.25 Cr` increments up to `₹2 Cr`, `+0.50 Cr` increments above `₹2 Cr`, and a live minimum-squad reserve protecting compulsory slots up to 15 signings.
- **Host Skip Controls:** Hosts can skip an individual heroine or an entire remaining set with confirmation; active bids are voided with zero purse deduction and logged as `SKIPPED`.
- **Smart Strategy Engine, Activity Centre & Room Chat:** Real-time squad analysis, budget risk levels (`SAFE` / `MODERATE` / `RISKY`), live room chat (`rooms/{roomCode}/chat`), Team Centre squad viewer, and Public Sets Directory (`/sets`).
- **Awards Night Champion Reveal:** Server-verified Career Score totals reveal final rankings from last place up to **Champion Studio** with Spend vs. Remaining Purse and Best Signing highlights.
- **Private Scoring Guarantee:** Career Scores live exclusively in server-side Netlify Functions (`netlify/functions/heroine-ratings.json`, gitignored) and never ship in `public/` or `dist/`.

---

## Tech Stack

- **Frontend:** React 19, Vite, TypeScript, Tailwind CSS v4, Framer Motion
- **Real-Time & Auth:** Firebase Anonymous Auth + Firebase Realtime Database (`asia-southeast1`)
- **Authoritative Server Logic:** Netlify Functions + Firebase Admin SDK
- **Verification:** Vitest unit suite, automated secret/rating leak check, Firebase RTDB Emulator security & concurrency test suite

---

## Getting Started

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Firebase & Environment Variables

Copy `.env.example` to `.env` and fill in your Firebase Web App credentials (`VITE_FIREBASE_*`) and Firebase Admin credentials (`FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `FIREBASE_DATABASE_URL`). See [FIREBASE_SETUP.md](./FIREBASE_SETUP.md) for full details.

### 3. Run Locally with Netlify Functions

Plain `npm run dev` does not serve Netlify Functions. Use Netlify Dev (Vite runs on `:5173`, Netlify gateway on `:8888`):

```bash
npx netlify dev
```

---

## Scripts

| Command | Purpose |
| --- | --- |
| `npx netlify dev` | Start Vite + Netlify Functions locally (`http://localhost:8888`) |
| `npm test` | Run Vitest unit & transition test suites |
| `npm run build` | TypeScript check (`tsc -b`), Vite production build, and `verify:leaks` |
| `npm run verify:leaks` | Ensure no API keys, IMDb ratings, or Career Scores exist in `public/` or `dist/` |
| `npm run test:emulator` | Run all 28 Firebase RTDB Emulator security & 8-player concurrency checks |

---

## Attribution & Usage Notice

- **Non-Commercial Party Game:** Built strictly for private, non-commercial party play with play money (`₹100 Cr`).
- **The Movie Database (TMDB):** This product uses the TMDB API but is not endorsed or certified by TMDB.
- **IMDb:** Information courtesy of IMDb ([https://www.imdb.com](https://www.imdb.com)). Used with permission via non-commercial datasets (`title.ratings.tsv.gz`).
- Not affiliated with or endorsed by any person shown.
