// backend/services/orders/cardCheckRules.js — "require a card to order"
// (Wes, 2026-12-04). Before an order reaches a store that asks for it, the
// customer adds a card (Apple Pay or typed) and Stripe checks it for $0 on
// OUR Stripe account. Nothing is charged: they still pay at the counter on
// the store's own register. The store sees the name and "Visa ••4242" to
// match at pickup. Phase 2 (charging through the store's Square / Stripe /
// Clover / Toast) is separate. Pure rules; cardCheckService does the I/O.
const { ServiceError } = require('../../utils/serviceError');

const KIND = 'order_card_check';
const LIMITS = {
  // A check is used within minutes of being made; an old one is refused
  usableMinutes: 60,
  // Unused checks are canceled at Stripe after this, so their secret can't
  // be confirmed again and again with other cards (card testing)
  abandonMinutes: 30,
  // Failed tries on one check before it's canceled
  failuresPerCheck: 3,
  // Failed tries across the whole site in an hour before checks pause
  failuresPerHour: Number(process.env.ORDER_CARD_CHECK_FAILURES_PER_HOUR) || 30,
  pauseMinutes: 60
};

/**
 * The server switch, ORDER_CARD_CHECK:
 * - 'off': no store requires a card, whatever its setting says.
 * - 'test' (default): the setting works, but only a super-user can turn it
 *   on, so Wes tries it on a store before any owner sees it.
 * - 'on': every Business owner can turn it on.
 */
function mode(env = process.env) {
  const v = String(env.ORDER_CARD_CHECK || 'test').toLowerCase();
  return ['off', 'test', 'on'].includes(v) ? v : 'test';
}

/** Whether this store's orders need a checked card right now. Pure. */
function requiresCard(venue, { mode: m = mode(), stripeReady = true } = {}) {
  return m !== 'off' && stripeReady && !!(venue && venue.ordering && venue.ordering.requireCard === true);
}

/** Whether the person editing the store's ordering settings may see and change the switch. Pure. */
function canConfigure({ mode: m = mode(), isSuperUser = false, stripeReady = true } = {}) {
  if (!stripeReady || m === 'off') return false;
  return m === 'on' || isSuperUser === true;
}

/** Stripe keys present on this server. */
const stripeConfigured = (env = process.env) => !!(env.STRIPE_SECRET_KEY && env.STRIPE_PUBLISHABLE_KEY);

/** The switch as the settings screen shows it: offered to this person or not, on or not, working or not. Pure. */
function setting(venue, { isSuperUser = false, mode: m = mode(), stripeReady = stripeConfigured(), env = process.env } = {}) {
  const working = requiresCard(venue, { mode: m, stripeReady });
  return {
    available: canConfigure({ mode: m, isSuperUser, stripeReady }),
    on: !!(venue && venue.ordering && venue.ordering.requireCard === true),
    working,
    // "Try it as a customer" runs the check too: what Apple Pay needs (public)
    ...(working ? { publishableKey: env.STRIPE_PUBLISHABLE_KEY || null, applePayMerchantId: env.APPLE_PAY_MERCHANT_ID || null } : {})
  };
}

/** Who asked for the check: an app customer by uid, a web guest by phone key. */
const requesterOf = ({ customerId, guestKey }) => (customerId ? `user:${customerId}` : `guest:${guestKey}`);

/**
 * The card as the store sees it, from a SetupIntent whose payment_method is
 * expanded. Never the number: brand, last 4, the wallet, the name given.
 */
function cardFrom(setupIntent) {
  const pm = setupIntent && typeof setupIntent.payment_method === 'object' ? setupIntent.payment_method : null;
  const card = (pm && pm.card) || {};
  const wallet = card.wallet && card.wallet.type ? card.wallet.type : null;
  const name = String((pm && pm.billing_details && pm.billing_details.name) || '').trim().slice(0, 80) || null;
  return {
    brand: card.brand || 'card',
    last4: card.last4 || null,
    wallet,                       // 'apple_pay', 'google_pay', or null for a typed card
    name,
    checks: {
      cvc: (card.checks && card.checks.cvc_check) || null,
      postalCode: (card.checks && card.checks.address_postal_code_check) || null
    }
  };
}

const BRANDS = { visa: 'Visa', mastercard: 'Mastercard', amex: 'Amex', discover: 'Discover', diners: 'Diners', jcb: 'JCB', unionpay: 'UnionPay' };
const WALLETS = { apple_pay: 'Apple Pay', google_pay: 'Google Pay' };

/** "Visa ••4242 (Apple Pay)". Pure. */
function cardLabel(card) {
  if (!card) return '';
  const brand = BRANDS[card.brand] || 'Card';
  const wallet = WALLETS[card.wallet] ? ` (${WALLETS[card.wallet]})` : '';
  return `${brand}${card.last4 ? ` ••${card.last4}` : ''}${wallet}`;
}

/**
 * The stored check (orderCardChecks/{id}) and Stripe's SetupIntent agree
 * this card may go with this order: it passed, it's for this store and
 * this customer, it's fresh, and it hasn't been used. Throws otherwise.
 */
function assertUsable({ record, setupIntent, venueId, requester, now = new Date() }) {
  const nope = (code, message) => { throw new ServiceError(409, code, message); };
  if (!record || !setupIntent || setupIntent.id !== record.setupIntentId) nope('card_check_missing', 'Add your card again, then place the order.');
  if (record.venueId !== venueId || record.requester !== requester) nope('card_check_missing', 'Add your card again, then place the order.');
  const meta = setupIntent.metadata || {};
  if (meta.kind !== KIND || meta.venueId !== venueId || meta.requester !== requester) nope('card_check_missing', 'Add your card again, then place the order.');
  if (record.status === 'used') nope('card_check_used', 'That card check went with another order. Add your card again.');
  if (record.status !== 'started') nope('card_check_expired', 'That card check timed out. Add your card again.');
  if (now.getTime() - new Date(record.createdAt).getTime() > LIMITS.usableMinutes * 60000) {
    nope('card_check_expired', 'That card check timed out. Add your card again.');
  }
  if (setupIntent.status !== 'succeeded') nope('card_not_verified', 'That card didn’t go through. Try another card.');
}

/** The UTC hour a failure counts toward: "2026-12-04T17". Pure. */
const hourKey = (now = new Date()) => now.toISOString().slice(0, 13);

module.exports = { KIND, LIMITS, mode, stripeConfigured, setting, requiresCard, canConfigure, requesterOf, cardFrom, cardLabel, assertUsable, hourKey };
