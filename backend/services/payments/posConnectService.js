// backend/services/payments/posConnectService.js — connecting a store's own
// payment system (Square, Stripe, Clover, Toast) so online orders are paid
// on the store's account. Only the store's primary owner (or a super-user)
// connects or disconnects: it moves money. Behind the server switch
// POS_PAYMENTS: 'off', 'test' (default; super-users only, so Wes tries it
// on a store first) or 'on'.
const { ServiceError } = require('../../utils/serviceError');
const connections = require('./connections');
const providers = require('./providers');
const box = require('../../utils/secretBox');

const mode = (env = process.env) => {
  const v = String(env.POS_PAYMENTS || 'test').toLowerCase();
  return ['off', 'test', 'on'].includes(v) ? v : 'test';
};

/** Whether this person may connect this store's payment system. Pure. */
function mayConnect({ isPrimaryOwner = false, isSuperUser = false, mode: m = mode() } = {}) {
  if (m === 'off') return false;
  if (m === 'test') return isSuperUser === true;
  return isPrimaryOwner === true || isSuperUser === true;
}

const apiBase = () => process.env.API_PUBLIC_BASE_URL || 'https://api.favcircles.com';
const redirectUriFor = (provider) => `${apiBase()}/api/pos/${provider}/callback`;

/** The store's Payments screen: what's connected and what can be. */
async function status(venue, { isPrimaryOwner = false, isSuperUser = false } = {}) {
  const c = await connections.get(venue.venueId);
  return {
    connection: connections.publicView(c),
    canConnect: mayConnect({ isPrimaryOwner, isSuperUser }) && box.isConfigured(),
    providers: providers.available()
  };
}

/** Step one: the provider's sign-in page, carrying a signed state naming the store. */
async function startConnect(venue, provider, { userId, isPrimaryOwner = false, isSuperUser = false } = {}) {
  if (!mayConnect({ isPrimaryOwner, isSuperUser })) {
    throw new ServiceError(403, 'pos_connect_not_allowed', 'Only the store’s owner can connect its payment system.');
  }
  if (!box.isConfigured()) throw new ServiceError(503, 'pos_unavailable', 'Connecting a payment system isn’t available right now.');
  const a = providers.adapter(provider);
  const state = connections.signState({ venueId: venue.venueId, userId, provider });
  return { url: a.connectUrl({ state, redirectUri: redirectUriFor(provider) }) };
}

/** Step two: the provider sent the owner back with a code. */
async function finishConnect(provider, { code, state, error }) {
  const { venueId, userId } = connections.readState(state, provider);
  if (error || !code) throw new ServiceError(400, 'connect_cancelled', 'The connection was cancelled. Nothing changed.');
  // The link could have been forwarded or the person's role changed in the
  // 20 minutes since: check again that they may connect THIS store
  await assertStillAllowed(venueId, userId);
  const a = providers.adapter(provider);
  const got = await a.finishConnect({ code, redirectUri: redirectUriFor(provider) });
  const saved = await connections.save(venueId, { provider, userId, ...got });
  return { venueId, connection: connections.publicView(saved) };
}

async function assertStillAllowed(venueId, userId, { db = require('../../config/firebase').getFirestore() } = {}) {
  const [venueDoc, userDoc] = await Promise.all([
    db.collection('stickerVenues').doc(String(venueId)).get(),
    db.collection('users').doc(String(userId)).get()
  ]);
  const venue = venueDoc.exists ? venueDoc.data() : null;
  const user = userDoc.exists ? userDoc.data() : {};
  const { isSameUser } = require('../idService');
  const ok = venue && mayConnect({ isPrimaryOwner: !!venue.ownerUserId && isSameUser(venue.ownerUserId, userId), isSuperUser: user.isSuperUser === true });
  if (!ok) throw new ServiceError(403, 'pos_connect_not_allowed', 'Only the store’s owner can connect its payment system.');
}

async function disconnect(venue, { userId, isPrimaryOwner = false, isSuperUser = false } = {}) {
  // Disconnecting is always the owner's (or a super-user's), even with the switch off
  if (!isPrimaryOwner && !isSuperUser) throw new ServiceError(403, 'pos_connect_not_allowed', 'Only the store’s owner can disconnect its payment system.');
  await connections.disconnect(venue.venueId, { userId });
  return { connection: connections.publicView(await connections.get(venue.venueId)) };
}

module.exports = { mode, mayConnect, redirectUriFor, status, startConnect, finishConnect, disconnect };
