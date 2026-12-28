import type { Handler } from '@netlify/functions';
import { normalizeLotDurationMs } from '../../src/engine/multiplayerRules';
import {
  HttpError,
  getFirebaseAdmin,
  handleFunctionError,
  jsonResponse,
  normalizeRoomCode,
  parseJsonBody,
  runRoomTransaction,
  verifyBearerUser,
} from './_shared/firebaseAdmin';

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed.' });
  }

  try {
    const uid = await verifyBearerUser(event);
    const body = parseJsonBody<{ roomCode?: string; lotDurationSeconds?: number }>(event);
    const roomCode = normalizeRoomCode(body.roomCode);

    if (typeof body.lotDurationSeconds !== 'number') {
      throw new HttpError(400, 'lotDurationSeconds (5, 10, 15, or 20) is required.');
    }

    let nextDurationMs: number;
    try {
      nextDurationMs = normalizeLotDurationMs(body.lotDurationSeconds, true);
    } catch (err) {
      throw new HttpError(400, err instanceof Error ? err.message : 'Invalid timer duration.');
    }

    const { db } = getFirebaseAdmin();
    const { result } = await runRoomTransaction(db.ref(`rooms/${roomCode}`), (current) => {
      if (current.metadata.hostUid !== uid) {
        return {
          abortReason: 'Only the room host can modify the auction timer.',
          statusCode: 403,
        };
      }
      if (current.metadata.status !== 'waiting') {
        return {
          abortReason: 'Timer cannot be modified after the auction has started.',
          statusCode: 409,
        };
      }
      current.metadata.lotDurationMs = nextDurationMs;
      return { nextState: current, result: { lotDurationMs: nextDurationMs } };
    });

    return jsonResponse(200, {
      roomCode,
      lotDurationMs: result.lotDurationMs,
      lotDurationSeconds: Math.round(result.lotDurationMs / 1000),
    });
  } catch (err) {
    return handleFunctionError(err);
  }
};
