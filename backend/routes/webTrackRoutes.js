// backend/routes/webTrackRoutes.js — our own web visitor tracker
// (services/webAnalytics). Mounted in server.js BEFORE cors and helmet:
//  - GET  /public/t.js  the script; favcircles.com loads it from
//    api.favcircles.com, so it must be served cross-origin (helmet's
//    Cross-Origin-Resource-Policy: same-origin would block it).
//  - POST /public/t     the beacons. navigator.sendBeacon posts text/plain
//    from any of our hosts without a preflight; the answer is always 204 so
//    a page never waits on or learns anything from it.
// Under /public so a store's own address (<slug>.favcircles.com, via the
// sites Worker) passes it through unchanged (middleware/storeSiteHost).
const express = require('express');
const path = require('path');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = rateLimit;
const webAnalytics = require('../services/webAnalytics');

const router = express.Router();
const SCRIPT = path.join(__dirname, '..', 'public', 't.js');

const limiter = rateLimit({
  windowMs: 60 * 1000,
  max: 240,
  standardHeaders: false,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.siteClientIp || req.ip),
  handler: (req, res) => res.status(204).end()
});

router.get('/public/t.js', (req, res) => {
  res.set('Cross-Origin-Resource-Policy', 'cross-origin');
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Cache-Control', 'public, max-age=3600');
  res.type('application/javascript');
  res.sendFile(SCRIPT);
});

router.options('/public/t', (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Methods', 'POST');
  res.set('Access-Control-Allow-Headers', 'Content-Type');
  res.status(204).end();
});

router.post('/public/t', limiter, express.text({ type: () => true, limit: '8kb' }), (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.status(204).end();
  let body;
  try { body = JSON.parse(typeof req.body === 'string' ? req.body : ''); } catch (e) { return; }
  const ctx = {
    ua: req.get('user-agent'),
    // Cloudflare's country header: store sites pass through the sites Worker,
    // which copies it; pages reached on Cloud Run directly have none
    country: req.get('cf-ipcountry'),
    production: process.env.NODE_ENV === 'production'
  };
  // Nothing that would not be kept is counted against the address
  if (!webAnalytics.normalizeHit(body, ctx)) return;
  // The limiter above is per server copy and per minute; this one is per
  // address and day, shared by every copy (services/webAnalytics.allowedToday)
  webAnalytics.allowedToday(ipKeyGenerator(req.siteClientIp || req.ip))
    .then((allowed) => (allowed ? webAnalytics.record(body, ctx) : false))
    .catch((e) => console.warn('web tracker: could not record:', e.message));
});

module.exports = router;
