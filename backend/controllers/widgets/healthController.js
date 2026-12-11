// backend/controllers/widgets/healthController.js — a How Are You parent's
// Oura ring and Apple Health, shared with their care team (services/health).
const health = require('../../services/health/healthService');
const { sendServiceError } = require('../../utils/serviceError');

const fail = (res, error) => sendServiceError(res, error, {
  log: '[health] request failed', fallbackCode: 'health_failed', fallbackMessage: 'Something went wrong with health data.'
});

exports.status = async (req, res) => {
  try { res.json({ success: true, ...(await health.myStatus(req.user.uid)) }); } catch (e) { fail(res, e); }
};

exports.connectOura = async (req, res) => {
  try { res.json({ success: true, ...(await health.startOuraConnect(req.user.uid)) }); } catch (e) { fail(res, e); }
};

exports.disconnectOura = async (req, res) => {
  try { res.json({ success: true, ...(await health.disconnectOura(req.user.uid)) }); } catch (e) { fail(res, e); }
};

exports.syncOura = async (req, res) => {
  try { res.json({ success: true, ...(await health.syncOura(req.user.uid, { days: 3 })) }); } catch (e) { fail(res, e); }
};

exports.uploadAppleHealth = async (req, res) => {
  try { res.json({ success: true, ...(await health.uploadAppleHealth(req.user.uid, (req.body || {}).days)) }); } catch (e) { fail(res, e); }
};

exports.mine = async (req, res) => {
  try { res.json({ success: true, ...(await health.dashboard(req.user.uid, { timezone: req.query.tz || null })) }); } catch (e) { fail(res, e); }
};

exports.setSharing = async (req, res) => {
  try { res.json({ success: true, ...(await health.setSharing(req.user.uid, req.params.id, (req.body || {}).enabled === true)) }); } catch (e) { fail(res, e); }
};

exports.planDashboard = async (req, res) => {
  try { res.json({ success: true, ...(await health.planDashboard(req.user.uid, req.params.id)) }); } catch (e) { fail(res, e); }
};

exports.setPrefs = async (req, res) => {
  const { notify, timezone } = req.body || {};
  try { res.json({ success: true, ...(await health.setPrefs(req.user.uid, { notify, timezone })) }); } catch (e) { fail(res, e); }
};

/** Health & Body: your own dashboard, with the notes you were sent. */
exports.mineWithNotes = async (req, res) => {
  try { res.json({ success: true, ...(await health.dashboard(req.user.uid, { timezone: req.query.tz || null, planId: `self_${req.user.uid}` })) }); } catch (e) { fail(res, e); }
};
