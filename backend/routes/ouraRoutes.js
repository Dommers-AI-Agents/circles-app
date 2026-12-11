// backend/routes/ouraRoutes.js — where Oura sends someone back after they
// connect their ring (services/health). Public: the signed state names them.
const express = require('express');
const rateLimit = require('express-rate-limit');
const health = require('../services/health/healthService');
const { escapeHtml } = require('../utils/text');

const router = express.Router();
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false });

const page = (title, body, ok) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
<style>body{font-family:-apple-system,Helvetica,Arial,sans-serif;background:#f6f4ef;color:#1d1d1f;margin:0;padding:48px 20px;text-align:center}main{max-width:420px;margin:0 auto;background:#fff;border-radius:18px;padding:32px 24px;box-shadow:0 2px 12px rgba(0,0,0,.06)}h1{font-size:22px;margin:0 0 10px}p{color:#555;line-height:1.45}.mark{font-size:44px;margin-bottom:8px}</style></head>
<body><main><div class="mark">${ok ? '💍' : '!'}</div><h1>${escapeHtml(title)}</h1><p>${escapeHtml(body)}</p><p><b>You can close this page and go back to FavCircles.</b></p></main></body></html>`;

// @route GET /api/oura/callback?code&state (&error)
router.get('/callback', limiter, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex');
  try {
    await health.finishOuraConnect({ code: req.query.code, state: req.query.state, error: req.query.error });
    res.send(page('Oura is connected', 'Your ring’s sleep, readiness and activity will show in How Are You. You choose who sees it there.', true));
  } catch (error) {
    console.error('Oura connect failed:', error.code || '', error.message);
    res.status(error.status && error.status < 500 ? error.status : 500)
      .send(page('Not connected', error.code ? error.message : 'Something went wrong. Nothing was changed; try again from How Are You.', false));
  }
});

module.exports = router;
