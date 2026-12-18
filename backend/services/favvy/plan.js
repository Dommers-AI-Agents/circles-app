// services/favvy/plan.js — what Favvy, FavCircles' own account, may save and
// which one place she saves today (services/houseAccount.js). Pure: no
// database, no clock; tested in __tests__/favvyPlan.test.js.
//
// She only ever takes a venue someone already shares with everyone: a real
// business (Google-listed, a real category) in a public circle, on a save that
// isn't narrowed. The venue is all she takes: never a person's notes, rating,
// tags or photos.

/** Places a public account has no business repeating: a street address or an unsorted pin. */
const NOT_A_BUSINESS = new Set(['other', 'home', 'residence']);

const { isStreetLineName } = require('../googleAddressGuard');

/** A save named by its street address ("8106 Plockton Ln"): somebody's house or a bare pin, whatever category it carries. */
const isAddressName = (place) => isStreetLineName(place.name, place.address)
  || /^\d+\s+[\w .'-]*\b(st|street|ln|lane|rd|road|ave|avenue|dr|drive|blvd|way|ct|court|pl|place|cir|circle|hwy|pkwy|ter|trl|trail)\.?$/i.test(String(place.name || '').trim());

/** May this save's venue be copied? `circle` is the circle it lives in. */
function isCopyable(place, circle) {
  if (!place || !circle || place.deletedAt || circle.deletedAt) return false;
  if (circle.privacy !== 'public') return false;
  if (place.privacy && place.privacy !== 'followCircle' && place.privacy !== 'public') return false;
  if (!place.globalPlaceId || !place.googlePlaceId) return false;
  if (!place.name || !place.address) return false;
  const coordinates = place.location && place.location.coordinates;
  if (!Array.isArray(coordinates) || coordinates.length !== 2) return false;
  if (isAddressName(place)) return false;
  return !NOT_A_BUSINESS.has(String(place.category || 'other').toLowerCase());
}

/** The POST /api/places body for the venue behind `place`: the venue, nothing personal. */
function saveBodyFor(place, circleId) {
  return {
    circleId,
    name: place.name,
    address: place.address,
    location: { type: 'Point', coordinates: [place.location.coordinates[0], place.location.coordinates[1]] },
    category: place.category,
    googlePlaceId: place.googlePlaceId,
    globalPlaceId: place.globalPlaceId,
    enrichFromGoogle: false
  };
}

/** Her themed circles for the daily save, by the venue's category. */
const DAILY_CIRCLES = {
  restaurant: 'Charlotte Eats',
  cafe: 'Charlotte Coffee',
  bar: 'Charlotte Bars & Breweries',
  outdoor: 'Charlotte Outdoors',
  attraction: 'Charlotte Things to Do',
  entertainment: 'Charlotte Things to Do',
  retail: 'Charlotte Shops'
};
const dailyCircleName = (category) => DAILY_CIRCLES[String(category || '').toLowerCase()] || 'Charlotte Finds';

// Small stable hash, so a tie is broken differently each day but the same way on a retry
const hash = (text) => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
};

/**
 * Today's one venue, or null when there is nothing new.
 * @param {Array<{globalPlaceId, savers:number}>} venues  copyable venues with how many people share them
 * @param {Set<string>} saved  venue ids she already has
 * @param {string} dateKey  the local day (YYYY-MM-DD)
 */
function pickDailyVenue(venues, saved, dateKey) {
  const fresh = (venues || []).filter((v) => v && v.globalPlaceId && !saved.has(v.globalPlaceId));
  if (fresh.length === 0) return null;
  return fresh
    .map((v) => ({ v, tie: hash(`${dateKey}:${v.globalPlaceId}`) }))
    .sort((a, b) => ((b.v.savers || 0) - (a.v.savers || 0)) || (a.tie - b.tie))[0].v;
}

module.exports = { isAddressName, isCopyable, saveBodyFor, dailyCircleName, pickDailyVenue, DAILY_CIRCLES };
