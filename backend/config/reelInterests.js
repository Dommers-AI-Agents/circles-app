// backend/config/reelInterests.js — THE list of Reels for You interests
// (Wes, 2026-12-15: "keep" the 14 from the mockup). The app's Modify sheet,
// the nightly YouTube import, Claude's tagging and the ranker all read it.
//
// - `queries`: YouTube searches for this interest (the import rotates them).
// - `localFriendly`: also searched as "<query> <city>" for the cities our
//   people's places cluster in, so the feed can start near you (Wes: "default
//   the algorithm to pick places near you and expand as needed").
// - `placeCategories`: the place categories that count as this interest
//   (a friend's Moment at a cafe is Coffee; a person's saved bars pre-select
//   Bars & cocktails the first time the sheet opens).
//
// Ids are stored on clips and profiles: never rename one.

const REEL_INTERESTS = Object.freeze([
  { id: 'food', title: 'Food & recipes', localFriendly: true,
    queries: ['best food', 'restaurant food', 'street food', 'easy recipe'], placeCategories: ['restaurant'] },
  { id: 'coffee', title: 'Coffee', localFriendly: true,
    queries: ['coffee shop', 'latte art', 'cafe'], placeCategories: ['cafe'] },
  { id: 'bars', title: 'Bars & cocktails', localFriendly: true,
    queries: ['cocktail bar', 'brewery', 'cocktail recipe'], placeCategories: ['bar'] },
  { id: 'comedy', title: 'Comedy', localFriendly: false,
    queries: ['funny', 'stand up comedy clip', 'funny moments'], placeCategories: [] },
  { id: 'fitness', title: 'Fitness', localFriendly: true,
    queries: ['workout', 'gym workout tips', 'run club'], placeCategories: ['fitness'] },
  { id: 'travel', title: 'Travel', localFriendly: false,
    queries: ['travel', 'hidden gem travel', 'road trip'], placeCategories: ['hotel', 'attraction', 'transport'] },
  { id: 'outdoors', title: 'Outdoors & fishing', localFriendly: true,
    queries: ['bass fishing', 'hiking trail', 'kayak', 'camping'], placeCategories: ['outdoor'] },
  { id: 'cars', title: 'Cars & ATVs', localFriendly: false,
    queries: ['atv riding', 'car build', 'off road'], placeCategories: [] },
  { id: 'pets', title: 'Pets', localFriendly: false,
    queries: ['funny dog', 'cute cat', 'dog park'], placeCategories: [] },
  { id: 'music', title: 'Music', localFriendly: true,
    queries: ['live music', 'street performer', 'cover song'], placeCategories: ['entertainment'] },
  { id: 'sports', title: 'Sports', localFriendly: true,
    queries: ['sports highlights', 'trick shot', 'game day'], placeCategories: [] },
  { id: 'diy', title: 'DIY & home', localFriendly: false,
    queries: ['diy home', 'home makeover', 'woodworking'], placeCategories: ['home'] },
  { id: 'satisfying', title: 'Satisfying', localFriendly: false,
    queries: ['oddly satisfying', 'satisfying video', 'asmr cooking'], placeCategories: [] },
  // Always local: what's happening in the person's own city
  { id: 'local', title: 'Local Charlotte', localFriendly: true, localOnly: true,
    queries: ['things to do', 'new restaurant', 'downtown'], placeCategories: [] }
]);

const INTEREST_IDS = Object.freeze(REEL_INTERESTS.map((i) => i.id));
const byId = Object.freeze(Object.fromEntries(REEL_INTERESTS.map((i) => [i.id, i])));

/** The interest a place category belongs to (null for none). */
function interestForPlaceCategory(category) {
  const hit = REEL_INTERESTS.find((i) => i.placeCategories.includes(category));
  return hit ? hit.id : null;
}

/** Valid interest ids only, de-duplicated, in list order. */
function cleanInterests(ids) {
  const want = new Set(Array.isArray(ids) ? ids : []);
  return INTEREST_IDS.filter((id) => want.has(id));
}

module.exports = { REEL_INTERESTS, INTEREST_IDS, byId, interestForPlaceCategory, cleanInterests };
