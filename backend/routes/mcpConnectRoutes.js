// routes/mcpConnectRoutes.js — /api/mcp-connect: a code from the app that signs
// the owner into the FavCircles connector in Claude or ChatGPT (2026-12-15)
const { safeEqual } = require('../utils/safeEqual');
const express = require('express');
const { protect } = require('../middleware/firebaseAuth');
const { perUserLimit } = require('../middleware/security');
const codes = require('../services/mcpConnectCodes');
const { sendServiceError } = require('../utils/serviceError');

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
const workerKeyOk = (req) => {
  const expected = process.env.MCP_CONNECT_KEY || '';
  const given = String(req.get('X-Fc-Mcp-Key') || '');
  // utils/safeEqual: a header with a non-ASCII character used to throw here
  return !!expected && safeEqual(given, expected);
};

// @route POST /api/mcp-connect/redeem   body: { code }   (the connector Worker only)
// The same answer shape as /auth/login (user._id, user.email), so the sign-in
// page completes the approval the same way
router.post('/redeem', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!workerKeyOk(req)) {
    require('../services/securityWatch').note('shared_key_denied', { req, detail: { door: 'connector code redeem' } });
    return res.status(403).json({ success: false, message: 'Forbidden' });
  }
  try {
    const found = await codes.redeem((req.body || {}).code);
    if (!found) require('../services/securityWatch').note('connect_code_wrong', { req, ip: req.get('X-Fc-Client-Ip') || null });
    if (!found) return res.status(404).json({ success: false, message: 'That code didn’t work. Get a new one in the FavCircles app.' });
    res.json({ success: true, user: { _id: found.userId, email: found.email }, venueId: found.venueId });
  } catch (error) {
    console.error('❌ mcp connect redeem failed:', error.message);
    res.status(500).json({ success: false, message: 'Couldn’t check the code. Try again.' });
  }
});

module.exports = router;
