import type { Handler } from '@netlify/functions';
import { applyCloseLotTransition } from '../../src/engine/lotTransitions';
import {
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
    const body = parseJsonBody<{ roomCode?: string; lotIndex?: number; force?: boolean }>(event);
    roomCode = normalizeRoomCode(body.roomCode);
    lotIndex = typeof body.lotIndex === 'number' ? body.lotIndex : undefined;

    const { byId } = loadHeroineMapsServer();
    const { db } = getFirebaseAdmin();
    const { result, serverNow } = await runRoomTransaction(
      db.ref(`rooms/${roomCode}`),
      (current, now) => {
        const currentHeroineId = current.auction?.currentLot?.heroineId;
        const heroineName = currentHeroineId ? byId.get(currentHeroineId)?.name : undefined;
        return applyCloseLotTransition(current, {
          uid,
          requestedLotIndex: lotIndex,
          force: Boolean(body.force),
          heroineName,
          serverNowMs: now,
        });
      },
      { roomKey: roomCode, skipPreReadIfWarm: true },
    );

    return jsonResponse(200, {
      roomCode,
      lotIndex: result.lotIndex,
      outcome: result.outcome,
      winnerName: result.winnerName,
      alreadyClosed: result.alreadyClosed,
      closedAt: result.closedAt,
      serverNow,
    });
  } catch (err) {
    logAuctionError({ fn: 'close-lot', roomCode, lotIndex, err });
    return handleFunctionError(err);
  }
};
