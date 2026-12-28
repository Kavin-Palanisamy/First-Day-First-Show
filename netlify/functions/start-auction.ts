import type { Handler } from '@netlify/functions';
import {
  appendActivityEvent,
  buildLiveBidForLot,
  computeRemainingBasePricesHalfCr,
  computeRemainingBasePricesQuarterCr,
} from '../../src/engine/lotTransitions';
import {
  MULTIPLAYER_BASE_PRICE_QUARTER_CR,
  MULTIPLAYER_LOT_DURATION_MS,
  canStartAuction,
  crToHalfCr,
  getLiveBidCore,
  isQuarterCrRoom,
  shuffleHeroinesBySet,
} from '../../src/engine/multiplayerRules';
import {
  HttpError,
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

    const { byId } = loadHeroineMapsServer();
    const privateScores = loadPrivateCareerScoresServer({ throwIfMissing: true });
    // Separate auction eligibility from public catalogue visibility:
    // Only heroines with verified private Career Scores may enter an auction.
    const eligibleCatalog = Array.from(byId.values()).filter((heroine) =>
      Boolean(privateScores[heroine.id]),
    );
    if (eligibleCatalog.length === 0) {
      throw new HttpError(500, 'No auction-eligible heroines with verified Career Scores.');
    }

    // Server-side Fisher-Yates shuffle independently inside each of the five sets
    const { orderedHeroines, lotOrder, shuffleSeed } = shuffleHeroinesBySet(eligibleCatalog);
    const first = orderedHeroines[0];

    const { db } = getFirebaseAdmin();
    const { committedRoom, serverNow } = await runRoomTransaction(
      db.ref(`rooms/${roomCode}`),
      (current, now) => {
        const check = canStartAuction(
          current.metadata,
          current.players ?? {},
          uid,
          eligibleCatalog.length,
        );
        if (!check.allowed) {
          const isAuthErr = check.reason?.toLowerCase().includes('host') ?? false;
          return { abortReason: check.reason ?? 'Could not start auction.', statusCode: isAuthErr ? 403 : 409 };
        }

        for (const p of Object.values(current.players)) {
          p.signedCount = p.signedIds?.length ?? 0;
        }

        const isV2 = isQuarterCrRoom(current.metadata);
        const lotDurationMs = current.metadata.lotDurationMs ?? MULTIPLAYER_LOT_DURATION_MS;
        current.metadata.status = 'active';
        current.metadata.startedAt = now;

        const progress = {
          lotOrder,
          shuffleSeed,
          currentIndex: 0,
          processedCount: 0,
          passedHeroineIds: [] as string[],
          skippedHeroineIds: [] as string[],
          reopenedPhase: false,
        };

        const existingActivity = current.auction?.activity ?? {};

        if (isV2) {
          current.auction = {
            currentLot: {
              lotIndex: 0,
              heroineId: first.id,
              set: first.set,
              status: 'open',
              basePriceQuarterCr: MULTIPLAYER_BASE_PRICE_QUARTER_CR,
              currentPriceQuarterCr: MULTIPLAYER_BASE_PRICE_QUARTER_CR,
              highestBidderUid: null,
              highestBidderStudioName: null,
              bidCount: 0,
              endsAt: now + lotDurationMs,
              passedUids: [],
            },
            bidHistory: {},
            completedLots: {},
            activity: existingActivity,
            progress,
          };

          const remainingBasePricesQuarterCr = computeRemainingBasePricesQuarterCr(progress);
          current.liveBid = buildLiveBidForLot({
            heroine: first,
            lotIndex: 0,
            remainingBasePricesQuarterCr,
            serverNowMs: now,
            lotDurationMs,
            unitVersion: 2,
          });
        } else {
          const baseHalfCr = crToHalfCr(first.popularityTier);
          current.auction = {
            currentLot: {
              lotIndex: 0,
              heroineId: first.id,
              set: first.set,
              status: 'open',
              basePriceHalfCr: baseHalfCr,
              currentPriceHalfCr: baseHalfCr,
              highestBidderUid: null,
              highestBidderStudioName: null,
              bidCount: 0,
              endsAt: now + lotDurationMs,
              passedUids: [],
            },
            bidHistory: {},
            completedLots: {},
            activity: existingActivity,
            progress,
          };

          const remainingBasePricesHalfCr = computeRemainingBasePricesHalfCr(progress, byId);
          current.liveBid = buildLiveBidForLot({
            heroine: first,
            lotIndex: 0,
            remainingBasePricesHalfCr,
            serverNowMs: now,
            lotDurationMs,
            unitVersion: 1,
          });
        }

        appendActivityEvent(current, {
          id: 'lot_0_started',
          type: 'NEXT_HEROINE_STARTED',
          lotIndex: 0,
          heroineId: first.id,
          heroineName: first.name,
          at: now,
          message: `Auction started — Lot 1 opened: ${first.name}.`,
        });

        return { nextState: current, result: true };
      },
    );

    return jsonResponse(200, {
      success: true,
      roomCode,
      status: committedRoom.metadata.status,
      shuffleSeed,
      endsAt:
        getLiveBidCore(committedRoom.liveBid)?.initialEndsAt ??
        committedRoom.auction?.currentLot?.endsAt,
      serverNow,
    });
  } catch (err) {
    return handleFunctionError(err);
  }
};
