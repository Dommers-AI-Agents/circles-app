// controllers/scanActions/scanActionController.js
// Scan Actions: make a QR, read what a code does, do it (services/scanActionService).
const scanActions = require('../../services/scanActionService');
const { sendServiceError } = require('../../utils/serviceError');
const { SCAN_GUIDES } = require('../../config/scanGuides');

// @route   POST /api/scan-actions
//          body: { kind: 'place'|'placeSet'|'storeSetup', ... } (see the service)
// @access  Private
exports.createAction = async (req, res) => {
  try {
    const data = await scanActions.create(req.user, req.body || {});
    res.status(201).json({ success: true, data });
  } catch (error) {
    sendServiceError(res, error, { log: '❌ scan action create failed', fallbackMessage: 'Couldn’t make the QR' });
  }
};

// @route   GET /api/scan-actions/:code
// @access  Public (signed in: also says which places the viewer already has)
exports.resolveAction = async (req, res) => {
  try {
    const viewerId = req.user ? req.user.uid : null;
    // ?tour=2: a clip whose app has the owner tour's Business step (2026-12-12)
    const data = await scanActions.resolve(req.params.code, viewerId, { tourVersion: Number(req.query.tour) || 1 });
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data });
  } catch (error) {
    sendServiceError(res, error, { log: '❌ scan action resolve failed', fallbackMessage: 'Couldn’t read the code' });
  }
};

// @route   POST /api/scan-actions/:code/complete
//          body: { globalPlaceIds?, circleId?, requestId? } | { contactName?, contactEmail?, contactPhone? }
// @access  Private
exports.completeAction = async (req, res) => {
  try {
    const data = await scanActions.complete(req.params.code, req.user, req.body || {});
    res.json({ success: true, data });
  } catch (error) {
    sendServiceError(res, error, { log: '❌ scan action complete failed', fallbackMessage: 'Couldn’t finish that' });
  }
};

// @route   GET /api/scan-actions/guides
// @access  Public — the fixed "show me how" QR codes and their words
exports.listGuides = (req, res) => {
  res.set('Cache-Control', 'public, max-age=3600');
  res.json({
    success: true,
    data: {
      guides: SCAN_GUIDES.map(({ id, appGuide, title, blurb, storeOwner }) => ({
        id, appGuide, title, blurb, storeOwner: storeOwner === true, url: scanActions.urlFor(id)
      }))
    }
  });
};

// Friend coins in the app, super-users only (Wes, 2026-12-05: "put it in my app to write as the
// super user"): Settings → Admin → Friend Coins lists, makes, writes the NFC chip, switches off.
const coinReply = (fn) => async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: await fn(req) });
  } catch (error) {
    sendServiceError(res, error, { log: '❌ friend coin failed', fallbackMessage: 'Couldn’t update the coin' });
  }
};
exports.listFriendCoins = coinReply(async (req) => ({ coins: await scanActions.listFriendCoins(req.query.userId || null) }));
exports.createFriendCoin = coinReply((req) => scanActions.createFriendCoin(req.user, req.body || {}));
exports.setFriendCoinActive = coinReply((req) => scanActions.setFriendCoinActive(req.params.code, (req.body || {}).active === true));
exports.markFriendCoinWritten = coinReply((req) => scanActions.markFriendCoinWritten(req.params.code));
