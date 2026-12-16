// backend/middleware/ownerPremium.js
// Gate for store-owner business-tier endpoints (announcements, offers, earn
// rate, register QR). Compose after protect + requireVenueOwner. Super users
// and ownerManuallyVerified accounts bypass; a paid subscription only covers
// the single venue it was purchased for (each store subscribes separately).
const { isOwnerPremiumForVenue, isOwnerPremiumById } = require('../services/ownerSubscriptionService');
const { isWidgetLoyaltyWindow } = require('../services/storeWidgetWindow');

const requireOwnerPremium = async (req, res, next) => {
  const venue = req.venue || null;
  const venueId = req.params.venueId || venue?.venueId;
  if (isOwnerPremiumForVenue(req.user, venueId, venue)) {
    return next();
  }
  // Managers ride the venue's billing owner's entitlement — the subscription
  // belongs to the store, not to whichever team member is doing the day's
  // admin. (requireVenueOwner has already established the caller is on the
  // venue's team; anyone here who isn't the billing owner is a manager.)
  if (venue && venue.ownerUserId && venue.ownerUserId !== req.user.uid) {
    try {
      if (await isOwnerPremiumById(venue.ownerUserId, venueId, venue)) {
        return next();
      }
    } catch (error) {
      console.error('⚠️ Manager premium check failed:', error.message);
    }
  }
  res.status(403).json({
    success: false,
    error: 'Business subscription required for this venue',
    upgradeRequired: true
  });
};

/**
 * The loyalty half of Business (offers, announcements, earn rate, the
 * register card, loyalty codes) also opens for a store whose own widget is
 * on and inside its free 90 days (Wes, 2026-11-30: "unlock it during those
 * 3 months"). Everything else stays on requireOwnerPremium.
 */
const requireLoyaltySetup = (req, res, next) => {
  if (isWidgetLoyaltyWindow(req.venue)) return next();
  return requireOwnerPremium(req, res, next);
};

/**
 * Building an online store before paying (Wes, 2026-12-16: preview free,
 * pay to go live): its owner may fill the catalog and gallery while the
 * store is waiting or approved. Selling still needs paid Business
 * (services/onlineStore/storeState). Every other store stays on Business.
 */
const requireOwnerPremiumOrOnlineStoreSetup = (req, res, next) => {
  const o = req.venue && req.venue.onlineStore;
  if (o && (o.status === 'pending' || o.status === 'approved') && require('../services/onlineStore/storeState').enabled()) return next();
  return requireOwnerPremium(req, res, next);
};

module.exports = { requireOwnerPremium, requireLoyaltySetup, requireOwnerPremiumOrOnlineStoreSetup };
