import type { Handler } from '@netlify/functions';

import {
  MULTIPLAYER_STARTING_PURSE_HALF_CR,
  canJoinRoom,
} from '../../src/engine/multiplayerRules';

import type {
  RoomPlayer,
  RoomState,
} from '../../src/engine/multiplayerTypes';

import {
  HttpError,
  getFirebaseAdmin,
  handleFunctionError,
  jsonResponse,
  normalizeRoomCode,
  parseJsonBody,
  verifyBearerUser,
} from './_shared/firebaseAdmin';


export const handler: Handler = async (event) => {

  // Only POST requests are accepted.
  if (event.httpMethod !== 'POST') {
    return jsonResponse(405, {
      error: 'Method not allowed.',
    });
  }

  try {

    // 1. Verify Firebase authenticated user.
    const uid = await verifyBearerUser(event);

    // 2. Read request body.
    const body = parseJsonBody<{
      roomCode?: string;
      playerName?: string;
      studioName?: string;
    }>(event);

    // 3. Validate input.
    const roomCode = normalizeRoomCode(body.roomCode);

    const playerName = (body.playerName ?? '')
      .trim()
      .slice(0, 32);

    const studioName = (body.studioName ?? '')
      .trim()
      .slice(0, 36);

    if (!playerName || !studioName) {
      throw new HttpError(
        400,
        'Player name and studio name are required.'
      );
    }

    // 4. Connect to Firebase Realtime Database.
    const { db } = getFirebaseAdmin();

    const roomRef = db.ref(`rooms/${roomCode}`);

    // 5. Confirm that the room exists.
    const initialSnapshot = await roomRef.get();

    if (
      !initialSnapshot.exists() ||
      !initialSnapshot.child('metadata').exists()
    ) {
      throw new HttpError(
        404,
        'Room not found. Check the invitation code.'
      );
    }

    const initialRoom = initialSnapshot.val() as RoomState;

    // 6. Prepare transaction state.
    let rejectReason: string | null = null;

    let joinedPlayer: RoomPlayer | null = null;

    let callbackCount = 0;

    // 7. Atomically add the participant.
    const tx = await roomRef.transaction(
      (current: RoomState | null) => {

        callbackCount++;

        rejectReason = null;
        joinedPlayer = null;

        /*
         * Firebase may initially invoke the transaction callback
         * with null when its local data is not populated.
         *
         * Use the previously read snapshot only on that first
         * invocation. Firebase's transaction mechanism still
         * checks for concurrent server-side changes and retries
         * when necessary.
         */
        const source =
          current ??
          (callbackCount === 1 ? initialRoom : null);

        if (!source || !source.metadata) {
          rejectReason = 'Room no longer exists.';
          return undefined;
        }

        // 8. Get existing players.
        const players = source.players ?? {};
const now = Date.now();

// Handle an existing participant reconnecting.
const existingPlayer = players[uid];

if (existingPlayer) {
  const refreshedPlayer: RoomPlayer = {
    ...existingPlayer,
    online: true,
    lastSeen: now,
  };

  joinedPlayer = refreshedPlayer;

  return {
    ...source,
    players: {
      ...players,
      [uid]: refreshedPlayer,
    },
  };
}

const check = canJoinRoom(source.metadata, players, uid);

        if (!check.allowed) {
          rejectReason = check.reason;
          return undefined;
        }

        const existingOrders = Object.values(players).map((p) => p.joinOrder ?? 0);
        const nextOrder = existingOrders.length > 0 ? Math.max(...existingOrders) + 1 : 0;
        const isV2 = source.metadata.unitVersion === 2;

        const player: RoomPlayer = {
          uid,
          studioId: `studio_${nextOrder + 1}`,
          playerName,
          studioName,
          role: 'player',
          joinOrder: nextOrder,
          ...(isV2 ? { purseQuarterCr: 400 } : { purseHalfCr: MULTIPLAYER_STARTING_PURSE_HALF_CR }),
          signedIds: [],
          signedCount: 0,
          locked: false,
          online: true,
          lastSeen: now,
        };

        joinedPlayer = player;

        const updatedAuction = {
          ...(source.auction ?? {}),
          activity: {
            ...(source.auction?.activity ?? {}),
            [`player_joined_${uid}`]: {
              id: `player_joined_${uid}`,
              type: 'PLAYER_JOINED' as const,
              uid,
              studioName,
              at: now,
              message: `${studioName} (${playerName}) joined the casting room.`,
            },
          },
        };

        // 11. Return updated room state.
        return {
          ...source,
          players: {
            ...players,
            [uid]: player,
          },
          auction: updatedAuction,
        };
      }
    );

    // 12. Verify transaction result.
    if (!tx.committed) {
      throw new HttpError(
        409,
        rejectReason ?? 'Could not join room. Please try again.'
      );
    }

    // Read the actual committed player from Firebase.
    const committedPlayer = tx.snapshot
      .child('players')
      .child(uid)
      .val() as RoomPlayer | null;

    if (!committedPlayer) {
      throw new HttpError(
        500,
        'Room updated, but participant confirmation failed.'
      );
    }

    // 13. Return successful response.
    return jsonResponse(200, {
      success: true,

      message: 'Successfully joined the auction room.',

      roomCode,

      player: committedPlayer,
    });

  } catch (err) {

    return handleFunctionError(err);

  }
};