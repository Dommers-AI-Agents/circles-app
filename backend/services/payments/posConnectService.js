// backend/services/payments/posConnectService.js — connecting a store's own
// payment system (Square or Stripe) so online orders are paid
// on the store's account. Only the store's primary owner (or a super-user)
// connects or disconnects: it moves money. Behind the server switch
// POS_PAYMENTS: 'off', 'test' (default; super-users only, so Wes tries it
// on a store first) or 'on'.
const { ServiceError } = require('../../utils/serviceError');
const connections = require('./connections');
const providers = require('./providers');
const box = require('../../utils/secretBox');

const { mode } = require('./paymentRules');

/** Whether this person may connect this store's payment system. Pure. */
function mayConnect({ isPrimaryOwner = false, isSuperUser = false, mode: m = mode() } = {}) {
  if (m === 'off') return false;
  if (m === 'test') return isSuperUser === true;
  return isPrimaryOwner === true || isSuperUser === true;
}

const apiBase = () => process.env.API_PUBLIC_BASE_URL || 'https://api.favcircles.com';
const redirectUriFor = (provider) => `${apiBase()}/api/pos/${provider}/callback`;

const TERMS = () => require('../../config/posPaymentTerms');

/** Whether the store's owner accepted the CURRENT payment terms. Pure. */
const termsAccepted = (venue) => !!(venue && venue.paymentTermsAcceptance && venue.paymentTermsAcceptance.version === TERMS().VERSION);

/** The store's Payments screen: what's connected and what can be. */
async function status(venue, { isPrimaryOwner = false, isSuperUser = false } = {}) {
  const c = await connections.get(venue.venueId);
  return {
    // What the owner agrees to before connecting (config/posPaymentTerms)
    terms: TERMS().TERMS,
    termsAccepted: termsAccepted(venue),
    connection: connections.publicView(c),
    settings: (venue.ordering && venue.ordering.payment) || { mode: 'counter', captureOn: require('./paymentRules').DEFAULT_CAPTURE_ON, tips: true, taxRateBps: 0 },
    canConnect: mayConnect({ isPrimaryOwner, isSuperUser }) && box.isConfigured(),
    // Super-users see a coming-soon system as connectable once it's set up (testing)
    providers: providers.available().map((p) => (isSuperUser && p.comingSoon && isConfiguredKey(p.key) ? { ...p, ready: true, comingSoon: false } : p))
  };
}

/**
 * Step one: the provider's sign-in page, carrying a signed state naming the
 * store. `acceptTerms` must name the current terms version; the acceptance
 * (who, when, which version) is recorded on the store.
 */
async function startConnect(venue, provider, { userId, isPrimaryOwner = false, isSuperUser = false, emailUnverified = false, acceptTerms = null, db = require('../../config/firebase').getFirestore() } = {}) {
  if (!mayConnect({ isPrimaryOwner, isSuperUser })) {
    throw new ServiceError(403, 'pos_connect_not_allowed', 'Only the store’s owner can connect its payment system.');
  }
  if (emailUnverified === true) throw unverifiedError();
  // Coming soon (Clover until Clover approves the app): super-users can still
  // connect, to test with Clover's sandbox
  if (providers.comingSoon().has(provider) && !isSuperUser) {
    throw new ServiceError(409, 'coming_soon', providers.COMING_SOON_NOTES[provider] || `${providers.LABELS[provider] || 'That'} is coming soon.`);
  }
  if (!termsAccepted(venue)) {
    if (acceptTerms !== TERMS().VERSION) throw new ServiceError(400, 'terms_required', 'Read and agree to the terms for taking payment online first.');
    await db.collection('stickerVenues').doc(venue.venueId).update({
      paymentTermsAcceptance: { version: TERMS().VERSION, userId, acceptedAt: new Date().toISOString(), provider }
    });
  }
  if (!box.isConfigured()) throw new ServiceError(503, 'pos_unavailable', 'Connecting a payment system isn’t available right now.');
  const a = providers.adapter(provider);
  const jti = require('crypto').randomUUID();
  await connections.issueState(jti, { venueId: venue.venueId, userId, provider }, { db });
  const state = connections.signState({ venueId: venue.venueId, userId, provider, jti });
  return { url: a.connectUrl({ state, redirectUri: redirectUriFor(provider) }) };
}

/**
 * Revokes FavCircles at Square/Stripe for this account, unless another
 * connected store uses the same account (a chain's locations): revoking is
 * per account, so it would cut those off too. Never throws.
 */
async function revokeIfUnshared(provider, merchantId, exceptVenueId, conn, { db = require('../../config/firebase').getFirestore() } = {}) {
  try {
    const same = await db.collection(connections.COLLECTION).where('merchantId', '==', String(merchantId)).get();
    const others = same.docs.filter((d) => d.id !== exceptVenueId && d.data().status === 'connected');
    if (others.length) return false;
    const a = providers.adapter(provider);
    if (typeof a.revoke === 'function') await a.revoke({ conn });
    return true;
  } catch (e) {
    console.warn(`Revoking ${provider} ${merchantId} failed:`, e.message);
    return false;
  }
}

const isConfiguredKey = (key) => { try { return !!providers.adapter(key); } catch (e) { return false; } };

const unverifiedError = () => new ServiceError(403, 'email_unverified', 'Confirm your email first (we sent you a code), then connect your payment system.');

/** Step two: the provider sent the owner back with a code. */
async function finishConnect(provider, { code, state, error, merchantId = null }) {
  const { venueId, userId, jti } = connections.readState(state, provider);
  if (error || !code) throw new ServiceError(400, 'connect_cancelled', 'The connection was cancelled. Nothing changed.');
  // Each sign-in link works once (a forwarded or replayed link is refused)
  await connections.consumeState(jti);
  // The link could have been forwarded or the person's role changed in the
  // 20 minutes since: check again that they may connect THIS store
  await assertStillAllowed(venueId, userId);
  const a = providers.adapter(provider);
  const got = await a.finishConnect({ code, merchantId, redirectUri: redirectUriFor(provider) });
  // A different account while cards are held or charged on the current one
  // would strand those payments: refused until the orders finish
  const before = await connections.get(venueId);
  if (before && before.status === 'connected' && before.merchantId !== String(got.merchantId)) {
    const open = await require('./orderPayments').openPayments(venueId);
    if (open > 0) {
      await revokeIfUnshared(provider, got.merchantId, venueId, { merchantId: got.merchantId, accessToken: got.accessToken });
      throw new ServiceError(409, 'pos_has_open_payments', 'Some open orders were paid on your current account. Finish them, then connect a different one.');
    }
  }
  const saved = await connections.save(venueId, { provider, userId, ...got });
  // The store's owner hears from us too, so a connection they didn't make is caught
  emailOwner(venueId, userId, provider, got.merchantName).catch(() => {});
  // Wes hears about every store that connects (services/payments/paymentAlerts)
  require('./paymentAlerts').notify('connected', { venueId, userId, provider, merchantName: got.merchantName || null }).catch(() => {});
  // Stripe: Apple Pay / Google Pay on our ordering pages need each web domain
  // registered on the store's own account
  if (typeof a.registerDomains === 'function') {
    const venueDoc = await require('../../config/firebase').getFirestore().collection('stickerVenues').doc(venueId).get().catch(() => null);
    const slug = venueDoc && venueDoc.exists ? venueDoc.data().slug : null;
    const { SITE_DOMAIN } = require('../venueSlugService');
    a.registerDomains({ merchantId: got.merchantId }, ['order.favcircles.com', 'api.favcircles.com', ...(slug ? [`${slug}.${SITE_DOMAIN}`] : [])]).catch(() => {});
  }
  return { venueId, connection: connections.publicView(saved) };
}

/** "Your store was connected to Square (Rhino Market & Deli)": to the store's owner, by email. Never throws. */
async function emailOwner(venueId, userId, provider, merchantName, { db = require('../../config/firebase').getFirestore() } = {}) {
  try {
    const venueDoc = await db.collection('stickerVenues').doc(String(venueId)).get();
    const venue = venueDoc.exists ? venueDoc.data() : {};
    const ownerDoc = venue.ownerUserId ? await db.collection('users').doc(String(venue.ownerUserId)).get() : null;
    const to = (ownerDoc && ownerDoc.exists && ownerDoc.data().email) || venue.ownerEmail;
    if (!to) return;
    const doerDoc = await db.collection('users').doc(String(userId)).get().catch(() => null);
    const doer = (doerDoc && doerDoc.exists && (doerDoc.data().displayName || doerDoc.data().email)) || 'someone';
    const label = providers.LABELS[provider] || provider;
    const store = venue.name || venue.venueName || 'your store';
    const { escapeHtml } = require('../../utils/text');
    const text = `${store} was just connected to ${label}${merchantName ? ` (${merchantName})` : ''} by ${doer}, so online orders can be paid to that account.\n\nIf this wasn't you or your team, open FavCircles → Manage Store → Payments and disconnect it, and reply to this email.`;
    await require('../emailService').sendEmail({
      to, subject: `${store} is connected to ${label} on FavCircles`, text,
      html: `<div style="font-family:-apple-system,Helvetica,Arial,sans-serif;max-width:520px"><p>${escapeHtml(text).replace(/\n\n/g, '</p><p>')}</p></div>`
    });
  } catch (e) {
    console.error('Payment connect email failed:', venueId, e.message);
  }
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
  if (user.emailUnverified === true) throw unverifiedError();
}

/**
 * How the store takes payment for online orders: 'counter' (pay at pickup)
 * or 'pos' (held on its connected account, charged at pickup or on accept),
 * with tips on/off and the sales tax rate added to the total. The public
 * values the card form needs ride on the venue so ordering stays pure.
 */
async function savePaymentSettings(venue, input, { userId = null, isPrimaryOwner = false, isSuperUser = false, emailUnverified = false, db = require('../../config/firebase').getFirestore() } = {}) {
  if (!isPrimaryOwner && !isSuperUser) throw new ServiceError(403, 'pos_connect_not_allowed', 'Only the store’s owner can change how it takes payment.');
  if (emailUnverified === true && input.mode === 'pos') throw unverifiedError();
  const existing = (venue.ordering && venue.ordering.payment) || {};
  const value = require('./paymentRules').normalizePayment(input, existing);
  if (value.mode === 'pos') {
    if (!mayConnect({ isPrimaryOwner, isSuperUser })) throw new ServiceError(403, 'pos_connect_not_allowed', 'Online payment isn’t available for your store yet.');
    // New wording since the owner agreed: they agree again (in the connect step) first
    if (!termsAccepted(venue)) throw new ServiceError(409, 'terms_required', 'The terms for taking payment online changed. Read and agree to them first.');
    const c = await connections.get(venue.venueId, { db });
    if (!c || c.status !== 'connected') throw new ServiceError(409, 'pos_not_connected', 'Connect Square or Stripe first.');
    const a = providers.adapter(c.provider);
    if (!a.clientConfig) throw new ServiceError(409, 'pos_not_ready', `Paying online through ${providers.LABELS[c.provider]} is coming soon.`);
    value.provider = c.provider;
    value.client = a.clientConfig(c);
  } else {
    value.provider = existing.provider || null;
    value.client = null;
  }
  value.updatedAt = new Date().toISOString();
  await db.collection('stickerVenues').doc(venue.venueId).update({ 'ordering.payment': value });
  // On, off, or a change while on: Wes hears about each
  const wasOn = existing.mode === 'pos';
  const isOn = value.mode === 'pos';
  const changed = wasOn && isOn && ['captureOn', 'tips', 'taxRateBps', 'provider'].some((k) => existing[k] !== value[k]);
  const event = !wasOn && isOn ? 'turned_on' : wasOn && !isOn ? 'turned_off' : changed ? 'changed' : null;
  if (event) require('./paymentAlerts').notify(event, { venueId: venue.venueId, userId, provider: value.provider || existing.provider, settings: value }).catch(() => {});
  return value;
}

async function disconnect(venue, { userId, isPrimaryOwner = false, isSuperUser = false, db = require('../../config/firebase').getFirestore() } = {}) {
  // Disconnecting is always the owner's (or a super-user's), even with the switch off
  if (!isPrimaryOwner && !isSuperUser) throw new ServiceError(403, 'pos_connect_not_allowed', 'Only the store’s owner can disconnect its payment system.');
  // Money is held or charged on this account for open orders (a charged one
  // may still need a refund): those must finish first
  if (await require('./orderPayments').openPayments(venue.venueId, { db }) > 0) {
    throw new ServiceError(409, 'pos_has_open_payments', 'Some open orders were paid on this account. Finish or decline them, then disconnect.');
  }
  // Orders go back to pay at the counter
  if (venue.ordering && venue.ordering.payment) {
    await db.collection('stickerVenues').doc(venue.venueId).update({ 'ordering.payment.mode': 'counter', 'ordering.payment.client': null });
  }
  const before = await connections.get(venue.venueId);
  // FavCircles' access is revoked at Square / Stripe as well, not just forgotten here
  if (before && before.status === 'connected') {
    const creds = await connections.credentials(venue.venueId, { db }).catch(() => ({ merchantId: before.merchantId }));
    await revokeIfUnshared(before.provider, before.merchantId, venue.venueId, creds, { db });
  }
  await connections.disconnect(venue.venueId, { userId });
  if (before && before.status === 'connected') {
    require('./paymentAlerts').notify('disconnected', { venueId: venue.venueId, userId, provider: before.provider, merchantName: before.merchantName || null }).catch(() => {});
  }
  return { connection: connections.publicView(await connections.get(venue.venueId)) };
}

module.exports = { mode, mayConnect, termsAccepted, redirectUriFor, status, startConnect, finishConnect, savePaymentSettings, disconnect };
