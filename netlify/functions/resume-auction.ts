import type { Handler } from '@netlify/functions';
import { appendActivityEvent } from '../../src/engine/lotTransitions';
import { getLiveBidCore } from '../../src/engine/multiplayerRules';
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
    const { serverNow } = await runRoomTransaction(db.ref(`rooms/${roomCode}`), (current, now) => {
      if (current.metadata.hostUid !== uid) {
        return { abortReason: 'Only the room host can resume the auction.', statusCode: 403 };
      }
      if (current.metadata.status !== 'paused') {
        return { abortReason: `Room is not paused (status: ${current.metadata.status}).`, statusCode: 409 };
      }
      const remaining = current.metadata.remainingMsOnPause ?? current.metadata.lotDurationMs ?? 10_000;
      current.metadata.status = 'active';
      delete current.metadata.pausedAt;
      delete current.metadata.remainingMsOnPause;
      const liveCore = getLiveBidCore(current.liveBid);
      if (liveCore && liveCore.status === 'open') {
        liveCore.initialEndsAt = now + Math.max(1000, remaining);
        liveCore.lastBidAt = 0;
      }
      if (current.auction?.currentLot?.status === 'open') {
        current.auction.currentLot.endsAt = now + Math.max(1000, remaining);
      }
      const hostStudio = current.players?.[uid]?.studioName ?? 'Host';
      appendActivityEvent(current, {
        id: `auction_resumed_${now}`,
        type: 'AUCTION_RESUMED',
        uid,
        studioName: hostStudio,
        at: now,
        message: `${hostStudio} resumed the auction.`,
      });
      return { nextState: current, result: true };
    });

    return jsonResponse(200, { roomCode, status: 'active', serverNow });
  } catch (err) {
    return handleFunctionError(err);
  }
};
