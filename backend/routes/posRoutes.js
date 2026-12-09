// backend/routes/posRoutes.js — where Square and Stripe send
// a store owner back after they connect (services/payments/posConnectService).
// Public: the signed `state` names the store and the person.
const express = require('express');
const rateLimit = require('express-rate-limit');
const pos = require('../services/payments/posConnectService');
const { escapeHtml } = require('../utils/text');

const router = express.Router();
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false });

const page = (title, body, ok) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
<style>body{font-family:-apple-system,Helvetica,Arial,sans-serif;background:#f6f4ef;color:#1d1d1f;margin:0;padding:48px 20px;text-align:center}main{max-width:420px;margin:0 auto;background:#fff;border-radius:18px;padding:32px 24px;box-shadow:0 2px 12px rgba(0,0,0,.06)}h1{font-size:22px;margin:0 0 10px}p{color:#555;line-height:1.45}.mark{font-size:44px;margin-bottom:8px}a{display:inline-block;margin-top:14px;background:#1d1d1f;color:#fff;text-decoration:none;padding:12px 22px;border-radius:999px}</style></head>
<body><main><div class="mark">${ok ? '✓' : '!'}</div><h1>${escapeHtml(title)}</h1><p>${escapeHtml(body)}</p><p><b>You can close this page and go back to FavCircles.</b></p></main></body></html>`;

// @route GET /api/pos/:provider/callback?code&state (&error)
router.get('/:provider(square|stripe|clover)/callback', limiter, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex');
  try {
    // Clover names the merchant on the way back (?merchant_id=), not in its token
    const { connection } = await pos.finishConnect(req.params.provider, { code: req.query.code, state: req.query.state, error: req.query.error, merchantId: req.query.merchant_id || null });
    const name = connection.merchantName ? ` (${connection.merchantName})` : '';
    res.send(page('Connected', `Your ${req.params.provider[0].toUpperCase()}${req.params.provider.slice(1)} account${name} is connected to FavCircles. Go back to the app to finish setting up online payments.`, true));
  } catch (error) {
    console.error('POS connect failed:', req.params.provider, error.code || '', error.message);
    res.status(error.status && error.status < 500 ? error.status : 500)
      .send(page('Not connected', error.code ? error.message : 'Something went wrong. Nothing was changed; try again from your store’s Payments screen.', false));
  }
});

module.exports = router;
