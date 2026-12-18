// services/circleAccess.js
//
// "May this viewer open this circle?" for endpoints that hold exactly one
// circle — liking a place, reading its comments, editing venue fields.
//
// Every one of those endpoints used to carry its own copy of the same block:
// owner, sharedWith, public, and a pair of connection queries for myNetwork.
// Seven copies in placeSocialController alone, plus more in placeController,
// each with its own slightly different wording and its own chance of being
// missed when a tier is added.
//
// Cheaper than services/viewerContext.js on purpose: it resolves only the
// relationship the circle's own tier actually needs, so a public circle on a
// public profile costs no reads at all and only an Inner Circle one costs two.

const { getFirestore } = require('../config/firebase');
const { COLLECTIONS } = require('../models/FirestoreModels');
const { normalizePrivacy, PRIVACY } = require('./visibility');
const { isSameUser } = require('./idService');
const { listsFrom } = require('./innerCircleLists');
const { isPrivateProfile } = require('./profilePrivacy');

const db = getFirestore();

const listIncludes = (list, userId) => (list || []).some(id => isSameUser(id, userId));

/** Accepted connection in either direction (shared helper, utils/networkAccess). */
const areConnected = (a, b) => require('../utils/networkAccess').areConnected(a, b);

/** Does `viewerId` follow `ownerId`? (one user-doc read, shared per request) */
const isFollowing = async (viewerId, ownerId) => {
  const doc = await require('../utils/networkAccess').getUserDocOnce(viewerId);
  return listIncludes(doc.exists ? doc.data().following : [], ownerId);
};

/**
 * @param {object} circle   the circle doc (serialized or raw)
 * @param {string} viewerId
 * @returns {Promise<boolean>}
 */
const canViewCircleFor = async (circle, viewerId) => {
  if (!circle || !viewerId) return false;
  if (isSameUser(circle.owner, viewerId)) return true;
  // The per-circle guest list wins at every tier, including private.
  if (listIncludes(circle.sharedWith, viewerId)) return true;

  const tier = normalizePrivacy(circle.privacy);
  // Public: anyone, unless the owner's profile is private — then followers
  // and connections only (services/profilePrivacy.js).
  if (tier === PRIVACY.PUBLIC) {
    if (!isPrivateProfile(circle.owner)) return true;
    return (await isFollowing(viewerId, circle.owner)) || areConnected(viewerId, circle.owner);
  }
  // private, followCircle (meaningless on a circle) and anything we don't
  // recognise all stop here.
  if (tier !== PRIVACY.CONNECTIONS && tier !== PRIVACY.INNER_CIRCLE) return false;

  if (!(await areConnected(viewerId, circle.owner))) return false;
  if (tier === PRIVACY.CONNECTIONS) return true;

  // Inner Circle: being connected is necessary but not sufficient. When the
  // circle names one of the owner's lists, only that list counts.
  const ownerDoc = await db.collection(COLLECTIONS.USERS).doc(String(circle.owner)).get();
  if (!ownerDoc.exists) return false;
  const listId = circle.audienceListId || null;
  if (!listId) return listIncludes(ownerDoc.data().innerCircle, viewerId);
  const named = listsFrom(ownerDoc.data()).find(list => list.id === listId);
  return !!named && listIncludes(named.userIds, viewerId);
};

/**
 * For the pages a share link opens (no sign-in needed): a public circle opens
 * for anyone when its owner's profile is public; on a private profile only
 * for a signed-in follower or connection.
 */
const canOpenPublicCircle = async (circle, viewerId) => {
  if (!circle || !isPrivateProfile(circle.owner)) return true;
  if (!viewerId) return false;
  return canViewCircleFor(circle, viewerId);
};

/**
 * How many places a connection would find in this circle: not trashed, and
 * not narrowed to Inner Circle or Private (an unset or "followCircle" place
 * inherits the circle, so it counts). Connecting never shows fewer places
 * than the locked card promised.
 */
const countConnectionPlaces = async (circleId) => {
  const snap = await db.collection(COLLECTIONS.PLACES)
    .where('circleId', '==', circleId)
    .select('deletedAt', 'privacy')
    .get();
  return snap.docs.filter(doc => {
    const d = doc.data();
    if (d.deletedAt) return false;
    const tier = normalizePrivacy(d.privacy);
    return tier !== PRIVACY.INNER_CIRCLE && tier !== PRIVACY.PRIVATE;
  }).length;
};

/**
 * A Connections circle as a viewer who isn't connected sees it on the
 * owner's profile (Wes, 2026-10-17): greyed and locked, so they know there is
 * more and ask to connect instead of only following. Name, cover and place
 * count only — never places, guests, editors or the description. The detail
 * endpoint still refuses it.
 *
 * A private profile's Public circles are locked the same way for anyone who
 * doesn't follow them (Wes, 2026-11-02): `lockedReason` 'follow' instead of
 * 'connect', so the app offers Follow.
 *
 * @param {object} circle  the serialized circle (`_id`, ISO dates)
 * @param {number} placesCount
 * @param {'connect'|'follow'} reason
 */
const lockedCircleStub = (circle, placesCount, reason = 'connect') => ({
  _id: circle._id,
  name: circle.name,
  coverImage: circle.coverImage || null,
  owner: circle.owner,
  privacy: reason === 'follow' ? PRIVACY.PUBLIC : PRIVACY.CONNECTIONS,
  category: circle.category,
  customCategoryId: circle.customCategoryId || null,
  createdAt: circle.createdAt,
  updatedAt: circle.updatedAt,
  placesCount,
  places: [],
  placesWithDetails: [],
  locked: true,
  lockedReason: reason
});

// ---------------------------------------------------------------------------
// Who may WRITE in a circle (security audit 2026-12-18)
//
// `sharedWith` is the guest list: it lets someone SEE the circle. It was also
// being read as "may edit" by the place update and the place save, so anyone
// a circle was shown to could rewrite or add its places. Writing is for the
// owner, the circle's `editors`, and a guest whose share (circleShares row)
// was made with an access level that says so.

const SHARE_LEVEL_RANK = { view_only: 0, can_add_places: 1, can_edit: 2 };

/**
 * Pure. `shareLevel` is the guest's best unexpired circleShares accessLevel
 * (null when they have no share row: a view-only guest).
 * @returns {{canAddPlaces: boolean, canEditPlaces: boolean}}
 */
const circleWriteRights = (circle, userId, shareLevel = null) => {
  if (!circle || !userId) return { canAddPlaces: false, canEditPlaces: false };
  if (isSameUser(circle.owner, userId) || listIncludes(circle.editors, userId)) {
    return { canAddPlaces: true, canEditPlaces: true };
  }
  // A share row alone is not enough: unsharing takes the person off the
  // guest list, and that must end what the share allowed.
  const rank = listIncludes(circle.sharedWith, userId) ? (SHARE_LEVEL_RANK[shareLevel] || 0) : 0;
  return { canAddPlaces: rank >= 1, canEditPlaces: rank >= 2 };
};

/** The best unexpired access level among a person's shares of this circle, or null. Pure. */
const bestShareLevel = (shares, now = Date.now()) => {
  let best = null;
  for (const share of shares || []) {
    if (!share || share.shareType !== 'registered_user') continue;
    if (share.expiresAt && new Date(share.expiresAt).getTime() < now) continue;
    const level = share.accessLevel || 'view_only';
    if (best === null || (SHARE_LEVEL_RANK[level] || 0) > (SHARE_LEVEL_RANK[best] || 0)) best = level;
  }
  return best;
};

/** The same answer for one circle and one person, reading the share only when it can matter. */
const circleWriteRightsFor = async (circle, circleId, userId) => {
  const settled = circleWriteRights(circle, userId, null);
  if (settled.canEditPlaces || !circle || !listIncludes(circle.sharedWith, userId)) return settled;
  const snap = await db.collection(COLLECTIONS.CIRCLE_SHARES)
    .where('circleId', '==', String(circleId))
    .where('sharedWith', '==', String(userId))
    .get();
  return circleWriteRights(circle, userId, bestShareLevel(snap.docs.map(doc => doc.data())));
};

/**
 * May `viewerId` see this save? THE place rule (visibility.canSeePlace) for a
 * caller holding one place: its circle is read only when the place follows it.
 * Trashed saves are nobody else's to see.
 */
const canSeePlaceFor = async (place, viewerId, { circle = undefined } = {}) => {
  if (!place || !viewerId) return false;
  if (isSameUser(place.addedBy, viewerId)) return true;
  if (place.deletedAt) return false;
  const { canSeePlace, followsCircle } = require('./visibility');
  let itsCircle = circle;
  if (itsCircle === undefined) {
    itsCircle = null;
    if (followsCircle(place) && place.circleId) {
      const doc = await db.collection(COLLECTIONS.CIRCLES).doc(String(place.circleId)).get();
      itsCircle = doc.exists && !doc.data().deletedAt ? doc.data() : null;
    }
  }
  const ctx = await require('./viewerContext').buildViewerContext(viewerId);
  // Blocked either way: nothing of theirs
  if (ctx.excluded && ctx.excluded.has(require('./idService').normalizeUserId(place.addedBy))) return false;
  return canSeePlace(place, itsCircle, viewerId, ctx);
};

/**
 * Someone's circles as `viewerId` gets them in a list (GET /users/:id/circles):
 * the owner's own come back untouched; anyone else's lose the lists of other
 * people (publicProjection.circleForViewer) and `places` is narrowed to the
 * ids of places this viewer may see by THE place rule (visibility.canSeePlace)
 * — a circle doc's raw `places` names every save in it, private ones included.
 *
 * @param {object[]} circles  serialized circles (`_id`), already ones the viewer may open
 * @param {object} ctx        the viewer's context (services/viewerContext)
 */
const circlesForViewer = async (circles, viewerId, ctx) => {
  const { canSeePlace } = require('./visibility');
  const { circleForViewer } = require('./publicProjection');
  const { queryInChunks } = require('../utils/firestoreChunks');
  const others = (circles || []).filter(circle => !isSameUser(circle.owner, viewerId));
  const byId = new Map(others.map(circle => [String(circle._id || circle.id), circle]));
  const visibleIds = new Map([...byId.keys()].map(id => [id, []]));
  if (byId.size > 0) {
    const placeDocs = await queryInChunks([...byId.keys()], chunk =>
      db.collection(COLLECTIONS.PLACES).where('circleId', 'in', chunk)
        .select('circleId', 'addedBy', 'privacy', 'audienceListId', 'sharedWith', 'deletedAt', 'createdAt').get());
    const newestFirst = (a, b) => String(b.data().createdAt || '').localeCompare(String(a.data().createdAt || ''));
    for (const doc of [...placeDocs].sort(newestFirst)) {
      const place = doc.data();
      const circle = byId.get(String(place.circleId));
      if (!circle || place.deletedAt) continue;
      if (canSeePlace(place, circle, viewerId, ctx)) visibleIds.get(String(place.circleId)).push(doc.id);
    }
  }
  return (circles || []).map((circle) => {
    if (isSameUser(circle.owner, viewerId)) return circle;
    // The owner's own order where the circle lists it (circle lists follow
    // the profile's order); anything not listed follows, newest first
    const visible = visibleIds.get(String(circle._id || circle.id)) || [];
    const seen = new Set(visible);
    const listed = (Array.isArray(circle.places) ? circle.places : []).map(String).filter(id => seen.has(id));
    const places = [...listed, ...visible.filter(id => !listed.includes(id))];
    return { ...circleForViewer(circle, viewerId), places, placesCount: places.length };
  });
};

module.exports = {
  circlesForViewer,
  canViewCircleFor, canOpenPublicCircle, areConnected, lockedCircleStub, countConnectionPlaces,
  circleWriteRights, bestShareLevel, circleWriteRightsFor, canSeePlaceFor
};
