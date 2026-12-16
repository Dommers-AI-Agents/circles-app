// backend/controllers/venues/onlineStoreController.js — an owner's online
// store (services/onlineStore): create it, see where it stands, edit its
// profile. Approval is a person's, in the admin dashboard.
const { sendServiceError } = require('../../utils/serviceError');
const stores = require('../../services/onlineStore/onlineStoreService');

const fail = (res, error, log) => sendServiceError(res, error, { log, fallbackMessage: 'That didn’t work. Try again.' });

// @route POST /api/rewards/online-store   body: { name, category, about, contactEmail, phone, website }
exports.create = async (req, res) => {
  try {
    res.status(201).json({ success: true, data: await stores.create(req.user, req.body || {}) });
  } catch (error) { fail(res, error, 'Online store create failed'); }
};

// @route GET /api/rewards/venues/:venueId/online-store
exports.get = async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: await stores.ownerView(req.venue) });
  } catch (error) { fail(res, error, 'Online store read failed'); }
};

// @route PUT /api/rewards/venues/:venueId/online-store   body: any of the profile fields
exports.update = async (req, res) => {
  try {
    res.json({ success: true, data: await stores.updateProfile(req.venue, req.body || {}) });
  } catch (error) { fail(res, error, 'Online store update failed'); }
};
