// backend/routes/stickerPublicRoutes.js
// Public smart-landing page for physical sticker QR codes.
//
// With the app installed, iOS opens /s/<code> as a Universal Link (AASA paths
// include /s/*) and this handler is never hit. Without the app, this page
// tries the circles:// scheme (covers in-app browsers that block Universal
// Links) and then falls back to the App Store, mirroring GET /connect/:userId.

const express = require('express');
const router = express.Router();
const rewardService = require('../services/rewardService');
const rewardConfig = require('../config/rewardConfig');
const nfcStickers = require('../services/nfcStickerService');
const { isAppleDevice } = require('../utils/clientPlatform');
const storePage = require('../services/storePagePreview');
const { renderStorePage } = require('../views/storePage');
const { renderStickerLanding } = require('../views/stickerLandingPage');

// The store's photo for the page's backdrop. Never holds the page up: after
// a second and a half, or on any failure, the page goes out on charcoal.
const coverFor = (venue) => Promise.race([
  Promise.resolve().then(() => require('../services/placePhotoService').venueGallery(venue))
    .then((gallery) => (gallery && gallery.coverUrl) || null).catch(() => null),
  new Promise((resolve) => { const t = setTimeout(() => resolve(null), 1500); if (t.unref) t.unref(); })
]);

// /s/<code>/p is a points sticker's address (its own App Clip card; the
// scan goes by its ?t= tag): the same page
const stickerLanding = async (req, res) => {
  const code = String(req.params.code).replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const appStoreUrl = rewardConfig.APP_STORE_URL;

  // The store this code is for; null for JOINUS and codes nobody owns
  let store = null;
  // A flyer's coupon on the link (?c=, services/storeCoupons): named on the
  // page, and carried into the app so the first scan there claims it
  const couponId = require('../services/storeCoupons').normalizeId(req.query?.c);
  let coupon = null;
  try {
    const venue = await rewardService.findVenueByCode(code);
    if (venue && venue.active !== false) {
      if (!venue.genericJoin) store = venue;
      if (couponId) coupon = require('../services/storeCoupons').preview(venue, couponId);
      // No app and no App Clip on this phone (Android, or anything that isn't
      // Apple's): the store's own web page, where they sign in with an email
      // code, save the store and get the same points (Wes, 2026-11-26).
      // ?web=1 shows it on any device. STORE_WEB_PAGE=false turns it off.
      const wantsWeb = req.query?.web === '1' || !isAppleDevice(req.get('user-agent'));
      // The QR's link is on api.favcircles.com; the page lives on the web
      // app's host, so the sign-in made at a store is the web app's sign-in
      // too (a browser keeps them per host). Counted there, not here.
      const webApp = require('./webAppRoutes');
      const host = String(req.headers.host || '').split(':')[0].toLowerCase();
      if (wantsWeb && storePage.storeWebPageEnabled() && !venue.genericJoin && webApp.webAppEnabled() && host === 'api.favcircles.com') {
        const queryAt = req.originalUrl.indexOf('?');
        res.set('Cache-Control', 'no-store');
        return res.redirect(302, `https://${webApp.DEFAULT_HOST}/s/${code}${queryAt >= 0 ? req.originalUrl.slice(queryAt) : ''}`);
      }
      // A landing-page hit means the app wasn't installed — count the scan.
      // (Installed-app scans are counted by POST /api/rewards/scan.) Not a
      // ?web=1 open: that is a button in one of our emails, or a preview.
      if (req.query?.web !== '1') rewardService.incrementVenueStats(venue.venueId, 'scans');
      // An NFC sticker (?t=<tag>) opened without the app, e.g. on Android
      if (req.query?.t) nfcStickers.recordTap(venue, code, String(req.query.t));
      if (wantsWeb && storePage.storeWebPageEnabled() && !venue.genericJoin) {
        const preview = await storePage.previewForCode(code, {
          venue, tag: req.query?.t ? String(req.query.t) : null, couponId
        }).catch((error) => { console.error('⚠️ Store web page preview failed:', error.message); return null; });
        if (preview) {
          // Opened from the store's QR (not an email's ?web=1 button or a
          // preview): the page may join the store's line for the next hour
          if (preview.waitlist && req.query?.web !== '1') {
            preview.presenceToken = require('../services/waitlistPresence').signWebToken(venue.venueId);
          }
          res.set('Cache-Control', 'no-store');
          return res.send(renderStorePage(preview));
        }
      }
    }
  } catch (error) {
    console.error('⚠️ Sticker landing lookup failed:', error.message);
  }

  // The page that tries the app, then offers the App Store, in the look of
  // the store's App Clip card (views/stickerLandingPage, 2026-12-18)
  res.send(renderStickerLanding({
    code,
    storeName: store ? store.venueName : null,
    coverUrl: store ? await coverFor(store) : null,
    couponTitle: coupon && coupon.available !== false ? String(coupon.title) : null,
    couponId,
    appStoreUrl
  }));
};
router.get('/:code', stickerLanding);
router.get('/:code/p', stickerLanding);

module.exports = router;
