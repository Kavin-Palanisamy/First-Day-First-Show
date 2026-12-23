import type { Handler } from '@netlify/functions';
import type { RoomState } from '../../src/engine/multiplayerTypes';
import {
  HttpError,
  getFirebaseAdmin,
  handleFunctionError,
  jsonResponse,
  normalizeRoomCode,
  verifyBearerUser,
} from './_shared/firebaseAdmin';

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'GET') {
    return jsonResponse(405, { error: 'Method not allowed.' });
  }

  try {
    const uid = await verifyBearerUser(event);
    const roomCode = normalizeRoomCode(event.queryStringParameters?.roomCode);

    const { db } = getFirebaseAdmin();
    const snap = await db.ref(`rooms/${roomCode}`).get();
    if (!snap.exists()) {
      throw new HttpError(404, 'Room not found.');
    }
    const room = snap.val() as RoomState;
    if (!room.players?.[uid]) {
      throw new HttpError(403, 'You are not a member of this room.');
    }
    if (room.metadata.status !== 'finished' || !room.results) {
      throw new HttpError(403, 'Final results remain sealed until the auction finishes.');
    }

    return jsonResponse(200, room.results);
  } catch (err) {
    return handleFunctionError(err);
  }
};
