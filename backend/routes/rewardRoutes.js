// backend/routes/rewardRoutes.js
const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/firebaseAuth');
const { requireOwnerPremium, requireLoyaltySetup, requireOwnerPremiumOrOnlineStoreSetup } = require('../middleware/ownerPremium');
const { perUserLimit } = require('../middleware/security');
const {
  scan,
  confirmStickerSave,
  getBalance,
  redeemOffer,
  getOffers,
  getNearbyEvents,
  searchNearbyEvents,
  getVenueByPlace,
  getMe
} = require('../controllers/venues/rewardScanController');
const {
  createVenueFromApp,
  emailVenueQR,
  setSuperUser,
  setVenueOwner,
  enrollPlaceVenue,
  createVenue,
  listVenues,
  printStoreStickers,
  printCoasterStickers,
  printTotemLabels,
  printTableStickers,
  printTentCards,
  printSleeveLabels,
  getVenueAdminDetail,
  syncAppClipExperiences
} = require('../controllers/venues/venueAdminController');
const {
  requireVenueOwner,
  getMyVenues,
  getVenueDashboard,
  getVenueFollowers,
  getVenueSavers,
  getVenueActivity,
  setVenueCoverPhoto,
  emailAiSetup,
  updateVenuePlace,
  updateVenueInfo,
  updateVenueSettings,
  rotateRegisterCode,
  getPrintAsset
} = require('../controllers/venues/venueOwnerController');
const {
  addOffer,
  updateOffer,
  addAnnouncement,
  updateAnnouncement,
  deleteAnnouncement
} = require('../controllers/venues/venueOffersController');
const {
  claimVenue,
  claimPlace,
  claimBusinessByDetails,
  listClaims,
  approveClaim,
  denyClaim
} = require('../controllers/venues/venueClaimsController');
const {
  updateStorefront,
  getStorefront,
  createVirtualVenue
} = require('../controllers/venues/storefrontController');
const {
  createRedemptionCodes,
  listRedemptionCodes,
  redeemCode
} = require('../controllers/venues/redemptionCodeController');
const {
  listVenueManagers,
  addVenueManager,
  removeVenueManager
} = require('../controllers/venues/venueManagersController');

// Admin guard — same Bearer ADMIN_SECRET convention as routes/adminRoutes.js
const adminAuth = (req, res, next) => {
  const adminSecret = process.env.ADMIN_SECRET;
  const authHeader = req.get('Authorization');

  if (adminSecret && require('../utils/safeEqual').safeEqual(String(authHeader || ''), `Bearer ${adminSecret}`)) {
    next();
  } else {
    require('../services/securityWatch').note('shared_key_denied', { req, detail: { door: 'admin key' } });
    res.status(403).json({ success: false, error: 'Unauthorized' });
  }
};

// Admin venue management (mounted before protect so it uses its own guard)
router.post('/admin/venues', adminAuth, createVenue);
router.get('/admin/venues', adminAuth, listVenues);

// Authenticated user endpoints
router.use(protect);
router.get('/me', getMe);
router.get('/code-name/:code', require('../controllers/venues/rewardScanController').codeName); // the scan bubble's store name
// App Attest, monitor only (2026-11-01): logs whether points requests come
// from the real app; refuses nothing unless APP_ATTEST_ENFORCE=true
const appAttestMonitor = require('../middleware/appAttestMonitor');
router.post('/scan', appAttestMonitor, scan);
router.post('/sticker-save', appAttestMonitor, confirmStickerSave);
router.get('/balance', getBalance);
// The customer's Apple Wallet card for a store (2026-11-01)
router.get('/venues/:venueId/wallet-pass', require('../controllers/wallet/walletController').downloadPass);
router.get('/offers', getOffers);
router.get('/nearby-events', getNearbyEvents);
// The Locals tab's event search (Wes, 2026-11-04)
router.get('/nearby-events/search', searchNearbyEvents);
router.post('/redeem-offer', appAttestMonitor, redeemOffer);
// Claiming rewards by name: share name, photo and email with the store once (2026-11-02)
router.post('/venues/:venueId/share', require('../controllers/venues/rewardScanController').shareWithStore);
// "Enjoying <store>?" after a reward, and private feedback to the store (2026-11-02)
router.post('/venues/:venueId/enjoying', require('../controllers/venues/rewardScanController').enjoyingCard);
router.post('/venues/:venueId/feedback', require('../controllers/venues/rewardScanController').sendStoreFeedback);
// A delivery order's receipt for points, when the store takes them (2026-11-06)
const receiptClaims = require('../controllers/venues/receiptClaimsController');
router.post('/venues/:venueId/receipts', appAttestMonitor, receiptClaims.submit);
// Reward tickets (2026-11-01): open + recent, and the staff "Given" tap
const rewardVouchers = require('../controllers/venues/rewardVouchersController');
// Coupons claimed from a store's flyer QR (services/storeCoupons, 2026-11-14)
router.get('/coupons', require('../controllers/venues/rewardScanController').listMyCoupons);
router.post('/coupons/:claimId/use', require('../controllers/venues/rewardScanController').useCoupon);
router.get('/vouchers', rewardVouchers.listMine);
router.post('/vouchers/:voucherId/given', rewardVouchers.markGiven);
// Single-use brand loyalty codes (order-box cards, booth handouts)
router.post('/redeem-code', appAttestMonitor, redeemCode);
// Brand storefronts (account-anchored businesses / virtual stores)
router.put('/storefront', updateStorefront);
router.get('/storefront/:userId', getStorefront);
router.post('/venues/virtual', createVirtualVenue);
// An online store made without the app (services/onlineStore): free to create and
// preview, a person at FavCircles approves it, Business takes it live. Its owner's
// sign-in decides who it belongs to, so nothing here takes a user id.
const onlineStore = require('../controllers/venues/onlineStoreController');
const onlineStoreLimit = perUserLimit({ bucket: 'online-store-create', windowMs: 24 * 60 * 60 * 1000, max: 5, message: 'Too many tries today. Email wesley@favcircles.com and we’ll set the store up with you.' });
router.post('/online-store', onlineStoreLimit, onlineStore.create);
// `by-place` is a literal segment, so this can't shadow /venues/:venueId/* routes
router.get('/venues/by-place/:placeId', getVenueByPlace);
router.post('/venues/:venueId/claim', claimVenue);
// Claim straight from a place page — works whether or not a venue is enrolled
router.post('/places/:placeId/claim', claimPlace);
// Add-and-claim: business never saved by anyone — submit by details
router.post('/businesses/claim', claimBusinessByDetails);
// The caller's own claims (pending / approved / denied)
router.get('/claims/mine', require('../controllers/venues/venueClaimsController').listMyClaims);

// Super-user endpoints (in-app venue management + granting access)
const requireSuperUser = require('../middleware/requireSuperUser');

router.post('/venues', requireSuperUser, createVenueFromApp);
router.get('/venues', requireSuperUser, listVenues);
router.get('/stickers/print', requireSuperUser, printStoreStickers); // many stores' codes on one Avery sheet
router.get('/stickers/coasters', requireSuperUser, printCoasterStickers); // the generic App Clip code, 2 per coaster
router.get('/stickers/totem', requireSuperUser, printTotemLabels); // round Totem QR labels, one per store (Avery 8293)
router.get('/stickers/table', requireSuperUser, printTableStickers); // round table stickers, one per store (Avery 8293)
router.get('/stickers/tents', requireSuperUser, printTentCards); // small table tents, several per store (Avery 5302)
router.get('/stickers/sleeves', requireSuperUser, printSleeveLabels); // cup sleeve labels, several per store (Avery 5163)
router.post('/superusers', requireSuperUser, setSuperUser);
router.post('/venues/:venueId/owner', requireSuperUser, setVenueOwner);
// Literal segment, like by-place: a super-user gets (or mints) the codes for any place
router.post('/venues/from-place/:placeId', requireSuperUser, enrollPlaceVenue);
// One store's full admin picture (requireVenueOwner just loads req.venue here)
router.get('/venues/:venueId/admin', requireSuperUser, requireVenueOwner, getVenueAdminDetail);
router.put('/venues/:venueId/demo', requireSuperUser, requireVenueOwner, require('../controllers/venues/venueAdminController').setLoyaltyDemo); // super-user demo rewards
router.get('/claims', requireSuperUser, listClaims);
router.post('/claims/:claimId/approve', requireSuperUser, approveClaim);
router.post('/claims/:claimId/deny', requireSuperUser, denyClaim);

// Venue-owner endpoints. Free owner tier: venue list, dashboard headline,
// window QR (scan-to-save). Business tier (requireOwnerPremium; super-users
// and ownerManuallyVerified bypass): offers, announcements, earn rate, and
// the register QR — the loyalty program.
router.get('/my-venues', getMyVenues);
router.post('/email-ai-setup', emailAiSetup);
router.get('/venues/:venueId/dashboard', requireVenueOwner, getVenueDashboard);
// Stat drill-downs (who follows / who saved / the scan ledger) are Business-
// tier detail, like the dashboard's monthly history
router.get('/venues/:venueId/followers', requireVenueOwner, requireOwnerPremium, getVenueFollowers);
router.get('/venues/:venueId/savers', requireVenueOwner, requireOwnerPremium, getVenueSavers);
router.get('/venues/:venueId/activity', requireVenueOwner, requireOwnerPremium, getVenueActivity);
// Insights: customers, busiest times, offers, the FavCircles score, comments awaiting a reply (2026-11-09)
router.get('/venues/:venueId/insights', requireVenueOwner, requireOwnerPremium, require('../controllers/venues/venueOwnerController').getVenueInsights);
// Customers: who earns here, and "Remove from rewards" (2026-11-02)
const venueCustomers = require('../controllers/venues/venueCustomersController');
router.get('/venues/:venueId/customers', requireVenueOwner, requireOwnerPremium, venueCustomers.listCustomers);
router.post('/venues/:venueId/customers/:userId/remove', requireVenueOwner, requireOwnerPremium, venueCustomers.removeCustomer);
router.post('/venues/:venueId/customers/:userId/restore', requireVenueOwner, requireOwnerPremium, venueCustomers.restoreCustomer);
router.get('/venues/:venueId/feedback', requireVenueOwner, venueCustomers.listFeedback);
// Cover photo is basic storefront presence — free owner tier
router.put('/venues/:venueId/cover-photo', requireVenueOwner, setVenueCoverPhoto);
// The App Clip's screens after Open: the owner's words, rows, points, Wallet, photo (2026-11-26)
const clipWelcome = require('../controllers/venues/venueClipWelcomeController');
router.get('/venues/:venueId/clip-welcome', requireVenueOwner, clipWelcome.getClipWelcome);
router.put('/venues/:venueId/clip-welcome', requireVenueOwner, clipWelcome.updateClipWelcome);
// What the owner said matters most, from the App Clip after a store setup code (2026-12-12)
router.put('/venues/:venueId/owner-goals', requireVenueOwner, require('../controllers/venues/venueOwnerGoalsController').updateOwnerGoals);
// The store's own widget in FavCircles (2026-11-30): free 90 days, then Business to edit
const storeWidgetOwner = require('../controllers/venues/storeWidgetOwnerController');
router.get('/venues/:venueId/store-widget', requireVenueOwner, storeWidgetOwner.getStoreWidget);
router.put('/venues/:venueId/store-widget', requireVenueOwner, storeWidgetOwner.updateStoreWidget);
// Canonical place-record edit (name/description/category/phone/website) —
// free owner tier, same as the in-app tap-to-edit surface
router.patch('/venues/:venueId/place', requireVenueOwner, updateVenuePlace);
router.post('/venues/:venueId/email-qr', requireVenueOwner, emailVenueQR);
// Print-ready PDFs (sign / table tent / counter card, QR at 2-4 in). The
// handler gates kind=register to Business.
router.get('/venues/:venueId/print', requireVenueOwner, getPrintAsset);
// Super-users publish a store's own App Clip cards (per code URL) to App Store Connect
router.post('/venues/:venueId/app-clip-sync', requireSuperUser, requireVenueOwner, syncAppClipExperiences);
// Managers: the owner invites other accounts to run the store with them —
// free owner tier (team admin isn't a Business-tier tool). Mutations are
// gated to the primary owner inside the handlers.
router.get('/venues/:venueId/managers', requireVenueOwner, listVenueManagers);
router.post('/venues/:venueId/managers', requireVenueOwner, addVenueManager);
router.delete('/venues/:venueId/managers/:managerId', requireVenueOwner, removeVenueManager);
// NFC stickers: the window link with a tag per sticker, written by the
// owner's phone; free like the window sticker (2026-11-01)
// Tap list: the store keeps its own "on tap now" list (Brew Journal, 2026-12-07);
// free like the place page basics
const venueTapList = require('../controllers/venues/venueTapListController');
router.get('/venues/:venueId/tap-list', requireVenueOwner, venueTapList.getTapList);
router.post('/venues/:venueId/tap-list/items', requireVenueOwner, venueTapList.addTap);
router.patch('/venues/:venueId/tap-list/items/:beerId', requireVenueOwner, venueTapList.updateTap);
router.delete('/venues/:venueId/tap-list/items/:beerId', requireVenueOwner, venueTapList.removeTap);
const venueNfcStickers = require('../controllers/venues/venueNfcStickersController');
router.get('/venues/:venueId/nfc-stickers', requireVenueOwner, venueNfcStickers.listStickers);
// Rewards used at the store: who, what, when, given or expired (2026-11-01)
router.get('/venues/:venueId/vouchers', requireVenueOwner, rewardVouchers.listForVenue);
router.post('/venues/:venueId/nfc-stickers', requireVenueOwner, venueNfcStickers.createSticker);
router.post('/venues/:venueId/nfc-stickers/:tag/written', requireVenueOwner, venueNfcStickers.markWritten);
router.patch('/venues/:venueId/nfc-stickers/:tag', requireVenueOwner, venueNfcStickers.renameSticker);
router.delete('/venues/:venueId/nfc-stickers/:tag', requireVenueOwner, venueNfcStickers.deleteSticker);
router.patch('/venues/:venueId/info', requireVenueOwner, updateVenueInfo);
// Loyalty setup: Business, or a store widget's free 90 days (requireLoyaltySetup)
router.post('/venues/:venueId/offers', requireVenueOwner, requireLoyaltySetup, addOffer);
router.put('/venues/:venueId/offers/:offerId', requireVenueOwner, requireLoyaltySetup, updateOffer);
router.post('/venues/:venueId/announcements', requireVenueOwner, requireLoyaltySetup, addAnnouncement);
router.put('/venues/:venueId/announcements/:announcementId', requireVenueOwner, requireLoyaltySetup, updateAnnouncement);
router.delete('/venues/:venueId/announcements/:announcementId', requireVenueOwner, requireLoyaltySetup, deleteAnnouncement);
router.patch('/venues/:venueId', requireVenueOwner, requireLoyaltySetup, updateVenueSettings);
router.post('/venues/:venueId/register-code', requireVenueOwner, requireLoyaltySetup, rotateRegisterCode);
router.post('/venues/:venueId/codes', requireVenueOwner, requireLoyaltySetup, createRedemptionCodes);
router.get('/venues/:venueId/codes', requireVenueOwner, listRedemptionCodes);
// Storefront: the menu (or services/products/rooms), the money buttons, and a
// gallery. Buttons are free — a working Reserve helps the customer whoever is
// paying. Menu and gallery are Business-tier, like announcements.
const storefront = require('../controllers/venues/venueStorefrontController');
router.get('/venues/:venueId/storefront', requireVenueOwner, storefront.getStorefront);
router.get('/venues/:venueId/online-store', requireVenueOwner, (req, res) => require('../controllers/venues/onlineStoreController').get(req, res));
router.put('/venues/:venueId/online-store', requireVenueOwner, (req, res) => require('../controllers/venues/onlineStoreController').update(req, res));
router.put('/venues/:venueId/slug', requireVenueOwner, storefront.setSlug); // the store's web address (order.favcircles.com/<slug>)
router.put('/venues/:venueId/storefront/actions', requireVenueOwner, storefront.updateActions);
router.put('/venues/:venueId/storefront/site', requireVenueOwner, storefront.updateSite); // the owner's choices about the store's website
// A store's own website design, written by the owner's AI assistant (services/storeSiteDesignService)
const siteDesign = require('../controllers/venues/venueSiteDesignController');
const siteDesignLimiter = require('express-rate-limit')({ windowMs: 60 * 60 * 1000, max: 120, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `site-design:${req.user && req.user.uid}` });
router.get('/venues/:venueId/site-design', requireVenueOwner, siteDesign.get);
router.put('/venues/:venueId/site-design/draft', requireVenueOwner, siteDesignLimiter, siteDesign.saveDraft);
router.post('/venues/:venueId/site-design/publish', requireVenueOwner, siteDesignLimiter, siteDesign.publish);
router.post('/venues/:venueId/site-design/reset', requireVenueOwner, siteDesignLimiter, siteDesign.reset);
router.post('/venues/:venueId/site-design/images', requireVenueOwner, siteDesignLimiter, siteDesign.importImage);
router.put('/venues/:venueId/storefront/offerings', requireVenueOwner, requireOwnerPremium, storefront.updateOfferings);
router.put('/venues/:venueId/storefront/gallery', requireVenueOwner, requireOwnerPremiumOrOnlineStoreSetup, storefront.updateGallery);
// The full menu, and scans (menu photo / hours sign / flyer → a draft), Business
router.put('/venues/:venueId/storefront/menu', requireVenueOwner, requireOwnerPremiumOrOnlineStoreSetup, storefront.updateMenu);
router.post('/venues/:venueId/scan', requireVenueOwner, requireOwnerPremium, storefront.scan);
// Order ahead (pay at pickup): the store's orders and its on/off setting, Business
const venueOrders = require('../controllers/venues/venueOrdersController');
router.get('/venues/:venueId/orders', requireVenueOwner, requireOwnerPremium, venueOrders.list);
router.post('/venues/:venueId/orders/:orderId/:action', requireVenueOwner, requireOwnerPremium, venueOrders.act);
// An online store sets its ordering and shipping up while it's still in preview; selling waits for paid Business (storeState)
router.put('/venues/:venueId/ordering', requireVenueOwner, requireOwnerPremiumOrOnlineStoreSetup, venueOrders.saveSettings);
// Ask FavCircles for a domain for the store's website (services/onlineStore/domainRequests)
router.get('/venues/:venueId/domain-request', requireVenueOwner, async (req, res) => {
  const domains = require('../services/onlineStore/domainRequests');
  try {
    const check = req.query.domain ? await domains.check(String(req.query.domain)) : null;
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: { check, requests: await domains.forVenue(req.venue.venueId), ownDomain: req.venue.siteDomain || null, contact: domains.CONTACT, endings: domains.TLDS } });
  } catch (error) { require('../utils/serviceError').sendServiceError(res, error, { log: 'Domain check failed', fallbackMessage: 'Couldn’t check that name. Try again.' }); }
});
router.post('/venues/:venueId/domain-request', requireVenueOwner, perUserLimit({ bucket: 'domain-request', windowMs: 24 * 60 * 60 * 1000, max: 10, message: 'Too many tries today. Email wesley@favcircles.com.' }), async (req, res) => {
  try {
    if (!req.isPrimaryVenueOwner && req.user.isSuperUser !== true) return res.status(403).json({ success: false, code: 'owner_only', message: 'Only the store’s owner can ask for its domain.' });
    res.status(201).json({ success: true, data: await require('../services/onlineStore/domainRequests').request(req.venue, req.user, req.body || {}) });
  } catch (error) { require('../utils/serviceError').sendServiceError(res, error, { log: 'Domain request failed', fallbackMessage: 'Couldn’t send that request. Try again.' }); }
});
// The store's own payment system for online orders (services/payments, phase 2)
const venuePayments = require('../controllers/venues/venuePaymentsController');
router.get('/venues/:venueId/payments', requireVenueOwner, venuePayments.status);
router.post('/venues/:venueId/payments/:provider/connect', requireVenueOwner, requireOwnerPremium, venuePayments.connect);
router.put('/venues/:venueId/payments/settings', requireVenueOwner, requireOwnerPremium, venuePayments.saveSettings);
router.delete('/venues/:venueId/payments', requireVenueOwner, venuePayments.disconnect);
// Delivery receipts: the store's setting and the team's queue, Business like the rest of rewards
router.get('/venues/:venueId/receipts', requireVenueOwner, requireOwnerPremium, receiptClaims.list);
router.post('/venues/:venueId/receipts/:claimId/approve', requireVenueOwner, requireOwnerPremium, receiptClaims.approve);
router.post('/venues/:venueId/receipts/:claimId/decline', requireVenueOwner, requireOwnerPremium, receiptClaims.decline);
router.put('/venues/:venueId/delivery-receipts', requireVenueOwner, requireOwnerPremium, receiptClaims.setMode);
// Automatic nudges — win-back, birthday, almost there — and their results, Business (2026-11-09)
const venueAutomations = require('../controllers/venues/venueAutomationsController');
router.get('/venues/:venueId/automations', requireVenueOwner, requireOwnerPremium, venueAutomations.get);
router.put('/venues/:venueId/automations', requireVenueOwner, requireOwnerPremium, venueAutomations.update);
// The host's waitlist: the line, its settings, notify / seat / remove, Business (2026-11-09)
const waitlistHost = require('../controllers/venues/waitlistController');
router.get('/venues/:venueId/waitlist', requireVenueOwner, requireOwnerPremium, waitlistHost.list);
router.put('/venues/:venueId/waitlist', requireVenueOwner, requireOwnerPremium, waitlistHost.saveSettings);
router.post('/venues/:venueId/waitlist/walk-ins', requireVenueOwner, requireOwnerPremium, waitlistHost.addWalkIn);
router.post('/venues/:venueId/waitlist/:entryId/:action', requireVenueOwner, requireOwnerPremium, waitlistHost.act);
// Bring a friend: the referral points and results, Business (2026-11-09)
const venueReferrals = require('../controllers/venues/venueReferralsController');
// Coupons: the store's flyer/mailer coupons and how each campaign is doing (2026-11-14)
const venueCoupons = require('../controllers/venues/venueCouponsController');
router.get('/venues/:venueId/coupons', requireVenueOwner, requireOwnerPremium, venueCoupons.list);
router.post('/venues/:venueId/coupons', requireVenueOwner, requireOwnerPremium, venueCoupons.create);
router.put('/venues/:venueId/coupons/:couponId', requireVenueOwner, requireOwnerPremium, venueCoupons.update);
router.delete('/venues/:venueId/coupons/:couponId', requireVenueOwner, requireOwnerPremium, venueCoupons.remove);
router.get('/venues/:venueId/coupons/:couponId/qr.png', requireVenueOwner, requireOwnerPremium, venueCoupons.qr);
router.get('/venues/:venueId/referrals', requireVenueOwner, requireOwnerPremium, venueReferrals.get);
router.put('/venues/:venueId/referrals', requireVenueOwner, requireOwnerPremium, venueReferrals.update);

module.exports = router;
