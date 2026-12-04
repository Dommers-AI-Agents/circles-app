// backend/services/orders/cardCheckService.js — the I/O behind "require a
// card to order" (rules in cardCheckRules). Three steps:
//   start   — the customer's cart is fine; make a $0 SetupIntent on our
//             Stripe account and hand back its secret (Apple Pay / card form
//             confirms it on the phone or page).
//   consume — placing the order: Stripe says the check passed, it's for this
//             store and this customer, and it's used exactly once.
//   guard   — failed tries (Stripe webhook) cancel a check after 3, and a
//             site-wide burst pauses checks for an hour and alerts Wes:
//             free card checks are what card testers look for.
// One `orderCardChecks/{setupIntentId}` doc per check.
const { getFirestore } = require('../../config/firebase');
const { ServiceError } = require('../../utils/serviceError');
const stripeClient = require('../stripeClient');
const dailyBudget = require('../dailyBudget');
const rules = require('./cardCheckRules');

const CHECKS = 'orderCardChecks';
const GUARD = 'orderCardCheckGuard';      // {hourKey} failure counters + 'pause'

const stripeReady = () => stripeClient.isEnabled() && !!stripeClient.publishableKey();

async function pausedUntil(db, now) {
  const doc = await db.collection(GUARD).doc('pause').get().catch(() => null);
  const until = doc && doc.exists ? doc.data().until : null;
  return until && Date.parse(until) > now.getTime() ? until : null;
}

/**
 * A new check for one order about to be placed. The caller already
 * validated the cart and pickup time. `requester` = rules.requesterOf(...).
 */
async function start({ venueId, requester, channel }, { db = getFirestore(), now = new Date() } = {}) {
  if (!stripeReady()) throw new ServiceError(503, 'card_check_unavailable', 'Card checks aren’t available right now. Try again later.');
  if (await pausedUntil(db, now)) {
    throw new ServiceError(503, 'card_check_paused', 'Card checks are paused for a little while. Call the store to order.');
  }
  const budget = await dailyBudget.consume('orderCardCheck', requester.replace(/[^A-Za-z0-9_:-]/g, '_'), 1, { now });
  if (!budget.allowed) throw new ServiceError(429, 'card_check_limit', 'That’s a lot of card tries for one day. Call the store to order.');
  const si = await stripeClient.createCardCheck({ venueId, requester, channel });
  await db.collection(CHECKS).doc(si.id).set({
    setupIntentId: si.id, venueId, requester, channel, status: 'started', failures: 0,
    createdAt: now.toISOString(), updatedAt: now.toISOString()
  });
  return {
    setupIntentId: si.id,
    clientSecret: si.client_secret,
    publishableKey: stripeClient.publishableKey(),
    applePayMerchantId: process.env.APPLE_PAY_MERCHANT_ID || null
  };
}

/**
 * Placing the order: returns the card to show the store, and marks the
 * check used so it can never go with a second order.
 */
async function consume({ setupIntentId, venueId, requester, orderId }, { db = getFirestore(), now = new Date() } = {}) {
  const id = String(setupIntentId || '');
  if (!/^seti_[A-Za-z0-9]{6,64}$/.test(id)) {
    throw new ServiceError(409, 'card_required', 'This store asks for a card with each order. Add your card, then place the order.');
  }
  const ref = db.collection(CHECKS).doc(id);
  const first = await ref.get();
  const setupIntent = first.exists ? await stripeClient.getCardCheck(id) : null;
  return db.runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    const record = doc.exists ? doc.data() : null;
    rules.assertUsable({ record, setupIntent, venueId, requester, now });
    const card = rules.cardFrom(setupIntent);
    tx.update(ref, { status: 'used', orderId, usedAt: now.toISOString(), updatedAt: now.toISOString(), card: { brand: card.brand, last4: card.last4, wallet: card.wallet } });
    return { ...card, verifiedAt: now.toISOString() };
  });
}

/**
 * Stripe's `setup_intent.setup_failed` for one of our checks. Counts it on
 * the check (3 strikes → canceled) and toward the hour; a burst pauses all
 * checks and tells Wes. Never throws.
 */
async function recordFailure(event, { db = getFirestore(), now = new Date() } = {}) {
  try {
    const si = (event && event.data && event.data.object) || {};
    if (!si.id || !si.metadata || si.metadata.kind !== rules.KIND) return { ignored: true };
    const ref = db.collection(CHECKS).doc(si.id);
    const failures = await db.runTransaction(async (tx) => {
      const doc = await tx.get(ref);
      const n = ((doc.exists && doc.data().failures) || 0) + 1;
      tx.set(ref, { failures: n, lastFailureAt: now.toISOString(), updatedAt: now.toISOString() }, { merge: true });
      return n;
    });
    if (failures >= rules.LIMITS.failuresPerCheck) {
      await stripeClient.cancelSetupIntent(si.id).catch((e) => console.warn('card check cancel failed', e.message));
      await ref.set({ status: 'canceled', canceledReason: 'too_many_failures', updatedAt: now.toISOString() }, { merge: true });
    }
    const hourRef = db.collection(GUARD).doc(rules.hourKey(now));
    const hourCount = await db.runTransaction(async (tx) => {
      const doc = await tx.get(hourRef);
      const n = ((doc.exists && doc.data().failures) || 0) + 1;
      tx.set(hourRef, { failures: n, updatedAt: now.toISOString(), expiresAt: new Date(now.getTime() + 2 * 86400000) }, { merge: true });
      return n;
    });
    if (hourCount >= rules.LIMITS.failuresPerHour) {
      const until = new Date(now.getTime() + rules.LIMITS.pauseMinutes * 60000).toISOString();
      await db.collection(GUARD).doc('pause').set({ until, reason: `${hourCount} failed card checks this hour`, at: now.toISOString() });
      require('../adminAlerts').alertAdmin({
        key: 'order-card-check-burst',
        title: 'Order card checks paused',
        body: `${hourCount} card checks failed in the last hour, which looks like someone testing stolen cards. Card checks are paused until ${until}; orders at stores that require a card wait until then. Check Stripe → Payments → Setup attempts.`
      }).catch(() => {});
    }
    return { failures, hourCount };
  } catch (error) {
    console.error('card check failure tracking failed:', error.message);
    return { error: error.message };
  }
}

/** Checks nobody used within 30 min are canceled at Stripe (orders-sweep). */
async function sweep({ db = getFirestore(), now = new Date() } = {}) {
  const before = new Date(now.getTime() - rules.LIMITS.abandonMinutes * 60000).toISOString();
  const snap = await db.collection(CHECKS).where('status', '==', 'started').where('createdAt', '<=', before).limit(200).get();
  let canceled = 0;
  for (const doc of snap.docs) {
    // A check that passed but went unused is already harmless; cancel only fails
    await stripeClient.cancelSetupIntent(doc.id).catch(() => {});
    await doc.ref.update({ status: 'abandoned', updatedAt: now.toISOString() });
    canceled += 1;
  }
  return { cardChecksAbandoned: canceled };
}

/**
 * Apple Pay / Google Pay on a store's own address (<slug>.favcircles.com)
 * need that host registered with Stripe; the shared hosts are registered
 * once (scripts/register-order-payment-domains.js). Best effort.
 */
async function registerStoreDomain(venue) {
  if (!stripeReady() || !venue || !venue.slug) return null;
  const { SITE_DOMAIN } = require('../venueSlugService');
  const domain = `${venue.slug}.${SITE_DOMAIN}`;
  try {
    const d = await stripeClient.registerPaymentMethodDomain(domain);
    return d && d.id;
  } catch (e) {
    console.warn(`Apple Pay domain ${domain} not registered:`, e.message);
    return null;
  }
}

module.exports = { CHECKS, GUARD, stripeReady, start, consume, recordFailure, sweep, registerStoreDomain, pausedUntil };
