// backend/services/globalPlaceSearch.js
//
// Name-word prefix search over the shared venue catalog (globalPlaces).
// Every doc carries `searchTokens` (prefixes of each word in the name), so
// "bak" finds "Test Bakery" and "pizza" finds "Colvitto's Pizza & Bakery".
// Firestore allows one array-contains per query: anchor on the longest token
// and check the rest in memory. With an origin the search is distance-first
// (geohash cells around it, index searchTokens+geohash / category+geohash);
// without one, quality-ranked.
//
// Shared by the catalog search (GET /places/global/search) and the network
// search (GET /network/places/search) — the latter answers "which of the
// venues matching this text has someone in my network saved?" with one
// indexed read instead of a request per circle (Wes, 2026-10-28).
const geofire = require('geofire-common');
const { getFirestore } = require('../config/firebase');
const { GLOBAL_COLLECTIONS } = require('../models/GlobalPlace');
const { serializeQuerySnapshot } = require('../models/FirestoreModels');

const { queryTokens, anchorToken, hasAllTokens, foldText, words: nameWordsOf } = require('../utils/searchTokens');
const placeAliases = require('./search/placeAliases');
const { nameMatchesLoosely } = require('./search/fuzzyWords');

const tokenize = (query) => queryTokens(query);

const coordsOf = (place) => {
  const coords = place.location && place.location.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) return null;
  const [lng, lat] = coords;
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  return { lat, lng };
};

/** Great-circle distance in km, or Infinity when the place has no point. */
const distanceKm = (place, lat, lng) => {
  const c = coordsOf(place);
  return c ? geofire.distanceBetween([lat, lng], [c.lat, c.lng]) : Infinity;
};

/** Merged-away and deleted venues keep their tokens; search must not show them. */
// A place waiting for (or refused) approval shows only to its savers
const isLive = (place) => !place.deletedAt && !place.mergedInto
  && !require('./placeApproval').isHiddenVenue(place);

const stripInternal = ({ searchTokens, kindTokens, nameLower, geohash, ...rest }) => rest; // eslint-disable-line no-unused-vars

/** A query word is in the venue's name or in what it is */
const hasAllTokensAnywhere = (place, tokens) => {
  const set = new Set([...(place.searchTokens || []), ...(place.kindTokens || [])]);
  return tokens.every((t) => set.has(t));
};

// Reads per geohash cell. A cell holds the venues whose names contain the
// anchor word near the origin — tiny in practice; the cap bounds a dense
// metro with a one-letter query.
const MAX_PER_CELL = 300;

/**
 * Distance-first: "pizza near me" asks each geohash cell around the origin
 * for venues whose name holds the anchor word (index searchTokens+geohash),
 * or that are in the category (index category+geohash). The old path took the
 * platform-wide top-N by quality and only THEN cut to the radius, so as the
 * catalog grew, local results fell out of the window.
 */
async function geoSearch(db, { tokens, category, lat, lng, radiusKm, limit, field = 'searchTokens', anchorOverride = null, keep = null }) {
  const bounds = geofire.geohashQueryBounds([lat, lng], radiusKm * 1000);
  const anchor = anchorOverride || (tokens.length > 0 ? anchorToken(tokens) : null);
  const perCell = Math.min(Math.max(limit, 1), MAX_PER_CELL);
  const snaps = await Promise.all(bounds.map(([start, end]) => {
    let q = db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES);
    q = anchor ? q.where(field, 'array-contains', anchor) : q.where('category', '==', category);
    return q.orderBy('geohash').startAt(start).endAt(end).limit(perCell).get();
  }));
  const seen = new Set();
  const out = [];
  for (const snap of snaps) {
    for (const place of serializeQuerySnapshot(snap)) {
      if (seen.has(place.id)) continue;
      seen.add(place.id);
      if (!isLive(place)) continue;
      if (keep ? !keep(place) : (tokens.length > 1 && !hasAllTokens(place.searchTokens, tokens))) continue;
      if (anchor && category && category !== 'all' && place.category !== category) continue;
      const km = distanceKm(place, lat, lng);
      if (km > radiusKm) continue;
      out.push({ place, km });
    }
  }
  // Nearest first; equal distances (same building) by quality
  out.sort((a, b) => (a.km - b.km) || ((b.place.qualityScore || 0) - (a.place.qualityScore || 0)));
  return out.map(entry => entry.place);
}

/** Quality-ranked token/category query — no origin, or nothing nearby. */
async function qualitySearch(db, { tokens, category, limit, offset, field = 'searchTokens', anchorOverride = null, keep = null }) {
  let q = db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES);
  if (category && category !== 'all') q = q.where('category', '==', category);
  const anchor = anchorOverride || (tokens.length > 0 ? anchorToken(tokens) : null);
  if (anchor) q = q.where(field, 'array-contains', anchor);
  q = q.orderBy('qualityScore', 'desc').limit(limit);
  if (offset > 0) q = q.offset(offset);
  let places = serializeQuerySnapshot(await q.get()).filter(isLive);
  if (keep) places = places.filter(keep);
  else if (tokens.length > 1) places = places.filter(place => hasAllTokens(place.searchTokens, tokens));
  return places;
}

/**
 * One way of matching (by name, by what the place is, by a close spelling):
 * nearest-first around an origin, else by quality. `field` is the token
 * list the anchor is looked up in; `keep` decides each candidate.
 */
async function searchBy(db, { tokens, lat, lng, radiusKm, limit, field, anchorOverride, keep }) {
  const hasOrigin = Number.isFinite(lat) && Number.isFinite(lng);
  if (hasOrigin) {
    const near = await geoSearch(db, { tokens, lat, lng, radiusKm, limit, field, anchorOverride, keep });
    if (near.length > 0) return near.map(stripInternal);
  }
  let places = (await qualitySearch(db, { tokens, limit, offset: 0, field, anchorOverride, keep })).map(stripInternal);
  if (hasOrigin) {
    places = places.map((place) => ({ place, km: distanceKm(place, lat, lng) }))
      .filter((e) => e.km <= radiusKm).sort((a, b) => a.km - b.km).map((e) => e.place);
  }
  return places;
}

/**
 * @param {object} opts
 * @param {string} [opts.query]     free text; empty = no text filter
 * @param {string} [opts.category]  exact category, 'all'/empty = any
 * @param {number} [opts.lat] @param {number} [opts.lng]  origin; both present = radius cut + nearest-first
 * @param {number} [opts.radiusKm]  default 50
 * @param {number} opts.limit       max venues to consider (per geohash cell with an origin)
 * @param {number} [opts.offset]
 * @param {object} [opts.db]        injectable for tests
 * @returns {Promise<object[]>} serialized venues without the internal search fields
 */
async function searchGlobalPlaces({ query, category, lat, lng, radiusKm = 50, limit, offset = 0, db = getFirestore() }) {
  const tokens = tokenize(query);
  const hasOrigin = Number.isFinite(lat) && Number.isFinite(lng);
  const maxKm = Number.isFinite(radiusKm) ? radiusKm : 50;
  const hasCategory = Boolean(category && category !== 'all');

  if (hasOrigin && (tokens.length > 0 || hasCategory)) {
    const near = await geoSearch(db, { tokens, category, lat, lng, radiusKm: maxKm, limit });
    if (near.length > 0) {
      return near.slice(offset, offset + limit).map(stripInternal);
    }
    // Nothing with a geohash nearby (a venue not yet stamped): the old path
  }

  let places = await qualitySearch(db, { tokens, category, limit, offset });
  places = places.map(stripInternal);
  if (hasOrigin) {
    places = places
      .map(place => ({ place, km: distanceKm(place, lat, lng) }))
      .filter(entry => entry.km <= maxKm)
      .sort((a, b) => a.km - b.km)
      .map(entry => entry.place);
  }
  return places;
}

// The words a person uses for WHAT a place is, mirrored from the app's
// category display names and group titles (ios Models/Place.swift,
// PlaceCategoryGroup.swift) — the home search matches saved places on these
// too, so "coffee" lists the cafés. Keys are folded (accents off, singular).
const CATEGORY_WORDS = {
  restaurant: ['restaurant'], food: ['restaurant'],
  cafe: ['cafe'], coffee: ['cafe'],
  bar: ['bar'], drink: ['bar'],
  hotel: ['hotel'],
  retail: ['retail'], shopping: ['retail'],
  service: ['service'],
  attraction: ['attraction'],
  entertainment: ['entertainment'], fun: ['entertainment'],
  healthcare: ['healthcare'], health: ['healthcare'],
  fitness: ['fitness'],
  education: ['education'], learning: ['education'],
  outdoor: ['outdoor'],
  transport: ['transport'], transit: ['transport'],
  finance: ['finance'],
  home: ['home'], work: ['work'], other: ['other']
};
const singular = (word) => (word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word);

/**
 * The category ids a query names, when EVERY word of it is a category word
 * ("coffee", "bars", "food"). Mixed queries ("coffee shop") are name searches.
 */
function categoriesNamedBy(query) {
  const words = tokenize(foldText(String(query || '')));
  if (words.length === 0) return [];
  const sets = words.map(word => CATEGORY_WORDS[singular(word)] || CATEGORY_WORDS[word]);
  if (sets.some(set => !set)) return [];
  return [...new Set(sets.flat())];
}

/** Catalog venues in the given categories, same radius/sort rules as the text search. */
async function searchGlobalPlacesByCategories({ categories, lat, lng, radiusKm = 50, limit, db }) {
  const perCategory = await Promise.all(
    categories.map(category => searchGlobalPlaces({ category, lat, lng, radiusKm, limit, db }))
  );
  return perCategory.flat();
}

// Fewer than this many good matches: also try close spellings
const TYPO_WHEN_FEWER_THAN = 5;

/**
 * Search anything in the box (Wes, 2026-12-19), all free, our own catalog:
 *   1. the name (and initials, and the owner's nicknames): "usps", "finders"
 *   2. a well-known nickname's real name: "bofa" → Bank of America
 *   3. what the place is: "pharmacy", "gas", "brunch", "coffee"
 *   4. a close spelling, only when the above found little: "starbuks"
 * Each group nearest-first; a place appears once, in its best group, and
 * says how it matched (`matchKind`: name | alias | kind | typo).
 */
async function searchGlobalPlacesForText({ query, lat, lng, radiusKm = 50, limit, db = getFirestore() }) {
  const tokens = tokenize(query);
  if (tokens.length === 0) return [];
  const categories = categoriesNamedBy(query);
  const aliasName = placeAliases.expand(query);
  const aliasTokens = aliasName ? tokenize(aliasName) : [];
  const kindKeep = (place) => hasAllTokensAnywhere(place, tokens);
  const [byName, byAlias, byKind, byCategory] = await Promise.all([
    searchGlobalPlaces({ query, lat, lng, radiusKm, limit, db }),
    aliasTokens.length ? searchBy(db, { tokens: aliasTokens, lat, lng, radiusKm, limit, field: 'searchTokens' }) : Promise.resolve([]),
    searchBy(db, { tokens, lat, lng, radiusKm, limit, field: 'kindTokens', keep: kindKeep }).catch((error) => {
      console.error('[search] by kind failed:', error.message); return [];
    }),
    categories.length > 0
      ? searchGlobalPlacesByCategories({ categories, lat, lng, radiusKm, limit, db })
      : Promise.resolve([])
  ]);

  const seen = new Set();
  const groups = [];
  const take = (places, matchKind) => {
    const fresh = [];
    for (const place of places) {
      if (seen.has(place.id)) continue;
      seen.add(place.id);
      fresh.push({ ...place, matchKind });
    }
    groups.push(fresh);
  };
  // A name with every typed word as a whole word ("Gas Station" for "gas")
  // or as its initials beats one that only starts with the letters
  // ("Gastrolounge"): those go after what-it-is matches
  const wholeWords = (place) => {
    const nameWords = nameWordsOf(place.name);
    const initials = require('../utils/searchTokens').nameInitials(place.name);
    return tokens.every((t) => nameWords.includes(t) || initials.includes(t));
  };
  take(byName.filter(wholeWords), 'name');
  take(byAlias, 'alias');
  take([...byKind, ...byCategory], 'kind');
  take(byName, 'name');

  // Close spellings: anchor on the longest word's first three letters (every
  // name word prefix is indexed), then keep names within a typo or two
  const found = groups.reduce((n, g) => n + g.length, 0);
  const longest = anchorToken(tokens);
  if (found < TYPO_WHEN_FEWER_THAN && longest.length >= 4) {
    const keep = (place) => nameMatchesLoosely(tokens, nameWordsOf(place.name));
    const byTypo = await searchBy(db, { tokens, lat, lng, radiusKm, limit, field: 'searchTokens', anchorOverride: longest.slice(0, 3), keep })
      .catch((error) => { console.error('[search] typo pass failed:', error.message); return []; });
    take(byTypo, 'typo');
  }

  const hasOrigin = Number.isFinite(lat) && Number.isFinite(lng);
  return groups.flatMap((g) => (hasOrigin ? g.sort((a, b) => distanceKm(a, lat, lng) - distanceKm(b, lat, lng)) : g));
}

module.exports = { searchGlobalPlaces, searchGlobalPlacesForText, categoriesNamedBy, tokenize };
