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
const INTENTS = 'posPaymentIntents';

/**
 * Stripe: before the customer confirms their card, a held-payment intent on
 * the store's account for exactly this order (priced here from the menu,
 * the store's tax, the tip). Recorded so it goes with one order, from the
 * same customer, at the same total. Square needs no step like this (its
 * card form makes a token the order is paid with).
 */
async function prepareIntent({ venue, payment, lines, tip, requester }, { db = getFirestore(), now = new Date() } = {}) {
  if (payment.provider !== 'stripe') throw new ServiceError(409, 'not_needed', 'This store doesn’t need that step.');
  const amount = rules.totals(lines, { taxRateBps: payment.taxRateBps, tip: payment.tips ? tip : null });
  const budget = await require('../dailyBudget').consume('posPayIntent', String(requester).replace(/[^A-Za-z0-9_:-]/g, '_'), 1, { now });
  if (!budget.allowed) throw new ServiceError(429, 'pay_limit', 'That’s a lot of payment tries for one day. Call the store to order.');
  const conn = await connFor(venue.venueId, { db });
  const prepared = await providers.adapter('stripe').prepare({ conn, amount, venueId: venue.venueId, requester, description: `FavCircles pickup order at ${venue.name || venue.venueName || 'the store'}` });
  await db.collection(INTENTS).doc(prepared.paymentId).set({
    paymentId: prepared.paymentId, venueId: venue.venueId, requester, amount, status: 'started', createdAt: now.toISOString()
  });
  return { paymentIntentId: prepared.paymentId, clientSecret: prepared.clientSecret, publishableKey: prepared.publishableKey, stripeAccount: prepared.stripeAccount, amount };
}

/** The recorded intent may go with this order: same store, same customer, same total, unused, fresh. Throws. */
async function claimIntent({ paymentIntentId, venueId, requester, amount, orderRef }, { db = getFirestore(), now = new Date() } = {}) {
  const ref = db.collection(INTENTS).doc(String(paymentIntentId || ''));
  return db.runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    const r = doc.exists ? doc.data() : null;
    const nope = (code, message) => { throw new ServiceError(409, code, message); };
    if (!r || r.venueId !== venueId || r.requester !== requester) nope('card_required', 'Add your card again, then place the order.');
    if (r.status !== 'started') nope('payment_used', 'That payment went with another order. Pay again.');
    if (r.amount.total !== amount.total) nope('amount_changed', 'Your order changed. Check it and pay again.');
    if (now.getTime() - Date.parse(r.createdAt) > 60 * 60000) nope('payment_expired', 'That payment timed out. Pay again.');
    tx.update(ref, { status: 'used', orderId: orderRef, usedAt: now.toISOString() });
    return r;
  });
}

/** Intents nobody placed an order with are cancelled on the store's account after 30 min (orders-sweep). */
async function sweepIntents({ db = getFirestore(), now = new Date() } = {}) {
  const before = new Date(now.getTime() - 30 * 60000).toISOString();
  const snap = await db.collection(INTENTS).where('status', '==', 'started').where('createdAt', '<=', before).limit(200).get();
  let cancelled = 0;
  for (const doc of snap.docs) {
    const r = doc.data();
    try {
      const conn = await connFor(r.venueId, { db });
      await providers.adapter('stripe').release({ conn, paymentId: doc.id });
    } catch (e) { /* already cancelled, or never confirmed */ }
    await doc.ref.update({ status: 'abandoned', updatedAt: now.toISOString() });
    cancelled += 1;
  }
  return { payIntentsAbandoned: cancelled };
}

async function holdForOrder({ venue, payment, lines, tip, client, orderRef, customerName, requester = null, pickup = null, note = null }, { db = getFirestore() } = {}) {
  const amount = rules.totals(lines, { taxRateBps: payment.taxRateBps, tip: payment.tips ? tip : null });
  const conn = await connFor(venue.venueId, { db });
  if (conn.provider !== payment.provider) throw new ServiceError(409, 'pos_changed', 'This store changed how it takes payments. Reload and try again.');
  const a = providers.adapter(conn.provider);
  // Stripe: the intent the customer confirmed must be the one made for this order
  if (conn.provider === 'stripe') await claimIntent({ paymentIntentId: client && client.paymentIntentId, venueId: venue.venueId, requester, amount, orderRef }, { db });
  // Square also gets the order itself (its register shows it once paid)
  const order = conn.provider === 'square' ? { lines, taxRateBps: payment.taxRateBps, pickup, note } : null;
  const held = await a.hold({ conn, amount, client, orderRef, customerName, order });
  return {
    payment: {
      provider: conn.provider, paymentId: held.paymentId, status: 'held', captureOn: payment.captureOn,
      // The provider's own total when it priced the order (Square rounds tax its way)
      amount: held.amount || amount, heldAt: new Date().toISOString(),
      ...(held.squareOrderId ? { squareOrderId: held.squareOrderId } : {})
    },
    card: held.card
  };
}

/**
 * Daily: every connected store whose token needs it is refreshed (Square's
 * last 30 days and Square asks for at least weekly refreshes; a store that
 * nobody ordered from for a month would otherwise drop off). A store whose
 * refresh fails is marked so its owner reconnects; ordering falls back to
 * the counter for it. Returns counts.
 */
async function refreshTokens({ db = getFirestore(), now = Date.now() } = {}) {
  const snap = await db.collection(connections.COLLECTION).where('status', '==', 'connected').get();
  let refreshed = 0; let failed = 0; let fine = 0;
  for (const doc of snap.docs) {
    const c = doc.data();
    let a;
    try { a = providers.adapter(c.provider); } catch (e) { continue; }
    if (typeof a.needsRefresh !== 'function' || !a.needsRefresh(c, now)) { fine += 1; continue; }
    try {
      await connFor(doc.id, { db, now });
      refreshed += 1;
    } catch (e) {
      failed += 1;
      await connections.update(doc.id, { status: 'needs_reconnect', lastError: String(e.message || e).slice(0, 200) }, { db });
      await db.collection('stickerVenues').doc(doc.id).update({ 'ordering.payment.mode': 'counter', 'ordering.payment.client': null }).catch(() => {});
      console.error(`Payment connection for ${doc.id} needs reconnecting:`, e.message);
      await require('./paymentAlerts').notify('needs_reconnect', { venueId: doc.id, provider: c.provider, merchantName: c.merchantName || null, reason: String(e.message || e).slice(0, 200) }, { db });
    }
  }
  return { refreshed, failed, fine };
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
  if (!p) return null;
  const step = rules.moneyStep(action, { captureOn: p.captureOn, status: p.status });
  if (!step) {
    await syncProviderOrder(order.venueId, p, action, { db });
    return p;
  }
  const ref = db.collection('orders').doc(String(orderId));
  try {
    const conn = await connFor(order.venueId, { db });
    const a = providers.adapter(conn.provider);
    if (step === 'capture') await a.capture({ conn, paymentId: p.paymentId });
    else if (step === 'refund') await a.refund({ conn, paymentId: p.paymentId, amountCents: p.amount.total, orderRef: orderId });
    else await a.release({ conn, paymentId: p.paymentId });
    const done = { capture: ['charged', 'chargedAt'], refund: ['refunded', 'refundedAt'], void: ['released', 'releasedAt'] }[step];
    const next = { ...p, status: done[0], [done[1]]: now.toISOString() };
    await ref.update({ payment: next, updatedAt: now.toISOString() });
    await syncProviderOrder(order.venueId, next, action, { db });
    return next;
  } catch (e) {
    console.error(`Order ${orderId}: ${step} failed:`, e.code || '', e.message);
    const next = { ...p, status: { capture: 'charge_failed', refund: 'refund_failed', void: 'release_failed' }[step], lastError: String(e.message || e).slice(0, 200), failedAt: now.toISOString() };
    await ref.update({ payment: next, updatedAt: now.toISOString() }).catch(() => {});
    if ((step === 'capture' || step === 'refund') && notifyTeam) notifyTeam(orderId, order, next);
    await syncProviderOrder(order.venueId, next, action, { db });
    return next;
  }
}

/**
 * The provider's own copy of the order follows FavCircles (Square: reserved
 * on accept, prepared when ready, completed at pickup, cancelled when it's
 * declined, cancelled or expired). Best effort: never throws, never blocks.
 */
async function syncProviderOrder(venueId, p, action, { db = getFirestore() } = {}) {
  if (!p || !p.squareOrderId) return;
  try {
    const conn = await connFor(venueId, { db });
    const a = providers.adapter(conn.provider);
    if (typeof a.syncOrder === 'function') await a.syncOrder({ conn, squareOrderId: p.squareOrderId, action, moneyStatus: p.status });
  } catch (e) {
    console.warn(`Square order ${p.squareOrderId} not updated for ${action}:`, e.message);
  }
}

/** The payment as the customer and the team see it. Pure. */
const paymentView = (p) => (p ? {
  provider: p.provider, status: p.status, captureOn: p.captureOn,
  subtotal: p.amount.subtotal, tax: p.amount.tax, tip: p.amount.tip, total: p.amount.total, currency: p.amount.currency || 'usd'
} : null);

module.exports = { INTENTS, paymentFor: rules.paymentFor, connFor, prepareIntent, claimIntent, sweepIntents, refreshTokens, holdForOrder, releaseQuietly, settle, paymentView };
