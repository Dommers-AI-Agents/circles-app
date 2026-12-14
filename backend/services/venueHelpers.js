// services/venueHelpers.js
// Venue/reward helpers shared by the controllers split out of rewardController.js.

const { resolveGlobalPlace } = require('../services/globalPlaceResolver');
const { isSameUser } = require('../services/idService');
const rewardService = require('../services/rewardService');

// ---------- Venue team ----------
// A venue's team = the billing owner (ownerUserId — exactly one account, the
// one whose Business subscription keeps the venue live) plus any managers the
// owner invited (managerUserIds). Managers get every day-to-day owner
// surface; billing, claims, and the storefront identity stay owner-only.
const venueManagerIds = (venue) =>
  (Array.isArray(venue?.managerUserIds) ? venue.managerUserIds : []).filter(Boolean);

const isVenueTeamMember = (venue, uid) => {
  if (!venue || !uid) return false;
  if (venue.ownerUserId && isSameUser(venue.ownerUserId, uid)) return true;
  return venueManagerIds(venue).some((id) => isSameUser(id, uid));
};

// Browse lists (Store Points offers, the Locals tab's store events) hide a
// store flagged isTestStore from everyone but its own team, so a demo store
// never shows up as a real "nearby offer" for customers (Wes, 2026-10-27).
// Super-users see test stores too, to check demo promos without signing in
// as the demo owner (Wes, 2026-11-05).
const isBrowsableBy = (venue, uid, { isSuperUser = false } = {}) =>
  !venue?.isTestStore || isSuperUser === true || isVenueTeamMember(venue, uid);

const publicVenueInfo = (venue) => ({
  venueId: venue.venueId,
  venueName: venue.venueName,
  placeName: venue.placeName,
  placeAddress: venue.placeAddress,
  category: venue.category || 'restaurant',
  googlePlaceId: venue.googlePlaceId,
  globalPlaceId: venue.globalPlaceId,
  location: venue.location || null,
  // Online-only brand venue: never on a map; Specials/profile/follow only
  isVirtual: venue.isVirtual === true,
  // The store widget's free 90 days unlock loyalty setup (offers, announcements,
  // earn rate, register card, codes): the app reads this to open those rows
  storeWidgetLoyaltyUntil: require('./storeWidgetWindow').isWidgetLoyaltyWindow(venue)
    ? require('./storeWidgetWindow').freeUntil(venue) : null,
  // The generic "Join FavCircles" code's demo record: not a store to save
  genericJoin: venue.genericJoin === true
});

// What an owner sees about their own venue: everything except internals.
// Owners legitimately hold their codes — they print and display them.
const ownerVenueInfo = (venue) => ({
  venueId: venue.venueId,
  venueName: venue.venueName,
  placeName: venue.placeName,
  placeAddress: venue.placeAddress,
  category: venue.category || 'restaurant',
  contactName: venue.contactName || null,
  contactEmail: venue.contactEmail || null,
  googlePlaceId: venue.googlePlaceId,
  globalPlaceId: venue.globalPlaceId,
  location: venue.location || null,
  isVirtual: venue.isVirtual === true,
  // The generic "Join FavCircles" code (JOINUS): online-only, but its NFC
  // stickers go on any collateral (Wes, 2026-11-07)
  genericJoin: venue.genericJoin === true,
  windowCode: venue.windowCode,
  registerCode: venue.registerCode,
  // Exact URL encoded in the printed window sticker, so the in-app QR
  // renders identically to the physical one
  windowStickerUrl: rewardService.stickerUrl(venue.windowCode),
  // The store's own website (services/venueSlugService); null until it has an address
  websiteUrl: require('./venueSlugService').venuePageUrl(venue),
  // What the owner said matters most (services/storeOwnerGoals, 2026-12-12)
  ownerGoals: Array.isArray(venue.ownerGoals) ? venue.ownerGoals : [],
  ownerUserId: venue.ownerUserId || null,
  managerUserIds: venueManagerIds(venue),
  earnRate: rewardService.effectiveEarnRate(venue),
  savePoints: rewardService.effectiveSavePoints(venue),
  // Delivery receipts for points: 'off' | 'approve' | 'auto' (services/receiptClaims)
  deliveryReceipts: ['approve', 'auto'].includes(venue.deliveryReceipts) ? venue.deliveryReceipts : 'off',
  // Automatic nudges: win-back / birthday / almost there (services/storeAutomations, 2026-11-09)
  automations: require('./storeAutomations').settingsOf(venue),
  // The waitlist's settings (services/waitlistService, 2026-11-09)
  waitlist: require('./waitlistService').settingsOf(venue),
  // Bring a friend (services/storeReferrals, 2026-11-09)
  referrals: require('./storeReferrals').settingsOf(venue),
  offers: venue.offers || [],
  announcements: venue.announcements || [],
  stats: venue.stats || {},
  createdAt: venue.createdAt
});

const activeOffers = (venue) => (venue.offers || []).filter((o) => o.active !== false);

// Resolve a venue's canonical globalPlaces doc id (venues enrolled before
// place normalization only carry a googlePlaceId).
const venueGlobalPlaceId = async (venue) => {
  if (venue.globalPlaceId) return venue.globalPlaceId;
  if (!venue.googlePlaceId) return null;
  try {
    const { globalPlaceDoc } = await resolveGlobalPlace(venue.googlePlaceId);
    return globalPlaceDoc ? globalPlaceDoc.id : null;
  } catch (error) {
    console.error('⚠️ Venue global-place resolution failed:', error.message);
    return null;
  }
};

module.exports = {
  venueManagerIds,
  isVenueTeamMember,
  isBrowsableBy,
  publicVenueInfo,
  ownerVenueInfo,
  activeOffers,
  venueGlobalPlaceId
};
