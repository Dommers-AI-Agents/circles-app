// backend/services/payments/paymentAlerts.js — tells Wes every time a store
// sets up, changes or drops taking payment online through its own Square or
// Stripe (Wes, 2026-12-08: "notify me any time a store setups of direct
// payments like this"). A push and an email (services/adminAlerts), one per
// event, never rate-limited away. Never throws: an alert can't block the store.
const { getFirestore } = require('../../config/firebase');

const LABELS = { square: 'Square', stripe: 'Stripe', clover: 'Clover', toast: 'Toast' };
const money = (bps) => `${(Number(bps || 0) / 100).toFixed(2)}%`;

/** The alert's words. Pure. */
function message(event, { venue = {}, user = {}, provider, merchantName = null, settings = null, reason = null }) {
  const store = venue.name || venue.venueName || 'A store';
  const who = [user.displayName, user.email].filter(Boolean).join(' · ') || 'unknown';
  const via = LABELS[provider] || provider || 'its payment system';
  const lines = [`Store: ${store} (${venue.venueId || '?'})`, `By: ${who}`, `System: ${via}${merchantName ? ` — ${merchantName}` : ''}`];
  if (settings) {
    lines.push(`Customers pay: ${settings.mode === 'pos' ? 'when they order' : 'at the counter'}`);
    if (settings.mode === 'pos') {
      lines.push(`Charged: ${settings.captureOn === 'pickup' ? 'at pickup' : 'when the store accepts'}`, `Tips: ${settings.tips ? 'on' : 'off'}`, `Sales tax: ${money(settings.taxRateBps)}`);
    }
  }
  if (reason) lines.push(`Why: ${reason}`);
  lines.push(`When: ${new Date().toISOString()}`);
  const title = {
    connected: `${store} connected ${via}`,
    turned_on: `${store} now takes payment online (${via})`,
    turned_off: `${store} stopped taking payment online`,
    changed: `${store} changed its online payment settings`,
    disconnected: `${store} disconnected ${via}`,
    needs_reconnect: `${store}'s ${via} connection needs signing in again`,
    paused: `${store}'s online payments were paused`
  }[event] || `${store}: payments ${event}`;
  return { title, body: lines.join('\n') };
}

/** Sends one alert. `userId` names who did it (looked up for the name and email). */
async function notify(event, { venueId, userId = null, provider = null, merchantName = null, settings = null, reason = null }, { db = getFirestore(), alertAdmin = require('../adminAlerts').alertAdmin } = {}) {
  try {
    const [venueDoc, userDoc] = await Promise.all([
      db.collection('stickerVenues').doc(String(venueId)).get().catch(() => null),
      userId ? db.collection('users').doc(String(userId)).get().catch(() => null) : null
    ]);
    const venue = { venueId, ...(venueDoc && venueDoc.exists ? venueDoc.data() : {}) };
    const user = userDoc && userDoc.exists ? userDoc.data() : {};
    const { title, body } = message(event, { venue, user, provider, merchantName, settings, reason });
    // A unique key and no interval: every event alerts, none is folded into another
    await alertAdmin({ key: `pos-${event}-${venueId}-${Date.now()}`, title, body, minIntervalMs: 0 });
  } catch (e) {
    console.error('Payment alert failed:', event, venueId, e.message);
  }
}

module.exports = { message, notify };
