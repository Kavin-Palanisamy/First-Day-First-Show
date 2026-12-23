import {
  limitToLast,
  onValue,
  orderByChild,
  query,
  ref,
  serverTimestamp,
  set,
  type Database,
} from 'firebase/database';
import type { RoomChatMessage, RoomPlayer } from '../engine/multiplayerTypes';
import { ensureAnonymousUser, getFirebaseClient } from './client';

export const MAX_CHAT_MESSAGE_LENGTH = 500;
export const MAX_CHAT_HISTORY = 60;

export function normalizeChatText(raw: string): string {
  return raw.trim();
}

export function validateChatText(raw: string): { valid: boolean; text: string; reason: string | null } {
  const text = normalizeChatText(raw);
  if (text.length === 0) {
    return { valid: false, text, reason: 'Message cannot be empty.' };
  }
  if (text.length > MAX_CHAT_MESSAGE_LENGTH) {
    return {
      valid: false,
      text,
      reason: `Message exceeds ${MAX_CHAT_MESSAGE_LENGTH} characters.`,
    };
  }
  return { valid: true, text, reason: null };
}

export function subscribeToRoomChat(
  roomCode: string,
  onMessages: (messages: RoomChatMessage[]) => void,
  onError?: (err: Error) => void,
  dbOverride?: Database,
): () => void {
  const db = dbOverride ?? getFirebaseClient().db;
  const chatQuery = query(
    ref(db, `rooms/${roomCode}/chat`),
    orderByChild('at'),
    limitToLast(MAX_CHAT_HISTORY),
  );

  return onValue(
    chatQuery,
    (snap) => {
      if (!snap.exists()) {
        onMessages([]);
        return;
      }
      const val = snap.val() as Record<string, Omit<RoomChatMessage, 'id'>>;
      const list: RoomChatMessage[] = Object.entries(val)
        .map(([id, msg]) => ({
          id,
          uid: msg.uid,
          studioName: msg.studioName,
          playerName: msg.playerName,
          text: msg.text,
          at: msg.at,
        }))
        .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
      onMessages(list);
    },
    (err) => {
      if (onError) onError(err);
    },
  );
}

export async function sendRoomChatMessage(params: {
  roomCode: string;
  player: Pick<RoomPlayer, 'uid' | 'studioName' | 'playerName'>;
  text: string;
  clientMessageId?: string;
  dbOverride?: Database;
  uidOverride?: string;
}): Promise<string> {
  const { roomCode, player, text, clientMessageId, dbOverride, uidOverride } = params;
  const check = validateChatText(text);
  if (!check.valid) {
    throw new Error(check.reason ?? 'Invalid message.');
  }

  let uid = uidOverride;
  if (!uid) {
    const authRes = await ensureAnonymousUser();
    uid = authRes.user.uid;
  }

  const suffix =
    clientMessageId && /^[A-Za-z0-9_-]{4,64}$/.test(clientMessageId)
      ? clientMessageId
      : `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const messageId = `msg_${uid}_${suffix}`;

  const db = dbOverride ?? getFirebaseClient().db;
  await set(ref(db, `rooms/${roomCode}/chat/${messageId}`), {
    uid,
    studioName: player.studioName,
    playerName: player.playerName,
    text: check.text,
    at: serverTimestamp(),
  });

  return messageId;
}
