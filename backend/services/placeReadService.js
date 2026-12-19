// backend/services/placeReadService.js
//
// Read-side helpers shared by every endpoint that returns places: venue-field
// overlay from the canonical globalPlaces record, global social data (likes,
// comment counts), addedBy user enrichment, photo normalization and per-place
// visibility. Extracted from firebasePlaceController so other controllers stop
// importing from a controller (which also forced lazy requires to dodge the
// import cycle).
const { getFirestore } = require('../config/firebase');
const { COLLECTIONS, serializeDoc } = require('../models/FirestoreModels');
const { GLOBAL_COLLECTIONS } = require('../models/GlobalPlace');
const { isSameUser } = require('./idService');
const { ensureGlobalPlaceLink } = require('./globalPlaceResolver');
const visibility = require('./visibility');
const { socialLinksOf } = require('./venueSocialLinks');

const db = getFirestore();

// Helper function to normalize photos array for iOS compatibility
const normalizePhotosArray = (place) => {
  if (place.photos && Array.isArray(place.photos)) {
    place.photos = place.photos.map(photo => {
      if (typeof photo === 'string') {
        return photo; // Already a string URL
      } else if (photo && typeof photo === 'object' && photo.url) {
        return photo.url; // Extract URL from object
      }
      return photo; // Keep as-is for any other format
    });
  }
  return place;
};

// Photos belong to the VENUE, not to any one person's save of it: one library
// per place (services/placePhotoService), in the owner's order. Reads serve
// that library as `viewerId` sees it — no removed photos, no one else's
// private ones — then any photo only this save still holds (the pooling
// migration may not have reached it), minus anything the library hides.
const overlayVenuePhotos = (place, venueData, viewerId = null) => {
  const venuePhotos = (venueData && venueData.photos) || [];
  if (venuePhotos.length === 0) return place;
  const placePhotos = require('./placePhotoService');

  const hidden = placePhotos.hiddenUrls(venuePhotos, viewerId);
  const seen = new Set();
  const merged = [];
  [...placePhotos.visiblePhotos(venuePhotos, viewerId), ...(place.photos || [])].forEach((photo) => {
    const url = placePhotos.urlOf(photo);
    if (!url || seen.has(url) || hidden.has(url)) return;
    seen.add(url);
    merged.push(photo);
  });
  place.photos = merged;
  return place;
};

// Venue data owned by the canonical globalPlaces record. Top-level fields map
// 1:1; rating/hours/contact fields live nested under googleData on the record.
const VENUE_TOP_FIELDS = ['name', 'address', 'location', 'category', 'subcategory', 'description'];
// delivery/dineIn/reservable/takeout/curbsidePickup are Google Atmosphere
// booleans (may be null = unknown) powering partner-action chip eligibility;
// they ride Details calls that already bill Atmosphere for rating/price_level
// serves/businessStatus/wheelchairAccessibleEntrance: the rest of the same
// calls' free fields (googlePlaceFields), for the place page's "Good to know"
const VENUE_GOOGLE_FIELDS = ['rating', 'userRatingsTotal', 'priceLevel', 'openingHours', 'website', 'phone',
                             'delivery', 'dineIn', 'reservable', 'takeout', 'curbsidePickup',
                             'serves', 'businessStatus', 'wheelchairAccessibleEntrance'];

// The shared details people read and act on (Call, Website, hours, the
// description) come ONLY from the canonical venue. A save's own copy is a
// leftover from before normalization and can belong to another venue
// entirely: Flower Child's July save carried Design Within Reach's phone,
// website and blurb, and they showed because the venue had none (Wes,
// 2026-10-18). An empty canonical value now means empty.
const AUTHORITATIVE_TOP_FIELDS = ['description'];
const AUTHORITATIVE_GOOGLE_FIELDS = ['website', 'phone', 'openingHours'];

// Merge canonical venue fields over a save doc's (possibly stale) copies.
// Per-user fields (notes, tags, privacy, photos, ...) are untouched.
// fetchGlobalSocialMap's projection: everything overlayVenueFields and
// overlayVenuePhotos read, plus the social counts
const SOCIAL_MAP_FIELDS = ['likes', 'commentsCount', 'photos', 'googlePlaceId', 'socialLinks', 'aliases', ...VENUE_TOP_FIELDS,
  ...VENUE_GOOGLE_FIELDS.map(field => `googleData.${field}`)];

const overlayVenueFields = (place, globalData) => {
  const merged = { ...place };
  VENUE_TOP_FIELDS.forEach(field => {
    const value = globalData[field];
    if (value !== undefined && value !== null && value !== '') {
      merged[field] = value;
    } else if (AUTHORITATIVE_TOP_FIELDS.includes(field)) {
      merged[field] = null;
    }
  });
  // The venue's Google id, read-only: enrichment keys on it, and a re-save
  // from the place page (Add to My Circle) must carry it or it mints a
  // duplicate venue. Not in VENUE_TOP_FIELDS — edits never rewrite it.
  if (globalData.googlePlaceId) merged.googlePlaceId = globalData.googlePlaceId;
  const googleData = globalData.googleData || {};
  VENUE_GOOGLE_FIELDS.forEach(field => {
    const value = googleData[field];
    if (value !== undefined && value !== null && value !== '') {
      merged[field] = value;
    } else if (AUTHORITATIVE_GOOGLE_FIELDS.includes(field)) {
      merged[field] = null;
    }
  });
  // The store's Instagram / Facebook / X links: the venue's only, never a save's
  merged.socialLinks = socialLinksOf(globalData);
  // Other names the store's team says people call it (search finds them)
  if (Array.isArray(globalData.aliases) && globalData.aliases.length) merged.aliases = globalData.aliases;
  return merged;
};

// Social data (likes, comment counts) lives on the canonical globalPlaces
// record shared by every saved copy of a venue. Falls back to the doc's own
// (legacy) fields only if the place can't be linked.
const getGlobalSocial = async (placeDoc) => {
  const globalPlaceId = placeDoc.data().globalPlaceId || await ensureGlobalPlaceLink(placeDoc);
  if (!globalPlaceId) {
    return {
      globalPlaceId: null,
      likes: placeDoc.data().likes || [],
      commentsCount: 0,
      venueData: null
    };
  }
  const globalDoc = await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(globalPlaceId).get();
  const data = globalDoc.exists ? globalDoc.data() : {};
  return {
    globalPlaceId,
    likes: data.likes || [],
    commentsCount: data.commentsCount || 0,
    venueData: globalDoc.exists ? data : null
  };
};

// Batched variant for list endpoints: one getAll over the unique canonical
// records referenced by a page of places. Returns Map<globalPlaceId, social>.
const fetchGlobalSocialMap = async (places) => {
  const ids = [...new Set(places.map(place => place.globalPlaceId).filter(Boolean))];
  const map = new Map();
  if (ids.length === 0) return map;
  // Only what the overlays and counts read: the full venue records (reviews,
  // followers, search tokens, Google payload) were 2.2 MB for Wes's ~900
  // venues on every home load (2026-11-03). Callers needing more (followers,
  // alerts) use getGlobalSocial.
  const docs = await db.getAll(...ids.map(id => db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(id)),
    { fieldMask: SOCIAL_MAP_FIELDS });
  docs.forEach(doc => {
    if (doc.exists) {
      const data = doc.data();
      map.set(doc.id, {
        likes: data.likes || [],
        commentsCount: data.commentsCount || 0,
        venueData: data
      });
    }
  });
  return map;
};


// Batch-fetch the users behind places' addedBy ids so responses can carry
// addedByUser (iOS falls back to "Added by a connection" without it). Keyed by
// both the user doc id and the original id format from the place doc.
const buildAddedByUserMap = async (places) => {
  const userIds = [...new Set(places.map(place => place.addedBy).filter(Boolean))];
  const userMap = new Map();
  if (userIds.length === 0) return userMap;

  // Handle complex ID format if needed (e.g. "provider.uid.suffix")
  const docIdOf = (userId) => {
    if (userId.includes('.')) {
      const parts = userId.split('.');
      if (parts.length >= 2) return parts[1];
    }
    return userId;
  };
  // One batched read (was a request per adder)
  const byId = await require('../utils/batchGet').getDocsById(COLLECTIONS.USERS, userIds.map(docIdOf),
    { fields: ['displayName', 'profilePicture'] });
  const userDocs = userIds.map(userId => byId.get(docIdOf(userId)) || { exists: false });

  userDocs.forEach((doc, index) => {
    if (!doc.exists) return;
    const userData = serializeDoc(doc);
    const userInfo = {
      id: userData.id,
      displayName: userData.displayName || 'Unknown User',
      profilePicture: userData.profilePicture
    };
    userMap.set(userData.id, userInfo);
    userMap.set(userIds[index], userInfo);
  });
  return userMap;
};

// A place's OWN privacy can only further RESTRICT visibility beyond its
// circle — callers apply this AFTER the circle-level access check. Kept here
// under its original name because ~20 call sites import it; the rule itself now
// lives in services/visibility.js so circles, places and moments all answer to
// one ladder.
//
// `ctx` is the viewer's relationships (services/viewerContext.js). Callers that
// have none may omit it, in which case every tier above `public` denies — the
// safe direction.

// A place page opened from the shared catalog (search "On FavCircles", a
// store link) carries the VENUE id, not a save id. The per-place social
// routes (savers, comments, likes) take either: a save doc when the id is
// one, else the venue standing in as a save of nothing, with globalPlaceId
// set to itself, no circle and no saver (Wes, 2026-12-09: Babaloo's
// "Added by a connection" answered "Place not found").
// Returns a snapshot-shaped { exists, id, data() }; exists=false when neither.
const loadSaveOrVenue = async (id) => {
  const missing = { exists: false, id, data: () => undefined };
  if (!id || typeof id !== 'string' || id.includes('/')) return missing;
  const saveDoc = await db.collection(COLLECTIONS.PLACES).doc(id).get();
  if (saveDoc.exists) return saveDoc;
  const venueDoc = await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(id).get();
  if (!venueDoc.exists) return missing;
  const venue = venueDoc.data() || {};
  if (venue.deletedAt) return missing;
  const { addedBy, circleId, privacy, ...venueFields } = venue;
  const data = { ...venueFields, globalPlaceId: id, isVenueRecord: true };
  return { exists: true, id, isVenueRecord: true, data: () => data };
};

module.exports = {
  loadSaveOrVenue,
  normalizePhotosArray,
  overlayVenuePhotos,
  VENUE_TOP_FIELDS,
  VENUE_GOOGLE_FIELDS,
  overlayVenueFields,
  getGlobalSocial,
  fetchGlobalSocialMap,
  buildAddedByUserMap
};
