// backend/controllers/venues/venueOwnerGoalsController.js
// The owner's goals (services/storeOwnerGoals): set from the App Clip right
// after a store setup code made the store theirs, read by the owner tour.

const { getFirestore } = require('../../config/firebase');
const { STICKER_COLLECTIONS } = require('../../models/StickerModels');
const { OWNER_GOALS, cleanGoals } = require('../../services/storeOwnerGoals');

const db = getFirestore();

// @route   PUT /api/rewards/venues/:venueId/owner-goals   body: { goals: ['topCustomers', ...] }
// @access  The store's team, or a super-user (requireVenueOwner)
exports.updateOwnerGoals = async (req, res) => {
  try {
    const goals = cleanGoals((req.body || {}).goals);
    await db.collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(req.venue.venueId).update({
      ownerGoals: goals,
      ownerGoalsAt: new Date().toISOString()
    });
    res.json({ success: true, data: { goals, options: OWNER_GOALS } });
  } catch (error) {
    console.error('❌ Owner goals update failed:', error);
    res.status(500).json({ success: false, error: 'Couldn’t save that' });
  }
};
