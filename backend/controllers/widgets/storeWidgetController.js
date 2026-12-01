// backend/controllers/widgets/storeWidgetController.js
// Store widgets, the customer side — thin HTTP layer over
// services/storeWidgetService. Bodies: { success: true, ...result }.
const storeWidgets = require('../../services/storeWidgetService');
const { sendServiceError } = require('../../utils/serviceError');

const handle = (label, fn) => async (req, res) => {
  try {
    return res.json({ success: true, ...(await fn(req)) });
  } catch (error) {
    return sendServiceError(res, error, { log: `🏪 store widget ${label} failed`, fallbackMessage: 'Something went wrong with this store' });
  }
};

const uid = (req) => req.user.uid;
const body = (req) => req.body || {};

// GET /api/widgets/stores/mine → { stores: [StoreDescriptor] }
exports.listMine = handle('listMine', async (req) => storeWidgets.listMine(uid(req)));

// GET /api/widgets/stores/:widgetId → StoreWidgetPayload
exports.get = handle('get', async (req) => {
  const venue = await storeWidgets.resolveLive(req.params.widgetId);
  return storeWidgets.payloadFor(venue, uid(req), { isSuperUser: req.user.isSuperUser === true });
});

// POST /api/widgets/stores/:widgetId/add → { store }
exports.add = handle('add', async (req) => storeWidgets.addMember(uid(req), req.params.widgetId));

// DELETE /api/widgets/stores/:widgetId → { ok: true }
exports.remove = handle('remove', async (req) => storeWidgets.removeMember(uid(req), req.params.widgetId));

// POST /api/widgets/stores/:widgetId/redeem { code } → { points, balance, message }
exports.redeem = handle('redeem', async (req) => storeWidgets.redeemAtStore(uid(req), req.params.widgetId, body(req).code));

// POST /api/widgets/stores/:widgetId/follow { follow, alerts } → { following, alerts }
exports.follow = handle('follow', async (req) => storeWidgets.setFollow(uid(req), req.params.widgetId, {
  follow: body(req).follow,
  alerts: body(req).alerts
}));
