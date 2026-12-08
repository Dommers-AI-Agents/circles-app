// backend/controllers/venues/venuePaymentsController.js — a store's own
// payment system (services/payments/posConnectService): see it, connect it,
// disconnect it. Behind requireVenueOwner (the team sees status; only the
// primary owner or a super-user connects).
const pos = require('../../services/payments/posConnectService');
const { sendServiceError } = require('../../utils/serviceError');

const fail = (res, error) => sendServiceError(res, error, { log: 'Store payments failed', fallbackCode: 'pos_failed', fallbackMessage: 'Something went wrong with your payment system. Try again.' });
const who = (req) => ({ userId: req.user.uid, isPrimaryOwner: req.isPrimaryVenueOwner === true, isSuperUser: req.user.isSuperUser === true, emailUnverified: req.user.emailUnverified === true });

// @route GET /api/rewards/venues/:venueId/payments
exports.status = async (req, res) => {
  try { res.json({ success: true, data: await pos.status(req.venue, who(req)) }); } catch (error) { fail(res, error); }
};

// @route POST /api/rewards/venues/:venueId/payments/:provider/connect  body: { acceptTerms: <version> } → { url } to open
exports.connect = async (req, res) => {
  try {
    const acceptTerms = (req.body || {}).acceptTerms || null;
    res.json({ success: true, data: await pos.startConnect(req.venue, req.params.provider, { ...who(req), acceptTerms }) });
  } catch (error) { fail(res, error); }
};

// @route PUT /api/rewards/venues/:venueId/payments/settings   body: { mode: 'counter'|'pos', captureOn: 'pickup'|'accept', tips, taxRate }
exports.saveSettings = async (req, res) => {
  try { res.json({ success: true, data: await pos.savePaymentSettings(req.venue, req.body || {}, who(req)) }); } catch (error) { fail(res, error); }
};

// @route DELETE /api/rewards/venues/:venueId/payments
exports.disconnect = async (req, res) => {
  try { res.json({ success: true, data: await pos.disconnect(req.venue, who(req)) }); } catch (error) { fail(res, error); }
};
