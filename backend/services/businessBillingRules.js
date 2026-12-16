// backend/services/businessBillingRules.js — FavCircles Business paid by card
// on the web, next to the App Store subscription (Wes, 2026-12-16: an owner
// working from their AI assistant on a laptop or Android has no iPhone to buy
// it on). Pure rules; services/businessBilling.js talks to Stripe.
//
// One account has ONE Business subscription, from one place. `ownerSubscriptionSource`
// on the user says which ('apple' | 'stripe'; missing = apple, as before).
// The side that isn't the source never overwrites a subscription that is
// still running, so an old App Store receipt can't switch off a store that
// pays by card, and the other way round.

const KIND = 'business';
const LOOKUP_KEY = 'favcircles_business_monthly';
const PRICE_CENTS = 4999;
const SOURCE = { APPLE: 'apple', STRIPE: 'stripe' };
const RUNNING = ['active', 'trial', 'grace_period'];
// A failed renewal keeps the store on for a few days while Stripe retries the card
const PAST_DUE_GRACE_DAYS = 7;
const DAY = 24 * 60 * 60 * 1000;

const enabled = (env = process.env) => env.BUSINESS_CARD_BILLING === '1';

/** The account's subscription is running right now (either source). */
function running(user, { now = new Date() } = {}) {
  if (!user || !RUNNING.includes(user.ownerSubscriptionStatus)) return false;
  const expiry = user.ownerSubscriptionExpiryDate ? new Date(user.ownerSubscriptionExpiryDate) : null;
  return !expiry || expiry > now;
}

const sourceOf = (user) => (user && user.ownerSubscriptionSource === SOURCE.STRIPE ? SOURCE.STRIPE : SOURCE.APPLE);

/**
 * May `writer` ('apple' | 'stripe') write this account's subscription fields?
 * Yes when it is already the source, or when nothing is running (the account
 * is free to start again from either place).
 */
function mayWrite(user, writer, { now = new Date() } = {}) {
  if (!user) return true;
  if (sourceOf(user) === writer) return true;
  // No subscription ever recorded: whoever comes first
  if (!user.ownerSubscriptionStatus) return true;
  return !running(user, { now });
}

/**
 * Whether this account may start paying by card, and why not:
 * { ok } | { ok: false, code, message }.
 */
function canStartCard(user, { now = new Date() } = {}) {
  if (running(user, { now })) {
    return sourceOf(user) === SOURCE.STRIPE
      ? { ok: false, code: 'already_subscribed', message: 'This account is already on FavCircles Business.' }
      : { ok: false, code: 'subscribed_in_app', message: 'This account is already on FavCircles Business through the App Store. Manage it in your iPhone’s Settings → your name → Subscriptions.' };
  }
  return { ok: true };
}

const iso = (seconds) => (seconds ? new Date(seconds * 1000).toISOString() : null);

/**
 * A Stripe subscription as the account's owner fields. Pure.
 * active → active · trialing → trial · past_due → grace_period (for a week
 * past the period) · anything ended → expired.
 */
function fieldsFrom(sub, { now = new Date() } = {}) {
  const item = sub.items && sub.items.data && sub.items.data[0];
  const periodEnd = sub.current_period_end || (item && item.current_period_end) || null;
  const endIso = iso(periodEnd);
  let status;
  let expiry = endIso;
  switch (sub.status) {
    case 'active': status = 'active'; break;
    case 'trialing': status = 'trial'; break;
    case 'past_due': {
      const until = periodEnd ? new Date(periodEnd * 1000 + PAST_DUE_GRACE_DAYS * DAY) : new Date(now.getTime() + PAST_DUE_GRACE_DAYS * DAY);
      status = until > now ? 'grace_period' : 'expired';
      expiry = until.toISOString();
      break;
    }
    default: status = 'expired'; // canceled, unpaid, incomplete, incomplete_expired, paused
  }
  return {
    ownerSubscriptionStatus: status,
    ownerSubscriptionExpiryDate: expiry,
    ownerSubscriptionSource: SOURCE.STRIPE,
    ownerSubscriptionProductId: LOOKUP_KEY,
    ownerStripeSubscriptionId: sub.id,
    ownerSubscriptionCancelAtPeriodEnd: sub.cancel_at_period_end === true
  };
}

/** The subscription's metadata says it is ours ({ kind: 'business' }). */
const isBusinessSubscription = (sub) => !!(sub && sub.metadata && sub.metadata.kind === KIND);

/**
 * `kind` an invoice carries, wherever this Stripe API version puts the
 * subscription's metadata (it has moved between versions).
 */
function invoiceKind(invoice) {
  const places = [
    invoice && invoice.subscription_details && invoice.subscription_details.metadata,
    invoice && invoice.parent && invoice.parent.subscription_details && invoice.parent.subscription_details.metadata,
    invoice && invoice.lines && invoice.lines.data && invoice.lines.data[0] && invoice.lines.data[0].metadata,
    invoice && invoice.metadata
  ];
  for (const m of places) if (m && m.kind) return m.kind;
  return null;
}

/** The subscription id on an invoice, old or new API shape. */
function invoiceSubscriptionId(invoice) {
  const direct = invoice && invoice.subscription;
  if (direct) return typeof direct === 'string' ? direct : direct.id;
  const nested = invoice && invoice.parent && invoice.parent.subscription_details && invoice.parent.subscription_details.subscription;
  return nested ? (typeof nested === 'string' ? nested : nested.id) : null;
}

module.exports = { KIND, LOOKUP_KEY, PRICE_CENTS, SOURCE, PAST_DUE_GRACE_DAYS, enabled, running, sourceOf, mayWrite, canStartCard, fieldsFrom, isBusinessSubscription, invoiceKind, invoiceSubscriptionId };
