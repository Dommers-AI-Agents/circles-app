// backend/services/adminAnalytics/reels.js
//
// Loader for the dashboard's "Reels for You" tab (2026-12-18): reads the last
// 14 days of watch-event batches, the interest profiles, the clips and the
// catalog meta doc (read-only, select() where possible), caches the result
// for 10 minutes, and hands the math to reelsMetrics.js. Test and App Review
// accounts (services/hiddenAccounts) aren't counted, and no person's id is in
// the answer.
const { getFirestore } = require('../../config/firebase');
const { HIDDEN_ACCOUNT_FIELDS, isHiddenAccount } = require('../hiddenAccounts');
const { REEL_INTERESTS, INTEREST_IDS } = require('../../config/reelInterests');
const { healthWarnings } = require('../reels/reelCatalog');
const rm = require('./reelsMetrics');
const { DAY } = require('./metrics');

const CACHE_MS = 10 * 60 * 1000;
const DAYS = 14;
// Bounded reads: newest batches first, so a cap drops the oldest
const MAX_BATCHES = 5000;
const MAX_PROFILES = 5000;
let cache = null; // { at, data }

const db = () => getFirestore();

const batchRow = (doc) => ({
  uid: doc.ref.parent.parent.parent.parent.id, // reelEvents/{uid}/months/{m}/batches/{id}
  createdAt: doc.get('createdAt'),
  events: doc.get('events') || []
});

/**
 * Fast path: one collection-group query (needs the batches.createdAt
 * collection-group index in the root firestore.indexes.json fieldOverrides).
 */
async function batchesByGroup(sinceIso) {
  const snap = await db().collectionGroup('batches').where('createdAt', '>=', sinceIso)
    .orderBy('createdAt', 'desc').limit(MAX_BATCHES + 1).select('createdAt', 'events').get();
  const docs = snap.docs.filter((d) => d.ref.path.startsWith('reelEvents/'));
  return { rows: docs.slice(0, MAX_BATCHES).map(batchRow), capped: snap.docs.length > MAX_BATCHES, path: 'collection-group' };
}

/**
 * Fallback while that index is building or missing: every person with a
 * reelProfiles doc (recordEvents always writes one), their month docs for
 * the window. Collection-scope createdAt indexes exist by default.
 */
async function batchesByPerson(uids, sinceIso, now) {
  const months = [...new Set([sinceIso.slice(0, 7), now.toISOString().slice(0, 7)])];
  const rows = [];
  let capped = false;
  for (let i = 0; i < uids.length && !capped; i += 25) {
    const chunk = uids.slice(i, i + 25);
    const snaps = await Promise.all(chunk.flatMap((uid) => months.map((m) => db().collection('reelEvents').doc(uid)
      .collection('months').doc(m).collection('batches').where('createdAt', '>=', sinceIso).select('createdAt', 'events').get())));
    for (const s of snaps) for (const d of s.docs) rows.push(batchRow(d));
    if (rows.length > MAX_BATCHES) capped = true;
  }
  rows.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return { rows: rows.slice(0, MAX_BATCHES), capped: capped || rows.length > MAX_BATCHES, path: 'per-person' };
}

/** uid → is a real person (not a test, App Review, fake or merged account). */
async function realPeople(uids) {
  const real = new Set();
  const refs = [...new Set(uids)].map((id) => db().collection('users').doc(id));
  for (let i = 0; i < refs.length; i += 300) {
    const docs = await db().getAll(...refs.slice(i, i + 300), { fieldMask: HIDDEN_ACCOUNT_FIELDS });
    for (const d of docs) if (d.exists && !isHiddenAccount(d.data())) real.add(d.id);
  }
  return real;
}

async function load({ fresh = false, now = new Date() } = {}) {
  if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.data;
  // A day of slack so the first New York day of the window is whole
  const sinceIso = new Date(now.getTime() - (DAYS + 1) * DAY).toISOString();
  const [profileSnap, clipSnap, metaDoc] = await Promise.all([
    db().collection('reelProfiles').select('interests').limit(MAX_PROFILES).get(),
    db().collection('reelClips').select('status', 'createdAt', 'location', 'globalPlaceId', 'moderationStatus').get(),
    db().collection('reelCatalog').doc('meta').get()
  ]);
  const profiles = profileSnap.docs.map((d) => ({ uid: d.id, interests: d.get('interests') }));
  let batches;
  try {
    batches = await batchesByGroup(sinceIso);
  } catch (error) {
    // FAILED_PRECONDITION = the collection-group index isn't there (yet)
    if (error.code !== 9 && !/index/i.test(error.message || '')) throw error;
    console.warn('[admin] reels: collection-group index missing, reading per person');
    batches = await batchesByPerson(profiles.map((p) => p.uid), sinceIso, now);
  }
  const real = await realPeople([...profiles.map((p) => p.uid), ...batches.rows.map((b) => b.uid)]);
  const data = {
    batches: batches.rows,
    capped: batches.capped,
    readPath: batches.path,
    profiles,
    profilesCapped: profileSnap.size >= MAX_PROFILES,
    clips: clipSnap.docs.map((d) => d.data()),
    catalogMeta: metaDoc.exists ? metaDoc.data() : null,
    real,
    loadedAt: now.toISOString()
  };
  cache = { at: Date.now(), data };
  return data;
}

async function report({ fresh = false, now = new Date() } = {}) {
  const d = await load({ fresh, now });
  const titles = Object.fromEntries(REEL_INTERESTS.map((i) => [i.id, i.title]));
  const out = rm.reelsReport(d, { now, days: DAYS, isReal: (uid) => d.real.has(uid), interestIds: INTEREST_IDS, titles });
  return {
    ...out,
    catalogWarnings: out.catalog.health ? healthWarnings(out.catalog.health) : [],
    batchesRead: d.batches.length,
    capped: d.capped,
    maxBatches: MAX_BATCHES,
    profilesCapped: d.profilesCapped,
    readPath: d.readPath,
    loadedAt: d.loadedAt
  };
}

module.exports = { report, load, MAX_BATCHES, DAYS };
