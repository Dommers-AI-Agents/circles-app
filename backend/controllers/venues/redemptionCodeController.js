// controllers/venues/redemptionCodeController.js
// Redemption codes: create, list, redeem
// Split out of rewardController.js (handlers unchanged).
const crypto = require('crypto');
const { getFirestore } = require('../../config/firebase');
const { createRedemptionCode, validateRedemptionCodeBatch, STICKER_COLLECTIONS } = require('../../models/StickerModels');
const rewardService = require('../../services/rewardService');
const redemptionCodeService = require('../../services/redemptionCodeService');
const { ServiceError } = require('../../utils/serviceError');
const db = getFirestore();
const REDEMPTION_CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const REDEMPTION_CODE_LENGTH = 8;

const randomRedemptionCode = () => {
  let code = '';
  for (let i = 0; i < REDEMPTION_CODE_LENGTH; i++) {
    code += REDEMPTION_CODE_CHARS.charAt(crypto.randomInt(REDEMPTION_CODE_CHARS.length));
  }
  return code;
};

// @desc    Create a batch of single-use loyalty codes for a venue
// @route   POST /api/rewards/venues/:venueId/codes
// @access  Venue owner + Business tier
exports.createRedemptionCodes = async (req, res) => {
  try {
    const errors = validateRedemptionCodeBatch(req.body);
    if (errors.length > 0) {
      return res.status(400).json({ success: false, error: errors.join('. ') });
    }

    const venue = req.venue;
    const batchId = `batch_${Date.now()}`;
    const codes = [];
    const codesRef = db.collection(STICKER_COLLECTIONS.REDEMPTION_CODES);

    for (let i = 0; i < req.body.count; i++) {
      // Doc ID IS the code; create() collisions regenerate
      let created = false;
      for (let attempt = 0; attempt < 5 && !created; attempt++) {
        const code = randomRedemptionCode();
        const doc = createRedemptionCode({
          venueId: venue.venueId,
          venueName: venue.venueName,
          points: req.body.points,
          label: req.body.label || null,
          batchId,
          expiresAt: req.body.expiresAt || null,
          createdBy: req.user.uid
        });
        try {
          await codesRef.doc(code).create(doc);
          codes.push(code);
          created = true;
        } catch (error) {
          if (!(error.code === 6 || /already exists/i.test(error.message || ''))) throw error;
        }
      }
      if (!created) {
        return res.status(500).json({ success: false, error: 'Code generation collided repeatedly; try again' });
      }
    }

    res.status(201).json({
      success: true,
      data: { batchId, points: req.body.points, label: req.body.label || null, expiresAt: req.body.expiresAt || null, codes }
    });
  } catch (error) {
    console.error('❌ Redemption code creation failed:', error);
    res.status(500).json({ success: false, error: 'Failed to create codes' });
  }
};

// @desc    List a venue's redemption codes (owner management view)
// @route   GET /api/rewards/venues/:venueId/codes
// @access  Venue owner
exports.listRedemptionCodes = async (req, res) => {
  try {
    const snapshot = await db.collection(STICKER_COLLECTIONS.REDEMPTION_CODES)
      .where('venueId', '==', req.venue.venueId)
      .limit(1000)
      .get();
    const codes = snapshot.docs
      .map((doc) => {
        const data = doc.data();
        return {
          code: doc.id,
          points: data.points,
          label: data.label,
          batchId: data.batchId,
          active: data.active !== false,
          redeemedBy: data.redeemedBy || null,
          redeemedAt: data.redeemedAt || null,
          expiresAt: data.expiresAt || null,
          createdAt: data.createdAt
        };
      })
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

    const summary = {
      total: codes.length,
      redeemed: codes.filter((c) => !c.active).length
    };
    res.json({ success: true, data: { codes, summary } });
  } catch (error) {
    console.error('❌ Redemption code listing failed:', error);
    res.status(500).json({ success: false, error: 'Failed to list codes' });
  }
};

// @desc    Redeem a single-use code for venue loyalty points (+ FavCoins)
// @route   POST /api/rewards/redeem-code
// @access  Private
exports.redeemCode = async (req, res) => {
  try {
    const { points, venue, duplicate } = await redemptionCodeService.redeem({ userId: req.user.uid, code: req.body.code });
    const balance = await rewardService.getBalance(req.user.uid);
    res.json({
      success: true,
      data: {
        awarded: duplicate ? null : { points, venueName: venue.venueName },
        duplicate,
        balance
      }
    });
  } catch (error) {
    // This endpoint has always answered refusals as { success, error }
    if (error instanceof ServiceError) {
      return res.status(error.status).json({ success: false, error: error.message });
    }
    console.error('❌ Code redemption failed:', error);
    res.status(500).json({ success: false, error: 'Failed to redeem code' });
  }
};
