// backend/controllers/connectionController.js
const { getFirestore } = require('../config/firebase');
const { sendServiceError } = require('../utils/serviceError');
const { clampPagination } = require('../utils/pagination');
const { isLiveConnection, onePerPerson } = require('../services/connectionMap');
const { projectPublicUser, PUBLIC_USER_FIELDS } = require('../services/publicUserProjection');
const { serializeDates } = require('../utils/wireDates');
const { peopleRowStats } = require('../services/peopleRowStats');
const { scorePerson } = require('../services/peopleRowScore');
const { compareRelationships } = require('../services/relationshipRanking');
const { FieldValue } = require('firebase-admin/firestore');
const { 
  COLLECTIONS, 
  createConnection, 
  validateConnection, 
  serializeDoc, 
  serializeQuerySnapshot 
} = require('../models/FirestoreModels');
const activityService = require('../services/activityService');
const notificationService = require('../services/notificationService');
const sseService = require('../services/sseService');
const scoringService = require('../services/scoringService');
const { normalizeUserId, isSameUser } = require('../services/idService');
const { decorateUserCards } = require('../services/userCardEnrichment');
const { getPlaceCountMap } = require('../services/userStatsCache');
const { revokeMutualGrants } = require('../services/innerCircleService');
const { isBlockedEitherWay } = require('../services/moderationService');
const { wantsActivityPush } = require('../services/activityPushPrefs');
const dailyBudget = require('../services/dailyBudget');
const {
  signInviteToken,
  coinCodeOf,
  targetInvitedRequester,
  verifyInviteToken,
  claimRequestNotification
} = require('../services/connectionRequestPolicy');
const { clean } = require('../utils/text');

const db = getFirestore();

// Make followerId follow targetId, idempotently: if the follow already
// exists, nothing changes (in particular the counts don't drift — arrayUnion
// is a no-op on repeats but increment() is not, which is why callers must
// never bump counts blindly). Returns true when a follow was actually added.
// `onRequest`: only asking to connect, not connected yet — a private profile
// isn't followed until its owner says yes (accepting connects and follows).
const ensureFollows = async (followerId, targetId, { onRequest = false } = {}) => {
  if (!followerId || !targetId || isSameUser(followerId, targetId)) return false;
  if (onRequest && require('../services/profilePrivacy').isPrivateProfile(targetId)) return false;

  const followerRef = db.collection(COLLECTIONS.USERS).doc(followerId);
  const followerDoc = await followerRef.get();
  if (!followerDoc.exists) return false;
  if ((followerDoc.data().following || []).includes(targetId)) return false;

  const now = new Date().toISOString();
  const batch = db.batch();
  batch.update(followerRef, {
    following: FieldValue.arrayUnion(targetId),
    followingCount: FieldValue.increment(1),
    updatedAt: now
  });
  batch.update(db.collection(COLLECTIONS.USERS).doc(targetId), {
    followers: FieldValue.arrayUnion(followerId),
    followersCount: FieldValue.increment(1),
    updatedAt: now
  });
  await batch.commit();
  return true;
};

// @desc    Get specific connection by ID
// @route   GET /api/connections/:connectionId
// @access  Private
const getConnectionById = async (req, res) => {
  try {
    const userId = req.user.firebaseDocId || req.user.uid;
    // The route names it :id (routes/connectionRoutes.js); this read
    // `connectionId`, which was never set
    const connectionId = req.params.connectionId || req.params.id;
    
    console.log(`🔍 getConnectionById - userId: ${userId}, connectionId: ${connectionId}`);

    // Get the connection document
    const connectionDoc = await db.collection(COLLECTIONS.CONNECTIONS).doc(connectionId).get();
    
    if (!connectionDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Connection not found'
      });
    }

    const connection = serializeDoc(connectionDoc);
    connection.activityNotificationsEnabled = wantsActivityPush(connection, req.user.firebaseDocId || req.user.uid);
    
    // Verify user is part of this connection
    if (!isSameUser(connection.userId, userId) && !isSameUser(connection.connectedUserId, userId)) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to view this connection'
      });
    }

    res.status(200).json({
      success: true,
      connection: connection
    });
  } catch (error) {
    sendServiceError(res, error, { log: '❌ Error fetching connection', fallbackMessage: 'Server error' });
  }
};

// @desc    Get user connections
// @route   GET /api/connections
// @access  Private
// Each person's live save count, kept two minutes per instance: the app
// asks for the connections list more than once per launch, and the count
// was a query per person every time (2026-11-03)
const PLACE_COUNT_TTL_MS = 2 * 60 * 1000;
const placeCountCache = new Map();
const savedPlaceCount = async (userId) => {
  const hit = placeCountCache.get(userId);
  if (hit && Date.now() - hit.at < PLACE_COUNT_TTL_MS) return hit.count;
  const snap = await db.collection(COLLECTIONS.PLACES)
    .where('addedBy', '==', userId)
    .where('deletedAt', '==', null)
    .count()
    .get();
  const count = snap.data().count;
  if (placeCountCache.size > 5000) placeCountCache.clear();
  placeCountCache.set(userId, { count, at: Date.now() });
  return count;
};

// A connection card's fields: the public card plus what projectPublicUser
// reads to hide a location
const CONNECTION_CARD_FIELDS = [...PUBLIC_USER_FIELDS.filter(field => field !== '_id' && field !== 'id'), 'preferences'];

const getConnections = async (req, res) => {
  try {
    const userId = req.user.firebaseDocId || req.user.uid;
    console.log(`🔍 getConnections - userId: ${userId}`);

    // Get connections where user is either the requester or the target
    const connectionsQuery1 = db.collection(COLLECTIONS.CONNECTIONS)
      .where('userId', '==', userId);
      
    const connectionsQuery2 = db.collection(COLLECTIONS.CONNECTIONS)
      .where('connectedUserId', '==', userId);

    const [snapshot1, snapshot2] = await Promise.all([
      connectionsQuery1.get(),
      connectionsQuery2.get()
    ]);

    // Combine results and remove duplicates
    const allConnections = [...snapshot1.docs, ...snapshot2.docs];
    const uniqueConnections = onePerPerson(allConnections.filter((doc, index, self) =>
      index === self.findIndex(d => d.id === doc.id)
    // Merge tombstones (status 'merged', deletedAt set) never reach a client.
    ).filter((doc) => isLiveConnection(doc.data())), userId);

    // The caller's own followers array tells us, for free, which of these
    // people follow the caller back. That distinction ("I follow them" vs "we
    // follow each other") is what gates the Connect step in the client, and it
    // costs one doc read we were going to make anyway.
    // Batched read: caller doc + every connected user's doc in one getAll
    // (was one doc.get() per connection inside the loop below).
    const otherUserIds = [...new Set(uniqueConnections.map(doc => {
      const data = doc.data();
      const raw = data.userId === userId ? data.connectedUserId : data.userId;
      return normalizeUserId(raw);
    }).filter(Boolean))];
    // Only the fields used: the caller's followers, and each person's public
    // card (whole user docs, follower arrays and all, were ~250 KB for Wes's
    // 77 people, 2026-11-03)
    const [[callerDoc], otherDocs] = await Promise.all([
      db.getAll(db.collection(COLLECTIONS.USERS).doc(normalizeUserId(userId)), { fieldMask: ['followers'] }),
      otherUserIds.length
        ? db.getAll(...otherUserIds.map(id => db.collection(COLLECTIONS.USERS).doc(id)), { fieldMask: CONNECTION_CARD_FIELDS })
        : Promise.resolve([])
    ]);
    const callerFollowers = new Set((callerDoc.exists ? callerDoc.data().followers : null) || []);
    const otherUserDocMap = new Map();
    otherDocs.forEach(doc => otherUserDocMap.set(doc.id, doc));

    // Serialize and populate user data with activity stats
    const connections = await Promise.all(
      uniqueConnections.map(async (doc) => {
        const connection = serializeDoc(doc);
        // The bell is the caller's own choice about this person (see
        // services/activityPushPrefs.js); the old shared flag means nothing now
        connection.activityNotificationsEnabled = wantsActivityPush(connection, userId);

        // Determine which user is the "other" user
        const otherUserIdRaw = connection.userId === userId ? connection.connectedUserId : connection.userId;
        // Normalize the ID before looking up the user
        const otherUserId = normalizeUserId(otherUserIdRaw);

        try {
          const userDoc = otherUserDocMap.get(otherUserId);
          if (userDoc && userDoc.exists) {
            // Public card only — no email (security audit 2026-10-01; see
            // services/publicUserProjection.js for what iOS reads).
            connection.connectedUser = projectPublicUser(serializeDoc(userDoc));
            // DO NOT overwrite connectedUserId - it should remain as stored in database

            // Does this person follow the caller back? Drives the client's
            // "Follows you" label and whether Connect is offered.
            connection.connectedUser.followsYou = callerFollowers.has(otherUserId);

            // Place count via an aggregation query rather than reading every
            // circle this user owns. Firestore bills a count() at roughly one
            // read regardless of how many docs match, so this replaces an
            // unbounded per-connection fan-out with a fixed cost.
            let totalPlaces = 0;
            try {
              totalPlaces = await savedPlaceCount(otherUserId);
            } catch (countError) {
              // An aggregation needs the composite index to exist; if it is
              // still building, fall back to zero rather than failing the list.
              console.warn(`⚠️ Place count unavailable for ${otherUserId}:`, countError.message);
            }

            // Check for unviewed activities (Instagram-style)
            const recentActivity = connection.recentActivity || [];
            const hasUnviewedActivity = recentActivity.some(activity => {
              // Check if this user hasn't viewed this activity yet
              const viewedBy = activity.viewedBy || [];
              return !viewedBy.includes(userId);
            });
            
            // Count unviewed activities by type
            const unviewedCounts = {
              places: 0,
              circles: 0,
              suggestions: 0
            };
            
            recentActivity.forEach(activity => {
              const viewedBy = activity.viewedBy || [];
              if (!viewedBy.includes(userId)) {
                if (activity.type === 'place') unviewedCounts.places++;
                else if (activity.type === 'circle') unviewedCounts.circles++;
                else if (activity.type === 'suggestion') unviewedCounts.suggestions++;
              }
            });
            
            // Unviewed activities calculated
            
            // Replace hasRecentPlace with hasUnviewedActivity
            const calculatedHasRecentPlace = hasUnviewedActivity;
            
            // Add stats to connection - ALWAYS override with calculated value
            connection.totalPlaces = totalPlaces;
            // Also expose it on the nested user, which is what the client
            // decodes into User.placesCount for the row subtitle.
            connection.connectedUser.placesCount = totalPlaces;
            connection.hasRecentPlace = calculatedHasRecentPlace; // Now means hasUnviewedActivity
            connection.hasUnviewedActivity = hasUnviewedActivity;
            connection.unviewedCounts = unviewedCounts;
            
            // Log for debugging
            if (connection.hasRecentPlace !== calculatedHasRecentPlace) {
              // Overriding hasRecentPlace with calculated value
            }
            connection.viewCount = connection.viewCount || 0;
            
            // Calculate connection score
            const scoreData = scoringService.calculateConnectionScore(connection, userId);
            connection.connectionScore = scoreData.score;
            connection.scoreComponents = scoreData.components;
            connection.scoreLastCalculated = scoreData.calculatedAt;
            
            // Connection stats calculated
          } else {
            console.log(`⚠️ Connected user not found for ID: ${otherUserId}`);
          }
        } catch (error) {
          console.error(`❌ Error fetching user ${otherUserId}:`, error);
        }

        return connection;
      })
    );

    // Card enrichment: circle counts (the per-connection place count() above
    // stays authoritative for places) and an assumed city for anyone whose
    // profile has no location — the My People rows show both.
    const validConnections = connections.filter(conn => conn.connectedUser);
    try {
      const countsMap = await getPlaceCountMap();
      validConnections.forEach((conn) => {
        const counts = countsMap.get(normalizeUserId(conn.connectedUser.id)) || {};
        if (conn.connectedUser.circlesCount === undefined) {
          conn.connectedUser.circlesCount = counts.circlesCount || 0;
        }
      });
      await decorateUserCards(validConnections.map((c) => c.connectedUser), { activityReason: false });
    } catch (enrichError) {
      console.warn('⚠️ Connection card enrichment failed:', enrichError.message);
    }

    res.status(200).json({
      success: true,
      connections: validConnections
    });
  } catch (error) {
    sendServiceError(res, error, { log: 'Error fetching connections', fallbackMessage: 'Server error' });
  }
};

// @desc    Send connection request
// @route   POST /api/connections/invite
// @access  Private
//
// Body: { targetUserId, message?, autoAccept?, inviteToken? } (inviteToken may be "coin:<code>"). `autoAccept`
// is only a HINT that the request came from an invite link / Tap to Connect;
// the server accepts immediately only when the target demonstrably invited
// the requester (security audit 2026-10-01 — see
// services/connectionRequestPolicy.js). Otherwise it's a normal pending
// request, which the iOS invite flow already reports as "request sent".
const sendConnectionRequest = async (req, res) => {
  try {
    const userId = req.user.firebaseDocId || req.user.uid;
    const { targetUserId, autoAccept } = req.body;
    let { inviteToken } = req.body;
    // A friend coin (Wes, 2026-12-05) sends "coin:<code>" as its invite: while
    // the coin is switched on it stands for the owner's signed invite, which
    // never leaves the server (services/scanActionService coinInviteToken).
    const coinCode = coinCodeOf(inviteToken);
    if (coinCode) {
      inviteToken = (typeof targetUserId === 'string'
        && await require('../services/scanActionService').coinInviteToken(coinCode, normalizeUserId(targetUserId))) || undefined;
    }
    const message = clean(req.body.message, 300) || undefined;

    console.log(`🔗 Connection request:`, {
      fromUserId: userId,
      toTargetUserId: targetUserId,
      inviteHint: Boolean(autoAccept || inviteToken)
    });

    // Validate input
    if (!targetUserId || typeof targetUserId !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Target user ID is required'
      });
    }

    // Normalize target user ID using centralized function
    const actualTargetUserId = normalizeUserId(targetUserId);

    // Check for self-connection with more robust comparison
    if (isSameUser(userId, targetUserId) || actualTargetUserId === normalizeUserId(userId)) {
      console.log(`🚫 Prevented self-connection attempt: ${userId} → ${targetUserId}`);
      return res.status(400).json({
        success: false,
        message: 'Cannot connect to yourself'
      });
    }

    // Targeted lookup: the normalized id, then the id exactly as sent (legacy
    // dotted-format docs). This used to fall back to reading EVERY user doc
    // and substring-matching ids — one request, a full collection scan
    // (security audit 2026-10-01).
    let targetUserDoc = await db.collection(COLLECTIONS.USERS).doc(actualTargetUserId).get();
    if (!targetUserDoc.exists && targetUserId !== actualTargetUserId) {
      targetUserDoc = await db.collection(COLLECTIONS.USERS).doc(targetUserId).get();
    }
    if (!targetUserDoc.exists) {
      console.error(`Target user not found with ID: ${actualTargetUserId}`);
      return res.status(404).json({
        success: false,
        message: 'Target user not found',
        targetUserId: actualTargetUserId,
        originalTargetUserId: targetUserId
      });
    }

    // Use the actual document ID for connection checks
    const targetUserDocId = targetUserDoc.id;
    const targetUserData = targetUserDoc.data() || {};

    // A block in either direction ends it here: no request, no email, no push
    // (security audit 2026-10-01). Checked on both docs because req.user can
    // be a few minutes stale (auth cache).
    if (isBlockedEitherWay(req.user, targetUserDocId) || isBlockedEitherWay(targetUserData, userId)) {
      return res.status(403).json({
        success: false,
        code: 'blocked',
        message: 'You can’t send a connection request to this person'
      });
    }

    // Get all connections involving the current user
    const userConnectionsQuery = await db.collection(COLLECTIONS.CONNECTIONS)
      .where('userId', '==', userId)
      .get();

    const connectedUserConnectionsQuery = await db.collection(COLLECTIONS.CONNECTIONS)
      .where('connectedUserId', '==', userId)
      .get();

    // Check if any existing connection matches our target user
    let existingConnection = null;

    // Check connections where current user is the initiator
    for (const doc of userConnectionsQuery.docs) {
      const conn = doc.data();
      if (isSameUser(conn.connectedUserId, targetUserDocId)) {
        existingConnection = doc;
        break;
      }
    }

    // Check connections where current user is the recipient
    if (!existingConnection) {
      for (const doc of connectedUserConnectionsQuery.docs) {
        const conn = doc.data();
        if (isSameUser(conn.userId, targetUserDocId)) {
          existingConnection = doc;
          break;
        }
      }
    }

    if (existingConnection) {
      const connectionData = existingConnection.data();

      if (connectionData.status === 'accepted') {
        const connection = serializeDoc(existingConnection);
        connection.connectedUser = projectPublicUser(serializeDoc(targetUserDoc));
        return res.status(200).json({
          success: true,
          data: connection,
          message: 'Already connected'
        });
      }

      // The target already asked to connect with the requester, and the
      // requester is now opening the target's invite link / tapping their
      // card: that IS consent from both sides — accept the target's request
      // through the normal accept path (FavCoins, follows, notifications).
      if (connectionData.status === 'pending'
          && isSameUser(connectionData.connectedUserId, userId)
          && (autoAccept || inviteToken)) {
        req.params = { ...req.params, id: existingConnection.id };
        return acceptConnection(req, res);
      }

      // The other way round: the requester asked earlier and is now tapping
      // the target's card (phones together) or opening their invite link.
      // The target's signed token is their yes, so the waiting request is
      // accepted on their behalf — both connected and following in one tap
      // (Wes, 2026-11-05). A token alone could already create an accepted
      // connection, so this grants nothing new.
      if (connectionData.status === 'pending'
          && isSameUser(connectionData.userId, userId)
          && verifyInviteToken(inviteToken, targetUserDocId)) {
        req.params = { ...req.params, id: existingConnection.id };
        req.acceptForInviter = true;
        return acceptConnection(req, res);
      }

      console.log(`⚠️ Connection request already exists with status: ${connectionData.status}`);
      // Connecting implies following — self-heal requests sent before that
      // rule existed when the user taps Connect again
      ensureFollows(userId, targetUserDocId, { onRequest: true }).catch(err =>
        console.error('⚠️ Auto-follow on repeat connect failed:', err.message));
      // Idempotent: a second tap (or a retry) gets the request that already
      // exists, as a success. It used to 409, and every card treated that
      // like a refusal and flipped "Request Sent" back to "Connect" even
      // though the request was sitting there (Wes, 2026-10-29).
      const connection = serializeDoc(existingConnection);
      connection.connectedUser = projectPublicUser(serializeDoc(targetUserDoc));
      return res.status(200).json({
        success: true,
        data: connection,
        message: 'Connection request already pending',
        alreadyPending: true
      });
    }

    // Accepted on creation only with proof the target invited this person.
    const inviteVerified = Boolean(autoAccept || inviteToken) && await targetInvitedRequester({
      targetId: targetUserDocId,
      requesterEmail: req.user.email,
      inviteToken
    });
    if ((autoAccept || inviteToken) && !inviteVerified) {
      console.log(`🔗 Invite hint from ${userId} → ${targetUserDocId} not verifiable; creating a pending request`);
    }

    // New requests per requester per day are capped far above human use, so
    // only a script walking the user list ever hits it (security audit
    // 2026-10-01).
    const allowance = await dailyBudget.consumeConnectionRequest(userId);
    if (!allowance.allowed) {
      return res.status(429).json({
        success: false,
        code: 'daily_limit',
        message: 'You’ve sent a lot of connection requests today. Try again tomorrow.'
      });
    }

    // Create connection with the actual document ID
    const connectionData = createConnection(userId, targetUserDocId, message);

    if (inviteVerified) {
      const now = new Date().toISOString();
      connectionData.status = 'accepted';
      connectionData.acceptedAt = now;
    }

    const errors = validateConnection(connectionData);

    if (errors.length > 0) {
      return res.status(400).json({
        success: false,
        message: 'Validation error',
        errors
      });
    }

    // Add to Firestore
    const docRef = await db.collection(COLLECTIONS.CONNECTIONS).add(connectionData);
    const newDoc = await docRef.get();
    const connection = serializeDoc(newDoc);

    // Populate connected user data — public card only; the requester never
    // gets the target's email (security audit 2026-10-01).
    connection.connectedUser = projectPublicUser(serializeDoc(targetUserDoc));

    console.log(`✅ Connection created successfully:`, {
      connectionId: connection.id,
      userId: connection.userId,
      connectedUserId: connection.connectedUserId,
      status: connection.status
    });

    res.status(201).json({
      success: true,
      data: connection
    });

    // Connecting implies following: the requester follows the target right
    // away, so the target's public content shows up even if the request is
    // never accepted — unless the profile is private (2026-11-02), where the
    // follow waits for the yes. (Follow-back stays tied to acceptance.)
    try {
      if (await ensureFollows(userId, targetUserDocId, { onRequest: !inviteVerified })) {
        sseService.notifyUser(userId, 'following_added', { targetUserId: targetUserDocId });
      }
    } catch (followError) {
      console.error('⚠️ Auto-follow on connect failed:', followError.message);
    }

    // Verified invite: update user arrays immediately
    if (inviteVerified) {
      // Piggy bank: the auto-accept path IS an acceptance — both users earn.
      // Same pair-key as the manual accept path, so a pair can only ever pay
      // once no matter which route created the connection.
      {
        const piggyBankService = require('../services/piggyBankService');
        piggyBankService.credit({
          userId,
          eventType: 'connection_accepted',
          sourceRef: { otherUserId: targetUserDocId, connectionId: connection.id }
        }).catch(() => {});
        piggyBankService.credit({
          userId: targetUserDocId,
          eventType: 'connection_accepted',
          sourceRef: { otherUserId: userId, connectionId: connection.id }
        }).catch(() => {});
      }

      try {
        // Mutual follows, idempotent so counts can't drift when one side
        // already follows the other
        await ensureFollows(userId, targetUserDocId);
        await ensureFollows(targetUserDocId, userId);

        const batch = db.batch();
        batch.update(db.collection(COLLECTIONS.USERS).doc(userId), {
          connections: FieldValue.arrayUnion(targetUserDocId),
          updatedAt: new Date().toISOString()
        });
        batch.update(db.collection(COLLECTIONS.USERS).doc(targetUserDocId), {
          connections: FieldValue.arrayUnion(userId),
          updatedAt: new Date().toISOString()
        });
        await batch.commit();

        // Send SSE notifications for the auto-accepted connection
        sseService.notifyUser(userId, 'connection_accepted', {
          connectionId: connection.id,
          acceptedBy: targetUserDocId
        });

        sseService.notifyUser(targetUserDocId, 'connection_accepted', {
          connectionId: connection.id,
          acceptedBy: userId
        });
      } catch (autoAcceptError) {
        console.error('❌ Error updating user arrays for auto-accept:', autoAcceptError);
        // Don't fail the request if array update fails
      }
      return;
    }

    // Pending request: tell the target — but at most once per requester →
    // target pair per cooldown window, so request → decline → request can't
    // be looped into an email/push flood (security audit 2026-10-01). The
    // request itself stands either way; the Network tab lists it.
    try {
      if (await claimRequestNotification(userId, targetUserDocId)) {
        // The notification emails the target, so it spends the requester's
        // daily email budget; past it the request stays in-app only.
        const emailAllowance = await dailyBudget.consumeEmail(userId);
        if (emailAllowance.allowed) {
          await notificationService.notifyConnectionRequest(userId, targetUserDocId, connection.id);
        } else {
          console.warn(`📧 Connection request ${userId} → ${targetUserDocId}: daily email budget used, in-app only`);
        }
      } else {
        console.log(`🔕 Connection request ${userId} → ${targetUserDocId}: notified recently, skipping push/email`);
      }

      // Real-time SSE (in-app only) keeps the target's pending list fresh
      sseService.notifyUser(targetUserDocId, 'connection_request', {
        connectionId: connection.id,
        from: connection.connectedUser,
        message: message || null
      });
    } catch (notifError) {
      console.error('Error sending connection request notification:', notifError);
      // Don't fail the request if notification fails
    }

  } catch (error) {
    console.error('❌ Error sending connection request:', {
      error: error.message,
      stack: error.stack,
      userId: req.user?.uid,
      targetUserId: req.body?.targetUserId
    });
    res.status(500).json({
      success: false,
      message: 'Server error',
      error: error.message
    });
  }
};

// @desc    The caller's signed connect-invite token + share link
// @route   GET /api/connections/invite-token
// @access  Private
// A share link / QR that carries this token lets the opener connect with the
// caller in one tap (POST /invite with { targetUserId, inviteToken }). Without
// it, opening a link only sends a request (security audit 2026-10-01).
const getInviteToken = async (req, res) => {
  const userId = normalizeUserId(req.user.firebaseDocId || req.user.uid);
  const token = signInviteToken(userId);
  if (!token) {
    return res.status(503).json({ success: false, message: 'Invite links are unavailable right now' });
  }
  return res.status(200).json({
    success: true,
    token,
    link: `https://api.favcircles.com/connect/${userId}?t=${token}`
  });
};

// @desc    Accept connection request
// @route   POST /api/connections/:id/accept
// @access  Private
// Once a connection request is accepted or declined, its bell notification
// must stop offering Accept/Decline (users who accepted via the welcome sheet
// were still being asked in the notifications list). Archiving flips the row
// to read-only history on every client surface. Fire-and-forget.
const archiveConnectionRequestNotifications = async (connectionId) => {
  try {
    // Two equality filters — no composite index needed (zig-zag merge)
    const snap = await db.collection(COLLECTIONS.NOTIFICATIONS)
      .where('type', '==', 'connection_request')
      .where('data.connectionId', '==', connectionId)
      .get();
    if (snap.empty) return;
    const now = new Date().toISOString();
    await Promise.all(snap.docs.map(doc =>
      doc.ref.update({ archived: true, archivedAt: now, read: true })
    ));
    console.log(`🔔 Archived ${snap.size} connection_request notification(s) for ${connectionId}`);
  } catch (error) {
    console.error('⚠️ Failed to archive connection_request notifications:', error.message);
  }
};

const acceptConnection = async (req, res) => {
  try {
    const callerId = req.user.firebaseDocId || req.user.uid;
    const connectionId = req.params.id;

    // Get connection document
    const connectionDoc = await db.collection(COLLECTIONS.CONNECTIONS).doc(connectionId).get();
    
    if (!connectionDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Connection not found'
      });
    }

    const connection = connectionDoc.data();

    // Set only by sendConnectionRequest after verifying the target's invite
    // token: the requester's tap accepts on the target's behalf, and the
    // target is the accepting user for everything below.
    const forInviter = req.acceptForInviter === true && isSameUser(connection.userId, callerId);
    const userId = forInviter ? connection.connectedUserId : callerId;

    console.log(`🔍 Accept connection check:`, {
      connectionId: connectionId,
      userId: userId,
      connectedUserId: connection.connectedUserId,
      requestingUserId: connection.userId,
      normalizedCurrentUser: normalizeUserId(userId),
      normalizedConnectedUser: normalizeUserId(connection.connectedUserId)
    });

    // Check if user is the target of this connection request
    // Use the helper function to handle ID format differences
    if (!isSameUser(connection.connectedUserId, userId)) {
      console.log(`❌ User not authorized to accept connection:`, {
        expectedUserId: connection.connectedUserId,
        actualUserId: userId,
        normalized: {
          expected: normalizeUserId(connection.connectedUserId),
          actual: normalizeUserId(userId)
        }
      });
      return res.status(403).json({
        success: false,
        message: 'Not authorized to accept this connection'
      });
    }

    if (connection.status !== 'pending') {
      return res.status(400).json({
        success: false,
        message: 'Connection is not pending'
      });
    }

    // Update connection status
    const now = new Date().toISOString();
    await connectionDoc.ref.update({
      status: 'accepted',
      acceptedAt: now,
      updatedAt: now
    });

    // Get updated document
    const updatedDoc = await connectionDoc.ref.get();
    const updatedConnection = serializeDoc(updatedDoc);

    // Populate connected user data
    const userDoc = await db.collection(COLLECTIONS.USERS).doc(connection.userId).get();
    if (userDoc.exists) {
      updatedConnection.connectedUser = projectPublicUser(serializeDoc(userDoc)); // no email (security audit 2026-10-01)
    }

    // Piggy bank: FavCoins for the new connection — BOTH users earn (one
    // ledger row each; the pair-half of the key is order-independent so a
    // future request/accept cycle for the same pair can never pay again).
    // The ACCEPTING user's credit is awaited and rides the response so the
    // app can play the deposit animation; the requester's is fire-and-forget.
    const piggyBankService = require('../services/piggyBankService');
    const piggyBank = await piggyBankService.credit({
      userId,
      eventType: 'connection_accepted',
      sourceRef: { otherUserId: connection.userId, connectionId }
    });
    piggyBankService.credit({
      userId: connection.userId,
      eventType: 'connection_accepted',
      sourceRef: { otherUserId: userId, connectionId }
    }).catch(() => {});

    res.status(200).json({
      success: true,
      data: updatedConnection,
      piggyBank
    });

    // Funnel: first accepted connection, stamped on both sides (fire-and-forget)
    {
      const { stampFunnelMilestone } = require('../services/funnelService');
      stampFunnelMilestone(connection.userId, 'firstConnectionAt');
      stampFunnelMilestone(connection.connectedUserId, 'firstConnectionAt');
    }

    // The bell notification for this request is now history — stop offering
    // Accept/Decline (fire-and-forget)
    archiveConnectionRequestNotifications(connectionId);

    // Auto-follow: When connection is accepted, both users automatically follow each other.
    // Idempotent — the requester usually already follows (connect implies
    // follow), and repeat increments would drift the counts.
    try {
      console.log('🔄 Auto-follow on connection accept - Making users follow each other');

      await ensureFollows(userId, connection.userId);
      await ensureFollows(connection.userId, userId);

      // Update connections arrays for both users
      const batch = db.batch();
      batch.update(db.collection(COLLECTIONS.USERS).doc(userId), {
        connections: FieldValue.arrayUnion(connection.userId)
      });
      batch.update(db.collection(COLLECTIONS.USERS).doc(connection.userId), {
        connections: FieldValue.arrayUnion(userId)
      });
      await batch.commit();
      console.log('✅ Auto-follow successful - Both users now follow each other');
      console.log('✅ Connections arrays updated for both users');
      
      // Send SSE notifications for the follows
      sseService.notifyUser(userId, 'following_added', {
        targetUserId: connection.userId
      });
      
      sseService.notifyUser(connection.userId, 'following_added', {
        targetUserId: userId
      });
      
    } catch (followError) {
      console.error('❌ Error in auto-follow during connection accept:', followError);
      // Don't fail the connection accept if auto-follow fails
    }

    // Send notification to the requester that their connection was accepted
    try {
      const acceptingUserDoc = await db.collection(COLLECTIONS.USERS).doc(userId).get();
      const acceptingUserName = acceptingUserDoc.exists ? acceptingUserDoc.data().displayName : 'Someone';

      // In-app notification doc + SSE + push in one place. (The old bare
      // sendToUser meant the Notifications screen never listed acceptances,
      // and a failed push erased the event entirely.)
      await notificationService.notifyConnectionAccepted(userId, connection.userId, connectionId);

      // Send real-time SSE notification
      sseService.notifyUser(connection.userId, 'connection_accepted', {
        connectionId: connectionId,
        acceptedBy: {
          id: userId,
          displayName: acceptingUserName
        }
      });
      
      // Send email notification
      const requesterDoc = await db.collection(COLLECTIONS.USERS).doc(connection.userId).get();
      if (requesterDoc.exists && requesterDoc.data().email) {
        const emailService = require('../services/emailService');
        await emailService.sendConnectionAcceptedEmail(
          requesterDoc.data().email,
          acceptingUserName,
          userId
        );
      }
    } catch (notifError) {
      console.error('Error sending acceptance notification:', notifError);
      // Don't fail the request if notification fails
    }

  } catch (error) {
    sendServiceError(res, error, { log: 'Error accepting connection', fallbackMessage: 'Server error' });
  }
};

// @desc    Decline connection request
// @route   DELETE /api/connections/:id/decline
// @access  Private
const declineConnection = async (req, res) => {
  try {
    const userId = req.user.firebaseDocId || req.user.uid;
    const connectionId = req.params.id;

    // Get connection document
    const connectionDoc = await db.collection(COLLECTIONS.CONNECTIONS).doc(connectionId).get();
    
    if (!connectionDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Connection not found'
      });
    }

    const connection = connectionDoc.data();

    // Check if user is authorized to decline (either party can decline)
    // Use the helper function to handle ID format differences
    if (!isSameUser(connection.userId, userId) && !isSameUser(connection.connectedUserId, userId)) {
      console.log(`❌ User not authorized to decline connection:`, {
        connectionUserId: connection.userId,
        connectedUserId: connection.connectedUserId,
        currentUserId: userId,
        normalized: {
          connectionUser: normalizeUserId(connection.userId),
          connectedUser: normalizeUserId(connection.connectedUserId),
          currentUser: normalizeUserId(userId)
        }
      });
      return res.status(403).json({
        success: false,
        message: 'Not authorized to decline this connection'
      });
    }

    // An accepted connection is a disconnect, not a declined request: the
    // full teardown (arrays, Inner Circle lists, follows both ways). The
    // people list's Disconnect calls this route.
    if (connection.status === 'accepted') {
      return removeConnection(req, res);
    }

    // Delete the connection request
    await connectionDoc.ref.delete();

    res.status(200).json({
      success: true,
      message: 'Connection request declined'
    });

    // Send SSE notification to the other party
    const otherUserId = isSameUser(connection.userId, userId) ? connection.connectedUserId : connection.userId;
    sseService.notifyUser(otherUserId, 'connection_declined', {
      connectionId: connectionId,
      declinedBy: userId
    });

    // Declined requests are history too — retire the Accept/Decline row
    archiveConnectionRequestNotifications(connectionId);

  } catch (error) {
    sendServiceError(res, error, { log: 'Error declining connection', fallbackMessage: 'Server error' });
  }
};

// @desc    Block connection
// @route   POST /api/connections/:id/block
// @access  Private
const blockConnection = async (req, res) => {
  try {
    const userId = req.user.firebaseDocId || req.user.uid;
    const connectionId = req.params.id;

    // Get connection document
    const connectionDoc = await db.collection(COLLECTIONS.CONNECTIONS).doc(connectionId).get();
    
    if (!connectionDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Connection not found'
      });
    }

    const connection = connectionDoc.data();

    // Check if user is part of this connection
    // Use the helper function to handle ID format differences
    if (!isSameUser(connection.userId, userId) && !isSameUser(connection.connectedUserId, userId)) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to block this connection'
      });
    }

    // Update connection status to blocked
    const now = new Date().toISOString();
    await connectionDoc.ref.update({
      status: 'blocked',
      updatedAt: now
    });

    // TODO: Revoke all shared circles between these users
    // This would be implemented as part of the circle sharing functionality

    res.status(200).json({
      success: true,
      message: 'Connection blocked successfully'
    });

  } catch (error) {
    sendServiceError(res, error, { log: 'Error blocking connection', fallbackMessage: 'Server error' });
  }
};

// @desc    Get shared circles with a connection
// @route   GET /api/connections/:id/shared-circles
// @access  Private
const getSharedCirclesWithConnection = async (req, res) => {
  try {
    const userId = req.user.firebaseDocId || req.user.uid;
    const connectionId = req.params.id;

    // Get connection to verify it exists and get the other user's ID
    const connectionDoc = await db.collection(COLLECTIONS.CONNECTIONS).doc(connectionId).get();
    
    if (!connectionDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Connection not found'
      });
    }

    const connection = connectionDoc.data();
    
    // Verify user is part of this connection
    // Use the helper function to handle ID format differences
    if (!isSameUser(connection.userId, userId) && !isSameUser(connection.connectedUserId, userId)) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to view this connection'
      });
    }

    // Get the other user's ID
    const otherUserId = isSameUser(connection.userId, userId) ? connection.connectedUserId : connection.userId;

    // Find circle shares between these users
    const sharesQuery = await db.collection(COLLECTIONS.CIRCLE_SHARES)
      .where('sharedBy', '==', userId)
      .where('sharedWith', '==', otherUserId)
      .where('shareType', '==', 'registered_user')
      .get();

    // Get the circles that are shared
    const circleIds = sharesQuery.docs.map(doc => doc.data().circleId);
    
    if (circleIds.length === 0) {
      return res.status(200).json({
        success: true,
        data: []
      });
    }

    // Fetch circle details
    const circlePromises = circleIds.map(id => 
      db.collection(COLLECTIONS.CIRCLES).doc(id).get()
    );
    
    const circleDocs = await Promise.all(circlePromises);
    const circles = circleDocs
      .filter(doc => doc.exists)
      .map(doc => serializeDoc(doc));

    res.status(200).json({
      success: true,
      data: circles
    });

  } catch (error) {
    sendServiceError(res, error, { log: 'Error fetching shared circles with connection', fallbackMessage: 'Server error' });
  }
};

// @desc    Remove/delete a connection
// @route   DELETE /api/connections/:id
// @access  Private
const removeConnection = async (req, res) => {
  try {
    const userId = req.user.firebaseDocId || req.user.uid;
    const connectionId = req.params.id;

    // Get connection document
    const connectionDoc = await db.collection(COLLECTIONS.CONNECTIONS).doc(connectionId).get();
    
    if (!connectionDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Connection not found'
      });
    }

    const connection = connectionDoc.data();

    // Check if user is part of this connection
    // Use the helper function to handle ID format differences
    if (!isSameUser(connection.userId, userId) && !isSameUser(connection.connectedUserId, userId)) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to remove this connection'
      });
    }

    // Remove from connections arrays and delete the connection
    try {
      const batch = db.batch();
      
      // Remove from both users' connections arrays
      const user1Ref = db.collection(COLLECTIONS.USERS).doc(connection.userId);
      batch.update(user1Ref, {
        connections: FieldValue.arrayRemove(connection.connectedUserId),
        updatedAt: new Date().toISOString()
      });
      
      const user2Ref = db.collection(COLLECTIONS.USERS).doc(connection.connectedUserId);
      batch.update(user2Ref, {
        connections: FieldValue.arrayRemove(connection.userId),
        updatedAt: new Date().toISOString()
      });
      
      // Delete the connection document, and any second doc for the same pair
      // (a few old pairs have one each way) so the person doesn't stay connected
      const [sameWay, otherWay] = await Promise.all([
        db.collection(COLLECTIONS.CONNECTIONS).where('userId', '==', connection.userId).where('connectedUserId', '==', connection.connectedUserId).get(),
        db.collection(COLLECTIONS.CONNECTIONS).where('userId', '==', connection.connectedUserId).where('connectedUserId', '==', connection.userId).get()
      ]);
      const pairRefs = new Map([[connectionDoc.id, connectionDoc.ref]]);
      [...sameWay.docs, ...otherWay.docs].forEach((doc) => pairRefs.set(doc.id, doc.ref));
      pairRefs.forEach((ref) => batch.delete(ref));
      
      await batch.commit();

      // Only connections may sit on an Inner Circle list, so tidy both lists.
      // The read gate already intersects grantors with the viewer's current
      // connections, so access is gone either way — this keeps the owner's
      // list screen honest rather than showing someone who no longer counts.
      await revokeMutualGrants(connection.userId, connection.connectedUserId);
      // Disconnect stops YOUR follow of them; theirs of you stays — unless
      // your profile is private, where they'd have to ask again (Wes, 2026-11-02)
      const otherId = isSameUser(connection.userId, userId) ? connection.connectedUserId : connection.userId;
      const { removeFollow } = require('../services/followLinks');
      await removeFollow(userId, otherId)
        .catch((e) => console.error('⚠️ Unfollow on disconnect failed:', e.message));
      if (require('../services/profilePrivacy').isPrivateProfile(userId)) {
        await removeFollow(otherId, userId)
          .catch((e) => console.error('⚠️ Private-profile unfollow on disconnect failed:', e.message));
      }
      console.log('✅ Connection removed and user arrays updated');
    } catch (updateError) {
      console.error('❌ Error updating arrays during connection removal:', updateError);
      // Try to at least delete the connection document
      await connectionDoc.ref.delete();
    }

    res.status(200).json({
      success: true,
      message: 'Connection removed successfully'
    });

  } catch (error) {
    sendServiceError(res, error, { log: 'Error removing connection', fallbackMessage: 'Server error' });
  }
};

// @desc    Get connections sorted by weighted score
// @route   GET /api/connections/active
// @access  Private
const getActiveConnections = async (req, res) => {
  try {
    const userId = req.user.firebaseDocId || req.user.uid;
    const { limit, offset } = clampPagination(req.query, { defaultLimit: 10, maxLimit: 100 });
    
    // Get all accepted connections
    const connectionsQuery1 = db.collection(COLLECTIONS.CONNECTIONS)
      .where('userId', '==', userId)
      .where('status', '==', 'accepted');
      
    const connectionsQuery2 = db.collection(COLLECTIONS.CONNECTIONS)
      .where('connectedUserId', '==', userId)
      .where('status', '==', 'accepted');

    const [snapshot1, snapshot2] = await Promise.all([
      connectionsQuery1.get(),
      connectionsQuery2.get()
    ]);

    // Combine and deduplicate
    const allConnections = [...snapshot1.docs, ...snapshot2.docs];
    const uniqueConnections = allConnections.filter((doc, index, self) => 
      index === self.findIndex(d => d.id === doc.id)
    );

    // Everything the scores need, read ONCE for all connections: the other
    // people's docs (one batched read), their circles (chunked owner-in, place
    // ids only) and the viewer's direct conversations. These used to be read
    // per connection — the conversations query N times over.
    const otherIdOf = (connection) =>
      normalizeUserId(connection.userId === userId ? connection.connectedUserId : connection.userId);
    const connections = uniqueConnections.map(doc => serializeDoc(doc));
    const otherIds = [...new Set(connections.map(otherIdOf).filter(Boolean))];
    const { getDocsById } = require('../utils/batchGet');
    const { queryInChunks } = require('../utils/firestoreChunks');
    const [userDocs, circleDocs, conversationSnapshot] = await Promise.all([
      getDocsById(COLLECTIONS.USERS, otherIds),
      queryInChunks(otherIds, chunk => db.collection(COLLECTIONS.CIRCLES)
        .where('owner', 'in', chunk).select('owner', 'places').get()),
      db.collection(COLLECTIONS.CONVERSATIONS)
        .where('type', '==', 'direct')
        .where('participants', 'array-contains', userId)
        .get()
    ]);
    const placesByOwner = new Map();
    for (const circleDoc of circleDocs) {
      const { owner, places } = circleDoc.data();
      placesByOwner.set(owner, (placesByOwner.get(owner) || 0) + (places || []).length);
    }
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

    const connectionsWithScores = connections.map((connection) => {
      try {
        const otherUserId = otherIdOf(connection);
        const userDoc = userDocs.get(otherUserId);
        if (!userDoc) return connection;
        // Public card only — no email (security audit 2026-10-01; see
        // services/publicUserProjection.js for what iOS reads).
        connection.connectedUser = projectPublicUser(serializeDoc(userDoc));

        const recentActivity = connection.recentActivity || [];
        const unviewedActivityCount = recentActivity.filter(activity => !(activity.viewedBy || []).includes(userId)).length;

        // The direct conversation with this person, if any
        let lastMessageAt = null;
        let lastMessageSenderId = null;
        let hasRecentMessage = false;
        const conversation = conversationSnapshot.docs.find(doc => (doc.data().participants || []).includes(otherUserId));
        if (conversation) {
          const convData = conversation.data();
          if (convData.lastMessageTime) {
            lastMessageAt = convData.lastMessageTime;
            lastMessageSenderId = convData.lastMessageSenderId || null;
            hasRecentMessage = new Date(convData.lastMessageTime) > sevenDaysAgo;
          }
        }

        connection.totalPlaces = placesByOwner.get(otherUserId) || 0;
        connection.hasRecentPlace = unviewedActivityCount > 0;
        connection.hasNewActivity = unviewedActivityCount > 0;
        connection.viewCount = connection.viewCount || 0;
        connection.lastMessageAt = lastMessageAt;
        connection.lastMessageSenderId = lastMessageSenderId;
        connection.hasRecentMessage = hasRecentMessage;
        // Total activity tracking for highly active users
        connection.totalActivityCount = recentActivity.length;
        connection.unviewedActivityCount = unviewedActivityCount;

        const scoreData = scoringService.calculateConnectionScore(connection, userId);
        connection.connectionScore = scoreData.score;
        connection.scoreComponents = scoreData.components;
        connection.scoreLastCalculated = scoreData.calculatedAt;
      } catch (error) {
        console.error(`Error processing connection ${connection.id}:`, error);
      }
      return connection;
    });

    // Filter valid connections and sort by score
    const validConnections = connectionsWithScores
      .filter(conn => conn.connectedUser && conn.connectionScore !== undefined)
      .sort((a, b) => b.connectionScore - a.connectionScore);

    // Apply pagination with offset
    const finalConnections = validConnections.slice(offset, offset + limit);
    
    // Returning connections sorted by score
    
    res.status(200).json({
      success: true,
      connections: finalConnections,
      pagination: {
        offset: offset,
        limit: limit,
        total: validConnections.length,
        hasMore: offset + limit < validConnections.length
      }
    });
  } catch (error) {
    sendServiceError(res, error, { log: 'Error fetching active connections', fallbackMessage: 'Server error' });
  }
};

// @desc    Clear activity notification for a connection
// @route   POST /api/connections/:id/clear-activity
// @access  Private
const clearConnectionActivity = async (req, res) => {
  try {
    const userId = req.user.firebaseDocId || req.user.uid;
    const { id: connectionId } = req.params;
    
    // Get the connection to find the connected user
    const connectionDoc = await db.collection(COLLECTIONS.CONNECTIONS).doc(connectionId).get();
    
    if (!connectionDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Connection not found'
      });
    }
    
    const connection = connectionDoc.data();
    const connectedUserId = isSameUser(connection.userId, userId) ? connection.connectedUserId : connection.userId;
    
    await activityService.clearActivityNotification(userId, connectedUserId);
    
    res.status(200).json({
      success: true,
      message: 'Activity notification cleared'
    });
  } catch (error) {
    sendServiceError(res, error, { log: 'Error clearing activity notification', fallbackMessage: 'Server error' });
  }
};

// @desc    Track connection view
// @route   POST /api/connections/:id/track-view
// @access  Private
const trackConnectionView = async (req, res) => {
  try {
    const userId = req.user.firebaseDocId || req.user.uid;
    const { id: connectionId } = req.params;
    
    // Get the connection to find the connected user
    const connectionDoc = await db.collection(COLLECTIONS.CONNECTIONS).doc(connectionId).get();
    
    if (!connectionDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Connection not found'
      });
    }
    
    const connection = connectionDoc.data();
    const connectedUserId = isSameUser(connection.userId, userId) ? connection.connectedUserId : connection.userId;
    
    await activityService.trackConnectionView(userId, connectedUserId);
    
    res.status(200).json({
      success: true,
      message: 'View tracked'
    });
  } catch (error) {
    sendServiceError(res, error, { log: 'Error tracking connection view', fallbackMessage: 'Server error' });
  }
};

// @desc    Get active connections and followed users combined
// @route   GET /api/connections/active-relationships
// @access  Private
const getActiveRelationships = async (req, res) => {
  try {
    const userId = req.user.firebaseDocId || req.user.uid;
    const { limit, offset } = clampPagination(req.query, { defaultLimit: 10, maxLimit: 100 });
    
    console.log(`🔍 Getting active relationships (connections + following) for user ${userId} with limit ${limit}, offset ${offset}`);
    
    // Get all accepted connections (same as before)
    const connectionsQuery1 = db.collection(COLLECTIONS.CONNECTIONS)
      .where('userId', '==', userId)
      .where('status', '==', 'accepted');
      
    const connectionsQuery2 = db.collection(COLLECTIONS.CONNECTIONS)
      .where('connectedUserId', '==', userId)
      .where('status', '==', 'accepted');

    // Get users this person is following (read alongside the connection queries)
    console.log(`🔍 Looking up user document for: ${userId}`);
    const [userDoc, snapshot1, snapshot2] = await Promise.all([
      db.collection(COLLECTIONS.USERS).doc(userId).get(),
      connectionsQuery1.get(),
      connectionsQuery2.get()
    ]);
    
    if (!userDoc.exists) {
      console.log(`⚠️ User document not found for: ${userId}`);
    }
    
    const userData = userDoc.exists ? userDoc.data() : null;
    const followingIds = userData?.following || [];
    
    console.log(`📊 User ${userId} is following ${followingIds.length} users`);
    if (followingIds.length > 0) {
      console.log(`📊 Following IDs: ${followingIds.join(', ')}`);
    }

    // Process connections
    const connectionDocs = [...snapshot1.docs, ...snapshot2.docs];
    const connectionMap = new Map();
    
    for (const doc of connectionDocs) {
      const data = doc.data();
      const otherUserId = data.userId === userId ? data.connectedUserId : data.userId;
      
      if (!connectionMap.has(otherUserId)) {
        // Dates go out as ISO strings: a raw Timestamp in one row (acceptedAt,
        // connectedUserUpdatedAt) made the iOS app drop the whole people row.
        connectionMap.set(otherUserId, {
          id: doc.id,
          ...serializeDates(data),
          relationshipType: 'connection'
        });
      }
    }

    // Now get followed users that are NOT connections
    const followedOnlyIds = followingIds.filter(id => !connectionMap.has(id));
    console.log(`📊 ${followedOnlyIds.length} followed users are not connections`);

    // Fetch user data for all relationships
    const allUserIds = [...Array.from(connectionMap.keys()), ...followedOnlyIds];
    
    if (allUserIds.length === 0) {
      return res.status(200).json({
        success: true,
        relationships: [],
        total: 0
      });
    }

    // Get user data for all relationships in one batched read, and everyone's
    // row stats (latest activity + place count) in parallel with it. One
    // scale for connections and followed users alike (peopleRowScore): what
    // they did lately decides the order, never how many places they own.
    const [userDocs, placeStats] = await Promise.all([
      db.getAll(...allUserIds.map(id => db.collection(COLLECTIONS.USERS).doc(id))),
      peopleRowStats(db, allUserIds)
    ]);
    const userDataMap = new Map();
    
    userDocs.forEach(doc => {
      if (doc.exists) {
        userDataMap.set(doc.id, {
          id: doc.id,
          ...serializeDates(doc.data())
        });
      }
    });

    // Build relationships array with both connections and followed users
    const relationships = [];
    
    // Add connections
    for (const [otherUserId, connectionData] of connectionMap) {
      const userData = userDataMap.get(otherUserId);
      if (userData) {
        const stats = placeStats.get(otherUserId) || { lastActivityAt: null, hasRecentPlace: false, totalPlaces: 0 };
        // What THEY did lately, plus the one mutual signal (messages).
        const hasUnviewedActivity = (connectionData.recentActivity || []).some((a) =>
          a && (a.actorId || (a.viewedBy && a.viewedBy[0])) !== userId && !(a.viewedBy || []).includes(userId));
        const scoreData = scorePerson({
          lastActivityAt: stats.lastActivityAt, lastMessageAt: connectionData.lastMessageAt,
          totalPlaces: stats.totalPlaces, hasUnviewedActivity
        });

        relationships.push({
          ...connectionData,
          // The public card only — this row went out with the whole user document
          // (email, device tokens, last known location) to every connection.
          connectedUser: projectPublicUser(userData),
          relationshipType: 'connection',
          connectionScore: scoreData.score,
          scoreComponents: scoreData.components,
          hasRecentPlace: stats.hasRecentPlace,
          lastActivityAt: stats.lastActivityAt ? stats.lastActivityAt.toISOString() : null,
          lastMessageAt: connectionData.lastMessageAt || null,
          totalPlaces: stats.totalPlaces
        });
      }
    }

    // Add followed-only users
    for (const followedId of followedOnlyIds) {
      const userData = userDataMap.get(followedId);
      if (userData) {
        const stats = placeStats.get(followedId) || { lastActivityAt: null, hasRecentPlace: false, totalPlaces: 0 };
        const scoreData = scorePerson({ lastActivityAt: stats.lastActivityAt, totalPlaces: stats.totalPlaces });

        relationships.push({
          id: `follow_${followedId}`, // Synthetic ID for followed relationships
          userId: userId,
          connectedUserId: followedId,
          // The public card only — this row went out with the whole user document
          // (email, device tokens, last known location) to every connection.
          connectedUser: projectPublicUser(userData),
          relationshipType: 'following',
          status: 'following', // Not a connection status, but indicates following
          connectionScore: scoreData.score,
          scoreComponents: scoreData.components,
          hasRecentPlace: stats.hasRecentPlace,
          lastActivityAt: stats.lastActivityAt ? stats.lastActivityAt.toISOString() : null,
          totalPlaces: stats.totalPlaces,
          createdAt: userData.createdAt || new Date()
        });
      }
    }

    // Highest score first, then a stable tie-break (name, id) so paging
    // never depends on Firestore document order.
    relationships.sort(compareRelationships);

    // Apply pagination
    const paginatedRelationships = relationships.slice(offset, offset + limit);
    
    console.log(`✅ Returning ${paginatedRelationships.length} active relationships (${relationships.length} total)`);
    console.log(`   - Connections: ${relationships.filter(r => r.relationshipType === 'connection').length}`);
    console.log(`   - Following: ${relationships.filter(r => r.relationshipType === 'following').length}`);

    res.status(200).json({
      success: true,
      relationships: paginatedRelationships,
      total: relationships.length
    });

  } catch (error) {
    sendServiceError(res, error, { log: 'Error getting active relationships', fallbackMessage: 'Server error' });
  }
};

// @desc    Update connection notification preferences
// @route   PUT /api/connections/:connectionId/notifications
// @access  Private
const updateConnectionNotificationPreferences = async (req, res) => {
  try {
    const userId = req.user.firebaseDocId || req.user.uid;
    const { connectionId } = req.params;
    const { activityNotificationsEnabled } = req.body;
    
    console.log(`🔔 updateConnectionNotificationPreferences - userId: ${userId}, connectionId: ${connectionId}, enabled: ${activityNotificationsEnabled}`);

    // Validate input
    if (typeof activityNotificationsEnabled !== 'boolean') {
      return res.status(400).json({
        success: false,
        message: 'activityNotificationsEnabled must be a boolean value'
      });
    }

    // Get the connection document
    const connectionDoc = await db.collection(COLLECTIONS.CONNECTIONS).doc(connectionId).get();
    
    if (!connectionDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Connection not found'
      });
    }

    const connection = connectionDoc.data();
    
    // Verify user is part of this connection
    if (!isSameUser(connection.userId, userId) && !isSameUser(connection.connectedUserId, userId)) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to update this connection'
      });
    }

    // Record it as THIS member's choice about the other one. The shared
    // boolean used to send the other member pushes about the caller too.
    const member = isSameUser(connection.userId, userId) ? connection.userId : connection.connectedUserId;
    await db.collection(COLLECTIONS.CONNECTIONS).doc(connectionId).update({
      activityNotifyUserIds: activityNotificationsEnabled ? FieldValue.arrayUnion(member) : FieldValue.arrayRemove(member),
      updatedAt: new Date().toISOString()
    });

    console.log(`✅ Connection notification preference updated - Connection: ${connectionId}, Enabled: ${activityNotificationsEnabled}`);

    res.status(200).json({
      success: true,
      message: 'Notification preferences updated successfully',
      data: {
        connectionId: connectionId,
        activityNotificationsEnabled: activityNotificationsEnabled
      }
    });

  } catch (error) {
    sendServiceError(res, error, { log: 'Error updating connection notification preferences', fallbackMessage: 'Server error' });
  }
};

module.exports = {
  getConnections,
  getConnectionById,
  sendConnectionRequest,
  getInviteToken,
  acceptConnection,
  declineConnection,
  blockConnection,
  getSharedCirclesWithConnection,
  removeConnection,
  getActiveConnections,
  getActiveRelationships,
  clearConnectionActivity,
  trackConnectionView,
  updateConnectionNotificationPreferences
};