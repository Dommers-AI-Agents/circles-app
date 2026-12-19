// backend/services/momentFeedService.js — the network Moments a person may
// see, and the extras a feed row carries. Moved out of
// controllers/video/videoFeedController.getReelsFeed (2026-12-15, no change
// in behaviour) so Reels for You mixes in friends' Moments under exactly the
// same rules: people you're connected to or follow, each moment's own
// audience (services/visibility.canViewMoment), blocks both ways, hidden
// reports and expired disappearing moments left out.
const { getFirestore } = require('../config/firebase');
const { COLLECTIONS, serializeDoc } = require('../models/FirestoreModels');
const { isExpired } = require('./momentExpiry');
const { queryInChunks } = require('../utils/firestoreChunks');
const { canViewMoment } = require('./visibility');
const { makeViewerContext } = require('./viewerContext');
const { getInnerCircleGrantorLists } = require('../utils/networkAccess');
const { withCurrentMomentPlaces } = require('./placeLookup');

const db = getFirestore();

/**
 * The viewer's network for anything people share: who they're connected to
 * or follow (graphIds, themselves included), the tier context for
 * services/visibility checks, their user doc and the people blocked either
 * way. Moments and shared reels use this one definition.
 */
async function viewerNetwork(userId) {
  // Everything that depends only on the viewer, in one round trip
  // (2026-10-12: the feed made ~9 sequential trips, 1-2 s and 5+ s on a
  // cold instance; it now makes 3)
  const [connections1, connections2, userDoc, innerCircleLists] = await Promise.all([
    db.collection(COLLECTIONS.CONNECTIONS)
      .where('userId', '==', userId)
      .where('status', '==', 'accepted')
      .get(),
    db.collection(COLLECTIONS.CONNECTIONS)
      .where('connectedUserId', '==', userId)
      .where('status', '==', 'accepted')
      .get(),
    db.collection(COLLECTIONS.USERS).doc(userId).get(),
    getInnerCircleGrantorLists(userId)
  ]);

  // Separate connections from following for proper visibility filtering
  const connectionIds = new Set([userId]);
  connections1.docs.forEach(doc => connectionIds.add(doc.data().connectedUserId));
  connections2.docs.forEach(doc => connectionIds.add(doc.data().userId));

  const following = userDoc.data()?.following || [];
  const followingIds = new Set(following);

  // Only people you follow or are connected to (Wes, 2026-11-02)
  const allUserIds = new Set([...connectionIds, ...followingIds]);

  // A viewer may see a moment by its visibility + their relationship to the
  // owner. This query already fetches the viewer's whole graph, so the tier
  // check is a predicate over rows in hand.
  const viewerCtx = makeViewerContext({
    viewerId: userId,
    connections: connectionIds,
    following: followingIds,
    innerCircleLists
  });
  const { excludedUserIds } = require('./moderationService');
  const excluded = excludedUserIds(userDoc.data() || {});
  return { graphIds: Array.from(allUserIds), viewerCtx, userDoc, excluded };
}

/**
 * Newest first, every ready moment from the viewer's graph they may see; at
 * least `need` per graph batch are read. Returns { videos, userDoc }.
 */
async function visibleNetworkMoments(userId, { need = 20 } = {}) {
  const { graphIds, viewerCtx, userDoc, excluded } = await viewerNetwork(userId);
  const canView = (v) => canViewMoment(v, userId, viewerCtx);

  // Fetch recent ready moments from everyone in the viewer's graph, batched for
  // Firestore's 30-value IN limit. Visibility is filtered in JS (Firestore
  // allows only one IN per query, so userId-IN can't be combined with a
  // visibility filter) — over-fetch a little to cover filtered-out items.
  const idBatches = [];
  for (let i = 0; i < graphIds.length; i += 30) idBatches.push(graphIds.slice(i, i + 30));

  const snaps = graphIds.length > 0 ? await Promise.all(idBatches.map(batch =>
    db.collection(COLLECTIONS.PLACE_VIDEOS)
      .where('userId', 'in', batch)
      .where('uploadStatus', '==', 'ready')
      .where('deletedAt', '==', null)
      .orderBy('createdAt', 'desc')
      .limit(need + 20)
      .get()
  )) : [];

  // Blocked users vanish in both directions (viewerNetwork), and reported
  // content that hit the auto-hide threshold never surfaces.

  const seenVideoIds = new Set();
  const videos = [];
  snaps.flatMap(s => s.docs).forEach(doc => {
    if (seenVideoIds.has(doc.id)) return;
    const v = serializeDoc(doc);
    if (isExpired(v)) return;
    if (excluded.has(v.userId)) return;
    if (v.moderationStatus === 'under_review' || v.moderationStatus === 'removed') return;
    if (!canView(v)) return;
    seenVideoIds.add(doc.id);
    videos.push(v);
  });
  videos.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  return { videos, userDoc };
}

// Each moment's activity row and the viewer's reaction on it
async function fetchActivityDataForVideos(videos, userId) {
  const videoIds = videos.map(v => v.id);
  if (videoIds.length === 0) return {};

  // Each moment's activity row, in parallel chunks (Firestore 'in' caps)
  const activityDocs = await queryInChunks(videoIds, ids => db.collection(COLLECTIONS.ACTIVITIES)
    .where('targetType', '==', 'place_video')
    .where('targetId', 'in', ids)
    .get());
  const activitiesMap = {};
  activityDocs.forEach(doc => {
    const activity = serializeDoc(doc);
    activitiesMap[activity.targetId] = activity;
  });

  // The viewer's reaction on every one of them (this used to check only the
  // first 10, so reactions on later moments in a page showed as none)
  const activityIds = Object.values(activitiesMap).map(a => a.id);
  if (activityIds.length > 0) {
    const reactionDocs = await queryInChunks(activityIds, ids => db.collection(COLLECTIONS.ACTIVITY_REACTIONS)
      .where('activityId', 'in', ids)
      .where('userId', '==', userId)
      .get());
    const userReactions = {};
    reactionDocs.forEach(doc => {
      const reaction = doc.data();
      userReactions[reaction.activityId] = reaction.emoji;
    });
    Object.values(activitiesMap).forEach(activity => {
      activity.userReaction = userReactions[activity.id] || null;
    });
  }

  return activitiesMap;
}

/** Owners, the viewer's likes, activity counts and the live venue name on each moment. */
async function decorateMoments(videos, userId, userDoc) {
  const userIds = [...new Set(videos.map(v => v.userId))];
  const videoIds = videos.map(v => v.id);
  const [userDocs, likeDocs, activitiesMap] = await Promise.all([
    userIds.length ? db.getAll(...userIds.map(id => db.collection(COLLECTIONS.USERS).doc(id))) : [],
    queryInChunks(videoIds, ids => db.collection(COLLECTIONS.VIDEO_LIKES)
      .where('userId', '==', userId)
      .where('videoId', 'in', ids)
      .get()),
    fetchActivityDataForVideos(videos, userId)
  ]);

  // Viewer's follow state rides along so the reel cell can render
  // Follow vs already-following without a second request
  const viewerFollowing = new Set((userDoc.data() || {}).following || []);
  const usersMap = {};
  userDocs.forEach(doc => {
    if (doc.exists) {
      const userData = doc.data();
      usersMap[doc.id] = {
        id: doc.id,
        displayName: userData.displayName,
        profilePicture: userData.profilePicture,
        isVerified: userData.isVerified || false,
        isFollowing: viewerFollowing.has(doc.id)
      };
    }
  });

  const likedVideoIds = new Set();
  likeDocs.forEach(doc => {
    const [, videoId] = doc.id.split('_');
    likedVideoIds.add(videoId);
  });

  return (await withCurrentMomentPlaces(videos)).map(video => {
    const activity = activitiesMap[video.id];
    return {
      ...video,
      user: usersMap[video.userId] || null,
      likedByCurrentUser: likedVideoIds.has(video.id),
      activityId: activity?.id || null,
      activityReactionCount: activity?.reactionCount || 0,
      activityCommentCount: activity?.commentCount || 0,
      userActivityReaction: activity?.userReaction || null
    };
  });
}

module.exports = { viewerNetwork, visibleNetworkMoments, decorateMoments, fetchActivityDataForVideos };
