// backend/services/referralRules.js
//
// When does a referral COUNT for the person whose code was used?
//
// Applying a code is free and instant (it happens at sign-up), so it proves
// nothing: a script making throwaway accounts and applying one code earned
// its owner 30 days of Premium per account (security review 2026-12-18).
// The code is still applied at once, as before; the reward it promises the
// referrer is only paid (controllers/referralController claim) once the
// referred account is a real person's:
//   * it has an email, and not one an instant sign-up typed and never
//     confirmed (services/provenEmail.confirmedEmailOf; the stricter
//     "proved" rule would never count a friend who signed up with a passkey,
//     the app's usual way in, because the app has no confirm-your-email step);
//   * it has used the app: one saved place or one accepted connection, the
//     same "activated" rule that clears the referrer's FavCoins for the same
//     sign-up (services/piggyBankService, referral_signup);
//   * it is not one of our hidden test or demo accounts, not switched off or
//     deleted, and not merged into another account (a second account of
//     someone who was already here is not a new person);
//   * it is not the referrer.
// A reward that doesn't count yet is left waiting, never dropped: it pays as
// soon as the friend confirms their email and saves a place.
const { COLLECTIONS } = require('../models/FirestoreModels');
const { confirmedEmailOf } = require('./provenEmail');
const { isTestEmail } = require('./hiddenAccounts');

/**
 * Whether a referral of `invitee` counts for `referrerId`. Pure.
 * @param {object} p
 * @param {string} p.referrerId
 * @param {string} p.inviteeId
 * @param {object|null} p.invitee   the referred account's user doc data (null = no such account)
 * @param {boolean} p.activated     inviteeActivated(): a saved place or an accepted connection
 * @returns {{ counts: boolean, reason: string|null }}
 */
function referralCounts({ referrerId, inviteeId, invitee, activated }) {
  const no = (reason) => ({ counts: false, reason });
  if (!invitee || !inviteeId) return no('invitee_missing');
  if (String(inviteeId) === String(referrerId)) return no('self_referral');
  if (!invitee.referredBy || String(invitee.referredBy) !== String(referrerId)) return no('referrer_mismatch');
  if (invitee.isTestAccount === true || invitee.isFakeProfile === true || isTestEmail(invitee.email)) return no('test_account');
  if (invitee.mergedInto) return no('merged_account');
  if (invitee.active === false || invitee.isDeleted === true) return no('account_closed');
  if (!confirmedEmailOf(invitee)) return no('email_not_proven');
  if (activated !== true) return no('invitee_not_activated');
  return { counts: true, reason: null };
}

/**
 * Activation: the invitee actually used the app, with at least one
 * non-deleted saved place or one accepted connection.
 */
async function inviteeActivated(db, inviteeId) {
  if (!inviteeId) return false;
  const placeSnap = await db.collection(COLLECTIONS.PLACES)
    .where('addedBy', '==', inviteeId)
    .where('deletedAt', '==', null)
    .limit(1).get();
  if (!placeSnap.empty) return true;
  const [connA, connB] = await Promise.all([
    db.collection(COLLECTIONS.CONNECTIONS)
      .where('userId', '==', inviteeId).where('status', '==', 'accepted').limit(1).get(),
    db.collection(COLLECTIONS.CONNECTIONS)
      .where('connectedUserId', '==', inviteeId).where('status', '==', 'accepted').limit(1).get()
  ]);
  return !connA.empty || !connB.empty;
}

/** referralCounts for one referred account, read from the database. Never throws: a failed read is "not yet". */
async function checkReferral(db, { referrerId, inviteeId }) {
  try {
    if (!inviteeId) return referralCounts({ referrerId, inviteeId, invitee: null, activated: false });
    const doc = await db.collection(COLLECTIONS.USERS).doc(String(inviteeId)).get();
    const invitee = doc.exists ? doc.data() : null;
    // The cheap, pure checks first: most refusals need no further reads
    const early = referralCounts({ referrerId, inviteeId, invitee, activated: true });
    if (!early.counts) return early;
    return referralCounts({ referrerId, inviteeId, invitee, activated: await inviteeActivated(db, String(inviteeId)) });
  } catch (error) {
    console.error('⚠️ Referral check failed:', error.message);
    return { counts: false, reason: 'check_failed' };
  }
}

/**
 * Splits a referrer's unclaimed rewards into the ones that count now and the
 * ones still waiting. Only the first MAX_CHECKED are looked at per call
 * (the yearly limit is 12; this bounds the reads whatever the doc holds).
 * @returns {Promise<{ ready: object[], waiting: object[] }>}
 */
const MAX_CHECKED = 24;
async function sortUnclaimed(db, referrerId, rewards) {
  const all = (rewards || []).filter(Boolean);
  const unclaimed = all.filter((reward) => !reward.claimed);
  // One reward per referred person, ever: a second row for someone already paid for never counts
  const paidFor = new Set(all.filter((reward) => reward.claimed && reward.userId).map((reward) => String(reward.userId)));
  const ready = [];
  const waiting = [];
  const verdicts = await Promise.all(unclaimed.slice(0, MAX_CHECKED)
    .map((reward) => checkReferral(db, { referrerId, inviteeId: reward.userId })));
  unclaimed.forEach((reward, i) => {
    const id = reward.userId ? String(reward.userId) : null;
    const counts = !!(verdicts[i] && verdicts[i].counts) && !!id && !paidFor.has(id);
    if (counts) paidFor.add(id);
    (counts ? ready : waiting).push(reward);
  });
  return { ready, waiting };
}

module.exports = { referralCounts, inviteeActivated, checkReferral, sortUnclaimed, MAX_CHECKED };
