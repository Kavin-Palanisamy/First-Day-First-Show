import type { Handler } from '@netlify/functions';
import type { AuctionSet } from '../../src/engine/heroineTypes';
import { applySkipSetTransition } from '../../src/engine/lotTransitions';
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
  try {
    const uid = await verifyBearerUser(event);
    const body = parseJsonBody<{ roomCode?: string; set?: AuctionSet }>(event);
    roomCode = normalizeRoomCode(body.roomCode);

    const { byId } = loadHeroineMapsServer();
    const { db } = getFirebaseAdmin();
    const { result, serverNow } = await runRoomTransaction(
      db.ref(`rooms/${roomCode}`),
      (current, now) =>
        applySkipSetTransition(current, {
          uid,
          targetSet: body.set,
          heroineById: byId,
          serverNowMs: now,
        }),
      { roomKey: roomCode, skipPreReadIfWarm: true },
    );

    return jsonResponse(200, {
      roomCode,
      ...result,
      serverNow,
    });
  } catch (err) {
    logAuctionError({ fn: 'skip-set', roomCode, err });
    return handleFunctionError(err);
  }
};
