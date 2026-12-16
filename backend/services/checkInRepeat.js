// backend/services/checkInRepeat.js
//
// A check-in runs until its end time (two hours unless the person chose
// another length) or until they end it. Checking in again at the same place
// while one is still running is the same visit, not a second one: the server
// answers with the running check-in instead of writing another row to the
// feed (Wes, 2026-12-16: two Finders' Coffee check-ins 20 minutes apart).
//
// A repeat that says something new still goes through as its own check-in:
// a note, people to notify, or a different choice of who sees it.

const { distanceMeters } = require('../utils/photoCapture');

const SAME_SPOT_METERS = 150;

const nameKey = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const ids = (value) => (Array.isArray(value) ? value.filter(Boolean) : []);
const coords = (location) => {
  if (!location) return null;
  const lat = location.latitude ?? location._latitude;
  const lng = location.longitude ?? location._longitude;
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
};

/** Is the check-in still going at `now`? */
function isRunning(checkIn, now = new Date()) {
  if (!checkIn || checkIn.active !== true || !checkIn.endTime) return false;
  return new Date(checkIn.endTime).getTime() > now.getTime();
}

/** Same place: the same save, the same venue, or the same name at the same spot. */
function samePlace(running, incoming) {
  if (running.placeId && incoming.placeId && running.placeId === incoming.placeId) return true;
  if (running.globalPlaceId && incoming.globalPlaceId && running.globalPlaceId === incoming.globalPlaceId) return true;
  const a = nameKey(running.placeName);
  if (!a || a !== nameKey(incoming.placeName)) return false;
  const here = coords(running.location);
  const there = coords(incoming.location);
  // A place typed in without a location has only its name to go by
  if (!here || !there) return !here && !there;
  return distanceMeters(here.lat, here.lng, there.lat, there.lng) <= SAME_SPOT_METERS;
}

/** Does the new check-in tell anyone anything the running one didn't? */
function saysSomethingNew(running, incoming) {
  if (String(incoming.message || '').trim()) return true;
  if (ids(incoming.notifiedUsers).length > 0 || ids(incoming.notifiedGroups).length > 0) return true;
  if (Boolean(running.isPrivate) !== Boolean(incoming.isPrivate)) return true;
  if (Boolean(running.showInActivityFeed) !== Boolean(incoming.showInActivityFeed)) return true;
  if ((running.audience || null) !== (incoming.audience || null)) return true;
  if ((running.audienceListId || null) !== (incoming.audienceListId || null)) return true;
  return false;
}

/**
 * The running check-in the new one repeats, or null when it is a visit of
 * its own. `candidates` are the person's own check-ins (each with its `id`).
 */
function findRepeatedCheckIn(candidates, incoming, now = new Date()) {
  const matches = (candidates || []).filter(running =>
    isRunning(running, now) && samePlace(running, incoming) && !saysSomethingNew(running, incoming));
  if (matches.length === 0) return null;
  return matches.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0];
}

module.exports = { findRepeatedCheckIn, isRunning, samePlace, saysSomethingNew, SAME_SPOT_METERS };
