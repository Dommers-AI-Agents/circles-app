// backend/services/businessBilling.js — FavCircles Business by card (Stripe
// Checkout on Stripe's own page, so no card form of ours). Rules in
// businessBillingRules.js. Never linked from inside the iPhone app: there
// Business stays an App Store subscription.
//
// The Stripe customer here is the account's BUSINESS customer
// (users.stripeBusinessCustomerId), separate from any Fridge Mail customer,
// so each feature's webhook handler only ever sees its own subscriptions.
const { getFirestore } = require('../config/firebase');
const { ServiceError } = require('../utils/serviceError');
const { COLLECTIONS } = require('../models/FirestoreModels');
const { STICKER_COLLECTIONS } = require('../models/StickerModels');
const { nowIso } = require('../utils/ids');
const rules = require('./businessBillingRules');
const storeState = require('./onlineStore/storeState');

const API_BASE = () => process.env.PUBLIC_API_BASE || 'https://api.favcircles.com';
const off = () => new ServiceError(503, 'card_billing_off', 'Paying for FavCircles Business by card isn’t available yet. You can subscribe in the FavCircles iPhone app, or email wesley@favcircles.com.');

const users = (db) => db.collection(COLLECTIONS.USERS);
const invalidate = (uid) => { try { require('../middleware/firebaseAuth').invalidateUserCache(uid); } catch (e) { /* cache is best-effort */ } };

/** Where the account's Business stands, for the owner. */
function view(user) {
  const on = rules.running(user);
  return {
    subscribed: on,
    source: user && user.ownerSubscriptionStatus ? rules.sourceOf(user) : null,
    status: (user && user.ownerSubscriptionStatus) || null,
    renewsOrEndsAt: (user && user.ownerSubscriptionExpiryDate) || null,
    endsAtPeriodEnd: !!(user && user.ownerSubscriptionCancelAtPeriodEnd),
    paid: storeState.paidBusiness(user),
    priceCents: rules.PRICE_CENTS
  };
}

/**
 * A link to Stripe's page where the owner pays for Business. `venue` is the
 * store it is for (the caller has checked they own it). Charged today, then
 * monthly: the free preview is the trial (Wes, 2026-12-16).
 */
async function checkoutLink(user, venue, deps = {}) {
  if (!rules.enabled()) throw off();
  const db = deps.db || getFirestore();
  const stripe = deps.stripe || require('./stripeClient');
  const uid = user.uid || user.id;
  const fresh = (await users(db).doc(uid).get()).data() || {};
  const may = rules.canStartCard(fresh);
  if (!may.ok) throw new ServiceError(409, may.code, may.message);
  const venueId = venue.venueId || venue.id;
  if (String(venue.ownerUserId || '') !== String(uid)) throw new ServiceError(403, 'not_owner', 'Only the store’s owner can start FavCircles Business for it.');
  if (storeState.isOnlineStore(venue) && venue.onlineStore.status !== storeState.STATUS.APPROVED) {
    throw new ServiceError(409, 'not_approved', 'Your store is still waiting for FavCircles to approve it. You can start FavCircles Business as soon as it’s approved; building the site and catalog is free until then.');
  }
  const price = await stripe.priceByLookupKey(rules.LOOKUP_KEY);
  if (!price) throw new ServiceError(503, 'no_price', 'Paying by card isn’t set up yet. Email wesley@favcircles.com and we’ll get you started.');
  const customer = await stripe.ensureCustomer({ existingId: fresh.stripeBusinessCustomerId || null, userId: uid, email: fresh.email || user.email, name: venue.venueName || fresh.displayName || null });
  if (customer.id !== fresh.stripeBusinessCustomerId) await users(db).doc(uid).update({ stripeBusinessCustomerId: customer.id });
  const meta = { kind: rules.KIND, userId: String(uid), venueId: String(venueId) };
  const session = await stripe.createSubscriptionCheckout({
    customerId: customer.id, priceId: price.id, metadata: meta,
    successUrl: `${API_BASE()}/api/billing/business/done?session_id={CHECKOUT_SESSION_ID}`,
    cancelUrl: `${API_BASE()}/api/billing/business/done?cancelled=1`
  });
  return { url: session.url, priceCents: price.unit_amount || rules.PRICE_CENTS, store: venue.venueName || null,
    note: 'Opens Stripe’s secure page. $49.99 is charged today and then every month until you cancel. You can cancel anytime.' };
}

/**
 * Write a Stripe subscription onto its account. Skipped (and said so) when an
 * App Store subscription is the one running. Binds the store it was bought
 * for when that is a physical store; an online store rides the account.
 */
async function mirror(sub, deps = {}) {
  const db = deps.db || getFirestore();
  const now = deps.now || new Date();
  const uid = sub.metadata && sub.metadata.userId;
  if (!rules.isBusinessSubscription(sub) || !uid) return { ignored: true };
  // A first payment that never went through: nothing started, so nothing changes
  // (writing 'expired' would turn a never-paid preview store into a lapsed one)
  if (sub.status === 'incomplete' || sub.status === 'incomplete_expired') return { ignored: true, reason: 'never_started' };
  const ref = users(db).doc(String(uid));
  const doc = await ref.get();
  if (!doc.exists) return { ignored: true, reason: 'no_user' };
  const user = doc.data();
  if (!rules.mayWrite(user, rules.SOURCE.STRIPE, { now })) {
    console.warn(`💳 Business card subscription ${sub.id} for ${uid} not applied: an App Store subscription is running`);
    return { ignored: true, reason: 'apple_running' };
  }
  // A different, older card subscription must not overwrite the current one
  if (user.ownerStripeSubscriptionId && user.ownerStripeSubscriptionId !== sub.id && rules.running(user, { now }) && sub.status !== 'active' && sub.status !== 'trialing') {
    return { ignored: true, reason: 'not_current' };
  }
  const patch = { ...rules.fieldsFrom(sub, { now }), lastOwnerStripeSync: nowIso() };
  const venueId = sub.metadata.venueId || null;
  if (venueId && !user.ownerSubscriptionVenueId) {
    const venue = await db.collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(String(venueId)).get().catch(() => null);
    if (venue && venue.exists && venue.data().isVirtual !== true && String(venue.data().ownerUserId) === String(uid)) patch.ownerSubscriptionVenueId = String(venueId);
  }
  await ref.update(patch);
  invalidate(String(uid));
  return { handled: true, userId: String(uid), status: patch.ownerSubscriptionStatus, started: !rules.running(user, { now }) && patch.ownerSubscriptionStatus === 'active' };
}

/** An invoice with money on it was paid: the account has really paid (storeState.paidBusiness). */
async function recordPaid(uid, invoice, deps = {}) {
  const db = deps.db || getFirestore();
  if (!(invoice && invoice.amount_paid > 0)) return false;
  const ref = users(db).doc(String(uid));
  const doc = await ref.get();
  if (!doc.exists || doc.data().ownerFirstPaidAt) return false;
  await ref.update({ ownerFirstPaidAt: nowIso() });
  invalidate(String(uid));
  return true;
}

/** Coming back from Stripe's page: read the session and switch Business on without waiting for the webhook. */
async function finishCheckout(sessionId, deps = {}) {
  const stripe = deps.stripe || require('./stripeClient');
  const session = await stripe.getCheckoutSession(String(sessionId || ''));
  if (!session || session.mode !== 'subscription' || !(session.metadata && session.metadata.kind === rules.KIND)) {
    throw new ServiceError(404, 'not_found', 'That payment wasn’t found.');
  }
  if (session.status !== 'complete' || !session.subscription) return { complete: false };
  const sub = typeof session.subscription === 'string' ? await stripe.getSubscription(session.subscription) : session.subscription;
  const result = await mirror(sub, deps);
  if (result.handled && session.payment_status === 'paid' && (session.amount_total || 0) > 0) await recordPaid(result.userId, { amount_paid: session.amount_total }, deps);
  if (result.handled && result.started) await announce(result.userId, deps);
  return { complete: true, applied: !!result.handled, reason: result.reason || null };
}

async function announce(uid, deps = {}) {
  try {
    const db = deps.db || getFirestore();
    const u = ((await users(db).doc(String(uid)).get()).data()) || {};
    const { alertAdmin } = deps.adminAlerts || require('./adminAlerts');
    await alertAdmin({ key: `business_card_${uid}_${Date.now()}`, minIntervalMs: 0, title: `Business by card: ${u.displayName || u.email || uid}`, body: `${u.displayName || '(no name)'} <${u.email || 'no email'}> started FavCircles Business by card ($49.99 a month).` });
  } catch (e) { console.warn('Business signup alert failed:', e.message); }
}

/** Whether a webhook object is one of ours (so the router sends it here, not to Fridge Mail). */
async function owns(obj, deps = {}) {
  if (!obj) return false;
  if (obj.object === 'checkout.session') return !!(obj.metadata && obj.metadata.kind === rules.KIND);
  if (obj.object === 'subscription') return rules.isBusinessSubscription(obj);
  if (obj.object === 'invoice') {
    const kind = rules.invoiceKind(obj);
    if (kind) return kind === rules.KIND;
    if (!obj.customer) return false;
    const db = deps.db || getFirestore();
    const snap = await users(db).where('stripeBusinessCustomerId', '==', obj.customer).limit(1).get();
    return !snap.empty;
  }
  return false;
}

/** Stripe's view of the truth, for events the router attributed to Business. */
async function handleStripeEvent(event, deps = {}) {
  const stripe = deps.stripe || require('./stripeClient');
  const obj = event && event.data && event.data.object;
  if (!obj) return { ignored: true };
  switch (event.type) {
    case 'checkout.session.completed':
      return { handled: event.type, ...(await finishCheckout(obj.id, deps)) };
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted': {
      const result = await mirror(obj, deps);
      return { handled: event.type, ...result };
    }
    case 'invoice.paid':
    case 'invoice.payment_failed': {
      const subId = rules.invoiceSubscriptionId(obj);
      if (!subId) return { ignored: true };
      const sub = await stripe.getSubscription(subId);
      const result = await mirror(sub, deps);
      if (result.handled && event.type === 'invoice.paid') await recordPaid(result.userId, obj, deps);
      // The owner closed the page before coming back: the paid invoice is what switches Business on, so say so here too
      if (result.handled && result.started && event.type === 'invoice.paid') await announce(result.userId, deps);
      if (result.handled && event.type === 'invoice.payment_failed') {
        await notifyFailed(result.userId, deps);
      }
      return { handled: event.type, ...result };
    }
    default:
      return { ignored: true };
  }
}

async function notifyFailed(uid, deps = {}) {
  try {
    const db = deps.db || getFirestore();
    const u = ((await users(db).doc(String(uid)).get()).data()) || {};
    if (!u.email) return;
    const send = deps.sendEmail || ((m) => require('./emailService').sendEmail(m));
    const text = ['Your card for FavCircles Business didn’t go through.', '', `We’ll try again over the next few days. Your store stays on for ${rules.PAST_DUE_GRACE_DAYS} days; after that it pauses until the payment works. Nothing is deleted.`, '', 'To use a different card, ask your AI assistant for your FavCircles billing link, or reply to this email.', '', 'Wesley, FavCircles'].join('\n');
    await send({ to: u.email, subject: 'Your FavCircles Business payment didn’t go through', text, html: `<div style="font:15px/1.6 -apple-system,Helvetica,Arial,sans-serif;white-space:pre-wrap">${require('../utils/text').escapeHtml(text)}</div>` });
  } catch (e) { console.warn('Business payment-failed email failed:', e.message); }
}

const cardSub = async (db, uid) => {
  const u = ((await users(db).doc(String(uid)).get()).data()) || {};
  if (rules.sourceOf(u) !== rules.SOURCE.STRIPE || !u.ownerStripeSubscriptionId) {
    throw new ServiceError(409, 'not_card_subscription', u.ownerSubscriptionStatus
      ? 'This account’s FavCircles Business is an App Store subscription. Manage it in your iPhone’s Settings → your name → Subscriptions.'
      : 'This account isn’t on FavCircles Business.');
  }
  return u;
};

/** Stop at the end of the paid month (nothing is deleted; the site pauses). */
async function cancel(user, deps = {}) {
  const db = deps.db || getFirestore();
  const stripe = deps.stripe || require('./stripeClient');
  const uid = user.uid || user.id;
  const u = await cardSub(db, uid);
  const sub = await stripe.cancelSubscriptionAtPeriodEnd(u.ownerStripeSubscriptionId);
  await mirror(sub, deps);
  return view(((await users(db).doc(String(uid)).get()).data()) || {});
}

/** Undo a cancel before the month runs out. */
async function resume(user, deps = {}) {
  const db = deps.db || getFirestore();
  const stripe = deps.stripe || require('./stripeClient');
  const uid = user.uid || user.id;
  const u = await cardSub(db, uid);
  const sub = await stripe.resumeSubscription(u.ownerStripeSubscriptionId);
  await mirror(sub, deps);
  return view(((await users(db).doc(String(uid)).get()).data()) || {});
}

/** Stripe's own page to change the card or see invoices. */
async function portalLink(user, deps = {}) {
  const db = deps.db || getFirestore();
  const stripe = deps.stripe || require('./stripeClient');
  const u = ((await users(db).doc(String(user.uid || user.id)).get()).data()) || {};
  if (!u.stripeBusinessCustomerId) throw new ServiceError(409, 'not_card_subscription', 'This account has no card on file for FavCircles Business.');
  const session = await stripe.createBillingPortal({ customerId: u.stripeBusinessCustomerId, returnUrl: 'https://favcircles.com/store-owners.html' });
  return { url: session.url };
}

module.exports = { view, checkoutLink, mirror, recordPaid, finishCheckout, owns, handleStripeEvent, cancel, resume, portalLink };
