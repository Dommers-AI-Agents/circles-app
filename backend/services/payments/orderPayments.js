// backend/services/payments/orderPayments.js — an order paid on the STORE's
// own Square or Stripe account (phase 2 of online ordering, 2026-12-05).
// The card is HELD when the order is placed, CHARGED when it's picked up
// (or when the store accepts it, the store's choice: Wes, 2026-12-05 "Card
// should be charged at pickup with switch to on-accept"), and RELEASED if
// it's declined, cancelled or never answered.
//
// The store's setting lives on the venue (ordering.payment) with the public
// values the card form needs, so orderRules.orderingFor stays pure; the
// tokens stay sealed in services/payments/connections.
const { getFirestore } = require('../../config/firebase');
const { ServiceError } = require('../../utils/serviceError');
const rules = require('./paymentRules');
const connections = require('./connections');
const providers = require('./providers');

/** The store's connection, opened, with Square's token refreshed when it's due. */
async function connFor(venueId, { db = getFirestore(), now = Date.now() } = {}) {
  const conn = await connections.credentials(venueId, { db });
  const a = providers.adapter(conn.provider);
  if (typeof a.needsRefresh === 'function' && a.needsRefresh(conn, now)) {
    const fresh = await a.refresh(conn);
    await connections.update(venueId, fresh, { db });
    return { ...conn, ...fresh };
  }
  return conn;
}

/**
 * Placing the order: price it, hold the card on the store's account.
 * Returns what the order doc keeps: { payment, card }. `client` is what the
 * card form produced (Square: { sourceId, verificationToken }).
 */
async function holdForOrder({ venue, payment, lines, tip, client, orderRef, customerName }, { db = getFirestore() } = {}) {
  const amount = rules.totals(lines, { taxRateBps: payment.taxRateBps, tip: payment.tips ? tip : null });
  const conn = await connFor(venue.venueId, { db });
  if (conn.provider !== payment.provider) throw new ServiceError(409, 'pos_changed', 'This store changed how it takes payments. Reload and try again.');
  const a = providers.adapter(conn.provider);
  const held = await a.hold({ conn, amount, client, orderRef, customerName });
  return {
    payment: {
      provider: conn.provider, paymentId: held.paymentId, status: 'held', captureOn: payment.captureOn,
      amount, heldAt: new Date().toISOString()
    },
    card: held.card
  };
}

/** Lets go of a hold made for an order that then wasn't written. Never throws. */
async function releaseQuietly(venueId, paymentId, { db = getFirestore() } = {}) {
  try {
    const conn = await connFor(venueId, { db });
    await providers.adapter(conn.provider).release({ conn, paymentId });
  } catch (e) {
    console.error('Releasing an unused hold failed:', paymentId, e.message);
  }
}

/**
 * After an order moves: charge or release its held money as the store's
 * setting says. Records the outcome on the order; a failed charge tells the
 * store's team to collect at the counter. Never throws (the order already
 * moved); returns the payment as it now stands.
 */
async function settle(orderId, order, action, { db = getFirestore(), now = new Date(), notifyTeam = null } = {}) {
  const p = order.payment;
  if (!p || p.status !== 'held') return p || null;
  const step = rules.moneyStep(action, { captureOn: p.captureOn });
  if (!step) return p;
  const ref = db.collection('orders').doc(String(orderId));
  try {
    const conn = await connFor(order.venueId, { db });
    const a = providers.adapter(conn.provider);
    if (step === 'capture') await a.capture({ conn, paymentId: p.paymentId });
    else await a.release({ conn, paymentId: p.paymentId });
    const next = { ...p, status: step === 'capture' ? 'charged' : 'released', [step === 'capture' ? 'chargedAt' : 'releasedAt']: now.toISOString() };
    await ref.update({ payment: next, updatedAt: now.toISOString() });
    return next;
  } catch (e) {
    console.error(`Order ${orderId}: ${step} failed:`, e.code || '', e.message);
    const next = { ...p, status: step === 'capture' ? 'charge_failed' : 'release_failed', lastError: String(e.message || e).slice(0, 200), failedAt: now.toISOString() };
    await ref.update({ payment: next, updatedAt: now.toISOString() }).catch(() => {});
    if (step === 'capture' && notifyTeam) notifyTeam(orderId, order, next);
    return next;
  }
}

/** The payment as the customer and the team see it. Pure. */
const paymentView = (p) => (p ? {
  provider: p.provider, status: p.status, captureOn: p.captureOn,
  subtotal: p.amount.subtotal, tax: p.amount.tax, tip: p.amount.tip, total: p.amount.total, currency: p.amount.currency || 'usd'
} : null);

module.exports = { paymentFor: rules.paymentFor, connFor, holdForOrder, releaseQuietly, settle, paymentView };
