// backend/controllers/activityInteractionController.js
const { getFirestore, FieldValue } = require('../config/firebase');
const { sendServiceError } = require('../utils/serviceError');
const { 
  COLLECTIONS, 
  createActivityReaction,
  createActivityComment,
  validateActivityReaction,
  validateActivityComment,
  createNotification,
  validateNotification,
  serializeDoc,
  serializeQuerySnapshot 
} = require('../models/FirestoreModels');
const notificationService = require('../services/notificationService');
const sseService = require('../services/sseService');
const { fetchUsersById, withCurrentUser } = require('../services/userLookup');
const { assertCanSeeActivity, assertCanSeeActivities } = require('../services/interactionAccess');

// Comments and reactions store the person's name/photo as written; show who
// they are now (one batched users read per response).
const PERSON = { id: 'userId', name: 'userName', photo: 'userPhoto' };
async function withCurrentPeople(rows) {
  const users = await fetchUsersById(rows.map((r) => r.userId));
  return rows.map((r) => withCurrentUser(r, users, PERSON));
}

const db = getFirestore();

// Add or update a reaction to an activity
exports.addReaction = async (req, res) => {
  try {
    const userId = req.user.uid;
    const activityId = req.params.activityId;
    const { emoji } = req.body;

    // Only someone who may see the activity, and never across a block
    // (services/interactionAccess; security audit 2026-12-18)
    await assertCanSeeActivity(activityId, userId);
    
    // Get user data
    const userDoc = await db.collection(COLLECTIONS.USERS).doc(userId).get();
    if (!userDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }
    const userData = userDoc.data();
    
    // Create reaction data
    const reactionData = {
      activityId,
      userId,  // Add the userId here
      emoji,
      userName: userData.displayName || userData.firstName || 'User',
      userPhoto: userData.profilePicture || null
    };
    
    // Validate reaction
    const errors = validateActivityReaction(reactionData);
    if (errors.length > 0) {
      return res.status(400).json({
        success: false,
        errors
      });
    }
    
    // Check if activity exists
    const activityDoc = await db.collection(COLLECTIONS.ACTIVITIES).doc(activityId).get();
    if (!activityDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Activity not found'
      });
    }
    const activity = activityDoc.data();
    
    // Check if user already reacted - use composite key for unique reaction
    const reactionId = `${activityId}_${userId}`;
    const existingReactionRef = db.collection(COLLECTIONS.ACTIVITY_REACTIONS).doc(reactionId);
    const existingReaction = await existingReactionRef.get();
    
    const reaction = createActivityReaction(reactionData);
    
    let piggyBank = null;
    if (existingReaction.exists) {
      // Update existing reaction
      await existingReactionRef.update({
        emoji: emoji,
        updatedAt: new Date().toISOString()
      });
    } else {
      // Create new reaction
      await existingReactionRef.set(reaction);

      // Update activity reaction count
      await db.collection(COLLECTIONS.ACTIVITIES).doc(activityId).update({
        reactionCount: FieldValue.increment(1),
        updatedAt: new Date().toISOString()
      });

      // Funnel: first time they reacted to anything (fire-and-forget)
      require('../services/funnelService').stampFunnelMilestone(userId, 'firstReactionAt');

      // FavCoins: a nickel for reacting — but not to your own activity, and
      // only on first reaction (emoji swaps hit the update branch above).
      // Awaited so the response can carry the credit and the app can play
      // the coin-drop — credit() never throws (piggy hiccups return
      // {credited:false}), so the reaction still can't fail on it.
      if (activity.actorId !== userId) {
        piggyBank = await require('../services/piggyBankService').credit({
          userId,
          eventType: 'activity_reaction',
          sourceRef: { activityId }
        });
      }
      
      // Send notification to activity owner if different from reactor
      if (activity.actorId !== userId) {
        // Says which activity, and the tap opens what it was about
        // (services/activity/describe; Wes, 2026-11-10)
        const { describeActivity, reactionBody } = require('../services/activity/describe');
        const { target } = describeActivity(activity);
        const body = reactionBody(userData.displayName, emoji, activity);
        // Save notification to Firestore
        const notificationData = createNotification({
          userId: activity.actorId,
          type: 'activity_reaction',
          title: 'New Reaction',
          body,
          data: {
            activityId: activityId,
            ...target,
            fromUserId: userId,
            fromUserName: userData.displayName,
            fromUserPhoto: userData.profilePicture || null,
            emoji: emoji
          }
        });

        const validationErrors = validateNotification(notificationData);
        if (validationErrors.length === 0) {
          const notificationRef = await db.collection(COLLECTIONS.NOTIFICATIONS).add(notificationData);
          
          // Send SSE event for real-time notification count update
          sseService.notifyUser(activity.actorId, 'new_notification', {
            notificationId: notificationRef.id,
            type: 'activity_reaction',
            title: notificationData.title,
            body: notificationData.body,
            data: notificationData.data
          });
        } else {
          console.error('❌ Validation errors for activity reaction notification:', validationErrors);
        }

        // Also send push notification
        await notificationService.sendToUser(activity.actorId, {
          type: 'activity_reaction',
          title: 'New Reaction',
          body,
          data: {
            activityId: activityId,
            ...target,
            userId: userId,
            emoji: emoji
          }
        });
      }
    }
    
    // Send real-time update
    sseService.notifyUser(activity.actorId, 'activity_reaction', {
      activityId,
      userId,
      emoji,
      userName: userData.displayName
    });
    
    res.json({
      success: true,
      data: { reactionId, emoji },
      // Same shape as createPlace's piggyBank so the app reuses the
      // coin-drop animation path
      piggyBank
    });
  } catch (error) {
    sendServiceError(res, error, { log: 'Error adding reaction', fallbackMessage: 'Failed to add reaction' });
  }
};

// One reaction for a whole feed group row: every activity in it, one
// notification (services/activityGroupReactionService)
// @route POST /api/activities/reactions/group  { activityIds, emoji, remove }
exports.reactToGroup = async (req, res) => {
  try {
    const { activityIds, emoji, remove } = req.body || {};
    // Only someone who may see the activity, and never across a block
    // (services/interactionAccess; security audit 2026-12-18)
    // (taking reactions back is never gated)
    if (remove !== true) await assertCanSeeActivities(activityIds, req.user.uid);
    const result = await require('../services/activityGroupReactionService').reactToGroup({
      userId: req.user.uid, activityIds, emoji, remove: remove === true
    });
    if (result.actorId) {
      result.results.forEach(({ activityId, emoji: e }) => {
        sseService.notifyUser(result.actorId, 'activity_reaction', { activityId, userId: req.user.uid, emoji: e });
      });
    }
    res.json({ success: true, results: result.results, piggyBank: result.piggyBank });
  } catch (error) {
    sendServiceError(res, error, { log: 'Error reacting to activity group', fallbackMessage: 'Failed to react' });
  }
};

// Remove a reaction from an activity
exports.removeReaction = async (req, res) => {
  try {
    const userId = req.user.uid;
    const activityId = req.params.activityId;
    
    // Use composite key for reaction
    const reactionId = `${activityId}_${userId}`;
    const reactionRef = db.collection(COLLECTIONS.ACTIVITY_REACTIONS).doc(reactionId);
    const reactionDoc = await reactionRef.get();
    
    if (!reactionDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Reaction not found'
      });
    }
    
    // Delete reaction
    await reactionRef.delete();
    
    // Update activity reaction count
    await db.collection(COLLECTIONS.ACTIVITIES).doc(activityId).update({
      reactionCount: FieldValue.increment(-1),
      updatedAt: new Date().toISOString()
    });
    
    res.json({
      success: true,
      message: 'Reaction removed'
    });
  } catch (error) {
    sendServiceError(res, error, { log: 'Error removing reaction', fallbackMessage: 'Failed to remove reaction' });
  }
};

// Get reactions for an activity
exports.getReactions = async (req, res) => {
  try {
    const activityId = req.params.activityId;
    // Only someone who may see the activity, and never across a block
    // (services/interactionAccess; security audit 2026-12-18)
    await assertCanSeeActivity(activityId, req.user.uid, { missingOk: true });
    
    const reactionsQuery = await db.collection(COLLECTIONS.ACTIVITY_REACTIONS)
      .where('activityId', '==', activityId)
      .orderBy('createdAt', 'desc')
      .get();
    
    const reactions = await withCurrentPeople(serializeQuerySnapshot(reactionsQuery));
    
    // Group reactions by emoji
    const reactionGroups = {};
    reactions.forEach(reaction => {
      if (!reactionGroups[reaction.emoji]) {
        reactionGroups[reaction.emoji] = {
          emoji: reaction.emoji,
          count: 0,
          users: []
        };
      }
      reactionGroups[reaction.emoji].count++;
      reactionGroups[reaction.emoji].users.push({
        userId: reaction.userId,
        userName: reaction.userName,
        userPhoto: reaction.userPhoto
      });
    });
    
    res.json({
      success: true,
      data: {
        reactions: reactions,
        groups: Object.values(reactionGroups),
        totalCount: reactions.length
      }
    });
  } catch (error) {
    sendServiceError(res, error, { log: 'Error getting reactions', fallbackMessage: 'Failed to get reactions' });
  }
};

// Get detailed reactions for an activity (for engagement view)
exports.getReactionDetails = async (req, res) => {
  try {
    const activityId = req.params.activityId;
    // Only someone who may see the activity, and never across a block
    // (services/interactionAccess; security audit 2026-12-18)
    await assertCanSeeActivity(activityId, req.user.uid, { missingOk: true });
    
    const reactionsQuery = await db.collection(COLLECTIONS.ACTIVITY_REACTIONS)
      .where('activityId', '==', activityId)
      .orderBy('createdAt', 'desc')
      .get();
    
    const reactions = await withCurrentPeople(serializeQuerySnapshot(reactionsQuery));
    
    // Transform reactions to include full user details
    const detailedReactions = reactions.map(reaction => ({
      userId: reaction.userId,
      displayName: reaction.userName,
      profilePicture: reaction.userPhoto,
      emoji: reaction.emoji,
      timestamp: reaction.createdAt
    }));
    
    res.json({
      success: true,
      data: detailedReactions
    });
  } catch (error) {
    sendServiceError(res, error, { log: 'Error getting reaction details', fallbackMessage: 'Failed to get reaction details' });
  }
};

// Add a comment to an activity
exports.addComment = async (req, res) => {
  try {
    const userId = req.user.uid;
    const activityId = req.params.activityId;
    const { text, parentCommentId } = req.body;

    // Only someone who may see the activity, and never across a block
    // (services/interactionAccess; security audit 2026-12-18)
    await assertCanSeeActivity(activityId, userId);
    
    // Get user data
    const userDoc = await db.collection(COLLECTIONS.USERS).doc(userId).get();
    if (!userDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }
    const userData = userDoc.data();
    
    // Create comment data
    const commentData = {
      activityId,
      userId,  // Add the userId here
      text,
      parentCommentId,
      userName: userData.displayName || userData.firstName || 'User',
      userPhoto: userData.profilePicture || null
    };
    
    // Validate comment
    const errors = validateActivityComment(commentData);
    if (errors.length > 0) {
      return res.status(400).json({
        success: false,
        errors
      });
    }
    
    // Check if activity exists
    const activityDoc = await db.collection(COLLECTIONS.ACTIVITIES).doc(activityId).get();
    if (!activityDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Activity not found'
      });
    }
    const activity = activityDoc.data();
    
    // Create comment
    const comment = createActivityComment(commentData);
    const commentRef = await db.collection(COLLECTIONS.ACTIVITY_COMMENTS).add(comment);
    const commentDoc = await commentRef.get();
    
    // Update activity comment count
    await db.collection(COLLECTIONS.ACTIVITIES).doc(activityId).update({
      commentCount: FieldValue.increment(1),
      updatedAt: new Date().toISOString()
    });
    
    // If this is a reply, update parent comment's reply count
    if (parentCommentId) {
      await db.collection(COLLECTIONS.ACTIVITY_COMMENTS).doc(parentCommentId).update({
        replyCount: FieldValue.increment(1)
      });
    }
    
    // Send notification to activity owner if different from commenter
    if (activity.actorId !== userId) {
      // Names the activity ("commented on your check-in at Ed's Tavern")
      const commentBody = `${userData.displayName} commented on ${require('../services/activity/describe').describeActivity(activity).phrase}`;
      // Save notification to Firestore
      const notificationData = createNotification({
        userId: activity.actorId,
        type: 'activity_comment',
        title: 'New Comment',
        body: commentBody,
        data: {
          activityId: activityId,
          commentId: commentRef.id,
          fromUserId: userId,
          fromUserName: userData.displayName,
          fromUserPhoto: userData.profilePicture || null,
          commentText: text
        }
      });

      const validationErrors = validateNotification(notificationData);
      if (validationErrors.length === 0) {
        const notificationRef = await db.collection(COLLECTIONS.NOTIFICATIONS).add(notificationData);
        
        // Send SSE event for real-time notification count update
        sseService.notifyUser(activity.actorId, 'new_notification', {
          notificationId: notificationRef.id,
          type: 'activity_comment',
          title: notificationData.title,
          body: notificationData.body,
          data: notificationData.data
        });
      } else {
        console.error('❌ Validation errors for activity comment notification:', validationErrors);
      }

      // Also send push notification
      await notificationService.sendToUser(activity.actorId, {
        type: 'activity_comment',
        title: 'New Comment',
        body: commentBody,
        data: {
          activityId: activityId,
          commentId: commentRef.id,
          userId: userId
        }
      });
    }
    
    // Send real-time update
    sseService.notifyUser(activity.actorId, 'activity_comment', {
      activityId,
      commentId: commentRef.id,
      userId,
      userName: userData.displayName,
      text
    });
    
    res.status(201).json({
      success: true,
      data: serializeDoc(commentDoc)
    });
  } catch (error) {
    sendServiceError(res, error, { log: 'Error adding comment', fallbackMessage: 'Failed to add comment' });
  }
};

// Get comments for an activity
exports.getComments = async (req, res) => {
  try {
    const activityId = req.params.activityId;
    const { parentCommentId } = req.query;
    // Only someone who may see the activity, and never across a block
    // (services/interactionAccess; security audit 2026-12-18)
    await assertCanSeeActivity(activityId, req.user.uid, { missingOk: true });
    
    let query = db.collection(COLLECTIONS.ACTIVITY_COMMENTS)
      .where('activityId', '==', activityId);
    
    // If parentCommentId is provided, get replies
    // If null/undefined, get top-level comments
    if (parentCommentId) {
      query = query.where('parentCommentId', '==', parentCommentId);
    } else {
      query = query.where('parentCommentId', '==', null);
    }
    
    const commentsQuery = await query
      .orderBy('createdAt', 'desc')
      .get();
    
    const comments = await withCurrentPeople(serializeQuerySnapshot(commentsQuery));
    
    res.json({
      success: true,
      data: comments
    });
  } catch (error) {
    sendServiceError(res, error, { log: 'Error getting comments', fallbackMessage: 'Failed to get comments' });
  }
};

// Delete a comment
exports.deleteComment = async (req, res) => {
  try {
    const userId = req.user.uid;
    const activityId = req.params.activityId;
    const commentId = req.params.commentId;
    
    // Get comment
    const commentRef = db.collection(COLLECTIONS.ACTIVITY_COMMENTS).doc(commentId);
    const commentDoc = await commentRef.get();
    
    if (!commentDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Comment not found'
      });
    }
    
    const comment = commentDoc.data();
    
    // Verify ownership
    if (comment.userId !== userId) {
      return res.status(403).json({
        success: false,
        message: 'Unauthorized to delete this comment'
      });
    }
    
    // Delete comment
    await commentRef.delete();
    
    // Update activity comment count
    await db.collection(COLLECTIONS.ACTIVITIES).doc(activityId).update({
      commentCount: FieldValue.increment(-1),
      updatedAt: new Date().toISOString()
    });
    
    // If this was a reply, update parent comment's reply count
    if (comment.parentCommentId) {
      await db.collection(COLLECTIONS.ACTIVITY_COMMENTS).doc(comment.parentCommentId).update({
        replyCount: FieldValue.increment(-1)
      });
    }
    
    res.json({
      success: true,
      message: 'Comment deleted'
    });
  } catch (error) {
    sendServiceError(res, error, { log: 'Error deleting comment', fallbackMessage: 'Failed to delete comment' });
  }
};

// Like/unlike a comment
exports.toggleCommentLike = async (req, res) => {
  try {
    const userId = req.user.uid;
    const commentId = req.params.commentId;
    
    const commentRef = db.collection(COLLECTIONS.ACTIVITY_COMMENTS).doc(commentId);
    const commentDoc = await commentRef.get();
    
    if (!commentDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Comment not found'
      });
    }
    
    const comment = commentDoc.data();
    const likes = comment.likes || [];
    const isLiked = likes.includes(userId);
    
    if (isLiked) {
      // Unlike
      await commentRef.update({
        likes: FieldValue.arrayRemove(userId),
        likesCount: FieldValue.increment(-1)
      });
    } else {
      // Liking needs to see the activity the comment is on; taking a like
      // back never does (services/interactionAccess; security audit 2026-12-18)
      if (comment.activityId) await assertCanSeeActivity(comment.activityId, userId, { missingOk: true });
      // Like
      await commentRef.update({
        likes: FieldValue.arrayUnion(userId),
        likesCount: FieldValue.increment(1)
      });
    }
    
    res.json({
      success: true,
      data: { isLiked: !isLiked }
    });
  } catch (error) {
    sendServiceError(res, error, { log: 'Error toggling comment like', fallbackMessage: 'Failed to toggle comment like' });
  }
};