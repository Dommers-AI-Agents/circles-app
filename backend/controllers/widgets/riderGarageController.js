// backend/controllers/widgets/riderGarageController.js
// Rider garage + Rider Builds (2026-12-01) — thin HTTP layer over
// services/riderGarageService. Bodies: { success: true, ...result }.
const garage = require('../../services/riderGarageService');
const { sendServiceError } = require('../../utils/serviceError');

const handle = (label, fn) => async (req, res) => {
  try {
    return res.json({ success: true, ...(await fn(req)) });
  } catch (error) {
    return sendServiceError(res, error, { log: `🏍️ garage ${label} failed`, fallbackMessage: 'Something went wrong with your garage' });
  }
};

const uid = (req) => req.user.uid;
const body = (req) => req.body || {};
const p = (req) => req.params;

// The rider's own garage
exports.garage = handle('garage', async (req) => garage.garage(uid(req)));
exports.addVehicle = handle('addVehicle', async (req) => garage.addVehicle(uid(req), body(req)));
exports.updateVehicle = handle('updateVehicle', async (req) => garage.updateVehicle(uid(req), p(req).vehicleId, body(req)));
exports.deleteVehicle = handle('deleteVehicle', async (req) => garage.deleteVehicle(uid(req), p(req).vehicleId));
exports.share = handle('share', async (req) => garage.share(uid(req), p(req).vehicleId, body(req)));
exports.addMod = handle('addMod', async (req) => garage.saveMod(uid(req), p(req).vehicleId, null, body(req)));
exports.updateMod = handle('updateMod', async (req) => garage.saveMod(uid(req), p(req).vehicleId, p(req).modId, body(req)));
exports.deleteMod = handle('deleteMod', async (req) => garage.deleteMod(uid(req), p(req).vehicleId, p(req).modId));
exports.addRide = handle('addRide', async (req) => garage.saveRide(uid(req), null, body(req)));
exports.updateRide = handle('updateRide', async (req) => garage.saveRide(uid(req), p(req).rideId, body(req)));
exports.deleteRide = handle('deleteRide', async (req) => garage.deleteRide(uid(req), p(req).rideId));

// A store's Rider Builds wall
exports.wall = handle('wall', async (req) => garage.wall(uid(req), p(req).widgetId));
exports.build = handle('build', async (req) => garage.build(uid(req), p(req).widgetId, p(req).vehicleId));
exports.hide = handle('hide', async (req) => garage.hide(req.user, p(req).widgetId, p(req).vehicleId, body(req)));
exports.report = handle('report', async (req) => garage.report(uid(req), p(req).widgetId, p(req).vehicleId, body(req)));
exports.block = handle('block', async (req) => garage.blockRider(uid(req), p(req).userId));
