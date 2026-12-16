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
  if (typeof a.needsRefresh !== 'function' || !a.needsRefresh(conn, now)) return conn;
  if (!(a.CAPABILITIES && a.CAPABILITIES.singleUseRefresh)) {
    const fresh = await a.refresh(conn);
    await connections.update(venueId, fresh, { db });
    return { ...conn, ...fresh };
  }
  return refreshUnderLease(venueId, conn, a, { db });
}

/**
 * Clover's refresh token works once: two requests refreshing together would
 * leave the store with a dead token. One takes a short lease and refreshes;
 * the others wait for its new token.
 */
async function refreshUnderLease(venueId, conn, a, { db }) {
  const ref = db.collection(connections.COLLECTION).doc(String(venueId));
  const leaseMs = 20000;
  const got = await db.runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    const d = doc.exists ? doc.data() : {};
    if (d.refreshLeaseUntil && Date.parse(d.refreshLeaseUntil) > Date.now()) return false;
    tx.update(ref, { refreshLeaseUntil: new Date(Date.now() + leaseMs).toISOString() });
    return true;
  });
  if (got) {
    try {
      const latest = await connections.credentials(venueId, { db });
      const fresh = await a.refresh(latest);
      await connections.update(venueId, { ...fresh, refreshLeaseUntil: null }, { db });
      return { ...latest, ...fresh };
    } catch (e) {
      await connections.update(venueId, { refreshLeaseUntil: null }, { db }).catch(() => {});
      throw e;
    }
  }
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 500));
    const c = await connections.credentials(venueId, { db });
    if (!a.needsRefresh(c, Date.now())) return c;
  }
  throw new ServiceError(503, 'pos_busy', 'The store’s payment system is reconnecting. Try again in a moment.');
}

/**
 * Placing the order: price it, hold the card on the store's account.
 * Returns what the order doc keeps: { payment, card }. `client` is what the
 * card form produced (Square: { sourceId, verificationToken }).
 */
const INTENTS = 'posPaymentIntents';
const GUARD = 'posPaymentGuard';
const LIMITS = {
  // Payments a store can START in an hour (each a Stripe intent or a Square
  // authorization on the store's own account): far above a busy lunch rush
  startsPerStoreHour: Number(process.env.POS_STARTS_PER_STORE_HOUR) || 120,
  // Declined cards at one store in an hour before its online payments pause
  declinesPerStoreHour: Number(process.env.POS_DECLINES_PER_STORE_HOUR) || 15,
  // Failed tries on one Stripe intent before it's cancelled
  failuresPerIntent: 3
};

/** One store's count for this hour; returns the new value (transactional). */
async function bump(db, venueId, field, now = new Date()) {
  const ref = db.collection(GUARD).doc(`${venueId}_${now.toISOString().slice(0, 13)}`);
  return db.runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    const n = ((doc.exists && doc.data()[field]) || 0) + 1;
    tx.set(ref, { venueId, [field]: n, updatedAt: now.toISOString(), expiresAt: new Date(now.getTime() + 2 * 86400000) }, { merge: true });
    return n;
  });
}

/** A store taking more payment starts this hour than any real rush is refused (card testing). */
async function guardStart(venueId, { db = getFirestore(), now = new Date() } = {}) {
  const n = await bump(db, venueId, 'starts', now);
  if (n > LIMITS.startsPerStoreHour) {
    throw new ServiceError(429, 'pay_busy', 'This store is getting a lot of payment tries right now. Call the store to order.');
  }
}

/**
 * A declined card at a store. A burst in one hour looks like someone testing
 * stolen cards on the store's account: its online payments pause (back to
 * the counter), and Wes and the store's owner hear about it.
 */
async function recordDecline(venue, provider, { db = getFirestore(), now = new Date() } = {}) {
  const n = await bump(db, venue.venueId, 'declines', now);
  if (n < LIMITS.declinesPerStoreHour) return n;
  // A pause that lifts by itself (30 min): nobody has to remember to turn it
  // back on, and a later burst pauses it again
  const ref = db.collection('stickerVenues').doc(venue.venueId);
  const paused = await db.runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    const p = doc.exists && doc.data().ordering && doc.data().ordering.payment;
    if (!p || (p.pausedUntil && Date.parse(p.pausedUntil) > now.getTime())) return false;
    tx.update(ref, { 'ordering.payment.pausedUntil': new Date(now.getTime() + 30 * 60000).toISOString(), 'ordering.payment.pausedReason': 'declines' });
    return true;
  }).catch(() => false);
  if (paused) {
    require('./paymentAlerts').notify('paused', { venueId: venue.venueId, provider, reason: `${n} declined cards in an hour (possible card testing). Online payment is paused for 30 minutes, then comes back on by itself.` }, { db }).catch(() => {});
  }
  return n;
}

/** Open orders at this store with money held or charged on its account (disconnect / reconnect checks). */
async function openPayments(venueId, { db = getFirestore() } = {}) {
  const snap = await db.collection('orders').where('venueId', '==', venueId).where('status', 'in', ['placed', 'accepted', 'ready']).get();
  return snap.docs.filter((d) => {
    const p = d.data().payment;
    return p && (p.status === 'held' || p.status === 'charged' || rules.IN_FLIGHT.has(p.status));
  }).length;
}

/**
 * Stripe: before the customer confirms their card, a held-payment intent on
 * the store's account for exactly this order (priced here from the menu,
 * the store's tax, the tip). Recorded so it goes with one order, from the
 * same customer, at the same total. Square needs no step like this (its
 * card form makes a token the order is paid with).
 */
async function prepareIntent({ venue, payment, lines, tip, requester }, { db = getFirestore(), now = new Date() } = {}) {
  if (payment.provider !== 'stripe') throw new ServiceError(409, 'not_needed', 'This store doesn’t need that step.');
  const amount = rules.totals(lines, { taxRateBps: payment.taxRateBps, tip: payment.tips ? tip : null, shippingCents: payment.shippingCents || 0 });
  const budget = await require('../dailyBudget').consume('posPayIntent', String(requester).replace(/[^A-Za-z0-9_:-]/g, '_'), 1, { now });
  if (!budget.allowed) throw new ServiceError(429, 'pay_limit', 'That’s a lot of payment tries for one day. Call the store to order.');
  await guardStart(venue.venueId, { db, now });
  const conn = await connFor(venue.venueId, { db });
  const prepared = await providers.adapter('stripe').prepare({ conn, amount, venueId: venue.venueId, requester, description: `FavCircles ${payment.fulfilment ? '' : 'pickup '}order at ${venue.name || venue.venueName || 'the store'}` });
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

async function holdForOrder({ venue, payment, lines, tip, client, orderRef, customerName, requester = null, pickup = null, note = null, customerIp = null }, { db = getFirestore() } = {}) {
  const amount = rules.totals(lines, { taxRateBps: payment.taxRateBps, tip: payment.tips ? tip : null, shippingCents: payment.shippingCents || 0 });
  const conn = await connFor(venue.venueId, { db });
  if (conn.provider !== payment.provider) throw new ServiceError(409, 'pos_changed', 'This store changed how it takes payments. Reload and try again.');
  const a = providers.adapter(conn.provider);
  // Stripe: the intent the customer confirmed must be the one made for this order
  if (conn.provider === 'stripe') await claimIntent({ paymentIntentId: client && client.paymentIntentId, venueId: venue.venueId, requester, amount, orderRef }, { db });
  if (conn.provider === 'square') await guardStart(venue.venueId, { db });
  // Square also gets the order itself (its register shows it once paid)
  const order = conn.provider === 'square' ? { lines, taxRateBps: payment.taxRateBps, pickup, note } : null;
  let held;
  try {
    held = await a.hold({ conn, amount, client, orderRef, customerName, order, customerIp });
  } catch (e) {
    // Stripe: an intent claimed for this order that didn't hold is cancelled,
    // so a card authorized anyway isn't left held for days (review #8)
    if (conn.provider === 'stripe' && client && client.paymentIntentId) {
      await a.release({ conn, paymentId: client.paymentIntentId }).catch(() => {});
      await db.collection(INTENTS).doc(String(client.paymentIntentId)).update({ status: 'failed', failedAt: new Date().toISOString() }).catch(() => {});
    }
    // Only a card the bank declined counts toward a pause: a made-up token or
    // a network error must not let anyone switch a store's payments off
    if (e && e.code === 'card_declined') await recordDecline(venue, conn.provider, { db }).catch(() => {});
    throw e;
  }
  return {
    payment: {
      provider: conn.provider, paymentId: held.paymentId, status: 'held', captureOn: payment.captureOn,
      // The account that holds the money: later steps refuse any other (review #5)
      merchantId: conn.merchantId || null, locationId: conn.locationId || null,
      // The provider's own total when it priced the order (Square rounds tax its way)
      amount: held.amount || amount, heldAt: new Date().toISOString(),
      ...(held.squareOrderId ? { squareOrderId: held.squareOrderId } : {}),
      ...(held.cloverOrderId ? { cloverOrderId: held.cloverOrderId } : {})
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
      if (c.refreshFailures) await connections.update(doc.id, { refreshFailures: 0 }, { db });
      refreshed += 1;
    } catch (e) {
      failed += 1;
      // One bad day isn't a lost connection: only the third failure in a row
      // takes the store back to the counter (the token still has a week left)
      const failures = (c.refreshFailures || 0) + 1;
      if (failures < 3) {
        await connections.update(doc.id, { refreshFailures: failures, lastError: String(e.message || e).slice(0, 200) }, { db });
        continue;
      }
      await connections.update(doc.id, { status: 'needs_reconnect', refreshFailures: failures, lastError: String(e.message || e).slice(0, 200) }, { db });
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
  // Only a step the order's own transaction marked runs here (rules.beginMoneyStep)
  if (!rules.IN_FLIGHT.has(p.status)) {
    await syncProviderOrder(order.venueId, p, action, { db });
    return p;
  }
  const step = p.pendingStep;
  const marker = p.status;
  const ref = db.collection('orders').doc(String(orderId));
  let outcome = null;
  let error = null;
  let conn = null;
  try {
    conn = await connFor(order.venueId, { db });
    // Never move money on an account other than the one that holds it
    if (p.merchantId && conn.merchantId && p.merchantId !== conn.merchantId) {
      throw new ServiceError(409, 'pos_account_changed', 'This store’s payment account changed since the order was paid.');
    }
    const a = providers.adapter(conn.provider);
    if (step === 'capture') await a.capture({ conn, paymentId: p.paymentId });
    else if (step === 'refund') await a.refund({ conn, paymentId: p.paymentId, amountCents: p.amount.total, orderRef: orderId });
    else await a.release({ conn, paymentId: p.paymentId });
    outcome = rules.DONE[step];
  } catch (e) {
    error = e;
    // A timeout can hide a step that went through: ask the provider first.
    // If it can't be asked either, leave the step marked: the sweep finishes
    // it from the provider's own state later, rather than telling the store
    // to collect a payment that may already have gone through
    let unknown = false;
    if (e.code !== 'pos_account_changed' && conn) {
      try {
        const a = providers.adapter(conn.provider);
        const state = typeof a.paymentState === 'function' ? await a.paymentState({ conn, paymentId: p.paymentId }) : null;
        if (state === rules.DONE[step]) { outcome = state; error = null; }
      } catch (ignored) { unknown = true; }
    } else if (!conn) unknown = true;
    if (unknown && error) {
      console.error(`Order ${orderId}: ${step} unsure (${e.message}); left for the sweep`);
      return p;
    }
    if (error) {
      console.error(`Order ${orderId}: ${step} failed:`, e.code || '', e.message);
      // A charge that failed: let the hold go so the card isn't tied up for days
      // (never on an account other than the one that holds it)
      if (step === 'capture' && conn && e.code !== 'pos_account_changed') await providers.adapter(conn.provider).release({ conn, paymentId: p.paymentId }).catch(() => {});
      outcome = rules.FAILED[step];
    }
  }
  const at = { charged: 'chargedAt', refunded: 'refundedAt', released: 'releasedAt' }[outcome] || 'failedAt';
  const { pendingStep, pendingAction, pendingSince, ...rest } = p;
  const next = { ...rest, status: outcome, [at]: now.toISOString(), ...(error ? { lastError: String(error.message || error).slice(0, 200) } : {}) };
  // Written only if the marker is still ours: a later step never gets overwritten
  const written = await db.runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    const cur = doc.exists && doc.data().payment;
    if (!cur || cur.status !== marker || cur.paymentId !== p.paymentId) return cur || next;
    tx.update(ref, { payment: next, updatedAt: now.toISOString() });
    return next;
  }).catch((e) => { console.error(`Order ${orderId}: payment record not saved:`, e.message); return next; });
  if (error && (step === 'capture' || step === 'refund') && notifyTeam) notifyTeam(orderId, order, written);
  await syncProviderOrder(order.venueId, written, action, { db });
  return written;
}

/**
 * Payments left "on their way" (a server restart mid-call) are finished from
 * the provider's own state by the sweep. Steps are idempotent at Square and
 * Stripe, so running one again is safe.
 */
async function reconcileStuck({ db = getFirestore(), now = new Date() } = {}) {
  const snap = await db.collection('orders').where('payment.status', 'in', [...rules.IN_FLIGHT]).limit(50).get();
  let reconciled = 0;
  for (const doc of snap.docs) {
    const o = doc.data();
    if (now.getTime() - Date.parse(o.payment.pendingSince || 0) < 5 * 60000) continue;
    await settle(doc.id, o, o.payment.pendingAction, { db, now });
    reconciled += 1;
  }
  return { paymentsReconciled: reconciled };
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

module.exports = { INTENTS, paymentFor: rules.paymentFor, connFor, prepareIntent, claimIntent, sweepIntents, refreshTokens, reconcileStuck, recordDecline, openPayments, holdForOrder, releaseQuietly, settle, paymentView };
