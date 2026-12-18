// controllers/venues/venueOwnerController.js
// Owner dashboard: requireVenueOwner middleware, my venues, dashboard, audience, cover photo, venue info/settings, register code
// Split out of rewardController.js (handlers unchanged).
const { getFirestore } = require('../../config/firebase');
const { getAcceptedConnectionSnapshots } = require('../../utils/networkAccess');
const { COLLECTIONS } = require('../../models/FirestoreModels');
const { validateEarnRate, validateBonusPoints, STICKER_COLLECTIONS } = require('../../models/StickerModels');
const venueDetails = require('../../services/venueDetailsService');
const rewardService = require('../../services/rewardService');
const emailService = require('../../services/emailService');
const { GLOBAL_COLLECTIONS } = require('../../models/GlobalPlace');
const { isOwnerPremiumUser, isOwnerPremiumForVenue, isOwnerPremiumById } = require('../../services/ownerSubscriptionService');
const { isWidgetLoyaltyWindow } = require('../../services/storeWidgetWindow');
const { normalizeUserId, isSameUser } = require('../../services/idService');
const db = getFirestore();
const { isVenueTeamMember, venueGlobalPlaceId, ownerVenueInfo } = require('../../services/venueHelpers.js');
const { ServiceError, sendServiceError } = require('../../utils/serviceError');
const printAssetService = require('../../services/printAssetService');
const appClipExperiences = require('../../services/appClipExperienceService');
const { canViewCircle } = require('../../services/visibility');
const { alertAudience } = require('../../services/placeAlerts');
const { makeViewerContext } = require('../../services/viewerContext');
const { getInnerCircleGrantorLists } = require('../../utils/networkAccess');
const placePhotos = require('../../services/placePhotoService');
const { venueActivityFeed } = require('../../services/scanAttempts');
const venueInsights = require('../../services/venueInsights');
const { showsInPeopleList, HIDDEN_ACCOUNT_FIELDS } = require('../../services/hiddenAccounts');
const { isHouseAccount, houseAccountId } = require('../../services/houseAccount');
const { getDocsById } = require('../../utils/batchGet');

// ---------- Venue owner endpoints (self-service offer/earn-rate management) ----------

// Route middleware: loads req.venue and allows the venue's owner or any
// super-user through.
exports.requireVenueOwner = async (req, res, next) => {
  try {
    const venueDoc = await db.collection(STICKER_COLLECTIONS.STICKER_VENUES)
      .doc(req.params.venueId).get();
    if (!venueDoc.exists) {
      return res.status(404).json({ success: false, error: 'Venue not found' });
    }
    const venue = { venueId: venueDoc.id, ...venueDoc.data() };
    if (!isVenueTeamMember(venue, req.user.uid) && req.user.isSuperUser !== true) {
      return res.status(403).json({ success: false, error: 'You do not manage this venue' });
    }
    req.venue = venue;
    // Some team actions (managing the managers) stay with the billing owner
    req.isPrimaryVenueOwner = !!venue.ownerUserId && isSameUser(venue.ownerUserId, req.user.uid);
    next();
  } catch (error) {
    console.error('❌ Venue owner check failed:', error);
    res.status(500).json({ success: false, error: 'Failed to verify venue access' });
  }
};

// @desc    Venues the current user owns. Lazily claims venues that were
//          enrolled with this user's email before they had an account.
// @route   GET /api/rewards/my-venues
// @access  Private
exports.getMyVenues = async (req, res) => {
  try {
    const uid = req.user.uid;
    const venuesRef = db.collection(STICKER_COLLECTIONS.STICKER_VENUES);

    const snapshot = await venuesRef.where('ownerUserId', '==', uid).get();
    let venues = snapshot.docs.map((doc) => ({ venueId: doc.id, ...doc.data() }));

    // Venues this user manages for someone else ride along with the ones
    // they own (same list, same tools; billing stays with the owner)
    const managedSnap = await venuesRef
      .where('managerUserIds', 'array-contains', uid).get();
    managedSnap.docs.forEach((doc) => {
      if (!venues.some((v) => v.venueId === doc.id)) {
        venues.push({ venueId: doc.id, ...doc.data() });
      }
    });

    // Only an email the person proved they own claims a store by its owner
    // email: an instant sign-up (emailUnverified) could otherwise take over
    // an enrolled store and connect its own payout account (security review
    // 2026-12-08). Once they confirm the code, the claim goes through.
    const provenEmail = require('../../services/provenEmail').confirmedEmailOf(req.user);
    if (venues.length === 0 && provenEmail) {
      const emailHit = await venuesRef
        .where('ownerEmail', '==', provenEmail).get();
      const claimable = emailHit.docs.filter((doc) => !doc.data().ownerUserId);
      // Open hole the watchdog watches: the email that claims the store was
      // typed at sign-up, never proved (services/emailProof)
      if (claimable.length > 0 && !require('../../services/emailProof').isEmailProven(req.user)) {
        require('../../services/securityWatch').note('store_claim_unproven_email', {
          req, email: provenEmail, detail: { stores: claimable.map((doc) => `${doc.data().name || doc.data().venueName || ''} (${doc.id})`).join(', '), accountMade: req.user.createdAt }
        });
      }
      await Promise.all(claimable.map((doc) => doc.ref.update({
        ownerUserId: uid,
        updatedAt: new Date().toISOString()
      })));
      venues = claimable.map((doc) => ({ venueId: doc.id, ...doc.data(), ownerUserId: uid }));
    }

    // Follower counts ride along so venue list rows can show them; the
    // subscription only covers one venue, so premium is stamped per venue.
    const venueInfos = venues.map(ownerVenueInfo);
    await Promise.all(venueInfos.map(async (info, i) => {
      const venue = venues[i];
      info.isPrimaryOwner = !!venue.ownerUserId && isSameUser(venue.ownerUserId, uid);
      // A manager's tools unlock on the BILLING owner's subscription — the
      // store is subscribed, not the person tapping
      info.ownerPremium = info.isPrimaryOwner || !venue.ownerUserId
        ? isOwnerPremiumForVenue(req.user, venue.venueId, venue)
        : await isOwnerPremiumById(venue.ownerUserId, venue.venueId, venue);
    }));
    // Orders waiting to be accepted: the profile's store icon shows the total
    const orders = require('../../services/orders/orderService');
    await Promise.all(venueInfos.map(async (info, i) => {
      info.orderingEnabled = !!(venues[i].ordering && venues[i].ordering.enabled === true);
      info.newOrders = await orders.newCount(venues[i]);
      info.pendingReceipts = await require('../../services/receiptClaims').pendingCount(venues[i]);
    }));
    await Promise.all(venueInfos.map(async (info, i) => {
      const globalPlaceId = await venueGlobalPlaceId(venues[i]);
      if (!globalPlaceId) return;
      const globalDoc = await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES)
        .doc(globalPlaceId).get();
      info.stats = {
        ...info.stats,
        followers: (globalDoc.exists && globalDoc.data().followersCount) || 0
      };
    }));

    res.json({
      success: true,
      data: {
        venues: venueInfos,
        count: venues.length,
        // Legacy account-level flag (older builds gate on this; the server
        // enforces per venue regardless)
        ownerPremium: isOwnerPremiumUser(req.user)
      }
    });
  } catch (error) {
    console.error('❌ Failed to load owned venues:', error);
    res.status(500).json({ success: false, error: 'Failed to load your venues' });
  }
};

// @desc    Per-venue stats dashboard. Headline counts are visible to every
//          claimed owner (they're the upsell); detail requires the business
//          subscription.
// @route   GET /api/rewards/venues/:venueId/dashboard
// @access  Venue owner (or super user)
exports.getVenueDashboard = async (req, res) => {
  try {
    const venue = req.venue;
    const premiumActive = isOwnerPremiumForVenue(req.user, venue.venueId, venue);
    const globalPlaceId = await venueGlobalPlaceId(venue);

    // Followers live on the canonical globalPlaces record
    let followersCount = 0;
    // Followers who turned on the store's bell: who a new post will alert
    let alertFollowersCount = 0;
    if (globalPlaceId) {
      const globalDoc = await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES)
        .doc(globalPlaceId).get();
      followersCount = (globalDoc.exists && globalDoc.data().followersCount) || 0;
      alertFollowersCount = globalDoc.exists ? alertAudience(globalDoc.data()).length : 0;
    }

    // Organic saves = thin save docs referencing the venue, distinct by saver.
    // Projection query keeps this cheap; equality-only, so no composite index.
    let saveDocs = [];
    if (globalPlaceId) {
      const savesSnapshot = await db.collection(COLLECTIONS.PLACES)
        .where('globalPlaceId', '==', globalPlaceId)
        .where('deletedAt', '==', null)
        .select('addedBy', 'createdAt')
        .get();
      saveDocs = savesSnapshot.docs.map((doc) => doc.data());
    }
    // FavCircles' own account is not a customer (services/houseAccount.js)
    const houseId = await houseAccountId(db);
    saveDocs = saveDocs.filter((d) => !houseId || d.addedBy !== houseId);
    const distinctSavers = new Set(saveDocs.map((d) => d.addedBy).filter(Boolean));

    const stats = venue.stats || {};
    const headline = {
      saves: distinctSavers.size,
      followers: followersCount,
      alertFollowers: alertFollowersCount,
      visits: stats.visits || 0,
      scans: stats.scans || 0,
      signups: stats.signups || 0,
      redemptions: stats.redemptions || 0,
      codeRedemptions: stats.codeRedemptions || 0,
      // App Clip funnel (scan → in-clip signup → full-app install)
      clipScans: stats.clipScans || 0,
      clipSignups: stats.clipSignups || 0,
      clipInstalls: stats.clipInstalls || 0
    };

    let detail = null;
    if (premiumActive) {
      // Last 6 months of the venue's counter history, newest first
      const monthly = {};
      const now = new Date();
      for (let i = 0; i < 6; i++) {
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
        const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
        monthly[key] = (venue.statsMonthly || {})[key] || {};
      }

      const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
      const newSavesThisMonth = saveDocs.filter(
        (d) => d.createdAt && d.createdAt >= monthStart
      ).length;

      detail = { monthly, newSavesThisMonth };
    }

    res.json({
      success: true,
      data: {
        venueId: venue.venueId,
        venueName: venue.venueName,
        premium: { active: premiumActive },
        headline,
        detail
      }
    });
  } catch (error) {
    console.error('❌ Failed to load venue dashboard:', error);
    res.status(500).json({ success: false, error: 'Failed to load venue dashboard' });
  }
};

// @desc    Insights (Wes, 2026-11-09): customers new vs returning, repeat rate,
//          regulars and lapsed, busiest hours and days, which offers were
//          redeemed, the FavCircles score beside the Google rating, and the
//          comments still waiting for a reply from the team. Cached an hour
//          on the venue (services/venueInsights).
// @route   GET /api/rewards/venues/:venueId/insights?range=30d|90d|12m
// @access  Venue team + Business
exports.getVenueInsights = async (req, res) => {
  try {
    const data = await venueInsights.getInsights(req.venue, req.query.range);
    res.json({ success: true, data });
  } catch (error) {
    sendServiceError(res, error, { log: '❌ Failed to load venue insights', fallbackMessage: 'Failed to load insights' });
  }
};

// Batch-load user docs in getAll-sized chunks and project the public card
// fields. Never leaks email; these lists render inside the owner dashboard.
// `viewerId` drops test and App Review accounts (a people list, not the
// ledger, which keeps every row's person).
const loadUserCards = async (userIds, { viewerId } = {}) => {
  const cards = new Map();
  const ids = [...new Set(userIds)].filter(Boolean);
  for (let i = 0; i < ids.length; i += 100) {
    const refs = ids.slice(i, i + 100).map((id) => db.collection(COLLECTIONS.USERS).doc(id));
    const docs = await db.getAll(...refs);
    docs.forEach((doc) => {
      if (!doc.exists) return;
      const u = doc.data();
      if (viewerId && !showsInPeopleList(doc.id, u, viewerId)) return;
      cards.set(doc.id, {
        id: doc.id,
        displayName: u.displayName || 'FavCircles user',
        username: u.username || null,
        profilePicture: u.profilePicture || null
      });
    });
  }
  return cards;
};

// @desc    Who follows this venue's place. Following a store is a directed
//          act toward the business, so the full list is visible to the owner.
// @route   GET /api/rewards/venues/:venueId/followers
// @access  Venue owner + business tier
exports.getVenueFollowers = async (req, res) => {
  try {
    const venue = req.venue;
    const globalPlaceId = await venueGlobalPlaceId(venue);
    let followerIds = [];
    if (globalPlaceId) {
      const gpDoc = await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(globalPlaceId).get();
      followerIds = (gpDoc.exists && gpDoc.data().followers) || [];
    }
    // Test and App Review accounts are neither listed nor counted (2026-12-08)
    const cards = await loadUserCards(followerIds, { viewerId: req.user.uid });
    const followers = followerIds.map((id) => cards.get(id)).filter(Boolean);
    res.json({
      success: true,
      data: {
        count: followers.length,
        followers
      }
    });
  } catch (error) {
    console.error('❌ Failed to load venue followers:', error);
    res.status(500).json({ success: false, error: 'Failed to load venue followers' });
  }
};

// @desc    Who saved this venue's place. The COUNT includes everyone; the
//          identity list includes only savers whose save would already be
//          visible to the owner browsing as a regular user — public circles,
//          shared-with, or myNetwork circles of a connection — and never a
//          save marked place-private. Saving is the user organizing their own
//          places, not a message to the store, so private stays private.
// @route   GET /api/rewards/venues/:venueId/savers
// @access  Venue owner + business tier
exports.getVenueSavers = async (req, res) => {
  try {
    const venue = req.venue;
    const ownerId = req.user.uid;
    const globalPlaceId = await venueGlobalPlaceId(venue);
    if (!globalPlaceId) {
      return res.json({ success: true, data: { totalCount: 0, count: 0, savers: [] } });
    }

    const snapshot = await db.collection(COLLECTIONS.PLACES)
      .where('globalPlaceId', '==', globalPlaceId)
      .where('deletedAt', '==', null)
      .select('addedBy', 'circleId', 'privacy', 'sharedWith', 'audienceListId', 'createdAt')
      .get();

    // Group saves by saver: circles their copies live in, earliest save date,
    // and whether ANY copy escapes place-private
    const bySaver = new Map();
    snapshot.docs.forEach((doc) => {
      const data = doc.data();
      const saverId = normalizeUserId(data.addedBy);
      if (!saverId) return;
      const entry = bySaver.get(saverId) || { circleIds: new Set(), saves: [], savedAt: null, hasNonPrivate: false };
      if (data.circleId) entry.circleIds.add(data.circleId);
      entry.saves.push(data);
      if (data.privacy !== 'private') entry.hasNonPrivate = true;
      if (data.createdAt && (!entry.savedAt || data.createdAt < entry.savedAt)) entry.savedAt = data.createdAt;
      bySaver.set(saverId, entry);
    });

    // Test and App Review accounts are neither listed nor counted (2026-12-08)
    const saverDocs = await getDocsById(COLLECTIONS.USERS, [...bySaver.keys()], { fields: HIDDEN_ACCOUNT_FIELDS });
    for (const saverId of [...bySaver.keys()]) {
      const doc = saverDocs.get(saverId);
      // nor is FavCircles' own account: an owner's savers are customers only
      if (!showsInPeopleList(saverId, doc ? doc.data() : undefined, ownerId) || isHouseAccount(doc && doc.data())) bySaver.delete(saverId);
    }

    const totalCount = bySaver.size;
    if (totalCount === 0) {
      return res.json({ success: true, data: { totalCount: 0, count: 0, savers: [] } });
    }

    // Circle visibility from the OWNER's viewpoint (same rules as the
    // consumer savers list in placeSocialController.getPlaceSavers)
    const circleIds = [...new Set([...bySaver.values()].flatMap((e) => [...e.circleIds]))];
    const circlesById = new Map();
    for (let i = 0; i < circleIds.length; i += 100) {
      const refs = circleIds.slice(i, i + 100).map((id) => db.collection(COLLECTIONS.CIRCLES).doc(id));
      const docs = await db.getAll(...refs);
      docs.forEach((doc) => { if (doc.exists) circlesById.set(doc.id, doc.data()); });
    }

    const [outgoing, incomingAccepted] = await getAcceptedConnectionSnapshots(ownerId, { first: 'userId' });
    const connectedIds = new Set();
    outgoing.forEach((doc) => connectedIds.add(normalizeUserId(doc.data().connectedUserId)));
    incomingAccepted.forEach((doc) => connectedIds.add(normalizeUserId(doc.data().userId)));

    const ownerViewerCtx = makeViewerContext({
      viewerId: ownerId,
      connections: connectedIds,
      following: await require('../../services/viewerContext').followingOf(ownerId),
      innerCircleLists: await getInnerCircleGrantorLists(ownerId)
    });
    // Per save, the place's privacy first (services/visibility canSeePlace):
    // a public save shows its saver even from a private circle (Wes,
    // 2026-11-03); a private one never does
    const { canSeePlace } = require('../../services/visibility');
    const visible = [...bySaver.entries()].filter(([, entry]) =>
      entry.saves.some((save) => canSeePlace(save, circlesById.get(save.circleId), ownerId, ownerViewerCtx)));

    const cards = await loadUserCards(visible.map(([id]) => id));
    const savers = visible
      .map(([id, entry]) => {
        const card = cards.get(id);
        return card ? { ...card, savedAt: entry.savedAt } : null;
      })
      .filter(Boolean)
      .sort((a, b) => (b.savedAt || '').localeCompare(a.savedAt || ''));

    res.json({
      success: true,
      data: { totalCount, count: savers.length, savers }
    });
  } catch (error) {
    console.error('❌ Failed to load venue savers:', error);
    res.status(500).json({ success: false, error: 'Failed to load venue savers' });
  }
};

// @desc    The venue's loyalty ledger: scans, sign-ups, saves, redemptions —
//          each with who and when. Scanning the store's QR is a physical
//          interaction with the business (a digital punch card), so the owner
//          sees their own ledger. Client renders histograms from timestamps.
// @route   GET /api/rewards/venues/:venueId/activity?limit=&before=
// @access  Venue owner + business tier
exports.getVenueActivity = async (req, res) => {
  try {
    const venue = req.venue;
    const limit = Math.min(parseInt(req.query.limit, 10) || 200, 500);

    // Reward events plus scans that earned nothing (services/scanAttempts)
    const rows = await venueActivityFeed(venue.venueId, STICKER_COLLECTIONS.REWARD_EVENTS, {
      limit, before: req.query.before || null
    });

    const cards = await loadUserCards(rows.map((e) => e.userId));
    const events = rows.map((e) => {
      return {
        id: e.id,
        type: e.type,
        points: e.points || 0,
        createdAt: e.createdAt,
        offerTitle: e.offerTitle || null,
        // Register scans: 'near' | 'far' | 'off' | 'unknown' (services/scanLocation)
        location: e.location || null,
        user: cards.get(e.userId) || null
      };
    });

    res.json({
      success: true,
      data: {
        events,
        nextBefore: events.length === limit ? events[events.length - 1].createdAt : null
      }
    });
  } catch (error) {
    console.error('❌ Failed to load venue activity:', error);
    res.status(500).json({ success: false, error: 'Failed to load venue activity' });
  }
};

// @desc    Set (or clear) the venue's cover photo. The URL must be one of the
//          canonical place's existing photos — the owner curates, they don't
//          bypass the media pipeline. Stored on the globalPlaces doc so every
//          surface (place page carousel, offers list) can honor it.
// @route   PUT /api/rewards/venues/:venueId/cover-photo   body: { url|null }
// @access  Venue owner (or super user)
exports.setVenueCoverPhoto = async (req, res) => {
  try {
    const venue = req.venue;
    const url = req.body.url === null || req.body.url === undefined
      ? null : String(req.body.url);
    const globalPlaceId = await venueGlobalPlaceId(venue);
    if (!globalPlaceId) {
      return res.status(400).json({ success: false, error: 'This venue has no linked place record' });
    }
    const gpRef = db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(globalPlaceId);
    if (!url) {
      // "No cover": the place's first photo leads, as for any place
      const gpDoc = await gpRef.get();
      // update, not set+merge: a stale link must not mint a stub venue record
      if (!gpDoc.exists) return res.status(400).json({ success: false, error: 'This venue has no linked place record' });
      const cover = placePhotos.coverUrl(gpDoc.data().photos || []);
      await gpRef.update({ coverPhotoUrl: cover, updatedAt: new Date().toISOString() });
      appClipExperiences.syncVenueQuiet(venue);   // the card carries the cover
      return res.json({ success: true, data: { coverPhotoUrl: cover } });
    }
    // The cover IS the first photo (one library, one order): move it there
    const gpDoc = await gpRef.get();
    const photos = (gpDoc.exists && gpDoc.data().photos) || [];
    const photo = photos.find((p) => placePhotos.urlOf(p) === url && placePhotos.canSee(p, null));
    if (!photo || !photo.id) {
      return res.status(400).json({ success: false, error: 'Cover photo must be one of the place\'s photos' });
    }
    const result = await placePhotos.setCover(globalPlaceId, photo.id, { canManage: true });
    appClipExperiences.syncVenueQuiet(venue);
    res.json({ success: true, data: { coverPhotoUrl: result.coverPhotoUrl } });
  } catch (error) {
    console.error('❌ Failed to set venue cover photo:', error);
    res.status(500).json({ success: false, error: 'Failed to set cover photo' });
  }
};

// @desc    Email the caller the ChatGPT/Claude connector setup guide. Any
//          user who owns at least one venue qualifies (the setup happens on
//          their computer in the assistant's settings, so a durable email
//          beats in-app text).
// @route   POST /api/rewards/email-ai-setup
// @access  Private (venue owners)
exports.emailAiSetup = async (req, res) => {
  try {
    const uid = req.user.uid;
    const venuesRef = db.collection(STICKER_COLLECTIONS.STICKER_VENUES);
    const owned = await venuesRef.where('ownerUserId', '==', uid).limit(1).get();
    const managed = owned.empty
      ? await venuesRef.where('managerUserIds', 'array-contains', uid).limit(1).get()
      : owned;
    if (owned.empty && managed.empty && req.user.isSuperUser !== true) {
      return res.status(403).json({ success: false, error: 'Only store owners can request the AI setup guide' });
    }

    const userDoc = await db.collection(COLLECTIONS.USERS).doc(uid).get();
    const user = userDoc.exists ? userDoc.data() : {};
    const toEmail = user.email || req.user.email;
    if (!toEmail) {
      return res.status(400).json({ success: false, error: 'No email address on your account' });
    }

    await emailService.sendAiSetupEmail(toEmail, user.displayName || null);
    res.json({ success: true, data: { emailedTo: toEmail } });
  } catch (error) {
    console.error('❌ Failed to send AI setup email:', error);
    res.status(500).json({ success: false, error: 'Failed to send the setup email' });
  }
};

// @desc    Owner edit of the venue's canonical place record (name,
//          description, category, phone, website) — no personal save doc
//          needed, unlike PUT /api/places/:id. Writes the globalPlaces doc
//          once and fans cache fields to every saver's copy. Built for the
//          MCP store-owner tools; address deliberately excluded (address
//          changes need the geocode-confirmed flow).
// @route   PATCH /api/rewards/venues/:venueId/place
// @access  Venue owner (or super user)
exports.updateVenuePlace = async (req, res) => {
  try {
    const venue = req.venue;
    const globalPlaceId = await venueGlobalPlaceId(venue);
    if (!globalPlaceId) {
      return res.status(400).json({ success: false, error: 'This venue has no linked place record' });
    }
    const { name, description, category, phone, website, openingHours } = req.body;
    const fields = {};
    if (typeof name === 'string' && name.trim()) fields.name = name;
    if (typeof description === 'string') fields.description = description;
    if (typeof category === 'string' && category) fields.category = category;
    if (typeof phone === 'string') fields.phone = phone;
    if (typeof website === 'string') fields.website = website;
    if (openingHours !== undefined) fields.openingHours = openingHours;
    if (Object.keys(fields).length === 0) {
      return res.status(400).json({ success: false, error: 'Nothing to update — provide name, description, category, phone, website, or openingHours' });
    }
    // The one details path: writes the place record, every save's cache and
    // the store's placeName (services/venueDetailsService)
    const details = await venueDetails.updateVenueDetails({ globalPlaceId, user: req.user, fields });
    res.json({
      success: true,
      data: {
        globalPlaceId,
        name: details.name,
        description: details.description,
        category: details.category,
        phone: details.phone,
        website: details.website,
        openingHours: details.openingHours
      }
    });
  } catch (error) {
    if (error && error.status && error.code) {
      return res.status(error.status).json({ success: false, error: error.message });
    }
    console.error('❌ Failed to update venue place:', error);
    res.status(500).json({ success: false, error: 'Failed to update store details' });
  }
};

// @desc    Update the venue's business contact info (free owner tier —
//          unlike updateVenueSettings, no business subscription required)
// @route   PATCH /api/rewards/venues/:venueId/info
// @access  Venue owner (or super user)
exports.updateVenueInfo = async (req, res) => {
  try {
    const { contactName, contactEmail } = req.body;
    const errors = [];
    if (contactName !== undefined && typeof contactName !== 'string') {
      errors.push('contactName must be a string');
    }
    if (contactEmail !== undefined) {
      if (typeof contactEmail !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail.trim())) {
        errors.push('contactEmail must be a valid email address');
      }
    }
    if (contactName === undefined && contactEmail === undefined) {
      errors.push('Nothing to update');
    }
    if (errors.length > 0) {
      return res.status(400).json({ success: false, error: errors.join('. ') });
    }

    const update = { updatedAt: new Date().toISOString() };
    if (contactName !== undefined) update.contactName = String(contactName).trim() || null;
    if (contactEmail !== undefined) {
      update.contactEmail = contactEmail.trim().toLowerCase();
      // ownerEmail mirrors contactEmail (used for lazy claim-by-email) —
      // but only when the billing owner (or an admin) edits it: a manager
      // shouldn't be able to repoint the ownership-claim email
      if (req.isPrimaryVenueOwner === true || req.user.isSuperUser === true) {
        update.ownerEmail = update.contactEmail;
      }
    }

    await db.collection(STICKER_COLLECTIONS.STICKER_VENUES)
      .doc(req.venue.venueId)
      .update(update);

    appClipExperiences.syncVenueQuiet({ ...req.venue, ...update });   // the card carries the name
    res.json({ success: true, data: { venue: ownerVenueInfo({ ...req.venue, ...update }) } });
  } catch (error) {
    console.error('❌ Failed to update venue info:', error);
    res.status(500).json({ success: false, error: 'Failed to update venue info' });
  }
};

// @desc    Adjust the store's points: per purchase (earnRate) and for saving
//          the store after a register scan (savePoints). The owner controls
//          every amount (Wes, 2026-10-30).
// @route   PATCH /api/rewards/venues/:venueId   body: { earnRate?, savePoints? }
// @access  Venue owner (or super user)
exports.updateVenueSettings = async (req, res) => {
  try {
    const { earnRate, savePoints } = req.body || {};
    const errors = [];
    const update = { updatedAt: new Date().toISOString() };
    if (earnRate !== undefined) { errors.push(...validateEarnRate(earnRate)); update.earnRate = earnRate; }
    if (savePoints !== undefined) { errors.push(...validateBonusPoints(savePoints, 'savePoints')); update.savePoints = savePoints; }
    if (earnRate === undefined && savePoints === undefined) errors.push('Nothing to change');
    if (errors.length > 0) {
      return res.status(400).json({ success: false, error: errors.join('. ') });
    }

    await db.collection(STICKER_COLLECTIONS.STICKER_VENUES)
      .doc(req.venue.venueId)
      .update(update);
    const next = { ...req.venue, ...update };
    if (earnRate !== undefined) appClipExperiences.syncVenueQuiet(next, { kinds: ['register'] });   // the card quotes the points

    res.json({ success: true, data: {
      venueId: req.venue.venueId,
      earnRate: rewardService.effectiveEarnRate(next),
      savePoints: rewardService.effectiveSavePoints(next)
    } });
  } catch (error) {
    console.error('❌ Failed to update venue settings:', error);
    res.status(500).json({ success: false, error: 'Failed to update venue settings' });
  }
};

// @desc    Rotate the register QR code (invalidates the old one immediately),
//          optionally binding a new earn rate to the fresh code
// @route   POST /api/rewards/venues/:venueId/register-code
// @access  Venue owner (or super user)
exports.rotateRegisterCode = async (req, res) => {
  try {
    const { earnRate } = req.body || {};
    if (earnRate !== undefined) {
      const errors = validateEarnRate(earnRate);
      if (errors.length > 0) {
        return res.status(400).json({ success: false, error: errors.join('. ') });
      }
    }

    const registerCode = await rewardService.rotateRegisterCode(req.venue, earnRate);
    appClipExperiences.syncVenueQuiet({ ...req.venue, registerCode }, { kinds: ['register'] });

    res.json({
      success: true,
      data: {
        venueId: req.venue.venueId,
        registerCode,
        registerCardUrl: rewardService.stickerUrl(registerCode),
        earnRate: earnRate !== undefined
          ? earnRate
          : rewardService.effectiveEarnRate(req.venue)
      }
    });
  } catch (error) {
    console.error('❌ Register code rotation failed:', error);
    res.status(500).json({ success: false, error: 'Failed to rotate register code' });
  }
};

// @desc    A print-ready PDF of one of the store's QR codes. kind=window
//          (scan-to-save, free tier) or register (earn points, Business tier);
//          format=sign (letter), tent (letter folded in half), smallTent
//          (4 x 5.5 in cut-out), card (4 x 6 in), stickers (24 on an Avery
//          22805 sheet; qr ignored); qr=small|medium|large puts
//          the code at 1 / 3 / 4 in so it never has to fill the whole page.
// @route   GET /api/rewards/venues/:venueId/print?kind=&format=&qr=
// @access  Private (owner or manager)
exports.getPrintAsset = async (req, res) => {
  try {
    const venue = req.venue;
    const options = printAssetService.printOptions(req.query);
    // A store widget's free 90 days include the register card (loyalty setup)
    if (options.kind === 'register' && req.user.isSuperUser !== true && !isWidgetLoyaltyWindow(venue)) {
      const premium = (!venue.ownerUserId || isSameUser(venue.ownerUserId, req.user.uid))
        ? isOwnerPremiumForVenue(req.user, venue.venueId, venue)
        : await isOwnerPremiumById(venue.ownerUserId, venue.venueId, venue);
      if (!premium) throw new ServiceError(403, 'BUSINESS_REQUIRED', 'Register prints come with FavCircles Business');
    }
    const pdf = await printAssetService.renderPDF(venue, options);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${printAssetService.fileName(venue, options)}"`);
    res.send(pdf);
  } catch (error) {
    sendServiceError(res, error, { log: 'Print asset', fallbackCode: 'PRINT_FAILED', fallbackMessage: 'Could not build the print' });
  }
};
