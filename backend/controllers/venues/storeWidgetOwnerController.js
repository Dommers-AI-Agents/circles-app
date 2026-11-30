// backend/controllers/venues/storeWidgetOwnerController.js
// A store's own widget, the owner side (2026-11-30): the store's team sets it
// up and changes it; free for 90 days from creation, then Business keeps it
// editable (customers keep seeing it either way). services/storeWidgetService.
const storeWidgets = require('../../services/storeWidgetService');
const { sendServiceError } = require('../../utils/serviceError');

// @route   GET /api/rewards/venues/:venueId/store-widget
// @access  The store's team, or a super-user (requireVenueOwner)
exports.getStoreWidget = async (req, res) => {
  try {
    res.json({ success: true, data: await storeWidgets.ownerView(req.venue, req.user) });
  } catch (error) {
    sendServiceError(res, error, { log: '❌ Store widget read failed', fallbackMessage: 'Failed to load the store widget' });
  }
};

// @route   PUT /api/rewards/venues/:venueId/store-widget
// @body    any of enabled, slug, tagline, accentHex, symbolName, sections,
//          eventsCircleId, shopLinks (null = back to the default)
// @access  The store's team, or a super-user; Business after the free 90 days
exports.updateStoreWidget = async (req, res) => {
  try {
    res.json({ success: true, data: await storeWidgets.saveConfig(req.venue, req.user, req.body || {}) });
  } catch (error) {
    sendServiceError(res, error, { log: '❌ Store widget update failed', fallbackMessage: 'Failed to save the store widget' });
  }
};
