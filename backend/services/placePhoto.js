const { getFirestore } = require('../config/firebase');
const { COLLECTIONS } = require('../models/FirestoreModels');

// The one picture an activity row shows for a place.
//
// Photos arrive in two shapes — a bare URL string (save records) or an
// attributed object `{ id, url, … }` (venue records) — and the check-in path
// only understood strings, so a venue whose photos were all attributed gave
// every check-in there a blank thumbnail (Joey at Walmart, 2026-09-30).
// Raw Google Places photo URLs are skipped: those bill per render.

const isUsable = (url) => typeof url === 'string' && url.length > 0 && !url.includes('maps.googleapis.com');

const urlOf = (photo) => {
  if (typeof photo === 'string') return photo;
  return (photo && typeof photo.url === 'string') ? photo.url : null;
};

/** A raw Google Places photo link (bills per render and carries our API key), in either shape. */
const isGooglePhotoLink = (photo) => {
  const url = urlOf(photo);
  return !!url && (url.includes('maps.googleapis.com') || url.includes('photoreference='));
};

/** First usable URL in a photos array of either shape, or null. */
const firstPhotoUrl = (photos) => {
  for (const photo of Array.isArray(photos) ? photos : []) {
    const url = urlOf(photo);
    if (isUsable(url)) return url;
  }
  return null;
};

/**
 * A venue record's picture: its cover, else the first photo everyone may see
 * (removed and private library entries never stand in for a cover).
 */
const venuePhotoUrl = (venue) => {
  if (!venue) return null;
  if (isUsable(venue.coverPhotoUrl)) return venue.coverPhotoUrl;
  // Required here, not at the top: placePhotoService is a much bigger module
  const { canSee } = require('./placePhotoService');
  return firstPhotoUrl((Array.isArray(venue.photos) ? venue.photos : []).filter((photo) => canSee(photo, null)));
};

/**
 * THE picture of a place on an activity row, an email or a card: the place's
 * cover (Wes, 2026-12-01: "activity feed images should be the cover image
 * for a place"). A save's own photos are the last resort, for a place whose
 * venue record has no picture at all: they can hold photos long since taken
 * out of the place's library, and one of those led a Wooden Robot check-in.
 * Pure.
 */
const placePictureUrl = ({ save = null, venue = null } = {}) =>
  venuePhotoUrl(venue) || (save ? firstPhotoUrl(save.photos) : null);

/**
 * The picture for a save: its venue's cover, falling back to the save's own
 * photo (placePictureUrl). Pass whatever is at
 * hand: `save` (already-loaded data) or `placeId`, and/or `globalPlaceId`
 * (used when the save hasn't been linked to its venue yet). Never throws.
 */
const resolvePlacePhoto = async ({ placeId = null, save = null, globalPlaceId = null } = {}) => {
  const db = getFirestore();
  try {
    let data = save;
    if (!data && placeId) {
      const doc = await db.collection(COLLECTIONS.PLACES).doc(placeId).get();
      data = doc.exists ? doc.data() : null;
    }
    const venueId = (data && data.globalPlaceId) || globalPlaceId;
    const venue = venueId ? await db.collection('globalPlaces').doc(venueId).get() : null;
    return placePictureUrl({ save: data, venue: venue && venue.exists ? venue.data() : null });
  } catch (e) {
    console.error('⚠️ resolvePlacePhoto failed:', e.message);
    return null;
  }
};

module.exports = { firstPhotoUrl, venuePhotoUrl, placePictureUrl, resolvePlacePhoto, urlOf, isGooglePhotoLink };
