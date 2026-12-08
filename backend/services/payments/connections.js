// backend/services/payments/connections.js — a store's link to its own
// payment system (Square or Stripe). One doc per store,
// `venuePaymentConnections/{venueId}`: which provider, the merchant and
// location ids, and the tokens SEALED (utils/secretBox) — a token can take
// payments on the store's account, so it is never stored in the clear and
// never sent to the app or the web page.
//
// Connecting is the provider's own sign-in (OAuth): the owner taps Connect,
// signs in at Square or Stripe, and comes back to
// /api/pos/:provider/callback with a code. `state` is a short-lived signed
// token naming the store and the person, so a callback can only land on the
// store that asked.
const jwt = require('jsonwebtoken');
const { jwtSecret } = require('../../config/secrets');
const { getFirestore } = require('../../config/firebase');
const { ServiceError } = require('../../utils/serviceError');
const box = require('../../utils/secretBox');
const { PROVIDERS } = require('./paymentRules');

const COLLECTION = 'venuePaymentConnections';
const STATE_PURPOSE = 'pos_connect';

const STATES = 'posConnectStates';

/** A signed sign-in link naming the store and person; `jti` makes it single-use. */
function signState({ venueId, userId, provider, jti = require('crypto').randomUUID() }) {
  return jwt.sign({ venueId, userId, provider, purpose: STATE_PURPOSE, jti }, jwtSecret(), { expiresIn: '20m' });
}

function readState(state, provider) {
  try {
    const d = jwt.verify(String(state || ''), jwtSecret(), { algorithms: ['HS256'] });
    if (d.purpose !== STATE_PURPOSE || d.provider !== provider) throw new Error('wrong purpose');
    return { venueId: d.venueId, userId: d.userId, jti: d.jti || null };
  } catch (e) {
    throw new ServiceError(400, 'connect_expired', 'That sign-in link expired. Start again from your store’s Payments screen.');
  }
}

/** Records a sign-in link as issued (startConnect). */
async function issueState(jti, { venueId, userId, provider }, { db = getFirestore(), now = new Date() } = {}) {
  await db.collection(STATES).doc(jti).set({ venueId, userId, provider, used: false, createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + 2 * 86400000) });
}

/** Uses a sign-in link once: a second callback with the same link is refused (forwarded or replayed links). */
async function consumeState(jti, { db = getFirestore(), now = new Date() } = {}) {
  if (!jti) throw new ServiceError(400, 'connect_expired', 'That sign-in link expired. Start again from your store’s Payments screen.');
  const ref = db.collection(STATES).doc(String(jti));
  await db.runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    if (!doc.exists || doc.data().used) throw new ServiceError(400, 'connect_expired', 'That sign-in link was already used. Start again from your store’s Payments screen.');
    tx.update(ref, { used: true, usedAt: now.toISOString() });
  });
}

/** What the store's team sees about the connection: never a token. Pure. */
const publicView = (c) => (c ? {
  provider: c.provider,
  status: c.status,
  merchantName: c.merchantName || null,
  locationId: c.locationId || null,
  locationName: c.locationName || null,
  connectedAt: c.connectedAt || null,
  lastError: c.lastError || null
} : null);

async function get(venueId, { db = getFirestore() } = {}) {
  const doc = await db.collection(COLLECTION).doc(String(venueId)).get();
  return doc.exists ? doc.data() : null;
}

/** Saves a fresh connection; tokens are sealed here and only here. */
async function save(venueId, { provider, merchantId, merchantName, locationId = null, locationName = null, accessToken, refreshToken = null, expiresAt = null, scopes = [], userId, extra = {} }, { db = getFirestore(), now = new Date() } = {}) {
  if (!PROVIDERS.includes(provider)) throw new ServiceError(400, 'bad_provider', 'That payment system isn’t supported.');
  const doc = {
    venueId: String(venueId), provider, status: 'connected', merchantId: String(merchantId),
    merchantName: merchantName || null, locationId, locationName,
    accessToken: box.seal(accessToken), refreshToken: box.seal(refreshToken), expiresAt, scopes,
    connectedBy: userId, connectedAt: now.toISOString(), updatedAt: now.toISOString(), lastError: null, ...extra
  };
  await db.collection(COLLECTION).doc(String(venueId)).set(doc);
  return doc;
}

/** The connection with its tokens opened, for the provider adapter only. */
async function credentials(venueId, { db = getFirestore() } = {}) {
  const c = await get(venueId, { db });
  if (!c || c.status !== 'connected') throw new ServiceError(409, 'pos_not_connected', 'This store’s payment system isn’t connected.');
  return { ...c, accessToken: box.open(c.accessToken), refreshToken: box.open(c.refreshToken) };
}

async function update(venueId, patch, { db = getFirestore(), now = new Date() } = {}) {
  const sealed = { ...patch };
  if ('accessToken' in patch) sealed.accessToken = box.seal(patch.accessToken);
  if ('refreshToken' in patch) sealed.refreshToken = box.seal(patch.refreshToken);
  await db.collection(COLLECTION).doc(String(venueId)).set({ ...sealed, updatedAt: now.toISOString() }, { merge: true });
}

/** Disconnect: the tokens are wiped, the record stays so history reads right. */
async function disconnect(venueId, { db = getFirestore(), now = new Date(), userId = null } = {}) {
  await db.collection(COLLECTION).doc(String(venueId)).set({
    status: 'disconnected', accessToken: null, refreshToken: null, disconnectedAt: now.toISOString(), disconnectedBy: userId, updatedAt: now.toISOString()
  }, { merge: true });
}

module.exports = { COLLECTION, STATES, signState, readState, issueState, consumeState, publicView, get, save, credentials, update, disconnect };
