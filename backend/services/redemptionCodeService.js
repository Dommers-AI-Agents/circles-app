// backend/services/redemptionCodeService.js
// Redeeming a single-use loyalty code (order-box cards, booth handouts) for
// store points + FavCoins. One core for POST /api/rewards/redeem-code and a
// store widget's Redeem (POST /api/widgets/stores/:widgetId/redeem), which
// also insists the code belongs to that store.
//
// Refusals are ServiceErrors; their messages are the words the original
// endpoint always answered with, so it can keep its body shape.
const { getFirestore } = require('../config/firebase');
const { COLLECTIONS } = require('../models/FirestoreModels');
const { STICKER_COLLECTIONS } = require('../models/StickerModels');
const { ServiceError } = require('../utils/serviceError');
const { isOwnerPremiumForVenue, isCompActive } = require('./ownerSubscriptionService');
const rewardService = require('./rewardService');
const piggyBankService = require('./piggyBankService');

const db = getFirestore();
const refuse = (status, code, message) => new ServiceError(status, code, message);

/** Upper-cased and trimmed, as the codes are printed. */
const normalizeCode = (code) => String(code || '').trim().toUpperCase();

/**
 * @param {object} args
 * @param {string} args.userId
 * @param {string} args.code
 * @param {string} [args.venueId] when given, a code from another store is
 *   refused (400 CODE_OTHER_STORE) before it is claimed, so it isn't burned
 * @returns {Promise<{ code, points, venue, duplicate, award }>}
 */
async function redeem({ userId, code: rawCode, venueId = null }) {
  const code = normalizeCode(rawCode);
  if (!code) throw refuse(400, 'CODE_REQUIRED', 'code is required');

  const codeRef = db.collection(STICKER_COLLECTIONS.REDEMPTION_CODES).doc(code);
  const codeDoc = await codeRef.get();
  if (!codeDoc.exists) throw refuse(404, 'CODE_NOT_FOUND', 'Code not found');
  const codeData = codeDoc.data();
  if (venueId && codeData.venueId !== venueId) {
    throw refuse(400, 'CODE_OTHER_STORE', 'This code is for a different store');
  }
  if (codeData.active === false) throw refuse(400, 'CODE_USED', 'This code has already been redeemed');
  if (codeData.expiresAt && new Date(codeData.expiresAt) <= new Date()) {
    throw refuse(400, 'CODE_EXPIRED', 'This code has expired');
  }

  // Loyalty must be live at the issuing venue (same pause rule as scans)
  const venueDoc = await db.collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(codeData.venueId).get();
  if (!venueDoc.exists) throw refuse(400, 'CODE_INVALID', 'This code is no longer valid');
  const venue = { venueId: venueDoc.id, ...venueDoc.data() };
  let live = isCompActive(venue);
  if (!live && venue.ownerUserId) {
    const ownerDoc = await db.collection(COLLECTIONS.USERS).doc(venue.ownerUserId).get();
    live = ownerDoc.exists && isOwnerPremiumForVenue(ownerDoc.data(), venue.venueId, venue);
  }
  if (!live) {
    console.warn(`[loyalty-integrity] code redemption paused venue=${venue.venueId} code=${code}`);
    throw refuse(400, 'LOYALTY_PAUSED', 'Loyalty is paused at this business');
  }

  // Claim the code transactionally — first writer wins
  try {
    await db.runTransaction(async (tx) => {
      const fresh = await tx.get(codeRef);
      if (!fresh.exists || fresh.data().active === false) {
        throw new Error('CODE_TAKEN');
      }
      tx.update(codeRef, {
        active: false,
        redeemedBy: userId,
        redeemedAt: new Date().toISOString()
      });
    });
  } catch (error) {
    if (error.message === 'CODE_TAKEN') throw refuse(400, 'CODE_USED', 'This code has already been redeemed');
    throw error;
  }

  const award = await rewardService.awardPoints({
    userId,
    type: 'code_redemption',
    points: codeData.points,
    venueId: venue.venueId,
    venueName: venue.venueName,
    code,
    idempotencyKey: `code:${code}`
  });

  rewardService.incrementVenueStats(venue.venueId, 'codeRedemptions').catch(() => {});
  piggyBankService.credit({
    userId,
    eventType: 'brand_code_redeemed',
    sourceRef: { code, venueId: venue.venueId }
  }).catch(() => {});

  return { code, points: codeData.points, venue, duplicate: award.duplicate === true, award };
}

module.exports = { redeem, normalizeCode };
