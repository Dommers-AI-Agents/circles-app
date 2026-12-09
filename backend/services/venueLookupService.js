// Tapping a place in search makes it a FavCircles venue (Wes, 2026-12-09:
// "If someone searches for a place and taps it, we should look the place up
// and save it as a global place even if it's not saved"). The app then opens
// a real place page for it, and a later Save links to this record and
// inherits its photos, hours and rating instead of starting bare.
//
// Cost: at most one Google lookup per venue new to FavCircles (or a bare one
// not tried in LOOKUP_RETRY_DAYS). A venue we already have, or one with a
// Google id, costs nothing. Parallel taps of the same place make one record.
const crypto = require('crypto');
const { getFirestore } = require('../config/firebase');
const { GLOBAL_COLLECTIONS, geohashForLocation, createAttributedPhoto } = require('../models/GlobalPlace');
const { ServiceError } = require('../utils/serviceError');
const { words: searchWords } = require('../utils/searchTokens');
const { newId } = require('../utils/ids');

const LOOKUP_CLAIMS = 'venueLookupClaims';
const LOOKUP_RETRY_DAYS = 30;
const isAlreadyExists = (error) => error && (error.code === 6 || /ALREADY_EXISTS/i.test(String(error.message)));

/** "Name|geohash-8": the same place tapped twice claims the same key. Pure. */
function claimKey(name, location) {
  const raw = `${searchWords(name).join(' ')}|${(geohashForLocation(location) || '').slice(0, 8)}`;
  return crypto.createHash('sha1').update(raw).digest('hex');
}

/** A GeoJSON point from { coordinates: [lng, lat] } or { lat, lng }; null when unusable. Pure. */
function pointOf(input) {
  if (!input) return null;
  const coords = Array.isArray(input.coordinates) ? input.coordinates : [input.lng, input.lat];
  const [lng, lat] = coords.map(Number);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  if (lat === 0 && lng === 0) return null;
  return { type: 'Point', coordinates: [lng, lat] };
}

function deps(overrides = {}) {
  const resolver = require('./globalPlaceResolver');
  return {
    db: overrides.db || getFirestore(),
    findVenueByGooglePlaceId: overrides.findVenueByGooglePlaceId || resolver.findVenueByGooglePlaceId,
    findCanonicalByNameAndLocation: overrides.findCanonicalByNameAndLocation || resolver.findCanonicalByNameAndLocation,
    createGlobalPlaceFromDetails: overrides.createGlobalPlaceFromDetails || resolver.createGlobalPlaceFromDetails,
    enrichSaveFromGoogle: overrides.enrichSaveFromGoogle || require('./googleEnrichment').enrichSaveFromGoogle,
    appendPhoto: overrides.appendPhoto || require('./placePhotoService').append,
    hasVisiblePhotos: overrides.hasVisiblePhotos || require('./placePhotoService').hasVisiblePhotos,
    now: overrides.now || (() => new Date())
  };
}

const recentlyTried = (venue, now) => {
  const at = venue && venue.googleLookupAt ? Date.parse(venue.googleLookupAt) : NaN;
  return Number.isFinite(at) && now.getTime() - at < LOOKUP_RETRY_DAYS * 86400000;
};

/**
 * Find or make the venue for a place picked from a map source.
 * input: { name, address, location|lat+lng, googlePlaceId?, applePoiCategory?,
 *          applePlaceId?, appleMatched?, category?, phone?, website? }
 * Returns { globalPlaceId, created }.
 */
async function lookupVenue(input = {}, overrides = {}) {
  const d = deps(overrides);
  const name = String(input.name || '').trim();
  const location = pointOf(input.location || input);
  const googlePlaceId = input.googlePlaceId ? String(input.googlePlaceId) : null;
  if (!name) throw new ServiceError(400, 'NAME_REQUIRED', 'name is required');
  if (!location) throw new ServiceError(400, 'LOCATION_REQUIRED', 'A location is required');
  // Only places a map knows: a typed name is the Add Place form's job, where
  // the approval queue sees it ([[place-approval-queue]])
  const fromAMap = googlePlaceId || input.applePlaceId || input.applePoiCategory || input.appleMatched === true;
  if (!fromAMap) throw new ServiceError(400, 'NOT_A_MAP_PLACE', 'Only places from Apple Maps or Google can be looked up');

  // 1. Already ours
  if (googlePlaceId) {
    const holder = await d.findVenueByGooglePlaceId(googlePlaceId);
    if (holder) return { globalPlaceId: holder.id, created: false };
  }
  const existing = await d.findCanonicalByNameAndLocation(name, location, null, { googlePlaceId });
  if (existing) {
    const venue = existing.data() || {};
    if (!venue.googlePlaceId && !recentlyTried(venue, d.now())) {
      // A bare record: fill it once now (upgrades in place)
      return { globalPlaceId: await enrichNewOrBare(d, existing.id, { name, address: input.address, location }), created: false };
    }
    return { globalPlaceId: existing.id, created: false };
  }

  // 2. New to us: one record however many taps race here
  const claim = d.db.collection(LOOKUP_CLAIMS).doc(claimKey(name, location));
  try {
    await claim.create({ createdAt: d.now().toISOString() });
  } catch (error) {
    if (!isAlreadyExists(error)) throw error;
    const joined = await waitForClaimed(d, claim);
    if (joined) return { globalPlaceId: joined, created: false };
  }
  const { resolvedId } = await d.createGlobalPlaceFromDetails({
    name,
    address: input.address || '',
    location,
    category: input.category || 'other',
    phone: input.phone || null,
    website: input.website || null,
    applePoiCategory: input.applePoiCategory || null,
    googlePlaceId
  });
  await claim.set({ globalPlaceId: resolvedId, createdAt: d.now().toISOString() });
  if (googlePlaceId) return { globalPlaceId: resolvedId, created: true };
  return { globalPlaceId: await enrichNewOrBare(d, resolvedId, { name, address: input.address, location }), created: true };
}

/** The venue another tap is making, or null when it never appeared */
async function waitForClaimed(d, claim, { tries = 20, delayMs = 150 } = {}) {
  for (let i = 0; i < tries; i++) {
    const { globalPlaceId } = (await claim.get()).data() || {};
    if (globalPlaceId) {
      const venue = await d.db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(globalPlaceId).get();
      if (venue.exists) return globalPlaceId;
    }
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return null;
}

/**
 * Google's listing for a bare venue: the save path's enrichment (which
 * upgrades the bare record in place: Google id, rating, hours, description,
 * shared details, category), plus its photo into the venue's library.
 * Returns the venue id to open, which is Google's existing holder when the
 * listing already belongs to another record (the bare one is merged into it).
 */
async function enrichNewOrBare(d, venueId, { name, address, location }) {
  const ref = d.db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(venueId);
  const before = (await ref.get()).data() || {};
  const placeData = { name, address: address || before.address || '', location, photos: [] };
  const found = await d.enrichSaveFromGoogle(placeData, { mustMatchName: true });
  await ref.update({ googleLookupAt: d.now().toISOString() });
  if (!found || !placeData.googlePlaceId) return venueId;

  const holder = await d.findVenueByGooglePlaceId(placeData.googlePlaceId);
  if (holder && holder.id !== venueId) {
    // Google's listing is another record: that one is the venue
    if (!before.legacyPlaceIds || before.legacyPlaceIds.length === 0) {
      await ref.update({ mergedInto: holder.id, deletedAt: d.now().toISOString() });
    }
    return holder.id;
  }
  if (!d.hasVisiblePhotos(before.photos) && Array.isArray(placeData.photos)) {
    for (const url of placeData.photos.slice(0, 1)) {
      if (typeof url !== 'string' || !url) continue;
      await d.appendPhoto(venueId, createAttributedPhoto({ id: newId(), url, uploadedBy: null, uploadedByName: null, source: 'google_places' }))
        .catch((e) => console.warn(`⚠️ [VenueLookup] photo not added to ${venueId}:`, e.message));
    }
  }
  return venueId;
}

module.exports = { lookupVenue, claimKey, pointOf, LOOKUP_CLAIMS };
