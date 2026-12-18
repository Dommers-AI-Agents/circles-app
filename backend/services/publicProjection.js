// services/publicProjection.js
//
// What one person's data looks like when it is handed to SOMEONE ELSE.
//
// The security audit of 2026-10-01 found the same leak in many shapes: a
// handler builds a user card or returns a raw document, and private fields
// (email, phone, invitee lists, private notes, exact distance) ride along
// because nobody listed what should go out. These helpers are allowlists —
// a new field on the source doc stays private until someone adds it here.
//
// Pure functions only (no Firestore), so every rule is table-tested.

const { normalizePrivacy, PRIVACY } = require('./visibility');
const { isSameUser } = require('./idService');

/**
 * The "added by" / attribution card for another user: who they are, never
 * how to reach them. Email used to be included on every card (audit
 * 2026-10-01), including on the unauthenticated public-circle endpoint.
 */
const publicUserSummary = (userData) => ({
  id: userData.id,
  displayName: userData.displayName || 'Unknown User',
  profilePicture: userData.profilePicture
});

/** "Show my city" switched off hides the location line from everyone else. */
const visibleLocation = (userData) =>
  (userData && userData.preferences && userData.preferences.showLocation === false)
    ? null
    : (userData ? userData.location : null);

// ---------------------------------------------------------------------------
// User search

const MIN_SEARCH_LENGTH = 2;
const MAX_SEARCH_RESULTS = 25;

/**
 * Does `user` match the (already lower-cased, trimmed) search term?
 *
 * Names only. Matching email or phone digits turned search into a lookup
 * oracle — type a number or address, learn whether (and who) it belongs to
 * (audit 2026-10-01). Finding people by contact details is the contacts
 * matcher's job, which works from the caller's own address book.
 */
const matchesUserSearch = (user, term) => {
  if (!user || !term) return false;
  const fields = [user.displayName, user.firstName, user.lastName];
  if (fields.some(v => typeof v === 'string' && v.toLowerCase().includes(term))) return true;
  const words = typeof user.displayName === 'string' ? user.displayName.toLowerCase().split(' ') : [];
  return words.some(w => w.startsWith(term));
};

/** Relevance: exact name, name prefix, a word in the name, then the rest. */
const searchRelevanceRank = (user, term) => {
  const name = (user.displayName || '').toLowerCase();
  if (name === term) return 0;
  if (name.startsWith(term)) return 1;
  if (name.split(' ').some(w => w.startsWith(term))) return 2;
  return 3;
};

// ---------------------------------------------------------------------------
// Circles

// Fields an anonymous visitor to a PUBLIC circle may see. Deliberately absent:
// sharedWith (can hold invitees' ids or emails), editors, followers, likes
// (user-id lists — the social graph), activeShares/shareSettings, and the
// `places` id list (it names places whose own privacy hides them).
const PUBLIC_CIRCLE_FIELDS = [
  '_id', 'id', 'name', 'description', 'coverImage', 'owner', 'creatorName',
  'privacy', 'category', 'customCategoryId', 'location', 'tags',
  'placesCount', 'likesCount', 'commentsCount', 'showOnMap',
  'createdAt', 'updatedAt'
];

const publicCircleFields = (circle) => {
  const out = {};
  for (const key of PUBLIC_CIRCLE_FIELDS) {
    if (circle[key] !== undefined) out[key] = circle[key];
  }
  return out;
};

/**
 * A circle as a signed-in person who may OPEN it, but does not own it, gets
 * it (their profile's circle list). Everything about the circle itself stays;
 * the lists of OTHER people on it do not: who it is shared with (ids, or the
 * email of an invitee with no account), its editors, followers and likers,
 * and the share rows. The viewer's own id stays in each list, so "am I an
 * editor / do I follow / did I like this" keeps working, and every key keeps
 * its type for the iPhone's decoder. `places` is NOT handled here: the caller
 * narrows it to the places this viewer may see (circleAccess.circlesForViewer).
 */
const circleForViewer = (circle, viewerId) => {
  if (!circle || isSameUser(circle.owner, viewerId)) return circle;
  const mine = (list) => (Array.isArray(list) ? list.filter(id => isSameUser(id, viewerId)) : []);
  const out = {
    ...circle,
    sharedWith: mine(circle.sharedWith),
    editors: mine(circle.editors),
    activeShares: []
  };
  // followers and likes stay: they are ids of people who chose to follow or
  // like a circle they could open, and the app counts them on the card
  delete out.shareSettings;
  delete out.editorsDetails;
  return out;
};

// ---------------------------------------------------------------------------
// Places

// A save handed to someone else as "this venue" (a suggestion's place card):
// what the venue is, never what the saver thinks of it. Deliberately absent:
// privateNotes / publicNotes / notes, tags, sharedWith, audienceListId, the
// saver's rating and history, likes, circleId (it names a circle the reader
// may not be able to open). `addedBy`, `privacy` and the dates stay because
// the iPhone's Place decoder requires them.
const PUBLIC_VENUE_FIELDS = [
  '_id', 'id', 'globalPlaceId', 'googlePlaceId', 'appleMapItemId',
  'name', 'address', 'location', 'category', 'customCategoryId', 'subcategory',
  'description', 'website', 'phone', 'rating', 'userRatingsTotal', 'priceLevel',
  'city', 'state', 'stateCode', 'neighborhood', 'country', 'countryCode',
  'addedBy', 'privacy', 'createdAt', 'updatedAt'
];

/** @param {object} place  a serialized save (or one already stored on a suggestion) */
const publicVenueFields = (place) => {
  if (!place || typeof place !== 'object') return null;
  const out = {};
  for (const key of PUBLIC_VENUE_FIELDS) {
    if (place[key] !== undefined) out[key] = place[key];
  }
  // Photos anyone may see (no private or removed entries)
  out.photos = require('./placePhotoService').visiblePhotos(place.photos, null);
  return out;
};

// What a save says about the person who made it. Copying someone else's
// place into your own circle starts a NEW save of the same venue: none of
// this may ride along (security audit 2026-12-18: the copy took the other
// person's private notes, tags and guest list with it).
const PERSONAL_SAVE_FIELDS = [
  'privateNotes', 'publicNotes', 'notes', 'userNotes', 'tags', 'sharedWith',
  'privacy', 'audienceListId', 'userRating', 'userRatedAt', 'ratingHistory',
  'myCheckInStats', 'importSource', 'viewers', 'userId'
];
// Kept on purpose: `approvalStatus` / `needsResolution` describe the venue
// (a pin still under review stays under review on the copy), and `deletedAt`
// (null on anything visible) is what the duplicate check queries.

/** Someone else's save as the start of the copier's own: venue fields and public photos only. */
const withoutPersonalSaveFields = (place) => {
  const out = { ...(place || {}) };
  for (const key of PERSONAL_SAVE_FIELDS) delete out[key];
  out.photos = require('./placePhotoService').visiblePhotos(out.photos, null);
  return out;
};

// ---------------------------------------------------------------------------
// Moments

const isModerationHidden = (video) =>
  video.moderationStatus === 'under_review' || video.moderationStatus === 'removed';

/**
 * May this moment be shown to someone we know nothing about — a share link
 * opened in a browser, a link-preview crawler, the no-login details route?
 * Only public, live, un-moderated moments from public profiles (audit 2026-10-01: these surfaces
 * served the place name/address and thumbnail of private moments).
 */
const isPubliclyViewableMoment = (video) => {
  if (!video) return false;
  if (video.deletedAt !== null && video.deletedAt !== undefined) return false;
  if (isModerationHidden(video)) return false;
  if (video.uploadStatus && video.uploadStatus !== 'ready') return false;
  if (normalizePrivacy(video.visibility) !== PRIVACY.PUBLIC) return false;
  // A private profile's moments are for its followers (Wes, 2026-11-02)
  return !require('./profilePrivacy').isPrivateProfile(video.userId || video.addedBy);
};

// ---------------------------------------------------------------------------
// Distance

/**
 * Coarse distance for "people near you". Returning the exact distance to
 * 0.1 km from a caller-chosen origin let anyone triangulate another user's
 * last GPS fix (audit 2026-10-01). The app labels anything under 1 km as
 * "Near you", so the nearest bucket is 0.5; the rest read "5 km", "25 km"
 * and "100 km" (the nearby query already drops anyone past 160 km).
 */
const coarseDistanceKm = (km) => {
  if (!Number.isFinite(km) || km < 0) return null;
  if (km < 1) return 0.5;
  if (km <= 5) return 5;
  if (km <= 25) return 25;
  return 100;
};

module.exports = {
  publicUserSummary,
  visibleLocation,
  MIN_SEARCH_LENGTH,
  MAX_SEARCH_RESULTS,
  matchesUserSearch,
  searchRelevanceRank,
  publicCircleFields,
  circleForViewer,
  PUBLIC_VENUE_FIELDS,
  publicVenueFields,
  PERSONAL_SAVE_FIELDS,
  withoutPersonalSaveFields,
  isModerationHidden,
  isPubliclyViewableMoment,
  coarseDistanceKm
};
