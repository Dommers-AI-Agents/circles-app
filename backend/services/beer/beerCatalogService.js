// backend/services/beer/beerCatalogService.js
//
// Brew Journal reads of the shared beer catalog and venue tap lists.
// Search uses utils/searchTokens only (anchored array-contains, rest checked
// in memory) — never a collection scan. A venue's tap list is read once and
// kept in memory until its tapLists doc says it changed, so opening the
// widget doesn't cost ~420 reads per person.
//
// Beer content is alcohol-related: nothing here ever writes to the home
// Activity feed (Wes, 2026-10-01, re-confirmed 2026-12-07).

const { getFirestore } = require('../../config/firebase');
const { COLLECTIONS } = require('../../models/FirestoreModels');
const { queryTokens, anchorToken, hasAllTokens } = require('../../utils/searchTokens');
const { ServiceError } = require('../../utils/serviceError');
const { TAP_LIST_SOURCES } = require('../../config/tapListSources');
const { GLOBAL_COLLECTIONS } = require('../../models/GlobalPlace');

const SEARCH_LIMIT = 25;
const VENUE_LIMIT = 50;
const LIST_CACHE_MS = 10 * 60 * 1000;
const tapCache = new Map(); // globalPlaceId → { changedAt, at, taps }

/** A tap item as the widget lists it (no long text). Pure. */
function tapRow(item) {
  return {
    beerId: item.beerId,
    name: item.name,
    brewery: item.brewery || null,
    breweryCity: item.breweryCity || null,
    style: item.style || null,
    category: item.category || null,
    abv: item.abv ?? null,
    ibu: item.ibu ?? null,
    menu: item.menu || null,
    isLocal: item.isLocal === true,
    pours: item.pours || [],
    firstSeenAt: item.firstSeenAt || null
  };
}

/** A catalog doc as the beer page shows it. Pure. */
function beerView(id, doc) {
  return {
    id,
    name: doc.name,
    brewery: doc.brewery || null,
    breweryCity: doc.breweryCity || null,
    style: doc.style || null,
    category: doc.category || null,
    abv: doc.abv ?? null,
    ibu: doc.ibu ?? null,
    // Shown credited to the brewery; the tasting note is labelled as ours.
    breweryDescription: doc.description || null,
    tastingNote: doc.tastingNote || null,
    ratingsCount: doc.ratingsCount || 0
  };
}

/** Names for venues from their globalPlaces docs (one getAll). */
async function venueNames(ids, { db }) {
  const names = new Map();
  const wanted = [...new Set(ids.filter(Boolean))];
  for (const id of wanted) {
    const source = TAP_LIST_SOURCES.find(s => s.globalPlaceId === id);
    if (source) names.set(id, source.name);
  }
  const missing = wanted.filter(id => !names.has(id));
  if (missing.length) {
    const snaps = await db.getAll(...missing.map(id => db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(id)));
    snaps.forEach(s => { if (s.exists) names.set(s.id, s.data().name || null); });
  }
  return names;
}

/**
 * The venues that have a tap list, with how many beers are on now: the
 * configured Tapi venues plus any store whose owner keeps its own list.
 */
async function tapVenues({ db = getFirestore() } = {}) {
  const ids = TAP_LIST_SOURCES.map(s => s.globalPlaceId);
  const configured = ids.length
    ? await db.getAll(...ids.map(id => db.collection(COLLECTIONS.TAP_LISTS).doc(id)))
    : [];
  const owned = await db.collection(COLLECTIONS.TAP_LISTS)
    .where('onTapCount', '>', 0)
    .limit(VENUE_LIMIT)
    .get();
  const rows = new Map();
  for (const s of [...configured, ...owned.docs]) {
    if (!s.exists || rows.has(s.id)) continue;
    const d = s.data();
    if (!d.onTapCount) continue;
    if (!ids.includes(s.id) && d.source !== 'owner') continue;
    rows.set(s.id, d);
  }
  if (!rows.size) return [];
  const names = await venueNames([...rows.keys()], { db });
  return [...rows.entries()].map(([id, d]) => (
    { globalPlaceId: id, name: names.get(id) || null, onTapCount: d.onTapCount, changedAt: d.changedAt || null }
  ));
}

/** What's on tap at a venue now, newest arrivals first. */
async function tapsAt(globalPlaceId, { db = getFirestore(), now = Date.now() } = {}) {
  if (!globalPlaceId || typeof globalPlaceId !== 'string') throw new ServiceError(400, 'bad_place', 'Pick a place.');
  const listSnap = await db.collection(COLLECTIONS.TAP_LISTS).doc(globalPlaceId).get();
  if (!listSnap.exists) return { globalPlaceId, taps: [], changedAt: null, source: null };
  const changedAt = listSnap.data().changedAt || null;
  const source = listSnap.data().source || null;
  const cached = tapCache.get(globalPlaceId);
  if (cached && cached.changedAt === changedAt && now - cached.at < LIST_CACHE_MS) {
    return { globalPlaceId, taps: cached.taps, changedAt, source };
  }
  const snap = await db.collection(COLLECTIONS.TAP_LIST_ITEMS)
    .where('globalPlaceId', '==', globalPlaceId)
    .where('onTap', '==', true)
    .get();
  const taps = snap.docs.map(d => tapRow(d.data()))
    .sort((a, b) => String(b.firstSeenAt || '').localeCompare(String(a.firstSeenAt || '')) || a.name.localeCompare(b.name));
  tapCache.set(globalPlaceId, { changedAt, at: now, taps });
  return { globalPlaceId, taps, changedAt, source };
}

/** Drop a venue's cached list (an owner just changed it). */
function forgetTaps(globalPlaceId) {
  tapCache.delete(globalPlaceId);
}

/** One beer, plus where it's on tap now. */
async function beer(beerId, { db = getFirestore() } = {}) {
  if (!/^[a-f0-9]{20}$/.test(String(beerId || ''))) throw new ServiceError(400, 'bad_beer', 'That beer link looks wrong.');
  const snap = await db.collection(COLLECTIONS.BEERS).doc(beerId).get();
  if (!snap.exists) throw new ServiceError(404, 'beer_not_found', 'We couldn’t find that beer.');
  const onTap = await db.collection(COLLECTIONS.TAP_LIST_ITEMS)
    .where('beerId', '==', beerId)
    .where('onTap', '==', true)
    .limit(20)
    .get();
  const names = onTap.docs.length ? await venueNames(onTap.docs.map(d => d.data().globalPlaceId), { db }) : new Map();
  return {
    beer: beerView(snap.id, snap.data()),
    onTapAt: onTap.docs.map(d => {
      const item = d.data();
      return { globalPlaceId: item.globalPlaceId, name: names.get(item.globalPlaceId) || null, menu: item.menu || null, pours: item.pours || [] };
    })
  };
}

/** Catalog search by name / brewery / style words. */
async function search(query, { db = getFirestore(), limit = SEARCH_LIMIT } = {}) {
  const tokens = queryTokens(query);
  if (!tokens.length) return [];
  const anchor = anchorToken(tokens);
  const snap = await db.collection(COLLECTIONS.BEERS)
    .where('searchTokens', 'array-contains', anchor)
    .limit(200)
    .get();
  return snap.docs
    .filter(d => hasAllTokens(d.data().searchTokens, tokens))
    .map(d => beerView(d.id, d.data()))
    .sort((a, b) => (b.ratingsCount - a.ratingsCount) || a.name.localeCompare(b.name))
    .slice(0, limit)
    .map(({ breweryDescription, tastingNote, ...row }) => row);
}

module.exports = { tapVenues, tapsAt, forgetTaps, beer, search, tapRow, beerView, _tapCache: tapCache };
