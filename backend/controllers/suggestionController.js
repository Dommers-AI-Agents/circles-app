// backend/controllers/suggestionController.js
const { getFirestore } = require('../config/firebase');
const { getConnectionPairSnapshots } = require('../utils/networkAccess');
const { getAcceptedConnectionSnapshots } = require('../utils/networkAccess');
const { sendServiceError } = require('../utils/serviceError');
const { projectPublicUser } = require('../services/publicUserProjection');
const { publicVenueFields } = require('../services/publicProjection');
const { FieldValue, FieldPath } = require('firebase-admin/firestore');
const { 
  COLLECTIONS, 
  createSuggestion, 
  validateSuggestion, 
  serializeDoc,
  serializeQuerySnapshot 
} = require('../models/FirestoreModels');
const notificationService = require('../services/notificationService');
const { queryInChunks } = require('../utils/firestoreChunks');

const db = getFirestore();

// @desc    Create a new suggestion
// @route   POST /api/suggestions
// @access  Private
const createNewSuggestion = async (req, res) => {
  try {
    const userId = req.user.uid;
    const suggestionData = req.body;

    // Validate suggestion data
    const errors = validateSuggestion(suggestionData);
    if (errors.length > 0) {
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors
      });
    }

    // Directed suggestion: recommend a place to ONE specific person. Resolve
    // and validate the recipient up front.
    let recipientName = null;
    if (suggestionData.recipientId) {
      if (suggestionData.recipientId === userId) {
        return res.status(400).json({
          success: false,
          message: 'You cannot send a suggestion to yourself'
        });
      }
      const recipientDoc = await db.collection(COLLECTIONS.USERS).doc(suggestionData.recipientId).get();
      if (!recipientDoc.exists) {
        return res.status(404).json({
          success: false,
          message: 'Recipient not found'
        });
      }
      // A directed suggestion lands in one person's inbox with a push, so it
      // goes only to someone the sender is connected to, and never across a
      // block (security audit 2026-12-18: anyone could push text and a link
      // to any account id). Same test as a check-in's "notify" list.
      const { isBlockedEitherWay } = require('../services/moderationService');
      const { areConnected } = require('../utils/networkAccess');
      if (isBlockedEitherWay(recipientDoc.data(), userId) || isBlockedEitherWay(req.user, suggestionData.recipientId)
          || !(await areConnected(userId, suggestionData.recipientId))) {
        return res.status(403).json({
          success: false,
          code: 'not_connected',
          message: 'You can send a suggestion to your connections'
        });
      }
      recipientName = recipientDoc.data().displayName || null;
    }

    // If a placeId is provided, fetch place details
    let placeDetails = null;
    if (suggestionData.placeId) {
      const placeDoc = await db.collection(COLLECTIONS.PLACES).doc(String(suggestionData.placeId)).get();
      if (placeDoc.exists) {
        // Only a place the sender may see (THE place rule), and only what the
        // venue is — never the saver's notes, tags or guest list (security
        // audit 2026-12-18: any place id copied the whole save into the
        // suggestion, readable by the sender and everyone it reached).
        const place = serializeDoc(placeDoc);
        if (!(await require('../services/circleAccess').canSeePlaceFor(place, userId))) {
          return res.status(404).json({ success: false, message: 'Place not found' });
        }
        placeDetails = publicVenueFields(place);
      }
    }

    // Detect place mentions in the message
    const mentionedPlaces = await detectPlaceMentions(suggestionData.message, userId);
    
    // Create suggestion object
    const newSuggestion = createSuggestion({
      ...suggestionData,
      placeDetails,
      recipientName,
      mentionedPlaces: mentionedPlaces.map(p => ({
        placeId: p.id,
        name: p.name,
        startIndex: p.startIndex,
        endIndex: p.endIndex
      }))
    }, userId);

    // Save to Firestore
    const suggestionRef = await db.collection(COLLECTIONS.SUGGESTIONS).add(newSuggestion);
    
    // Get user details for response
    const userDoc = await db.collection(COLLECTIONS.USERS).doc(userId).get();
    const userDetails = userDoc.exists ? projectPublicUser(serializeDoc(userDoc)) : null;

    const suggestion = {
      _id: suggestionRef.id,
      id: suggestionRef.id,
      ...newSuggestion,
      userDetails
    };

    res.status(201).json({
      success: true,
      data: suggestion,
      message: 'Suggestion created successfully'
    });

    // Piggy bank: FavCoins for posting a suggestion (fire-and-forget)
    require('../services/piggyBankService').credit({
      userId,
      eventType: 'suggestion_posted',
      sourceRef: { suggestionId: suggestionRef.id }
    }).catch(() => {});
    // Weekly engagement bonus: suggesting counts as the week's qualifying action
    require('../services/piggyBankService').credit({
      userId,
      eventType: 'weekly_goal',
      sourceRef: { suggestionId: suggestionRef.id }
    }).catch(() => {});

    try {
      if (suggestionData.recipientId) {
        // Directed: notify ONLY the recipient. Creates an in-app notification
        // (so recipients with push off still see it) plus a push.
        await notificationService.notifyDirectedSuggestion(suggestion, suggestionData.recipientId);
      } else {
        // Broadcast: fan out to the author's connections (legacy behavior)
        const [connectionsQuery1, connectionsQuery2] = await getAcceptedConnectionSnapshots(userId, { first: 'userId' });

        const notifyUserIds = new Set();

        connectionsQuery1.forEach(doc => notifyUserIds.add(doc.data().connectedUserId));
        connectionsQuery2.forEach(doc => notifyUserIds.add(doc.data().userId));

        // Also notify users who own places mentioned in the suggestion
        if (mentionedPlaces && mentionedPlaces.length > 0) {
          for (const place of mentionedPlaces) {
            if (place.addedBy && place.addedBy !== userId) {
              notifyUserIds.add(place.addedBy);
            }
          }
        }

        if (notifyUserIds.size > 0) {
          await notificationService.notifyNewSuggestion(
            suggestion,
            Array.from(notifyUserIds)
          );
        }
      }
    } catch (notifError) {
      console.error('Error sending suggestion notifications:', notifError);
      // Don't fail the request if notifications fail
    }

  } catch (error) {
    sendServiceError(res, error, { log: 'Error creating suggestion', fallbackMessage: 'Server error' });
  }
};

/**
 * Each suggestion's place card (placeDetails, a copy of the sender's save
 * taken when it was sent) with the venue's CURRENT name and address, and its
 * cover photo when the copy has none — the venue record is the one source
 * (services/placeLookup). Only the venue card goes out (publicVenueFields). One batched
 * read per response. mentionedPlaces are spans of the sender's own message
 * text, so their names stay as written.
 */
const withCurrentSuggestionPlaces = async (suggestions) => {
  const { fetchVenuesById, fetchVenuesForSaves, withCurrentPlace } = require('../services/placeLookup');
  // Suggestions written before 2026-12-18 stored the sender's whole save
  // (private notes, tags, guest list); only the venue card ever goes out.
  suggestions = suggestions.map((s) => (s && s.placeDetails ? { ...s, placeDetails: publicVenueFields(s.placeDetails) } : s));
  const cards = suggestions.map((s) => s && s.placeDetails).filter(Boolean);
  if (cards.length === 0) return suggestions;
  try {
    const linked = cards.filter((c) => c.globalPlaceId).map((c) => c.globalPlaceId);
    const unlinked = cards.filter((c) => !c.globalPlaceId && c.id).map((c) => c.id);
    const [byVenue, bySave] = await Promise.all([fetchVenuesById(linked), fetchVenuesForSaves(unlinked)]);
    return suggestions.map((s) => {
      const card = s && s.placeDetails;
      if (!card) return s;
      const venue = card.globalPlaceId ? byVenue.get(String(card.globalPlaceId)) : bySave.get(String(card.id || ''));
      if (!venue) return s;
      const placeDetails = withCurrentPlace(card, venue, { name: 'name', address: 'address' });
      if ((!Array.isArray(card.photos) || card.photos.length === 0) && venue.photo) placeDetails.photos = [venue.photo];
      return { ...s, placeDetails };
    });
  } catch (error) {
    console.error('⚠️ Suggestion place lookup failed:', error.message);
    return suggestions;
  }
};

// @desc    Get suggestions from user's network
// @route   GET /api/suggestions/network
// @access  Private
const getNetworkSuggestions = async (req, res) => {
  try {
    const userId = req.user.uid;
    const now = new Date();

    // Get all connections for the current user
    const [connectionsQuery1, connectionsQuery2] = await getAcceptedConnectionSnapshots(userId, { first: 'userId' });

    // Get connected user IDs
    const connectedUserIds = new Set();
    
    connectionsQuery1.docs.forEach(doc => {
      const connection = doc.data();
      connectedUserIds.add(connection.connectedUserId);
    });
    
    connectionsQuery2.docs.forEach(doc => {
      const connection = doc.data();
      connectedUserIds.add(connection.userId);
    });

    // Include user's own suggestions
    connectedUserIds.add(userId);

    if (connectedUserIds.size === 0) {
      return res.status(200).json({
        success: true,
        data: []
      });
    }

    // Get suggestions from connected users, sorted by most recent first.
    // Chunked: 'in' caps at 30 values and broke past 30 connections.
    const suggestionDocs = await queryInChunks(connectedUserIds, chunk =>
      db.collection(COLLECTIONS.SUGGESTIONS)
        .where('userId', 'in', chunk)
        .orderBy('createdAt', 'desc')
        .limit(100)  // Increased limit since suggestions don't expire
        .get()
    );
    // Re-sort across chunks (each chunk is sorted internally only)
    suggestionDocs.sort((a, b) => String(b.data().createdAt).localeCompare(String(a.data().createdAt)));

    // Build response with user and place details
    const suggestions = [];
    for (const doc of suggestionDocs.slice(0, 100)) {
      const suggestion = serializeDoc(doc);

      // Network is the broadcast feed. A directed suggestion is one person's
      // (their For You tab, /received) — not even its author's feed: every
      // new account's automatic welcome suggestion is "from Wes", so his
      // Network filled with dozens of copies of it (Wes, 2026-10-08).
      if (suggestion.recipientId) continue;

      // Get user details
      const userDoc = await db.collection(COLLECTIONS.USERS).doc(suggestion.userId).get();
      if (userDoc.exists) {
        suggestion.userDetails = projectPublicUser(serializeDoc(userDoc));
      }

      suggestions.push(suggestion);
    }

    res.status(200).json({
      success: true,
      data: await withCurrentSuggestionPlaces(suggestions)
    });

  } catch (error) {
    sendServiceError(res, error, { log: 'Error fetching network suggestions', fallbackMessage: 'Server error' });
  }
};

// @desc    Suggestions sent directly to the current user (their inbox)
// @route   GET /api/suggestions/received
// @access  Private
const getReceivedSuggestions = async (req, res) => {
  try {
    const userId = req.user.uid;

    // Single equality filter (automatic index); newest-first in memory so no
    // composite index is required.
    const snapshot = await db.collection(COLLECTIONS.SUGGESTIONS)
      .where('recipientId', '==', userId)
      .get();

    const docs = snapshot.docs.sort((a, b) =>
      String(b.data().createdAt || '').localeCompare(String(a.data().createdAt || ''))
    );

    const suggestions = [];
    for (const doc of docs) {
      const suggestion = serializeDoc(doc);
      const authorDoc = await db.collection(COLLECTIONS.USERS).doc(suggestion.userId).get();
      if (authorDoc.exists) {
        // Public card only — never the sender's email (2026-10-31 audit)
        suggestion.userDetails = projectPublicUser(serializeDoc(authorDoc));
      }
      suggestions.push(suggestion);
    }

    res.status(200).json({
      success: true,
      data: await withCurrentSuggestionPlaces(suggestions),
      count: suggestions.length
    });
  } catch (error) {
    sendServiceError(res, error, { log: 'Error fetching received suggestions', fallbackMessage: 'Server error' });
  }
};

// @desc    Delete a suggestion
// @route   DELETE /api/suggestions/:id
// @access  Private (owner only)
const deleteSuggestion = async (req, res) => {
  try {
    const userId = req.user.uid;
    const suggestionId = req.params.id;

    // Get the suggestion
    const suggestionDoc = await db.collection(COLLECTIONS.SUGGESTIONS).doc(suggestionId).get();
    
    if (!suggestionDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Suggestion not found'
      });
    }

    const suggestion = suggestionDoc.data();

    // Check if user owns the suggestion
    if (suggestion.userId !== userId) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to delete this suggestion'
      });
    }

    // Delete the suggestion
    await suggestionDoc.ref.delete();

    res.status(200).json({
      success: true,
      message: 'Suggestion deleted successfully'
    });

  } catch (error) {
    sendServiceError(res, error, { log: 'Error deleting suggestion', fallbackMessage: 'Server error' });
  }
};

// @desc    Clean up expired suggestions (to be called by a cron job or cloud function)
// @route   POST /api/suggestions/cleanup
// @access  Private (admin or system only)
const cleanupExpiredSuggestions = async (req, res) => {
  try {
    const now = new Date();

    // Get expired suggestions
    const expiredQuery = await db.collection(COLLECTIONS.SUGGESTIONS)
      .where('expiresAt', '<=', now.toISOString())
      .get();

    // Delete expired suggestions in batches
    const batch = db.batch();
    let deleteCount = 0;
    
    expiredQuery.docs.forEach(doc => {
      batch.delete(doc.ref);
      deleteCount++;
    });

    if (deleteCount > 0) {
      await batch.commit();
    }

    res.status(200).json({
      success: true,
      message: `Cleaned up ${deleteCount} expired suggestions`
    });

  } catch (error) {
    sendServiceError(res, error, { log: 'Error cleaning up suggestions', fallbackMessage: 'Server error' });
  }
};

// @desc    Add comment to suggestion
// @route   POST /api/suggestions/:id/comments
// @access  Private
const addComment = async (req, res) => {
  const { createComment, validateComment, COLLECTIONS } = require('../models/FirestoreModels');
  
  try {
    const userId = req.user.uid;
    const suggestionId = req.params.id;
    const { message } = req.body;

    // Validate comment
    const errors = validateComment({ message, suggestionId });
    if (errors.length > 0) {
      return res.status(400).json({
        success: false,
        message: 'Validation error',
        errors
      });
    }

    // Check if suggestion exists
    const suggestionDoc = await db.collection(COLLECTIONS.SUGGESTIONS).doc(suggestionId).get();
    if (!suggestionDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Suggestion not found'
      });
    }

    // Create comment
    const commentData = createComment({
      suggestionId,
      userId,
      message
    });

    const commentRef = await db.collection(COLLECTIONS.COMMENTS).add(commentData);
    
    // Update suggestion comments count
    await suggestionDoc.ref.update({
      commentsCount: FieldValue.increment(1),
      updatedAt: new Date().toISOString()
    });

    // Get user details
    const userDoc = await db.collection(COLLECTIONS.USERS).doc(userId).get();
    const userDetails = userDoc.exists ? projectPublicUser(serializeDoc(userDoc)) : null;

    res.status(201).json({
      success: true,
      data: {
        _id: commentRef.id,
        ...commentData,
        userDetails
      }
    });

  } catch (error) {
    sendServiceError(res, error, { log: 'Error adding comment', fallbackMessage: 'Server error' });
  }
};

// @desc    Get comments for a suggestion
// @route   GET /api/suggestions/:id/comments
// @access  Private
const getComments = async (req, res) => {
  const { COLLECTIONS } = require('../models/FirestoreModels');
  
  try {
    const suggestionId = req.params.id;

    // Get comments
    const commentsSnapshot = await db.collection(COLLECTIONS.COMMENTS)
      .where('suggestionId', '==', suggestionId)
      .orderBy('createdAt', 'desc')
      .get();

    // Get user details for each comment
    const comments = await Promise.all(
      commentsSnapshot.docs.map(async (doc) => {
        const comment = doc.data();
        const userDoc = await db.collection(COLLECTIONS.USERS).doc(comment.userId).get();
        const userDetails = userDoc.exists ? projectPublicUser(serializeDoc(userDoc)) : null;

        return {
          _id: doc.id,
          ...comment,
          userDetails
        };
      })
    );

    res.status(200).json({
      success: true,
      data: comments
    });

  } catch (error) {
    sendServiceError(res, error, { log: 'Error getting comments', fallbackMessage: 'Server error' });
  }
};

// Helper function to detect place mentions in text
const detectPlaceMentions = async (text, userId) => {
  const { COLLECTIONS } = require('../models/FirestoreModels');
  
  try {
    // Get all places from user's circles
    const circlesSnapshot = await db.collection(COLLECTIONS.CIRCLES)
      .where('owner', '==', userId)
      .get();
    
    const placeIds = new Set();
    circlesSnapshot.docs.forEach(doc => {
      const circle = doc.data();
      if (circle.places) {
        circle.places.forEach(placeId => placeIds.add(placeId));
      }
    });
    
    if (placeIds.size === 0) return [];

    // Get place details (chunked — a user can easily have >30 place ids)
    const placeDocs = await queryInChunks(placeIds, chunk =>
      db.collection(COLLECTIONS.PLACES)
        .where(FieldPath.documentId(), 'in', chunk)
        .get()
    );

    const mentionedPlaces = [];
    const lowerText = text.toLowerCase();

    placeDocs.forEach(doc => {
      const place = doc.data();
      const placeName = place.name.toLowerCase();
      
      // Find all occurrences of the place name in the text
      let startIndex = 0;
      while ((startIndex = lowerText.indexOf(placeName, startIndex)) !== -1) {
        mentionedPlaces.push({
          id: doc.id,
          name: place.name,
          startIndex: startIndex,
          endIndex: startIndex + place.name.length
        });
        startIndex += place.name.length;
      }
    });
    
    // Sort by start index
    mentionedPlaces.sort((a, b) => a.startIndex - b.startIndex);
    
    return mentionedPlaces;
  } catch (error) {
    console.error('Error detecting place mentions:', error);
    return [];
  }
};

// @desc    Like a suggestion
// @route   POST /api/suggestions/:id/like
// @access  Private
const likeSuggestion = async (req, res) => {
  try {
    const userId = req.user.uid;
    const suggestionId = req.params.id;

    // Get suggestion
    const suggestionRef = db.collection(COLLECTIONS.SUGGESTIONS).doc(suggestionId);
    const suggestionDoc = await suggestionRef.get();

    if (!suggestionDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Suggestion not found'
      });
    }

    const suggestion = suggestionDoc.data();
    const likes = suggestion.likes || [];

    // Check if user already liked
    if (likes.includes(userId)) {
      return res.status(400).json({
        success: false,
        message: 'You have already liked this suggestion'
      });
    }

    // Add user to likes array
    await suggestionRef.update({
      likes: FieldValue.arrayUnion(userId),
      likesCount: FieldValue.increment(1),
      updatedAt: new Date().toISOString()
    });

    res.status(200).json({
      success: true,
      message: 'Suggestion liked successfully'
    });

  } catch (error) {
    sendServiceError(res, error, { log: 'Error liking suggestion', fallbackMessage: 'Server error' });
  }
};

// @desc    Unlike a suggestion
// @route   DELETE /api/suggestions/:id/like
// @access  Private
const unlikeSuggestion = async (req, res) => {
  try {
    const userId = req.user.uid;
    const suggestionId = req.params.id;

    // Get suggestion
    const suggestionRef = db.collection(COLLECTIONS.SUGGESTIONS).doc(suggestionId);
    const suggestionDoc = await suggestionRef.get();

    if (!suggestionDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Suggestion not found'
      });
    }

    const suggestion = suggestionDoc.data();
    const likes = suggestion.likes || [];

    // Check if user has liked
    if (!likes.includes(userId)) {
      return res.status(400).json({
        success: false,
        message: 'You have not liked this suggestion'
      });
    }

    // Remove user from likes array
    await suggestionRef.update({
      likes: FieldValue.arrayRemove(userId),
      likesCount: FieldValue.increment(-1),
      updatedAt: new Date().toISOString()
    });

    res.status(200).json({
      success: true,
      message: 'Suggestion unliked successfully'
    });

  } catch (error) {
    sendServiceError(res, error, { log: 'Error unliking suggestion', fallbackMessage: 'Server error' });
  }
};

// @desc    Get suggestions by specific user
// @route   GET /api/suggestions/user/:userId
// @access  Private
const getSuggestionsByUser = async (req, res) => {
  try {
    const requestingUserId = req.user.uid;
    const targetUserId = req.params.userId;
    
    // Verify that the requesting user is connected to the target user
    const [connection1, connection2] = await getConnectionPairSnapshots(requestingUserId, targetUserId);
    
    const isConnected = !connection1.empty || !connection2.empty;
    const isSelf = requestingUserId === targetUserId;
    
    if (!isConnected && !isSelf) {
      return res.status(403).json({
        success: false,
        message: 'You must be connected to view this user\'s suggestions'
      });
    }
    
    // Get suggestions from the specific user, sorted by most recent first
    const suggestionsQuery = await db.collection(COLLECTIONS.SUGGESTIONS)
      .where('userId', '==', targetUserId)
      .orderBy('createdAt', 'desc')
      .limit(50)
      .get();
    
    // Build response with user and place details
    const suggestions = [];
    for (const doc of suggestionsQuery.docs) {
      const suggestion = serializeDoc(doc);
      
      // Get user details
      const userDoc = await db.collection(COLLECTIONS.USERS).doc(suggestion.userId).get();
      if (userDoc.exists) {
        suggestion.userDetails = projectPublicUser(serializeDoc(userDoc));
      }
      
      suggestions.push(suggestion);
    }
    
    res.status(200).json({
      success: true,
      data: await withCurrentSuggestionPlaces(suggestions)
    });
    
  } catch (error) {
    sendServiceError(res, error, { log: 'Error fetching user suggestions', fallbackMessage: 'Server error' });
  }
};

module.exports = {
  withCurrentSuggestionPlaces,
  createNewSuggestion,
  getNetworkSuggestions,
  getReceivedSuggestions,
  getSuggestionsByUser,
  deleteSuggestion,
  cleanupExpiredSuggestions,
  addComment,
  getComments,
  likeSuggestion,
  unlikeSuggestion
};