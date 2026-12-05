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

// /s/<code>/p is a points sticker's address (its own App Clip card; the
// scan goes by its ?t= tag): the same page
const stickerLanding = async (req, res) => {
  const code = String(req.params.code).replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const appStoreUrl = rewardConfig.APP_STORE_URL;

  let venueName = 'This place';
  // A flyer's coupon on the link (?c=, services/storeCoupons): named on the
  // page, and carried into the app so the first scan there claims it
  const couponId = require('../services/storeCoupons').normalizeId(req.query?.c);
  let coupon = null;
  try {
    const venue = await rewardService.findVenueByCode(code);
    if (venue && venue.active !== false) {
      venueName = venue.venueName;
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

  const safeVenueName = venueName.replace(/[<>&"]/g, '');
  const safeCoupon = coupon && coupon.available !== false ? String(coupon.title).replace(/[<>&"]/g, '') : null;
  const couponQuery = couponId ? `&c=${couponId}` : '';
  const couponLine = safeCoupon
    ? `<p style="margin:0 0 20px;font-size:18px;font-weight:700">Your coupon: ${safeCoupon}<br><span style="font-weight:400;opacity:.9;font-size:15px">Get the app and it's saved to you, so it's never left at home.</span></p>`
    : '';

  res.send(`<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${safeVenueName} on FavCircles</title></head>
<body style="font-family:-apple-system,Helvetica,Arial,sans-serif;display:flex;justify-content:center;align-items:center;min-height:100vh;margin:0;background:#3182CE;color:#fff;text-align:center">
<div style="padding:24px">
<div style="font-size:56px;margin-bottom:8px">&#128205;</div>
<h1 style="margin:0 0 8px">Don't forget ${safeVenueName}!</h1>
<p style="margin:0 0 20px;opacity:.9">Save this place on FavCircles and earn rewards<br>you can use on your next visit.</p>
${couponLine}<a id="get-app" href="${appStoreUrl}" data-clipboard="favcircles-sticker:${code}${couponId ? `;c=${couponId}` : ''}" style="background:#fff;color:#3182CE;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block">Get the App &amp; Earn Rewards</a>
<p style="margin:20px 0 0;font-size:14px;opacity:.85">After installing, open FavCircles and your reward for<br>${safeVenueName} picks up right where you left off &mdash;<br>or just scan the code again.</p>
</div>
<meta name="fc-app-link" content="circles://sticker?code=${code}${couponQuery}">
<meta name="fc-store-url" content="${appStoreUrl}">
<script src="/public/landing.js"></script>
</body></html>`);
};
router.get('/:code', stickerLanding);
router.get('/:code/p', stickerLanding);

module.exports = router;
