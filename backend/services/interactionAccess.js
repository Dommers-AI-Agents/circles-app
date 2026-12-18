// services/interactionAccess.js
//
// "May this person like, react to, comment on or read the comments of this
// thing?" for the endpoints that take a bare id (security audit 2026-12-18).
//
// The feeds and detail pages decide who SEES a moment, an activity row or a
// check-in. The interaction endpoints underneath them took the id on trust:
// anyone holding (or guessing) an id could read the comments and likers of a
// private moment, comment on it, or react to an activity they were never
// shown — and a block stopped none of it.
//
// No new rule lives here. Each gate asks the rule its object already has:
//   moment     visibility.canViewMoment, as the moment page does
//   activity   activityPrivacy.filterActivitiesForViewer, as the feed and the
//              live push do — or, for a row about a moment or a check-in,
//              seeing that moment / check-in (the Moments tab and a check-in
//              sent to you show rows the grid alone would not)
//   check-in   checkInVisibility.isCheckInVisibleTo plus the owner's grid, as
//              the active and at-place lists do
// plus one thing everywhere: blocked either way reads as "not found".
//
// Removals (unlike, remove a reaction, delete your own comment) are never
// gated: losing access must not trap your own content on someone's post.

const { getFirestore } = require('../config/firebase');
const { COLLECTIONS } = require('../models/FirestoreModels');
const { ServiceError } = require('../utils/serviceError');
const { isSameUser, normalizeUserId } = require('./idService');
const { canViewMoment } = require('./visibility');
const { isModerationHidden } = require('./publicProjection');

const notFound = (what) => new ServiceError(404, 'not_found', `${what} not found`);
const denied = (what) => new ServiceError(403, 'not_visible', `You can't see this ${what}`);

const isBlocked = (ctx, otherId) =>
  !!(ctx && ctx.excluded && otherId && ctx.excluded.has(normalizeUserId(otherId)));

/**
 * The moment page's decision (controllers/video/videoFeedController getVideoDetails),
 * as a verdict. The caller supplies the viewer's context and whether the
 * moment ran out.
 * @returns {'ok'|'missing'|'gone'|'denied'}
 */
function momentVerdict(video, viewerId, ctx, { expired = false } = {}) {
  if (!video || (video.deletedAt !== null && video.deletedAt !== undefined)) return 'missing';
  if (expired) return 'gone';
  const ownerId = video.userId || video.addedBy;
  if (isSameUser(ownerId, viewerId)) return 'ok';
  if (isModerationHidden(video)) return 'missing';
  if (isBlocked(ctx, ownerId)) return 'missing';
  // The rule: public on a public profile needs no relationship; a private
  // profile's public moments, and every narrower tier, need one
  return canViewMoment({ ...video, visibility: video.visibility || 'private' }, viewerId, ctx) ? 'ok' : 'denied';
}

const momentError = (verdict) => {
  if (verdict === 'missing') return new ServiceError(404, 'moment_missing', 'Video not found');
  if (verdict === 'gone') {
    const { GONE_CODE, GONE_MESSAGE } = require('./momentExpiry');
    return new ServiceError(410, GONE_CODE, GONE_MESSAGE);
  }
  return new ServiceError(403, 'moment_not_visible', "You can't see this moment");
};

async function momentVerdictFor(video, viewerId, { ctx = null } = {}) {
  const ownerId = video && (video.userId || video.addedBy);
  if (video && isSameUser(ownerId, viewerId)) {
    return momentVerdict(video, viewerId, null, { expired: require('./momentExpiry').isExpired(video) });
  }
  const viewerCtx = ctx || await require('./viewerContext').buildViewerContext(viewerId);
  return momentVerdict(video, viewerId, viewerCtx, { expired: !!video && require('./momentExpiry').isExpired(video) });
}

/**
 * Loads the moment and throws unless `viewerId` may see it.
 * @returns {Promise<{ref, doc, data}>}
 */
async function assertCanSeeMoment(videoId, viewerId) {
  if (!videoId || typeof videoId !== 'string' || !videoId.trim()) throw momentError('missing');
  const ref = getFirestore().collection(COLLECTIONS.PLACE_VIDEOS).doc(videoId);
  const doc = await ref.get();
  if (!doc.exists) throw momentError('missing');
  const data = doc.data();
  const verdict = await momentVerdictFor(data, viewerId);
  if (verdict !== 'ok') throw momentError(verdict);
  return { ref, doc, data };
}

// --- check-ins --------------------------------------------------------------

/** Is `userId` a participant of any of these group chats? */
async function isInAnyGroup(userId, groupIds) {
  const db = getFirestore();
  const snaps = await Promise.all((groupIds || []).filter(Boolean).map(id =>
    db.collection(COLLECTIONS.CONVERSATIONS).doc(String(id)).get()));
  return snaps.some(snap => snap.exists && Array.isArray(snap.data().participants)
    && snap.data().participants.some(p => isSameUser(p, userId)));
}

/** The active / at-place lists' rule for one check-in (checkInController.visibleCheckIns). */
async function canSeeCheckIn(checkIn, viewerId, { ctx = null } = {}) {
  if (!checkIn) return false;
  if (isSameUser(checkIn.userId, viewerId)) return true;
  const base = ctx || await require('./viewerContext').buildViewerContext(viewerId);
  if (isBlocked(base, checkIn.userId)) return false;
  const { isCheckInVisibleTo } = require('./checkInVisibility');
  if (!(await isCheckInVisibleTo(checkIn, viewerId, { ...base, isInAnyGroup }))) return false;
  const { allowedAudiences, qualifyingAudiences, loadActivityPrivacyByActor } = require('./activityPrivacy');
  const qualifying = qualifyingAudiences(base, checkIn.userId);
  // Sent to this person by name, or marked "Followers" by its owner: the grid
  // is for check-ins made without a choice.
  const named = (checkIn.notifiedUsers || []).some(id => isSameUser(id, viewerId));
  if (qualifying !== null && checkIn.audience !== 'public' && !named) {
    const settings = await loadActivityPrivacyByActor([checkIn.userId]);
    const allowed = allowedAudiences(settings.get(String(checkIn.userId)), 'checkIns');
    if (qualifying.length > 0 && !qualifying.some(audience => allowed[audience])) return false;
  }
  return true;
}

/** Loads the check-in and throws unless `viewerId` may see it. */
async function assertCanSeeCheckIn(checkInId, viewerId) {
  const ref = getFirestore().collection(COLLECTIONS.CHECK_INS).doc(String(checkInId));
  const doc = await ref.get();
  if (!doc.exists) throw notFound('Check-in');
  const data = doc.data();
  if (!(await canSeeCheckIn(data, viewerId))) throw notFound('Check-in');
  return { ref, doc, data };
}

// --- activities -------------------------------------------------------------

const MOMENT_ACTIVITY_TYPES = ['video_uploaded', 'video_liked'];

/** The moment an activity row is about, if it is about one. Pure. */
const momentIdOf = (activity) => {
  if (!activity) return null;
  if (activity.targetType === 'place_video' && activity.targetId) return String(activity.targetId);
  const meta = activity.metadata || {};
  if (MOMENT_ACTIVITY_TYPES.includes(activity.type)) return String(meta.videoId || activity.targetId || '') || null;
  return null;
};

/** May `viewerId` see this activity row? `activity` is the stored row. */
async function canSeeActivity(activity, viewerId, { ctx = null } = {}) {
  if (!activity) return false;
  if (isSameUser(activity.actorId, viewerId)) return true;
  const db = getFirestore();
  const viewerCtx = ctx || await require('./viewerContext').buildViewerContext(viewerId);
  if (isBlocked(viewerCtx, activity.actorId)) return false;

  // The feed's own decision, for one row (as services/sseService does)
  const { filterActivitiesForViewer, loadActivityPrivacyByActor } = require('./activityPrivacy');
  const circleId = activity.targetType === 'circle' ? activity.targetId : activity.circleId;
  const circlesById = new Map();
  if (circleId) {
    const circleDoc = await db.collection(COLLECTIONS.CIRCLES).doc(String(circleId)).get();
    if (circleDoc.exists) circlesById.set(circleDoc.id, circleDoc.data());
  }
  const inFeed = filterActivitiesForViewer({
    activities: [activity], viewerId, viewerCtx, circlesById,
    settingsByActor: await loadActivityPrivacyByActor([activity.actorId])
  }).length === 1;
  if (inFeed) return true;

  // A row the Moments tab or a moment page shows: seeing the moment is enough
  const momentId = momentIdOf(activity);
  if (momentId) {
    const videoDoc = await db.collection(COLLECTIONS.PLACE_VIDEOS).doc(momentId).get();
    if (videoDoc.exists && (await momentVerdictFor(videoDoc.data(), viewerId, { ctx: viewerCtx })) === 'ok') return true;
  }
  // A check-in the viewer was sent
  const checkInId = activity.type === 'check_in' ? (activity.metadata || {}).checkInId : null;
  if (checkInId) {
    const checkInDoc = await db.collection(COLLECTIONS.CHECK_INS).doc(String(checkInId)).get();
    if (checkInDoc.exists && await canSeeCheckIn(checkInDoc.data(), viewerId, { ctx: viewerCtx })) return true;
  }
  return false;
}

/**
 * Loads the activity and throws unless `viewerId` may see it. With
 * `missingOk` (the read endpoints, which always answered an unknown id with
 * an empty list) a missing activity returns null instead of throwing.
 */
async function assertCanSeeActivity(activityId, viewerId, { missingOk = false, ctx = null } = {}) {
  if (!activityId) throw notFound('Activity');
  const doc = await getFirestore().collection(COLLECTIONS.ACTIVITIES).doc(String(activityId)).get();
  if (!doc.exists) {
    if (missingOk) return null;
    throw notFound('Activity');
  }
  const data = doc.data();
  if (!(await canSeeActivity({ id: doc.id, ...data }, viewerId, { ctx }))) throw denied('activity');
  return { doc, data };
}

/** The same for a feed group (several rows of one person): one context for all. */
async function assertCanSeeActivities(activityIds, viewerId) {
  const ids = [...new Set((Array.isArray(activityIds) ? activityIds : []).filter(id => typeof id === 'string' && id))];
  if (ids.length === 0) return;
  const ctx = await require('./viewerContext').buildViewerContext(viewerId);
  for (const id of ids.slice(0, 50)) {
    await assertCanSeeActivity(id, viewerId, { missingOk: true, ctx });
  }
}

module.exports = {
  momentVerdict,
  momentVerdictFor,
  assertCanSeeMoment,
  canSeeCheckIn,
  assertCanSeeCheckIn,
  momentIdOf,
  canSeeActivity,
  assertCanSeeActivity,
  assertCanSeeActivities
};
