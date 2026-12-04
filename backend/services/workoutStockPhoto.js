// backend/services/workoutStockPhoto.js — the picture on a shared workout's
// feed card when its author didn't check in at a gym: one of a few photos of
// a weight room (Wes, 2026-12-04: the plain card was "just blank blue", and
// listing the exercises was "too personal for the activity screen. I want it
// to just have some image of working out on it").
//
// The files are backend/public/activity/workout-N.jpg, 1280x800, all free to
// use, no people in them (Wikimedia Commons): 1 "Fitness Center Equipment.jpg"
// (CC0), 2 "Les altères.jpg" (CC0), 3 "New Drawsko Pomorskie Training Area
// Gym (7411444).jpg" (public domain). Add a photo = add the file and raise COUNT.
const BASE = `${process.env.API_PUBLIC_BASE_URL || 'https://api.favcircles.com'}/public/activity`;
const COUNT = 3;

/** The same workout always gets the same photo; neighbours in the feed differ. Pure. */
function stockPhotoFor(key) {
  const text = String(key || '');
  let sum = 0;
  for (let i = 0; i < text.length; i += 1) sum = (sum * 31 + text.charCodeAt(i)) % 9973;
  return `${BASE}/workout-${(sum % COUNT) + 1}.jpg`;
}

/** A shared-workout row with no picture gets one; every other row is returned as it is. Pure. */
function withStockPhoto(row) {
  if (!row || row.type !== 'workout_shared' || (row.metadata && row.metadata.placePhoto)) return row;
  const key = (row.metadata && row.metadata.workoutPostId) || row.targetId || row.id;
  return { ...row, metadata: { ...(row.metadata || {}), placePhoto: stockPhotoFor(key) } };
}

module.exports = { COUNT, stockPhotoFor, withStockPhoto };
