import type { Handler } from '@netlify/functions';
import { appendActivityEvent } from '../../src/engine/lotTransitions';
import {
  MULTIPLAYER_BASE_PRICE_QUARTER_CR,
  MULTIPLAYER_LOT_DURATION_MS,
  formatHalfCr,
  formatQuarterCr,
  isQuarterCrRoom,
  validatePlayerBid,
} from '../../src/engine/multiplayerRules';
import {
  HttpError,
  getFirebaseAdmin,
  getRequestId,
  handleFunctionError,
  jsonResponse,
  loadHeroineMapsServer,
  logAuctionError,
  normalizeRoomCode,
  parseJsonBody,
  runRoomTransaction,
  verifyBearerUser,
} from './_shared/firebaseAdmin';

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed.', code: 'METHOD_NOT_ALLOWED' });
  }

  const fnStart = performance.now();
  const requestId = getRequestId(event);
  let roomCode: string | undefined;
  let requestedLotIndex: number | undefined;

  try {
    const authStart = performance.now();
    const uid = await verifyBearerUser(event);
    const authMs = Math.round((performance.now() - authStart) * 100) / 100;

    const parseStart = performance.now();
    const body = parseJsonBody<{
      roomCode?: string;
      lotIndex?: number;
      amountQuarterCr?: number;
      amountHalfCr?: number;
      clientBidId?: string;
    }>(event);
    roomCode = normalizeRoomCode(body.roomCode);
    requestedLotIndex = body.lotIndex;
    const clientBidId =
      typeof body.clientBidId === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(body.clientBidId.trim())
        ? body.clientBidId.trim()
        : undefined;
    if (typeof requestedLotIndex !== 'number') {
      throw new HttpError(400, 'lotIndex is required.', 'MISSING_LOT_INDEX');
    }
    const parseMs = Math.round((performance.now() - parseStart) * 100) / 100;

    const { byId, baseHalfCrById } = loadHeroineMapsServer();
    const { db } = getFirebaseAdmin();

    const { result, serverNow, serverDurationMs, preReadMs, txDurationMs, retryCount, usedPreRead } =
      await runRoomTransaction(
        db.ref(`rooms/${roomCode}`),
        (current, now) => {
          if (current.metadata.status !== 'active') {
            return {
              abortReason: `Room is not active (status: ${current.metadata.status}).`,
              statusCode: 409,
            };
          }
          if (!current.players?.[uid]) {
            return { abortReason: 'Player is not authorized in this room.', statusCode: 403 };
          }
          if (!current.auction) {
            return { abortReason: 'Auction has not been initialized.', statusCode: 409 };
          }
          if (!current.auction.currentLot) {
            return { abortReason: 'Current auction lot is missing.', statusCode: 409 };
          }

          const lot = current.auction.currentLot;
          if (clientBidId && current.auction.bidHistory) {
            const existing = Object.values(current.auction.bidHistory).find(
              (b) => b.uid === uid && b.lotIndex === requestedLotIndex && (b as { clientBidId?: string }).clientBidId === clientBidId,
            );
            if (existing) {
              return {
                nextState: current,
                result: {
                  amountHalfCr: existing.amountHalfCr,
                  endsAt: lot.endsAt,
                  idempotentReplay: true,
                },
              };
            }
          }

          if (lot.status !== 'open') {
            return { abortReason: 'Lot is already closed.', statusCode: 409 };
          }
          if (lot.lotIndex !== requestedLotIndex) {
            return {
              abortReason: `Lot index mismatch (expected ${lot.lotIndex}, got ${requestedLotIndex}).`,
              statusCode: 409,
            };
          }

          const isV2 = isQuarterCrRoom(current.metadata);
          const progress = current.auction.progress;
          const remainingIds = progress
            ? [
                ...progress.lotOrder.slice(progress.currentIndex + 1),
                ...(progress.reopenedPhase ? [] : progress.passedHeroineIds ?? []),
              ]
            : [];
          const remainingBasePricesQuarterCr = remainingIds.map(() => MULTIPLAYER_BASE_PRICE_QUARTER_CR);
          const remainingBasePricesHalfCr = remainingIds.map((id) => baseHalfCrById.get(id) ?? 2);

          const player = current.players[uid];
          const check = validatePlayerBid({
            roomStatus: current.metadata.status,
            unitVersion: current.metadata.unitVersion,
            player,
            lot,
            requestedLotIndex,
            requestedAmountQuarterCr: body.amountQuarterCr,
            requestedAmountHalfCr: body.amountHalfCr,
            remainingBasePricesQuarterCr,
            remainingBasePricesHalfCr,
            serverNowMs: now,
          });

          if (!check.allowed) {
            return { abortReason: check.reason ?? 'Bid rejected.', statusCode: 409 };
          }

          const previousLeaderUid = lot.highestBidderUid;
          const heroineName = byId.get(lot.heroineId)?.name ?? lot.heroineId;
          const leadChanged = Boolean(previousLeaderUid && previousLeaderUid !== uid);

          const lotDurationMs = current.metadata.lotDurationMs ?? MULTIPLAYER_LOT_DURATION_MS;
          if (isV2 && check.nextAmountQuarterCr !== undefined) {
            lot.currentPriceQuarterCr = check.nextAmountQuarterCr;
            lot.highestBidderUid = uid;
            lot.highestBidderStudioName = player.studioName;
            lot.bidCount += 1;
            lot.endsAt = now + lotDurationMs;

            const bidId = `lot_${lot.lotIndex}_b_${lot.bidCount}`;
            if (!current.auction.bidHistory) current.auction.bidHistory = {};
            current.auction.bidHistory[bidId] = {
              id: bidId,
              lotIndex: lot.lotIndex,
              uid,
              studioName: player.studioName,
              amountQuarterCr: check.nextAmountQuarterCr,
              at: now,
              ...(clientBidId ? { clientBidId } : {}),
            } as typeof current.auction.bidHistory[string];

            appendActivityEvent(current, {
              id: `lot_${lot.lotIndex}_bid_${lot.bidCount}`,
              type: leadChanged ? 'HIGHEST_BIDDER_CHANGED' : 'BID_PLACED',
              lotIndex: lot.lotIndex,
              uid,
              studioName: player.studioName,
              heroineId: lot.heroineId,
              heroineName,
              amountQuarterCr: check.nextAmountQuarterCr,
              at: now,
              message: leadChanged
                ? `${player.studioName} took the lead at ₹${formatQuarterCr(check.nextAmountQuarterCr)} Cr for ${heroineName}.`
                : `${player.studioName} bid ₹${formatQuarterCr(check.nextAmountQuarterCr)} Cr on ${heroineName}.`,
            });

            return {
              nextState: current,
              result: {
                amountQuarterCr: check.nextAmountQuarterCr,
                amountHalfCr: check.nextAmountHalfCr,
                endsAt: lot.endsAt,
                idempotentReplay: false,
              },
            };
          }

          lot.currentPriceHalfCr = check.nextAmountHalfCr;
          lot.highestBidderUid = uid;
          lot.highestBidderStudioName = player.studioName;
          lot.bidCount += 1;
          lot.endsAt = now + lotDurationMs;

          const bidId = `lot_${lot.lotIndex}_b_${lot.bidCount}`;
          if (!current.auction.bidHistory) current.auction.bidHistory = {};
          current.auction.bidHistory[bidId] = {
            id: bidId,
            lotIndex: lot.lotIndex,
            uid,
            studioName: player.studioName,
            amountHalfCr: check.nextAmountHalfCr,
            at: now,
            ...(clientBidId ? { clientBidId } : {}),
          } as typeof current.auction.bidHistory[string];

          appendActivityEvent(current, {
            id: `lot_${lot.lotIndex}_bid_${lot.bidCount}`,
            type: leadChanged ? 'HIGHEST_BIDDER_CHANGED' : 'BID_PLACED',
            lotIndex: lot.lotIndex,
            uid,
            studioName: player.studioName,
            heroineId: lot.heroineId,
            heroineName,
            amountHalfCr: check.nextAmountHalfCr,
            at: now,
            message: leadChanged
              ? `${player.studioName} took the lead at ₹${formatHalfCr(check.nextAmountHalfCr)} Cr for ${heroineName}.`
              : `${player.studioName} bid ₹${formatHalfCr(check.nextAmountHalfCr)} Cr on ${heroineName}.`,
          });

          return {
            nextState: current,
            result: {
              amountHalfCr: check.nextAmountHalfCr,
              endsAt: lot.endsAt,
              idempotentReplay: false,
            },
          };
        },
        { roomKey: roomCode, skipPreReadIfWarm: true },
      );

    const totalMs = Math.round((performance.now() - fnStart) * 100) / 100;
    const timings = {
      parseMs,
      authMs,
      preReadMs,
      txDurationMs,
      retryCount,
      serverDurationMs,
      totalMs,
    };

    if (totalMs > 500 || retryCount > 0) {
      console.info(
        JSON.stringify({
          fn: 'place-bid',
          requestId,
          roomCode,
          lotIndex: requestedLotIndex,
          usedPreRead,
          idempotentReplay: result.idempotentReplay,
          ...timings,
        }),
      );
    }

    return jsonResponse(200, {
      requestId,
      roomCode,
      lotIndex: requestedLotIndex,
      amountHalfCr: result.amountHalfCr,
      endsAt: result.endsAt,
      idempotentReplay: result.idempotentReplay,
      serverNow,
      serverDurationMs: totalMs,
      usedPreRead,
      timings,
    });
  } catch (err) {
    logAuctionError({ fn: 'place-bid', requestId, roomCode, lotIndex: requestedLotIndex, err });
    return handleFunctionError(err, requestId);
  }
};
