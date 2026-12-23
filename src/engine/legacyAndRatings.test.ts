import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  HttpError,
  loadPrivateCareerScoresServer,
} from '../../netlify/functions/_shared/firebaseAdmin';
import {
  applyCloseLotTransition,
  applyPassLotTransition,
  reconstructLotActivityEvents,
} from './lotTransitions';
import {
  MULTIPLAYER_LOT_DURATION_MS,
  MULTIPLAYER_STARTING_PURSE_HALF_CR,
  computeMultiplayerLeaderboard,
  validatePlayerBid,
} from './multiplayerRules';
import type { RoomPlayer, RoomState } from './multiplayerTypes';

function makeLegacyRoom(endsAt: number): RoomState {
  // Deliberately omit `liveBid` and `signedCount` to mirror pre-migration rooms
  const u1: RoomPlayer = {
    uid: 'u1',
    studioId: 'studio_1',
    playerName: 'Host',
    studioName: 'Madras Talkies',
    role: 'host',
    joinOrder: 0,
    purseHalfCr: MULTIPLAYER_STARTING_PURSE_HALF_CR,
    signedIds: [],
    locked: false,
    online: true,
    lastSeen: 1_000_000,
  };
  const u2: RoomPlayer = {
    uid: 'u2',
    studioId: 'studio_2',
    playerName: 'Guest',
    studioName: 'Cauvery Pictures',
    role: 'player',
    joinOrder: 1,
    purseHalfCr: MULTIPLAYER_STARTING_PURSE_HALF_CR,
    signedIds: [],
    locked: false,
    online: true,
    lastSeen: 1_000_000,
  };

  return {
    metadata: {
      roomCode: 'LEG001',
      hostUid: 'u1',
      status: 'active',
      maxPlayers: 5,
      startingPurse: 100,
      minimumHeroines: 15,
      maximumHeroines: 20,
      createdAt: 990_000,
      startedAt: 1_000_000,
    },
    players: { u1, u2 },
    auction: {
      currentLot: {
        lotIndex: 0,
        heroineId: '1473119',
        set: 'Trending South Indian Heroines',
        status: 'open',
        basePriceHalfCr: 6,
        currentPriceHalfCr: 6,
        highestBidderUid: null,
        highestBidderStudioName: null,
        bidCount: 0,
        endsAt,
        passedUids: [],
      },
      bidHistory: {},
      completedLots: {},
      activity: {},
      progress: {
        lotOrder: ['1473119', '999002'],
        currentIndex: 0,
        processedCount: 0,
        passedHeroineIds: [],
        reopenedPhase: false,
      },
    },
  };
}

describe('Blocker 1 — Server Career Scores loader & Squad Worth', () => {
  it('loads verified scores, rejects movie ratings (m_*), errors clearly on missing/incomplete scores, and computes Squad Worth', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fdfs-ratings-'));
    try {
      const validFile = path.join(tmpDir, 'valid-heroine-ratings.json');
      const movieFile = path.join(tmpDir, 'movie-ratings.json');
      const missingFile = path.join(tmpDir, 'does-not-exist.json');

      const sampleScores: Record<string, number> = {};
      for (let i = 1; i <= 18; i++) sampleScores[`h_${i}`] = 7.0 + i * 0.05;
      fs.writeFileSync(validFile, JSON.stringify(sampleScores), 'utf8');
      fs.writeFileSync(movieFile, JSON.stringify({ m_29971: 8.6 }), 'utf8');

      // Missing file produces clear 503 HttpError when strict
      expect(() =>
        loadPrivateCareerScoresServer({ filePath: missingFile, throwIfMissing: true }),
      ).toThrowError(HttpError);

      try {
        loadPrivateCareerScoresServer({ filePath: missingFile, throwIfMissing: true });
      } catch (err) {
        expect((err as HttpError).code).toBe('MISSING_CAREER_SCORES');
        expect((err as HttpError).statusCode).toBe(503);
      }

      // Movie auction m_* keys rejected clearly
      expect(() =>
        loadPrivateCareerScoresServer({ filePath: movieFile, throwIfMissing: true }),
      ).toThrow(/movie ratings \(m_\*\)/i);

      // Missing required signed heroine ID fails clearly
      try {
        loadPrivateCareerScoresServer({
          filePath: validFile,
          throwIfMissing: true,
          requiredHeroineIds: ['h_1', 'missing_heroine_id'],
        });
        expect.fail('Expected INCOMPLETE_CAREER_SCORES error');
      } catch (err) {
        expect((err as HttpError).code).toBe('INCOMPLETE_CAREER_SCORES');
      }

      // Valid load & Squad Worth (best 15 + tie-break depth)
      const loaded = loadPrivateCareerScoresServer({
        filePath: validFile,
        throwIfMissing: true,
        requiredHeroineIds: ['h_1', 'h_2', 'h_15'],
      });
      expect(Object.keys(loaded).length).toBe(18);

      const players: Record<string, RoomPlayer> = {
        u1: {
          uid: 'u1',
          studioId: 'studio_1',
          playerName: 'A',
          studioName: 'Alpha Studio',
          role: 'host',
          joinOrder: 0,
          purseHalfCr: 20,
          signedIds: Array.from({ length: 16 }, (_, i) => `h_${i + 1}`),
          locked: true,
          online: true,
          lastSeen: 1000,
        },
        u2: {
          uid: 'u2',
          studioId: 'studio_2',
          playerName: 'B',
          studioName: 'Beta Studio',
          role: 'player',
          joinOrder: 1,
          purseHalfCr: 30,
          signedIds: Array.from({ length: 15 }, (_, i) => `h_${i + 3}`), // h_3..h_17 (strictly higher best-15 sum)
          locked: true,
          online: true,
          lastSeen: 1000,
        },
      };
      const board = computeMultiplayerLeaderboard(players, loaded);
      expect(board[0].studioName).toBe('Beta Studio');
      expect(board[0].primarySquadWorth).toBeGreaterThan(board[1].primarySquadWorth);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('validates generated netlify/functions/heroine-ratings.json when present without exposing scores', () => {
    const ratingsPath = path.resolve(process.cwd(), 'netlify', 'functions', 'heroine-ratings.json');
    if (!fs.existsSync(ratingsPath)) return;

    const heroinesPath = path.resolve(process.cwd(), 'public', 'heroines.json');
    const heroines = JSON.parse(fs.readFileSync(heroinesPath, 'utf8')) as { id: string }[];
    const heroineIds = new Set(heroines.map((h) => h.id));

    const loaded = loadPrivateCareerScoresServer({ filePath: ratingsPath, throwIfMissing: true });
    const scoredIds = Object.keys(loaded);

    expect(scoredIds.length).toBeGreaterThan(0);
    for (const id of scoredIds) {
      expect(heroineIds.has(id)).toBe(true);
      expect(id.startsWith('m_')).toBe(false);
      expect(Number.isFinite(loaded[id])).toBe(true);
      expect(loaded[id]).toBeGreaterThan(0);
      expect(loaded[id]).toBeLessThanOrEqual(10);
    }

    // Verify Squad Worth & depth scoring works on real loaded IDs without exposing scores publicly
    if (scoredIds.length >= 20) {
      const players: Record<string, RoomPlayer> = {
        u1: {
          uid: 'u1',
          studioId: 'studio_1',
          playerName: 'A',
          studioName: 'Studio A',
          role: 'host',
          joinOrder: 0,
          purseHalfCr: 20,
          signedIds: scoredIds.slice(0, 18),
          locked: true,
          online: true,
          lastSeen: 1000,
        },
        u2: {
          uid: 'u2',
          studioId: 'studio_2',
          playerName: 'B',
          studioName: 'Studio B',
          role: 'player',
          joinOrder: 1,
          purseHalfCr: 30,
          signedIds: scoredIds.slice(0, 15),
          locked: true,
          online: true,
          lastSeen: 1000,
        },
      };
      const board = computeMultiplayerLeaderboard(players, loaded);
      expect(board.length).toBe(2);
      expect(board[0].primarySquadWorth).toBeGreaterThan(0);
      expect(board[1].primarySquadWorth).toBeGreaterThan(0);
    }
  });

  it('never leaks ratings into public/heroines.json', () => {
    const heroinesPath = path.resolve(process.cwd(), 'public', 'heroines.json');
    const heroines = JSON.parse(fs.readFileSync(heroinesPath, 'utf8')) as Record<string, unknown>[];
    expect(heroines.length).toBe(300);
    for (const h of heroines) {
      expect('careerScore' in h).toBe(false);
      expect('imdbRating' in h).toBe(false);
      expect('rating' in h).toBe(false);
    }
  });
});

describe('Gap 1 — Legacy room fallback (no liveBid, no signedCount)', () => {
  it('supports legacy bid, legacy pass consensus, legacy close-lot, and blocks duplicate purse deduction', () => {
    const room = makeLegacyRoom(1_010_000);
    expect(room.liveBid).toBeUndefined();
    expect(room.players.u1.signedCount).toBeUndefined();

    // Legacy bid validation & apply on currentLot
    const check = validatePlayerBid({
      roomStatus: room.metadata.status,
      player: room.players.u1,
      lot: room.auction!.currentLot,
      requestedLotIndex: 0,
      remainingBasePricesHalfCr: [2],
      serverNowMs: 1_002_000,
    });
    expect(check.allowed).toBe(true);
    room.auction!.currentLot!.currentPriceHalfCr = check.nextAmountHalfCr;
    room.auction!.currentLot!.highestBidderUid = 'u1';
    room.auction!.currentLot!.highestBidderStudioName = 'Madras Talkies';
    room.auction!.currentLot!.bidCount = 1;
    room.auction!.currentLot!.endsAt = 1_002_000 + MULTIPLAYER_LOT_DURATION_MS;

    // Legacy pass by competitor u2 triggers consensus early close cleanly without liveBid
    const passRes = applyPassLotTransition(room, {
      uid: 'u2',
      requestedLotIndex: 0,
      heroineName: 'Sai Pallavi',
      serverNowMs: 1_003_000,
    });
    expect('nextState' in passRes).toBe(true);
    if (!('nextState' in passRes)) return;

    expect(passRes.result.closedEarly).toBe(true);
    expect(passRes.result.outcome).toBe('SIGNED');
    expect(passRes.nextState.players.u1.purseHalfCr).toBe(MULTIPLAYER_STARTING_PURSE_HALF_CR - 6);
    expect(passRes.nextState.players.u1.signedIds).toEqual(['1473119']);
    expect(passRes.nextState.players.u1.signedCount).toBe(1);

    // Duplicate close-lot on already-closed legacy lot cannot deduct purse twice
    const dupClose = applyCloseLotTransition(passRes.nextState, {
      uid: 'u1',
      requestedLotIndex: 0,
      serverNowMs: 1_003_500,
    });
    expect('nextState' in dupClose).toBe(true);
    if (!('nextState' in dupClose)) return;
    expect(dupClose.result.alreadyClosed).toBe(true);
    expect(dupClose.nextState.players.u1.purseHalfCr).toBe(MULTIPLAYER_STARTING_PURSE_HALF_CR - 6);
  });
});

describe('Gap 2 — Activity Centre recovery after browser refresh', () => {
  it('reconstructs current leading bid and individual PASS events from liveBid state cleanly', () => {
    const recovered = reconstructLotActivityEvents({
      lot: {
        lotIndex: 4,
        heroineId: '1473119',
        bidCount: 3,
        currentPriceHalfCr: 8,
        highestBidderUid: 'u1',
        highestBidderStudioName: 'Madras Talkies',
        endsAt: 2_010_000,
        passedUids: ['u2', 'u3'],
      },
      players: {
        u1: { studioName: 'Madras Talkies' },
        u2: { studioName: 'Cauvery Pictures' },
        u3: { studioName: 'Vaigai Films' },
      },
      heroineName: 'Sai Pallavi',
      lastBidAt: 2_004_000,
    });

    expect(recovered['lot_4_bid_3']?.type).toBe('HIGHEST_BIDDER_CHANGED');
    expect(recovered['lot_4_bid_3']?.amountHalfCr).toBe(8);
    expect(recovered['lot_4_bid_3']?.message).toMatch(/Madras Talkies leads/i);
    expect(recovered['lot_4_pass_u2']?.type).toBe('PLAYER_PASSED');
    expect(recovered['lot_4_pass_u2']?.message).toMatch(/Cauvery Pictures passed/i);
    expect(recovered['lot_4_pass_u3']?.message).toMatch(/Vaigai Films passed/i);
  });
});
