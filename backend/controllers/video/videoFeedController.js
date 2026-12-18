// controllers/video/videoFeedController.js
// Moment reads: place/user/network feeds, reels, detail and public detail
// Split out of videoController.js (handlers unchanged).
// backend/controllers/videoController.js
const { getFirestore, FieldValue } = require('../../config/firebase');
const { getAcceptedConnectionSnapshots } = require('../../utils/networkAccess');
const { sendServiceError } = require('../../utils/serviceError');
const { COLLECTIONS, serializeDoc, serializeQuerySnapshot } = require('../../models/FirestoreModels');
// Disappearing moments that ran out never show (the sweep deletes them soon after)
const { isExpired, withoutExpired, GONE_CODE, GONE_MESSAGE } = require('../../services/momentExpiry');
const { queryInChunks } = require('../../utils/firestoreChunks');
const { canViewMoment, MOMENT_PRIVACY_LEVELS } = require('../../services/visibility');
const { normalizeUserId } = require('../../services/idService');
const { buildViewerContext, makeViewerContext } = require('../../services/viewerContext');
const { getInnerCircleGrantorIds, getInnerCircleGrantorLists } = require('../../utils/networkAccess');
const { isModerationHidden, isPubliclyViewableMoment } = require('../../services/publicProjection');
const { publicUserCard } = require('../../services/publicUserProjection');
const { clampPagination } = require('../../utils/pagination');
const { withCurrentMomentPlaces } = require('../../services/placeLookup');
const { visibleNetworkMoments, decorateMoments, fetchActivityDataForVideos } = require('../../services/momentFeedService');

// Uncapped ?limit / ?offset let one request read (and bill) a whole feed;
// Firestore charges for every doc an offset skips (security audit 2026-10-01).
const FEED_PAGINATION = { defaultLimit: 20, maxLimit: 100, maxOffset: 1000 };
const db = getFirestore();

// Get videos for a place
exports.getPlaceVideos = async (req, res) => {
  try {
    // Signed in, and each moment's own audience — this used to return every
    // moment at a place to anyone, unauthenticated
    const visible = await momentsVisibleTo(await readyMomentsAt([req.params.placeId]), req.user.uid);
    res.json({ success: true, ...(await page(visible, req)) });
  } catch (error) {
    sendServiceError(res, error, { log: 'Error getting place videos', fallbackMessage: 'Failed to get place videos' });
  }
};

/**
 * Which moment tiers of `ownerId`'s may `viewerId` see? null = nothing (blocked
 * either way, or a private profile the viewer doesn't follow). An anonymous
 * viewer gets public only, and only from a public profile.
 * Shared by both per-user shelves: getUserVideos used to skip this entirely
 * and served every tier to anyone (security audit 2026-10-01).
 */
async function momentTiersVisibleTo(viewerId, ownerId) {
  const { isPrivateProfile } = require('../../services/profilePrivacy');
  if (!viewerId) return isPrivateProfile(ownerId) ? null : ['public'];
  // User viewing their own content - show all. MOMENT_PRIVACY_LEVELS rather
  // than a hand-written list, so a new tier can't go missing here and hide
  // the owner's own moments from them.
  if (normalizeUserId(viewerId) === normalizeUserId(ownerId)) return [...MOMENT_PRIVACY_LEVELS];

  // Build the filter from BOTH relationships: connections can see 'network',
  // people who follow the owner can see 'followers'. They're independent
  // audiences, so a viewer may qualify for either, both, or neither.
  const [connection1, connection2, currentUserDoc] = await Promise.all([
    db.collection(COLLECTIONS.CONNECTIONS)
      .where('userId', '==', viewerId)
      .where('connectedUserId', '==', ownerId)
      .where('status', '==', 'accepted')
      .get(),
    db.collection(COLLECTIONS.CONNECTIONS)
      .where('userId', '==', ownerId)
      .where('connectedUserId', '==', viewerId)
      .where('status', '==', 'accepted')
      .get(),
    db.collection(COLLECTIONS.USERS).doc(viewerId).get()
  ]);


  // A block in either direction empties the shelf entirely
  const { isBlockedEitherWay } = require('../../services/moderationService');
  if (currentUserDoc.exists && isBlockedEitherWay(currentUserDoc.data(), ownerId)) return null;

  const isConnected = !connection1.empty || !connection2.empty;
  const isFollowing = (currentUserDoc.exists ? (currentUserDoc.data().following || []) : []).includes(ownerId);

  // A private profile's public moments need a follow too; a connection
  // clears the followers bar without one (services/visibility.canViewAtTier)
  const tiers = [];
  if (!isPrivateProfile(ownerId) || isConnected || isFollowing) tiers.push('public');
  if (isConnected) tiers.push('network');
  if (isFollowing || isConnected) tiers.push('followers');
  // Single-owner query, so one membership test decides the whole shelf.
  if (isConnected) {
    const grantors = await getInnerCircleGrantorIds(viewerId);
    if (grantors.has(normalizeUserId(ownerId)) || grantors.has(String(ownerId))) {
      tiers.push('innerCircle');
    }
  }
  return tiers.length ? tiers : null;
}

// Get user's videos
// No login required (see routes/videoRoutes.js optionalProtect): the caller's
// relationship to the owner decides the tiers, exactly as getUserReels does.
exports.getUserVideos = async (req, res) => {
  try {
    const { userId } = req.params;
    const { limit, offset } = clampPagination(req.query, FEED_PAGINATION); // security audit 2026-10-01
    const viewerId = req.user?.uid || null;

    const visibilityFilter = await momentTiersVisibleTo(viewerId, userId);
    if (!visibilityFilter) {
      return res.json({ success: true, data: [], hasMore: false });
    }

    const videosQuery = await db.collection(COLLECTIONS.PLACE_VIDEOS)
      .where('userId', '==', userId)
      .where('uploadStatus', '==', 'ready')
      .where('deletedAt', '==', null)
      .where('visibility', 'in', visibilityFilter)
      .orderBy('createdAt', 'desc')
      .limit(limit)
      .offset(offset)
      .get();

    let videos = withoutExpired(serializeQuerySnapshot(videosQuery));
    // Reported-and-hidden moments stay visible ONLY to their owner
    if (normalizeUserId(viewerId) !== normalizeUserId(userId)) {
      videos = videos.filter(v => !isModerationHidden(v));
    }

    // Populate user details
    const userIds = [...new Set(videos.map(v => v.userId))];
    const userDocs = await Promise.all(
      userIds.map(id => db.collection(COLLECTIONS.USERS).doc(id).get())
    );
    
    const usersMap = {};
    userDocs.forEach(doc => {
      if (doc.exists) {
        const userData = doc.data();
        usersMap[doc.id] = {
          id: doc.id,
          displayName: userData.displayName,
          username: userData.username,
          profilePicture: userData.profilePicture,
          bio: userData.bio
        };
      }
    });
    
    // Add user details to videos
    const videosWithUsers = (await withCurrentMomentPlaces(videos)).map(video => ({
      ...video,
      user: usersMap[video.userId] || null
    }));
    
    res.json({
      success: true,
      data: videosWithUsers,
      hasMore: videos.length === limit
    });
  } catch (error) {
    sendServiceError(res, error, { log: 'Error getting user videos', fallbackMessage: 'Failed to get user videos' });
  }
};

// Get video feed
exports.getVideoFeed = async (req, res) => {
  try {
    const userId = req.user.uid;
    const { limit, offset } = clampPagination(req.query, FEED_PAGINATION); // security audit 2026-10-01
    
    // Get user's connections
    const [connections1, connections2] = await getAcceptedConnectionSnapshots(userId, { first: 'userId' });
    
    const connectionIds = new Set([userId]); // Include self
    connections1.docs.forEach(doc => connectionIds.add(doc.data().connectedUserId));
    connections2.docs.forEach(doc => connectionIds.add(doc.data().userId));
    
    // Get videos from connections. Chunked over the connection set — 'in'
    // caps at 30 values and broke past 30 connections. Each chunk is fetched
    // sorted; merge, re-sort, and window to keep limit/offset semantics.
    const pageLimit = limit;
    const pageOffset = offset;
    // Inner-circle moments come from a SECOND query rather than an extra value
    // in the `visibility` IN-list. The list query applies its limit inside
    // Firestore, so post-filtering rows the viewer isn't entitled to would eat
    // into the page and silently truncate it. Two windowed queries merged into
    // the same sort keeps limit/offset honest.
    const grantorIds = Array.from(await getInnerCircleGrantorIds(userId))
      .filter(id => connectionIds.has(id));

    const [connectionVideoDocs, innerCircleVideoDocs] = await Promise.all([
      queryInChunks(connectionIds, chunk =>
        db.collection(COLLECTIONS.PLACE_VIDEOS)
          .where('userId', 'in', chunk)
          .where('uploadStatus', '==', 'ready')
          .where('deletedAt', '==', null)
          .where('visibility', 'in', ['public', 'network'])
          .orderBy('createdAt', 'desc')
          .limit(pageLimit + pageOffset)
          .get()
      ),
      grantorIds.length === 0 ? Promise.resolve([]) : queryInChunks(grantorIds, chunk =>
        db.collection(COLLECTIONS.PLACE_VIDEOS)
          .where('userId', 'in', chunk)
          .where('uploadStatus', '==', 'ready')
          .where('deletedAt', '==', null)
          .where('visibility', '==', 'innerCircle')
          .orderBy('createdAt', 'desc')
          .limit(pageLimit + pageOffset)
          .get()
      )
    ]);
    const seenVideoIds = new Set();
    const videoDocs = [...connectionVideoDocs, ...innerCircleVideoDocs].filter(doc => {
      if (seenVideoIds.has(doc.id)) return false;
      seenVideoIds.add(doc.id);
      return true;
    });
    videoDocs.sort((a, b) => String(b.data().createdAt).localeCompare(String(a.data().createdAt)));

    const videos = withoutExpired(videoDocs).slice(pageOffset, pageOffset + pageLimit)
      .map(doc => serializeDoc(doc))
      .filter(doc => doc !== null);
    
    // Populate user details
    const userIds = [...new Set(videos.map(v => v.userId))];
    const userDocs = await Promise.all(
      userIds.map(id => db.collection(COLLECTIONS.USERS).doc(id).get())
    );
    
    // A card per uploader, never the whole users doc (security audit
    // 2026-12-18: every moment in the feed carried its owner's email, phone,
    // device tokens and block lists). Your own stays as it was.
    const usersMap = {};
    userDocs.forEach(doc => {
      if (doc.exists) {
        usersMap[doc.id] = doc.id === userId ? doc.data() : publicUserCard(doc.data(), { viewerId: userId, id: doc.id });
      }
    });
    
    // Add user details to videos
    const videosWithUsers = (await withCurrentMomentPlaces(videos)).map(video => ({
      ...video,
      user: usersMap[video.userId] || null
    }));
    
    res.json({
      success: true,
      data: videosWithUsers,
      hasMore: videos.length === limit
    });
  } catch (error) {
    sendServiceError(res, error, { log: 'Error getting video feed', fallbackMessage: 'Failed to get video feed' });
  }
};

// Get video details (and track view)
// Build a human, actionable access-denied payload for a gated moment. The
// message tells the viewer exactly what to do; the structured fields let the
// client offer a "Send request"/"Follow" affordance.
function momentAccessDenied(visibility, ownerName, ownerId) {
  const name = ownerName || 'this person';
  if (visibility === 'network') {
    return {
      reason: 'not_connected',
      action: 'connect',
      ownerId,
      ownerName: ownerName || null,
      message: `You're not connected to ${name}. Send them a connection request to view this moment.`
    };
  }
  if (visibility === 'followers') {
    return {
      reason: 'not_following',
      action: 'follow',
      ownerId,
      ownerName: ownerName || null,
      message: `This moment is for ${name}'s followers. Follow ${name} to view it.`
    };
  }
  // Nothing to offer here — being added is the owner's decision, and an
  // "ask to be let in" button would put the viewer in an awkward position.
  if (visibility === 'innerCircle') {
    return {
      reason: 'not_in_inner_circle',
      action: null,
      ownerId,
      ownerName: ownerName || null,
      message: `${name} shared this with their Inner Circle.`
    };
  }
  return {
    reason: 'private',
    action: null,
    ownerId,
    ownerName: ownerName || null,
    message: 'This moment is private.'
  };
}

exports.getVideoDetails = async (req, res) => {
  try {
    const { videoId } = req.params;
    const { quality = 'preview' } = req.query; // preview or full
    const userId = req.user?.uid;

    // Guard against an empty/whitespace id reaching Firestore's .doc(), which
    // throws a raw "documentPath must be a non-empty string" 500. Treat a
    // missing id as a not-found request instead.
    if (!videoId || typeof videoId !== 'string' || videoId.trim() === '') {
      return res.status(404).json({
        success: false,
        message: 'Video not found'
      });
    }

    const videoRef = db.collection(COLLECTIONS.PLACE_VIDEOS).doc(videoId);
    const videoDoc = await videoRef.get();
    
    if (!videoDoc.exists) {
      return res.status(404).json({
        success: false,
        code: 'moment_missing',
        message: 'This moment is no longer available.'
      });
    }
    
    const videoData = videoDoc.data();
    if (isExpired(videoData)) {
      return res.status(410).json({ success: false, code: GONE_CODE, message: GONE_MESSAGE });
    }

    // Visibility check based on the viewer's relationship to the owner.
    // (Previously only 'private' was blocked, so network/followers moments were
    // viewable by anyone holding the id.)
    // Moderation-hidden content: gone for everyone but the owner
    if ((videoData.moderationStatus === 'under_review' || videoData.moderationStatus === 'removed')
        && videoData.userId !== userId) {
      return res.status(404).json({ success: false, message: 'Video not found' });
    }

    if (videoData.userId !== userId) {
      const owner = videoData.userId;

      // A block in either direction makes the content unavailable
      if (userId) {
        const viewerDoc = await db.collection(COLLECTIONS.USERS).doc(userId).get();
        const { isBlockedEitherWay } = require('../../services/moderationService');
        if (viewerDoc.exists && isBlockedEitherWay(viewerDoc.data(), owner)) {
          return res.status(404).json({ success: false, message: 'Video not found' });
        }
      }

      const visibility = videoData.visibility || 'private';
      // Public on a public profile needs no relationship; everything else
      // (a private profile's public moments included) goes by the rule
      let allowed = visibility === 'public' && !require('../../services/profilePrivacy').isPrivateProfile(owner);
      // A relationship-gated moment needs a known viewer. Without one (no auth)
      // only public moments are visible — the context below isn't even built.
      if (!allowed && userId) {
        allowed = canViewMoment(videoData, userId, await buildViewerContext(userId));
      }
      // Not allowed → return a friendly, actionable message naming the owner.
      if (!allowed) {
        let ownerName = null;
        try {
          const ownerDoc = await db.collection(COLLECTIONS.USERS).doc(owner).get();
          if (ownerDoc.exists) ownerName = ownerDoc.data().displayName || null;
        } catch (_) { /* name is best-effort */ }
        return res.status(403).json({
          success: false,
          ...momentAccessDenied(visibility, ownerName, owner)
        });
      }
    }
    
    // Update view count and last viewed
    if (userId && userId !== videoData.userId) {
      await videoRef.update({
        viewCount: FieldValue.increment(1),
        lastViewedAt: new Date().toISOString()
      });
    }
    
    // Return all URLs correctly without overwriting
    // The iOS app expects both videoUrl and previewUrl to be present
    // The place line shows the venue's current name/address (placeLookup)
    const [response] = await withCurrentMomentPlaces([{
      ...serializeDoc(videoDoc)
      // Don't override videoUrl - keep both URLs intact
    }]);
    
    // Get user details
    const userDoc = await db.collection(COLLECTIONS.USERS).doc(videoData.userId).get();
    if (userDoc.exists) {
      // The owner's public card (with `_id` for iOS); only the owner gets
      // their own record back (security audit 2026-12-18)
      response.user = userDoc.id === userId
        ? { _id: userDoc.id, ...userDoc.data() }
        : publicUserCard(userDoc.data(), { viewerId: userId, id: userDoc.id });
    }
    
    // Check if current user has liked this video
    if (userId) {
      const likeDoc = await db.collection(COLLECTIONS.VIDEO_LIKES)
        .doc(`${userId}_${videoId}`)
        .get();
      response.likedByCurrentUser = likeDoc.exists;
    }
    
    res.json({
      success: true,
      data: response
    });
  } catch (error) {
    sendServiceError(res, error, { log: 'Error getting video details', fallbackMessage: 'Failed to get video details' });
  }
};

// MARK: - Reels Specific Endpoints

// Get reels feed with algorithm
exports.getReelsFeed = async (req, res) => {
  try {
    const userId = req.user.uid;
    const { limit, offset } = clampPagination(req.query, FEED_PAGINATION); // security audit 2026-10-01
    // The network moments the viewer may see (services/momentFeedService,
    // shared with Reels for You), then the page's owners, likes and activity
    const { videos, userDoc } = await visibleNetworkMoments(userId, { need: offset + limit });
    const paginatedVideos = videos.slice(offset, offset + limit);
    res.json({
      success: true,
      data: await decorateMoments(paginatedVideos, userId, userDoc),
      hasMore: videos.length > offset + limit
    });
  } catch (error) {
    sendServiceError(res, error, { log: 'Error getting reels feed', fallbackMessage: 'Failed to get reels feed' });
  }
};

// Get user's reels
exports.getUserReels = async (req, res) => {
  try {
    const currentUserId = req.user.uid;
    const { userId } = req.params;
    const { limit, offset } = clampPagination(req.query, FEED_PAGINATION); // security audit 2026-10-01
    
    // Check relationship with target user
    const visibilityFilter = await momentTiersVisibleTo(currentUserId, userId);
    if (!visibilityFilter) {
      return res.json({ success: true, data: [], hasMore: false });
    }

    const videosQuery = await db.collection(COLLECTIONS.PLACE_VIDEOS)
      .where('userId', '==', userId)
      .where('uploadStatus', '==', 'ready')
      .where('deletedAt', '==', null)
      .where('visibility', 'in', visibilityFilter)
      .orderBy('createdAt', 'desc')
      .limit(limit)
      .offset(offset)
      .get();

    let videos = withoutExpired(serializeQuerySnapshot(videosQuery));
    // Reported-and-hidden moments stay visible ONLY to their owner
    if (currentUserId !== userId) {
      videos = videos.filter(v => v.moderationStatus !== 'under_review' && v.moderationStatus !== 'removed');
    }
    
    // Check which videos are liked by current user
    if (videos.length > 0) {
      const videoIds = videos.map(v => v.id);
      // Every video on the page, chunked (Firestore 'in' caps at 30)
      const likeDocs = await queryInChunks(videoIds, chunk => db.collection(COLLECTIONS.VIDEO_LIKES)
        .where('userId', '==', currentUserId)
        .where('videoId', 'in', chunk)
        .get());

      const likedVideoIds = new Set();
      likeDocs.forEach(doc => {
        likedVideoIds.add(doc.data().videoId || doc.id.split('_')[1]);
      });
      
      // Add like status to videos
      videos.forEach(video => {
        video.likedByCurrentUser = likedVideoIds.has(video.id);
      });
    }
    
    // Fetch activity data for videos
    const activitiesMap = await fetchActivityDataForVideos(videos, currentUserId);
    
    // Add activity data to videos
    const videosWithActivity = (await withCurrentMomentPlaces(videos)).map(video => {
      const activity = activitiesMap[video.id];
      return {
        ...video,
        activityId: activity?.id || null,
        activityReactionCount: activity?.reactionCount || 0,
        activityCommentCount: activity?.commentCount || 0,
        userActivityReaction: activity?.userReaction || null
      };
    });
    
    res.json({
      success: true,
      data: videosWithActivity,
      hasMore: videos.length === limit
    });
  } catch (error) {
    sendServiceError(res, error, { log: 'Error getting user reels', fallbackMessage: 'Failed to get user reels' });
  }
};

// Get place's reels
/**
 * The moments `currentUserId` may see out of `allVideos`: no one blocked
 * either way, nothing under moderation (except your own under review), and
 * each moment's own audience (canViewMoment). Shared by every per-place read.
 */
async function momentsVisibleTo(allVideos, currentUserId) {
  if (allVideos.length === 0) return [];
  const videoUserIds = [...new Set(allVideos.map(v => v.userId))];
  // Relationships with every creator (chunked — more than 30 is possible)
  const [connection1Docs, connection2Docs, currentUserDoc] = await Promise.all([
    queryInChunks(videoUserIds, chunk =>
      db.collection(COLLECTIONS.CONNECTIONS)
        .where('userId', '==', currentUserId)
        .where('connectedUserId', 'in', chunk)
        .where('status', '==', 'accepted')
        .get()
    ),
    queryInChunks(videoUserIds, chunk =>
      db.collection(COLLECTIONS.CONNECTIONS)
        .where('userId', 'in', chunk)
        .where('connectedUserId', '==', currentUserId)
        .where('status', '==', 'accepted')
        .get()
    ),
    db.collection(COLLECTIONS.USERS).doc(currentUserId).get()
  ]);
  const connectedUserIds = new Set();
  connection1Docs.forEach(doc => connectedUserIds.add(doc.data().connectedUserId));
  connection2Docs.forEach(doc => connectedUserIds.add(doc.data().userId));
  const followingUserIds = new Set(currentUserDoc.exists ? (currentUserDoc.data().following || []) : []);

  // Blocked either way, or hidden by moderation → never surfaces here
  const { excludedUserIds } = require('../../services/moderationService');
  const excludedIds = excludedUserIds(currentUserDoc.exists ? currentUserDoc.data() : {});
  const viewerCtx = makeViewerContext({
    viewerId: currentUserId,
    connections: connectedUserIds,
    following: followingUserIds,
    innerCircleLists: await getInnerCircleGrantorLists(currentUserId)
  });
  return allVideos.filter(video => {
    if (excludedIds.has(video.userId)) return false;
    if (video.moderationStatus === 'under_review' || video.moderationStatus === 'removed') {
      return video.userId === currentUserId && video.moderationStatus === 'under_review';
    }
    return canViewMoment(video, currentUserId, viewerCtx);
  });
}

const readyMomentsAt = async (placeIds) => {
  const snaps = await queryInChunks(placeIds, chunk =>
    db.collection(COLLECTIONS.PLACE_VIDEOS)
      .where('placeId', 'in', chunk)
      .where('uploadStatus', '==', 'ready')
      .where('deletedAt', '==', null)
      .get()
  );
  const byId = new Map();
  snaps.forEach(doc => byId.set(doc.id, { id: doc.id, ...doc.data() }));
  return withoutExpired([...byId.values()]).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
};

// One page of moments, each with its venue's current name/address
const page = async (items, req) => {
  const { limit, offset } = clampPagination(req.query, FEED_PAGINATION); // security audit 2026-10-01
  return { data: await withCurrentMomentPlaces(items.slice(offset, offset + limit)), hasMore: items.length > offset + limit };
};

exports.getPlaceReels = async (req, res) => {
  try {
    const visible = await momentsVisibleTo(await readyMomentsAt([req.params.placeId]), req.user.uid);
    res.json({ success: true, ...(await page(visible, req)) });
  } catch (error) {
    sendServiceError(res, error, { log: 'Error getting place reels', fallbackMessage: 'Failed to get place reels' });
  }
};

// @desc    Every moment at a place, whoever's save it was posted from (moments
//          are keyed by the uploader's own save id), as this viewer may see
//          them. The place page's Moments row.
// @route   GET /api/videos/reels/venue/:globalPlaceId
// @access  Private
exports.getVenueMoments = async (req, res) => {
  try {
    const { resolveGlobalPlace } = require('../../services/globalPlaceResolver');
    const { saveIdsForPlace } = require('../../services/placePhotoService');
    const { globalPlaceDoc } = await resolveGlobalPlace(req.params.globalPlaceId);
    const placeIds = globalPlaceDoc
      ? await saveIdsForPlace(globalPlaceDoc.id, globalPlaceDoc.data())
      : [req.params.globalPlaceId];
    const visible = await momentsVisibleTo(await readyMomentsAt(placeIds), req.user.uid);
    res.json({ success: true, ...(await page(visible, req)) });
  } catch (error) {
    sendServiceError(res, error, { log: 'Error getting venue moments', fallbackMessage: 'Failed to get moments for this place' });
  }
};

// Get public video details (no auth required)
exports.getPublicVideoDetails = async (req, res) => {
  try {
    const { videoId } = req.params;
    
    // Get video document
    const videoDoc = await db.collection(COLLECTIONS.PLACE_VIDEOS).doc(videoId).get();
    
    if (!videoDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Video not found'
      });
    }
    
    const video = serializeDoc(videoDoc);

    // No login here, so only a public, live, un-moderated moment is
    // described at all — this used to return the place name and address of
    // private moments to anyone holding the id (security audit 2026-10-01).
    // Same 404 as a missing moment, so the id confirms nothing.
    if (!isPubliclyViewableMoment(video) || isExpired(video)) {
      return res.status(404).json({
        success: false,
        message: 'Video not found'
      });
    }

    // The uploader as they are now. Moments store only userId — nothing
    // writes video.userName, so this read "Circles User" for everyone.
    // (Required here, not at the top, to keep this fix to this handler.)
    const { fetchUsersById, nameOf, photoOf } = require('../../services/userLookup');
    const uploader = (await fetchUsersById([video.userId])).get(String(video.userId || ''));

    // Only return public or non-sensitive information
    const publicVideo = {
      id: video.id,
      title: video.title,
      description: video.description,
      thumbnailUrl: video.thumbnailUrl,
      placeName: video.placeName,
      placeId: video.placeId,
      placeAddress: video.placeAddress,
      userName: nameOf(uploader) || video.userName || 'Circles User',
      userPhoto: photoOf(uploader) || video.userPhoto,
      createdAt: video.createdAt,
      likeCount: video.likeCount || 0,
      commentCount: video.commentCount || 0,
      viewCount: video.viewCount || 0,
      // Don't include the actual video URL for non-authenticated users
      hasVideo: !!video.videoUrl,
      duration: video.duration
    };
    
    res.json({
      success: true,
      data: publicVideo
    });
  } catch (error) {
    sendServiceError(res, error, { log: 'Error getting public video details', fallbackMessage: 'Failed to get video details' });
  }
};
