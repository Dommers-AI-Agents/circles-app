// backend/services/placeFollowService.js
// Follow-a-place: any user can follow any venue. Following state lives on the
// canonical globalPlaces record (followers[]/followersCount — one transaction,
// same rule as likes); the followed place is projected into an auto-created
// "Places I Follow" circle so it shows up in the user's normal circles UI.
// Moved out of controllers/placeFollowController.js (2026-11-30) so the
// store widget's Follow uses the same rules.
const { getFirestore, FieldValue } = require('../config/firebase');
const {
  COLLECTIONS,
  createCircle,
  createPlace,
  serializeDoc
} = require('../models/FirestoreModels');
const { GLOBAL_COLLECTIONS } = require('../models/GlobalPlace');
const systemCircles = require('./systemCircles');
const { resolveGlobalPlace, ensureGlobalPlaceLink } = require('./globalPlaceResolver');

const db = getFirestore();

const FOLLOW_CIRCLE_NAME = systemCircles.KINDS.followedPlaces.name;

// Find or create the user's "Places I Follow" circle — found by its flag
// (services/systemCircles), so renaming it never spawns a second one; a
// legacy name-only copy is adopted and stamped.
async function findOrCreateFollowCircle(userId) {
  const found = await systemCircles.findOwned(userId, 'followedPlaces', { db });
  if (found) {
    return serializeDoc(await db.collection(COLLECTIONS.CIRCLES).doc(found.id).get());
  }

  // System circle: created outside the subscription circle cap on purpose,
  // same as the check-in circle
  const circle = createCircle({
    name: FOLLOW_CIRCLE_NAME,
    description: 'Stores and places I follow',
    privacy: 'public',
    isSystemCircle: true,
    icon: '🔔'
  }, userId);
  const circleRef = await db.collection(COLLECTIONS.CIRCLES).add({ ...circle, ...systemCircles.flagFields('followedPlaces') });
  console.log(`✅ Created "${FOLLOW_CIRCLE_NAME}" circle for user ${userId}`);
  return serializeDoc(await circleRef.get());
}

// Resolve any place identifier (globalPlaces doc id, legacy places doc id, or
// raw Google place id) to a linked globalPlaces doc ref, creating the global
// record from the legacy doc when needed.
async function resolveFollowTarget(placeId) {
  const { globalPlaceDoc, legacyPlaceDoc } = await resolveGlobalPlace(placeId);
  let globalPlaceId = globalPlaceDoc ? globalPlaceDoc.id : null;
  if (!globalPlaceId && legacyPlaceDoc && legacyPlaceDoc.exists) {
    // ensureGlobalPlaceLink resolves-or-creates and stamps the save doc
    globalPlaceId = await ensureGlobalPlaceLink(legacyPlaceDoc);
  }
  if (!globalPlaceId) return null;
  return db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(globalPlaceId);
}

// Toggle membership in globalPlaces.followers[] transactionally. Returns the
// updated follower list. Idempotent in both directions.
async function updateFollowers(globalPlaceRef, userId, shouldFollow) {
  return db.runTransaction(async (transaction) => {
    const globalDoc = await transaction.get(globalPlaceRef);
    if (!globalDoc.exists) {
      const err = new Error('Global place record not found');
      err.statusCode = 404;
      throw err;
    }
    const followers = globalDoc.data().followers || [];
    const isFollower = followers.includes(userId);
    if (shouldFollow === isFollower) {
      return { followers, globalData: globalDoc.data(), changed: false };
    }
    const newFollowers = shouldFollow
      ? [...followers, userId]
      : followers.filter(id => id !== userId);
    transaction.update(globalPlaceRef, {
      followers: newFollowers,
      followersCount: newFollowers.length,
      // Unfollowing turns the store's alerts off too; following never turns
      // them on (the bell is a separate opt-in)
      ...(shouldFollow ? {} : { alertFollowerIds: FieldValue.arrayRemove(userId) }),
      updatedAt: new Date().toISOString()
    });
    return { followers: newFollowers, globalData: globalDoc.data(), changed: true };
  });
}

// Project the followed venue into the follow circle as a thin save doc.
// Restores a previously soft-deleted copy instead of creating a duplicate.
async function addPlaceToFollowCircle(circle, globalPlaceRef, globalData, userId) {
  const existingSnapshot = await db.collection(COLLECTIONS.PLACES)
    .where('circleId', '==', circle.id)
    .where('globalPlaceId', '==', globalPlaceRef.id)
    .get();

  const active = existingSnapshot.docs.find(doc => !doc.data().deletedAt);
  if (active) return active.id;

  const softDeleted = existingSnapshot.docs[0];
  const now = new Date().toISOString();
  if (softDeleted) {
    await softDeleted.ref.update({ deletedAt: null, updatedAt: now });
    await db.collection(COLLECTIONS.CIRCLES).doc(circle.id).update({
      places: FieldValue.arrayUnion(softDeleted.id),
      placesCount: FieldValue.increment(1),
      updatedAt: now
    });
    return softDeleted.id;
  }

  const photoUrls = (globalData.photos || [])
    .map(photo => (typeof photo === 'string' ? photo : photo && photo.url))
    .filter(Boolean)
    .slice(0, 3);

  const placeData = createPlace({
    name: globalData.name || 'Unknown Place',
    address: globalData.address || '',
    location: globalData.location || null,
    category: globalData.category || 'other',
    googlePlaceId: globalData.googlePlaceId || null,
    photos: photoUrls
  }, circle.id, userId);
  const placeRef = await db.collection(COLLECTIONS.PLACES).add(placeData);
  // createPlace's allowlist doesn't carry globalPlaceId — stamp it so the save
  // doc is linked without re-running resolution
  await placeRef.update({ globalPlaceId: globalPlaceRef.id });
  // The circle's own list of its places: readers that load many circles at
  // once (POST /places/batch, the AI connector's get_circle) go by it, so a
  // follow that only wrote the save doc left "Places I Follow" reading empty
  // there while its count said 11 (Wes, 2026-12-04, in ChatGPT)
  await db.collection(COLLECTIONS.CIRCLES).doc(circle.id).update({
    places: FieldValue.arrayUnion(placeRef.id),
    placesCount: FieldValue.increment(1),
    updatedAt: now
  });
  return placeRef.id;
}

/**
 * Follow: followers[] (transaction), the user's followedPlaces, and the copy
 * in "Places I Follow". Idempotent. Returns { followers, circle }.
 */
async function followPlace(userId, globalPlaceRef) {
  const { followers, globalData } = await updateFollowers(globalPlaceRef, userId, true);

  await db.collection(COLLECTIONS.USERS).doc(userId).update({
    followedPlaces: FieldValue.arrayUnion(globalPlaceRef.id),
    updatedAt: new Date().toISOString()
  });

  const circle = await findOrCreateFollowCircle(userId);
  await addPlaceToFollowCircle(circle, globalPlaceRef, globalData, userId);
  return { followers, circle };
}

/** Unfollow (turns the store's alerts off too). Idempotent. Returns { followers }. */
async function unfollowPlace(userId, globalPlaceRef) {
  const { followers } = await updateFollowers(globalPlaceRef, userId, false);

  await db.collection(COLLECTIONS.USERS).doc(userId).update({
    followedPlaces: FieldValue.arrayRemove(globalPlaceRef.id),
    updatedAt: new Date().toISOString()
  });

  // Remove the projection from the follow circle. globalPlaces is the source
  // of truth — if the circle or copy is already gone, that's fine.
  const circleSnapshot = await db.collection(COLLECTIONS.CIRCLES)
    .where('owner', '==', userId)
    .where('isFollowedPlacesCircle', '==', true)
    .get();
  const circleDoc = circleSnapshot.docs.find(doc => !doc.data().deletedAt);
  if (circleDoc) {
    const savedSnapshot = await db.collection(COLLECTIONS.PLACES)
      .where('circleId', '==', circleDoc.id)
      .where('globalPlaceId', '==', globalPlaceRef.id)
      .get();
    const now = new Date().toISOString();
    const activeDocs = savedSnapshot.docs.filter(doc => !doc.data().deletedAt);
    for (const doc of activeDocs) {
      await doc.ref.update({ deletedAt: now, updatedAt: now });
    }
    if (activeDocs.length > 0) {
      await circleDoc.ref.update({
        places: FieldValue.arrayRemove(...activeDocs.map((doc) => doc.id)),
        placesCount: FieldValue.increment(-activeDocs.length),
        updatedAt: now
      });
    }
  }

  return { followers };
}

module.exports = {
  findOrCreateFollowCircle,
  resolveFollowTarget,
  updateFollowers,
  addPlaceToFollowCircle,
  followPlace,
  unfollowPlace
};
