import type { Handler } from '@netlify/functions';
import { appendActivityEvent } from '../../src/engine/lotTransitions';
import {
  canFinishAuction,
  computeMultiplayerLeaderboard,
} from '../../src/engine/multiplayerRules';
import {
  getFirebaseAdmin,
  handleFunctionError,
  jsonResponse,
  loadHeroineMapsServer,
  loadPrivateCareerScoresServer,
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
    // Validate required signed heroines before transaction so missing dataset fails clearly
    const preSnap = await db.ref(`rooms/${roomCode}/players`).get();
    const signedIdSet = new Set<string>();
    if (preSnap.exists()) {
      const playersVal = preSnap.val() as Record<string, { signedIds?: string[] }>;
      for (const p of Object.values(playersVal)) {
        for (const id of p.signedIds ?? []) signedIdSet.add(id);
      }
    }
    const { byId } = loadHeroineMapsServer();
    const privateScores = loadPrivateCareerScoresServer({
      throwIfMissing: true,
      requiredHeroineIds: Array.from(signedIdSet),
    });

    const { result } = await runRoomTransaction(db.ref(`rooms/${roomCode}`), (current, now) => {
      if (current.metadata.hostUid !== uid) {
        return { abortReason: 'Only the room host can finish the auction.', statusCode: 403 };
      }
      const check = canFinishAuction(current.players ?? {});
      if (!check.allowed) {
        return { abortReason: check.reason ?? 'Could not finish auction.', statusCode: 409 };
      }

      const leaderboard = computeMultiplayerLeaderboard(
        current.players,
        privateScores,
        current.metadata.unitVersion,
        current.auction?.completedLots,
        byId,
      );
      current.metadata.status = 'finished';
      current.metadata.finishedAt = now;
      current.results = {
        completedAt: now,
        leaderboard,
      };
      appendActivityEvent(current, {
        id: 'auction_completed',
        type: 'AUCTION_COMPLETED',
        at: now,
        message: 'Auction completed — final results are ready.',
      });
      return { nextState: current, result: { leaderboardCount: leaderboard.length } };
    });

    return jsonResponse(200, {
      roomCode,
      status: 'finished',
      leaderboardCount: result.leaderboardCount,
    });
  } catch (err) {
    return handleFunctionError(err);
  }
};
