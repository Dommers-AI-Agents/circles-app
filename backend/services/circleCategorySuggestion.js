// backend/services/circleCategorySuggestion.js — a suggested circle category
// from the places in it (2026-12-07). The rule is pure; suggestionForCircle is
// the one read. A SUGGESTION only: the app offers it on Edit Circle when the
// circle has no category yet; nothing writes it.
//
// Circle categories: travel, food, services, shopping, healthcare,
// entertainment, other (models/FirestoreModels createCircle).
//
// Rules, in order (tuned on every prod circle, 2026-12-07 dry run):
//   - fewer than MIN_PLACES places → no suggestion
//   - a trip name ("Rhode Island Trip", "Work Travel", "NC->NJ drive stops")
//     → travel
//   - one group holds at least MIN_SHARE of ALL the places → that group
//   - places more than TRAVEL_SPREAD_KM apart AND a hotel or transport stop
//     among them → travel. Spread alone isn't a trip: "Favorite Grub Spots"
//     and "Selfcare" span states too
//   - otherwise none (a mixed circle has no honest one-word answer)
const { distanceMeters } = require('../utils/photoCapture');

const MIN_PLACES = 3;
const MIN_SHARE = 0.7;
const TRAVEL_SPREAD_KM = 150;
const TRIP_NAME = /\b(trips?|travels?|vacations?|road ?trips?|drives?|getaways?|honeymoon|itinerary)\b/i;
const TRIP_STOPS = new Set(['hotel', 'transport']);

// Place category → circle category. hotel/transport only count toward travel
// via the spread rule; fitness/education/outdoor/home/work/other count toward
// no group (they still count in the denominator).
const PLACE_TO_CIRCLE = Object.freeze({
  restaurant: 'food', cafe: 'food', bar: 'food',
  retail: 'shopping',
  service: 'services', finance: 'services',
  healthcare: 'healthcare',
  entertainment: 'entertainment', attraction: 'entertainment'
});

/** { lat, lng } from a save or venue doc (GeoJSON or plain), else null. */
function latLng(place) {
  const loc = place && place.location;
  if (!loc) return null;
  if (Array.isArray(loc.coordinates) && loc.coordinates.length === 2) {
    const [lng, lat] = loc.coordinates;
    if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
  }
  const lat = loc.latitude ?? loc.lat;
  const lng = loc.longitude ?? loc.lng;
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

function maxSpreadKm(points) {
  let max = 0;
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const d = distanceMeters(points[i].lat, points[i].lng, points[j].lat, points[j].lng) / 1000;
      if (d > max) max = d;
    }
  }
  return max;
}

/**
 * places: the circle's saves ({ category, location }); circleName: its name.
 * Returns { category, reason, share, placeCount } or null.
 */
function suggestCircleCategory(places, circleName = '') {
  const list = (Array.isArray(places) ? places : []).filter(Boolean);
  if (list.length < MIN_PLACES) return null;

  if (TRIP_NAME.test(String(circleName || ''))) {
    return { category: 'travel', reason: 'name', share: 1, placeCount: list.length };
  }

  const counts = {};
  list.forEach((p) => {
    const group = PLACE_TO_CIRCLE[p.category];
    if (group) counts[group] = (counts[group] || 0) + 1;
  });
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  if (top && top[1] / list.length >= MIN_SHARE) {
    return { category: top[0], reason: 'majority', share: Math.round((top[1] / list.length) * 100) / 100, placeCount: list.length };
  }

  if (list.some((p) => TRIP_STOPS.has(p.category))) {
    // Cap the pairwise check; 60 points is 1,770 pairs
    const points = list.map(latLng).filter(Boolean).slice(0, 60);
    if (points.length >= 2 && maxSpreadKm(points) > TRAVEL_SPREAD_KM) {
      return { category: 'travel', reason: 'spread', share: 1, placeCount: list.length };
    }
  }
  return null;
}

/**
 * A circle the person curates: not an import ("Google Imports", Mapstr,
 * photos) or an app-made one (check-ins, follows, dog spots); starter circles
 * ("Want to Try") count — people fill those themselves. Pure.
 */
function isOwnCuration(circle) {
  if (!circle || circle.isImportCircle === true) return false;
  const systemCircles = require('./systemCircles');
  return !systemCircles.kindOf(circle) || systemCircles.isStarterCircle(circle);
}

/**
 * GET /circles/:id/category-suggestion — the owner's Edit Circle screen asks
 * once when it opens. One bounded read of the circle's saves (category and
 * location only). Null when the circle already has a category of its own.
 */
async function suggestionForCircle(circleId, userId, { db = require('../config/firebase').getFirestore() } = {}) {
  const { COLLECTIONS } = require('../models/FirestoreModels');
  const { ServiceError } = require('../utils/serviceError');
  const { isSameUser } = require('./idService');
  const doc = await db.collection(COLLECTIONS.CIRCLES).doc(String(circleId || '')).get();
  if (!doc.exists || doc.data().deletedAt) throw new ServiceError(404, 'circle_not_found', 'Circle not found');
  const circle = doc.data();
  if (!isSameUser(circle.owner, userId)) throw new ServiceError(403, 'not_owner', 'Only the circle owner can do this');
  if (!require('../config/flags').circleCategorySuggestions()) return null;
  if ((circle.category || 'other') !== 'other' || circle.customCategoryId) return null;
  if (!isOwnCuration(circle)) return null;
  const snap = await db.collection(COLLECTIONS.PLACES)
    .where('circleId', '==', doc.id)
    .select('category', 'location', 'deletedAt')
    .limit(500)
    .get();
  const places = snap.docs.map((d) => d.data()).filter((p) => !p.deletedAt);
  return suggestCircleCategory(places, circle.name);
}

module.exports = { suggestCircleCategory, suggestionForCircle, isOwnCuration, PLACE_TO_CIRCLE, MIN_PLACES, MIN_SHARE, TRAVEL_SPREAD_KM };
