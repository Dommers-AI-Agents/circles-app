// controllers/places/placeSocialController.js
// Place likes, savers, comments, replies and view tracking (social data lives on globalPlaces)
// Split out of firebasePlaceController.js (handlers unchanged).
// backend/controllers/firebasePlaceController.js
const admin = require('firebase-admin');
const { projectPublicUser } = require('../../services/publicUserProjection');
const { getFirestore } = require('../../config/firebase');
const { COLLECTIONS, serializeDoc } = require('../../models/FirestoreModels');
const { normalizeUserId, isSameUser } = require('../../services/idService');
const { ensureGlobalPlaceLink } = require('../../services/globalPlaceResolver');
const { GLOBAL_COLLECTIONS } = require('../../models/GlobalPlace');
const notificationService = require('../../services/notificationService');
const { trackPlaceView, trackPlaceLiked } = require('../../services/activityService');
const rewardService = require('../../services/rewardService');
const piggyBankService = require('../../services/piggyBankService');
const { getGlobalSocial } = require('../../services/placeReadService');
const { canViewCircleFor } = require('../../services/circleAccess');
const { sendServiceError } = require('../../utils/serviceError');
const { canViewCircle } = require('../../services/visibility');
const { makeViewerContext } = require('../../services/viewerContext');
const { getInnerCircleGrantorLists } = require('../../utils/networkAccess');
const { showsInPeopleList, HIDDEN_ACCOUNT_FIELDS } = require('../../services/hiddenAccounts');
const { getDocsById } = require('../../utils/batchGet');
const db = getFirestore();

// @desc    Like a place
// @route   POST /api/places/:id/like
// @access  Private
exports.likePlace = async (req, res, next) => {
  try {
    const placeId = req.params.id;
    const userId = req.user.uid;
    
    // Get the place
    const placeRef = db.collection(COLLECTIONS.PLACES).doc(placeId);
    const placeDoc = await placeRef.get();
    
    if (!placeDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Place not found'
      });
    }
    
    const place = serializeDoc(placeDoc);
    
    // Check if user has permission to view this place
    const circleRef = db.collection(COLLECTIONS.CIRCLES).doc(place.circleId);
    const circleDoc = await circleRef.get();
    const circle = serializeDoc(circleDoc);
    
    if (!(await canViewCircleFor(circle, userId))) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to like this place'
      });
    }
    
    // Likes live on the canonical venue record: one transaction, no matter
    // how many saved copies of the place exist
    const globalPlaceId = place.globalPlaceId || await ensureGlobalPlaceLink(placeDoc);
    if (!globalPlaceId) {
      return res.status(500).json({
        success: false,
        message: 'Place is not linked to a global place record'
      });
    }

    const globalPlaceRef = db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(globalPlaceId);
    const { alreadyLiked, updatedLikes } = await db.runTransaction(async (transaction) => {
      const globalDoc = await transaction.get(globalPlaceRef);
      const likes = (globalDoc.exists && globalDoc.data().likes) || [];
      const liked = likes.includes(userId);
      const newLikes = liked ? likes.filter(id => id !== userId) : [...likes, userId];
      transaction.update(globalPlaceRef, {
        likes: newLikes,
        likesCount: newLikes.length,
        updatedAt: new Date().toISOString()
      });
      return { alreadyLiked: liked, updatedLikes: newLikes };
    });

    const updatedPlace = {
      ...place,
      globalPlaceId,
      likes: updatedLikes,
      likesCount: updatedLikes.length
    };
    
    // Send notification to place owner if someone liked their place (not unliked, and not their own place)
    if (!alreadyLiked && place.addedBy !== userId) {
      await notificationService.sendPlaceLikeNotification(
        place.addedBy,
        userId,
        placeId,
        place.name
      );
    }

    // Piggy bank: a nickel for your first like on this venue (not unlikes,
    // not your own places; per-venue dedup means a relike can't re-mint).
    // Awaited so the response can carry the credit and the app can play the
    // coin-drop — credit() never throws.
    let piggyBank = null;
    if (!alreadyLiked && place.addedBy !== userId) {
      piggyBank = await piggyBankService.credit({
        userId,
        eventType: 'place_liked',
        sourceRef: { globalPlaceId }
      });
    }

    res.status(200).json({
      success: true,
      liked: !alreadyLiked,
      place: updatedPlace,
      piggyBank
    });
    
    // Track comprehensive activity for likes (not unlikes) with connection notifications
    if (!alreadyLiked) {
      await trackPlaceLiked(
        placeId,
        place.name || 'Unknown Place',
        place.circleId,
        circle.name || 'Unknown Circle',
        userId,
        place.addedBy
      );
    }
    
  } catch (error) {
    console.error('Error liking place:', error);
    next(error);
  }
};

// @desc    Get likes for a place
// @route   GET /api/places/:id/likes
// @access  Private
exports.getPlaceLikes = async (req, res, next) => {
  try {
    const placeId = req.params.id;
    const userId = req.user.uid;
    
    // Get the place
    const placeRef = db.collection(COLLECTIONS.PLACES).doc(placeId);
    const placeDoc = await placeRef.get();
    
    if (!placeDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Place not found'
      });
    }
    
    const place = serializeDoc(placeDoc);
    
    // Check if user has permission to view this place (same logic as likePlace)
    const circleRef = db.collection(COLLECTIONS.CIRCLES).doc(place.circleId);
    const circleDoc = await circleRef.get();
    const circle = serializeDoc(circleDoc);
    
    if (!(await canViewCircleFor(circle, userId))) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to view likes for this place'
      });
    }
    
    // Likes live on the canonical venue record
    const { likes } = await getGlobalSocial(placeDoc);
    // The place at the top of Liked by (read alongside the people)
    const placePhoto = require('../../services/placePhoto').resolvePlacePhoto({ save: place }).catch(() => null);
    const header = async () => ({ name: place.name || null, photoUrl: (await placePhoto) || null });

    if (likes.length === 0) {
      return res.status(200).json({
        success: true,
        likes: [],
        count: 0,
        place: await header()
      });
    }

    // Each liker once (a complex "x.uid.y" id names its middle part)
    const likerIds = [...new Set(likes.map(normalizeUserId).filter(Boolean))];
    const [userDocs, people] = await Promise.all([
      getDocsById(COLLECTIONS.USERS, likerIds),
      peopleContext(userId)
    ]);
    // The same card Saved by gives (Wes, 2026-12-08: "all screen views are
    // pretty and rich"): their tie to you, place count and city
    const validUsers = likerIds
      .map(id => userDocs.get(id))
      .filter(doc => doc && doc.exists && showsInPeopleList(doc.id, doc.data(), userId))
      .map(doc => personCard(serializeDoc(doc), userId, people));
    await addCityLines(validUsers);
    // You first, then your network, then everyone else (in the order they liked it)
    validUsers.sort((a, b) => peopleRank(a) - peopleRank(b));

    res.status(200).json({
      success: true,
      likes: validUsers,
      count: validUsers.length,
      place: await header()
    });

  } catch (error) {
    console.error('Error fetching place likes:', error);
    next(error);
  }
};

// The requester's tie to everyone, for the people cards on Saved by and
// Liked by. Connections are stored per direction, so both are read; outgoing
// statuses are kept so a request they sent reads 'pending'.
const peopleContext = async (userId) => {
  const [outgoing, incomingAccepted, currentUserDoc, placeCounts] = await Promise.all([
    db.collection(COLLECTIONS.CONNECTIONS)
      .where('userId', '==', userId)
      .get(),
    db.collection(COLLECTIONS.CONNECTIONS)
      .where('connectedUserId', '==', userId)
      .where('status', '==', 'accepted')
      .get(),
    db.collection(COLLECTIONS.USERS).doc(userId).get(),
    require('../../services/userStatsCache').getPlaceCountMap()
  ]);
  const statusById = new Map();
  outgoing.forEach(doc => {
    const conn = doc.data();
    statusById.set(normalizeUserId(conn.connectedUserId), conn.status);
  });
  incomingAccepted.forEach(doc => {
    statusById.set(normalizeUserId(doc.data().userId), 'accepted');
  });
  const connectedIds = new Set(
    [...statusById.entries()]
      .filter(([, status]) => status === 'accepted')
      .map(([id]) => id)
  );
  // Follow state, to render Follow/Connect buttons
  const following = new Set((currentUserDoc.data() || {}).following || []);
  return { statusById, connectedIds, following, placeCounts };
};

// One person as a card. The location fields ride along only until
// addCityLines has read them.
const personCard = (userData, userId, { statusById, following, placeCounts }) => ({
  _id: userData.id,
  displayName: userData.displayName,
  profilePicture: userData.profilePicture,
  bio: userData.bio,
  connectionStatus: userData.id === userId
    ? 'self'
    : (statusById.get(userData.id) || 'none'),
  isFollowing: following.has(userData.id),
  placesCount: (placeCounts.get(userData.id) || {}).placesCount || 0,
  location: userData.location || null,
  assumedLocation: userData.assumedLocation || null,
  preferences: userData.preferences || null
});

// City line: the profile's, else the one assumed from their saves;
// nothing when they turned "show my city" off
const addCityLines = async (cards) => {
  await require('../../services/userCardEnrichment').decorateUserCards(cards, { activityReason: false });
  for (const card of cards) {
    card.city = typeof card.location === 'string' && card.location ? card.location : null;
    delete card.location;
    delete card.assumedLocation;
    delete card.preferences;
  }
};

// You first, then your network, then everyone else
const peopleRank = (card) => (card.connectionStatus === 'self' ? 0 : card.connectionStatus === 'accepted' ? 1 : 2);

const isoOf = (value) => {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (typeof value.toDate === 'function') return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  return null;
};

/**
 * What one saver's visible saves of a venue say: the circles they put it in,
 * when they first saved it, their latest 0–10 rating, and a photo they took.
 * @param {object[]} saves  that saver's saves the requester may see
 * @param {Map<string, object>} circlesById
 */
const saverStory = (saves, circlesById) => {
  const circles = [];
  const seen = new Set();
  let savedAt = null;
  let rating = null;
  let ratedAt = '';
  let photoUrl = null;
  for (const save of saves) {
    const circle = save.circleId && circlesById.get(save.circleId);
    if (circle && circle.name && !seen.has(save.circleId)) {
      seen.add(save.circleId);
      circles.push({ id: save.circleId, name: circle.name });
    }
    const created = isoOf(save.createdAt);
    if (created && (!savedAt || created < savedAt)) savedAt = created;
    if (Number.isInteger(save.userRating)) {
      const at = isoOf(save.userRatedAt) || created || '';
      if (rating === null || at > ratedAt) { rating = save.userRating; ratedAt = at; }
    }
    if (!photoUrl && typeof save.ownPhotoUrl === 'string' && save.ownPhotoUrl
        && !save.ownPhotoUrl.includes('maps.googleapis.com')) {
      photoUrl = save.ownPhotoUrl;
    }
  }
  return { circles, savedAt, rating, photoUrl };
};

// @desc    Get users who saved this place (across all circles containing it)
// @route   GET /api/places/:id/savers
// @access  Private
exports.getPlaceSavers = async (req, res, next) => {
  try {
    const placeId = req.params.id;
    const userId = req.user.uid;

    const placeDoc = await db.collection(COLLECTIONS.PLACES).doc(placeId).get();
    if (!placeDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Place not found'
      });
    }
    const place = serializeDoc(placeDoc);

    // Find every saved copy of this place via its canonical venue link
    // (googlePlaceId fallback for any doc the backfill missed)
    let placeDocs = [placeDoc];
    const saversGlobalId = place.globalPlaceId || await ensureGlobalPlaceLink(placeDoc);
    if (saversGlobalId) {
      const snapshot = await db.collection(COLLECTIONS.PLACES)
        .where('globalPlaceId', '==', saversGlobalId)
        .get();
      if (!snapshot.empty) {
        placeDocs = snapshot.docs;
      }
    } else if (place.googlePlaceId) {
      const snapshot = await db.collection(COLLECTIONS.PLACES)
        .where('googlePlaceId', '==', place.googlePlaceId)
        .get();
      if (!snapshot.empty) {
        placeDocs = snapshot.docs;
      }
    }

    // Group circle IDs by saver. An unsaved copy (deletedAt, sitting in its
    // owner's trash) is not a save: counting it kept people listed as saving
    // a place they had removed (Wes, 2026-10-16: a CVS unsaved in August
    // still read "saved by me").
    const circleIdsBySaver = new Map();
    // Each saver's saves themselves: whether they show is decided per save by
    // its own privacy first (Wes, 2026-11-03: "If someone makes a place
    // public, it's okay to share who saved it")
    const savesBySaver = new Map();
    for (const doc of placeDocs) {
      const data = doc.data();
      if (data.deletedAt) continue;
      const saverId = normalizeUserId(data.addedBy);
      if (!saverId) continue;
      if (!circleIdsBySaver.has(saverId)) {
        circleIdsBySaver.set(saverId, new Set());
        savesBySaver.set(saverId, []);
      }
      savesBySaver.get(saverId).push(data);
      if (data.circleId) {
        circleIdsBySaver.get(saverId).add(data.circleId);
      }
    }

    // Test and App Review accounts aren't savers anyone should see or count
    // (Wes, 2026-12-08: "why is this tester showing up")
    const saverDocs = await getDocsById(COLLECTIONS.USERS, [...circleIdsBySaver.keys()], { fields: HIDDEN_ACCOUNT_FIELDS });
    for (const saverId of [...circleIdsBySaver.keys()]) {
      const doc = saverDocs.get(saverId);
      if (!showsInPeopleList(saverId, doc && doc.exists ? doc.data() : undefined, userId)) {
        circleIdsBySaver.delete(saverId);
        savesBySaver.delete(saverId);
      }
    }

    const totalCount = circleIdsBySaver.size;
    if (totalCount === 0) {
      return res.status(200).json({
        success: true,
        savers: [],
        count: 0,
        totalCount: 0
      });
    }

    // Load all involved circles in one batch to check visibility
    const circleIds = [...new Set([...circleIdsBySaver.values()].flatMap(set => [...set]))];
    const circleRefs = circleIds.map(id => db.collection(COLLECTIONS.CIRCLES).doc(id));
    const circleDocs = circleRefs.length ? await db.getAll(...circleRefs) : [];
    const circlesById = new Map();
    circleDocs.forEach(doc => {
      if (doc.exists) circlesById.set(doc.id, serializeDoc(doc));
    });

    const people = await peopleContext(userId);
    const connectedIds = people.connectedIds;

    // A saver is visible if at least one circle holding their save is visible
    // to the requester
    const saverViewerCtx = makeViewerContext({
      viewerId: userId,
      connections: connectedIds,
      following: await require('../../services/viewerContext').followingOf(userId),
      innerCircleLists: await getInnerCircleGrantorLists(userId)
    });
    const { canSeePlace } = require('../../services/visibility');
    // A saver shows when any one of their saves of this venue is one the
    // requester may see (the place's privacy, else its circle's)
    // Only the saves the requester may see: they decide whether the saver
    // shows at all, and they're all the richer card ever describes
    const visibleSavesBySaver = new Map();
    for (const [saverId, saves] of savesBySaver.entries()) {
      const visible = saves.filter(save => canSeePlace(save, circlesById.get(save.circleId), userId, saverViewerCtx));
      if (visible.length) visibleSavesBySaver.set(saverId, visible);
    }
    const visibleSaverIds = [...visibleSavesBySaver.keys()];

    if (visibleSaverIds.length === 0) {
      return res.status(200).json({
        success: true,
        savers: [],
        count: 0,
        totalCount
      });
    }

    const userRefs = visibleSaverIds.map(id => db.collection(COLLECTIONS.USERS).doc(id));
    const [userDocs, placePhoto] = await Promise.all([
      db.getAll(...userRefs),
      require('../../services/placePhoto').resolvePlacePhoto({ save: place })
    ]);
    const savers = userDocs
      .filter(doc => doc.exists)
      .map(doc => {
        const userData = serializeDoc(doc);
        return {
          ...personCard(userData, userId, people),
          // The richer card (Wes, 2026-12-08: "make it pretty? Richer?").
          // Everything here comes from saves the requester may already see.
          ...saverStory(visibleSavesBySaver.get(userData.id) || [], circlesById)
        };
      });
    await addCityLines(savers);
    // You first, then your network, then the most recent saves
    savers.sort((a, b) => peopleRank(a) - peopleRank(b) || String(b.savedAt || '').localeCompare(String(a.savedAt || '')));

    res.status(200).json({
      success: true,
      savers,
      count: savers.length,
      totalCount,
      place: { name: place.name || null, photoUrl: placePhoto || null }
    });

  } catch (error) {
    console.error('Error fetching place savers:', error);
    next(error);
  }
};

// @desc    Get comments for a place
// @route   GET /api/places/:id/comments
// @access  Private
exports.getPlaceComments = async (req, res, next) => {
  try {
    const placeId = req.params.id;
    const userId = req.user.uid;
    
    console.log('🔍 getPlaceComments called:', {
      placeId,
      userId,
      timestamp: new Date().toISOString()
    });
    
    // Get the place to check permissions
    const placeRef = db.collection(COLLECTIONS.PLACES).doc(placeId);
    const placeDoc = await placeRef.get();
    
    if (!placeDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Place not found'
      });
    }
    
    const place = serializeDoc(placeDoc);
    
    // Skip circle permission checks for places without circleId
    // (these are check-in places that already passed security checks to be displayed)
    if (place.circleId) {
      // Check permissions (same as likePlace)
      const circleRef = db.collection(COLLECTIONS.CIRCLES).doc(place.circleId);
      const circleDoc = await circleRef.get();
      const circle = serializeDoc(circleDoc);
      
      if (!(await canViewCircleFor(circle, userId))) {
        return res.status(403).json({
          success: false,
          message: 'Not authorized to view comments for this place'
        });
      }
    }
    
    // Comments are keyed by the canonical venue record, shared by every copy
    console.log('📋 Fetching top-level comments for global place of:', placeId);
    const { globalPlaceId } = await getGlobalSocial(placeDoc);
    const commentsSnapshot = globalPlaceId
      ? await db.collection('placeComments').where('globalPlaceId', '==', globalPlaceId).get()
      : await db.collection('placeComments').where('placeId', '==', placeId).get();
    const commentDocs = [...commentsSnapshot.docs];
    commentDocs.sort((a, b) => String(b.data().createdAt || '').localeCompare(String(a.data().createdAt || '')));

    console.log(`✅ Found ${commentDocs.length} comments for place ${placeId}`);

    // Blocked authors (either direction) and moderation-hidden comments are
    // invisible to this viewer
    const viewerDocForComments = await db.collection(COLLECTIONS.USERS).doc(userId).get();
    const { excludedUserIds: excludedForComments } = require('../../services/moderationService');
    const commentExcluded = excludedForComments(viewerDocForComments.exists ? viewerDocForComments.data() : {});

    const comments = [];
    for (const doc of commentDocs) {
      const comment = serializeDoc(doc);
      if (commentExcluded.has(comment.userId)) continue;
      if (comment.moderationStatus === 'under_review' || comment.moderationStatus === 'removed') continue;

      // Only include top-level comments (no parentCommentId or parentCommentId is null/undefined)
      if (!comment.parentCommentId) {
        // Get user details
        const userDoc = await db.collection(COLLECTIONS.USERS).doc(comment.userId).get();
        if (userDoc.exists) {
          comment.user = projectPublicUser(serializeDoc(userDoc));
        }
        
        // Ensure replyCount is included (default to 0 if not present)
        if (comment.replyCount === undefined || comment.replyCount === null) {
          comment.replyCount = 0;
        }
        
        comments.push(comment);
      }
    }
    
    // Owner badge: comments written by the venue's verified owner render as
    // the store speaking (one venue lookup per request)
    try {
      const placeData = placeDoc.data();
      const venue = await rewardService.findVenueByPlace(
        globalPlaceId || placeId, placeData.googlePlaceId || null);
      if (venue && (venue.ownerUserId || (venue.managerUserIds || []).length)) {
        const team = [venue.ownerUserId, ...(venue.managerUserIds || [])].filter(Boolean);
        comments.forEach((c) => {
          if (team.some((id) => isSameUser(c.userId, id))) c.isVenueOwner = true;
        });
      }
    } catch (badgeError) {
      console.error('⚠️ Owner-badge decoration failed (non-fatal):', badgeError.message);
    }

    console.log(`📤 Returning ${comments.length} comments with user details`);
    res.status(200).json({
      success: true,
      comments: comments
    });

  } catch (error) {
    console.error('Error getting place comments:', error);
    next(error);
  }
};

// @desc    Add comment to a place
// @route   POST /api/places/:id/comments
// @access  Private
exports.addPlaceComment = async (req, res, next) => {
  try {
    const placeId = req.params.id;
    const userId = req.user.uid;
    const { text } = req.body;
    
    console.log('💬 addPlaceComment called:', {
      placeId,
      userId,
      text: text?.substring(0, 50) + (text?.length > 50 ? '...' : ''),
      timestamp: new Date().toISOString()
    });
    
    if (!text || text.trim() === '') {
      return res.status(400).json({
        success: false,
        message: 'Comment text is required'
      });
    }
    
    // Get the place to check permissions
    const placeRef = db.collection(COLLECTIONS.PLACES).doc(placeId);
    const placeDoc = await placeRef.get();
    
    if (!placeDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Place not found'
      });
    }
    
    const place = serializeDoc(placeDoc);
    
    // Check permissions (same as likePlace)
    const circleRef = db.collection(COLLECTIONS.CIRCLES).doc(place.circleId);
    const circleDoc = await circleRef.get();
    const circle = serializeDoc(circleDoc);
    
    if (!(await canViewCircleFor(circle, userId))) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to comment on this place'
      });
    }
    
    // Everything after the permission check is shared with check-in notes
    const { postPlaceComment } = require('../../services/placeCommentService');
    const { comment, piggyBank } = await postPlaceComment({ placeDoc, userId, text });
    console.log('✅ Comment saved successfully with ID:', comment.id);

    res.status(201).json({
      success: true,
      data: comment,
      piggyBank
    });
    
  } catch (error) {
    console.error('Error adding place comment:', error);
    next(error);
  }
};

// @desc    Edit your own comment on a place
// @route   PATCH /api/places/:placeId/comments/:commentId   body { text }
// @access  Private (the comment's author)
exports.editPlaceComment = async (req, res) => {
  try {
    const { editPlaceComment } = require('../../services/placeCommentService');
    const comment = await editPlaceComment({
      placeId: req.params.placeId, commentId: req.params.commentId, userId: req.user.uid, text: req.body.text
    });
    res.status(200).json({ success: true, data: comment });
  } catch (error) {
    sendServiceError(res, error, { log: 'Edit place comment', fallbackCode: 'EDIT_FAILED', fallbackMessage: 'Could not save the comment' });
  }
};

// @desc    Delete a comment from a place
// @route   DELETE /api/places/:placeId/comments/:commentId
// @access  Private (the comment's author, or the owner of the save it was written on)
exports.deletePlaceComment = async (req, res, next) => {
  try {
    const { placeId, commentId } = req.params;
    const userId = req.user.uid;
    
    // Get the comment
    const commentRef = db.collection('placeComments').doc(commentId);
    const commentDoc = await commentRef.get();
    
    if (!commentDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Comment not found'
      });
    }
    
    const comment = serializeDoc(commentDoc);

    // Get the place to check ownership
    const placeRef = db.collection(COLLECTIONS.PLACES).doc(placeId);
    const placeDoc = await placeRef.get();

    if (!placeDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Place not found'
      });
    }

    const place = serializeDoc(placeDoc);

    // Who may delete: the comment's author, or the owner of the very save it
    // was written on. Having saved the same venue gives no say over other
    // people's comments (2026-11-24: any saver could delete any comment by
    // naming their own save of the venue).
    const { commentPermissions } = require('../../services/placeCommentRules');
    const { belongs, canDelete } = commentPermissions({ comment, place, placeId, userId });
    if (!belongs) {
      return res.status(400).json({
        success: false,
        message: 'Comment does not belong to this place'
      });
    }
    if (!canDelete) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to delete this comment'
      });
    }

    // Delete the comment
    await commentRef.delete();

    // Keep the venue's comment counter current
    const counterGlobalId = comment.globalPlaceId || place.globalPlaceId;
    if (counterGlobalId) {
      await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(counterGlobalId).update({
        commentsCount: admin.firestore.FieldValue.increment(-1)
      }).catch(err => console.error('⚠️ Failed to decrement commentsCount:', err.message));
    }

    // A deleted comment must not live on in the home feed: remove the
    // place_commented activity addPlaceComment created for it. New activities
    // carry metadata.commentId; older ones are matched by comment text.
    try {
      const activityHits = await db.collection('activities')
        .where('type', '==', 'place_commented')
        .where('actorId', '==', String(comment.userId))
        .where('targetId', '==', comment.placeId)
        .get();
      const byId = activityHits.docs.filter((doc) => doc.data().metadata?.commentId === commentId);
      const matches = byId.length > 0
        ? byId
        : activityHits.docs.filter((doc) =>
            !doc.data().metadata?.commentId &&
            (doc.data().metadata?.comment || null) === (comment.text || null));
      await Promise.all(matches.map((doc) => doc.ref.delete()));
      if (matches.length > 0) {
        console.log(`🧹 Removed ${matches.length} place_commented activity for deleted comment ${commentId}`);
      }
    } catch (activityError) {
      console.error('⚠️ Failed to remove place_commented activity:', activityError.message);
    }
    
    res.status(200).json({
      success: true,
      message: 'Comment deleted successfully'
    });
    
  } catch (error) {
    console.error('Error deleting place comment:', error);
    next(error);
  }
};

// @desc    Like or unlike a comment
// @route   POST /api/places/:placeId/comments/:commentId/like
// @access  Private
exports.likeComment = async (req, res, next) => {
  try {
    const { placeId, commentId } = req.params;
    const userId = req.user.uid;
    
    // Get the comment
    const commentRef = db.collection('placeComments').doc(commentId);
    const commentDoc = await commentRef.get();
    
    if (!commentDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Comment not found'
      });
    }
    
    const comment = serializeDoc(commentDoc);

    // Get the place to check permissions
    const placeRef = db.collection(COLLECTIONS.PLACES).doc(placeId);
    const placeDoc = await placeRef.get();

    if (!placeDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Place not found'
      });
    }

    const place = serializeDoc(placeDoc);

    // Comments are global per venue: the comment belongs here if it was made
    // on this copy OR on any copy of the same venue
    const likeSameVenue = comment.globalPlaceId && place.globalPlaceId &&
      comment.globalPlaceId === place.globalPlaceId;
    if (comment.placeId !== placeId && !likeSameVenue) {
      return res.status(400).json({
        success: false,
        message: 'Comment does not belong to this place'
      });
    }

    // Check permissions (same as viewing place)
    const circleRef = db.collection(COLLECTIONS.CIRCLES).doc(place.circleId);
    const circleDoc = await circleRef.get();
    const circle = serializeDoc(circleDoc);
    
    if (!(await canViewCircleFor(circle, userId))) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to like comments on this place'
      });
    }
    
    // Toggle like
    const currentLikes = comment.likes || [];
    const alreadyLiked = currentLikes.includes(userId);
    
    let updatedLikes;
    let updatedLikesCount;
    
    if (alreadyLiked) {
      // Unlike - remove user from likes array
      updatedLikes = currentLikes.filter(id => id !== userId);
      updatedLikesCount = Math.max(0, (comment.likesCount || 0) - 1);
    } else {
      // Like - add user to likes array
      updatedLikes = [...currentLikes, userId];
      updatedLikesCount = (comment.likesCount || 0) + 1;
    }
    
    // Update comment
    await commentRef.update({
      likes: updatedLikes,
      likesCount: updatedLikesCount,
      updatedAt: new Date().toISOString()
    });
    
    // Track activity if liking (not unliking). Unlike/re-like cycles used to
    // mint a NEW activity every time (and unliking left the old one) — the
    // feed showed "liked a comment" rows two and three deep for one comment.
    const existingActivity = await db.collection('activities')
      .where('type', '==', 'comment_liked')
      .where('actorId', '==', userId)
      .where('targetId', '==', commentId)
      .get();
    if (alreadyLiked) {
      // Unliking: retire the activity row(s)
      for (const doc of existingActivity.docs) {
        await doc.ref.delete().catch(() => {});
      }
    }
    if (!alreadyLiked && existingActivity.empty) {
      const { createActivity } = require('../../services/activity/createActivity');
      await createActivity(
        'comment_liked',
        userId,
        'comment',
        commentId,
        // Plain place name: iOS renders "liked a comment on <targetName>",
        // so "Comment on X" here doubled into "a comment on Comment on X"
        place.name,
        {
          placeId: placeId,
          placeName: place.name,
          circleId: place.circleId,
          circleName: circle.name || 'Unknown Circle',
          commentText: comment.text,
          commentAuthorId: comment.userId
        }
      );
    }
    
    // Piggy bank: a nickel for hearting a comment — not your own, one per
    // comment ever (dedup key), unlike/relike can't re-mint. Awaited so the
    // response carries the credit and the app can play the deposit animation.
    let piggyBank = null;
    if (!alreadyLiked && comment.userId !== userId) {
      piggyBank = await require('../../services/piggyBankService').credit({
        userId,
        eventType: 'comment_liked',
        sourceRef: { commentId }
      });
    }

    res.status(200).json({
      success: true,
      liked: !alreadyLiked,
      likesCount: updatedLikesCount,
      piggyBank
    });
    
  } catch (error) {
    console.error('Error liking/unliking comment:', error);
    next(error);
  }
};

// @desc    Add reply to a place comment
// @route   POST /api/places/:id/comments/:commentId/replies
// @access  Private
exports.addPlaceCommentReply = async (req, res, next) => {
  try {
    const { id: placeId, commentId } = req.params;
    const userId = req.user.uid;
    const { text } = req.body;
    
    console.log('💬 addPlaceCommentReply called:', {
      placeId,
      commentId,
      userId,
      text: text?.substring(0, 50) + (text?.length > 50 ? '...' : ''),
      timestamp: new Date().toISOString()
    });
    
    if (!text || text.trim() === '') {
      return res.status(400).json({
        success: false,
        message: 'Reply text is required'
      });
    }
    
    // Get the parent comment to validate it exists
    const parentCommentRef = db.collection('placeComments').doc(commentId);
    const parentCommentDoc = await parentCommentRef.get();
    
    if (!parentCommentDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Parent comment not found'
      });
    }
    
    const parentComment = serializeDoc(parentCommentDoc);

    // Get the place to check permissions
    const placeRef = db.collection(COLLECTIONS.PLACES).doc(placeId);
    const placeDoc = await placeRef.get();

    if (!placeDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Place not found'
      });
    }

    const place = serializeDoc(placeDoc);

    // Comments are global per venue: the parent belongs here if it was made
    // on this copy OR on any copy of the same venue
    const parentSameVenue = parentComment.globalPlaceId && place.globalPlaceId &&
      parentComment.globalPlaceId === place.globalPlaceId;
    if (parentComment.placeId !== placeId && !parentSameVenue) {
      return res.status(400).json({
        success: false,
        message: 'Comment does not belong to this place'
      });
    }
    
    // Check if user can reply to comments on this place (same permissions as commenting)
    // Get the circle to check permissions
    const circleRef = db.collection(COLLECTIONS.CIRCLES).doc(place.circleId);
    const circleDoc = await circleRef.get();
    
    if (!circleDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Circle not found'
      });
    }
    
    const circle = serializeDoc(circleDoc);
    
    // Check permissions
    if (!(await canViewCircleFor(circle, userId))) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to reply to comments on this place'
      });
    }
    
    // Create reply data using the new model function. Replies inherit the
    // parent's venue key so they surface on every copy of the place
    const { createPlaceComment } = require('../../models/FirestoreModels');
    const replyGlobalPlaceId = parentComment.globalPlaceId || place.globalPlaceId || null;
    const replyData = {
      ...createPlaceComment({
        placeId: placeId,
        userId: userId,
        text: text.trim(),
        parentCommentId: commentId
      }),
      globalPlaceId: replyGlobalPlaceId
    };

    console.log('💾 Saving reply to placeComments collection');
    const replyRef = await db.collection('placeComments').add(replyData);

    // Keep the venue's comment counter current (counts include replies)
    if (replyGlobalPlaceId) {
      await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(replyGlobalPlaceId).update({
        commentsCount: admin.firestore.FieldValue.increment(1)
      }).catch(err => console.error('⚠️ Failed to bump commentsCount:', err.message));
    }
    const replyDoc = await replyRef.get();
    const reply = serializeDoc(replyDoc);
    console.log('✅ Reply saved successfully with ID:', reply.id);
    
    // Get user details for the reply
    const userDoc = await db.collection(COLLECTIONS.USERS).doc(userId).get();
    if (userDoc.exists) {
      reply.user = projectPublicUser(serializeDoc(userDoc));
    }
    
    // Update parent comment reply count
    const currentReplyCount = parentComment.replyCount || 0;
    await parentCommentRef.update({
      replyCount: currentReplyCount + 1
    });
    
    console.log('✅ Parent comment reply count updated');

    // The comment's author hears back — from the store when the replier is on
    // its team (owner replies to reviews, 2026-11-09), else from the person
    if (parentComment.userId && !isSameUser(parentComment.userId, userId)) {
      try {
        let fromStore = null;
        const venue = await rewardService.findVenueByPlace(replyGlobalPlaceId || placeId, place.googlePlaceId || null);
        if (venue && [venue.ownerUserId, ...(venue.managerUserIds || [])].filter(Boolean).some((id) => isSameUser(id, userId))) {
          fromStore = venue.venueName || place.name || 'The store';
        }
        const replierName = reply.user ? (reply.user.displayName || 'Someone') : 'Someone';
        require('../../services/notifyQuiet').sendInBackground(parentComment.userId, {
          type: 'place_comment',
          title: fromStore ? `${fromStore} replied to your review` : `${replierName} replied to your comment`,
          body: text.trim().slice(0, 120),
          data: { type: 'place_commented', placeId, fromUserId: userId, commentId }
        }, 'comment reply');
      } catch (notifyError) {
        console.error('⚠️ Reply notification failed (non-fatal):', notifyError.message);
      }
    }

    res.status(201).json({
      success: true,
      data: reply
    });
    
  } catch (error) {
    console.error('Error adding place comment reply:', error);
    next(error);
  }
};

// @desc    Get replies for a place comment
// @route   GET /api/places/:id/comments/:commentId/replies
// @access  Private
exports.getPlaceCommentReplies = async (req, res, next) => {
  try {
    const { id: placeId, commentId } = req.params;
    const userId = req.user.uid;
    
    console.log('🔍 getPlaceCommentReplies called:', {
      placeId,
      commentId,
      userId,
      timestamp: new Date().toISOString()
    });
    
    // Verify parent comment exists and belongs to the place
    const parentCommentRef = db.collection('placeComments').doc(commentId);
    const parentCommentDoc = await parentCommentRef.get();
    
    if (!parentCommentDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Parent comment not found'
      });
    }
    
    const parentComment = serializeDoc(parentCommentDoc);

    // Get the place to check permissions
    const placeRef = db.collection(COLLECTIONS.PLACES).doc(placeId);
    const placeDoc = await placeRef.get();

    if (!placeDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Place not found'
      });
    }

    const place = serializeDoc(placeDoc);

    // Comments are global per venue: the parent belongs here if it was made
    // on this copy OR on any copy of the same venue
    const repliesSameVenue = parentComment.globalPlaceId && place.globalPlaceId &&
      parentComment.globalPlaceId === place.globalPlaceId;
    if (parentComment.placeId !== placeId && !repliesSameVenue) {
      return res.status(400).json({
        success: false,
        message: 'Comment does not belong to this place'
      });
    }

    // Check if user can view replies (same permissions as viewing comments)
    // Get the circle to check permissions
    const circleRef = db.collection(COLLECTIONS.CIRCLES).doc(place.circleId);
    const circleDoc = await circleRef.get();
    
    if (!circleDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Circle not found'
      });
    }
    
    const circle = serializeDoc(circleDoc);
    
    // Check permissions
    if (!(await canViewCircleFor(circle, userId))) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to view replies on this place'
      });
    }
    
    // Get replies for this comment
    const repliesSnapshot = await db.collection('placeComments')
      .where('parentCommentId', '==', commentId)
      .orderBy('createdAt', 'asc') // Replies should be chronological
      .get();
    
    const replies = [];
    for (const replyDoc of repliesSnapshot.docs) {
      const reply = serializeDoc(replyDoc);
      
      // Get user details for each reply: the public card only, like the
      // comment list (it sent the whole user record, email included, before
      // 2026-11-26)
      const userDoc = await db.collection(COLLECTIONS.USERS).doc(reply.userId).get();
      if (userDoc.exists) {
        reply.user = projectPublicUser(serializeDoc(userDoc));
      }
      
      replies.push(reply);
    }
    
    console.log(`✅ Found ${replies.length} replies for comment ${commentId}`);

    // Log details of replies for debugging
    replies.forEach((reply, index) => {
      console.log(`  Reply ${index + 1}: id=${reply.id}, userId=${reply.userId}, text="${reply.text?.substring(0, 50)}..."`);
    });

    // Owner badge, mirroring getPlaceComments — replies inherit the parent's
    // globalPlaceId, so resolve the venue from the first reply
    try {
      if (replies.length > 0) {
        const venue = await rewardService.findVenueByPlace(
          replies[0].globalPlaceId || req.params.id, null);
        if (venue && (venue.ownerUserId || (venue.managerUserIds || []).length)) {
          const team = [venue.ownerUserId, ...(venue.managerUserIds || [])].filter(Boolean);
          replies.forEach((r) => {
            if (team.some((id) => isSameUser(r.userId, id))) r.isVenueOwner = true;
          });
        }
      }
    } catch (badgeError) {
      console.error('⚠️ Owner-badge decoration failed (non-fatal):', badgeError.message);
    }

    res.status(200).json({
      success: true,
      comments: replies
    });
    
  } catch (error) {
    console.error('Error getting place comment replies:', error);
    next(error);
  }
};

// @desc    Track when a user views a place
// @route   POST /api/places/:id/track-view
// @access  Private
exports.trackPlaceView = async (req, res, next) => {
  try {
    const placeId = req.params.id;
    const viewerUserId = req.user.firebaseDocId || req.user.uid;
    const { connectionUserId } = req.body;
    
    if (!connectionUserId) {
      return res.status(400).json({
        success: false,
        message: 'Connection user ID is required'
      });
    }
    
    // Track the view in activity service
    await trackPlaceView(viewerUserId, placeId, connectionUserId);
    
    res.status(200).json({
      success: true,
      message: 'Place view tracked'
    });
  } catch (error) {
    console.error('Error tracking place view:', error);
    next(error);
  }
};
