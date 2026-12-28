import { useCallback, useEffect, useState } from 'react';
import { MotionConfig } from 'framer-motion';
import { LoadingStage } from './components/StateScreens';
import { fetchJsonSafe } from './data/safeFetchJson';
import type { HeroinePublic } from './engine/heroineTypes';
import type { LiveBidState, RoomChatMessage, RoomState } from './engine/multiplayerTypes';
import { subscribeToRoomChat } from './firebase/chat';
import {
  ensureAnonymousUser,
  isFirebaseConfigured,
  subscribeConnectionState,
  subscribeServerTimeOffset,
} from './firebase/client';
import {
  fetchLatestRoomState,
  registerPlayerPresence,
  subscribeToLiveBid,
  subscribeToRoom,
} from './firebase/roomListeners';
import { AwardsNightView } from './views/AwardsNightView';
import { CreateRoomView } from './views/CreateRoomView';
import { CreditsView } from './views/CreditsView';
import { HomeView } from './views/HomeView';
import { JoinRoomView } from './views/JoinRoomView';
import { LiveAuctionView } from './views/LiveAuctionView';
import { RoomLobbyView } from './views/RoomLobbyView';
import { SetsDirectoryView } from './views/SetsDirectoryView';

type AppRoute =
  | { view: 'home' }
  | { view: 'create' }
  | { view: 'join'; roomCode?: string }
  | { view: 'room'; roomCode: string }
  | { view: 'sets' }
  | { view: 'credits' };

function parseRoute(pathname: string): AppRoute {
  if (pathname === '/credits') return { view: 'credits' };
  if (pathname === '/sets') return { view: 'sets' };
  if (pathname === '/create') return { view: 'create' };
  const joinMatch = pathname.match(/^\/join(?:\/([A-Za-z0-9]+))?$/);
  if (joinMatch) return { view: 'join', roomCode: joinMatch[1]?.toUpperCase() };
  const roomMatch = pathname.match(/^\/room\/([A-Za-z0-9]+)$/);
  if (roomMatch) return { view: 'room', roomCode: roomMatch[1].toUpperCase() };
  return { view: 'home' };
}

export function App() {
  const [route, setRoute] = useState<AppRoute>(() =>
    typeof window !== 'undefined' ? parseRoute(window.location.pathname) : { view: 'home' },
  );
  const [heroines, setHeroines] = useState<HeroinePublic[]>([]);
  const [room, setRoom] = useState<RoomState | null>(null);
  const [liveBid, setLiveBid] = useState<LiveBidState | null>(null);
  const [chatMessages, setChatMessages] = useState<RoomChatMessage[]>([]);
  const [liveBidReceivedPerfMs, setLiveBidReceivedPerfMs] = useState<number>(0);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [uid, setUid] = useState<string | null>(null);
  const [serverTimeOffsetMs, setServerTimeOffsetMs] = useState(0);
  const [connected, setConnected] = useState(true);

  const navigate = useCallback((path: string) => {
    if (typeof window !== 'undefined') {
      window.history.pushState(null, '', path);
    }
    setRoute(parseRoute(path));
    setRoomError(null);
  }, []);

  useEffect(() => {
    const onPop = () => setRoute(parseRoute(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    fetchJsonSafe<HeroinePublic[]>('/heroines.json', { cache: 'no-store' })
      .then((data) => {
        if (Array.isArray(data)) setHeroines(data);
      })
      .catch(() => {
        setHeroines([]);
      });
  }, []);

  const handleSyncState = useCallback(async (roomCode: string) => {
    const latest = await fetchLatestRoomState(roomCode);
    if (!latest) {
      throw new Error('Room state not found on server.');
    }
    setRoom(latest);
    if (latest.liveBid !== undefined) {
      setLiveBid(latest.liveBid);
      setLiveBidReceivedPerfMs(performance.now());
    }
    setRoomError(null);
  }, []);

  const activeRoomCode = route.view === 'room' ? route.roomCode : null;

  // Subscribe to active multiplayer room (depends ONLY on roomCode so renders never recreate listeners)
  useEffect(() => {
    if (!activeRoomCode) {
      setRoom(null);
      setLiveBid(null);
      setChatMessages([]);
      return;
    }
    if (!isFirebaseConfigured()) {
      setRoomError('Firebase is not configured. See FIREBASE_SETUP.md.');
      return;
    }

    let cancelled = false;
    let unsubRoom: (() => void) | undefined;
    let unsubLiveBid: (() => void) | undefined;
    let unsubChat: (() => void) | undefined;
    let unsubPresence: (() => void) | undefined;
    let unsubOffset: (() => void) | undefined;
    let unsubConn: (() => void) | undefined;

    ensureAnonymousUser()
      .then(({ user }) => {
        if (cancelled) return;
        setUid(user.uid);
        unsubOffset = subscribeServerTimeOffset(setServerTimeOffsetMs);
        unsubConn = subscribeConnectionState(setConnected);
        unsubPresence = registerPlayerPresence(activeRoomCode, user.uid);
        unsubRoom = subscribeToRoom(
          activeRoomCode,
          (data) => {
            if (!cancelled) {
              setRoom(data);
              if (!data) setRoomError('Room not found or access denied.');
            }
          },
          (err) => {
            if (!cancelled) setRoomError(err.message);
          },
        );
        unsubLiveBid = subscribeToLiveBid(
          activeRoomCode,
          (nextLiveBid, receivedAt) => {
            if (!cancelled) {
              setLiveBid(nextLiveBid);
              setLiveBidReceivedPerfMs(receivedAt);
            }
          },
          (err) => {
            if (!cancelled) setRoomError(err.message);
          },
        );
        unsubChat = subscribeToRoomChat(
          activeRoomCode,
          (msgs) => {
            if (!cancelled) setChatMessages(msgs);
          },
          (err) => {
            if (!cancelled) console.warn('Chat listener error:', err.message);
          },
        );
      })
      .catch((err) => {
        if (!cancelled) setRoomError(err instanceof Error ? err.message : String(err));
      });

    return () => {
      cancelled = true;
      unsubRoom?.();
      unsubLiveBid?.();
      unsubChat?.();
      unsubPresence?.();
      unsubOffset?.();
      unsubConn?.();
    };
  }, [activeRoomCode]);

  return (
    <MotionConfig reducedMotion="user">
      {route.view === 'home' && (
        <HomeView
          onCreateRoom={() => navigate('/create')}
          onJoinRoom={() => navigate('/join')}
          onOpenSets={() => navigate('/sets')}
          onOpenCredits={() => navigate('/credits')}
        />
      )}

      {route.view === 'sets' && (
        <SetsDirectoryView
          heroines={heroines}
          room={room}
          onHome={() => navigate('/')}
        />
      )}

      {route.view === 'create' && (
        <CreateRoomView
          onBack={() => navigate('/')}
          onRoomCreated={(code) => navigate(`/room/${code}`)}
        />
      )}

      {route.view === 'join' && (
        <JoinRoomView
          initialRoomCode={route.roomCode}
          onBack={() => navigate('/')}
          onJoined={(code) => navigate(`/room/${code}`)}
        />
      )}

      {route.view === 'credits' && <CreditsView onBack={() => navigate('/')} />}

      {route.view === 'room' && (
        <>
          {roomError ? (
            <div className="min-h-screen bg-[#0E0B14] text-[#F6F1E7] flex items-center justify-center p-6">
              <div className="border-2 border-[#E0245E] bg-[#16121F] max-w-md w-full p-8 text-center">
                <div className="text-xs font-extrabold uppercase tracking-widest text-[#E0245E]">
                  ROOM ERROR
                </div>
                <p className="text-sm text-[#EAE1D0] mt-3">{roomError}</p>
                <button
                  type="button"
                  onClick={() => navigate('/')}
                  className="mt-6 px-6 py-2.5 bg-[#FFB000] text-[#17121E] font-extrabold text-xs uppercase cursor-pointer"
                >
                  Back Home
                </button>
              </div>
            </div>
          ) : !room || !uid ? (
            <LoadingStage message={`Connecting to room ${route.roomCode}…`} />
          ) : room.metadata.status === 'waiting' ? (
            <RoomLobbyView
              room={room}
              currentUid={uid}
              eligibleHeroineCount={
                heroines.length > 0
                  ? heroines.filter((h) => h.auctionEligible !== false).length
                  : undefined
              }
            />
          ) : room.metadata.status === 'finished' ? (
            <AwardsNightView
              roomCode={room.metadata.roomCode}
              heroines={heroines}
              onHome={() => navigate('/')}
            />
          ) : (
            <LiveAuctionView
              room={room}
              liveBid={liveBid}
              liveBidReceivedPerfMs={liveBidReceivedPerfMs}
              chatMessages={chatMessages}
              currentUid={uid}
              heroines={heroines}
              serverTimeOffsetMs={serverTimeOffsetMs}
              connected={connected}
              onSyncState={() => handleSyncState(room.metadata.roomCode)}
            />
          )}
        </>
      )}
    </MotionConfig>
  );
}

export default App;
