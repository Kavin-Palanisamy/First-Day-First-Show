import type { AuctionSet } from '../engine/heroineTypes';
import type { LeaderboardEntry, RoomMetadata, RoomPlayer } from '../engine/multiplayerTypes';
import { ensureAnonymousUser } from './client';

const FUNCTION_TIMEOUT_MS = 12_000;

export interface ClientCallTimings {
  requestId: string;
  tokenMs: number;
  httpMs: number;
  parseMs: number;
  totalClientMs: number;
}

export class ApiError extends Error {
  status: number;
  code: string;
  requestId?: string;
  retryable: boolean;

  constructor(params: {
    status: number;
    message: string;
    code?: string;
    requestId?: string;
    retryable?: boolean;
  }) {
    super(params.message);
    this.status = params.status;
    this.code = params.code ?? 'API_ERROR';
    this.requestId = params.requestId;
    this.retryable = params.retryable ?? (params.status === 429 || params.status >= 502 || params.status === 0);
  }
}

export function createClientRequestId(prefix = 'bid'): string {
  const rand =
    typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

async function callAuthedFunction<T>(
  name: string,
  method: 'GET' | 'POST',
  payload?: Record<string, unknown>,
  query?: string,
  requestId?: string,
): Promise<T & { clientTimings?: ClientCallTimings }> {
  const totalStart = performance.now();
  const reqId = requestId ?? createClientRequestId(name);
  const { idToken, tokenMs } = await ensureAnonymousUser();

  const url = `/.netlify/functions/${name}${query ? `?${query}` : ''}`;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), FUNCTION_TIMEOUT_MS);

  try {
    const httpStart = performance.now();
    const response = await fetch(url, {
      method,
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${idToken}`,
        'X-Request-Id': reqId,
        ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(method === 'POST' && payload ? { body: JSON.stringify(payload) } : {}),
    });
    const httpMs = Math.round((performance.now() - httpStart) * 100) / 100;

    const parseStart = performance.now();
    const contentType = response.headers.get('content-type') ?? '';
    const bodyText = await response.text();
    const trimmed = bodyText.trimStart();

    if (trimmed.startsWith('<') || contentType.toLowerCase().includes('text/html')) {
      throw new ApiError({
        status: response.status,
        code: 'INVALID_HTML_RESPONSE',
        requestId: reqId,
        retryable: false,
        message: `Expected JSON from ${url}, but received HTML (HTTP ${response.status}). Ensure you run "npx netlify dev".`,
      });
    }

    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(bodyText) as Record<string, unknown>;
    } catch {
      throw new ApiError({
        status: response.status,
        code: 'INVALID_JSON',
        requestId: reqId,
        retryable: response.status >= 500,
        message: `Invalid JSON returned by ${url} (HTTP ${response.status}).`,
      });
    }
    const parseMs = Math.round((performance.now() - parseStart) * 100) / 100;

    if (!response.ok) {
      const serverMessage =
        (typeof parsed.error === 'string' && parsed.error) ||
        (typeof parsed.message === 'string' && parsed.message) ||
        `HTTP ${response.status} from ${name}`;
      const code = typeof parsed.code === 'string' ? parsed.code : `HTTP_${response.status}`;
      const serverReqId = typeof parsed.requestId === 'string' ? parsed.requestId : reqId;
      throw new ApiError({
        status: response.status,
        code,
        requestId: serverReqId,
        retryable: response.status === 429 || response.status >= 502,
        message: serverMessage,
      });
    }

    const totalClientMs = Math.round((performance.now() - totalStart) * 100) / 100;
    return {
      ...(parsed as T),
      clientTimings: {
        requestId: reqId,
        tokenMs,
        httpMs,
        parseMs,
        totalClientMs,
      },
    };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError({
        status: 504,
        code: 'CLIENT_TIMEOUT',
        requestId: reqId,
        retryable: true,
        message: `Request to ${name} timed out. Please retry.`,
      });
    }
    throw new ApiError({
      status: 0,
      code: 'NETWORK_ERROR',
      requestId: reqId,
      retryable: true,
      message: err instanceof Error ? err.message : 'Network error.',
    });
  } finally {
    window.clearTimeout(timer);
  }
}

export const multiplayerApi = {
  createRoom: (playerName: string, studioName: string, lotDurationSeconds?: number) =>
    callAuthedFunction<{ roomCode: string; metadata: RoomMetadata; player: RoomPlayer }>(
      'create-room',
      'POST',
      { playerName, studioName, lotDurationSeconds },
    ),

  joinRoom: (roomCode: string, playerName: string, studioName: string) =>
    callAuthedFunction<{ roomCode: string; player: RoomPlayer }>('join-room', 'POST', {
      roomCode,
      playerName,
      studioName,
    }),

  startAuction: (roomCode: string) =>
    callAuthedFunction<{ roomCode: string; status: string }>('start-auction', 'POST', { roomCode }),

  placeBid: (roomCode: string, lotIndex: number, amountHalfCr: number, clientBidId?: string) => {
    const reqId = clientBidId ?? createClientRequestId('bid');
    return callAuthedFunction<{
      requestId?: string;
      roomCode: string;
      lotIndex: number;
      amountHalfCr: number;
      endsAt: number;
      idempotentReplay?: boolean;
      serverDurationMs?: number;
      usedPreRead?: boolean;
      timings?: {
        parseMs: number;
        authMs: number;
        preReadMs: number;
        txDurationMs: number;
        retryCount: number;
        serverDurationMs: number;
        totalMs: number;
      };
    }>('place-bid', 'POST', { roomCode, lotIndex, amountHalfCr, clientBidId: reqId }, undefined, reqId);
  },

  passLot: (roomCode: string, lotIndex: number) =>
    callAuthedFunction<{
      roomCode: string;
      lotIndex: number;
      alreadyPassed: boolean;
      passedCount: number;
      eligibleCount: number;
      closedEarly: boolean;
      outcome?: 'SIGNED' | 'PASSED';
      winnerName?: string | null;
      closedAt?: number;
      serverDurationMs?: number;
    }>('pass-lot', 'POST', { roomCode, lotIndex }),

  closeLot: (roomCode: string, lotIndex: number, force = false) =>
    callAuthedFunction<{
      roomCode: string;
      lotIndex?: number;
      outcome: 'SIGNED' | 'PASSED';
      winnerName: string | null;
      alreadyClosed?: boolean;
      closedAt?: number;
    }>('close-lot', 'POST', { roomCode, lotIndex, force }),

  advanceLot: (roomCode: string, fromLotIndex?: number, force = false) =>
    callAuthedFunction<{
      roomCode: string;
      lotIndex?: number;
      reopened?: boolean;
      alreadyAdvanced?: boolean;
      exhausted?: boolean;
      endsAt?: number;
    }>('advance-lot', 'POST', { roomCode, fromLotIndex, force }),

  lockSquad: (roomCode: string) =>
    callAuthedFunction<{ roomCode: string; locked: boolean }>('lock-squad', 'POST', { roomCode }),

  pauseAuction: (roomCode: string) =>
    callAuthedFunction<{ roomCode: string; status: string }>('pause-auction', 'POST', { roomCode }),

  resumeAuction: (roomCode: string) =>
    callAuthedFunction<{ roomCode: string; status: string }>('resume-auction', 'POST', { roomCode }),

  updateTimer: (roomCode: string, lotDurationSeconds: number) =>
    callAuthedFunction<{
      roomCode: string;
      lotDurationMs: number;
      lotDurationSeconds: number;
    }>('update-timer', 'POST', { roomCode, lotDurationSeconds }),

  skipHeroine: (roomCode: string, lotIndex?: number) =>
    callAuthedFunction<{
      roomCode: string;
      skippedHeroineId: string;
      skippedLotIndex: number;
      voidedBidCount: number;
      voidedStudioName: string | null;
      exhausted: boolean;
      nextLotIndex: number;
      nextHeroineId?: string;
      alreadySkipped: boolean;
    }>('skip-heroine', 'POST', { roomCode, lotIndex }),

  skipSet: (roomCode: string, set?: AuctionSet) =>
    callAuthedFunction<{
      roomCode: string;
      skippedSet: AuctionSet;
      skippedCount: number;
      skippedHeroineIds: string[];
      voidedBidCount: number;
      exhausted: boolean;
      nextLotIndex: number;
      nextHeroineId?: string;
    }>('skip-set', 'POST', { roomCode, set }),

  finishAuction: (roomCode: string) =>
    callAuthedFunction<{ roomCode: string; status: string; leaderboardCount: number }>(
      'finish-auction',
      'POST',
      { roomCode },
    ),

  getResults: (roomCode: string) =>
    callAuthedFunction<{ completedAt: number; leaderboard: LeaderboardEntry[] }>(
      'get-results',
      'GET',
      undefined,
      `roomCode=${encodeURIComponent(roomCode)}`,
    ),
};
