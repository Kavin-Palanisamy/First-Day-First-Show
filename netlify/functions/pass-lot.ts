import type { Handler } from '@netlify/functions';
import { applyPassLotTransition } from '../../src/engine/lotTransitions';
import {
  HttpError,
  getFirebaseAdmin,
  handleFunctionError,
  jsonResponse,
  loadHeroineMapsServer,
  logAuctionError,
  normalizeRoomCode,
  parseJsonBody,
  runRoomTransaction,
  verifyBearerUser,
} from './_shared/firebaseAdmin';

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed.' });
  }

  let roomCode: string | undefined;
  let lotIndex: number | undefined;
  try {
    const uid = await verifyBearerUser(event);
    const body = parseJsonBody<{ roomCode?: string; lotIndex?: number }>(event);
    roomCode = normalizeRoomCode(body.roomCode);
    lotIndex = body.lotIndex;
    if (typeof lotIndex !== 'number') {
      throw new HttpError(400, 'lotIndex is required.');
    }

    const { byId } = loadHeroineMapsServer();
    const { db } = getFirebaseAdmin();
    const { result, serverNow, serverDurationMs } = await runRoomTransaction(
      db.ref(`rooms/${roomCode}`),
      (current, now) => {
        const currentHeroineId = current.auction?.currentLot?.heroineId;
        const heroineName = currentHeroineId ? byId.get(currentHeroineId)?.name : undefined;
        return applyPassLotTransition(current, {
          uid,
          requestedLotIndex: lotIndex!,
          heroineName,
          serverNowMs: now,
        });
      },
      { roomKey: roomCode, skipPreReadIfWarm: true },
    );

    return jsonResponse(200, {
      roomCode,
      lotIndex: result.lotIndex,
      alreadyPassed: result.alreadyPassed,
      passedCount: result.passedCount,
      eligibleCount: result.eligibleCount,
      closedEarly: result.closedEarly,
      outcome: result.outcome,
      winnerName: result.winnerName,
      closedAt: result.closedAt,
      serverNow,
      serverDurationMs,
    });
  } catch (err) {
    logAuctionError({ fn: 'pass-lot', roomCode, lotIndex, err });
    return handleFunctionError(err);
  }
};
