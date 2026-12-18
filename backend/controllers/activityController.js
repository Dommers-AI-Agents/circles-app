// backend/controllers/activityController.js
const { admin, getFirestore } = require('../config/firebase');
const { clampPagination } = require('../utils/pagination');
const { projectPublicUser } = require('../services/publicUserProjection');
const { COLLECTIONS, serializeDoc, serializeQuerySnapshot } = require('../models/FirestoreModels');
const { filterActivitiesForViewer, activityPrivacyFromUserDocs } = require('../services/activityPrivacy');
const { makeViewerContext } = require('../services/viewerContext');
const { getInnerCircleGrantorLists } = require('../utils/networkAccess');
const { fetchUsersById } = require('../services/userLookup');
const { withCurrentCircle, withCurrentReactors } = require('../services/activityFeedOverlay');
const { fillVenues } = require('../services/activityVenueFill');
const { withStockPhoto } = require('../services/workoutStockPhoto');
const feedMutes = require('../services/feed/feedMutes');
const visitChains = require('../services/feed/visitChains');
const { judgeCheckIns } = require('../services/feed/visitChainLookup');
const { normalizeUserId } = require('../services/idService');
const feedCursor = require('../services/feed/feedCursor');
const db = getFirestore();

/** Whether the smart order (one card per person per place, nudged order) is on server-wide */
const smartOrderOn = () => process.env.ACTIVITY_FEED_SMART_ORDER !== 'false';



/** Existing docs for these ids, read by reference in chunks of 100. */
async function getAllInChunks(ids, collection) {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  const out = [];
  for (let i = 0; i < unique.length; i += 100) {
    const refs = unique.slice(i, i + 100).map(id => db.collection(collection).doc(id));
    const docs = await db.getAll(...refs);
    docs.forEach(doc => { if (doc && doc.exists) out.push(doc); });
  }
  return out;
}


// @desc    Get network activities for the current user
// @route   GET /api/network/activities
// @access  Private
exports.getNetworkActivities = async (req, res, next) => {
  try {
    const userId = req.user.uid;
    const { since } = req.query;
    const { limit, offset } = clampPagination(req.query, { defaultLimit: 20, maxLimit: 100 });
    // The new app asks for `order=smart` (or `order=recent` when its phone
    // toggle is off) and pages by `cursor`, never by offset: once a person's
    // visits fold into one card, raw-row offsets no longer line up with
    // what's on screen. Builds that don't send `order` get today's feed.
    const cursorMode = req.query.order === 'smart' || req.query.order === 'recent';
    const smart = cursorMode && req.query.order === 'smart' && smartOrderOn();
    const cursor = cursorMode ? feedCursor.parse(req.query.cursor ? String(req.query.cursor) : null) : null;
    
    // Fetching network activities for user
    
    // Get user's connections AND followed users
    const [connections1, connections2, currentUserDoc, innerCircleLists] = await Promise.all([
      db.collection(COLLECTIONS.CONNECTIONS)
        .where('userId', '==', userId)
        .where('status', '==', 'accepted')
        .get(),
      db.collection(COLLECTIONS.CONNECTIONS)
        .where('connectedUserId', '==', userId)
        .where('status', '==', 'accepted')
        .get(),
      db.collection(COLLECTIONS.USERS).doc(userId).get(),
      // Whose Inner Circle list this viewer is on — one array-contains query.
      getInnerCircleGrantorLists(userId)
    ]);
    
    // Extract connected user IDs. Keep connections and follows in SEPARATE sets
    // too — moment-privacy gating needs to tell "connected to" from "follows".
    const connectedUserIds = new Set();
    const connectionSet = new Set();
    const followingSet = new Set();

    connections1.docs.forEach(doc => {
      const data = doc.data();
      connectedUserIds.add(data.connectedUserId);
      connectionSet.add(data.connectedUserId);
    });

    connections2.docs.forEach(doc => {
      const data = doc.data();
      connectedUserIds.add(data.userId);
      connectionSet.add(data.userId);
    });

    // Add followed users to the activity feed (LinkedIn-style)
    if (currentUserDoc.exists) {
      const userData = currentUserDoc.data();
      const following = userData.following || [];
      following.forEach(followedUserId => {
        connectedUserIds.add(followedUserId);
        followingSet.add(followedUserId);
      });
      // Followed places surface their announcements/offers here — their
      // activities are keyed by the synthetic actor id 'place_<globalPlaceId>'
      const followedPlaces = userData.followedPlaces || [];
      followedPlaces.forEach(globalPlaceId => {
        connectedUserIds.add(`place_${globalPlaceId}`);
      });
    }

    // Only people you follow or are connected to (Wes, 2026-11-02): the
    // strangers once mixed into small networks are gone.

    // Blocked users (either direction) contribute nothing to this feed
    if (currentUserDoc.exists) {
      const { excludedUserIds } = require('../services/moderationService');
      for (const blockedId of excludedUserIds(currentUserDoc.data())) {
        connectedUserIds.delete(blockedId);
        connectionSet.delete(blockedId);
        followingSet.delete(blockedId);
        innerCircleLists.delete(blockedId);
      }
    }

    // One bundle of relationships, handed to every gate below.
    const viewerCtx = makeViewerContext({
      viewerId: userId,
      connections: connectionSet,
      following: followingSet,
      innerCircleLists
    });

    // Add the current user to see their own activities too
    connectedUserIds.add(userId);
    
    // Found connections for activity feed
    // Activity feed includes connections and followed users
    
    if (connectedUserIds.size === 1) { // Only self
      // No connections found, returning empty activities
      return res.status(200).json({
        success: true,
        activities: [],
        count: 0,
        hasMore: false,
        ...(cursorMode ? { nextCursor: null, order: smart ? 'smart' : 'recent' } : {})
      });
    }
    
    // Convert Set to Array for Firebase query
    const userIds = Array.from(connectedUserIds);
    
    console.log(`🔍 Fetching activities for ${userIds.length} users (connections + following + self)`);
    
    // Only ever need the newest (offset + limit) activities. Cap every query
    // with .limit(fetchCap) so a user following hundreds of actors doesn't
    // pull the entire activities collection just to render one page.
    const startIndex = offset;
    const limitCount = limit;
    // Privacy filtering happens after the fetch, so pull a wider window than
    // one page and cut to size after the gates — otherwise a viewer whose
    // network narrowed its activity would see short pages and a false end.
    const windowCount = limitCount * 3;
    // Cursor mode reads a window below the cursor; folded visits and muted
    // rows leave it, so it reads wider than the old path
    const fetchCap = cursorMode ? limitCount * 4 : startIndex + windowCount;
    const sinceDate = since ? new Date(since) : null;

    const buildActivityQuery = (actorBatch) => {
      let q = db.collection(COLLECTIONS.ACTIVITIES)
        .where('actorId', 'in', actorBatch)
        .orderBy('timestamp', 'desc');
      if (sinceDate) q = q.where('timestamp', '>=', sinceDate);
      const bound = feedCursor.upperBound(cursor);
      if (bound && bound.inclusive) {
        q = q.where('timestamp', '<=', new admin.firestore.Timestamp(bound.seconds, bound.nanos));
      } else if (bound) {
        q = q.where('timestamp', '<', bound.date);
      }
      return q.limit(fetchCap);
    };

    // Cursor mode keeps each row's stored time to the nanosecond (the
    // serialized one is whole seconds) for an exact next-page cursor
    const rowKeys = new Map();
    let anyQueryFull = false;
    const readSnapshot = (snapshot) => {
      if (cursorMode) {
        if (snapshot.size >= fetchCap) anyQueryFull = true;
        snapshot.docs.forEach((doc) => {
          const t = feedCursor.timeKey(doc.get('timestamp'));
          if (t) rowKeys.set(doc.id, { ...t, id: doc.id });
        });
      }
      return serializeQuerySnapshot(snapshot);
    };

    // Handle Firestore IN query limitation (max 30 values per query)
    let allActivities = [];
    if (userIds.length <= 30) {
      const activitiesSnapshot = await buildActivityQuery(userIds).get();
      allActivities = readSnapshot(activitiesSnapshot);
    } else {
      const userBatches = [];
      for (let i = 0; i < userIds.length; i += 30) {
        userBatches.push(userIds.slice(i, i + 30));
      }
      const batchResults = await Promise.all(
        userBatches.map(batch => buildActivityQuery(batch).get().then(readSnapshot))
      );
      allActivities = batchResults
        .flat()
        .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    }

    // Apply limit and offset after merging (for batched queries). Cursor
    // mode keeps the whole window (merged batches can hold more than one
    // query's cap: cut to the cap, so the window is a true newest-first run).
    const keyOf = (row) => rowKeys.get(String(row._id || row.id)) || { ...feedCursor.timeKey(row.timestamp), id: String(row._id || row.id) };
    if (cursorMode) {
      // Exact feed order, and nothing at or above the cursor (the query
      // reads the cursor's instant again so a tie is never skipped)
      allActivities = allActivities
        .filter((row) => feedCursor.isAfter(keyOf(row), cursor))
        .sort((a, b) => feedCursor.compare(keyOf(a), keyOf(b)));
    }
    const activities = cursorMode
      ? allActivities.slice(0, fetchCap)
      : allActivities.slice(startIndex, startIndex + windowCount);
    // The window reached past everything stored when no query filled up
    // and the merge didn't cut anything
    const windowExhausted = !anyQueryFull && allActivities.length <= fetchCap;
    
    // Found activities
    
    // Activities collection verified
    
    // Activities fetched and ready for processing
    
    // OPTIMIZATION 1: Batch fetch all actor user details
    const actorIds = [...new Set(activities.map(a => a.actorId))];
    console.log('🚀 Batch fetching', actorIds.length, 'unique actors');
    
    // One batched read by reference (db.getAll, in chunks), like the shared
    // lookups (services/userLookup) — no 10-id `in` cap.
    const actorDocs = await getAllInChunks(actorIds.filter(id => typeof id === 'string' && id && !id.startsWith('place_')), COLLECTIONS.USERS);

    const actorsMap = new Map();
    const rawActors = new Map();
    actorDocs.forEach(doc => {
      rawActors.set(doc.id, doc.data());
      actorsMap.set(doc.id, projectPublicUser(serializeDoc(doc)));
    });
    // Each actor's "who can see my activity" grid, read off the docs we
    // already have — never off the projected card, which must not carry it.
    const settingsByActor = activityPrivacyFromUserDocs(rawActors);

    // Place actors ('place_<globalPlaceId>') aren't users — synthesize a
    // minimal actor from the canonical globalPlaces record so clients render
    // the venue's name and photo without model changes
    const placeActorIds = actorIds.filter(id => typeof id === 'string' && id.startsWith('place_'));
    if (placeActorIds.length > 0) {
      try {
        const globalIds = [...new Set(placeActorIds.map(id => id.slice('place_'.length)))];
        const placeDocs = await db.getAll(
          ...globalIds.map(id => db.collection('globalPlaces').doc(id))
        );
        placeDocs.forEach(doc => {
          if (!doc.exists) return;
          const data = doc.data();
          const firstPhoto = (data.photos || [])[0];
          const photoUrl = typeof firstPhoto === 'string'
            ? firstPhoto
            : (firstPhoto && firstPhoto.url) || null;
          actorsMap.set(`place_${doc.id}`, {
            _id: `place_${doc.id}`,
            id: `place_${doc.id}`,
            displayName: data.name || 'A place',
            profilePicture: photoUrl,
            isPlace: true
          });
        });
      } catch (placeActorError) {
        console.error('⚠️ Place actor enrichment failed:', placeActorError.message);
      }
    }
    
    // OPTIMIZATION 2: Batch fetch all referenced circles
    const circleIds = [...new Set(activities
      .map(a => a.targetType === 'circle' ? a.targetId : a.circleId)
      .filter(Boolean))];
    
    console.log('🚀 Batch fetching', circleIds.length, 'unique circles for privacy checks');
    
    // Raw docs: the privacy gate needs every field (privacy, sharedWith,
    // editors, audienceListId), and the rows are re-labelled from them below.
    const circlesMap = new Map();
    (await getAllInChunks(circleIds, COLLECTIONS.CIRCLES)).forEach(doc => {
      circlesMap.set(doc.id, doc.data());
    });
    
    // OPTIMIZATION 3: Batch fetch reactions for all activities
    const activityIds = activities.map(a => a._id || a.id).filter(Boolean);
    console.log('🚀 Batch fetching reactions for', activityIds.length, 'activities');
    
    // Both reaction passes (the caller's own reactions + full summaries) run
    // as one parallel batch instead of two sequential per-chunk loops.
    const userReactionsMap = new Map();
    const reactionSummariesMap = new Map();

    const reactionBatches = [];
    for (let i = 0; i < activityIds.length; i += 10) {
      const batch = activityIds.slice(i, i + 10);
      if (batch.length > 0) reactionBatches.push(batch);
    }

    const [userReactionResults, summaryResults] = await Promise.all([
      Promise.all(reactionBatches.map(batch =>
        db.collection(COLLECTIONS.ACTIVITY_REACTIONS)
          .where('activityId', 'in', batch)
          .where('userId', '==', userId)
          .get()
      )),
      Promise.all(reactionBatches.map(batch =>
        db.collection(COLLECTIONS.ACTIVITY_REACTIONS)
          .where('activityId', 'in', batch)
          .get()
      ))
    ]);

    userReactionResults.forEach(snapshot => {
      snapshot.docs.forEach(doc => {
        const reaction = doc.data();
        userReactionsMap.set(reaction.activityId, reaction.emoji);
      });
    });

    summaryResults.forEach(snapshot => {
      snapshot.docs.forEach(doc => {
        const reaction = doc.data();
        const activityId = reaction.activityId;

        if (!reactionSummariesMap.has(activityId)) {
          reactionSummariesMap.set(activityId, new Map());
        }

        const activityReactions = reactionSummariesMap.get(activityId);
        if (!activityReactions.has(reaction.emoji)) {
          activityReactions.set(reaction.emoji, {
            emoji: reaction.emoji,
            count: 0,
            users: []
          });
        }

        const reactionSummary = activityReactions.get(reaction.emoji);
        reactionSummary.count++;
        if (reactionSummary.users.length < 3) { // Only keep first 3 users for display
          reactionSummary.users.push({
            id: reaction.userId,
            displayName: reaction.userName,
            profilePicture: reaction.userPhoto
          });
        }
      });
    });
    
    // The reacting people as they are now (stored userName/userPhoto are
    // only a fallback for a deleted account): one batched read for the page.
    const reactorIds = new Set();
    reactionSummariesMap.forEach(byEmoji => byEmoji.forEach(summary => {
      summary.users.forEach(u => { if (u.id) reactorIds.add(u.id); });
    }));
    const reactors = await fetchUsersById(reactorIds);

    // Process activities with cached data
    const enrichedActivities = activities.map(stored => {
      // The circle's current name (and, for circle rows, its cover) over the
      // copy written with the row — kept only when the circle is gone
      const activity = withCurrentCircle(stored, circlesMap);
      const activityId = activity._id || activity.id;
      
      // Convert timestamp
      if (activity.timestamp && activity.timestamp._seconds) {
        activity.timestamp = new Date(activity.timestamp._seconds * 1000).toISOString();
      } else if (activity.timestamp && activity.timestamp.toDate) {
        activity.timestamp = activity.timestamp.toDate().toISOString();
      } else if (activity.timestamp instanceof Date) {
        activity.timestamp = activity.timestamp.toISOString();
      }
      
      // Add actor from map
      activity.actor = actorsMap.get(activity.actorId) || null;
      
      // Mark as read
      activity.isRead = activity.viewers?.includes(userId) || false;
      
      // Add user's reaction
      activity.userReaction = userReactionsMap.get(activityId) || null;
      
      // Add reaction summary (top reactions)
      const activityReactions = reactionSummariesMap.get(activityId);
      if (activityReactions && activityReactions.size > 0) {
        activity.reactionSummary = withCurrentReactors(Array.from(activityReactions.values())
          .sort((a, b) => b.count - a.count)
          .slice(0, 3), reactors); // Top 3 reaction types
      } else {
        activity.reactionSummary = [];
      }
      
      return activity;
    });
    
    // Item gates (circle, place, moment, check-in audience) and the actor's
    // own "who can see my activity" grid, in one shared filter.
    const gatedActivities = filterActivitiesForViewer({
      activities: enrichedActivities,
      viewerId: userId,
      viewerCtx,
      circlesById: circlesMap,
      settingsByActor
    });
    // What this viewer asked to see less of, from a card's "•••"
    const mutes = feedMutes.compile(await feedMutes.load(userId));
    const visibleActivities = feedMutes.withoutMuted(gatedActivities, mutes, userId);

    if (cursorMode) {
      return res.status(200).json(await cursorPage({
        rows: visibleActivities, smart, limitCount, windowExhausted, userId, viewerCtx, circlesMap, settingsByActor,
        oldestRead: activities.length > 0 ? activities[activities.length - 1] : null,
        keyOf
      }));
    }
    // A place row without a picture or a pin gets its venue's, as the venue
    // record has them now (Wes, 2026-11-19: every activity gets a full card)
    // and a shared workout from before 2026-12-04 without a gym photo gets a weight-room one
    const filteredActivities = (await fillVenues(visibleActivities.slice(0, limitCount))).map(withStockPhoto);

    // More to show if the window held more than a page after filtering, or
    // the store held more than the window.
    const hasMore = visibleActivities.length > limitCount
      || allActivities.length > startIndex + windowCount;
    
    res.status(200).json({
      success: true,
      activities: filteredActivities,
      count: filteredActivities.length,
      hasMore: hasMore
    });
    
  } catch (error) {
    console.error('Error fetching network activities:', error);
    next(error);
  }
};

/**
 * One page of the cursor feed. `rows`: the window below the cursor, gated
 * and unmuted, newest first. Smart: a person's visits to one place fold
 * into one card (its newest visit), then the page is put in feed order
 * (recent first, nudged a few hours for new places, first visits, photos).
 * The cursor is the time of the oldest card kept, so the next page starts
 * below it and nothing repeats or is skipped.
 */
async function cursorPage({ rows, smart, limitCount, windowExhausted, userId, viewerCtx, circlesMap, settingsByActor, oldestRead, keyOf }) {
  let cards = rows;
  if (smart) {
    const visible = (raw) => filterActivitiesForViewer({
      activities: raw, viewerId: userId, viewerCtx, circlesById: circlesMap, settingsByActor
    });
    const judgement = await judgeCheckIns(rows, { visible });
    cards = visitChains.applyJudgement(rows, judgement);
  }
  const kept = cards.slice(0, limitCount);
  const cutShort = cards.length > limitCount;
  const hasMore = cutShort || !windowExhausted;
  // Cut short: the next page starts below the last card kept (the rows
  // after it are read again and judged the same way). Otherwise the whole
  // window was used, hidden rows too: start below the oldest row read.
  const cursorRow = cutShort ? kept[kept.length - 1] : oldestRead;
  const cursorKey = hasMore && cursorRow ? keyOf(cursorRow) : null;
  const nextCursor = cursorKey ? feedCursor.encode(cursorKey) : null;
  const closeness = {
    closeFriends: { has: (id) => !!(viewerCtx.innerCircleGrantors && viewerCtx.innerCircleGrantors.has(normalizeUserId(id))) },
    connections: { has: (id) => !!(viewerCtx.connections && viewerCtx.connections.has(normalizeUserId(id))) }
  };
  const ordered = smart
    ? visitChains.rank(kept, closeness)
    : kept.map((row) => ({ ...row, rankAt: new Date(visitChains.timeOf(row)).toISOString() }));
  const filled = (await fillVenues(ordered)).map(withStockPhoto);
  return {
    success: true,
    activities: filled,
    count: filled.length,
    hasMore,
    nextCursor,
    // Everything at or after this time is in this page or folded into a
    // card in it: a phone may drop any card it shows from that span that
    // isn't here (deleted, muted, or folded into a newer visit)
    coversSince: cursorKey ? feedCursor.isoOf(cursorKey) : new Date(0).toISOString(),
    order: smart ? 'smart' : 'recent'
  };
}

// @desc    Mark activities as read
// @route   PUT /api/network/activities/mark-read
// @access  Private
exports.markActivitiesAsRead = async (req, res, next) => {
  try {
    const userId = req.user.uid;
    const { activityIds } = req.body;
    
    if (!activityIds || !Array.isArray(activityIds) || activityIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Please provide activity IDs to mark as read'
      });
    }
    
    const batch = db.batch();
    
    for (const activityId of activityIds) {
      const activityRef = db.collection(COLLECTIONS.ACTIVITIES).doc(activityId);
      batch.update(activityRef, {
        viewers: admin.firestore.FieldValue.arrayUnion(userId)
      });
    }
    
    await batch.commit();
    
    res.status(200).json({
      success: true,
      message: 'Activities marked as read'
    });
    
  } catch (error) {
    console.error('Error marking activities as read:', error);
    next(error);
  }
};

// @desc    Delete an activity
// @route   DELETE /api/activities/:activityId
// @access  Private
exports.deleteActivity = async (req, res, next) => {
  try {
    const userId = req.user.uid;
    const { activityId } = req.params;
    
    console.log(`🗑️ Deleting activity ${activityId} for user ${userId}`);
    
    // Get the activity to verify ownership
    const activityDoc = await db.collection(COLLECTIONS.ACTIVITIES).doc(activityId).get();
    
    if (!activityDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Activity not found'
      });
    }
    
    const activity = activityDoc.data();
    
    // Only allow the activity owner to delete it
    if (activity.actorId !== userId) {
      return res.status(403).json({
        success: false,
        message: 'You can only delete your own activities'
      });
    }
    
    // Start a batch operation to delete related data
    const batch = db.batch();
    
    // Delete the activity itself
    batch.delete(activityDoc.ref);
    
    // Delete all reactions for this activity
    const reactionsSnapshot = await db.collection(COLLECTIONS.ACTIVITY_REACTIONS)
      .where('activityId', '==', activityId)
      .get();
    
    reactionsSnapshot.docs.forEach(doc => {
      batch.delete(doc.ref);
    });
    
    // Delete all comments for this activity
    const commentsSnapshot = await db.collection(COLLECTIONS.ACTIVITY_COMMENTS)
      .where('activityId', '==', activityId)
      .get();
    
    commentsSnapshot.docs.forEach(doc => {
      batch.delete(doc.ref);
    });
    
    // Commit the batch
    await batch.commit();
    
    console.log(`✅ Successfully deleted activity ${activityId} and related data`);
    
    res.status(200).json({
      success: true,
      message: 'Activity deleted successfully'
    });
    
  } catch (error) {
    console.error('Error deleting activity:', error);
    next(error);
  }
};

// The activity writer lives in services/activity/createActivity (other
// controllers and services import it from there, never from here).
exports.createActivity = require('../services/activity/createActivity').createActivity;