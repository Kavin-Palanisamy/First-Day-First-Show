import type { Handler } from '@netlify/functions';
import { appendActivityEvent } from '../../src/engine/lotTransitions';
import {
  MULTIPLAYER_CURRENT_UNIT_VERSION,
  MULTIPLAYER_MAX_SIGNINGS,
  MULTIPLAYER_MIN_SIGNINGS,
  MULTIPLAYER_STARTING_PURSE_CR,
  MULTIPLAYER_STARTING_PURSE_QUARTER_CR,
  generateRoomCode,
  normalizeLotDurationMs,
} from '../../src/engine/multiplayerRules';
import type { RoomMetadata, RoomPlayer, RoomState } from '../../src/engine/multiplayerTypes';
import {
  HttpError,
  getFirebaseAdmin,
  handleFunctionError,
  jsonResponse,
  parseJsonBody,
  verifyBearerUser,
} from './_shared/firebaseAdmin';

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed.' });
  }

  try {
    const uid = await verifyBearerUser(event);
    const body = parseJsonBody<{
      playerName?: string;
      studioName?: string;
      lotDurationSeconds?: number;
    }>(event);
    const playerName = (body.playerName ?? '').trim().slice(0, 32);
    const studioName = (body.studioName ?? '').trim().slice(0, 36);
    let lotDurationMs: number;
    try {
      lotDurationMs = normalizeLotDurationMs(body.lotDurationSeconds, true);
    } catch (err) {
      throw new HttpError(400, err instanceof Error ? err.message : 'Invalid timer duration.');
    }

    if (!playerName || !studioName) {
      throw new HttpError(400, 'Player name and studio name are required.');
    }

    const { db } = getFirebaseAdmin();
    let roomCode = '';
    for (let attempt = 0; attempt < 6; attempt++) {
      const candidate = generateRoomCode(6);
      const snap = await db.ref(`rooms/${candidate}/metadata`).get();
      if (!snap.exists()) {
        roomCode = candidate;
        break;
      }
    }
    if (!roomCode) {
      throw new HttpError(500, 'Could not allocate a unique room code. Please try again.');
    }

    const now = Date.now();
    const metadata: RoomMetadata = {
      roomCode,
      hostUid: uid,
      status: 'waiting',
      unitVersion: MULTIPLAYER_CURRENT_UNIT_VERSION,
      maxPlayers: null,
      startingPurse: MULTIPLAYER_STARTING_PURSE_CR,
      minimumHeroines: MULTIPLAYER_MIN_SIGNINGS,
      maximumHeroines: MULTIPLAYER_MAX_SIGNINGS,
      lotDurationMs,
      createdAt: now,
    };

    const hostPlayer: RoomPlayer = {
      uid,
      studioId: 'studio_1',
      playerName,
      studioName,
      role: 'host',
      joinOrder: 0,
      purseQuarterCr: MULTIPLAYER_STARTING_PURSE_QUARTER_CR,
      signedIds: [],
      signedCount: 0,
      locked: false,
      online: true,
      lastSeen: now,
    };

    const initialRoom: RoomState = {
      metadata,
      players: { [uid]: hostPlayer },
    };
    appendActivityEvent(initialRoom, {
      id: `player_joined_${uid}`,
      type: 'PLAYER_JOINED',
      uid,
      studioName,
      at: now,
      message: `${studioName} (${playerName}) opened the room.`,
    });

    await db.ref(`rooms/${roomCode}`).set(initialRoom);

    return jsonResponse(201, { roomCode, metadata, player: hostPlayer });
  } catch (err) {
    return handleFunctionError(err);
  }
};
