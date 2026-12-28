import fs from 'node:fs';
import path from 'node:path';
import type { HandlerEvent, HandlerResponse } from '@netlify/functions';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getDatabase } from 'firebase-admin/database';
import type { HeroinePublic } from '../../../src/engine/heroineTypes';
import type { RoomState } from '../../../src/engine/multiplayerTypes';
import { normalizeFirebaseDatabaseUrl } from '../../../src/firebase/databaseUrl';

let initialized = false;

export function getFirebaseAdmin() {
  if (!initialized && getApps().length === 0) {
    const projectId = process.env.FIREBASE_PROJECT_ID;
    const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
    const rawPrivateKey = process.env.FIREBASE_PRIVATE_KEY;
    const rawDatabaseUrl = process.env.FIREBASE_DATABASE_URL || process.env.VITE_FIREBASE_DATABASE_URL;

    if (!projectId || !clientEmail || !rawPrivateKey || !rawDatabaseUrl) {
      throw new HttpError(
        500,
        'Firebase Admin credentials missing. Set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY, and FIREBASE_DATABASE_URL in environment variables.',
      );
    }

    const normalizedAdminDbUrl = normalizeFirebaseDatabaseUrl(
      rawDatabaseUrl,
      'FIREBASE_DATABASE_URL',
    );

    initializeApp({
      credential: cert({
        projectId,
        clientEmail,
        privateKey: rawPrivateKey.replace(/\\n/g, '\n'),
      }),
      databaseURL: normalizedAdminDbUrl,
    });
    initialized = true;
  }

  return {
    db: getDatabase(getApps()[0]),
    auth: getAuth(),
  };
}

export function jsonResponse(statusCode: number, body: unknown): HandlerResponse {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
    body: JSON.stringify(body),
  };
}

export function getRequestId(event: HandlerEvent): string {
  const raw = event.headers['x-request-id'] || event.headers['X-Request-Id'];
  if (typeof raw === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(raw.trim())) {
    return raw.trim();
  }
  return `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export async function verifyBearerUser(event: HandlerEvent): Promise<string> {
  const header = event.headers.authorization || event.headers.Authorization || '';
  if (!header.startsWith('Bearer ')) {
    throw new HttpError(401, 'Missing Firebase ID token.', 'AUTH_MISSING');
  }
  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    throw new HttpError(401, 'Empty Firebase ID token.', 'AUTH_EMPTY');
  }
  const { auth } = getFirebaseAdmin();
  try {
    const decoded = await auth.verifyIdToken(token);
    return decoded.uid;
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    const isExpired = /expired/i.test(msg);
    throw new HttpError(
      401,
      isExpired ? 'Firebase ID token expired. Please retry.' : 'Invalid or expired Firebase ID token.',
      isExpired ? 'AUTH_EXPIRED' : 'AUTH_INVALID',
    );
  }
}

export class HttpError extends Error {
  statusCode: number;
  code: string;
  constructor(statusCode: number, message: string, code?: string) {
    super(message);
    this.statusCode = statusCode;
    this.code =
      code ??
      (statusCode === 400
        ? 'BAD_REQUEST'
        : statusCode === 401
          ? 'UNAUTHORIZED'
          : statusCode === 403
            ? 'FORBIDDEN'
            : statusCode === 404
              ? 'NOT_FOUND'
              : statusCode === 409
                ? 'CONFLICT'
                : statusCode === 429
                  ? 'RATE_LIMITED'
                  : statusCode === 502 || statusCode === 503
                    ? 'SERVICE_UNAVAILABLE'
                    : statusCode === 504
                      ? 'TIMEOUT'
                      : 'INTERNAL_ERROR');
  }
}

export function classifyUnknownError(err: unknown): HttpError {
  if (err instanceof HttpError) return err;
  const message = err instanceof Error ? err.message : 'Internal server error.';
  if (/timeout|timed out|deadline exceeded|ETIMEDOUT/i.test(message)) {
    return new HttpError(504, 'Database request timed out. Please retry.', 'TIMEOUT');
  }
  if (/quota|rate limit|too many requests|429/i.test(message)) {
    return new HttpError(429, 'Too many requests. Please retry shortly.', 'RATE_LIMITED');
  }
  if (/ECONNRESET|ENOTFOUND|EAI_AGAIN|unavailable|network/i.test(message)) {
    return new HttpError(503, 'Firebase service temporarily unavailable.', 'SERVICE_UNAVAILABLE');
  }
  return new HttpError(500, message, 'INTERNAL_ERROR');
}

export function parseJsonBody<T>(event: HandlerEvent): T {
  if (!event.body) {
    throw new HttpError(400, 'Request body is required.');
  }
  try {
    return JSON.parse(event.body) as T;
  } catch {
    throw new HttpError(400, 'Invalid JSON request body.');
  }
}

export function normalizeRoomCode(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new HttpError(400, 'Room code is required.');
  }
  const code = raw.trim().toUpperCase();
  if (!/^[A-Z2-9]{6}$/.test(code)) {
    throw new HttpError(400, 'Invalid room code format.');
  }
  return code;
}

export function logAuctionError(params: {
  fn: string;
  requestId?: string;
  roomCode?: string;
  lotIndex?: number;
  err: unknown;
}): void {
  const classified = classifyUnknownError(params.err);
  const statusCode = classified.statusCode;
  const category =
    statusCode === 401 || statusCode === 403
      ? 'auth'
      : statusCode === 404
        ? 'not_found'
        : statusCode === 409
          ? 'conflict'
          : statusCode === 429
            ? 'rate_limit'
            : statusCode === 504
              ? 'timeout'
              : statusCode === 502 || statusCode === 503
                ? 'unavailable'
                : statusCode >= 400 && statusCode < 500
                  ? 'validation'
                  : 'server';
  // Never log tokens, credentials, or private ratings
  console.error(
    JSON.stringify({
      fn: params.fn,
      requestId: params.requestId ?? null,
      roomCode: params.roomCode ?? null,
      lotIndex: params.lotIndex ?? null,
      statusCode,
      code: classified.code,
      category,
      message: classified.message,
    }),
  );
}

export function handleFunctionError(err: unknown, requestId?: string): HandlerResponse {
  const classified = classifyUnknownError(err);
  return jsonResponse(classified.statusCode, {
    error: classified.message,
    code: classified.code,
    ...(requestId ? { requestId } : {}),
  });
}

export interface TransactionRefLike<T> {
  get(): Promise<{ exists(): boolean; val(): T | null }>;
  transaction(
    update: (current: T | null) => T | undefined,
  ): Promise<{ committed: boolean; snapshot: { val(): T | null } }>;
}

export type RoomTxOutcome<TResult> =
  | { nextState: RoomState; result: TResult }
  | { abortReason: string; statusCode?: number };

function cloneState<T>(value: T): T {
  if (typeof globalThis.structuredClone === 'function') {
    return globalThis.structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

const warmRoomCache = new Set<string>();

/**
 * Cold-cache-safe, retry-safe Firebase RTDB transaction runner for rooms/{roomCode}.
 *
 * Optimization & safety:
 * - On cold invocations, confirms the room exists via `roomRef.get()` and seeds callback #1
 *   when Firebase Admin delivers `current === null`.
 * - On warm invocations, skips the redundant `roomRef.get()` existence pre-read.
 *   Never uses cached room snapshots as authoritative transaction state — if Firebase
 *   unexpectedly delivers `current === null`, it fetches fresh authoritative data and retries.
 * - Uses `structuredClone` instead of `JSON.parse(JSON.stringify(...))` for faster retries.
 * - Measures `preReadMs`, `txDurationMs`, `retryCount`, and `serverDurationMs`.
 */
export async function runRoomTransaction<TResult>(
  roomRef: TransactionRefLike<RoomState>,
  updateFn: (current: RoomState, serverNowMs: number) => RoomTxOutcome<TResult>,
  options?: { roomKey?: string; skipPreReadIfWarm?: boolean },
): Promise<{
  committedRoom: RoomState;
  result: TResult;
  serverNow: number;
  usedPreRead: boolean;
  preReadMs: number;
  txDurationMs: number;
  retryCount: number;
  serverDurationMs: number;
}> {
  const startedAt = performance.now();
  const roomKey = options?.roomKey;
  const shouldSkipPreRead = Boolean(
    options?.skipPreReadIfWarm && roomKey && warmRoomCache.has(roomKey),
  );

  let initialRoom: RoomState | null = null;
  let usedPreRead = false;
  let preReadMs = 0;

  if (!shouldSkipPreRead) {
    const preReadStart = performance.now();
    const initialSnap = await roomRef.get();
    preReadMs += performance.now() - preReadStart;
    usedPreRead = true;
    if (!initialSnap.exists()) {
      if (roomKey) warmRoomCache.delete(roomKey);
      throw new HttpError(404, 'Room not found.');
    }
    initialRoom = initialSnap.val();
    if (!initialRoom || !initialRoom.metadata) {
      throw new HttpError(409, 'Room metadata is missing.');
    }
  }

  let callbackCount = 0;
  let totalCallbacks = 0;
  let abortReason: string | null = null;
  let abortStatus = 409;
  let resultValue: TResult | undefined;
  let lastNow = Date.now();
  let sawUnexpectedNull = false;

  const txStart = performance.now();
  const executeTx = (seed: RoomState | null) =>
    roomRef.transaction((current: RoomState | null) => {
      callbackCount += 1;
      totalCallbacks += 1;
      abortReason = null;
      abortStatus = 409;
      resultValue = undefined;
      lastNow = Date.now();

      if (current === null && seed === null) {
        sawUnexpectedNull = true;
        abortReason = 'Cold cache miss.';
        abortStatus = 409;
        return undefined;
      }

      const source = current ?? (callbackCount === 1 ? seed : null);
      if (!source || !source.metadata) {
        abortReason = 'Room no longer exists.';
        abortStatus = 404;
        return undefined;
      }

      const cloned = cloneState(source);
      const outcome = updateFn(cloned, lastNow);
      if ('abortReason' in outcome) {
        abortReason = outcome.abortReason;
        abortStatus = outcome.statusCode ?? 409;
        return undefined;
      }

      resultValue = outcome.result;
      return outcome.nextState;
    });

  let tx = await executeTx(initialRoom);

  // Fallback if a warm instance unexpectedly got `current === null`
  if (!tx.committed && sawUnexpectedNull) {
    const preReadStart = performance.now();
    const fallbackSnap = await roomRef.get();
    preReadMs += performance.now() - preReadStart;
    usedPreRead = true;
    if (!fallbackSnap.exists()) {
      if (roomKey) warmRoomCache.delete(roomKey);
      throw new HttpError(404, 'Room not found.');
    }
    const fallbackRoom = fallbackSnap.val();
    if (!fallbackRoom || !fallbackRoom.metadata) {
      throw new HttpError(409, 'Room metadata is missing.');
    }
    callbackCount = 0;
    sawUnexpectedNull = false;
    tx = await executeTx(fallbackRoom);
  }
  const txDurationMs = Math.round((performance.now() - txStart) * 100) / 100;

  if (!tx.committed) {
    throw new HttpError(abortStatus, abortReason ?? 'Transaction conflict — please retry.');
  }

  const committedRoom = tx.snapshot.val();
  if (!committedRoom) {
    throw new HttpError(500, 'Transaction committed but room snapshot was empty.');
  }

  if (roomKey) {
    warmRoomCache.add(roomKey);
  }

  return {
    committedRoom,
    result: resultValue as TResult,
    serverNow: lastNow,
    usedPreRead,
    preReadMs: Math.round(preReadMs * 100) / 100,
    txDurationMs,
    retryCount: Math.max(0, totalCallbacks - 1),
    serverDurationMs: Math.round((performance.now() - startedAt) * 100) / 100,
  };
}

let cachedCatalog: HeroinePublic[] | null = null;
let cachedBaseById: Map<string, number> | null = null;
let cachedHeroineById: Map<string, HeroinePublic> | null = null;

export function loadHeroineCatalogServer(): HeroinePublic[] {
  if (cachedCatalog) return cachedCatalog;
  const catalogPath = path.resolve(process.cwd(), 'public', 'heroines.json');
  cachedCatalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8')) as HeroinePublic[];
  return cachedCatalog;
}

export function loadHeroineMapsServer(): {
  byId: Map<string, HeroinePublic>;
  baseHalfCrById: Map<string, number>;
} {
  if (cachedHeroineById && cachedBaseById) {
    return { byId: cachedHeroineById, baseHalfCrById: cachedBaseById };
  }
  const catalog = loadHeroineCatalogServer();
  const byId = new Map<string, HeroinePublic>();
  const baseHalfCrById = new Map<string, number>();
  for (const h of catalog) {
    byId.set(h.id, h);
    baseHalfCrById.set(h.id, Math.round(h.popularityTier * 2));
  }
  cachedHeroineById = byId;
  cachedBaseById = baseHalfCrById;
  return { byId, baseHalfCrById };
}

export function loadPrivateCareerScoresServer(options?: {
  filePath?: string;
  throwIfMissing?: boolean;
  requiredHeroineIds?: string[];
}): Record<string, number> {
  const heroineScoresPath =
    options?.filePath ?? path.resolve(process.cwd(), 'netlify', 'functions', 'heroine-ratings.json');

  if (!fs.existsSync(heroineScoresPath)) {
    if (options?.throwIfMissing) {
      throw new HttpError(
        503,
        'Private heroine Career Scores dataset (netlify/functions/heroine-ratings.json) is missing on the server. Generate verified Career Scores from IMDb ratings before finalizing auction results.',
        'MISSING_CAREER_SCORES',
      );
    }
    return {};
  }

  let parsed: Record<string, number | { careerScore: number }>;
  try {
    parsed = JSON.parse(fs.readFileSync(heroineScoresPath, 'utf8')) as Record<
      string,
      number | { careerScore: number }
    >;
  } catch {
    throw new HttpError(
      500,
      'Private heroine Career Scores file could not be parsed.',
      'INVALID_CAREER_SCORES',
    );
  }

  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(parsed)) {
    // Reject archived movie auction keys (m_*) if ever accidentally placed here
    if (k.startsWith('m_')) {
      throw new HttpError(
        500,
        'Invalid heroine Career Scores file: contains movie ratings (m_*) instead of heroine IDs.',
        'INVALID_CAREER_SCORES',
      );
    }
    const score = typeof v === 'number' ? v : v?.careerScore;
    if (typeof score === 'number' && Number.isFinite(score) && score > 0) {
      out[k] = score;
    }
  }

  if (options?.requiredHeroineIds && options.requiredHeroineIds.length > 0) {
    const missing = options.requiredHeroineIds.filter((id) => out[id] === undefined);
    if (missing.length > 0) {
      throw new HttpError(
        503,
        `Missing verified Career Scores for ${missing.length} signed heroine(s): ${missing.slice(0, 5).join(', ')}.`,
        'INCOMPLETE_CAREER_SCORES',
      );
    }
  }

  return out;
}
