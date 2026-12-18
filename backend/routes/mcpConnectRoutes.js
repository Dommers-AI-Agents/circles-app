// routes/mcpConnectRoutes.js — /api/mcp-connect: a code from the app that signs
// the owner into the FavCircles connector in Claude or ChatGPT (2026-12-15)
const express = require('express');
const { protect } = require('../middleware/firebaseAuth');
const { perUserLimit } = require('../middleware/security');
const codes = require('../services/mcpConnectCodes');
const { sendServiceError } = require('../utils/serviceError');
const { connectorKeyOk, connectorClientIp } = require('../middleware/trustedClientIp');
const { ipKeyGenerator } = require('express-rate-limit');
const wrongTries = require('../services/wrongTryLimit');

const router = express.Router();
const mintLimit = perUserLimit({ bucket: 'mcp-connect-code', windowMs: 60 * 60 * 1000, max: 20 });

// @route POST /api/mcp-connect/code   body: { venueId?, app? }  → { code, expiresAt }
router.post('/code', protect, mintLimit, async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const data = await codes.mint(req.user, { venueId: (req.body || {}).venueId, app: (req.body || {}).app });
    res.json({ success: true, data });
  } catch (error) {
    sendServiceError(res, error, { log: '❌ mcp connect code failed', fallbackMessage: 'Couldn’t make a code' });
  }
});

/** The connector Worker's shared key (MCP_CONNECT_KEY); unset = redeeming is off. */
// (utils/safeEqual inside: a header with a non-ASCII character used to throw here)
const workerKeyOk = (req) => connectorKeyOk(req.get('X-Fc-Mcp-Key'));

const WRONG_CODES = 'connect-code-wrong';
const TOO_MANY_CODES = 'Too many wrong codes. Wait a few minutes, then get a new code in the FavCircles app.';

// @route POST /api/mcp-connect/redeem   body: { code }   (the connector Worker only)
// The same answer shape as /auth/login (user._id, user.email), so the sign-in
// page completes the approval the same way
router.post('/redeem', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!workerKeyOk(req)) {
    require('../services/securityWatch').note('shared_key_denied', { req, detail: { door: 'connector code redeem' } });
    return res.status(403).json({ success: false, message: 'Forbidden' });
  }
  // 10 wrong codes in 15 minutes per VISITOR address, on every server copy
  // (services/wrongTryLimit). Only when the Worker says who the visitor is:
  // without that the only address here is Cloudflare's, and one guesser
  // must never use up everybody's tries. Counted before the code is checked;
  // a right code, or a check that failed on our side, gets its try back.
  const visitor = connectorClientIp(req);
  const visitorKey = visitor ? ipKeyGenerator(visitor) : null;
  try {
    if (visitorKey) {
      const tries = await wrongTries.take(WRONG_CODES, visitorKey);
      if (!tries.allowed) {
        res.set('Retry-After', String(Math.ceil(tries.retryAfterMs / 1000)));
        return res.status(429).json({ success: false, message: TOO_MANY_CODES });
      }
    }
    const found = await codes.redeem((req.body || {}).code);
    if (!found) require('../services/securityWatch').note('connect_code_wrong', { req, ip: visitor });
    if (!found) return res.status(404).json({ success: false, message: 'That code didn’t work. Get a new one in the FavCircles app.' });
    if (visitorKey) await wrongTries.giveBack(WRONG_CODES, visitorKey);
    res.json({ success: true, user: { _id: found.userId, email: found.email }, venueId: found.venueId });
  } catch (error) {
    console.error('❌ mcp connect redeem failed:', error.message);
    if (visitorKey) await wrongTries.giveBack(WRONG_CODES, visitorKey);
    res.status(500).json({ success: false, message: 'Couldn’t check the code. Try again.' });
  }
});

module.exports = router;
