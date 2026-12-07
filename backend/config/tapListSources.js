// backend/config/tapListSources.js
//
// Venues whose "on tap now" list we read from their public Tapi page
// (services/beer/tapListSync.js, Fridays via /api/tasks/tap-lists-sync).
// Adding a venue = one line: its tapimenus.com slug and its globalPlaces id.
// A venue whose owner manages its own list (tapLists.source 'owner') is skipped.

const TAP_LIST_SOURCES = [
  // Charlotte Beer Garden, 1300 S Tryon St (Wes, 2026-12-07: the Brew Journal seed)
  { tapiVenueId: 'charlotte-beer-garden', globalPlaceId: 'LHiOHlHdUHdCcg3ZDWlI', name: 'Charlotte Beer Garden' }
];

module.exports = { TAP_LIST_SOURCES };
