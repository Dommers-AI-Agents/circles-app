// backend/services/payments/providers/square.js — a Square seller connects
// its account (OAuth code flow; no Square review needed for an unlisted app)
// and pickup orders are paid ON THE SELLER'S ACCOUNT: the page or app
// tokenizes the card with Square's own SDK (cards, Apple Pay, Google Pay),
// we hold it with CreatePayment autocomplete=false (7 days for online
// cards), complete it at pickup, cancel it otherwise.
//
// Env: SQUARE_APP_ID, SQUARE_APP_SECRET, SQUARE_ENV ('sandbox' default |
// 'production'). Access tokens last 30 days and are refreshed when under 7
// days remain (Square asks for at least weekly); refresh tokens (code flow)
// don't expire. Tokens never go to the app or the page (Square's rule too).
const { ServiceError } = require('../../../utils/serviceError');

const PROVIDER = 'square';
const SCOPES = ['PAYMENTS_WRITE', 'PAYMENTS_READ', 'ORDERS_WRITE', 'ORDERS_READ', 'ITEMS_READ', 'MERCHANT_PROFILE_READ'];
const REFRESH_WITHIN_MS = 7 * 86400000;

const env = (e = process.env) => (String(e.SQUARE_ENV || 'sandbox').toLowerCase() === 'production' ? 'production' : 'sandbox');
const host = (e = process.env) => (env(e) === 'production' ? 'https://connect.squareup.com' : 'https://connect.squareupsandbox.com');
const isConfigured = (e = process.env) => !!(e.SQUARE_APP_ID && e.SQUARE_APP_SECRET);

/** One Square API call; Square's error detail becomes our message. */
async function call(path, { method = 'GET', token, body, fetchImpl = fetch } = {}) {
  const res = await fetchImpl(`${host()}${path}`, {
    method,
    // No Square-Version header: the app's version pinned in Square's Developer
    // Console applies, so an API change is a console setting, not a deploy
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = (json.errors && json.errors[0]) || {};
    const e = new ServiceError(res.status === 401 ? 409 : 400, err.code === 'CARD_DECLINED' || err.category === 'PAYMENT_METHOD_ERROR' ? 'card_declined' : 'square_error',
      // Square's own wording stays in our logs, never shown to customers (review #10)
      err.code === 'CARD_DECLINED' || err.category === 'PAYMENT_METHOD_ERROR' ? 'That card didn’t go through. Try another card.' : 'The store’s payment system didn’t answer. Try again in a moment.');
    if (!(err.code === 'CARD_DECLINED' || err.category === 'PAYMENT_METHOD_ERROR')) console.warn(`Square ${method} ${path}: ${res.status} ${err.code || ''} ${String(err.detail || '').slice(0, 200)}`);
    e.squareCode = err.code;
    throw e;
  }
  return json;
}

function connectUrl({ state }) {
  const q = new URLSearchParams({ client_id: process.env.SQUARE_APP_ID, scope: SCOPES.join(' '), session: 'false', state });
  return `${host()}/oauth2/authorize?${q}`;
}

/** The location online orders go to: active, can take cards; the first such. Pure. */
function pickLocation(locations = []) {
  const ok = locations.filter((l) => l.status === 'ACTIVE' && (l.capabilities || []).includes('CREDIT_CARD_PROCESSING'));
  return ok[0] || null;
}

async function finishConnect({ code, fetchImpl }) {
  // No redirect_uri: the sign-in link sends none, so Square uses the Redirect
  // URL saved in its Developer Console (OAuth page) for both steps
  const token = await call('/oauth2/token', { method: 'POST', fetchImpl, body: { client_id: process.env.SQUARE_APP_ID, client_secret: process.env.SQUARE_APP_SECRET, code, grant_type: 'authorization_code' } });
  const [merchant, locations] = await Promise.all([
    call(`/v2/merchants/${token.merchant_id}`, { token: token.access_token, fetchImpl }).catch(() => ({})),
    call('/v2/locations', { token: token.access_token, fetchImpl })
  ]);
  const location = pickLocation(locations.locations);
  if (!location) throw new ServiceError(409, 'connect_not_ready', 'Your Square account has no location that can take card payments. Set one up in Square, then connect again.');
  return {
    merchantId: token.merchant_id,
    merchantName: (merchant.merchant && merchant.merchant.business_name) || location.business_name || null,
    locationId: location.id,
    locationName: location.name || null,
    accessToken: token.access_token,
    refreshToken: token.refresh_token,
    expiresAt: token.expires_at || null,
    scopes: SCOPES,
    extra: { squareEnv: env(), locationCount: (locations.locations || []).length }
  };
}

/** Whether the access token should be refreshed now. Pure. */
const needsRefresh = (conn, now = Date.now()) => !conn.expiresAt || Date.parse(conn.expiresAt) - now < REFRESH_WITHIN_MS;

async function refresh(conn, { fetchImpl } = {}) {
  const token = await call('/oauth2/token', { method: 'POST', fetchImpl, body: { client_id: process.env.SQUARE_APP_ID, client_secret: process.env.SQUARE_APP_SECRET, refresh_token: conn.refreshToken, grant_type: 'refresh_token' } });
  return { accessToken: token.access_token, refreshToken: token.refresh_token || conn.refreshToken, expiresAt: token.expires_at || null };
}

/** What Square's card form (web SDK / iOS SDK) needs: public ids only. */
const clientConfig = (conn) => ({ provider: PROVIDER, applicationId: process.env.SQUARE_APP_ID, locationId: conn.locationId, environment: env() });

/** Square's card form needs our app id and the seller's location; no server call. */
async function prepare({ conn }) {
  return { clientConfig: { provider: PROVIDER, applicationId: process.env.SQUARE_APP_ID, locationId: conn.locationId, environment: env() } };
}

/**
 * The order as Square's register shows it: our lines as ad-hoc items at the
 * menu's prices, the store's tax rate, a pickup for the customer, source
 * "FavCircles". Square shows it in the register once it's paid. Pure.
 */
function squareOrder({ conn, lines, taxRateBps, customerName, pickup, note, orderRef }) {
  const { priceCents } = require('../paymentRules');
  return {
    location_id: conn.locationId,
    reference_id: String(orderRef).slice(0, 40),
    source: { name: 'FavCircles' },
    line_items: lines.map((l) => ({
      name: String(l.name).slice(0, 512), quantity: String(l.qty),
      base_price_money: { amount: priceCents(l.price), currency: 'USD' },
      ...(l.note ? { note: String(l.note).slice(0, 2000) } : {})
    })),
    ...(taxRateBps ? { taxes: [{ uid: 'sales-tax', name: 'Sales tax', percentage: (taxRateBps / 100).toFixed(2).replace(/\.?0+$/, ''), scope: 'ORDER' }] } : {}),
    fulfillments: [{
      type: 'PICKUP', state: 'PROPOSED',
      pickup_details: {
        recipient: { display_name: String(customerName || 'FavCircles customer').slice(0, 255) },
        ...(pickup && pickup.at && !pickup.asap ? { schedule_type: 'SCHEDULED', pickup_at: pickup.at } : { schedule_type: 'ASAP', pickup_at: new Date(Date.now() + 15 * 60000).toISOString() }),
        ...(note ? { note: String(note).slice(0, 500) } : {})
      }
    }]
  };
}

/**
 * The card token from Square's SDK → a held payment on the seller's account.
 * With `order`, the order is created in Square first and the payment is for
 * Square's own total (Square rounds the tax), so it lands in the seller's
 * register once charged. The tip rides as tip_money (amount_money excludes it).
 */
async function hold({ conn, amount, client, orderRef, customerName, order = null, attemptId = require('crypto').randomUUID(), fetchImpl }) {
  const sourceId = String((client && client.sourceId) || '');
  if (!sourceId) throw new ServiceError(400, 'card_required', 'Add your card, then place the order.');
  let squareOrderId = null;
  let charged = amount;
  if (order) {
    const made = await call('/v2/orders', {
      method: 'POST', token: conn.accessToken, fetchImpl,
      body: { idempotency_key: `fc-order-${attemptId}`.slice(0, 192), order: squareOrder({ conn, customerName, orderRef, ...order }) }
    });
    squareOrderId = made.order.id;
    const total = made.order.total_money.amount;
    const tax = (made.order.total_tax_money && made.order.total_tax_money.amount) || 0;
    charged = { ...amount, tax, total: total + (amount.tip || 0) };
  }
  const out = await call('/v2/payments', {
    method: 'POST', token: conn.accessToken, fetchImpl,
    body: {
      source_id: sourceId,
      // One key per TRY: a second card after a decline is a new payment, while
      // a network retry of the same try reuses its attemptId
      idempotency_key: `fc-${attemptId}`.slice(0, 45),
      amount_money: { amount: charged.total - (charged.tip || 0), currency: 'USD' },
      ...(charged.tip ? { tip_money: { amount: charged.tip, currency: 'USD' } } : {}),
      ...(squareOrderId ? { order_id: squareOrderId } : {}),
      autocomplete: false,
      location_id: conn.locationId,
      reference_id: String(orderRef).slice(0, 40),
      note: `FavCircles pickup order${customerName ? ` for ${customerName}` : ''}`.slice(0, 500),
      ...(client && client.verificationToken ? { verification_token: client.verificationToken } : {})
    }
  });
  const p = out.payment || {};
  if (p.status !== 'APPROVED') throw new ServiceError(409, 'card_not_held', 'That card didn’t go through. Try another card.');
  const card = (p.card_details && p.card_details.card) || {};
  // Square names a wallet only in wallet_details (Cash App Pay); otherwise null
  const wallet = p.wallet_details && p.wallet_details.brand ? String(p.wallet_details.brand).toLowerCase() : null;
  return {
    paymentId: p.id,
    card: { brand: String(card.card_brand || 'card').toLowerCase(), last4: card.last_4 || null, wallet: wallet || null, name: card.cardholder_name || null },
    // Square's own pricing of the order (tax rounded its way), and its order id
    amount: charged,
    squareOrderId
  };
}

async function capture({ conn, paymentId, fetchImpl }) {
  return call(`/v2/payments/${encodeURIComponent(paymentId)}/complete`, { method: 'POST', token: conn.accessToken, body: {}, fetchImpl });
}

/**
 * What Square's order should say after a FavCircles step (Wes, 2026-12-05:
 * "marke them cancelled if cancelled"). Square won't cancel an order whose
 * payment went through (a refund), so then only its pickup is cancelled; the
 * refund shows on the payment. Pure: { orderState?, fulfillmentState } or null.
 */
function squareStateFor(action, moneyStatus) {
  if (['decline', 'cancel', 'expire'].includes(action)) {
    return moneyStatus === 'refunded' || moneyStatus === 'refund_failed' ? { fulfillmentState: 'CANCELED' } : { orderState: 'CANCELED', fulfillmentState: 'CANCELED' };
  }
  if (action === 'accept') return { fulfillmentState: 'RESERVED' };
  if (action === 'ready') return { fulfillmentState: 'PREPARED' };
  if (action === 'picked_up') return moneyStatus === 'charged' ? { orderState: 'COMPLETED', fulfillmentState: 'COMPLETED' } : { fulfillmentState: 'COMPLETED' };
  return null;
}

/** Moves Square's copy of the order along (its register and order list show it). */
async function syncOrder({ conn, squareOrderId, action, moneyStatus, fetchImpl }) {
  const want = squareStateFor(action, moneyStatus);
  if (!want || !squareOrderId) return null;
  const current = (await call(`/v2/orders/${encodeURIComponent(squareOrderId)}`, { token: conn.accessToken, fetchImpl })).order;
  const f = (current.fulfillments || [])[0];
  const order = {
    version: current.version,
    ...(want.orderState && current.state !== want.orderState ? { state: want.orderState } : {}),
    ...(f && f.state !== want.fulfillmentState ? { fulfillments: [{ uid: f.uid, state: want.fulfillmentState }] } : {})
  };
  if (!order.state && !order.fulfillments) return current;
  const out = await call(`/v2/orders/${encodeURIComponent(squareOrderId)}`, {
    method: 'PUT', token: conn.accessToken, fetchImpl,
    body: { idempotency_key: `fc-${squareOrderId}-${action}`.slice(0, 192), order }
  });
  return out.order;
}

/** A charged payment given back (a store cancelled after accepting). */
async function refund({ conn, paymentId, amountCents, orderRef, fetchImpl }) {
  return call('/v2/refunds', {
    method: 'POST', token: conn.accessToken, fetchImpl,
    body: { idempotency_key: `fc-refund-${paymentId}`.slice(0, 45), payment_id: paymentId, amount_money: { amount: amountCents, currency: 'USD' }, reason: 'The store cancelled the order' }
  });
}

/** Where a payment stands at Square: held / charged / refunded / released. */
async function paymentState({ conn, paymentId, fetchImpl }) {
  const p = (await call(`/v2/payments/${encodeURIComponent(paymentId)}`, { token: conn.accessToken, fetchImpl })).payment || {};
  if (p.status === 'APPROVED') return 'held';
  if (p.status === 'COMPLETED') return p.refunded_money && p.refunded_money.amount > 0 ? 'refunded' : 'charged';
  if (p.status === 'CANCELED' || p.status === 'FAILED') return 'released';
  return null;
}

/** Disconnect: FavCircles' access to the seller's Square is revoked at Square too. */
async function revoke({ conn, fetchImpl = fetch }) {
  const res = await fetchImpl(`${host()}/oauth2/revoke`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Client ${process.env.SQUARE_APP_SECRET}` },
    body: JSON.stringify({ client_id: process.env.SQUARE_APP_ID, merchant_id: conn.merchantId })
  });
  if (!res.ok) throw new Error(`Square revoke ${res.status}`);
}

async function release({ conn, paymentId, fetchImpl }) {
  return call(`/v2/payments/${encodeURIComponent(paymentId)}/cancel`, { method: 'POST', token: conn.accessToken, body: {}, fetchImpl });
}

/**
 * How Square differs from the others (the order flow reads these, not the name):
 * an order shows on Square's register only once it's PAID, Square prices
 * tax from the seller's catalog, the tip can change until capture is not
 * documented, so it's sent with the hold.
 */
const CAPABILITIES = { holdDays: 7, posOrderNeedsPayment: true, posCalculatesTax: true, tipAtHoldOnly: true, nativeApplePay: 'unverified' };

module.exports = { PROVIDER, CAPABILITIES, clientConfig, squareOrder, squareStateFor, syncOrder, SCOPES, env, host, isConfigured, connectUrl, pickLocation, finishConnect, needsRefresh, refresh, prepare, hold, capture, refund, release, paymentState, revoke };
