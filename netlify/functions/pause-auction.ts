import type { Handler } from '@netlify/functions';
import { appendActivityEvent } from '../../src/engine/lotTransitions';
import { getLiveBidCore, getLiveBidDeadlineMs } from '../../src/engine/multiplayerRules';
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
    await runRoomTransaction(db.ref(`rooms/${roomCode}`), (current, now) => {
      if (current.metadata.hostUid !== uid) {
        return { abortReason: 'Only the room host can pause the auction.', statusCode: 403 };
      }
      if (current.metadata.status !== 'active') {
        return { abortReason: `Room is not active (status: ${current.metadata.status}).`, statusCode: 409 };
      }
      current.metadata.status = 'paused';
      current.metadata.pausedAt = now;
      const liveCore = getLiveBidCore(current.liveBid);
      if (liveCore && liveCore.status === 'open') {
        const deadline = getLiveBidDeadlineMs(liveCore, current.metadata.lotDurationMs);
        current.metadata.remainingMsOnPause = Math.max(0, deadline - now);
      } else if (current.auction?.currentLot?.status === 'open') {
        current.metadata.remainingMsOnPause = Math.max(0, current.auction.currentLot.endsAt - now);
      }
      const hostStudio = current.players?.[uid]?.studioName ?? 'Host';
      appendActivityEvent(current, {
        id: `auction_paused_${now}`,
        type: 'AUCTION_PAUSED',
        uid,
        studioName: hostStudio,
        at: now,
        message: `${hostStudio} paused the auction.`,
      });
      return { nextState: current, result: true };
    });

    return jsonResponse(200, { roomCode, status: 'paused' });
  } catch (err) {
    return handleFunctionError(err);
  }
};
