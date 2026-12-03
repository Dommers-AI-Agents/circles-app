// backend/services/publicCirclePlaces.js — the places a shared circle link
// shows to someone without the app.
//
// The circle share page (public/circle-share.js) lists `data.places`, but the
// public circle endpoint stopped sending any in the 2026-10-01 security pass
// (public fields only), so every shared circle opened in a browser read
// "0 places" — a fisherman's buddy saw his circle and none of his spots
// (found 2026-12-03 filming the fishing-holes video). This sends them back
// with public fields only: each place passes THE rule for seeing a place
// (visibility.canSeePlace), hidden venues stay out, and private notes never
// leave (only the saver's public note does).
const { getFirestore } = require('../config/firebase');
const { COLLECTIONS } = require('../models/FirestoreModels');
const { GLOBAL_COLLECTIONS } = require('../models/GlobalPlace');
const { canSeePlace } = require('./visibility');
const { isHeldVenue } = require('./placeApproval');

const MAX_PLACES = 200;

const firstPhoto = (photos) => (Array.isArray(photos) ? photos : [])
  .map((p) => (typeof p === 'string' ? p : p && !p.removedAt && p.url))
  .find(Boolean) || null;

/** The circle's places `viewerId` (or nobody) may see, newest first, public fields only. */
async function publicCirclePlaces(circle, viewerId = null, { db = getFirestore() } = {}) {
  const circleId = circle.id || circle._id;
  const snap = await db.collection(COLLECTIONS.PLACES).where('circleId', '==', circleId).limit(MAX_PLACES).get();
  const saves = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
    .filter((p) => !p.deletedAt && canSeePlace(p, circle, viewerId, null));

  return projectSaves(saves, { db });
}

/**
 * Save records a viewer may already see → public fields only, newest first:
 * the venue's name/address/photo over the save, hidden venues dropped, only
 * the saver's public note. Shared with the App Clip's friend profile
 * (services/friendInviteProfile.js).
 */
async function projectSaves(saves, { db = getFirestore() } = {}) {
  const venueIds = [...new Set(saves.map((p) => p.globalPlaceId).filter(Boolean))];
  const venues = new Map();
  await Promise.all(venueIds.map(async (id) => {
    const doc = await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(String(id)).get();
    if (doc.exists) venues.set(id, doc.data());
  }));

  return saves
    .filter((p) => !isHeldVenue(venues.get(p.globalPlaceId)))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .map((p) => {
      const venue = venues.get(p.globalPlaceId) || {};
      const coords = (p.location && p.location.coordinates) || (venue.location && venue.location.coordinates);
      return {
        id: p.id,
        name: venue.name || p.name || '',
        address: venue.address || p.address || '',
        category: venue.category || p.category || null,
        photoUrl: firstPhoto(p.photos) || firstPhoto(venue.photos),
        notes: p.publicNotes || null,
        location: Array.isArray(coords) && coords.length >= 2 ? { lat: coords[1], lng: coords[0] } : null
      };
    });
}

/** The circle owner's display name, for a circle anyone may open; or null. */
async function ownerDisplayName(ownerId, { db = getFirestore() } = {}) {
  if (!ownerId) return null;
  const doc = await db.collection(COLLECTIONS.USERS).doc(String(ownerId)).get();
  return (doc.exists && (doc.data().displayName || doc.data().username)) || null;
}

module.exports = { publicCirclePlaces, projectSaves, ownerDisplayName };
