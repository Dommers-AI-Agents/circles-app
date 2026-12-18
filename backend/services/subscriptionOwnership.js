// backend/services/subscriptionOwnership.js
//
// One App Store subscription, one FavCircles account (Wes, 2026-11-07: a new
// test account on his phone became Premium from his own subscription). The
// app sends the phone's receipt on every launch, and verify used to attach it
// to whichever account was signed in — so one purchase unlocked any number of
// accounts, and Apple's renewal notices (looked up by the transaction id)
// found two accounts.
//
// Now the account that holds it first keeps it. Another account on the same
// Apple ID gets told where it is and can move it with an explicit tap
// (`transferSubscription: true`), which takes it off the old account.
//
// The same rule for FavCircles Business (security review 2026-12-18: it ran
// for Premium only, so one Business purchase switched Business on for every
// account that signed in on that phone). `family: 'business'` reads and
// writes the owner* fields. Two differences, both because the released app
// has no "move it here" prompt for Business:
//   * a holder whose Business has lapsed gives it up without being asked
//     (`moveLapsed`): the same person subscribing again on a new account
//     gets what they just paid for;
//   * a holder whose Business is paid by card is never switched off by an
//     App Store receipt (services/businessBillingRules).

const { FieldValue } = require('firebase-admin/firestore');

// Which user fields hold each family's subscription
const FAMILIES = {
  consumer: { transaction: 'appleOriginalTransactionId', status: 'subscriptionStatus', expiry: 'subscriptionExpiryDate', movedTo: 'subscriptionMovedTo', movedAt: 'subscriptionMovedAt' },
  business: { transaction: 'ownerOriginalTransactionId', status: 'ownerSubscriptionStatus', expiry: 'ownerSubscriptionExpiryDate', movedTo: 'ownerSubscriptionMovedTo', movedAt: 'ownerSubscriptionMovedAt' }
};
const fieldsOf = (family) => FAMILIES[family] || FAMILIES.consumer;
const RUNNING = ['active', 'trial', 'grace_period'];

/** Whether the holder's subscription of this family is running right now. Pure. */
function holderIsLive(data, family = 'consumer', now = new Date()) {
  const f = fieldsOf(family);
  if (!data || !RUNNING.includes(data[f.status])) return false;
  const expiry = data[f.expiry] ? new Date(data[f.expiry]) : null;
  return !expiry || Number.isNaN(expiry.getTime()) || expiry > now;
}

/** "sgroiwes@gmail.com" → "s•••@gmail.com". Pure. */
function maskEmail(email) {
  const e = String(email || '');
  const at = e.indexOf('@');
  if (at < 1) return null;
  return `${e[0]}•••${e.slice(at)}`;
}

/** A live account other than `userId` that holds this subscription, or null. */
async function otherHolder(db, originalTransactionId, userId, { family = 'consumer' } = {}) {
  if (!originalTransactionId) return null;
  const snap = await db.collection('users')
    .where(fieldsOf(family).transaction, '==', String(originalTransactionId)).limit(10).get();
  const doc = snap.docs.find((d) => {
    const u = d.data();
    return d.id !== String(userId) && !u.mergedInto && u.active !== false && !u.isDeleted;
  });
  return doc ? { id: doc.id, email: doc.data().email || null, data: doc.data() } : null;
}

/**
 * Takes the subscription off `fromUserId` (moved to `toUserId`).
 * `holderData` (Business): an account now paying by card keeps its status
 * and expiry, which are the card subscription's; only the App Store
 * transaction leaves it.
 */
async function release(db, fromUserId, toUserId, { now = new Date(), family = 'consumer', holderData = null } = {}) {
  const f = fieldsOf(family);
  const paidByCard = family === 'business' && holderData
    && !require('./businessBillingRules').mayWrite(holderData, 'apple', { now });
  await db.collection('users').doc(String(fromUserId)).update({
    ...(paidByCard ? {} : { [f.status]: 'expired', [f.expiry]: now.toISOString() }),
    [f.transaction]: FieldValue.delete(),
    [f.movedTo]: String(toUserId),
    [f.movedAt]: now.toISOString()
  });
}

/**
 * What verify should do with a consumer receipt for `userId`:
 *   { action: 'apply' }                        nobody else holds it (or this account already does)
 *   { action: 'blocked', emailHint }           another account holds it; not moved
 *   { action: 'blocked', movable: false }      a test account, the subscription on a real one:
 *                                              never moved, and not offered (Wes, 2026-11-30:
 *                                              testing the App Clip on his phone moved his own
 *                                              Premium onto tester158.1@favcircles.com)
 *   { action: 'moved', from }                  moved here on request (old account released)
 *
 * `isTestAccount`: the signed-in account is one of our hidden test accounts
 * (services/hiddenAccounts.isHiddenAccount on its doc).
 * `family`: 'consumer' (Premium, the default) or 'business'.
 * `moveLapsed`: a holder whose subscription is no longer running gives it up
 * without `transfer` ({ action: 'moved', from, lapsed: true }).
 */
async function decide(db, { originalTransactionId, userId, alreadyHeldHere, transfer, isTestAccount = false, family = 'consumer', moveLapsed = false, now = new Date() }) {
  if (alreadyHeldHere) return { action: 'apply' };
  const holder = await otherHolder(db, originalTransactionId, userId, { family });
  if (!holder) return { action: 'apply' };
  const { isHiddenAccount } = require('./hiddenAccounts');
  if (isTestAccount && !isHiddenAccount(holder.data)) return { action: 'blocked', movable: false };
  // A holder now paying by card is running, but not on this App Store
  // transaction: the transaction id it still carries is a leftover
  const onThisTransaction = !(family === 'business' && holder.data.ownerSubscriptionSource === 'stripe');
  const lapsed = moveLapsed && !(onThisTransaction && holderIsLive(holder.data, family, now));
  if (!transfer && !lapsed) return { action: 'blocked', emailHint: maskEmail(holder.email) };
  await release(db, holder.id, userId, { now, family, holderData: holder.data });
  return { action: 'moved', from: holder.id, ...(lapsed && !transfer ? { lapsed: true } : {}) };
}

module.exports = { maskEmail, otherHolder, release, decide, holderIsLive, FAMILIES };
