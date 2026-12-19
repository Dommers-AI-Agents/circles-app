// backend/services/search/searchIndexRefresh.js
//
// Keeps each venue's search fields current: `searchTokens` (name, initials,
// the owner's nicknames) and `kindTokens` (what the place is). A dozen code
// paths write a venue's name, types or category (Google enrichment, imports,
// the category sweep, owner edits); rather than each remembering to rebuild
// the tokens, this sweep compares and fixes. New venues get both on create
// (models/GlobalPlace). Scheduled every 6 hours (/api/tasks/search-index-refresh).
const { getFirestore } = require('../../config/firebase');
const { GLOBAL_COLLECTIONS } = require('../../models/GlobalPlace');
const { buildVenueSearchTokens } = require('../../utils/searchTokens');
const { kindTokens } = require('./venueKinds');

const FIELDS = ['name', 'aliases', 'googleData.serves', 'googleTypes', 'googlePrimaryType', 'applePoiCategory', 'category', 'subcategory', 'searchTokens', 'kindTokens'];
const PAGE = 500;

const sameSet = (a, b) => {
  const x = new Set(a || []); const y = new Set(b || []);
  if (x.size !== y.size) return false;
  for (const v of x) if (!y.has(v)) return false;
  return true;
};

/** The search fields a venue should have; only those that differ from what it has */
function patchFor(venue) {
  const patch = {};
  const tokens = buildVenueSearchTokens(venue.name, venue.aliases);
  // Only ever ADD name tokens here: a writer may have indexed something we can't rebuild
  const missing = tokens.filter((t) => !(venue.searchTokens || []).includes(t));
  if (missing.length) patch.searchTokens = [...new Set([...(venue.searchTokens || []), ...tokens])];
  const kinds = kindTokens(venue);
  if (!sameSet(kinds, venue.kindTokens)) patch.kindTokens = kinds;
  return patch;
}

async function sweep({ db = getFirestore(), dryRun = false } = {}) {
  const counts = { venues: 0, updated: 0, kinds: 0, names: 0 };
  let last = null;
  for (;;) {
    let q = db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).orderBy('__name__').select(...FIELDS).limit(PAGE);
    if (last) q = q.startAfter(last);
    const snap = await q.get();
    if (snap.empty) break;
    const batch = db.batch(); let inBatch = 0;
    for (const doc of snap.docs) {
      counts.venues += 1;
      const patch = patchFor(doc.data());
      if (!Object.keys(patch).length) continue;
      counts.updated += 1;
      if (patch.kindTokens) counts.kinds += 1;
      if (patch.searchTokens) counts.names += 1;
      if (!dryRun) { batch.update(doc.ref, patch); inBatch += 1; }
    }
    if (inBatch) await batch.commit();
    last = snap.docs[snap.docs.length - 1];
    if (snap.size < PAGE) break;
  }
  return counts;
}

module.exports = { patchFor, sweep };
