// backend/services/payments/stripeConnectEvents.js — events from stores' own
// Stripe accounts (a Connect webhook, its own signing secret
// STRIPE_CONNECT_WEBHOOK_SECRET). Security review 2026-12-08: the browser
// can confirm one PaymentIntent again and again with different cards without
// touching our server, so failed tries are counted here:
//   - 3 failures on one intent → it's cancelled on the store's account
//   - a burst of declines at one store → its online payments pause and Wes
//     and the owner hear (orderPayments.recordDecline)
// And a store that disconnects FavCircles from its Stripe Dashboard
// (account.application.deauthorized) goes back to pay at the counter.
const { getFirestore } = require('../../config/firebase');
const Stripe = require('stripe');

function constructEvent(rawBody, signature) {
  const secret = process.env.STRIPE_CONNECT_WEBHOOK_SECRET;
  if (!secret) throw new Error('STRIPE_CONNECT_WEBHOOK_SECRET is not configured');
  return Stripe(process.env.STRIPE_SECRET_KEY).webhooks.constructEvent(rawBody, signature, secret);
}

async function handle(event, { db = getFirestore(), now = new Date() } = {}) {
  const obj = (event && event.data && event.data.object) || {};
  if (event.type === 'payment_intent.payment_failed' && obj.metadata && obj.metadata.kind === 'order_pos_payment') {
    const orderPayments = require('./orderPayments');
    const ref = db.collection(orderPayments.INTENTS).doc(String(obj.id));
    // Only an intent FavCircles made, for a store whose connected account is
    // the one sending this event: metadata alone could be written by any
    // other connected account (security review 2026-12-08)
    const rec = await ref.get();
    const venueId = rec.exists ? rec.data().venueId : null;
    if (!venueId) return { ignored: true };
    const conn = await db.collection(require('./connections').COLLECTION).doc(String(venueId)).get();
    if (!conn.exists || conn.data().merchantId !== String(event.account)) return { ignored: true };
    const failures = await db.runTransaction(async (tx) => {
      const doc = await tx.get(ref);
      const n = ((doc.exists && doc.data().failures) || 0) + 1;
      tx.set(ref, { failures: n, lastFailureAt: now.toISOString() }, { merge: true });
      return n;
    });
    if (failures >= 3 && event.account) {
      await Stripe(process.env.STRIPE_SECRET_KEY).paymentIntents.cancel(obj.id, {}, { stripeAccount: event.account }).catch(() => {});
      await ref.set({ status: 'abandoned', canceledReason: 'too_many_failures' }, { merge: true });
    }
    // A bank decline counts toward the store's pause; other failures (a
    // closed sheet, a bad number typed) only toward this intent's three tries
    const err = obj.last_payment_error || {};
    if (err.code === 'card_declined' || err.decline_code) await orderPayments.recordDecline({ venueId }, 'stripe', { db, now });
    return { failures };
  }
  if (event.type === 'account.application.deauthorized' && event.account) {
    const connections = require('./connections');
    const snap = await db.collection(connections.COLLECTION).where('merchantId', '==', String(event.account)).get();
    for (const doc of snap.docs) {
      if (doc.data().status !== 'connected') continue;
      await connections.disconnect(doc.id, { db, userId: 'stripe' });
      await db.collection('stickerVenues').doc(doc.id).update({ 'ordering.payment.mode': 'counter', 'ordering.payment.client': null }).catch(() => {});
      require('./paymentAlerts').notify('disconnected', { venueId: doc.id, provider: 'stripe', reason: 'The store disconnected FavCircles in its Stripe Dashboard.' }, { db }).catch(() => {});
    }
    return { disconnected: snap.size };
  }
  return { ignored: true };
}

module.exports = { constructEvent, handle };
