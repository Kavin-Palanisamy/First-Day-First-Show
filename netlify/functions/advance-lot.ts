import type { Handler } from '@netlify/functions';
import { applyAdvanceLotTransition } from '../../src/engine/lotTransitions';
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
  let fromLotIndex: number | undefined;
  try {
    const uid = await verifyBearerUser(event);
    const body = parseJsonBody<{ roomCode?: string; fromLotIndex?: number; force?: boolean }>(event);
    roomCode = normalizeRoomCode(body.roomCode);
    fromLotIndex = typeof body.fromLotIndex === 'number' ? body.fromLotIndex : undefined;

    const { byId } = loadHeroineMapsServer();

    const { db } = getFirebaseAdmin();
    const { result, serverNow } = await runRoomTransaction(
      db.ref(`rooms/${roomCode}`),
      (current, now) =>
        applyAdvanceLotTransition(current, {
          uid,
          fromLotIndex,
          force: Boolean(body.force),
          heroineById: byId,
          serverNowMs: now,
        }),
      { roomKey: roomCode, skipPreReadIfWarm: true },
    );

    if (result.exhausted) {
      return jsonResponse(200, { roomCode, exhausted: true, serverNow });
    }

    return jsonResponse(200, {
      roomCode,
      lotIndex: result.lotIndex,
      reopened: result.reopened,
      alreadyAdvanced: result.alreadyAdvanced,
      endsAt: result.endsAt,
      serverNow,
    });
  } catch (err) {
    logAuctionError({ fn: 'advance-lot', roomCode, lotIndex: fromLotIndex, err });
    return handleFunctionError(err);
  }
};
