// backend/services/reels/reelCityLocator.js — where a clip's named city is
// (Reels for You). Wes, 2026-12-17: "the first three reels were of content
// from India while I'm in charlotte".
//
// A clip that names a city ("Tempe, AZ", "Delhi, India") but matched neither
// the searched city nor one of our venues used to carry no position, and the
// feed took "no position" to mean "about nowhere in particular", so it could
// lead a Charlotte page. Now the named city gets a position from OUR OWN
// venues there (the middle of up to 40, the way the import places its
// cities; no geocoder, no outside call). A named place we have no venues in
// stays without a position and counts as far away for everyone
// (`isElsewhere`), never as "anywhere".
const { GLOBAL_COLLECTIONS } = require('../../models/GlobalPlace');

/** "Tempe, AZ" → "tempe|AZ" (our venues' city key); null unless it is a US "City, ST". Pure. */
function cityKeyFor(aboutCity) {
  const parts = String(aboutCity || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length !== 2 || !/^[A-Za-z]{2}$/.test(parts[1])) return null;
  return `${parts[0].toLowerCase()}|${parts[1].toUpperCase()}`;
}

/** The middle of our venues in that city, or null when we have none. `cache` is a Map kept for one run. */
async function locateCity(db, aboutCity, cache = new Map()) {
  const key = cityKeyFor(aboutCity);
  if (!key) return null;
  if (cache.has(key)) return cache.get(key);
  const snap = await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).where('cityKey', '==', key).limit(40).get();
  const points = snap.docs.filter((d) => !d.data().deletedAt)
    .map((d) => d.data().location && d.data().location.coordinates)
    .filter((c) => Array.isArray(c) && c.length === 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]));
  const found = points.length
    ? { lat: points.reduce((s, c) => s + c[1], 0) / points.length, lng: points.reduce((s, c) => s + c[0], 0) / points.length, cityKey: key }
    : null;
  cache.set(key, found);
  return found;
}

/** Names a place but has no position: far away for everyone, never "anywhere". Pure. */
const isElsewhere = (clip) => !!(clip && clip.aboutCity && !clip.location);

module.exports = { cityKeyFor, locateCity, isElsewhere };
