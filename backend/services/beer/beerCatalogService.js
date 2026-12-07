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

const SEARCH_LIMIT = 25;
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

/** The venues that have a tap list, with how many beers are on now. */
async function tapVenues({ db = getFirestore() } = {}) {
  const ids = TAP_LIST_SOURCES.map(s => s.globalPlaceId);
  if (!ids.length) return [];
  const snaps = await db.getAll(...ids.map(id => db.collection(COLLECTIONS.TAP_LISTS).doc(id)));
  return snaps
    .filter(s => s.exists && s.data().onTapCount)
    .map(s => {
      const source = TAP_LIST_SOURCES.find(x => x.globalPlaceId === s.id);
      const d = s.data();
      return { globalPlaceId: s.id, name: source ? source.name : null, onTapCount: d.onTapCount, changedAt: d.changedAt || null };
    });
}

/** What's on tap at a venue now, newest arrivals first. */
async function tapsAt(globalPlaceId, { db = getFirestore(), now = Date.now() } = {}) {
  if (!globalPlaceId || typeof globalPlaceId !== 'string') throw new ServiceError(400, 'bad_place', 'Pick a place.');
  const listSnap = await db.collection(COLLECTIONS.TAP_LISTS).doc(globalPlaceId).get();
  if (!listSnap.exists) return { globalPlaceId, taps: [], changedAt: null };
  const changedAt = listSnap.data().changedAt || null;
  const cached = tapCache.get(globalPlaceId);
  if (cached && cached.changedAt === changedAt && now - cached.at < LIST_CACHE_MS) {
    return { globalPlaceId, taps: cached.taps, changedAt };
  }
  const snap = await db.collection(COLLECTIONS.TAP_LIST_ITEMS)
    .where('globalPlaceId', '==', globalPlaceId)
    .where('onTap', '==', true)
    .get();
  const taps = snap.docs.map(d => tapRow(d.data()))
    .sort((a, b) => String(b.firstSeenAt || '').localeCompare(String(a.firstSeenAt || '')) || a.name.localeCompare(b.name));
  tapCache.set(globalPlaceId, { changedAt, at: now, taps });
  return { globalPlaceId, taps, changedAt };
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
  return {
    beer: beerView(snap.id, snap.data()),
    onTapAt: onTap.docs.map(d => {
      const item = d.data();
      const source = TAP_LIST_SOURCES.find(s => s.globalPlaceId === item.globalPlaceId);
      return { globalPlaceId: item.globalPlaceId, name: source ? source.name : null, menu: item.menu || null, pours: item.pours || [] };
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

module.exports = { tapVenues, tapsAt, beer, search, tapRow, beerView, _tapCache: tapCache };
