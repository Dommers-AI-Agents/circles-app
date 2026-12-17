// backend/config/reelMetros.js — the cities the nightly Reels for You import
// always searches, in order (Wes, 2026-12-17: "Charlotte first because that
// is where we are launching, then Phoenix, New York, LA, San Francisco,
// Atlanta, Raleigh, Denver, Austin, Chicago"). Each has its own centre, so a
// city none of our people has saved in yet still gets local clips. More
// cities join on their own after these: the ones people open the reels in
// (services/reels/reelCityRequests) and the ones their saves cluster in.
const PRIORITY_METROS = [
  { cityKey: 'charlotte|NC', city: 'Charlotte', stateCode: 'NC', lat: 35.2271, lng: -80.8431 },
  { cityKey: 'phoenix|AZ', city: 'Phoenix', stateCode: 'AZ', lat: 33.4484, lng: -112.074 },
  { cityKey: 'new york|NY', city: 'New York', stateCode: 'NY', lat: 40.7128, lng: -74.006 },
  { cityKey: 'los angeles|CA', city: 'Los Angeles', stateCode: 'CA', lat: 34.0522, lng: -118.2437 },
  { cityKey: 'san francisco|CA', city: 'San Francisco', stateCode: 'CA', lat: 37.7749, lng: -122.4194 },
  { cityKey: 'atlanta|GA', city: 'Atlanta', stateCode: 'GA', lat: 33.749, lng: -84.388 },
  { cityKey: 'raleigh|NC', city: 'Raleigh', stateCode: 'NC', lat: 35.7796, lng: -78.6382 },
  { cityKey: 'denver|CO', city: 'Denver', stateCode: 'CO', lat: 39.7392, lng: -104.9903 },
  { cityKey: 'austin|TX', city: 'Austin', stateCode: 'TX', lat: 30.2672, lng: -97.7431 },
  { cityKey: 'chicago|IL', city: 'Chicago', stateCode: 'IL', lat: 41.8781, lng: -87.6298 }
];

/** Every city searched on a night: the list above, then requested, then busiest. */
const MAX_METROS = 16;

module.exports = { PRIORITY_METROS, MAX_METROS };
