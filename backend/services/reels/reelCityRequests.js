// backend/services/reels/reelCityRequests.js — a city asks for its own clips
// the first time someone opens the reels there (Reels for You, Wes,
// 2026-12-17: "What if someone is in some other city in the US? Will they
// get clips relevant to them and their city like what we see for
// Charlotte?"). The feed notes the city when it has few clips near the
// viewer; the nightly import then includes it (reelIngestService.topMetros).
// A requested city gets a search or two a night, so it fills over a week or
// two, not overnight.
//
// The city is named from OUR OWN nearest venue (no geocoder, no outside
// call), so it needs one saved place within 25 km: a new person's first save
// is enough. One small write per city per instance per half day.
const geofire = require('geofire-common');
const { FieldValue } = require('firebase-admin/firestore');
const { GLOBAL_COLLECTIONS } = require('../../models/GlobalPlace');
const { PRIORITY_METROS } = require('../../config/reelMetros');
const { distanceKm } = require('./reelRanker');
const { boundedMap } = require('../../utils/sharedCache');

const REQUESTS = 'reelCityRequests';
const ENOUGH_NEAR = 40;          // clips within 150 km: a city with this many is already served
const NEAR_KM = 150;
const VENUE_RADIUS_M = 25000;
const ASK_AGAIN_MS = 12 * 60 * 60 * 1000;
const KEEP_DAYS = 30;
const asked = boundedMap(2000);

/** How many catalog clips sit within 150 km of the viewer. Pure. */
function nearCount(catalog, origin) {
  let n = 0;
  for (const c of catalog) {
    if (c.la === undefined) continue;
    const km = distanceKm(origin, { lat: c.la, lng: c.lo });
    if (km !== null && km <= NEAR_KM) n++;
  }
  return n;
}

const titleCase = (text) => String(text || '').replace(/\b\w/g, (c) => c.toUpperCase());

/** Our nearest venue's city: { cityKey, city, stateCode, lat, lng } or null. */
async function cityNear(db, origin) {
  const centre = [origin.lat, origin.lng];
  const found = [];
  for (const [start, end] of geofire.geohashQueryBounds(centre, VENUE_RADIUS_M)) {
    const snap = await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).orderBy('geohash').startAt(start).endAt(end).limit(8).get();
    for (const doc of snap.docs) {
      const v = doc.data();
      const c = v.location && v.location.coordinates;
      if (v.deletedAt || !v.cityKey || !Array.isArray(c) || c.length !== 2) continue;
      const km = distanceKm(origin, { lat: c[1], lng: c[0] });
      if (km === null || km * 1000 > VENUE_RADIUS_M) continue;
      found.push({ km, cityKey: v.cityKey, lat: c[1], lng: c[0] });
    }
  }
  if (!found.length) return null;
  const cityKey = found.sort((a, b) => a.km - b.km)[0].cityKey;
  const [name, stateCode] = cityKey.split('|');
  if (!name || !/^[A-Za-z]{2}$/.test(stateCode || '')) return null;
  // The city's centre is the middle of OUR venues there, never the viewer's
  // own spot (this record is shared, and every clip of the city sits on it)
  const own = found.filter((f) => f.cityKey === cityKey);
  const mid = (key) => Math.round((own.reduce((s, f) => s + f[key], 0) / own.length) * 1000) / 1000;
  return { cityKey, city: titleCase(name), stateCode: stateCode.toUpperCase(), lat: mid('lat'), lng: mid('lng') };
}

/**
 * Called by the feed (never awaited by it). Notes the viewer's city when the
 * catalog has little near them. Returns the cityKey noted, or null.
 */
async function noteViewerCity({ db, origin, catalog, now = Date.now(), memory = asked }) {
  if (!origin) return null;
  const cell = `${origin.lat.toFixed(1)},${origin.lng.toFixed(1)}`;
  if (now - (memory.get(cell) || 0) < ASK_AGAIN_MS) return null;
  memory.set(cell, now);
  if (nearCount(catalog, origin) >= ENOUGH_NEAR) return null;
  // In or around a launch city (Tempe, Aurora): that city is searched every
  // night already; its suburbs don't take the request slots
  if (PRIORITY_METROS.some((m) => distanceKm(origin, m) <= NEAR_KM)) return null;
  const city = await cityNear(db, origin);
  if (!city || PRIORITY_METROS.some((m) => m.cityKey === city.cityKey)) return null;
  await db.collection(REQUESTS).doc(city.cityKey.replace(/[/|]/g, '_')).set({
    ...city, count: FieldValue.increment(1), lastAt: new Date(now).toISOString()
  }, { merge: true });
  return city.cityKey;
}

/** Cities asked for in the last 30 days, most asked first. */
async function recentRequests(db, { now = new Date(), limit = 10 } = {}) {
  const since = new Date(now.getTime() - KEEP_DAYS * 86400000).toISOString();
  const snap = await db.collection(REQUESTS).where('lastAt', '>=', since).get();
  return snap.docs.map((d) => d.data())
    .filter((r) => r.cityKey && Number.isFinite(r.lat) && Number.isFinite(r.lng))
    .sort((a, b) => (b.count || 0) - (a.count || 0)).slice(0, limit)
    .map((r) => ({ cityKey: r.cityKey, city: r.city, stateCode: r.stateCode || null, lat: r.lat, lng: r.lng }));
}

module.exports = { noteViewerCity, recentRequests, nearCount, cityNear, ENOUGH_NEAR, REQUESTS };
