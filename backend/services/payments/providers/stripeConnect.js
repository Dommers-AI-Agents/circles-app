// backend/services/payments/providers/stripeConnect.js — a store that
// already takes cards with Stripe links its own account to FavCircles
// (Connect OAuth, read_write; Stripe still supports it for existing
// accounts, Accounts v2 can't do it). Charges are DIRECT on the store's
// account (Stripe-Account header): the store is the merchant, Stripe's fee
// comes out of the store's balance, and an optional FavCircles fee rides as
// application_fee_amount. Held at order (capture_method manual, 7 days for
// online cards), charged at pickup, cancelled for free otherwise.
//
// Every provider adapter has the same shape (services/payments/providers):
//   connectUrl({ state, redirectUri })        → the provider's sign-in page
//   finishConnect({ code, redirectUri })      → { merchantId, merchantName, accessToken, ... }
//   prepare({ conn, amount, orderRef })       → what the page/app needs to take the card
//   hold({ conn, amount, prepared, client })  → { paymentId, card } once the card is held
//   capture({ conn, paymentId, amountCents }) / release({ conn, paymentId })
const Stripe = require('stripe');
const { ServiceError } = require('../../../utils/serviceError');

const PROVIDER = 'stripe';
const platform = () => {
  if (!process.env.STRIPE_SECRET_KEY) throw new ServiceError(503, 'pos_unavailable', 'Stripe isn’t available right now.');
  return Stripe(process.env.STRIPE_SECRET_KEY);
};
const isConfigured = (env = process.env) => !!(env.STRIPE_SECRET_KEY && env.STRIPE_PUBLISHABLE_KEY && env.STRIPE_CONNECT_CLIENT_ID);

function connectUrl({ state, redirectUri }) {
  const q = new URLSearchParams({ response_type: 'code', client_id: process.env.STRIPE_CONNECT_CLIENT_ID, scope: 'read_write', state, redirect_uri: redirectUri });
  return `https://connect.stripe.com/oauth/authorize?${q}`;
}

async function finishConnect({ code }) {
  let token;
  try {
    token = await platform().oauth.token({ grant_type: 'authorization_code', code });
  } catch (e) {
    // e.g. the account is controlled by another platform (Shopify etc.)
    throw new ServiceError(400, 'connect_failed', `Stripe didn’t connect: ${e.message}`);
  }
  const accountId = token.stripe_user_id;
  const account = await platform().accounts.retrieve(accountId).catch(() => null);
  if (account && account.charges_enabled === false) {
    throw new ServiceError(409, 'connect_not_ready', 'That Stripe account can’t take card payments yet. Finish setting it up in Stripe, then connect again.');
  }
  return {
    merchantId: accountId,
    merchantName: (account && ((account.business_profile && account.business_profile.name) || (account.settings && account.settings.dashboard && account.settings.dashboard.display_name))) || null,
    // Direct charges use the Stripe-Account header; the OAuth access token is
    // deprecated, so nothing secret is kept beyond the account id
    accessToken: accountId,
    scopes: ['read_write']
  };
}

/** A manual-capture PaymentIntent on the store's account; the page/app confirms it. */
async function prepare({ conn, amount, orderRef, applicationFeeCents = 0 }) {
  const pi = await platform().paymentIntents.create({
    amount: amount.total,
    currency: amount.currency || 'usd',
    capture_method: 'manual',
    automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
    ...(applicationFeeCents > 0 ? { application_fee_amount: Math.min(applicationFeeCents, amount.total) } : {}),
    description: `FavCircles pickup order ${orderRef}`,
    metadata: { kind: 'order_pos_payment', orderRef }
  }, { stripeAccount: conn.merchantId, idempotencyKey: `pos-prepare-${orderRef}` });
  return {
    clientConfig: { provider: PROVIDER, publishableKey: process.env.STRIPE_PUBLISHABLE_KEY, stripeAccount: conn.merchantId, clientSecret: pi.client_secret },
    paymentId: pi.id
  };
}

/** After the customer confirmed: the money must be held for exactly this order's total. */
async function hold({ conn, amount, prepared }) {
  const pi = await platform().paymentIntents.retrieve(prepared.paymentId, { expand: ['payment_method'] }, { stripeAccount: conn.merchantId });
  if (pi.status !== 'requires_capture') throw new ServiceError(409, 'card_not_held', 'That card didn’t go through. Try another card.');
  if (pi.amount !== amount.total) throw new ServiceError(409, 'amount_changed', 'Your order changed. Check it and pay again.');
  const card = (pi.payment_method && pi.payment_method.card) || {};
  return {
    paymentId: pi.id,
    card: { brand: card.brand || 'card', last4: card.last4 || null, wallet: (card.wallet && card.wallet.type) || null, name: (pi.payment_method && pi.payment_method.billing_details && pi.payment_method.billing_details.name) || null }
  };
}

async function capture({ conn, paymentId, amountCents = undefined }) {
  return platform().paymentIntents.capture(paymentId, amountCents ? { amount_to_capture: amountCents } : {}, { stripeAccount: conn.merchantId, idempotencyKey: `pos-capture-${paymentId}` });
}

async function refund({ conn, paymentId, orderRef }) {
  return platform().refunds.create({ payment_intent: paymentId, refund_application_fee: true }, { stripeAccount: conn.merchantId, idempotencyKey: `pos-refund-${orderRef}` });
}

async function release({ conn, paymentId }) {
  return platform().paymentIntents.cancel(paymentId, {}, { stripeAccount: conn.merchantId });
}

/** Stripe holds online cards 7 days; no register to send orders to; tax is ours to add. */
const CAPABILITIES = { holdDays: 7, posOrderNeedsPayment: false, posCalculatesTax: false, tipAtHoldOnly: false, nativeApplePay: 'unverified' };

module.exports = { PROVIDER, CAPABILITIES, isConfigured, connectUrl, finishConnect, prepare, hold, capture, refund, release };
