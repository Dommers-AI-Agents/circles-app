// services/defaultAccounts.js — the accounts every new user follows at signup
// (Wes, Brittany, Sal and Favvy, our own account; nobody follows back
// automatically — Wes, 2026-11-02).
// One list, so "following people" checks, suggestions and onboarding agree on
// who they are.
const { getFirestore } = require('../config/firebase');
const { COLLECTIONS } = require('../models/FirestoreModels');

/** Told about every follow, test accounts' included (Wes, 2026-11-01) */
const TOLD_OF_EVERY_FOLLOW_EMAILS = ['sgroiwes@gmail.com'];

const DEFAULT_FOLLOW_EMAILS = [
  'sgroiwes@gmail.com',      // Wes
  'brittanyvans@gmail.com',  // Brittany
  'salasgroi@gmail.com',     // Sal
  'favvy@favcircles.com'     // Favvy, FavCircles' own account (services/houseAccount.js; 2026-12-18)
];

/**
 * Suggested first to every new user ("People you may know" seed): the
 * default accounts plus the other content-rich founders. Kept here so the
 * founder accounts are listed in ONE file (2026-10-31 audit).
 */
const CORE_SUGGESTED_EMAILS = [...DEFAULT_FOLLOW_EMAILS];

let cached = null;

/** Their user ids (cached once found; a miss is never remembered). */
async function defaultFollowIds(db = getFirestore()) {
  if (cached) return cached;
  const snap = await db.collection(COLLECTIONS.USERS).where('email', 'in', DEFAULT_FOLLOW_EMAILS).get();
  const ids = new Set(snap.docs.map(d => d.id));
  if (ids.size > 0) cached = ids;
  return ids;
}

/** Pure: how many of `following` are people they chose (not the defaults). */
function chosenFollowCount(following, defaultIds) {
  return (Array.isArray(following) ? following : []).filter(id => !defaultIds.has(id)).length;
}

module.exports = { DEFAULT_FOLLOW_EMAILS, CORE_SUGGESTED_EMAILS, TOLD_OF_EVERY_FOLLOW_EMAILS, defaultFollowIds, chosenFollowCount, _reset: () => { cached = null; } };
