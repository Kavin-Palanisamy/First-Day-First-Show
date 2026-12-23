import type { Handler } from '@netlify/functions';
import { canLockSquad } from '../../src/engine/multiplayerRules';
import {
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
    const body = parseJsonBody<{ roomCode?: string }>(event);
    const roomCode = normalizeRoomCode(body.roomCode);

    const { db } = getFirebaseAdmin();
    await runRoomTransaction(db.ref(`rooms/${roomCode}`), (current) => {
      if (!current.players?.[uid]) {
        return { abortReason: 'Player is not authorized in this room.', statusCode: 403 };
      }
      const check = canLockSquad(current.players[uid]);
      if (!check.allowed) {
        return { abortReason: check.reason ?? 'Could not lock squad.', statusCode: 409 };
      }
      current.players[uid].locked = true;
      return { nextState: current, result: true };
    });

    return jsonResponse(200, { roomCode, locked: true });
  } catch (err) {
    return handleFunctionError(err);
  }
};
