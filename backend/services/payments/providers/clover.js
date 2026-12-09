// backend/services/payments/providers/clover.js — a Clover merchant connects
// its account (OAuth v2, expiring tokens) and pickup orders are paid ON THE
// MERCHANT'S CLOVER: the page or app tokenizes the card in Clover's own
// iframe (clv_… token, with the merchant's public PAKMS key), we create a
// charge with capture:false (held ~7 days), capture it when the store accepts
// (or at pickup), and refund it otherwise. Wes, 2026-12-09: "lets add clover".
//
// Env: CLOVER_APP_ID, CLOVER_APP_SECRET, CLOVER_ENV ('sandbox' default |
// 'production'). Access tokens last ~30 min; the refresh token is SINGLE-USE
// (a used one is dead at once), so refreshing goes through one lease at a
// time (orderPayments.connFor). Facts and open questions: docs.clover.com,
// read 2026-12-09:
//   - releasing an uncaptured hold isn't documented; POST /v1/refunds with the
//     charge is used (verify in the sandbox)
//   - a charge makes its own Clover order; linking it to an atomic order isn't
//     documented, so device orders come after the sandbox test
const { ServiceError } = require('../../../utils/serviceError');

const PROVIDER = 'clover';
const HOSTS = {
  sandbox: { auth: 'https://sandbox.dev.clover.com', api: 'https://apisandbox.dev.clover.com', scl: 'https://scl-sandbox.dev.clover.com', sdk: 'https://checkout.sandbox.dev.clover.com/sdk.js' },
  production: { auth: 'https://www.clover.com', api: 'https://api.clover.com', scl: 'https://scl.clover.com', sdk: 'https://checkout.clover.com/sdk.js' }
};
const env = (e = process.env) => (String(e.CLOVER_ENV || 'sandbox').toLowerCase() === 'production' ? 'production' : 'sandbox');
const hosts = (e = process.env) => HOSTS[env(e)];
const isConfigured = (e = process.env) => !!(e.CLOVER_APP_ID && e.CLOVER_APP_SECRET);

const DECLINE = new Set(['card_declined', 'incorrect_number', 'invalid_number', 'expired_card', 'incorrect_cvc', 'invalid_cvc', 'processing_error']);

/** One Clover call. Clover's own wording stays in our logs. */
async function call(url, { method = 'GET', token, body, headers = {}, fetchImpl = fetch } = {}) {
  const res = await fetchImpl(url, {
    method,
    headers: { 'Content-Type': 'application/json', 'User-Agent': 'FavCircles/1.0', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = (json && (json.error || json)) || {};
    const declined = DECLINE.has(err.code) || !!err.decline_code;
    if (!declined) console.warn(`Clover ${method} ${url.replace(/^https:\/\/[^/]+/, '')}: ${res.status} ${err.code || ''} ${String(err.message || '').slice(0, 200)}`);
    throw new ServiceError(declined ? 400 : 409, declined ? 'card_declined' : 'clover_error',
      declined ? 'That card didn’t go through. Try another card.' : 'The store’s payment system didn’t answer. Try again in a moment.');
  }
  return json;
}

function connectUrl({ state, redirectUri }) {
  const q = new URLSearchParams({ client_id: process.env.CLOVER_APP_ID, redirect_uri: redirectUri, response_type: 'code', state });
  return `${hosts().auth}/oauth/v2/authorize?${q}`;
}

const isoFromUnix = (s) => (s ? new Date(Number(s) * 1000).toISOString() : null);

/** The callback carries ?merchant_id=…; the token response doesn't name it. */
async function finishConnect({ code, merchantId, fetchImpl }) {
  if (!merchantId) throw new ServiceError(400, 'connect_failed', 'Clover didn’t say which business connected. Try again.');
  const token = await call(`${hosts().api}/oauth/v2/token`, { method: 'POST', fetchImpl, body: { client_id: process.env.CLOVER_APP_ID, client_secret: process.env.CLOVER_APP_SECRET, code } });
  const [merchant, pakms] = await Promise.all([
    call(`${hosts().api}/v3/merchants/${encodeURIComponent(merchantId)}`, { token: token.access_token, fetchImpl }).catch(() => ({})),
    call(`${hosts().scl}/pakms/apikey`, { token: token.access_token, fetchImpl })
  ]);
  if (!pakms || !pakms.apiAccessKey) throw new ServiceError(409, 'connect_not_ready', 'Your Clover account isn’t set up for online payments yet. Turn on Ecommerce in Clover, then connect again.');
  return {
    merchantId: String(merchantId),
    merchantName: merchant.name || null,
    accessToken: token.access_token,
    refreshToken: token.refresh_token,
    expiresAt: isoFromUnix(token.access_token_expiration),
    scopes: [],
    // The public key for Clover's card iframe (per merchant, doesn't expire)
    extra: { cloverEnv: env(), apiAccessKey: pakms.apiAccessKey, refreshExpiresAt: isoFromUnix(token.refresh_token_expiration) }
  };
}

/** Refresh when the access token has under 5 minutes left (it lives ~30). Pure. */
const needsRefresh = (conn, now = Date.now()) => !conn.expiresAt || Date.parse(conn.expiresAt) - now < 5 * 60000;

/** Single-use refresh: the caller must save the new pair before anyone refreshes again. */
async function refresh(conn, { fetchImpl } = {}) {
  const t = await call(`${hosts().api}/oauth/v2/refresh`, { method: 'POST', fetchImpl, body: { client_id: process.env.CLOVER_APP_ID, refresh_token: conn.refreshToken } });
  return { accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: isoFromUnix(t.access_token_expiration), refreshExpiresAt: isoFromUnix(t.refresh_token_expiration) };
}

/** What Clover's iframe needs: the merchant's public key and id. */
const clientConfig = (conn) => ({ provider: PROVIDER, apiAccessKey: conn.apiAccessKey, merchantId: conn.merchantId, environment: env(), sdk: hosts().sdk });

/** A clv_ token from Clover's iframe → a held charge on the merchant's account. */
async function hold({ conn, amount, client, orderRef, customerName, customerIp = null, attemptId = require('crypto').randomUUID(), fetchImpl }) {
  const source = String((client && client.sourceId) || '');
  if (!/^clv_[A-Za-z0-9_-]{4,200}$/.test(source)) throw new ServiceError(400, 'card_required', 'Add your card, then place the order.');
  const out = await call(`${hosts().scl}/v1/charges`, {
    method: 'POST', token: conn.accessToken, fetchImpl,
    headers: { 'idempotency-key': attemptId, ...(customerIp ? { 'x-forwarded-for': customerIp } : {}) },
    body: {
      // amount includes tax and tip; tax_amount / tip_amount break them out
      amount: amount.total, currency: 'usd', source, capture: false, ecomind: 'ecom',
      ...(amount.tax ? { tax_amount: amount.tax } : {}),
      ...(amount.tip ? { tip_amount: amount.tip } : {}),
      description: `FavCircles pickup order${customerName ? ` for ${customerName}` : ''}`.slice(0, 120),
      external_reference_id: String(orderRef).replace(/[^A-Za-z0-9]/g, '').slice(0, 12),
      metadata: { favcircles_order: String(orderRef).slice(0, 60) }
    }
  });
  if (out.status !== 'succeeded' || out.captured === true) throw new ServiceError(409, 'card_not_held', 'That card didn’t go through. Try another card.');
  const src = out.source || {};
  return {
    paymentId: out.id,
    card: { brand: String(src.brand || 'card').toLowerCase(), last4: src.last4 || null, wallet: null, name: null },
    cloverOrderId: out.order && out.order.id ? out.order.id : null
  };
}

async function capture({ conn, paymentId, fetchImpl }) {
  return call(`${hosts().scl}/v1/charges/${encodeURIComponent(paymentId)}/capture`, { method: 'POST', token: conn.accessToken, fetchImpl, headers: { 'idempotency-key': `cap-${paymentId}` }, body: {} });
}

/** Clover documents no void for an online pre-auth; a refund of the uncaptured charge releases it. */
async function release({ conn, paymentId, fetchImpl }) {
  return call(`${hosts().scl}/v1/refunds`, { method: 'POST', token: conn.accessToken, fetchImpl, headers: { 'idempotency-key': `rel-${paymentId}` }, body: { charge: paymentId } });
}

async function refund({ conn, paymentId, fetchImpl }) {
  return call(`${hosts().scl}/v1/refunds`, { method: 'POST', token: conn.accessToken, fetchImpl, headers: { 'idempotency-key': `ref-${paymentId}` }, body: { charge: paymentId, reason: 'requested_by_customer' } });
}

/** Where a charge stands at Clover: held / charged / refunded / released. */
async function paymentState({ conn, paymentId, fetchImpl }) {
  const c = await call(`${hosts().scl}/v1/charges/${encodeURIComponent(paymentId)}`, { token: conn.accessToken, fetchImpl });
  const refunded = Number(c.amount_refunded || 0) > 0 || c.refunded === true;
  if (!c.captured) return refunded ? 'released' : (c.status === 'succeeded' ? 'held' : null);
  return refunded ? 'refunded' : 'charged';
}

/** The merchant's default sales tax rate as a percent ("7.25"), for the settings screen. Clover's rate: 1000000 = 10%. */
async function defaultTaxPercent({ conn, fetchImpl }) {
  const r = await call(`${hosts().api}/v3/merchants/${encodeURIComponent(conn.merchantId)}/tax_rates`, { token: conn.accessToken, fetchImpl });
  const rate = ((r && r.elements) || []).find((t) => t.isDefault) || null;
  return rate ? (Number(rate.rate) / 100000).toFixed(2) : null;
}

/** Holds ~7 days (Visa); Clover's own charge order; tip is sent with the hold. */
const CAPABILITIES = { holdDays: 7, posOrderNeedsPayment: false, posCalculatesTax: false, tipAtHoldOnly: true, nativeApplePay: 'no', singleUseRefresh: true };

module.exports = { PROVIDER, CAPABILITIES, HOSTS, env, hosts, isConfigured, connectUrl, finishConnect, needsRefresh, refresh, clientConfig, hold, capture, release, refund, paymentState, defaultTaxPercent };
