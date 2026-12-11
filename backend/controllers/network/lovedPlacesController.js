// backend/controllers/network/lovedPlacesController.js
// My Network → Discover: places two or more of your connections saved.
const lovedPlaces = require('../../services/networkLovedPlaces');
const { sendServiceError } = require('../../utils/serviceError');

// @route GET /api/network/loved-places?limit=&fallback=community
// fallback=community: an app that can title it gets places saved near you
// when your people have none (scope says which)
exports.list = async (req, res) => {
  try {
    const limit = Math.max(1, Math.min(60, parseInt(req.query.limit, 10) || 60));
    const fallback = req.query.fallback === 'community' ? 'community' : null;
    const { scope, places } = await lovedPlaces.pageForViewer(req.user.uid, { limit, fallback });
    res.json({ success: true, scope, places });
  } catch (error) {
    sendServiceError(res, error, { log: '[loved-places] failed', fallbackMessage: 'Could not load places your people love' });
  }
};

// @route GET /api/network/loved-places/nearby?limit=&lat=&lng=
// Places people near you love, most savers first (the first-run "place you
// love most" screen, 2026-12-11). lat/lng = the phone's location when it has
// one; else the account's, else Charlotte.
exports.nearby = async (req, res) => {
  try {
    const limit = Math.max(1, Math.min(30, parseInt(req.query.limit, 10) || 12));
    const lat = parseFloat(req.query.lat);
    const lng = parseFloat(req.query.lng);
    const near = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { latitude: lat, longitude: lng } : null;
    const places = await lovedPlaces.nearbyForViewer(req.user.uid, { limit, near });
    res.json({ success: true, places });
  } catch (error) {
    sendServiceError(res, error, { log: '[loved-places nearby] failed', fallbackMessage: 'Could not load places near you' });
  }
};
