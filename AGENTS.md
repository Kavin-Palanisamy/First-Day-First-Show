# AGENTS.md — First Day First Show

## Role & Core Concept
- Build **"First Day First Show"**, a live movie auction party game. Friends run rival studios, bid on films like an IPL auction, and the best IMDb ratings win.
- **The One Big Idea — THE TV IS THE THEATRE. YOUR PHONE IS THE PADDLE.**
  - A laptop or TV opens a room and shows the cinema screen: huge movie art, live price, clock, who is leading.
  - Friends scan a QR code and their phone becomes a bidding paddle: one huge BID button, purse, their movies. No install, no signup.
  - Nobody looks at a form or a table while bidding. They look at the big screen and at each other.

## How to Work
1. Write an implementation plan and design tokens first, and wait for user approval before coding.
2. Build in phases. After each phase, run the app, test it in the browser at `1920x1080` and `390x844`, show screenshots, fix what is found, then stop for user review.
3. Keep these rules persisted in `AGENTS.md`.
4. If `reference/index.html` exists, reuse its movie list and game rules, not its design.

## Stack
- React + Vite + TypeScript
- Tailwind CSS
- Framer Motion
- Firebase Realtime Database with Anonymous Auth
- Netlify hosting + 1 Netlify Function
- Free tiers only

## Movie Data & Images
- `scripts/seed.ts` runs once at build/seed time, never in the browser:
  - TMDB API: poster, backdrop, year, language, genre, director for ~80 films (Tamil, Hindi, Telugu, Malayalam, Kannada, English, Korean, including a few famous flops).
  - OMDb API: IMDb rating, looked up by the IMDb ID returned by TMDB.
- API keys live in `.env` (`TMDB_TOKEN`, `OMDB_KEY`). Add `.env` and `netlify/functions/ratings.json` to `.gitignore`, and verify no rating or key reaches the client bundle.
- Output `public/movies.json` with **NO ratings**, and `netlify/functions/ratings.json` with **ratings only**.
- `scripts/seed.ts` downloads posters and backdrops into `public/posters/` and `public/backdrops/` so the game does not depend on TMDB's image server during play. Preload the next 2 films. Show a designed title card if an image fails.
- The Netlify Function returns ratings **only** when the room state in the database is `results`.
- If TMDB or OMDb cannot be reached (or keys are missing), stop and tell the user. Never invent or use placeholder ratings or images. If a film has no rating or art, list it and leave it out.
- Include a Credits screen with the TMDB logo and the exact text: `"This product uses the TMDB API but is not endorsed or certified by TMDB."` Credit OMDb too. State this is a non-commercial project.

## Game Rules
- Each studio starts with `₹100 Cr`.
- Must aim for `5` films, maximum `8`. Up to `8` players, plus optional AI studios.
- Base price `₹1`, `₹2`, or `₹3 Cr`, based on hype, not rating.
- Bid increment:
  - `+0.5 Cr` below `₹5 Cr`
  - `+1 Cr` from `₹5 Cr` up to below `₹15 Cr`
  - `+2 Cr` at `₹15 Cr` and above
- `10` second clock, reset on every bid.
- Keep enough purse for `₹1 Cr` per unfilled slot up to `5`.
- Score: sum of the best `5` IMDb ratings. Money left breaks a tie.
- Bids use Firebase RTDB transactions so two taps can never both win.
- Security rules reject bids that are too low, too costly, or from another player.
- Clock uses Firebase server time offset (`.info/serverTimeOffset`).
- The host screen closes each lot.
- A refreshed phone rejoins its own studio.

## Design Direction: Tamil Nadu First-Day-First-Show
- Feeling: packed single-screen theatre — giant cut-outs, marigold garlands, paper tickets, a projector beam in the dark.
- Forbidden: SaaS dashboard aesthetics, Netflix UI, purple gradients, glassmorphism, emoji as icons.
- Colours:
  - Night: `#0E0B14`
  - Screen White: `#F6F1E7`
  - Marigold: `#FFB000`
  - Kumkum: `#E0245E`
  - Leaf: `#1FA67A`
- Typography: `Anek Latin` and `Anek Tamil`. Display in extra-bold condensed, huge. Tabular numbers (`tabular-nums`) for money.
- Shape: ticket stubs with perforated edges for studios and results.

## Big Screen Layout (`1920x1080`)
- Full-bleed backdrop, darkened, with slow zoom.
- Left: poster as a tall theatre cut-out standing on a stage.
- Right: title, year, language, director, then the price as the largest text on screen.
- Bottom: strip of studio tickets with purse and slot dots. The leader's ticket lifts and glows.
- A film-reel ring around the price counts down.

## Signature Moments
1. **New lot**: Screen goes black, projector beam flickers on and reveals the poster. `1.2s`, skippable.
2. **Each bid**: Price rolls like a mechanical counter; the bidder's ticket jumps.
3. **Last 3 seconds**: Lights dim, heartbeat sound, `"Going once… twice…"`.
4. **SOLD**: Cut-out gets a garland, marigold petals fall, a stamp hits with the studio name.
5. **Finale**: Awards night — reveal ratings one film at a time from worst to best, scores climb, positions swap, then the winner gets a spotlight and a shareable result poster (Canvas PNG).

## Phone Paddle (`390x844`)
- Thumb-first: small poster and title, current price, one huge `BID` button filling the lower third showing the exact next amount, vibration on outbid where supported, clear `"You're leading"` state. Disabled button explains why.

## Quality Bar
- 60fps animations using `transform` and `opacity` only.
- Respect `prefers-reduced-motion`.
- Sound toggle, off until first tap.
- Keyboard accessible, readable from 3 metres on a TV.
- Designed empty, loading, reconnecting, and unsold states.
- Unit tests for increments, purse reserve, and scoring.

## Phases & Done Criteria
- **Phase 1**: Seed script and the big screen with real art, playable on one device.
- **Phase 2**: Rooms, QR join, phone paddle, security rules, AI studios.
- **Phase 3**: Signature moments, awards night, credits, deploy to Netlify.
- **Done means**: Two phones and one laptop can play a full 30-film game with no double sale, no visible rating before the finale, and no broken image.
