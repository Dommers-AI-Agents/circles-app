// backend/services/photoSpotSaves.js
//
// "Add my photos to the place I already saved" (Wes, 2026-12-19): for each
// spot a group of shared photos was taken at, the person's OWN saves within a
// short walk, nearest first. The share sheet offers these ahead of Apple
// Maps' places, so photos go to the save they already have instead of a
// second copy. Only reads the person's saves in the spots' geohash cells
// (index addedBy + geohash), never their whole list.
const geofire = require('geofire-common');
const { getFirestore } = require('../config/firebase');
const { COLLECTIONS } = require('../models/FirestoreModels');
const { ServiceError } = require('../utils/serviceError');
const { coordsOf } = require('./ownSaveOfVenue');

const RADIUS_M = 120;
const MAX_SPOTS = 20;
const PER_SPOT = 5;
const FIELDS = ['name', 'location', 'circleId', 'globalPlaceId', 'deletedAt', 'address'];

/** Pure: valid spots only, at most MAX_SPOTS (a bad one keeps its index so answers line up). */
function cleanSpots(raw) {
  if (!Array.isArray(raw) || !raw.length) throw new ServiceError(400, 'spots_required', 'Send the spots to look near.');
  return raw.slice(0, MAX_SPOTS).map((s) => {
    const lat = Number(s && s.lat);
    const lng = Number(s && s.lng);
    return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0)
      ? { lat, lng } : null;
  });
}

/** Pure: per spot, the saves within RADIUS_M, nearest first, at most PER_SPOT. */
function nearestPerSpot(spots, saves, circleNames) {
  return spots.map((spot) => {
    if (!spot) return [];
    return saves
      .map((s) => {
        const c = coordsOf(s.location);
        if (!c) return null;
        const meters = geofire.distanceBetween([spot.lat, spot.lng], [c.lat, c.lng]) * 1000;
        return meters <= RADIUS_M ? {
          id: s.id, name: s.name || 'Place', globalPlaceId: s.globalPlaceId || null,
          circleId: s.circleId || null, circleName: circleNames.get(s.circleId) || null,
          address: s.address || null, meters: Math.round(meters)
        } : null;
      })
      .filter(Boolean)
      .sort((a, b) => a.meters - b.meters)
      .slice(0, PER_SPOT);
  });
}

async function ownSavesNearSpots(userId, rawSpots, { db = getFirestore() } = {}) {
  const spots = cleanSpots(rawSpots);
  // Each spot's geohash cells, shared cells read once
  const ranges = new Map();
  spots.filter(Boolean).forEach((s) => geofire.geohashQueryBounds([s.lat, s.lng], RADIUS_M)
    .forEach(([start, end]) => ranges.set(`${start}|${end}`, [start, end])));
  const snaps = await Promise.all([...ranges.values()].map(([start, end]) => db.collection(COLLECTIONS.PLACES)
    .where('addedBy', '==', userId).orderBy('geohash').startAt(start).endAt(end)
    .select(...FIELDS).limit(100).get()));
  const seen = new Set();
  const saves = snaps.flatMap((s) => s.docs)
    .filter((d) => !seen.has(d.id) && seen.add(d.id))
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((s) => !s.deletedAt);
  const circleIds = [...new Set(saves.map((s) => s.circleId).filter(Boolean))];
  const circleDocs = circleIds.length ? await db.getAll(...circleIds.map((id) => db.collection(COLLECTIONS.CIRCLES).doc(id))) : [];
  const circleNames = new Map(circleDocs.filter((d) => d.exists).map((d) => [d.id, d.data().name || null]));
  return nearestPerSpot(spots, saves, circleNames);
}

module.exports = { ownSavesNearSpots, nearestPerSpot, cleanSpots, RADIUS_M };
