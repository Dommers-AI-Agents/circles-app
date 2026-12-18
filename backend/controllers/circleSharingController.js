// backend/controllers/circleSharingController.js
const { admin, getFirestore } = require('../config/firebase');
const { getConnectionPairSnapshots } = require('../utils/networkAccess');
const { getAcceptedConnectionSnapshots } = require('../utils/networkAccess');
const { sendServiceError } = require('../utils/serviceError');
const { queryInChunks } = require('../utils/firestoreChunks');
const { sortCirclesByUserOrder } = require('../utils/circleOrder');
const { 
  COLLECTIONS, 
  createCircleShare, 
  validateCircleShare, 
  serializeDoc, 
  serializeQuerySnapshot 
} = require('../models/FirestoreModels');
const crypto = require('crypto');
const { canViewCircle } = require('../services/visibility');
const { visibleLocation, circleForViewer } = require('../services/publicProjection');
const { getInnerCircleGrantorIds } = require('../utils/networkAccess');
const { buildViewerContext } = require('../services/viewerContext');
const { circlesForViewer } = require('../services/circleAccess');
const { normalizeUserId } = require('../services/idService');
const { getDocsById } = require('../utils/batchGet');
const { projectPublicUser, publicUserCard, PUBLIC_USER_FIELDS } = require('../services/publicUserProjection');
// A circle owner's card: the public fields plus what projectPublicUser reads
const OWNER_CARD_FIELDS = [...PUBLIC_USER_FIELDS.filter(field => field !== '_id' && field !== 'id'), 'preferences'];

const db = getFirestore();

// @desc    Share a circle
// @route   POST /api/circles/:id/share
// @access  Private
const shareCircle = async (req, res) => {
  try {
    const userId = req.user.uid;
    const circleId = req.params.id;
    const { userId: targetUserId, email, shareType, accessLevel, expiresIn } = req.body;

    // Verify circle exists and user owns it
    const circleDoc = await db.collection(COLLECTIONS.CIRCLES).doc(circleId).get();
    
    if (!circleDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Circle not found'
      });
    }

    const circle = circleDoc.data();
    
    if (circle.owner !== userId) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to share this circle'
      });
    }

    // Prepare share data based on share type
    let shareData = {
      circleId,
      sharedBy: userId,
      shareType,
      accessLevel: accessLevel || 'view_only'
    };

    // Set expiration if provided
    if (expiresIn && typeof expiresIn === 'number') {
      const expirationDate = new Date();
      expirationDate.setDate(expirationDate.getDate() + expiresIn);
      shareData.expiresAt = expirationDate.toISOString();
    }

    // Handle different share types
    switch (shareType) {
      case 'registered_user':
        if (!targetUserId) {
          return res.status(400).json({
            success: false,
            message: 'User ID is required for registered user shares'
          });
        }

        // Verify target user exists
        const targetUserDoc = await db.collection(COLLECTIONS.USERS).doc(targetUserId).get();
        if (!targetUserDoc.exists) {
          return res.status(404).json({
            success: false,
            message: 'Target user not found'
          });
        }

        // Check if already shared with this user
        const existingShare = await db.collection(COLLECTIONS.CIRCLE_SHARES)
          .where('circleId', '==', circleId)
          .where('sharedWith', '==', targetUserId)
          .where('shareType', '==', 'registered_user')
          .get();

        if (!existingShare.empty) {
          return res.status(409).json({
            success: false,
            message: 'Circle already shared with this user'
          });
        }

        shareData.sharedWith = targetUserId;
        break;

      case 'email':
        if (!email || !email.includes('@')) {
          return res.status(400).json({
            success: false,
            message: 'Valid email is required for email shares'
          });
        }

        shareData.sharedWith = email;
        break;

      case 'link':
        // Generate a secure share link
        const shareToken = crypto.randomBytes(32).toString('hex');
        // Universal link: opens straight into the app when installed (AASA
        // /circle/*), renders the public circle page with an App Store
        // fallback otherwise. Never share the raw circles:// scheme — it
        // isn't clickable in most messengers for people without the app.
        const shareBase = process.env.SHARE_LINK_BASE_URL || 'https://api.favcircles.com';
        shareData.shareLink = `${shareBase}/circle/${circleId}?share=${shareToken}`;
        shareData.webShareLink = shareData.shareLink;
        break;

      default:
        return res.status(400).json({
          success: false,
          message: 'Invalid share type'
        });
    }

    // Validate share data
    const errors = validateCircleShare(shareData);
    if (errors.length > 0) {
      return res.status(400).json({
        success: false,
        message: 'Validation error',
        errors
      });
    }

    // Create the share
    const circleShareData = createCircleShare(shareData);
    const docRef = await db.collection(COLLECTIONS.CIRCLE_SHARES).add(circleShareData);

    // Piggy bank: FavCoins for sharing a circle with a specific person.
    // Only registered_user shares have a target — the dedup key requires one,
    // so email/link shares simply don't earn (no farmable anonymous shares).
    if (shareType === 'registered_user' && targetUserId) {
      require('../services/piggyBankService').credit({
        userId,
        eventType: 'share_circle',
        sourceRef: { circleId, targetUserId }
      }).catch(() => {});
      // Weekly engagement bonus: sharing counts as the week's qualifying action
      require('../services/piggyBankService').credit({
        userId,
        eventType: 'weekly_goal',
        sourceRef: { circleId }
      }).catch(() => {});
    }
    const newDoc = await docRef.get();
    const share = serializeDoc(newDoc);

    // Update circle's activeShares array.
    //
    // Also push the person onto `circles.sharedWith`, which is the array every
    // read gate actually consults. Creating a circleShares doc on its own
    // granted nothing — the two systems were disconnected, so sharing a circle
    // with someone by name quietly did nothing. circleShares keeps what an
    // array can't hold: accessLevel, expiry, and shares to an email address
    // with no account behind it yet.
    const currentShares = circle.activeShares || [];
    const circleUpdate = {
      activeShares: [...currentShares, docRef.id],
      updatedAt: new Date().toISOString()
    };
    if (shareType === 'registered_user' && targetUserId) {
      circleUpdate.sharedWith = admin.firestore.FieldValue.arrayUnion(targetUserId);
    }
    await circleDoc.ref.update(circleUpdate);

    // Populate related data
    if (shareType === 'registered_user' && targetUserId) {
      const userDoc = await db.collection(COLLECTIONS.USERS).doc(targetUserId).get();
      if (userDoc.exists) {
        // A card, never the person's whole record (security audit 2026-12-18)
        share.sharedWithUser = publicUserCard(serializeDoc(userDoc), { viewerId: userId });
      }
    }

    // Populate circle data
    share.circle = serializeDoc(circleDoc);

    res.status(201).json({
      success: true,
      data: share
    });

  } catch (error) {
    sendServiceError(res, error, { log: 'Error sharing circle', fallbackMessage: 'Server error' });
  }
};

// @desc    Revoke circle share
// @route   DELETE /api/circles/:id/share/:shareId
// @access  Private
const revokeShare = async (req, res) => {
  try {
    const userId = req.user.uid;
    const { id: circleId, shareId } = req.params;

    // Verify circle exists and user owns it
    const circleDoc = await db.collection(COLLECTIONS.CIRCLES).doc(circleId).get();
    
    if (!circleDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Circle not found'
      });
    }

    const circle = circleDoc.data();
    
    if (circle.owner !== userId) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to revoke shares for this circle'
      });
    }

    // Get and verify share exists
    const shareDoc = await db.collection(COLLECTIONS.CIRCLE_SHARES).doc(shareId).get();
    
    if (!shareDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Share not found'
      });
    }

    const share = shareDoc.data();
    
    if (share.circleId !== circleId) {
      return res.status(400).json({
        success: false,
        message: 'Share does not belong to this circle'
      });
    }

    // Delete the share
    await shareDoc.ref.delete();

    // Update circle's activeShares array, and take the person back off the
    // guest list the read gates consult.
    const currentShares = circle.activeShares || [];
    const updatedShares = currentShares.filter(id => id !== shareId);
    const circleUpdate = {
      activeShares: updatedShares,
      updatedAt: new Date().toISOString()
    };
    if (share.shareType === 'registered_user' && share.sharedWith) {
      circleUpdate.sharedWith = admin.firestore.FieldValue.arrayRemove(share.sharedWith);
    }
    await circleDoc.ref.update(circleUpdate);

    res.status(200).json({
      success: true,
      message: 'Share revoked successfully'
    });

  } catch (error) {
    sendServiceError(res, error, { log: 'Error revoking share', fallbackMessage: 'Server error' });
  }
};

// @desc    Get all shares for a circle
// @route   GET /api/circles/:id/shares
// @access  Private
const getCircleShares = async (req, res) => {
  try {
    const userId = req.user.uid;
    const circleId = req.params.id;

    // Verify circle exists and user owns it
    const circleDoc = await db.collection(COLLECTIONS.CIRCLES).doc(circleId).get();
    
    if (!circleDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Circle not found'
      });
    }

    const circle = circleDoc.data();
    
    if (circle.owner !== userId) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to view shares for this circle'
      });
    }

    // Get all shares for this circle
    const sharesQuery = await db.collection(COLLECTIONS.CIRCLE_SHARES)
      .where('circleId', '==', circleId)
      .orderBy('createdAt', 'desc')
      .get();

    // Serialize and populate user data
    const shares = await Promise.all(
      sharesQuery.docs.map(async (doc) => {
        const share = serializeDoc(doc);
        
        // Populate shared with user data if it's a registered user
        if (share.shareType === 'registered_user' && share.sharedWith) {
          try {
            const userDoc = await db.collection(COLLECTIONS.USERS).doc(share.sharedWith).get();
            if (userDoc.exists) {
              share.sharedWithUser = publicUserCard(serializeDoc(userDoc), { viewerId: userId });
            }
          } catch (error) {
            console.error(`Error fetching user ${share.sharedWith}:`, error);
          }
        }

        return share;
      })
    );

    res.status(200).json({
      success: true,
      data: shares
    });

  } catch (error) {
    sendServiceError(res, error, { log: 'Error fetching circle shares', fallbackMessage: 'Server error' });
  }
};

// @desc    Get all shared circles for user
// @route   GET /api/network/shared-circles
// @access  Private
const getSharedCircles = async (req, res) => {
  try {
    const userId = req.user.uid;

    // Get all shares created by this user
    const sharesQuery = await db.collection(COLLECTIONS.CIRCLE_SHARES)
      .where('sharedBy', '==', userId)
      .orderBy('createdAt', 'desc')
      .get();

    // Group shares by circle
    const sharesByCircle = {};
    const circleIds = new Set();

    sharesQuery.docs.forEach(doc => {
      const share = serializeDoc(doc);
      const circleId = share.circleId;
      
      if (!sharesByCircle[circleId]) {
        sharesByCircle[circleId] = [];
      }
      sharesByCircle[circleId].push(share);
      circleIds.add(circleId);
    });

    // Fetch circle details
    // One batched read (was a request per circle)
    const circleDocs = [...(await require('../utils/batchGet').getDocsById(COLLECTIONS.CIRCLES, circleIds)).values()];
    
    // Build response with share data. A circle this person shared but does
    // not own (an editor's share) goes out as any other viewer gets it:
    // without other people's lists, and `places` narrowed to the ids of
    // places they may see (circleAccess.circlesForViewer). Their own come
    // back untouched, at no extra read.
    const sharedCircles = circleDocs.filter(doc => doc.exists).map(doc => serializeDoc(doc));
    const someoneElses = sharedCircles.some(circle => normalizeUserId(circle.owner) !== normalizeUserId(userId));
    const viewable = someoneElses
      ? await circlesForViewer(sharedCircles, userId, await buildViewerContext(userId))
      : sharedCircles;
    const result = viewable.map(circle => ({ ...circle, activeShares: sharesByCircle[circle._id] || [] }));

    res.status(200).json({
      success: true,
      data: result
    });

  } catch (error) {
    sendServiceError(res, error, { log: 'Error fetching shared circles', fallbackMessage: 'Server error' });
  }
};

// @desc    Update share access time (for analytics)
// @route   POST /api/circles/share/:shareId/access
// @access  Public (for shared links)
const updateShareAccess = async (req, res) => {
  try {
    const { shareId } = req.params;

    const shareDoc = await db.collection(COLLECTIONS.CIRCLE_SHARES).doc(shareId).get();
    
    if (!shareDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Share not found'
      });
    }

    const share = shareDoc.data();
    
    // Check if share is expired
    if (share.expiresAt && new Date(share.expiresAt) < new Date()) {
      return res.status(410).json({
        success: false,
        message: 'Share has expired'
      });
    }

    // Update last accessed time
    await shareDoc.ref.update({
      lastAccessedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });

    res.status(200).json({
      success: true,
      message: 'Access recorded'
    });

  } catch (error) {
    sendServiceError(res, error, { log: 'Error updating share access', fallbackMessage: 'Server error' });
  }
};

// @desc    Get circles shared with me that allow editing
// @route   GET /api/network/circles-shared-with-me
// @access  Private
const getCirclesSharedWithMe = async (req, res) => {
  try {
    const userId = req.user.uid;

    // Get all connections for the current user (where they are either userId or connectedUserId)
    const [connectionsQuery1, connectionsQuery2] = await getAcceptedConnectionSnapshots(userId, { first: 'userId' });

    // Get connected user IDs
    const connectedUserIds = new Set();
    
    // Add users from connections where current user is userId
    connectionsQuery1.docs.forEach(doc => {
      const connection = doc.data();
      connectedUserIds.add(connection.connectedUserId);
    });
    
    // Add users from connections where current user is connectedUserId
    connectionsQuery2.docs.forEach(doc => {
      const connection = doc.data();
      connectedUserIds.add(connection.userId);
    });

    if (connectedUserIds.size === 0) {
      return res.status(200).json({
        success: true,
        data: []
      });
    }

    // Get circles from connected users where allowNetworkEdit is true.
    // Firestore's 'in' operator caps at 30 values (and threw the moment a user
    // passed 30 accepted connections), so chunk by 10 like the other
    // connection-fanout queries.
    const ownerIds = Array.from(connectedUserIds);
    const ownerChunks = [];
    for (let i = 0; i < ownerIds.length; i += 10) {
      ownerChunks.push(ownerIds.slice(i, i + 10));
    }
    const circleSnaps = await Promise.all(ownerChunks.map(chunk =>
      db.collection(COLLECTIONS.CIRCLES)
        .where('owner', 'in', chunk)
        .where('allowNetworkEdit', '==', true)
        .get()
    ));

    // Build response with circle data. Owners: one batched read of their
    // public card only (was a read per circle of the whole user doc: email,
    // phone, device tokens, location went to every connection, 2026-11-03)
    const circleDocs = circleSnaps.flatMap(snap => snap.docs);
    const ownersById = await getDocsById(COLLECTIONS.USERS, [...new Set(circleDocs.map(doc => doc.data().owner).filter(Boolean))],
      { fields: OWNER_CARD_FIELDS });
    // Someone else's circle: without the lists of other people on it, and
    // `places` narrowed to the ids of places this viewer may see (the raw
    // array names every save in the circle, private ones included)
    const circles = await circlesForViewer(circleDocs.map(doc => serializeDoc(doc)), userId, await buildViewerContext(userId));
    circles.forEach(circle => {
      const ownerDoc = ownersById.get(circle.owner);
      if (ownerDoc && ownerDoc.exists) {
        circle.ownerDetails = projectPublicUser(serializeDoc(ownerDoc), [], { viewerId: userId });
      }
    });

    res.status(200).json({
      success: true,
      data: circles
    });

  } catch (error) {
    sendServiceError(res, error, { log: 'Error fetching circles shared with me', fallbackMessage: 'Server error' });
  }
};

// @desc    Get all non-private circles from my network connections (public and myNetwork privacy)
// @route   GET /api/network/my-network-circles
// @access  Private
const getMyNetworkCircles = async (req, res) => {
  try {
    const userId = req.user.uid;
    console.log('🔍 Getting network circles for user:', userId);
    // "Only what changed" (2026-11-03): see places/batch. Circles change
    // when their places do, so the circle's own update time is the signal.
    const syncedAt = new Date();
    const sinceMs = Date.parse(req.query.since || '');
    const delta = Number.isFinite(sinceMs);
    const changedAfterMs = sinceMs - 5000;
    // Pass 1 in a delta reads only the owner (privacy is in the query)
    const pick = (query) => (delta ? query.select('owner') : query).get();

    // Get all connections for the current user (both directions) plus their
    // user doc (following list) — three independent reads, in parallel
    // (previously three sequential awaits).
    const [connectionsQuery1, connectionsQuery2, currentUserDoc] = await Promise.all([
      db.collection(COLLECTIONS.CONNECTIONS)
        .where('userId', '==', userId)
        .where('status', '==', 'accepted')
        .get(),
      db.collection(COLLECTIONS.CONNECTIONS)
        .where('connectedUserId', '==', userId)
        .where('status', '==', 'accepted')
        .get(),
      db.collection(COLLECTIONS.USERS).doc(userId).get()
    ]);

    // Get connected user IDs
    const connectedUserIds = new Set();
    connectionsQuery1.docs.forEach(doc => {
      connectedUserIds.add(doc.data().connectedUserId);
    });
    connectionsQuery2.docs.forEach(doc => {
      connectedUserIds.add(doc.data().userId);
    });

    // FOLLOWED users' circles are part of "my network" too — following is
    // one-way, so it earns the PUBLIC tier only (myNetwork stays
    // connections-only). This is what puts a followed person's places on the
    // home map without requiring a mutual connection.
    const followedOnlyIds = ((currentUserDoc.exists && currentUserDoc.data().following) || [])
      .filter(id => id && id !== userId && !connectedUserIds.has(id));

    if (connectedUserIds.size === 0 && followedOnlyIds.length === 0) {
      console.log('⚠️ No connections or follows found for user:', userId);
      return res.status(200).json({
        success: true,
        data: []
      });
    }

    // Firestore 'in' operator has a limit of 30 disjunctions total.
    // With 2 privacy values, we can safely query 10 owners at a time.
    const batchOwners = (ids) => {
      const batches = [];
      for (let i = 0; i < ids.length; i += 10) batches.push(ids.slice(i, i + 10));
      return batches;
    };
    const connectedUserIdsArray = Array.from(connectedUserIds);

    console.log(`📦 Querying circles for ${connectedUserIdsArray.length} connections + ${followedOnlyIds.length} followed users`);

    // Fetch circles from all batches in parallel — connections get
    // public+myNetwork, followed-only users get public
    // ...and the connections who put this viewer on their Inner Circle list
    // contribute their innerCircle circles too. Grantors are intersected with
    // connections, so a lapsed connection stops contributing automatically.
    const grantorIds = Array.from(await getInnerCircleGrantorIds(userId))
      .filter(id => connectedUserIds.has(id));

    const circleResults = await Promise.all([
      ...batchOwners(connectedUserIdsArray).map(batch =>
        pick(db.collection(COLLECTIONS.CIRCLES)
          .where('owner', 'in', batch)
          .where('privacy', 'in', ['public', 'myNetwork']))
      ),
      ...batchOwners(grantorIds).map(batch =>
        pick(db.collection(COLLECTIONS.CIRCLES)
          .where('owner', 'in', batch)
          .where('privacy', '==', 'innerCircle'))
      ),
      ...batchOwners(followedOnlyIds).map(batch =>
        pick(db.collection(COLLECTIONS.CIRCLES)
          .where('owner', 'in', batch)
          .where('privacy', '==', 'public'))
      )
    ]);

    // Combine all circle results
    let circles = [];
    const changedRefs = [];
    circleResults.forEach(snapshot => {
      snapshot.docs.forEach(doc => {
        // Other people's circles go out without their guest/editor/follower lists
        circles.push(circleForViewer(serializeDoc(doc), userId));
        if (delta && doc.updateTime.toMillis() > changedAfterMs) changedRefs.push(doc.ref);
      });
    });

    console.log('🔵 Found circles from connections + follows:', circles.length);
    
    // OPTIMIZATION: Batch fetch all unique owner IDs
    const uniqueOwnerIds = [...new Set(circles.map(circle => circle.owner))];
    console.log('🚀 Batch fetching', uniqueOwnerIds.length, 'unique owners');
    
    let ownersMap = new Map();
    
    // Owners' public cards only, in one batched read. The whole user doc
    // (email, phone, device tokens, last location, subscription, Inner Circle
    // lists) went to every viewer: 1.1 MB of Wes's 1.3 MB map load, 2026-11-03.
    const ownerDocs = await getDocsById(COLLECTIONS.USERS, uniqueOwnerIds, { fields: OWNER_CARD_FIELDS });
    ownerDocs.forEach((doc, id) => {
      if (doc.exists) ownersMap.set(id, projectPublicUser(serializeDoc(doc), [], { viewerId: userId }));
    });
    
    // Enrich circles with owner details from map. A circle whose owner no
    // longer exists is orphaned (deleted account) — flag it and drop it from
    // this list rather than shipping "Shared by Unknown" to the client.
    // Worked out fresh every time: a stale ownerMissing stored on the doc
    // (clean-orphaned-circles.js) hid a live circle, "Eateries", 2026-11-03
    circles.forEach(circle => {
      circle.ownerDetails = ownersMap.get(circle.owner) || null;
      if (circle.ownerDetails) delete circle.ownerMissing;
      else circle.ownerMissing = true;
    });
    const orphanCount = circles.filter(c => c.ownerMissing).length;
    if (orphanCount > 0) {
      console.log(`🧹 Hiding ${orphanCount} circle(s) whose owner no longer exists`);
      circles = circles.filter(c => !c.ownerMissing);
    }

    console.log('✅ Returning', circles.length, 'circles with batch-loaded owner details');

    if (delta) {
      // The phone merges: `data` holds the changed circles in full, `ids` the
      // list as it stands (removals implied), `owners` every owner's public
      // card, re-stamped onto each circle so a rename shows at once
      const listed = new Set(circles.map(c => c.id));
      const changedDocs = changedRefs.length ? await db.getAll(...changedRefs) : [];
      // `places` narrowed to what this viewer may see (circlesForViewer)
      const changedCircles = changedDocs.filter(doc => doc.exists && listed.has(doc.id)).map(doc => serializeDoc(doc));
      const changed = (changedCircles.length
        ? await circlesForViewer(changedCircles, userId, await buildViewerContext(userId))
        : []).map(circle => {
        circle.ownerDetails = ownersMap.get(circle.owner) || null;
        delete circle.ownerMissing;   // listed means its owner was found
        return circle;
      });
      const owners = {};
      ownersMap.forEach((card, id) => { owners[id] = card; });
      console.log(`✅ Network circles delta: ${changed.length} changed of ${circles.length}`);
      return res.status(200).json({
        success: true,
        mode: 'delta',
        ids: circles.map(c => c.id),
        data: changed,
        owners,
        syncedAt: syncedAt.toISOString()
      });
    }

    // Each circle's `places` named every save in it, private ones included:
    // narrowed to the ids of places this viewer may see, by THE place rule
    if (circles.length > 0) {
      circles = await circlesForViewer(circles, userId, await buildViewerContext(userId));
    }

    res.status(200).json({
      success: true,
      data: circles,
      syncedAt: syncedAt.toISOString()
    });

  } catch (error) {
    sendServiceError(res, error, { log: 'Error fetching my network circles', fallbackMessage: 'Server error' });
  }
};

// @desc    Get connected users with their circle counts
// @route   GET /api/network/users-with-circles
// @access  Private
const getUsersWithCircles = async (req, res) => {
  try {
    const userId = req.user.uid;
    console.log('🔍 Getting users with circles for:', userId);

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

    if (connectedUserIds.size === 0) {
      return res.status(200).json({
        success: true,
        data: []
      });
    }

    // Get user details and circle counts
    const usersWithCircles = [];
    
    for (const connectedUserId of connectedUserIds) {
      // Get user details
      const userDoc = await db.collection(COLLECTIONS.USERS).doc(connectedUserId).get();
      if (!userDoc.exists) continue;
      
      const userData = serializeDoc(userDoc);
      
      // Get count of non-private circles for this user
      const circlesQuery = await db.collection(COLLECTIONS.CIRCLES)
        .where('owner', '==', connectedUserId)
        .where('privacy', 'in', ['public', 'myNetwork'])
        .get();
      
      usersWithCircles.push({
        userId: userData.id,
        displayName: userData.displayName,
        profilePicture: userData.profilePicture,
        // No email, and "Show my city" honoured (security audit 2026-10-01)
        location: visibleLocation(userData),
        circleCount: circlesQuery.size
      });
    }

    // Sort by circle count (descending) then by name
    usersWithCircles.sort((a, b) => {
      if (b.circleCount !== a.circleCount) {
        return b.circleCount - a.circleCount;
      }
      return a.displayName.localeCompare(b.displayName);
    });

    res.status(200).json({
      success: true,
      data: usersWithCircles
    });

  } catch (error) {
    sendServiceError(res, error, { log: 'Error fetching users with circles', fallbackMessage: 'Server error' });
  }
};

// @desc    Get circles for a specific connected user
// @route   GET /api/network/user-circles/:userId
// @access  Private
const getUserCircles = async (req, res) => {
  try {
    const currentUserId = req.user.uid;
    const targetUserId = req.params.userId;
    
    // Import activityService at function level to ensure it's always in scope
    const activityService = require('../services/activityService');
    
    console.log('getUserCircles called:', { currentUserId, targetUserId });

    // Check if users are connected OR if current user is following target user
    const [connection1, connection2] = await getConnectionPairSnapshots(currentUserId, targetUserId);

    const isConnected = !connection1.empty || !connection2.empty;
    let isFollowing = false;

    // If not connected, check if current user is following target user
    if (!isConnected) {
      const currentUserDoc = await db.collection(COLLECTIONS.USERS).doc(currentUserId).get();
      if (currentUserDoc.exists) {
        const currentUserData = currentUserDoc.data();
        const following = currentUserData?.following || [];
        isFollowing = following.includes(targetUserId);
      }
    }

    console.log(`🔍 Permission check - Connected: ${isConnected}, Following: ${isFollowing}`);

    // Strangers are welcome — they just see the public tier only (handled by
    // the privacy filter below). This used to 403 outright, which made every
    // profile look empty until you followed the person: exactly backwards for
    // a follow-first network, where seeing someone's public circles is how you
    // decide they're worth following in the first place.
    
    // Get the connection document to check for recent activity (only exists for connections)
    const connectionDoc = !connection1.empty ? connection1.docs[0] : (!connection2.empty ? connection2.docs[0] : null);
    const connectionData = connectionDoc ? connectionDoc.data() : null;
    
    // Track that the user viewed this connection (only for actual connections)
    if (isConnected) {
      await activityService.trackConnectionView(currentUserId, targetUserId);
    }

    // Get user details
    const userDoc = await db.collection(COLLECTIONS.USERS).doc(targetUserId).get();
    if (!userDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    const userData = serializeDoc(userDoc);

    // The user's connections count (shared helper, both directions)
    const connectionIds = await require('../utils/networkAccess').getConnectedUserIds(targetUserId);
    userData.connectionsCount = connectionIds.size;

    // Check if current user is following target user
    const currentUserDoc = await db.collection(COLLECTIONS.USERS).doc(currentUserId).get();
    if (currentUserDoc.exists) {
      const currentUserData = currentUserDoc.data();
      const following = currentUserData.following || [];
      userData.isFollowing = following.includes(targetUserId);
      console.log(`🔍 Follow check - Current user ${currentUserId} following ${targetUserId}: ${userData.isFollowing}`);
    } else {
      userData.isFollowing = false;
    }

    // Does this person follow the viewer? Read from the target's own following
    // array — it powers the profile's "Follow Back" button.
    userData.followsYou = (userData.following || []).includes(currentUserId);
    // Asked to follow this private profile and still waiting
    userData.followRequested = !userData.isFollowing && userData.profilePrivate === true
      && await require('../services/followRequestService').isPending(currentUserId, targetUserId);

    // Get circles based on relationship type. Never empty — Firestore's `in`
    // operator throws on an empty array, and everyone can see public circles.
    let allowedPrivacyLevels = ['public'];
    const viewerCtx = await buildViewerContext(currentUserId);
    if (isConnected) {
      // Connected users can additionally see myNetwork circles
      allowedPrivacyLevels = ['public', 'myNetwork'];
      // ...and innerCircle ones, but only if THIS person listed the viewer.
      if (viewerCtx.innerCircleGrantors.has(normalizeUserId(targetUserId))) {
        allowedPrivacyLevels.push('innerCircle');
      }
    }

    const circlesQuery = await db.collection(COLLECTIONS.CIRCLES)
      .where('owner', '==', targetUserId)
      .where('privacy', 'in', allowedPrivacyLevels)
      .get();
    
    // Preserve the profile OWNER's own arrangement (their circleOrder), so a
    // visitor sees the circles in the same order the owner set them — not a
    // recency re-sort. Mirrors the owner's own list in firebaseCircleController:
    // circleOrder first, anything not yet in it by recency, "Places I Follow" last.
    // Same helper as /circles/me (utils/circleOrder.js) so the tiebreak for
    // circles not yet in circleOrder is identical everywhere.
    const docsById = new Map(circlesQuery.docs.map(doc => [doc.id, doc]));
    const sortedDocs = sortCirclesByUserOrder(
      circlesQuery.docs.map(doc => ({ id: doc.id, ...doc.data() })),
      userData?.circleOrder
    ).map(c => docsById.get(c.id));

    // Get recent activity from connection data (empty for fake profiles)
    const recentActivity = connectionData?.recentActivity || [];
    
    // Filter activities that haven't been viewed by the current user
    const unviewedActivities = recentActivity.filter(activity => {
      const viewedBy = activity.viewedBy || [];
      return !viewedBy.includes(currentUserId);
    });
    
    // Create sets of unviewed circle and place IDs for easy lookup
    const unviewedCircleIds = new Set(
      unviewedActivities
        .filter(a => a.type === 'circle')
        .map(a => a.entityId)
    );
    
    const unviewedPlaceIds = new Set(
      unviewedActivities
        .filter(a => a.type === 'place')
        .map(a => a.entityId)
    );
    
    // Create a map of circleId -> array of unviewed place activities
    const unviewedPlacesByCircle = new Map();
    unviewedActivities
      .filter(a => a.type === 'place' && a.circleId)
      .forEach(activity => {
        if (!unviewedPlacesByCircle.has(activity.circleId)) {
          unviewedPlacesByCircle.set(activity.circleId, []);
        }
        unviewedPlacesByCircle.get(activity.circleId).push(activity);
      });

    // Places marked Private are owner-only, even inside a visible circle —
    // the person viewing this profile is never the owner of these places
    const { isPlaceVisibleToViewer } = require('../services/visibility');

    // Everyone else sees this person's PUBLIC card — the whole user doc
    // (email, phone, device tokens) used to ride along here and in data.user.
    const publicUser = projectPublicUser(userData, ['isFollowing', 'followsYou', 'followRequested'], { viewerId: currentUserId });

    // Every viewable circle's places in chunked circleId-in reads (was one
    // query per circle), grouped by circle, newest first
    const viewableIds = sortedDocs.filter(doc => canViewCircle(doc.data(), currentUserId, viewerCtx)).map(doc => doc.id);
    const placeDocsByCircle = new Map(viewableIds.map(id => [id, []]));
    for (const placeDoc of await queryInChunks(viewableIds, chunk =>
      db.collection(COLLECTIONS.PLACES).where('circleId', 'in', chunk).get())) {
      const list = placeDocsByCircle.get(placeDoc.data().circleId);
      if (list) list.push(placeDoc);
    }
    const newestFirst = (a, b) => new Date(b.data().createdAt || 0) - new Date(a.data().createdAt || 0);

    // A private profile's Public circles the viewer may not open (they don't
    // follow) are held back here and come back locked below.
    // Anything else the viewer can't open (an Inner Circle circle on a list
    // they're not on) is simply left out.
    const openDocs = sortedDocs.filter(doc => canViewCircle(doc.data(), currentUserId, viewerCtx));
    const hiddenPublicDocs = sortedDocs.filter(doc => !openDocs.includes(doc)
      && require('../services/visibility').normalizePrivacy(doc.data().privacy) === 'public');

    const circles = await Promise.all(openDocs.map(async doc => {
      // Without the lists of other people on the circle (guests, editors,
      // followers) when the viewer isn't its owner (security audit 2026-12-18)
      const circle = circleForViewer(serializeDoc(doc), currentUserId);
      circle.ownerDetails = publicUser;
      
      // Mark if this circle is new (unviewed)
      circle.isNew = unviewedCircleIds.has(circle._id);
      
      // Check if this circle has any unviewed places
      circle.hasNewPlaces = unviewedPlacesByCircle.has(circle._id);
      circle.newPlacesCount = unviewedPlacesByCircle.get(circle._id)?.length || 0;
      
      // Only fetch places for circles the viewer may actually open. The query
      // above already limited the tiers, so this is the belt to that braces.
      if (canViewCircle(doc.data(), currentUserId, viewerCtx)) {
        // Trashed places are invisible to their owner — never show them to
        // the owner's connections either. Private places are owner-only too.
        const activePlaceDocs = (placeDocsByCircle.get(circle._id) || [])
          .filter(placeDoc => {
            const d = placeDoc.data();
            return !d.deletedAt && isPlaceVisibleToViewer(d, currentUserId, viewerCtx);
          })
          .sort(newestFirst);

        // Return both place IDs and full details in separate fields
        circle.places = activePlaceDocs.map(placeDoc => placeDoc.id);
        circle.placesWithDetails = activePlaceDocs.map(placeDoc => {
          const place = serializeDoc(placeDoc);
          return {
            ...place,
            isNew: unviewedPlaceIds.has(place._id)
          };
        });
      } else {
        circle.places = [];
        circle.placesWithDetails = [];
      }
      
      return circle;
    }));

    // Connections circles a viewer who isn't connected can't open still show,
    // greyed and locked, so the profile says "connect to see more" instead of
    // looking smaller than it is (Wes, 2026-10-17). Opt-in per request: older
    // builds would draw a stub as an ordinary circle and 403 on tap. Inner
    // Circle and Private circles are never shown or counted. A blocked
    // relationship (either way) gets nothing extra.
    const isOwner = normalizeUserId(currentUserId) === normalizeUserId(targetUserId);
    const { isBlockedEitherWay } = require('../services/moderationService');
    // A private profile's Public circles show the same way to anyone who
    // doesn't follow them, offering Follow (Wes, 2026-11-02).
    if (req.query.includeLocked === '1' && !isOwner
        && !isBlockedEitherWay(req.user, targetUserId) && !isBlockedEitherWay(userData, currentUserId)) {
      const { lockedCircleStub, countConnectionPlaces } = require('../services/circleAccess');
      const lockedQuery = isConnected ? { docs: [] } : await db.collection(COLLECTIONS.CIRCLES)
        .where('owner', '==', targetUserId)
        .where('privacy', '==', 'myNetwork')
        .get();
      const shown = new Set(circles.map(c => c._id));
      // A circle shared with this viewer by name already came back unlocked
      // from the query above, or opens via sharedWith; never lock it here.
      const lockedDocs = [...hiddenPublicDocs, ...lockedQuery.docs.filter(doc => !shown.has(doc.id)
        && !canViewCircle(doc.data(), currentUserId, viewerCtx))];
      if (lockedDocs.length) {
        const stubs = await Promise.all(lockedDocs.map(async doc =>
          lockedCircleStub(serializeDoc(doc), await countConnectionPlaces(doc.id),
            hiddenPublicDocs.includes(doc) ? 'follow' : 'connect')));
        // Keep the owner's own arrangement across open and locked circles
        const byId = new Map([...circles, ...stubs].map(c => [c._id, c]));
        const ordered = sortCirclesByUserOrder(
          [...openDocs, ...lockedDocs].map(doc => ({ id: doc.id, ...doc.data() })),
          userData?.circleOrder
        ).map(c => byId.get(c.id));
        circles.splice(0, circles.length, ...ordered);
      }
    }

    // Embedded places need the same addedByUser enrichment as
    // circles/:id/places — without it iOS shows "Added by Unknown" on every
    // pin/row rendered from this payload
    try {
      const { buildAddedByUserMap } = require('../services/placeReadService');
      const embeddedPlaces = circles.flatMap(circle => circle.placesWithDetails || []);
      const addedByUserMap = await buildAddedByUserMap(embeddedPlaces);
      circles.forEach(circle => {
        (circle.placesWithDetails || []).forEach(place => {
          place.addedByUser = addedByUserMap.get(place.addedBy) || null;
        });
      });
    } catch (enrichError) {
      console.error('⚠️ addedByUser enrichment failed for user-circles:', enrichError.message);
    }

    // Clear activity notification after viewing
    // Opening the profile clears circle/suggestion activity, but NOT place
    // activity — a place's "new" dot must survive until the viewer actually
    // opens the circle containing it (cleared then by markCirclePlacesViewed).
    await activityService.clearActivityNotification(currentUserId, targetUserId, { excludeTypes: ['place'] });
    
    res.status(200).json({
      success: true,
      data: {
        user: publicUser,
        circles: circles,
        hasRecentActivity: connectionData ? (connectionData.hasNewActivity || connectionData.hasRecentPlace || false) : false
      }
    });

  } catch (error) {
    console.error('Error fetching user circles:', error);
    console.error('Full error details:', JSON.stringify(error, null, 2));
    res.status(500).json({
      success: false,
      message: 'Server error',
      error: error.message
    });
  }
};

// @desc    Validate a share token
// @route   POST /api/circles/share/validate
// @access  Public (for validating share links)
const validateShareToken = async (req, res) => {
  try {
    const { circleId, shareToken } = req.body;

    if (!circleId || !shareToken) {
      return res.status(400).json({
        success: false,
        isValid: false,
        message: 'Circle ID and share token are required'
      });
    }

    // Find share by circle ID and token
    const sharesQuery = await db.collection(COLLECTIONS.CIRCLE_SHARES)
      .where('circleId', '==', circleId)
      .where('shareType', '==', 'link')
      .get();

    let validShare = null;
    
    // Check each share to find one with matching token
    for (const doc of sharesQuery.docs) {
      const share = doc.data();
      
      // Extract token from share link
      if (share.shareLink) {
        const tokenMatch = share.shareLink.match(/share=([^&]+)/);
        if (tokenMatch && tokenMatch[1] === shareToken) {
          validShare = { id: doc.id, ...share };
          break;
        }
      }
    }

    if (!validShare) {
      return res.status(404).json({
        success: false,
        isValid: false,
        message: 'Invalid share link'
      });
    }

    // Check if share is expired
    if (validShare.expiresAt && new Date(validShare.expiresAt) < new Date()) {
      return res.status(410).json({
        success: false,
        isValid: false,
        message: 'This share link has expired'
      });
    }

    // Update last accessed time
    await db.collection(COLLECTIONS.CIRCLE_SHARES).doc(validShare.id).update({
      lastAccessedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });

    // Return validation result
    res.status(200).json({
      success: true,
      isValid: true,
      accessLevel: validShare.accessLevel || 'view_only',
      message: 'Share link is valid'
    });

  } catch (error) {
    console.error('Error validating share token:', error);
    res.status(500).json({
      success: false,
      isValid: false,
      message: 'Server error',
      error: error.message
    });
  }
};

module.exports = {
  shareCircle,
  revokeShare,
  getCircleShares,
  getSharedCircles,
  updateShareAccess,
  getCirclesSharedWithMe,
  getMyNetworkCircles,
  getUsersWithCircles,
  getUserCircles,
  validateShareToken
};