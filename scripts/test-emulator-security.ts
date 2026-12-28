import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { get, onValue, ref, runTransaction, serverTimestamp, set } from 'firebase/database';
import { computeMinReserveTableQuarterCr } from '../src/engine/multiplayerRules';
import type { LiveBidCoreState, LiveBidState, RoomPlayer, RoomState } from '../src/engine/multiplayerTypes';

function makeRoomSeed(overrides?: {
  status?: RoomState['metadata']['status'];
  lotDurationMs?: number;
  bidState?: Record<string, unknown>;
  passes?: Record<string, true>;
  playerOverrides?: Record<string, Partial<RoomPlayer>>;
}): RoomState {
  const now = Date.now();
  const basePool = Array.from({ length: 20 }, () => 4); // ₹1 Cr each in quarter-Cr units
  const studioNames = [
    'Madras Talkies',
    'Cauvery Pictures',
    'Vaigai Films',
    'Kovai Studios',
    'Nellai Reels',
    'Chettinad Cinema',
    'Chola Talkies',
    'Pandya Pictures',
  ];
  const basePlayers: Record<string, RoomPlayer> = {};
  for (let i = 0; i < 8; i++) {
    const uid = `u${i + 1}`;
    basePlayers[uid] = {
      uid,
      studioId: `studio_${i + 1}`,
      playerName: i === 0 ? 'Host' : `P${i + 1}`,
      studioName: studioNames[i],
      role: i === 0 ? 'host' : 'player',
      joinOrder: i,
      purseQuarterCr: 400,
      signedIds: [],
      signedCount: 0,
      locked: false,
      online: true,
      lastSeen: now,
      ...(overrides?.playerOverrides?.[uid] ?? {}),
    };
  }

  return {
    metadata: {
      roomCode: 'EMU001',
      hostUid: 'u1',
      status: overrides?.status ?? 'active',
      unitVersion: 2,
      maxPlayers: null,
      startingPurse: 100,
      minimumHeroines: 15,
      maximumHeroines: 20,
      lotDurationMs: overrides?.lotDurationMs ?? 10_000,
      createdAt: now - 5000,
      startedAt: now,
    },
    players: basePlayers,
    liveBid: {
      bidState: {
        lotIndex: 0,
        heroineId: '1473119',
        set: 'Trending South Indian Heroines',
        status: 'open',
        basePriceQuarterCr: 4,
        currentPriceQuarterCr: 4,
        highestBidderUid: '',
        highestBidderStudioName: '',
        bidCount: 0,
        initialEndsAt: now + 60_000,
        lastBidAt: 0,
        minReserveByNeedQuarterCr: computeMinReserveTableQuarterCr(basePool),
        ...(overrides?.bidState ?? {}),
      },
      ...(overrides?.passes ? { passes: overrides.passes } : {}),
    },
  };
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

async function seedRoom(env: RulesTestEnvironment, roomCode: string, state: RoomState) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await set(ref(ctx.database(), `rooms/${roomCode}`), state);
  });
}

async function main() {
  const rules = fs.readFileSync(path.resolve(process.cwd(), 'database.rules.json'), 'utf8');
  const env = await initializeTestEnvironment({
    projectId: 'first-day-first-show-test',
    database: {
      host: '127.0.0.1',
      port: 9000,
      rules,
    },
  });

  let passedTests = 0;
  const runCase = async (name: string, fn: () => Promise<void>) => {
    await fn();
    passedTests += 1;
    console.log(`PASS [${passedTests}]: ${name}`);
  };

  try {
    // 1. Unauthenticated bid denied
    await runCase('1. Unauthenticated bid denied', async () => {
      await seedRoom(env, 'EMU001', makeRoomSeed());
      const unauthDb = env.unauthenticatedContext().database();
      await assertFails(
        runTransaction(ref(unauthDb, 'rooms/EMU001/liveBid/bidState'), (curr: LiveBidCoreState | null) =>
          curr
            ? {
              ...curr,
              highestBidderUid: 'u1',
              highestBidderStudioName: 'Madras Talkies',
              bidCount: curr.bidCount + 1,
              lastBidAt: serverTimestamp() as unknown as number,
            }
            : curr,
        ),
      );
    });

    // 2. Non-member bid denied
    await runCase('2. Non-member bid denied', async () => {
      await seedRoom(env, 'EMU001', makeRoomSeed());
      const outsiderDb = env.authenticatedContext('outsider').database();
      await assertFails(
        runTransaction(ref(outsiderDb, 'rooms/EMU001/liveBid/bidState'), (curr: LiveBidCoreState | null) =>
          curr
            ? {
              ...curr,
              highestBidderUid: 'outsider',
              highestBidderStudioName: 'Rogue',
              bidCount: curr.bidCount + 1,
              lastBidAt: serverTimestamp() as unknown as number,
            }
            : curr,
        ),
      );
    });

    // 3. Valid member bid accepted
    await runCase('3. Valid member bid accepted', async () => {
      await seedRoom(env, 'EMU001', makeRoomSeed());
      const u1Db = env.authenticatedContext('u1').database();
      await assertSucceeds(
        runTransaction(ref(u1Db, 'rooms/EMU001/liveBid/bidState'), (curr: LiveBidCoreState | null) =>
          curr
            ? {
              ...curr,
              currentPriceQuarterCr: 4,
              highestBidderUid: 'u1',
              highestBidderStudioName: 'Madras Talkies',
              bidCount: 1,
              lastBidAt: serverTimestamp() as unknown as number,
            }
            : curr,
        ),
      );
    });

    // 4. Incorrect bid increment denied
    await runCase('4. Incorrect bid increment denied', async () => {
      await seedRoom(
        env,
        'EMU001',
        makeRoomSeed({
          bidState: {
            currentPriceQuarterCr: 4,
            highestBidderUid: 'u1',
            highestBidderStudioName: 'Madras Talkies',
            bidCount: 1,
            lastBidAt: Date.now(),
          },
        }),
      );
      const u2Db = env.authenticatedContext('u2').database();
      await assertFails(
        runTransaction(ref(u2Db, 'rooms/EMU001/liveBid/bidState'), (curr: LiveBidCoreState | null) =>
          curr
            ? {
              ...curr,
              currentPriceQuarterCr: 7, // must be 5 (+0.25 Cr)
              highestBidderUid: 'u2',
              highestBidderStudioName: 'Cauvery Pictures',
              bidCount: 2,
              lastBidAt: serverTimestamp() as unknown as number,
            }
            : curr,
        ),
      );
    });

    // 5. Excessive bid jump denied
    await runCase('5. Excessive bid denied', async () => {
      await seedRoom(env, 'EMU001', makeRoomSeed());
      const u1Db = env.authenticatedContext('u1').database();
      await assertFails(
        runTransaction(ref(u1Db, 'rooms/EMU001/liveBid/bidState'), (curr: LiveBidCoreState | null) =>
          curr
            ? {
              ...curr,
              currentPriceQuarterCr: 20, // opening must be basePriceQuarterCr = 4
              highestBidderUid: 'u1',
              highestBidderStudioName: 'Madras Talkies',
              bidCount: 1,
              lastBidAt: serverTimestamp() as unknown as number,
            }
            : curr,
        ),
      );
    });

    // 6. Insufficient purse denied
    await runCase('6. Insufficient purse denied', async () => {
      await seedRoom(
        env,
        'EMU001',
        makeRoomSeed({ playerOverrides: { u1: { purseQuarterCr: 2, signedCount: 14 } } }),
      );
      const u1Db = env.authenticatedContext('u1').database();
      await assertFails(
        runTransaction(ref(u1Db, 'rooms/EMU001/liveBid/bidState'), (curr: LiveBidCoreState | null) =>
          curr
            ? {
              ...curr,
              currentPriceQuarterCr: 4,
              highestBidderUid: 'u1',
              highestBidderStudioName: 'Madras Talkies',
              bidCount: 1,
              lastBidAt: serverTimestamp() as unknown as number,
            }
            : curr,
        ),
      );
    });

    // 7. Dynamic reserve violation denied
    await runCase('7. Dynamic reserve violation denied', async () => {
      await seedRoom(
        env,
        'EMU001',
        makeRoomSeed({ playerOverrides: { u1: { purseQuarterCr: 58, signedCount: 0 } } }),
      );
      const u1Db = env.authenticatedContext('u1').database();
      await assertFails(
        runTransaction(ref(u1Db, 'rooms/EMU001/liveBid/bidState'), (curr: LiveBidCoreState | null) =>
          curr
            ? {
              ...curr,
              currentPriceQuarterCr: 4,
              highestBidderUid: 'u1',
              highestBidderStudioName: 'Madras Talkies',
              bidCount: 1,
              lastBidAt: serverTimestamp() as unknown as number,
            }
            : curr,
        ),
      );
    });

    // 8. Locked player denied
    await runCase('8. Locked player denied', async () => {
      await seedRoom(env, 'EMU001', makeRoomSeed({ playerOverrides: { u1: { locked: true } } }));
      const u1Db = env.authenticatedContext('u1').database();
      await assertFails(
        runTransaction(ref(u1Db, 'rooms/EMU001/liveBid/bidState'), (curr: LiveBidCoreState | null) =>
          curr
            ? {
              ...curr,
              currentPriceQuarterCr: 4,
              highestBidderUid: 'u1',
              highestBidderStudioName: 'Madras Talkies',
              bidCount: 1,
              lastBidAt: serverTimestamp() as unknown as number,
            }
            : curr,
        ),
      );
    });

    // 9. Full squad denied
    await runCase('9. Full squad (20) denied', async () => {
      await seedRoom(env, 'EMU001', makeRoomSeed({ playerOverrides: { u1: { signedCount: 20 } } }));
      const u1Db = env.authenticatedContext('u1').database();
      await assertFails(
        runTransaction(ref(u1Db, 'rooms/EMU001/liveBid/bidState'), (curr: LiveBidCoreState | null) =>
          curr
            ? {
              ...curr,
              currentPriceQuarterCr: 4,
              highestBidderUid: 'u1',
              highestBidderStudioName: 'Madras Talkies',
              bidCount: 1,
              lastBidAt: serverTimestamp() as unknown as number,
            }
            : curr,
        ),
      );
    });

    // 10. Forged bidder UID denied
    await runCase('10. Forged bidder UID denied', async () => {
      await seedRoom(env, 'EMU001', makeRoomSeed());
      const u1Db = env.authenticatedContext('u1').database();
      await assertFails(
        runTransaction(ref(u1Db, 'rooms/EMU001/liveBid/bidState'), (curr: LiveBidCoreState | null) =>
          curr
            ? {
              ...curr,
              currentPriceQuarterCr: 4,
              highestBidderUid: 'u2',
              highestBidderStudioName: 'Madras Talkies',
              bidCount: 1,
              lastBidAt: serverTimestamp() as unknown as number,
            }
            : curr,
        ),
      );
    });

    // 11. Forged studio name denied
    await runCase('11. Forged studio name denied', async () => {
      await seedRoom(env, 'EMU001', makeRoomSeed());
      const u1Db = env.authenticatedContext('u1').database();
      await assertFails(
        runTransaction(ref(u1Db, 'rooms/EMU001/liveBid/bidState'), (curr: LiveBidCoreState | null) =>
          curr
            ? {
              ...curr,
              currentPriceQuarterCr: 4,
              highestBidderUid: 'u1',
              highestBidderStudioName: 'Fake Studio',
              bidCount: 1,
              lastBidAt: serverTimestamp() as unknown as number,
            }
            : curr,
        ),
      );
    });

    // 12. Modified lot identity denied
    await runCase('12. Modified lot identity denied', async () => {
      await seedRoom(env, 'EMU001', makeRoomSeed());
      const u1Db = env.authenticatedContext('u1').database();
      await assertFails(
        runTransaction(ref(u1Db, 'rooms/EMU001/liveBid/bidState'), (curr: LiveBidCoreState | null) =>
          curr
            ? {
              ...curr,
              heroineId: '999999',
              currentPriceQuarterCr: 4,
              highestBidderUid: 'u1',
              highestBidderStudioName: 'Madras Talkies',
              bidCount: 1,
              lastBidAt: serverTimestamp() as unknown as number,
            }
            : curr,
        ),
      );
    });

    // 13. Modified initialEndsAt denied
    await runCase('13. Modified initialEndsAt denied', async () => {
      await seedRoom(env, 'EMU001', makeRoomSeed());
      const u1Db = env.authenticatedContext('u1').database();
      await assertFails(
        runTransaction(ref(u1Db, 'rooms/EMU001/liveBid/bidState'), (curr: LiveBidCoreState | null) =>
          curr
            ? {
              ...curr,
              initialEndsAt: curr.initialEndsAt + 500_000,
              currentPriceQuarterCr: 4,
              highestBidderUid: 'u1',
              highestBidderStudioName: 'Madras Talkies',
              bidCount: 1,
              lastBidAt: serverTimestamp() as unknown as number,
            }
            : curr,
        ),
      );
    });

    // 14. Forged timestamp denied
    await runCase('14. Forged numeric lastBidAt denied', async () => {
      await seedRoom(env, 'EMU001', makeRoomSeed());
      const u1Db = env.authenticatedContext('u1').database();
      await assertFails(
        runTransaction(ref(u1Db, 'rooms/EMU001/liveBid/bidState'), (curr: LiveBidCoreState | null) =>
          curr
            ? {
              ...curr,
              currentPriceQuarterCr: 4,
              highestBidderUid: 'u1',
              highestBidderStudioName: 'Madras Talkies',
              bidCount: 1,
              lastBidAt: Date.now() + 999_999,
            }
            : curr,
        ),
      );
    });

    // 15. Expired lot bid denied
    await runCase('15. Expired lot bid denied', async () => {
      await seedRoom(
        env,
        'EMU001',
        makeRoomSeed({ bidState: { initialEndsAt: Date.now() - 5_000, lastBidAt: 0 } }),
      );
      const u1Db = env.authenticatedContext('u1').database();
      await assertFails(
        runTransaction(ref(u1Db, 'rooms/EMU001/liveBid/bidState'), (curr: LiveBidCoreState | null) =>
          curr
            ? {
              ...curr,
              currentPriceQuarterCr: 4,
              highestBidderUid: 'u1',
              highestBidderStudioName: 'Madras Talkies',
              bidCount: 1,
              lastBidAt: serverTimestamp() as unknown as number,
            }
            : curr,
        ),
      );
    });

    // 16. Bid after PASS denied
    await runCase('16. Bid after PASS denied', async () => {
      await seedRoom(env, 'EMU001', makeRoomSeed({ passes: { u1: true } }));
      const u1Db = env.authenticatedContext('u1').database();
      await assertFails(
        runTransaction(ref(u1Db, 'rooms/EMU001/liveBid/bidState'), (curr: LiveBidCoreState | null) =>
          curr
            ? {
              ...curr,
              currentPriceQuarterCr: 4,
              highestBidderUid: 'u1',
              highestBidderStudioName: 'Madras Talkies',
              bidCount: 1,
              lastBidAt: serverTimestamp() as unknown as number,
            }
            : curr,
        ),
      );
    });

    // 17. Duplicate PASS denied
    await runCase('17. Duplicate PASS denied', async () => {
      await seedRoom(env, 'EMU001', makeRoomSeed());
      const u2Db = env.authenticatedContext('u2').database();
      await assertSucceeds(set(ref(u2Db, 'rooms/EMU001/liveBid/passes/u2'), true));
      await assertFails(set(ref(u2Db, 'rooms/EMU001/liveBid/passes/u2'), true));
    });

    // 18. PASS deletion & parent liveBid overwrite denied
    await runCase('18. PASS deletion & parent liveBid write denied', async () => {
      await seedRoom(env, 'EMU001', makeRoomSeed({ passes: { u2: true } }));
      const u2Db = env.authenticatedContext('u2').database();
      const u1Db = env.authenticatedContext('u1').database();
      await assertFails(set(ref(u2Db, 'rooms/EMU001/liveBid/passes/u2'), null));
      await assertFails(
        runTransaction(ref(u1Db, 'rooms/EMU001/liveBid'), (curr: LiveBidState | null) => {
          if (!curr) return curr;
          return {
            bidState: {
              ...curr.bidState,
              currentPriceQuarterCr: 4,
              highestBidderUid: 'u1',
              highestBidderStudioName: 'Madras Talkies',
              bidCount: 1,
              lastBidAt: serverTimestamp() as unknown as number,
            },
          };
        }),
      );
    });

    // 19. Unauthorized changes to passes (passing for another uid or injecting into bidState) denied
    await runCase('19. Unauthorized changes to passes denied', async () => {
      await seedRoom(env, 'EMU001', makeRoomSeed());
      const u1Db = env.authenticatedContext('u1').database();
      await assertFails(set(ref(u1Db, 'rooms/EMU001/liveBid/passes/u2'), true));
      await assertFails(
        runTransaction(ref(u1Db, 'rooms/EMU001/liveBid/bidState'), (curr: LiveBidCoreState | null) =>
          curr
            ? ({
              ...curr,
              currentPriceQuarterCr: 4,
              highestBidderUid: 'u1',
              highestBidderStudioName: 'Madras Talkies',
              bidCount: 1,
              lastBidAt: serverTimestamp() as unknown as number,
              passes: { u2: true },
            } as unknown as LiveBidCoreState)
            : curr,
        ),
      );
    });

    // 20. Unknown fields denied
    await runCase('20. Unknown fields in bidState denied', async () => {
      await seedRoom(env, 'EMU001', makeRoomSeed());
      const u1Db = env.authenticatedContext('u1').database();
      await assertFails(
        runTransaction(ref(u1Db, 'rooms/EMU001/liveBid/bidState'), (curr: LiveBidCoreState | null) =>
          curr
            ? ({
              ...curr,
              currentPriceQuarterCr: 4,
              highestBidderUid: 'u1',
              highestBidderStudioName: 'Madras Talkies',
              bidCount: 1,
              lastBidAt: serverTimestamp() as unknown as number,
              hackedField: true,
            } as unknown as LiveBidCoreState)
            : curr,
        ),
      );
    });

    // 21. Deletion of protected fields denied
    await runCase('21. Deletion of protected fields denied', async () => {
      await seedRoom(env, 'EMU001', makeRoomSeed());
      const u1Db = env.authenticatedContext('u1').database();
      await assertFails(set(ref(u1Db, 'rooms/EMU001/liveBid'), null));
      await assertFails(set(ref(u1Db, 'rooms/EMU001/liveBid/bidState'), null));
      await assertFails(set(ref(u1Db, 'rooms/EMU001/liveBid/bidState/minReserveByNeedQuarterCr/14'), null));
    });

    // 22. 8 simultaneous authenticated players bidding & PASSing without overwriting one another
    await runCase('22. 8 simultaneous authenticated players (u1..u8) + 30-bid benchmark', async () => {
      const seed8 = makeRoomSeed();
      await seedRoom(env, 'EMU001', seed8);
      const bidders = ['u1', 'u2', 'u3', 'u4', 'u5', 'u6'].map((u) => ({
        uid: u,
        studio: seed8.players[u].studioName,
        db: env.authenticatedContext(u).database(),
      }));
      const passers = ['u7', 'u8'].map((u) => ({
        uid: u,
        db: env.authenticatedContext(u).database(),
      }));

      let listenerSeenAt = 0;
      const unsubs = bidders.map((p, idx) =>
        onValue(ref(p.db, 'rooms/EMU001/liveBid/bidState'), (snap) => {
          if (idx === 1 && snap.val()?.bidCount > 0) {
            listenerSeenAt = performance.now();
          }
        }),
      );
      await Promise.all(bidders.map((p) => get(ref(p.db, 'rooms/EMU001/liveBid/bidState'))));

      try {
        // 6 simultaneous bids on bidState AND 2 simultaneous passes on passes/{uid} (8 concurrent players!)
        const [bidResults, passResults] = await Promise.all([
          Promise.allSettled(
            bidders.map((p) =>
              runTransaction(ref(p.db, 'rooms/EMU001/liveBid/bidState'), (curr: LiveBidCoreState | null) => {
                if (!curr) return curr;
                if (curr.highestBidderUid === p.uid) return undefined;
                const next = curr.highestBidderUid === ''
                  ? (curr.basePriceQuarterCr ?? 4)
                  : (curr.currentPriceQuarterCr ?? 4) + ((curr.currentPriceQuarterCr ?? 4) < 8 ? 1 : 2);
                return {
                  ...curr,
                  currentPriceQuarterCr: next,
                  highestBidderUid: p.uid,
                  highestBidderStudioName: p.studio,
                  bidCount: curr.bidCount + 1,
                  lastBidAt: serverTimestamp() as unknown as number,
                };
              }),
            ),
          ),
          Promise.all(
            passers.map((p) => assertSucceeds(set(ref(p.db, `rooms/EMU001/liveBid/passes/${p.uid}`), true))),
          ),
        ]);
        assert.equal(passResults.length, 2);

        const committed = bidResults.filter((r) => r.status === 'fulfilled' && r.value.committed);
        assert.ok(committed.length >= 1 && committed.length <= 6);
        const committedBidCounts = committed
          .map((r) => (r as PromiseFulfilledResult<Awaited<ReturnType<typeof runTransaction>>>).value.snapshot.val().bidCount as number)
          .sort((a, b) => a - b);

        let serverBidCount = 0;
        let serverPasses: Record<string, true> = {};
        let currentLeaderUid = '';
        await env.withSecurityRulesDisabled(async (ctx) => {
          const srv = await get(ref(ctx.database(), 'rooms/EMU001/liveBid'));
          const val = srv.val();
          serverBidCount = val.bidState.bidCount as number;
          serverPasses = (val.passes ?? {}) as Record<string, true>;
          currentLeaderUid = val.bidState.highestBidderUid as string;
        });

        // Critical invariant: bid transactions never erase or overwrite independent passes/{uid}!
        assert.deepEqual(
          committedBidCounts,
          Array.from({ length: committed.length }, (_, idx) => idx + 1),
        );
        assert.equal(serverBidCount, committed.length);
        assert.deepEqual(serverPasses, { u7: true, u8: true });

        // Sequential 30-bid Emulator latency benchmark across u1..u6
        const latencies: number[] = [];
        const listenerDelays: number[] = [];
        let failures = 0;
        let picker = 0;
        for (let i = 0; i < 30; i++) {
          let bidder = bidders[picker % bidders.length];
          if (bidder.uid === currentLeaderUid) {
            picker += 1;
            bidder = bidders[picker % bidders.length];
          }
          picker += 1;
          const t0 = performance.now();
          listenerSeenAt = 0;
          try {
            const tx = await runTransaction(
              ref(bidder.db, 'rooms/EMU001/liveBid/bidState'),
              (curr: LiveBidCoreState | null) => {
                if (!curr) return curr;
                if (curr.highestBidderUid === bidder.uid) return undefined;
                const next = curr.highestBidderUid === ''
                  ? (curr.basePriceQuarterCr ?? 4)
                  : (curr.currentPriceQuarterCr ?? 4) + ((curr.currentPriceQuarterCr ?? 4) < 8 ? 1 : 2);
                return {
                  ...curr,
                  currentPriceQuarterCr: next,
                  highestBidderUid: bidder.uid,
                  highestBidderStudioName: bidder.studio,
                  bidCount: curr.bidCount + 1,
                  lastBidAt: serverTimestamp() as unknown as number,
                };
              },
            );
            if (!tx.committed) {
              failures += 1;
            } else {
              currentLeaderUid = bidder.uid;
            }
          } catch {
            failures += 1;
          }
          const tDone = performance.now();
          latencies.push(Math.round((tDone - t0) * 100) / 100);
          if (listenerSeenAt > 0) {
            listenerDelays.push(Math.max(0, Math.round((listenerSeenAt - t0) * 100) / 100));
          }
        }

        // Verify passes survived all 30 subsequent bids intact
        await env.withSecurityRulesDisabled(async (ctx) => {
          const passesSnap = await get(ref(ctx.database(), 'rooms/EMU001/liveBid/passes'));
          assert.deepEqual(passesSnap.val(), { u7: true, u8: true });
        });

        const avg = Math.round((latencies.reduce((s, v) => s + v, 0) / latencies.length) * 100) / 100;
        const avgListener =
          listenerDelays.length > 0
            ? Math.round((listenerDelays.reduce((s, v) => s + v, 0) / listenerDelays.length) * 100) / 100
            : null;
        console.log(
          JSON.stringify({
            emulatorBenchmark: '30_direct_rtdb_bids_8_players',
            failures,
            minMs: Math.min(...latencies),
            avgMs: avg,
            p50Ms: percentile(latencies, 50),
            p95Ms: percentile(latencies, 95),
            avgOtherPlayerListenerMs: avgListener,
          }),
        );
        assert.equal(failures, 0);
      } finally {
        for (const u of unsubs) u();
      }
    });

    // 23. Custom host timer validation (5s expires at 6s; 20s stays open at 15s)
    await runCase('23. Custom host timer (5s vs 20s) enforced by RTDB rules', async () => {
      const now = Date.now();
      await seedRoom(
        env,
        'EMU001',
        makeRoomSeed({
          lotDurationMs: 5000,
          bidState: {
            initialEndsAt: now - 2000,
            lastBidAt: now - 6000, // 6s elapsed > 5s limit
            currentPriceQuarterCr: 4,
            highestBidderUid: 'u1',
            highestBidderStudioName: 'Madras Talkies',
            bidCount: 1,
          },
        }),
      );
      const u2Db = env.authenticatedContext('u2').database();
      await assertFails(
        runTransaction(ref(u2Db, 'rooms/EMU001/liveBid/bidState'), (curr: LiveBidCoreState | null) =>
          curr
            ? {
              ...curr,
              currentPriceQuarterCr: 5,
              highestBidderUid: 'u2',
              highestBidderStudioName: 'Cauvery Pictures',
              bidCount: 2,
              lastBidAt: serverTimestamp() as unknown as number,
            }
            : curr,
        ),
      );

      // Same elapsed time (15s) is valid when lotDurationMs = 20000
      await seedRoom(
        env,
        'EMU001',
        makeRoomSeed({
          lotDurationMs: 20000,
          bidState: {
            initialEndsAt: now - 2000,
            lastBidAt: now - 15000, // 15s elapsed < 20s limit
            currentPriceQuarterCr: 4,
            highestBidderUid: 'u1',
            highestBidderStudioName: 'Madras Talkies',
            bidCount: 1,
          },
        }),
      );
      await assertSucceeds(
        runTransaction(ref(u2Db, 'rooms/EMU001/liveBid/bidState'), (curr: LiveBidCoreState | null) =>
          curr
            ? {
              ...curr,
              currentPriceQuarterCr: 5,
              highestBidderUid: 'u2',
              highestBidderStudioName: 'Cauvery Pictures',
              bidCount: 2,
              lastBidAt: serverTimestamp() as unknown as number,
            }
            : curr,
        ),
      );
    });

    // 24. Reconnecting client reads latest authoritative state cleanly (re-seed active 8-player room for chat tests too)
    await runCase('24. Reconnecting client receives latest liveBid/bidState', async () => {
      const freshCtx = env.authenticatedContext('u3').database();
      const snap = await get(ref(freshCtx, 'rooms/EMU001/liveBid/bidState'));
      assert.equal(snap.exists(), true);
      assert.ok(snap.val().bidCount >= 2);
    });

    // 25. Room member can send and read room chat
    await runCase('25. Room member can send and read chat messages', async () => {
      const u1Db = env.authenticatedContext('u1').database();
      const u2Db = env.authenticatedContext('u2').database();
      await assertSucceeds(
        set(ref(u1Db, 'rooms/EMU001/chat/msg_u1_1'), {
          uid: 'u1',
          studioName: 'Madras Talkies',
          playerName: 'Host',
          text: 'Opening bid incoming!',
          at: serverTimestamp(),
        }),
      );
      await assertSucceeds(
        set(ref(u2Db, 'rooms/EMU001/chat/msg_u2_1'), {
          uid: 'u2',
          studioName: 'Cauvery Pictures',
          playerName: 'P2',
          text: 'Ready to compete!',
          at: serverTimestamp(),
        }),
      );
      const u3Db = env.authenticatedContext('u3').database();
      const chatSnap = await assertSucceeds(get(ref(u3Db, 'rooms/EMU001/chat')));
      assert.equal(chatSnap.exists(), true);
      assert.equal(Object.keys(chatSnap.val()).length, 2);
    });

    // 26. Unauthenticated and non-member users cannot read or send chat
    await runCase('26. Unauthenticated and non-member chat read/write denied', async () => {
      const unauthDb = env.unauthenticatedContext().database();
      const outsiderDb = env.authenticatedContext('outsider').database();
      await assertFails(get(ref(unauthDb, 'rooms/EMU001/chat')));
      await assertFails(get(ref(outsiderDb, 'rooms/EMU001/chat')));
      await assertFails(
        set(ref(unauthDb, 'rooms/EMU001/chat/msg_bad_0'), {
          uid: 'u1',
          studioName: 'Madras Talkies',
          playerName: 'Host',
          text: 'Anon attempt',
          at: serverTimestamp(),
        }),
      );
      await assertFails(
        set(ref(outsiderDb, 'rooms/EMU001/chat/msg_bad_1'), {
          uid: 'outsider',
          studioName: 'Rogue',
          playerName: 'Outsider',
          text: 'Outsider attempt',
          at: serverTimestamp(),
        }),
      );
    });

    // 27. Chat editing and deletion denied
    await runCase('27. Chat message editing and deletion denied', async () => {
      const u1Db = env.authenticatedContext('u1').database();
      const u2Db = env.authenticatedContext('u2').database();
      // Self edit & delete denied
      await assertFails(
        set(ref(u1Db, 'rooms/EMU001/chat/msg_u1_1'), {
          uid: 'u1',
          studioName: 'Madras Talkies',
          playerName: 'Host',
          text: 'Edited text',
          at: serverTimestamp(),
        }),
      );
      await assertFails(set(ref(u1Db, 'rooms/EMU001/chat/msg_u1_1'), null));
      // Other player delete denied
      await assertFails(set(ref(u2Db, 'rooms/EMU001/chat/msg_u1_1'), null));
    });

    // 28. Spoofed sender, empty text, >500 chars, or non-server timestamp denied
    await runCase('28. Invalid chat payloads denied (spoofed uid, empty, >500 chars, forged timestamp)', async () => {
      const u2Db = env.authenticatedContext('u2').database();
      // Spoofed uid
      await assertFails(
        set(ref(u2Db, 'rooms/EMU001/chat/msg_bad_2'), {
          uid: 'u1',
          studioName: 'Madras Talkies',
          playerName: 'Host',
          text: 'Spoofed',
          at: serverTimestamp(),
        }),
      );
      // Empty text
      await assertFails(
        set(ref(u2Db, 'rooms/EMU001/chat/msg_bad_3'), {
          uid: 'u2',
          studioName: 'Cauvery Pictures',
          playerName: 'P2',
          text: '',
          at: serverTimestamp(),
        }),
      );
      // >500 chars
      await assertFails(
        set(ref(u2Db, 'rooms/EMU001/chat/msg_bad_4'), {
          uid: 'u2',
          studioName: 'Cauvery Pictures',
          playerName: 'P2',
          text: 'a'.repeat(501),
          at: serverTimestamp(),
        }),
      );
      // Forged numeric timestamp
      await assertFails(
        set(ref(u2Db, 'rooms/EMU001/chat/msg_bad_5'), {
          uid: 'u2',
          studioName: 'Cauvery Pictures',
          playerName: 'P2',
          text: 'Forged time',
          at: Date.now() - 10000,
        }),
      );
    });

    console.log(`ALL ${passedTests} EMULATOR SECURITY & CONCURRENCY CHECKS PASSED.`);
  } finally {
    await env.cleanup();
  }
}

void main();
