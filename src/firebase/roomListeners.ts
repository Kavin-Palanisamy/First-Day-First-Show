import { get, onDisconnect, onValue, ref, set, type Database } from 'firebase/database';
import type {
  LiveBidState,
  RoomMetadata,
  RoomPlayer,
  RoomState,
} from '../engine/multiplayerTypes';
import { getFirebaseClient } from './client';

/**
 * Granular room subscription watching ONLY `metadata`, `players`, and `auction`
 * (plus `results` when finished). Excludes `liveBid` so high-frequency bids and
 * PASSes never re-download the full 300-heroine `lotOrder`, `completedLots`, or
 * `players` tree on every bid.
 */
export function subscribeToRoom(
  roomCode: string,
  onData: (room: RoomState | null) => void,
  onError: (err: Error) => void,
): () => void {
  const { db } = getFirebaseClient();
  let metadata: RoomMetadata | null = null;
  let players: Record<string, RoomPlayer> | null = null;
  let auction: RoomState['auction'] | undefined;
  let metadataLoaded = false;
  let playersLoaded = false;

  const emitIfReady = () => {
    if (!metadataLoaded) return;
    if (!metadata) {
      onData(null);
      return;
    }
    if (!playersLoaded) return;
    onData({
      metadata,
      players: players ?? {},
      ...(auction ? { auction } : {}),
    });
  };

  const handleErr = (error: unknown) => {
    onError(error instanceof Error ? error : new Error(String(error)));
  };

  const unsubMeta = onValue(
    ref(db, `rooms/${roomCode}/metadata`),
    (snap) => {
      metadataLoaded = true;
      metadata = snap.exists() ? (snap.val() as RoomMetadata) : null;
      emitIfReady();
    },
    handleErr,
  );

  const unsubPlayers = onValue(
    ref(db, `rooms/${roomCode}/players`),
    (snap) => {
      playersLoaded = true;
      players = snap.exists() ? (snap.val() as Record<string, RoomPlayer>) : {};
      emitIfReady();
    },
    handleErr,
  );

  const unsubAuction = onValue(
    ref(db, `rooms/${roomCode}/auction`),
    (snap) => {
      auction = snap.exists() ? (snap.val() as RoomState['auction']) : undefined;
      emitIfReady();
    },
    handleErr,
  );

  return () => {
    unsubMeta();
    unsubPlayers();
    unsubAuction();
  };
}

export function acceptMonotonicLiveBid(
  state: { latestLotIndex: number; highestBidCountForLot: number },
  next: LiveBidState,
): boolean {
  if (next.lotIndex < state.latestLotIndex) {
    return false;
  }
  if (next.lotIndex > state.latestLotIndex) {
    state.latestLotIndex = next.lotIndex;
    state.highestBidCountForLot = next.bidCount;
    return true;
  }
  if (next.bidCount < state.highestBidCountForLot) {
    return false;
  }
  state.highestBidCountForLot = next.bidCount;
  return true;
}

/**
 * Dedicated minimal listener exclusively for `rooms/{roomCode}/liveBid` (~400 bytes).
 * Enforces monotonic `(lotIndex, bidCount)` guards so stale out-of-order updates
 * from an earlier lot or lower bidCount cannot overwrite newer state.
 */
export function subscribeToLiveBid(
  roomCode: string,
  onData: (liveBid: LiveBidState | null, receivedAtPerfMs: number) => void,
  onError: (err: Error) => void,
  dbOverride?: Database,
): () => void {
  const db = dbOverride ?? getFirebaseClient().db;
  const liveBidRef = ref(db, `rooms/${roomCode}/liveBid`);

  const guardState = { latestLotIndex: -1, highestBidCountForLot: -1 };

  return onValue(
    liveBidRef,
    (snapshot) => {
      const receivedAt = performance.now();
      if (!snapshot.exists()) {
        onData(null, receivedAt);
        return;
      }
      const next = snapshot.val() as LiveBidState;
      if (!acceptMonotonicLiveBid(guardState, next)) {
        return;
      }
      onData(next, receivedAt);
    },
    (error) => {
      onError(error instanceof Error ? error : new Error(String(error)));
    },
  );
}

/**
 * One-shot authoritative read for manual "Sync State" recovery.
 * Does NOT create duplicate listeners or write stale local state back to Firebase.
 */
export async function fetchLatestRoomState(roomCode: string): Promise<RoomState | null> {
  const { db } = getFirebaseClient();
  const snapshot = await get(ref(db, `rooms/${roomCode}`));
  return snapshot.exists() ? (snapshot.val() as RoomState) : null;
}

/**
 * Presence tracking using Firebase .info/connected + onDisconnect.
 * Clients may write ONLY their own `online` and `lastSeen` fields under database.rules.json.
 */
export function registerPlayerPresence(roomCode: string, uid: string): () => void {
  const { db } = getFirebaseClient();
  const connRef = ref(db, '.info/connected');
  const onlineRef = ref(db, `rooms/${roomCode}/players/${uid}/online`);
  const lastSeenRef = ref(db, `rooms/${roomCode}/players/${uid}/lastSeen`);

  return onValue(connRef, (snap) => {
    if (!snap.val()) return;
    void onDisconnect(onlineRef).set(false);
    void onDisconnect(lastSeenRef).set(Date.now());
    void set(onlineRef, true);
    void set(lastSeenRef, Date.now());
  });
}
