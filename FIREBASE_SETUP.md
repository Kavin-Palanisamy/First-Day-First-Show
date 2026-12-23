# Firebase Setup Guide — First Day First Show (Multiplayer)

This guide explains how to connect Firebase Anonymous Auth, Realtime Database, `database.rules.json`, and Netlify Functions for the authoritative multiplayer **Indian Heroines Auction**.

## 1. Create a Firebase Project
1. Go to [Firebase Console](https://console.firebase.google.com/) and create (or select) a free Spark-tier project.
2. Register a **Web App** (`</>` icon) to obtain your client configuration (`VITE_FIREBASE_*`).

## 2. Enable Anonymous Authentication
1. Open **Build → Authentication → Sign-in method**.
2. Enable **Anonymous** sign-in and save.

## 3. Create Realtime Database & Apply Security Rules
1. Open **Build → Realtime Database → Create Database** (choose a nearby region such as `asia-southeast1`).
2. Start in **locked mode**.
3. Open the **Rules** tab and paste the exact contents of `database.rules.json` from this repository, then click **Publish**.
   - Clients can **read** only their own joined room (`rooms/$roomCode`).
   - Clients can **never** directly write authoritative auction state, purses, bids, metadata, or results.
   - Only `players/$uid/online` and `players/$uid/lastSeen` are writable by the owning user for presence tracking (`onDisconnect`).

## 4. Configure Client Environment Variables (`.env` & Netlify)
Set these in local `.env` and in **Netlify Site Settings → Environment Variables**:

```env
VITE_FIREBASE_API_KEY=...
VITE_FIREBASE_AUTH_DOMAIN=...
VITE_FIREBASE_DATABASE_URL=...
VITE_FIREBASE_PROJECT_ID=...
VITE_FIREBASE_APP_ID=...
```

## 5. Configure Firebase Admin Credentials (Netlify Functions ONLY)
1. In Firebase Console, open **Project settings → Service accounts → Generate new private key**.
2. **NEVER commit the downloaded JSON or prefix these with `VITE_`.**
3. Set these secret environment variables in **Netlify Site Settings → Environment Variables** (and local `.env` when running `netlify dev`):

```env
FIREBASE_PROJECT_ID=...
FIREBASE_CLIENT_EMAIL=...
FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
FIREBASE_DATABASE_URL=https://<your-project>-default-rtdb.firebaseio.com
```

## 6. Local Testing & Netlify Deploy
- Plain `npm run dev` does **not** run Netlify Functions. Run:
  ```bash
  npx netlify dev
  ```
- Deploy via Netlify CLI (`npm run build && netlify deploy --prod`) so `netlify/functions/ratings.json` (gitignored) is bundled server-side into the Netlify Functions without ever reaching `dist/`.
