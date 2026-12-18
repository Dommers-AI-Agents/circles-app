// services/houseAccount.js — FavCircles' own account, Favvy (Wes, 2026-12-18).
//
// One openly official account that keeps Charlotte's map and feed lively: it
// saves real, already-public venues into public circles, at most one a day.
// It never checks in, rates, reviews or comments (those claim a visit), its
// name and bio say whose account it is, and it is left out of the numbers a
// store owner or a ranking reads: an owner's savers, save count and insights,
// the Popular scorecard. It never scans a store's code, so it holds no points
// and is nobody's customer. It earns no FavCoins.
//
// One rule, here: ask isHouseAccount, never compare the email elsewhere.
const { getFirestore } = require('../config/firebase');
const { COLLECTIONS } = require('../models/FirestoreModels');

const HOUSE_ACCOUNT_EMAIL = 'favvy@favcircles.com';

/** @param {object} user  a user doc's data (email is enough, so HIDDEN_ACCOUNT_FIELDS selects work) */
const isHouseAccount = (user) => Boolean(user)
  && (user.isHouseAccount === true || String(user.email || '').trim().toLowerCase() === HOUSE_ACCOUNT_EMAIL);

let cachedId = null;

/** Favvy's user id, or null before the account exists (a miss is never remembered). */
async function houseAccountId(db = getFirestore()) {
  if (cachedId) return cachedId;
  const snap = await db.collection(COLLECTIONS.USERS).where('email', '==', HOUSE_ACCOUNT_EMAIL).limit(1).get();
  if (snap.empty) return null;
  cachedId = snap.docs[0].id;
  return cachedId;
}

module.exports = { HOUSE_ACCOUNT_EMAIL, isHouseAccount, houseAccountId, _reset: () => { cachedId = null; } };
