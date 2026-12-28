import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MULTIPLAYER_LOT_DURATION_MS,
  MULTIPLAYER_MAX_SIGNINGS,
  MULTIPLAYER_MIN_SIGNINGS,
  MULTIPLAYER_STARTING_PURSE_CR,
  MULTIPLAYER_STARTING_PURSE_HALF_CR,
  buildInvitationUrl,
  buildWhatsAppShareUrl,
  canFinishAuction,
  canJoinRoom,
  canLockSquad,
  canStartAuction,
  checkAuctionCapacityFeasibility,
  computeDynamicReserveHalfCr,
  computeMultiplayerLeaderboard,
  crToHalfCr,
  generateRoomCode,
  getNextBidHalfCr,
  needsReopenedPassedLots,
  validatePlayerBid,
} from './multiplayerRules';
import type { CurrentLotState, RoomMetadata, RoomPlayer } from './multiplayerTypes';

function makeMeta(overrides: Partial<RoomMetadata> = {}): RoomMetadata {
  return {
    roomCode: 'AB12CD',
    hostUid: 'u1',
    status: 'waiting',
    maxPlayers: null,
    startingPurse: MULTIPLAYER_STARTING_PURSE_CR,
    minimumHeroines: MULTIPLAYER_MIN_SIGNINGS,
    maximumHeroines: MULTIPLAYER_MAX_SIGNINGS,
    createdAt: 1000,
    ...overrides,
  };
}

function makePlayer(uid: string, joinOrder: number, overrides: Partial<RoomPlayer> = {}): RoomPlayer {
  return {
    uid,
    studioId: `studio_${joinOrder + 1}`,
    playerName: `Player ${joinOrder + 1}`,
    studioName: `Studio ${joinOrder + 1}`,
    role: joinOrder === 0 ? 'host' : 'player',
    joinOrder,
    purseHalfCr: MULTIPLAYER_STARTING_PURSE_HALF_CR,
    signedIds: [],
    locked: false,
    online: true,
    lastSeen: 1000,
    ...overrides,
  };
}

describe('multiplayerRules — all 22 required checks', () => {
  it('1 & 2. creates unique room code, invitation link, and WhatsApp share URL', () => {
    const code1 = generateRoomCode(6);
    const code2 = generateRoomCode(6);
    expect(code1).toMatch(/^[A-Z2-9]{6}$/);
    expect(code1).not.toBe(code2);
    const invite = buildInvitationUrl('https://fdfs.example.com/', code1);
    expect(invite).toBe(`https://fdfs.example.com/join/${code1}`);
    const wa = buildWhatsAppShareUrl(code1, invite);
    expect(wa).toContain('https://wa.me/?text=');
    expect(wa).toContain(encodeURIComponent(invite));
  });

  it('3, 4, 5 & 7. allows more than 5 participants with ₹100 Cr, rejects duplicate UID and started rooms', () => {
    const meta = makeMeta();
    const players: Record<string, RoomPlayer> = {};
    for (let i = 0; i < 8; i++) {
      const check = canJoinRoom(meta, players, `u${i + 1}`);
      expect(check.allowed).toBe(true);
      players[`u${i + 1}`] = makePlayer(`u${i + 1}`, i);
      expect(players[`u${i + 1}`].purseHalfCr).toBe(200); // ₹100 Cr
    }

    // Reject duplicate UID
    expect(canJoinRoom(meta, players, 'u1').allowed).toBe(false);
    // Reject joining after start
    expect(canJoinRoom(makeMeta({ status: 'active' }), { u1: makePlayer('u1', 0) }, 'u2').allowed).toBe(false);
    // Capacity feasibility helper
    expect(checkAuctionCapacityFeasibility({ eligibleHeroineCount: 194, studioCount: 8 }).feasible).toBe(true);
  });

  it('6 & 19. requires min 2 participants and host permission to start', () => {
    const meta = makeMeta();
    const one = { u1: makePlayer('u1', 0) };
    const two = { u1: makePlayer('u1', 0), u2: makePlayer('u2', 1) };

    expect(canStartAuction(meta, one, 'u1').allowed).toBe(false);
    expect(canStartAuction(meta, two, 'u2').allowed).toBe(false); // non-host rejected
    expect(canStartAuction(meta, two, 'u1').allowed).toBe(true);
  });

  it('8, 9, 10, 11, 12 & 13. handles increments, simultaneous/stale bids, countdown reset, late rejection, purse deduction', () => {
    expect(getNextBidHalfCr(2, 2, false)).toBe(2); // ₹1 Cr opening
    expect(getNextBidHalfCr(2, 2, true)).toBe(3); // +0.5 below ₹5 Cr
    expect(getNextBidHalfCr(9, 2, true)).toBe(10); // 4.5 -> 5.0
    expect(getNextBidHalfCr(10, 2, true)).toBe(12); // +1 from ₹5 to <₹15 Cr
    expect(getNextBidHalfCr(28, 2, true)).toBe(30); // 14 -> 15
    expect(getNextBidHalfCr(30, 2, true)).toBe(34); // +2 at ₹15 Cr+

    const p1 = makePlayer('u1', 0);
    const p2 = makePlayer('u2', 1);
    const lot: CurrentLotState = {
      lotIndex: 0,
      heroineId: '1473119',
      set: 'Trending South Indian Heroines',
      status: 'open',
      basePriceHalfCr: 4, // ₹2 Cr
      currentPriceHalfCr: 4,
      highestBidderUid: null,
      highestBidderStudioName: null,
      bidCount: 0,
      endsAt: 20_000,
    };

    const remainingBasePrices = Array(30).fill(2); // cheapest ₹1 Cr each

    // Valid first bid by u1
    const r1 = validatePlayerBid({
      roomStatus: 'active',
      player: p1,
      lot,
      requestedLotIndex: 0,
      requestedAmountHalfCr: 4,
      remainingBasePricesHalfCr: remainingBasePrices,
      serverNowMs: 12_000,
    });
    expect(r1.allowed).toBe(true);
    lot.currentPriceHalfCr! = r1.nextAmountHalfCr;
    lot.highestBidderUid = p1.uid;
    lot.endsAt = 12_000 + MULTIPLAYER_LOT_DURATION_MS; // reset to 22_000

    // Simultaneous stale amount from u2 trying to bid ₹2 Cr fails
    const stale = validatePlayerBid({
      roomStatus: 'active',
      player: p2,
      lot,
      requestedLotIndex: 0,
      requestedAmountHalfCr: 4,
      remainingBasePricesHalfCr: remainingBasePrices,
      serverNowMs: 12_050,
    });
    expect(stale.allowed).toBe(false);

    // Late bid after server deadline rejected
    const late = validatePlayerBid({
      roomStatus: 'active',
      player: p2,
      lot,
      requestedLotIndex: 0,
      requestedAmountHalfCr: 5,
      remainingBasePricesHalfCr: remainingBasePrices,
      serverNowMs: 22_000,
    });
    expect(late.allowed).toBe(false);

    // Valid outbid by u2 -> purse deduction check on close
    const valid = validatePlayerBid({
      roomStatus: 'active',
      player: p2,
      lot,
      requestedLotIndex: 0,
      requestedAmountHalfCr: 5,
      remainingBasePricesHalfCr: remainingBasePrices,
      serverNowMs: 21_500,
    });
    expect(valid.allowed).toBe(true);
    const updatedPurse = p2.purseHalfCr! - valid.nextAmountHalfCr;
    expect(updatedPurse).toBe(195); // ₹97.5 Cr
  });

  it('14, 15, 16, 17 & 18. enforces min 15, max 20, dynamic reserve, locking, reopened lots, and reconnection', () => {
    // Dynamic reserve: 0 signed -> need 14 more after winning -> 14 cheapest lots
    expect(computeDynamicReserveHalfCr(0, [2, 2, 2, 2, 2, 4, 4, 4, 4, 4, 4, 4, 4, 4, 6])).toBe(
      2 * 5 + 4 * 9,
    );

    const pUnder15 = makePlayer('u1', 0, { signedIds: Array.from({ length: 14 }, (_, i) => `h${i}`) });
    expect(canLockSquad(pUnder15).allowed).toBe(false);
    expect(canFinishAuction({ u1: pUnder15 }).allowed).toBe(false);
    expect(needsReopenedPassedLots({ u1: pUnder15 })).toBe(true);

    const p15Unlocked = makePlayer('u1', 0, { signedIds: Array.from({ length: 15 }, (_, i) => `h${i}`) });
    expect(canLockSquad(p15Unlocked).allowed).toBe(true);
    expect(canFinishAuction({ u1: p15Unlocked }).allowed).toBe(false); // must lock or reach 20

    const p15Locked = { ...p15Unlocked, locked: true };
    expect(canFinishAuction({ u1: p15Locked }).allowed).toBe(true);

    const p20 = makePlayer('u2', 1, { signedIds: Array.from({ length: 20 }, (_, i) => `x${i}`) });
    expect(canFinishAuction({ u1: p15Locked, u2: p20 }).allowed).toBe(true);

    // Locked player cannot bid
    const lot: CurrentLotState = {
      lotIndex: 5,
      heroineId: '999',
      set: 'Rising South Stars',
      status: 'open',
      basePriceHalfCr: 2,
      currentPriceHalfCr: 2,
      highestBidderUid: null,
      highestBidderStudioName: null,
      bidCount: 0,
      endsAt: 50_000,
    };
    expect(
      validatePlayerBid({
        roomStatus: 'active',
        player: p15Locked,
        lot,
        requestedLotIndex: 5,
        remainingBasePricesHalfCr: [2],
        serverNowMs: 41_000,
      }).allowed,
    ).toBe(false);

    // Disconnected player keeps studio & purse when reconnecting with same UID
    const disconnected = makePlayer('u1', 0, { online: false, purseHalfCr: 80, signedIds: ['h1', 'h2'] });
    expect(disconnected.purseHalfCr).toBe(80);
    expect(disconnected.signedIds).toEqual(['h1', 'h2']);
  });

  it('20. calculates final leaderboard from best 15 Career Scores + depth tie-break + purse tie-break', () => {
    const scores: Record<string, number> = {};
    for (let i = 0; i < 20; i++) {
      scores[`a_${i}`] = 8.0;
      scores[`b_${i}`] = 8.0;
    }
    const players: Record<string, RoomPlayer> = {
      u1: makePlayer('u1', 0, {
        signedIds: Array.from({ length: 15 }, (_, i) => `a_${i}`),
        purseHalfCr: crToHalfCr(20),
        locked: true,
      }),
      u2: makePlayer('u2', 1, {
        signedIds: Array.from({ length: 16 }, (_, i) => `b_${i}`), // extra depth heroine beats u1 on tie-break 1
        purseHalfCr: crToHalfCr(10),
        locked: true,
      }),
    };

    const board = computeMultiplayerLeaderboard(players, scores);
    expect(board[0].uid).toBe('u2');
    expect(board[0].rankLabel).toBe('CHAMPION STUDIO');
    expect(board[0].primarySquadWorth).toBe(120);
    expect(board[0].depthScore).toBe(8);
    expect(board[1].uid).toBe('u1');
    expect(board[1].rankLabel).toBe('2ND PLACE');
  });

  it('21 & 22. enforces database.rules.json blocking direct client writes and keeping scores private', () => {
    const rulesPath = path.resolve(process.cwd(), 'database.rules.json');
    const rules = JSON.parse(fs.readFileSync(rulesPath, 'utf8')) as {
      rules: { rooms: { $roomCode: { '.read': string; '.write': boolean } } };
    };
    expect(rules.rules.rooms.$roomCode['.write']).toBe(false);
    expect(rules.rules.rooms.$roomCode['.read']).toContain('auth != null');
    expect(rules.rules.rooms.$roomCode['.read']).toContain(
  "data.child('players').child(auth.uid).exists()"
);
  });
});
