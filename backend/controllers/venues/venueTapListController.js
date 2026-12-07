// controllers/venues/venueTapListController.js
// Manage Store → Tap list (Brew Journal step 6): the store keeps its own
// "on tap now" list. Free for every store. req.venue is the stickerVenues doc
// (requireVenueOwner); tap lists are keyed by the venue's globalPlaceId.
const ownerTaps = require('../../services/beer/ownerTapListService');
const { venueGlobalPlaceId } = require('../../services/venueHelpers');
const { ServiceError, sendServiceError } = require('../../utils/serviceError');

const placeFor = async (venue) => {
  if (venue.isVirtual) throw new ServiceError(409, 'no_place', 'Online-only stores don’t have a tap list.');
  const globalPlaceId = await venueGlobalPlaceId(venue);
  if (!globalPlaceId) throw new ServiceError(409, 'no_place', 'Link this store to its place first.');
  return globalPlaceId;
};

const fallback = { fallbackCode: 'TAP_LIST_FAILED', fallbackMessage: 'Could not update the tap list. Please try again.' };

// @route   GET /api/rewards/venues/:venueId/tap-list
exports.getTapList = async (req, res) => {
  try {
    const data = await ownerTaps.listFor(await placeFor(req.venue));
    res.json({ success: true, data });
  } catch (error) {
    sendServiceError(res, error, { log: 'Tap list read', ...fallback, fallbackMessage: 'Could not load the tap list.' });
  }
};

// @route   POST /api/rewards/venues/:venueId/tap-list/items
//          { beerId } | { name, brewery, style, abv, ibu }, menu?, pours?
exports.addTap = async (req, res) => {
  try {
    const data = await ownerTaps.addItem(await placeFor(req.venue), req.body || {}, { storeName: req.venue.venueName });
    res.status(201).json({ success: true, data });
  } catch (error) {
    sendServiceError(res, error, { log: 'Tap list add', ...fallback });
  }
};

// @route   PATCH /api/rewards/venues/:venueId/tap-list/items/:beerId  { menu?, pours? }
exports.updateTap = async (req, res) => {
  try {
    const data = await ownerTaps.updateItem(await placeFor(req.venue), req.params.beerId, req.body || {});
    res.json({ success: true, data });
  } catch (error) {
    sendServiceError(res, error, { log: 'Tap list update', ...fallback });
  }
};

// @route   DELETE /api/rewards/venues/:venueId/tap-list/items/:beerId
exports.removeTap = async (req, res) => {
  try {
    const data = await ownerTaps.removeItem(await placeFor(req.venue), req.params.beerId);
    res.json({ success: true, data });
  } catch (error) {
    sendServiceError(res, error, { log: 'Tap list remove', ...fallback });
  }
};
