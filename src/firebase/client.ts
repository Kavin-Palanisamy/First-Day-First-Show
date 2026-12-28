import { initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, signInAnonymously, type Auth, type User } from 'firebase/auth';
import { getDatabase, onValue, ref, type Database } from 'firebase/database';
import { isValidFirebaseDatabaseUrl, normalizeFirebaseDatabaseUrl } from './databaseUrl';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  databaseURL: import.meta.env.VITE_FIREBASE_DATABASE_URL,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export function isFirebaseConfigured(): boolean {
  return Boolean(
    firebaseConfig.apiKey &&
      firebaseConfig.authDomain &&
      isValidFirebaseDatabaseUrl(firebaseConfig.databaseURL) &&
      firebaseConfig.projectId &&
      firebaseConfig.appId,
  );
}

let appInstance: FirebaseApp | null = null;
let authInstance: Auth | null = null;
let dbInstance: Database | null = null;

export function getFirebaseClient(): { app: FirebaseApp; auth: Auth; db: Database } {
  if (!isFirebaseConfigured()) {
    throw new Error(
      'Firebase client config is missing or invalid. Check VITE_FIREBASE_* values (including VITE_FIREBASE_DATABASE_URL).',
    );
  }
  if (!appInstance) {
    const databaseURL = normalizeFirebaseDatabaseUrl(
      firebaseConfig.databaseURL,
      'VITE_FIREBASE_DATABASE_URL',
    );
    appInstance = initializeApp({
      ...firebaseConfig,
      databaseURL,
    });
    authInstance = getAuth(appInstance);
    dbInstance = getDatabase(appInstance, databaseURL);
  }
  return {
    app: appInstance,
    auth: authInstance!,
    db: dbInstance!,
  };
}

let inFlightSignIn: Promise<User> | null = null;
let inFlightToken: Promise<string> | null = null;

/**
 * Returns the signed-in anonymous user and a valid Firebase ID token.
 * - Reuses cached valid tokens (never force-refreshes on every bid).
 * - Deduplicates concurrent sign-in and token-refresh operations.
 * - Reports `tokenMs` separately for client latency measurement.
 */
export async function ensureAnonymousUser(forceRefresh = false): Promise<{
  user: User;
  idToken: string;
  tokenMs: number;
}> {
  const startedAt = performance.now();
  const { auth } = getFirebaseClient();

  let user = auth.currentUser;
  if (!user) {
    if (!inFlightSignIn) {
      inFlightSignIn = signInAnonymously(auth)
        .then((cred) => cred.user)
        .finally(() => {
          inFlightSignIn = null;
        });
    }
    user = await inFlightSignIn;
  }

  if (!user) {
    throw new Error('Anonymous authentication failed.');
  }

  if (!inFlightToken || forceRefresh) {
    const targetUser = user;
    const promise = targetUser.getIdToken(forceRefresh).finally(() => {
      if (inFlightToken === promise) {
        inFlightToken = null;
      }
    });
    inFlightToken = promise;
  }

  const idToken = await inFlightToken;
  return {
    user,
    idToken,
    tokenMs: Math.round((performance.now() - startedAt) * 100) / 100,
  };
}

export function subscribeServerTimeOffset(onOffset: (offsetMs: number) => void): () => void {
  const { db } = getFirebaseClient();
  const offsetRef = ref(db, '.info/serverTimeOffset');
  return onValue(offsetRef, (snap) => {
    const val = snap.val();
    onOffset(typeof val === 'number' ? val : 0);
  });
}

export function subscribeConnectionState(onConnected: (connected: boolean) => void): () => void {
  const { db } = getFirebaseClient();
  const connRef = ref(db, '.info/connected');
  return onValue(connRef, (snap) => {
    onConnected(Boolean(snap.val()));
  });
}
