// backend/controllers/orders/orderController.js — the customer's side of
// order ahead (services/orders): place, see, cancel. Pay at pickup.
const orders = require('../../services/orders/orderService');
const { sendServiceError } = require('../../utils/serviceError');

const fail = (res, error) => sendServiceError(res, error, { log: 'Order failed', fallbackCode: 'order_failed', fallbackMessage: 'Something went wrong with that order. Try again.' });

// @route POST /api/orders   body: { venueId, items: [{ itemId, qty, note? }], note?, pickup: 'asap' | ISO, cardCheckId? }
exports.place = async (req, res) => {
  try {
    const { venueId, items, note, pickup, test, cardCheckId, pay } = req.body || {};
    // The customer's IP comes from the request, never from the body
    const payWithIp = pay && typeof pay === 'object' ? { client: pay.client, tip: pay.tip, customerIp: req.ip } : null;
    res.json({ success: true, data: await orders.place({ customerId: req.user.uid, venueId, items, note, pickup, test: test === true, cardCheckId: cardCheckId || null, pay: payWithIp }) });
  } catch (error) { fail(res, error); }
};

// @route POST /api/orders/card-check   body: { venueId, items, pickup, test? }
// A store that asks for a card: start the $0 check the app confirms with Apple Pay
exports.cardCheck = async (req, res) => {
  try {
    const { venueId, items, pickup, test } = req.body || {};
    res.json({ success: true, data: await orders.startCardCheck({ customerId: req.user.uid, venueId, items, pickup, test: test === true }) });
  } catch (error) { fail(res, error); }
};

// @route POST /api/orders/pay-intent   body: { venueId, items, pickup, tip?, test? }
// A store paid through its own Stripe: the held payment the app's card sheet confirms
exports.payIntent = async (req, res) => {
  try {
    const { venueId, items, pickup, tip, test } = req.body || {};
    res.json({ success: true, data: await orders.startPayment({ customerId: req.user.uid, venueId, items, pickup, tip: tip || null, test: test === true }) });
  } catch (error) { fail(res, error); }
};

// @route GET /api/orders/mine
exports.mine = async (req, res) => {
  try {
    const { orders: data, hiddenCount } = await orders.mineWithHidden(req.user.uid, { hidden: req.query.hidden === '1' });
    res.json({ success: true, data, hiddenCount });
  } catch (error) { fail(res, error); }
};

// @route GET /api/orders/:orderId   (the customer or the store's team)
exports.get = async (req, res) => {
  try { res.json({ success: true, data: await orders.get(req.params.orderId, req.user.uid) }); } catch (error) { fail(res, error); }
};

// @route POST /api/orders/:orderId/cancel   (before the store accepts)
exports.cancel = async (req, res) => {
  try { res.json({ success: true, data: await orders.cancel(req.params.orderId, req.user.uid) }); } catch (error) { fail(res, error); }
};

// @route POST /api/orders/:orderId/picked-up   (the customer has it)
exports.pickedUp = async (req, res) => {
  try { res.json({ success: true, data: await orders.pickedUp(req.params.orderId, req.user.uid) }); } catch (error) { fail(res, error); }
};

// @route POST /api/orders/:orderId/hide  { hidden: true|false }
exports.hide = async (req, res) => {
  try {
    const hidden = !(req.body && req.body.hidden === false);
    res.json({ success: true, data: await orders.setHidden(req.params.orderId, req.user.uid, hidden) });
  } catch (error) { fail(res, error); }
};

// @route POST /api/orders/hide-earlier
exports.hideEarlier = async (req, res) => {
  try { res.json({ success: true, data: await orders.hideEarlier(req.user.uid) }); } catch (error) { fail(res, error); }
};
