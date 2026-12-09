// services/profilePrivacy.js
//
// Public vs private profiles (Wes, 2026-11-02), like Instagram:
//   * A PUBLIC profile (the default) shows its public-tier circles, places and
//     moments to anyone who opens it — that is how people decide to follow.
//   * A PRIVATE profile shows them only to followers and connections; anyone
//     else sees the name, photo and counts, and following needs approval
//     (services/followRequestService.js).
// Either way, updates (the activity feed) reach only followers and
// connections — see services/activityPrivacy.js.
//
// `users.profilePrivate === true` is the stored flag. visibility.canViewAtTier
// is synchronous and runs thousands of times a request, so the private
// accounts are held in memory: loaded once before the first request
// (`ready()`, awaited by middleware in server.js), refreshed every minute from
// one shared record, and updated at once on this instance when someone flips
// the switch. Another instance catches up within REFRESH_MS. Private accounts are few, so the set
// stays small.
//
// Until the first load succeeds every account is treated as private — a
// stranger briefly seeing less is the safe direction.

// Firestore modules are required inside load(): FirestoreModels reaches
// visibility.js, which requires this file at load time.
const { normalizeUserId } = require('./idService');

const REFRESH_MS = 60 * 1000;
// One shared record holds the list (capacity audit, 2026-12-09). Every
// instance used to run the users query itself every minute, which bills one
// read per private account per instance per minute: 100 instances and 10,000
// private accounts is 1.4 billion reads a day with nobody using the app. Now
// each refresh is one read; the users query runs only when the record is
// missing or a day old, and whoever runs it rewrites the record.
const SHARED = { collection: 'systemState', doc: 'privateProfiles' };
const REBUILD_AFTER_MS = 24 * 60 * 60 * 1000;

let privateIds = null;          // Set of normalized ids, null until first load
let loading = null;
let timer = null;

const sharedRef = (db) => db.collection(SHARED.collection).doc(SHARED.doc);

/** Is the shared record usable as it stands? (pure) */
function sharedIsFresh(data, now = Date.now()) {
  return !!data && Array.isArray(data.ids) && Number(data.rebuiltAt) > 0
    && now - Number(data.rebuiltAt) < REBUILD_AFTER_MS;
}

async function rebuild(db, seenUpdatedAt = null) {
  const { COLLECTIONS } = require('../models/FirestoreModels');
  const snap = await db.collection(COLLECTIONS.USERS).where('profilePrivate', '==', true).select().get();
  const ids = [...new Set(snap.docs.map((d) => normalizeUserId(d.id)).filter(Boolean))];
  // Write the record only if nobody flipped their switch while the query ran:
  // overwriting then would drop that change from every other instance until
  // the next rebuild. A skipped write just means the next load rebuilds again.
  // The record is a convenience: failing to write it must not fail the load.
  const ref = sharedRef(db);
  db.runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    const current = doc.exists ? (doc.data().updatedAt || null) : null;
    if (current !== seenUpdatedAt) return;
    tx.set(ref, { ids, rebuiltAt: Date.now(), updatedAt: new Date().toISOString() });
  }).catch((e) => console.error('⚠️ profilePrivacy shared record write failed:', e.message));
  return ids;
}

async function load(db = require('../config/firebase').getFirestore()) {
  let ids = null;
  let seenUpdatedAt = null;
  try {
    const doc = await sharedRef(db).get();
    const data = doc.exists ? doc.data() : null;
    seenUpdatedAt = (data && data.updatedAt) || null;
    if (sharedIsFresh(data)) ids = data.ids;
  } catch (e) {
    console.error('⚠️ profilePrivacy shared record read failed:', e.message);
  }
  if (!ids) ids = await rebuild(db, seenUpdatedAt);
  privateIds = new Set(ids.map(normalizeUserId).filter(Boolean));
  return privateIds;
}

/**
 * Someone flipped the switch: apply it here at once and to the shared record,
 * so every other instance has it within REFRESH_MS.
 */
async function recordProfilePrivacy(userId, isPrivate, db = require('../config/firebase').getFirestore()) {
  noteProfilePrivacy(userId, isPrivate);
  const { FieldValue } = require('../config/firebase');
  const id = normalizeUserId(userId);
  try {
    // update, not set: a missing record is rebuilt from the users by the next load
    await sharedRef(db).update({
      ids: isPrivate ? FieldValue.arrayUnion(id) : FieldValue.arrayRemove(id),
      updatedAt: new Date().toISOString()
    });
  } catch (e) {
    console.error('⚠️ profilePrivacy shared record update failed:', e.message);
  }
}

/** Resolves once the set has loaded (retries on the next call after a failure). */
function ready() {
  if (privateIds) return Promise.resolve(privateIds);
  if (!loading) {
    loading = load()
      .catch((e) => { console.error('⚠️ profilePrivacy load failed:', e.message); return null; })
      .finally(() => { loading = null; });
    if (!timer) {
      timer = setInterval(() => { load().catch((e) => console.error('⚠️ profilePrivacy refresh failed:', e.message)); }, REFRESH_MS);
      if (timer.unref) timer.unref();
    }
  }
  return loading;
}

/** Is this account's profile private? Unknown (not loaded yet) counts as private. */
function isPrivateProfile(userId) {
  if (!privateIds) return true;
  return privateIds.has(normalizeUserId(userId));
}

/** Record a change made on this instance so it applies before the next refresh. */
function noteProfilePrivacy(userId, isPrivate) {
  if (!privateIds) return;
  const id = normalizeUserId(userId);
  if (isPrivate) privateIds.add(id); else privateIds.delete(id);
}

/** Express middleware: hold the first requests until the set has loaded (5 s cap). */
function profilePrivacyReady(req, res, next) {
  if (privateIds) return next();
  let done = false;
  const go = () => { if (!done) { done = true; next(); } };
  setTimeout(go, 5000);
  ready().then(go, go);
}

module.exports = {
  isPrivateProfile, noteProfilePrivacy, recordProfilePrivacy, sharedIsFresh, ready, profilePrivacyReady,
  _loadForTests: (db) => load(db),
  _setForTests: (ids) => { privateIds = ids ? new Set([...ids].map(normalizeUserId)) : null; }
};
