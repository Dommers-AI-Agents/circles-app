// backend/services/feed/visitChainLookup.js
//
// The reads behind visitChains: for the check-ins on a page, one person's
// visits at that place (by venue id and by save id, newest first), passed
// through the caller's visibility gate so a card never counts or folds into
// a visit the viewer may not see. One small query per person+place on the
// page, not per row. Indexes: activities (actorId, type,
// metadata.globalPlaceId, timestamp desc) and (actorId, type,
// metadata.placeId, timestamp desc) in the root firestore.indexes.json.
const { getFirestore } = require('../../config/firebase');
const { COLLECTIONS, serializeQuerySnapshot } = require('../../models/FirestoreModels');
const chains = require('./visitChains');

/** Visits read per person+place: enough for months of daily visits */
const VISITS_READ = 60;

const groupKey = (row) => `${row.actorId}|${chains.venueIds(row).sort().join('|')}`;

/**
 * Judge the page's check-ins. `rows`: the candidates (any types; only
 * check-ins are judged). `visible(rows)`: the viewer's gate over raw rows.
 * Returns the judgement Map from visitChains.judge. A read that fails
 * leaves its rows as plain, unfolded cards.
 */
async function judgeCheckIns(rows, { visible, db = getFirestore(), limit = VISITS_READ } = {}) {
  const checkIns = (rows || []).filter((r) => chains.isCheckIn(r) && chains.venueIds(r).length > 0 && r.actorId);
  if (checkIns.length === 0) return new Map();

  const groups = new Map();
  for (const row of checkIns) {
    const key = groupKey(row);
    if (!groups.has(key)) groups.set(key, { actorId: String(row.actorId), ids: chains.venueIds(row) });
  }

  const visitsByKey = new Map();
  await Promise.all([...groups.entries()].map(async ([key, { actorId, ids }]) => {
    const m = checkIns.find((r) => groupKey(r) === key).metadata || {};
    const fields = [];
    if (m.globalPlaceId) fields.push(['metadata.globalPlaceId', m.globalPlaceId]);
    if (m.placeId) fields.push(['metadata.placeId', m.placeId]);
    try {
      const snaps = await Promise.all(fields.map(([field, value]) => db.collection(COLLECTIONS.ACTIVITIES)
        .where('actorId', '==', actorId)
        .where('type', '==', 'check_in')
        .where(field, '==', value)
        .orderBy('timestamp', 'desc')
        .limit(limit)
        .get()));
      const byId = new Map();
      let capped = false;
      for (const snap of snaps) {
        if (snap.size >= limit) capped = true;
        for (const row of serializeQuerySnapshot(snap)) byId.set(String(row._id || row.id), row);
      }
      const seen = visible([...byId.values()]);
      visitsByKey.set(key, { visits: seen.sort((a, b) => chains.timeOf(b) - chains.timeOf(a)), capped, ids });
    } catch (error) {
      console.error(`[visit-chains] read failed for ${actorId}: ${error.message}`);
      visitsByKey.set(key, null);
    }
  }));

  const judgeable = checkIns.filter((r) => visitsByKey.get(groupKey(r)));
  return chains.judge(judgeable, (row) => visitsByKey.get(groupKey(row)));
}

module.exports = { VISITS_READ, judgeCheckIns };
