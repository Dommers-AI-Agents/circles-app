// backend/services/everyoneRoster.js
//
// The few fields of every account that "People on FavCircles" (Discover's
// See all) ranks by. It used to be read from the whole `users` collection on
// every request; the list is the same whoever asks, so it is read once every
// few minutes and shared. Who a viewer may see (blocked, connected, hidden)
// is still decided per request by the caller.
const { getFirestore } = require('../config/firebase');
const { COLLECTIONS } = require('../models/FirestoreModels');
const { HIDDEN_ACCOUNT_FIELDS } = require('./hiddenAccounts');
const { sharedCache } = require('../utils/sharedCache');

const ROSTER_FIELDS = ['createdAt', 'lastActive', 'lastKnownLocation', 'assumedLocation', ...HIDDEN_ACCOUNT_FIELDS];
const cache = sharedCache({ ttlMs: 5 * 60 * 1000, max: 1 });

/** Every account as `{ id, data }` (ROSTER_FIELDS only). */
function everyoneRoster({ db = getFirestore(), now = Date.now() } = {}) {
  return cache.get('all', async () => {
    const snap = await db.collection(COLLECTIONS.USERS).select(...ROSTER_FIELDS).get();
    return snap.docs.map((d) => ({ id: d.id, data: d.data() }));
  }, now);
}

module.exports = { everyoneRoster, ROSTER_FIELDS, _cache: cache };
