// services/friendInviteProfile.js
//
// A friend's card or profile QR opened in the App Clip (Wes, 2026-12-03:
// "an app clip walks them through signing up and ... shows them your profile
// page, your saved places and then continues with the tutorial of the app").
//
// Two reads:
//   * invitePreview — before they have an account: only what the /connect
//     page already shows anyone (name, photo, counts), plus whether the link's
//     signed invite is genuine (a genuine one connects in one tap).
//   * friendProfile — after they've signed in and connected: the friend's
//     circles and places this viewer may see, by THE rules
//     (visibility.canViewCircle / canSeePlace with the viewer's real
//     relationships), public fields only. Nothing new is exposed: the app's
//     profile screen shows the same to the same viewer.
const { getFirestore } = require('../config/firebase');
const { COLLECTIONS } = require('../models/FirestoreModels');
const { normalizeUserId, isSameUser } = require('./idService');
const { verifyInviteToken, coinCodeOf } = require('./connectionRequestPolicy');
const { projectPublicUser } = require('./publicUserProjection');
const { canViewCircle, canSeePlace } = require('./visibility');
const { buildViewerContext } = require('./viewerContext');
const { projectSaves } = require('./publicCirclePlaces');

const MAX_SAVES_READ = 300;
const MAX_PLACES = 24;
const MAX_MAP_PINS = 200;

const cleanId = (raw) => String(raw || '').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 128);

async function loadUser(db, userId) {
  const id = normalizeUserId(cleanId(userId));
  if (!id) return null;
  const doc = await db.collection(COLLECTIONS.USERS).doc(id).get();
  if (!doc.exists) return null;
  const data = doc.data() || {};
  if (data.active === false || data.mergedInto) return null;
  return { id: doc.id, ...data };
}

const firstNameOf = (user) => {
  const first = String(user.firstName || '').trim();
  if (first) return first;
  return String(user.displayName || '').trim().split(/\s+/)[0] || null;
};

/**
 * The card before sign-in: name, photo, counts, whether the invite is genuine.
 * A friend coin sends "coin:<code>" as the token (scanActionService). Null when there's no such person.
 */
async function invitePreview(userId, token, { db = getFirestore() } = {}) {
  const user = await loadUser(db, userId);
  if (!user) return null;
  const coinCode = coinCodeOf(token);
  const coinValid = coinCode ? !!(await require('./scanActionService').coinInviteToken(coinCode, user.id)) : false;
  const inviteValid = coinValid || verifyInviteToken(typeof token === 'string' ? token : '', user.id);
  const profilePrivate = user.profilePrivate === true;
  // A private profile opened by its bare id, with no invite its owner signed
  // (a guessed or copied id): the first name and photo only, counts at zero
  // (security audit 2026-12-18). The owner's own card, QR or coin carries the
  // signed invite, and shows everything as before. Every key stays: the
  // clip's decoder needs displayName.
  if (profilePrivate && !inviteValid) {
    const first = firstNameOf(user);
    return {
      userId: user.id,
      displayName: first || 'Your friend',
      firstName: first,
      profilePicture: user.profilePicture || null,
      placesCount: 0,
      circlesCount: 0,
      profilePrivate: true,
      inviteValid: false
    };
  }
  return {
    userId: user.id,
    displayName: (user.displayName || '').trim() || 'Your friend',
    firstName: firstNameOf(user),
    profilePicture: user.profilePicture || null,
    placesCount: Number.isFinite(user.placesCount) ? user.placesCount : null,
    circlesCount: Number.isFinite(user.circlesCount) ? user.circlesCount : null,
    profilePrivate,
    inviteValid
  };
}

/** Pure: the circles and saves `viewerId` may see. Exported for tests. */
function visibleTo(viewerId, ctx, circles, saves) {
  const circleById = new Map(circles.map((c) => [c.id, c]));
  const openCircles = circles.filter((c) => !c.deletedAt && canViewCircle(c, viewerId, ctx));
  const places = saves.filter((p) => {
    if (p.deletedAt) return false;
    const circle = circleById.get(p.circleId);
    if (!circle || circle.deletedAt) return false;
    return canSeePlace(p, circle, viewerId, ctx);
  });
  return { openCircles, places };
}

/**
 * The friend's profile as `viewerId` may see it: who they are, the circles
 * this viewer can open (name, cover, how many of its places they can see),
 * and the newest places, public fields only. Null when there's no such person.
 */
async function friendProfile(ownerId, viewerId, { db = getFirestore() } = {}) {
  const owner = await loadUser(db, ownerId);
  if (!owner) return null;
  if (isSameUser(owner.id, viewerId)) return { self: true, user: projectPublicUser(owner, [], { viewerId }), circles: [], places: [], placesTotal: 0, mapPlaces: [] };

  const [circleSnap, saveSnap, ctx] = await Promise.all([
    db.collection(COLLECTIONS.CIRCLES).where('owner', '==', owner.id).get(),
    db.collection(COLLECTIONS.PLACES).where('addedBy', '==', owner.id).limit(MAX_SAVES_READ).get(),
    buildViewerContext(viewerId)
  ]);
  const circles = circleSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const saves = saveSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const { openCircles, places } = visibleTo(viewerId, ctx, circles, saves);

  const projected = await projectSaves(places, { db });
  const countByCircle = new Map();
  for (const p of places) countByCircle.set(p.circleId, (countByCircle.get(p.circleId) || 0) + 1);
  const circleNameById = new Map(openCircles.map((c) => [c.id, c.name]));
  const circleOfPlace = new Map(places.map((p) => [p.id, p.circleId]));

  return {
    self: false,
    user: projectPublicUser(owner, [], { viewerId }),
    circles: openCircles
      .map((c) => ({
        id: c.id,
        name: c.name || 'Circle',
        coverImage: c.coverImage || null,
        placeCount: countByCircle.get(c.id) || 0
      }))
      .filter((c) => c.placeCount > 0)
      .sort((a, b) => b.placeCount - a.placeCount)
      .slice(0, 12),
    places: projected.slice(0, MAX_PLACES).map((p) => ({
      ...p,
      // The circle's name only when this viewer could open that circle
      circleName: circleNameById.get(circleOfPlace.get(p.id)) || null
    })),
    placesTotal: projected.length,
    // The tour's map stop (Wes, 2026-12-05): every place this viewer may see
    // that has a spot, as pins. Built from the already-filtered list.
    mapPlaces: mapPinsOf(projected)
  };
}

/** Pins for the map stop: name, spot, category. Pure. */
function mapPinsOf(projected) {
  return projected
    .filter((p) => p.location && Number.isFinite(p.location.lat) && Number.isFinite(p.location.lng))
    .slice(0, MAX_MAP_PINS)
    .map((p) => ({ id: p.id, name: p.name, category: p.category || null, location: p.location }));
}

module.exports = { invitePreview, friendProfile, visibleTo, firstNameOf, mapPinsOf };
