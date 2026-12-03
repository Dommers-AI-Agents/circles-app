// backend/services/placeApproval.js — a place nobody can vouch for waits for
// the admin (Wes, 2026-11-05: "they can enter a street address manually and
// it's private and flags me to approve for a public global place").
//
// A venue minted from a save with no Google listing, no Apple Maps place and
// no Apple business category (a spot tapped on the map and named by hand, a
// street address) gets approvalStatus 'pending': the save turns private, the
// venue stays out of search for everyone else, and the admin is alerted.
// Approve → the saves get back the privacy they were saved with; Reject →
// the place stays private to the people who saved it.
//
// A dropped pin (`pinDropped`: tapped on the map and named, e.g. a fishing
// hole) is the exception (Wes, 2026-12-03): it is live at once, keeps the
// privacy it was saved with, and only waits for the admin to look it over
// (reviewStatus 'toReview'). Rejecting it hides it like any rejected place.
// A pin saved where not everyone can see it is 'personal': out of the
// catalog, no review, its saves as they were.
const admin = require('firebase-admin');
const { getFirestore } = require('../config/firebase');
const { GLOBAL_COLLECTIONS } = require('../models/GlobalPlace');
const { COLLECTIONS } = require('../models/FirestoreModels');
const { isAddressOnly, isStreetLineName } = require('./googleAddressGuard');
const { ServiceError } = require('../utils/serviceError');

// 'personal': a dropped pin saved where not everyone can see it (a private
// place, or a circle that isn't public). Out of search and the catalog for
// everyone else, but nothing waits on the admin and its saves are untouched.
const HELD = new Set(['pending', 'rejected']);
const HIDDEN = new Set([...HELD, 'personal']);

/** True when a venue must not show to anyone but its savers. Pure. */
const isHiddenVenue = (venue) => !!venue && HIDDEN.has(venue.approvalStatus);

/** True when a venue's saves are held private (waiting, or rejected). Pure. */
const isHeldVenue = (venue) => !!venue && HELD.has(venue.approvalStatus);

/**
 * A dropped pin that isn't a street address: a lake, trail or field spot.
 * A pin whose address starts with a house number (the app writes "3212,
 * Shafto Rd, …" for a tap on a house) or is named by its street line is an
 * address, and addresses still wait for approval (Wes, 2026-11-05). Pure.
 */
function isOpenSpotPin(save) {
  if (!save || save.pinDropped !== true) return false;
  const firstPart = String(save.address || '').split(',')[0].trim();
  return !/^\d/.test(firstPart) && !isStreetLineName(save.name, save.address);
}

/**
 * Can everyone see this save? Its own tier when it has one, else its
 * circle's. Anything narrower (or unknown) counts as no.
 */
async function isSeenByEveryone(save, db) {
  const own = save.privacy;
  if (own && own !== 'followCircle') return own === 'public';
  if (!save.circleId) return false;
  const circle = await db.collection(COLLECTIONS.CIRCLES).doc(String(save.circleId)).get();
  return circle.exists && !circle.data().deletedAt && circle.data().privacy === 'public';
}

/**
 * True when a save names a place no map source knows: no Google listing
 * (an address entry doesn't count), no Apple place id, no Apple business
 * category, and not picked from an Apple Maps POI result at all
 * (`appleMatched`: Apple gives many real businesses no category and, before
 * iOS 18, no identifier — Over Easy, Chandler AZ, 2026-11-11). Pure.
 */
function needsApproval(save) {
  if (!save) return false;
  const google = save.googlePlaceId && !isAddressOnly(save.googleTypes);
  const apple = save.applePlaceId || save.applePoiCategory || save.appleMatched === true;
  return !google && !apple;
}

/**
 * Hold a save of a hidden venue private, remembering the privacy it was saved
 * with so approval can give it back.
 */
async function holdSavePrivate(saveRef, save) {
  if (save.privacy === 'private' && !save.privacyBeforeApproval) {
    await saveRef.update({ privacyBeforeApproval: 'private' });
    return;
  }
  await saveRef.update({ privacyBeforeApproval: save.privacy || 'public', privacy: 'private', updatedAt: new Date().toISOString() });
}

/**
 * Called by the link step right after a save is linked. `minted` = the venue
 * was created by this save. Never throws (a save must not fail on this).
 */
async function onSaveLinked({ saveDoc, venueId, venue, minted }, deps = {}) {
  try {
    const db = deps.db || getFirestore();
    const save = saveDoc.data();
    const saveRef = db.collection(COLLECTIONS.PLACES).doc(saveDoc.id);
    const alertAdmin = deps.alertAdmin || ((alert) => require('./adminAlerts').alertAdmin(alert));
    if (minted && needsApproval(save) && isOpenSpotPin(save)) {
      // A pin only its saver (or their circle) can see never enters the
      // catalog: a private spot, or a house someone pinned, stays theirs
      if (!(await isSeenByEveryone(save, db))) {
        await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(venueId).update({
          approvalStatus: 'personal', submittedBy: save.addedBy || null, submittedSaveId: saveDoc.id
        });
        return 'personal';
      }
      // A spot tapped on the map and named by hand (a fishing hole, a
      // trailhead): no map knows it, but it's a real spot, so it is live at
      // once and the admin reviews it after (Wes, 2026-12-03: "I shouldn't
      // have to approve pin drops... flag me to review the place but not
      // need to approve before it's public"). Reject still hides it.
      await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(venueId).update({
        reviewStatus: 'toReview', reviewSince: new Date().toISOString(),
        submittedBy: save.addedBy || null, submittedSaveId: saveDoc.id
      });
      alertAdmin({
        key: `place-approval-${venueId}`,
        title: `Pin to review: ${save.name || 'Unnamed'}`,
        body: `"${save.name || 'Unnamed'}"\n${save.address || ''}\n\nA spot someone tapped on the map and named. It's already live; nothing to do unless it looks wrong.\nReview: admin dashboard → Approve places.`
      });
      // No photo from the saver: the lake's (or river's, forest's) own
      // public photo, which the admin sees in the review row
      const attach = deps.attachPublicPhoto || require('./publicSpotPhoto').attachPublicPhoto;
      attach(venueId, save).catch(() => {});
      return 'review';
    }
    if (minted && needsApproval(save)) {
      await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(venueId).update({
        approvalStatus: 'pending', pendingSince: new Date().toISOString(),
        submittedBy: save.addedBy || null, submittedSaveId: saveDoc.id
      });
      await holdSavePrivate(saveRef, save);
      alertAdmin({
        // The app opens its Approve places screen for this key (NotificationTapRouter)
        key: `place-approval-${venueId}`,
        title: `Place to approve: ${save.name || 'Unnamed'}`,
        body: `"${save.name || 'Unnamed'}"\n${save.address || ''}\n\nSaved without a Google or Apple Maps match, so it's private until you approve it.\nApprove or reject: admin dashboard → Approve places.`
      });
      return 'pending';
    }
    if (!minted && isHeldVenue(venue)) {
      await holdSavePrivate(saveRef, save);
      return 'held';
    }
    return null;
  } catch (error) {
    console.error(`[place-approval] ${venueId}: ${error.message}`);
    return null;
  }
}

/** The approval queue, oldest first, with each place's saves. */
async function listPending({ db = getFirestore() } = {}) {
  const places = db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES);
  const [pending, toReview] = await Promise.all([
    places.where('approvalStatus', '==', 'pending').get(),
    places.where('reviewStatus', '==', 'toReview').get()
  ]);
  const docs = [...pending.docs, ...toReview.docs.filter((d) => d.data().approvalStatus !== 'pending')];
  const rows = await Promise.all(docs.map(async (doc) => {
    const v = doc.data();
    if (v.deletedAt || v.mergedInto) return null;
    // A dropped pin is already live: the admin only looks it over
    const review = v.reviewStatus === 'toReview' && v.approvalStatus !== 'pending';
    const saves = await db.collection(COLLECTIONS.PLACES).where('globalPlaceId', '==', doc.id).get();
    const live = saves.docs.filter((s) => !s.data().deletedAt);
    const userIds = [...new Set(live.map((s) => s.data().addedBy).filter(Boolean))];
    const users = await Promise.all(userIds.slice(0, 10).map((id) => db.collection(COLLECTIONS.USERS).doc(String(id)).get()));
    const coords = v.location && v.location.coordinates;
    const photo = (v.photos || []).map((p) => (typeof p === 'string' ? p : p && !p.removedAt && p.url)).find(Boolean) || null;
    return {
      id: doc.id, name: v.name, address: v.address || '', category: v.category || 'other',
      pendingSince: (review ? v.reviewSince : v.pendingSince) || v.createdAt || null, photo, review,
      mapUrl: coords ? `https://maps.apple.com/?ll=${coords[1]},${coords[0]}&q=${encodeURIComponent(v.name || '')}` : null,
      saves: live.length,
      savedBy: users.filter((u) => u.exists).map((u) => u.data().displayName || u.data().username || 'Someone')
    };
  }));
  return rows.filter(Boolean).sort((a, b) => String(a.pendingSince).localeCompare(String(b.pendingSince)));
}

/** Approve or reject a waiting place. */
async function decide(venueId, decision, adminUid, { db = getFirestore() } = {}) {
  if (!['approved', 'rejected'].includes(decision)) throw new ServiceError(400, 'BAD_DECISION', 'Choose approve or reject');
  const ref = db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(String(venueId));
  const snap = await ref.get();
  if (!snap.exists || snap.data().deletedAt) throw new ServiceError(404, 'NOT_FOUND', 'Place not found');
  const now = new Date().toISOString();
  const v = snap.data();
  if (v.reviewStatus === 'toReview' && v.approvalStatus !== 'pending') {
    // A live dropped pin: approve = looked at, nothing changes; reject =
    // hidden like any rejected place, its saves private to their savers
    if (decision === 'approved') {
      await ref.update({ reviewStatus: 'reviewed', decidedAt: now, decidedBy: adminUid || null, updatedAt: now });
      return { id: ref.id, approvalStatus: 'approved', restored: 0 };
    }
    await ref.update({ approvalStatus: 'rejected', reviewStatus: 'reviewed', decidedAt: now, decidedBy: adminUid || null, updatedAt: now });
    const saves = await db.collection(COLLECTIONS.PLACES).where('globalPlaceId', '==', ref.id).get();
    for (const s of saves.docs) await holdSavePrivate(s.ref, s.data());
    return { id: ref.id, approvalStatus: 'rejected', restored: 0 };
  }
  if (v.approvalStatus !== 'pending') throw new ServiceError(409, 'NOT_PENDING', 'This place is not waiting for approval');
  await ref.update({ approvalStatus: decision, decidedAt: now, decidedBy: adminUid || null, updatedAt: now });
  let restored = 0;
  if (decision === 'approved') {
    const saves = await db.collection(COLLECTIONS.PLACES).where('globalPlaceId', '==', ref.id).get();
    for (const s of saves.docs) {
      const before = s.data().privacyBeforeApproval;
      if (!before) continue;
      await s.ref.update({ privacy: before, privacyBeforeApproval: admin.firestore.FieldValue.delete(), updatedAt: now });
      restored += 1;
    }
  }
  return { id: ref.id, approvalStatus: decision, restored };
}

module.exports = { isHiddenVenue, isHeldVenue, isOpenSpotPin, needsApproval, onSaveLinked, listPending, decide };
