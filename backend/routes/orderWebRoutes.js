// backend/routes/orderWebRoutes.js — order.favcircles.com/<slug>: a store's
// public ordering page and the guest endpoints behind it. Mounted at
// /order (server.js rewrites the ordering host onto it). Outside /api, so
// the general limiter doesn't apply: each route carries its own.
const express = require('express');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = rateLimit;
const c = require('../controllers/orders/orderWebController');

const router = express.Router();
const limit = (max, windowMs = 15 * 60 * 1000) => rateLimit({
  windowMs, max, standardHeaders: true, legacyHeaders: false,
  // On a store's own address the request comes through the sites Worker,
  // which says who the visitor is (middleware/storeSiteHost checks its key)
  keyGenerator: (req) => ipKeyGenerator(req.siteClientIp || req.ip),
  message: { success: false, code: 'rate_limited', message: 'Too many requests. Try again in a few minutes.' }
});
const pageLimiter = limit(300);
const statusLimiter = limit(400);   // a status tab polls every 10 s
const placeLimiter = limit(20);
// Card checks are what card testers look for: few per visitor
const cardCheckLimiter = limit(6);
const cancelLimiter = limit(20);

const SLUG = ':slug([a-z0-9-]{3,48})';
const ORDER = ':orderId([A-Za-z0-9_-]{8,40})';
const ENTRY = ':entryId([A-Za-z0-9_-]{8,48})';
const waitlistLimiter = limit(30);

router.get('/', c.index);
router.get('/sitemap.xml', pageLimiter, c.sitemap);
router.get('/robots.txt', pageLimiter, c.robots);
router.post('/api/waitlist/join', waitlistLimiter, express.json({ limit: '8kb' }), c.joinWaitlistFromQr);
router.get(`/api/waitlist/${ENTRY}`, statusLimiter, c.waitlistStatus);
router.post(`/api/waitlist/${ENTRY}/leave`, waitlistLimiter, c.leaveWaitlist);
router.get(`/o/${ORDER}`, pageLimiter, c.statusPage);
// The app's card sheet for a store paid through Square (before the slug route: "pay-sheet" looks like a slug)
router.get('/pay-sheet/:venueId([A-Za-z0-9_-]{8,48})', pageLimiter, c.paySheet);
router.get(`/api/orders/${ORDER}`, statusLimiter, c.status);
router.post(`/api/orders/${ORDER}/cancel`, cancelLimiter, c.cancel);
router.get(`/${SLUG}`, pageLimiter, c.page);
router.get(`/${SLUG}/menu.json`, pageLimiter, c.menu);
router.post(`/${SLUG}/orders`, placeLimiter, express.json({ limit: '32kb' }), c.place);
router.post(`/${SLUG}/card-check`, cardCheckLimiter, express.json({ limit: '32kb' }), c.cardCheck);
router.post(`/${SLUG}/pay-intent`, cardCheckLimiter, express.json({ limit: '32kb' }), c.payIntent);
router.post(`/${SLUG}/waitlist`, waitlistLimiter, express.json({ limit: '8kb' }), c.joinWaitlist);
router.use(c.notFound);

module.exports = router;
