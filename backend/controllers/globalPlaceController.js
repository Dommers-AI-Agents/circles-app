// backend/controllers/globalPlaceController.js
// Controller for global place management in normalized place architecture

const admin = require('firebase-admin');
const { getFirestore } = require('../config/firebase');

const {
  GLOBAL_COLLECTIONS,
  createGlobalPlace,
  createAttributedPhoto,
  createAttributedVideo,
  createPublicReview,
  createUserPlaceRelation,
  validateGlobalPlace,
  validateUserPlaceRelation,
  validatePublicReview,
  calculateDataCompleteness,
  calculateQualityScore,
  mergeGooglePlaceData,
  generatePlaceKey
} = require('../models/GlobalPlace');

const { serializeDoc, serializeQuerySnapshot } = require('../models/FirestoreModels');
const { clampPagination } = require('../utils/pagination');

const db = getFirestore();

const { resolveGlobalPlace, findCanonicalByNameAndLocation, findVenueByGooglePlaceId, ensureGlobalPlaceLink } = require('../services/globalPlaceResolver');
const { normalizePrivacy, PRIVACY } = require('../services/visibility');
const { isSameUser } = require('../services/idService');
const { fetchUsersById, withCurrentUser, nameOf, photoOf } = require('../services/userLookup');

// A photo/video's uploader as they are NOW (the stored uploadedByName is the
// name at upload time; kept for a deleted account). Rows without a stored
// name (imports) are left as they are.
const UPLOADER = { id: 'uploadedBy', name: 'uploadedByName' };
const withCurrentUploader = (media, users) =>
  (media && typeof media === 'object' && 'uploadedByName' in media ? withCurrentUser(media, users, UPLOADER) : media);
const mediaUploaderIds = (placeData) => [
  ...(Array.isArray(placeData.photos) ? placeData.photos : []),
  ...(Array.isArray(placeData.videos) ? placeData.videos : [])
].map((m) => m && m.uploadedBy);
const placePhotos = require('../services/placePhotoService');
const { sendServiceError } = require('../utils/serviceError');
const globalPlaceSearch = require('../services/globalPlaceSearch');


// Mirror an uploaded media URL into the legacy places docs so legacy readers
// (GET /places/:id, batch, older app builds) stay consistent. Never throws.
async function mirrorMediaToLegacyPlaces(legacyIds, field, mediaUrl) {
  for (const id of legacyIds) {
    try {
      await db.collection('places').doc(id).update({
        [field]: admin.firestore.FieldValue.arrayUnion(mediaUrl),
        updatedAt: new Date().toISOString()
      });
      console.log(`🔁 [GlobalPlace] Mirrored ${field} to legacy places/${id}`);
    } catch (e) {
      console.error(`⚠️ [GlobalPlace] Legacy ${field} mirror failed for places/${id}:`, e.message);
    }
  }
}

// Remove a photo URL from the legacy places docs (arrayRemove can't match object
// entries, so filter manually). Never throws.
// Scrub a deleted photo from every save doc that mirrors it.
//
// `legacyPlaceIds` alone is NOT sufficient: it only lists saves that were
// merged into the venue at creation (or resolved via the dedupe/googlePlaceId
// tiers). A save linked directly by globalPlaceId never lands there, so those
// copies kept serving a photo its owner had deleted — a delete that doesn't
// delete. Query by globalPlaceId as well, and union the two sets.
async function removePhotoFromLegacyPlaces(legacyIds, photoUrl, globalPlaceId) {
  const ids = new Set(legacyIds);
  if (globalPlaceId) {
    try {
      const linked = await db.collection('places')
        .where('globalPlaceId', '==', globalPlaceId)
        .get();
      linked.docs.forEach(doc => ids.add(doc.id));
    } catch (e) {
      console.error('⚠️ [GlobalPlace] Could not list linked saves:', e.message);
    }
  }

  for (const id of ids) {
    try {
      const doc = await db.collection('places').doc(id).get();
      if (!doc.exists) continue;
      const photos = doc.data().photos || [];
      const filtered = photos.filter(p => (typeof p === 'string' ? p : p?.url) !== photoUrl);
      if (filtered.length !== photos.length) {
        await doc.ref.update({ photos: filtered, updatedAt: new Date().toISOString() });
        console.log(`🔁 [GlobalPlace] Removed photo from places/${id}`);
      }
    } catch (e) {
      console.error(`⚠️ [GlobalPlace] Photo removal failed for places/${id}:`, e.message);
    }
  }
}

// @desc    Does this venue already exist in our canonical database? Called by
//          the app BEFORE fetching photos from Google Places, so a duplicate
//          add (another user already saved this venue) reuses the canonical
//          record's photos and googlePlaceId instead of re-querying Google.
//          Match: exact nameLower + coordinate proximity (Apple Maps supplies
//          name/coords before any Google call), with a normalized-address
//          fallback when no coordinates are sent.
// @route   GET /api/places/global/match?name=&lat=&lng=&address=
// @access  Private
exports.matchGlobalPlace = async (req, res) => {
  try {
    const { name, address } = req.query;
    const lat = parseFloat(req.query.lat);
    const lng = parseFloat(req.query.lng);
    const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);

    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, message: 'name is required' });
    }

    // Query by searchTokens (word-prefix tokens, same as global search) —
    // robust against whitespace/punctuation quirks in stored names, which an
    // exact nameLower equality is not. Candidates are then confirmed by
    // normalized-name equality + proximity in memory.
    const normalizeName = (n) => require('../utils/searchTokens').words(n).join(' ');
    const normalizedQueryName = normalizeName(name);
    const queryWords = normalizedQueryName.split(' ');
    const longestWord = queryWords.slice().sort((a, b) => b.length - a.length)[0];
    if (!longestWord) {
      return res.json({ success: true, data: { match: null } });
    }

    const snapshot = await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES)
      .where('searchTokens', 'array-contains', longestWord.slice(0, 20))
      .limit(50)
      .get();

    const geofire = require('geofire-common');
    const normalizeAddress = (a) => String(a || '').toLowerCase().trim().replace(/[^\w\s,]/g, '');
    const MAX_DISTANCE_METERS = 250;

    // With a point, the same rule the save path links by (exact name within
    // 150 m, or a similar name in the same building): an Apple name like
    // "Fresh Monkee - Southend" must find "Fresh Monkee", or the form saves
    // without the venue's Google id and mints a duplicate.
    let match = null;
    if (hasCoords) {
      const linked = await findCanonicalByNameAndLocation(name, { coordinates: [lng, lat] });
      if (linked) match = { id: linked.id, ...linked.data() };
    }
    for (const doc of match ? [] : snapshot.docs) {
      const place = { id: doc.id, ...doc.data() };
      if (place.deletedAt) continue;
      if (normalizeName(place.name) !== normalizedQueryName) continue;

      const coords = place.location?.coordinates; // GeoJSON [lng, lat]
      if (hasCoords && Array.isArray(coords) && coords.length === 2) {
        const distanceM = geofire.distanceBetween([lat, lng], [coords[1], coords[0]]) * 1000;
        if (distanceM <= MAX_DISTANCE_METERS) { match = place; break; }
      } else if (address && normalizeAddress(place.address) === normalizeAddress(address)) {
        match = place;
        break;
      }
    }

    // A place waiting for approval is only its submitter's to find
    if (match && require('../services/placeApproval').isHiddenVenue(match)
      && !require('../services/idService').isSameUser(match.submittedBy, req.user && req.user.uid)) {
      match = null;
    }
    if (!match) {
      return res.json({ success: true, data: { match: null } });
    }

    res.json({
      success: true,
      data: {
        match: {
          globalPlaceId: match.id,
          googlePlaceId: match.googlePlaceId || null,
          name: match.name,
          address: match.address || null,
          category: match.category || null,
          description: match.description || null,
          // Firebase Storage URLs — safe for the new save doc to reference.
          // Only what anyone may see: a photo the store or an admin removed
          // (or someone's private one) used to come back here, fill the
          // Add Place form, and then be refused by the library on save, so
          // the place ended up with no picture (Wes, 2026-11-24, Giddy Goat).
          photos: placePhotos.publicUrls(match.photos)
        }
      }
    });
  } catch (error) {
    sendServiceError(res, error, { log: '❌ [GlobalPlace] match lookup failed', fallbackMessage: 'Match lookup failed' });
  }
};

// @desc    Get global place by ID with all public content
// @route   GET /api/places/global/:placeId
// @access  Private
exports.getGlobalPlace = async (req, res, next) => {
  try {
    const placeId = req.params.placeId;
    console.log(`🔍 [GlobalPlace API] Starting lookup for placeId: ${placeId}`);
    
    // Resolve global place: direct id -> legacy id mapping -> dedup key -> google id
    const { globalPlaceDoc: placeDoc } = await resolveGlobalPlace(placeId);
    console.log(`📍 [GlobalPlace API] Resolution result: ${placeDoc ? `FOUND (${placeDoc.id})` : 'NOT FOUND'}`);

    if (!placeDoc || !placeDoc.exists) {
      console.log(`❌ [GlobalPlace API] Final result: NO PLACE FOUND for ${placeId}`);
      return res.status(404).json({
        success: false,
        message: 'Place not found'
      });
    }
    
    const placeData = serializeDoc(placeDoc);
    console.log(`✅ [GlobalPlace API] Successfully found place: "${placeData.name}" (ID: ${placeDoc.id})`);

    // The place's photo library as this viewer sees it: the owner's order,
    // minus removed photos and other people's private ones, one per URL
    // (placePhotoService). The cover is the first photo everyone can see.
    const viewerUid = req.user?.uid || null;
    const storedPhotos = Array.isArray(placeData.photos) ? placeData.photos : [];
    placeData.photos = placePhotos.visiblePhotos(storedPhotos, viewerUid);
    placeData.coverPhotoUrl = placePhotos.coverUrl(storedPhotos);
    // What this viewer may do with them (the app shows Manage for true)
    let photoRights = { canManage: false };
    try {
      const rights = await placePhotos.rightsFor(req.user, placeDoc.id, placeData);
      photoRights = { canManage: rights.canManage };
    } catch (e) {
      console.error('⚠️ [GlobalPlace API] photo rights lookup failed:', e.message);
    }
    console.log(`📷 [GlobalPlace API] Returning ${placeData.photos?.length || 0} photos with attribution`);
    
    // Get user's relationship to this place if they have one
    let userRelation = null;
    if (req.user?.uid) {
      const relationQuery = await db.collection(GLOBAL_COLLECTIONS.USER_PLACE_RELATIONS)
        .where('userId', '==', req.user.uid)
        .where('placeId', '==', placeId)
        .limit(1)
        .get();
      
      if (!relationQuery.empty) {
        userRelation = serializeDoc(relationQuery.docs[0]);
      }
    }
    
    // Everyone the page names — reviewers and photo/video uploaders — as
    // they are now, in one batched read
    const reviews = Array.isArray(placeData.publicReviews) ? placeData.publicReviews : [];
    const people = await fetchUsersById([...reviews.map(review => review.userId), ...mediaUploaderIds(placeData)]);
    if (Array.isArray(placeData.photos)) placeData.photos = placeData.photos.map(m => withCurrentUploader(m, people));
    if (Array.isArray(placeData.videos)) placeData.videos = placeData.videos.map(m => withCurrentUploader(m, people));

    // Populate user information for public reviews
    if (reviews.length > 0) {
      placeData.publicReviews = reviews.map(review => {
        const card = people.get(String(review.userId || ''));
        return {
          ...review,
          userName: nameOf(card) || review.userName || 'Unknown User',
          userPhoto: photoOf(card) || review.userPhoto
        };
      });
    }
    
    console.log(`🚀 [GlobalPlace API] Sending response for "${placeData.name}"`);
    if (placeData.photos && placeData.photos.length > 0) {
      console.log(`📸 [GlobalPlace API] Sample attribution: "${placeData.photos[0].uploadedByName || 'Unknown'}"`);
    }

    // Representative SAVE record: the venue doc carries no addedBy, so a
    // client landing here (offers/rewards, a venue pin, a global search hit)
    // showed "Added by a connection" with no saver info, while the same venue
    // opened from a list (a real save doc) showed "Added by Wesley · saved by
    // 2". Return the viewer's own save, else the oldest save they may see —
    // decided by the same gate GET /places/:id applies to a single save
    // (circle access, then the save's own tier) — shaped like the list
    // endpoints shape places (venue overlay + addedByUser). Best-effort —
    // never fails the request.
    let representativeSave = null;
    try {
      const savesSnap = await db.collection('places')
        .where('globalPlaceId', '==', placeDoc.id)
        .get();
      const viewerId = req.user?.uid || null;
      const { overlayVenueFields, buildAddedByUserMap } = require('../services/placeReadService');
      const { isPlaceVisibleToViewer } = require('../services/visibility');
      const { canViewCircleFor } = require('../services/circleAccess');
      const { buildViewerContext } = require('../services/viewerContext');
      const { pickRepresentativeSave } = require('../services/representativeSave');

      let viewerContext = null;
      const circleAccess = new Map(); // circleId → Promise<boolean>
      const isVisibleToViewer = async (save) => {
        if (!viewerId) return false;
        // A save outside any circle has nothing to inherit: credit it only
        // when it says Public itself (as before).
        if (!save.circleId) return normalizePrivacy(save.privacy) === PRIVACY.PUBLIC;
        // The place's own privacy wins over its circle's (Wes, 2026-11-03)
        if (!circleAccess.has(save.circleId)) {
          circleAccess.set(save.circleId, db.collection('circles').doc(save.circleId).get()
            .then(doc => (doc.exists ? serializeDoc(doc) : null)));
        }
        const circle = await circleAccess.get(save.circleId);
        if (!circle) return false;
        viewerContext = viewerContext || await buildViewerContext(viewerId);
        return require('../services/visibility').canSeePlace(save, circle, viewerId, viewerContext);
      };

      const chosen = await pickRepresentativeSave(
        savesSnap.docs.map(serializeDoc), viewerId, isVisibleToViewer);
      if (chosen) {
        representativeSave = overlayVenueFields(chosen, placeData);
        // Someone else's save: their notes stay theirs (same rule as every
        // other place read; this one sent them, 2026-11-26)
        if (representativeSave.addedBy !== viewerId) {
          delete representativeSave.privateNotes;
          delete representativeSave.notes;
        }
        const userMap = await buildAddedByUserMap([chosen]);
        representativeSave.addedByUser = userMap.get(chosen.addedBy) || null;
      }
    } catch (e) {
      console.error('⚠️ [GlobalPlace API] representativeSave lookup failed:', e.message);
    }

    res.status(200).json({
      success: true,
      data: {
        globalPlace: placeData,
        userRelation: userRelation,
        representativeSave: representativeSave,
        photoRights,
        // Shared details (name, address, hours, …): the same people who
        // manage the photos — the store's team and admins
        detailRights: { canEdit: photoRights.canManage }
      }
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Search global places
// @route   GET /api/places/global/search
// @access  Private
exports.searchGlobalPlaces = async (req, res, next) => {
  try {
    const { 
      query, 
      category, 
      lat, 
      lng, 
      radius = 50 // km
    } = req.query;
    // Capped: an unbounded ?limit / ?offset reads and bills the whole
    // collection (security audit 2026-10-01)
    const { limit, offset } = clampPagination(req.query, { defaultLimit: 20, maxLimit: 100 });
    
    // Token search + quality cut + radius cut live in services/globalPlaceSearch
    // (shared with the network search). The quality limit applies BEFORE the
    // radius filter, as it always has.
    const hasOrigin = Boolean(lat && lng);
    // Typed text, first page: the ranked search — name, nickname, what the
    // place is, then close spellings (Wes, 2026-12-19: "search anything").
    // Browsing a category or paging keeps the plain token search.
    const typed = typeof query === 'string' && query.trim().length >= 2 && (!category || category === 'all') && offset === 0;
    if (typed) {
      const ranked = await globalPlaceSearch.searchGlobalPlacesForText({
        query,
        lat: hasOrigin ? parseFloat(lat) : undefined,
        lng: hasOrigin ? parseFloat(lng) : undefined,
        radiusKm: parseFloat(radius),
        limit
      });
      const data = ranked.slice(0, limit);
      return res.status(200).json({ success: true, data, total: data.length, hasMore: false });
    }
    const places = await globalPlaceSearch.searchGlobalPlaces({
      query,
      category,
      lat: hasOrigin ? parseFloat(lat) : undefined,
      lng: hasOrigin ? parseFloat(lng) : undefined,
      radiusKm: parseFloat(radius),
      limit,
      offset
    });

    res.status(200).json({
      success: true,
      data: places,
      total: places.length,
      hasMore: places.length === limit
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Create or get global place
// @route   POST /api/places/global
// @access  Private
exports.createOrGetGlobalPlace = async (req, res, next) => {
  try {
    const placeData = req.body;
    
    // One venue per place: the live holder of the Google id, else the same
    // name nearby (the save path's rules), before anything is created
    let existingPlace = null;
    const holder = await findVenueByGooglePlaceId(placeData.googlePlaceId)
      || (placeData.name && placeData.location
        ? await findCanonicalByNameAndLocation(placeData.name, placeData.location, null, { googlePlaceId: placeData.googlePlaceId || null })
        : null);
    if (holder) existingPlace = serializeDoc(holder);
    
    if (existingPlace) {
      // Place already exists, return it
      res.status(200).json({
        success: true,
        data: existingPlace,
        created: false,
        message: 'Place already exists'
      });
    } else {
      // Create new global place
      const validationErrors = validateGlobalPlace(placeData);
      if (validationErrors.length > 0) {
        return res.status(400).json({
          success: false,
          message: 'Validation failed',
          errors: validationErrors
        });
      }
      
      const globalPlace = createGlobalPlace(placeData);
      
      // Calculate initial quality scores
      globalPlace.dataCompleteness = calculateDataCompleteness(globalPlace);
      globalPlace.qualityScore = calculateQualityScore(globalPlace);
      
      // Save to database
      const docRef = await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).add(globalPlace);
      const newPlace = await docRef.get();
      
      res.status(201).json({
        success: true,
        data: serializeDoc(newPlace),
        created: true,
        message: 'Global place created successfully'
      });
    }
  } catch (error) {
    next(error);
  }
};

// @desc    Add user-place relationship (add place to user's circle)
// @route   POST /api/places/global/:placeId/relations
// @access  Private
exports.createUserPlaceRelation = async (req, res, next) => {
  try {
    const placeId = req.params.placeId;
    const relationData = {
      ...req.body,
      userId: req.user.uid,
      placeId: placeId
    };
    
    // Validate relation data
    const validationErrors = validateUserPlaceRelation(relationData);
    if (validationErrors.length > 0) {
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: validationErrors
      });
    }
    
    // Check if relation already exists
    const existingQuery = await db.collection(GLOBAL_COLLECTIONS.USER_PLACE_RELATIONS)
      .where('userId', '==', req.user.uid)
      .where('placeId', '==', placeId)
      .where('circleId', '==', relationData.circleId)
      .limit(1)
      .get();
    
    if (!existingQuery.empty) {
      return res.status(409).json({
        success: false,
        message: 'Place already added to this circle'
      });
    }
    
    // Create the relation
    const userPlaceRelation = createUserPlaceRelation(relationData);
    
    // Save relation
    const docRef = await db.collection(GLOBAL_COLLECTIONS.USER_PLACE_RELATIONS).add(userPlaceRelation);
    const newRelation = await docRef.get();
    
    // Update global place statistics
    await updateGlobalPlaceStats(placeId);
    
    res.status(201).json({
      success: true,
      data: serializeDoc(newRelation),
      message: 'Place added to circle successfully'
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Add public review to global place
// @route   POST /api/places/global/:placeId/reviews
// @access  Private
exports.addPublicReview = async (req, res, next) => {
  try {
    const placeId = req.params.placeId;
    const reviewData = {
      ...req.body,
      userId: req.user.uid,
      userName: req.user.displayName,
      userPhoto: req.user.profilePicture
    };
    
    // Validate review data
    const validationErrors = validatePublicReview(reviewData);
    if (validationErrors.length > 0) {
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: validationErrors
      });
    }
    
    // Check if place exists
    const placeDoc = await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(placeId).get();
    if (!placeDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Place not found'
      });
    }
    
    // Create the review
    const publicReview = createPublicReview(reviewData);
    
    // Add review to place's publicReviews array
    await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(placeId).update({
      publicReviews: admin.firestore.FieldValue.arrayUnion(publicReview),
      'userContributions.totalReviews': admin.firestore.FieldValue.increment(1),
      'userContributions.contributors': admin.firestore.FieldValue.arrayUnion(req.user.uid),
      lastActivityAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });
    
    // Update quality score
    await updateGlobalPlaceStats(placeId);
    
    res.status(201).json({
      success: true,
      data: publicReview,
      message: 'Review added successfully'
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Upload media to global place
// @route   POST /api/places/global/:placeId/media
// @access  Private
exports.uploadPlaceMedia = async (req, res, next) => {
  try {
    const placeId = req.params.placeId;
    const { mediaType, mediaUrl, thumbnailUrl, title, description, source = 'user_upload' } = req.body;

    // The file must be one in OUR storage bucket (the app uploads it there
    // first through /api/upload/image). Any address used to be stored as
    // given and then shown on the venue's page to everyone (security audit
    // 2026-12-18): a tracking pixel, or someone else's content.
    // The one rule for "a file in our own bucket": utils/storageImageUrl
    const { isStorageImageUrl } = require('../utils/storageImageUrl');
    if (!isStorageImageUrl(mediaUrl)
        || (mediaType === 'video' && thumbnailUrl && !isStorageImageUrl(thumbnailUrl))) {
      return res.status(400).json({
        success: false,
        code: 'media_url_not_allowed',
        message: 'Upload the file first, then add it to the place'
      });
    }

    // Resolve the target globalPlaces doc (the app may pass a legacy place id).
    // If only the legacy place exists, auto-create its global doc so the upload
    // always has a durable home.
    const { globalPlaceDoc, legacyPlaceDoc } = await resolveGlobalPlace(placeId);
    let resolvedId;
    let resolvedData;
    if (globalPlaceDoc) {
      resolvedId = globalPlaceDoc.id;
      resolvedData = globalPlaceDoc.data();
    } else if (legacyPlaceDoc && legacyPlaceDoc.exists) {
      // The save's link, the one way every save gets one (matches an
      // existing venue first and stamps globalPlaceId back on the save)
      resolvedId = await ensureGlobalPlaceLink(legacyPlaceDoc);
      const linked = resolvedId ? await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(resolvedId).get() : null;
      resolvedData = linked && linked.exists ? linked.data() : null;
    }
    if (!resolvedId || !resolvedData) {
      return res.status(404).json({
        success: false,
        message: 'Place not found'
      });
    }
    console.log(`🆔 [UploadMedia] Resolved ${placeId} -> globalPlaces/${resolvedId}`);
    
    let attributedMedia;
    let updateField;
    let incrementField;
    
    let isPrivatePhoto = false;
    if (mediaType === 'photo') {
      // Use standard ISO timestamp for compatibility
      const uploadedAt = new Date().toISOString();
      
      attributedMedia = createAttributedPhoto({
        url: mediaUrl,
        uploadedBy: req.user.uid,
        uploadedByName: req.user.displayName,
        source: source,
        uploadedAt: uploadedAt
      });
      // Added by someone who keeps this place Private: theirs alone
      isPrivatePhoto = await placePhotos.uploaderSaveIsPrivate(resolvedId, req.user.uid);
      if (isPrivatePhoto) attributedMedia.private = true;
      updateField = 'photos';
      incrementField = 'userContributions.totalPhotos';
      
      console.log(`📸 [UploadMedia] Creating photo for place ${placeId}:`);
      console.log(`📸 [UploadMedia] - Photo ID: ${attributedMedia.id}`);
      console.log(`📸 [UploadMedia] - Photo URL: ${mediaUrl}`);
      console.log(`📸 [UploadMedia] - Uploaded by: ${req.user.displayName} (${req.user.uid})`);
      console.log(`📸 [UploadMedia] - Timestamp: ${attributedMedia.uploadedAt}`);
    } else if (mediaType === 'video') {
      attributedMedia = createAttributedVideo({
        videoUrl: mediaUrl,
        thumbnailUrl: thumbnailUrl,
        uploadedBy: req.user.uid,
        uploadedByName: req.user.displayName,
        title: title || '',
        description: description || ''
      });
      updateField = 'videos';
      incrementField = 'userContributions.totalVideos';
    } else {
      return res.status(400).json({
        success: false,
        message: 'Invalid media type. Must be "photo" or "video"'
      });
    }
    
    // Get current photo count before update
    const beforeUpdate = await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(resolvedId).get();
    const beforePhotoCount = beforeUpdate.data()?.photos?.length || 0;
    console.log(`📊 [UploadMedia] Photos before update: ${beforePhotoCount}`);

    // A URL already on the venue (double-tap retry, or a backfill that got
    // there first) must not become a second array entry — every entry renders
    // as its own gallery tile. Return the existing entry as a success.
    const existingEntry = (beforeUpdate.data()?.[updateField] || []).find(media => {
      const url = typeof media === 'string' ? media : (media?.url || media?.videoUrl);
      return url === mediaUrl;
    });
    if (existingEntry) {
      console.log(`↩️ [UploadMedia] ${mediaType} URL already on ${resolvedId} — returning existing entry`);
      return res.status(200).json({
        success: true,
        data: existingEntry,
        message: `${mediaType} already on this place`
      });
    }

    // Add media to place. Photos append in a transaction (after the owner's
    // arrangement, and safe against a concurrent like/reorder rewriting the
    // array); videos keep the old arrayUnion.
    if (mediaType === 'photo') {
      await placePhotos.append(resolvedId, attributedMedia);
    } else {
      await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(resolvedId).update({
        [updateField]: admin.firestore.FieldValue.arrayUnion(attributedMedia)
      });
    }
    await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(resolvedId).update({
      [incrementField]: admin.firestore.FieldValue.increment(1),
      'userContributions.contributors': admin.firestore.FieldValue.arrayUnion(req.user.uid),
      lastActivityAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });

    // Mirror into the legacy places docs so legacy readers (GET /places/:id,
    // batch, older app builds) see the new media too — never a private
    // photo, which would reach other people's copies
    if (!isPrivatePhoto) {
      const legacyMirrorIds = new Set(resolvedData.legacyPlaceIds || []);
      if (legacyPlaceDoc && legacyPlaceDoc.exists) legacyMirrorIds.add(legacyPlaceDoc.id);
      await mirrorMediaToLegacyPlaces([...legacyMirrorIds], updateField, mediaUrl);
    }

    // Verify the update worked
    const afterUpdate = await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(resolvedId).get();
    const afterPhotoCount = afterUpdate.data()?.photos?.length || 0;
    const allPhotos = afterUpdate.data()?.photos || [];
    console.log(`📊 [UploadMedia] Photos after update: ${afterPhotoCount}`);
    console.log(`✅ [UploadMedia] Photo count changed from ${beforePhotoCount} to ${afterPhotoCount}`);
    
    // Check if our specific photo was added
    const ourPhotoAdded = allPhotos.find(photo => photo.id === attributedMedia.id);
    if (ourPhotoAdded) {
      console.log(`🎯 [UploadMedia] ✅ Confirmed our photo with ID ${attributedMedia.id} was added successfully`);
    } else {
      console.log(`🚨 [UploadMedia] ❌ WARNING: Our photo with ID ${attributedMedia.id} was NOT found in the photos array!`);
      console.log(`🚨 [UploadMedia] Current photo IDs: ${allPhotos.map(p => p.id).join(', ')}`);
    }
    
    // Update quality score
    await updateGlobalPlaceStats(resolvedId);

    // Track photo upload activity (only for photos, not videos; never a
    // private one)
    if (mediaType === 'photo' && !isPrivatePhoto) {
      try {
        const placeName = resolvedData.name || 'Unknown Place';

        console.log(`🎯 [UploadMedia] Tracking photo upload activity...`);
        console.log(`🎯 [UploadMedia] - Photo ID: ${attributedMedia.id}`);
        console.log(`🎯 [UploadMedia] - Place: ${placeName} (${resolvedId})`);

        await trackPhotoUploaded(
          attributedMedia.id,
          resolvedId,
          placeName,
          mediaUrl,
          req.user.uid
        );
        
        console.log(`✅ [UploadMedia] Photo upload activity tracked successfully`);
      } catch (activityError) {
        console.error('❌ [UploadMedia] Failed to track photo upload activity:', activityError);
        // Don't fail the upload if activity tracking fails
      }
    }
    
    console.log(`📤 [UploadMedia] Sending response with photo ID: ${attributedMedia.id}`);

    // A photo of their own is the app's cue to offer a postcard; the
    // fortnightly cooldown lives on the server (same flag PUT /places/:id
    // returns). Best-effort — never fails an upload.
    let postcardNudge = null;
    if (mediaType === 'photo') {
      try {
        const homePromptService = require('../services/homePromptService');
        postcardNudge = { eligible: await homePromptService.postcardNudgeEligible(req.user.uid) };
      } catch (nudgeError) {
        console.warn('⚠️ [UploadMedia] postcard eligibility check failed:', nudgeError.message);
      }
    }
    
    res.status(201).json({
      success: true,
      data: attributedMedia,
      message: `${mediaType} uploaded successfully`,
      postcardNudge
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get user's relationship to a place
// @route   GET /api/places/global/:placeId/user-relation
// @access  Private
exports.getUserPlaceRelation = async (req, res, next) => {
  try {
    const placeId = req.params.placeId;
    const userId = req.user.uid;
    
    const relationQuery = await db.collection(GLOBAL_COLLECTIONS.USER_PLACE_RELATIONS)
      .where('userId', '==', userId)
      .where('placeId', '==', placeId)
      .get();
    
    const relations = serializeQuerySnapshot(relationQuery);
    
    res.status(200).json({
      success: true,
      data: relations
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update user-place relationship
// @route   PUT /api/places/global/:placeId/relations/:relationId
// @access  Private
exports.updateUserPlaceRelation = async (req, res, next) => {
  try {
    const { placeId, relationId } = req.params;
    const updateData = req.body;
    
    // Verify the relation belongs to the current user
    const relationDoc = await db.collection(GLOBAL_COLLECTIONS.USER_PLACE_RELATIONS).doc(relationId).get();
    
    if (!relationDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Relation not found'
      });
    }
    
    const relationData = relationDoc.data();
    if (relationData.userId !== req.user.uid) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to update this relation'
      });
    }
    
    // Update the relation
    const updates = {
      ...updateData,
      updatedAt: new Date().toISOString()
    };
    
    await db.collection(GLOBAL_COLLECTIONS.USER_PLACE_RELATIONS).doc(relationId).update(updates);
    
    // Get updated relation
    const updatedDoc = await db.collection(GLOBAL_COLLECTIONS.USER_PLACE_RELATIONS).doc(relationId).get();
    
    res.status(200).json({
      success: true,
      data: serializeDoc(updatedDoc),
      message: 'Relation updated successfully'
    });
  } catch (error) {
    next(error);
  }
};

// Helper function to update global place statistics
async function updateGlobalPlaceStats(placeId) {
  const placeDoc = await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(placeId).get();
  
  if (placeDoc.exists) {
    const placeData = placeDoc.data();
    
    // Recalculate quality scores
    const dataCompleteness = calculateDataCompleteness(placeData);
    const qualityScore = calculateQualityScore(placeData);
    
    // Count total references
    const relationsQuery = await db.collection(GLOBAL_COLLECTIONS.USER_PLACE_RELATIONS)
      .where('placeId', '==', placeId)
      .get();
    
    const totalReferences = relationsQuery.size;
    const uniqueUsers = [...new Set(relationsQuery.docs.map(doc => doc.data().userId))].length;
    
    // Update place with new stats
    await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(placeId).update({
      dataCompleteness: dataCompleteness,
      qualityScore: qualityScore,
      totalCircleReferences: totalReferences,
      totalUserReferences: uniqueUsers,
      updatedAt: new Date().toISOString()
    });
  }
}

// @desc    Get all images uploaded by a user to Global Places
// @route   GET /api/users/:userId/uploads
// @access  Private
exports.getUserUploads = async (req, res, next) => {
  try {
    const { userId } = req.params;
    const { limit, offset } = clampPagination(req.query, { defaultLimit: 20, maxLimit: 100 });
    
    console.log(`🔍 [GlobalPlace API] Getting uploads for user: ${userId}`);
    console.log(`📊 [GlobalPlace API] Limit: ${limit}, Offset: ${offset}`);

    // Someone else's uploads: never their private photos, and nothing at all
    // from a private profile the viewer doesn't follow (Wes, 2026-11-02)
    const { isSameUser } = require('../services/idService');
    const isOwnUploads = isSameUser(userId, req.user.uid);
    if (!isOwnUploads && require('../services/profilePrivacy').isPrivateProfile(userId)) {
      const ctx = await require('../services/viewerContext').buildViewerContext(req.user.uid);
      const owner = require('../services/idService').normalizeUserId(userId);
      if (!ctx.following.has(owner) && !ctx.connections.has(owner)) {
        return res.status(200).json({ success: true, data: [], total: 0, has_more: false });
      }
    }
    
    // Query all global places to find user's photos
    // We'll filter in memory to avoid complex index requirements
    const globalPlacesQuery = await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES)
      .orderBy('updatedAt', 'desc')
      .limit(500) // Reasonable limit to avoid loading too much data
      .get();
    
    console.log(`📍 [GlobalPlace API] Found ${globalPlacesQuery.size} global places with user photos`);
    
    // Extract user's photos from global places
    let userUploads = [];
    
    for (const placeDoc of globalPlacesQuery.docs) {
      const placeData = placeDoc.data();
      const placePhotos = placeData.photos || [];
      
      // Filter photos uploaded by this user
      const userPhotos = placePhotos.filter(photo =>
        photo && photo.uploadedBy === userId && !photo.removedAt
        && (isOwnUploads || photo.private !== true)
      );
      
      // Add place context to each photo
      userPhotos.forEach(photo => {
        userUploads.push({
          _id: photo.id || `${placeDoc.id}_${photo.url.hashCode || Date.now()}`,
          url: photo.url,
          place_name: placeData.name,
          place_id: placeDoc.id,
          uploaded_at: photo.uploadedAt,
          width: photo.width,
          height: photo.height,
          file_size: photo.fileSize,
          place_address: placeData.address,
          place_category: placeData.category
        });
      });
    }
    
    // Sort by upload date (newest first)
    userUploads.sort((a, b) => {
      const dateA = new Date(a.uploaded_at);
      const dateB = new Date(b.uploaded_at);
      return dateB - dateA;
    });
    
    // Apply pagination
    const startIndex = offset;
    const endIndex = startIndex + limit;
    const paginatedUploads = userUploads.slice(startIndex, endIndex);
    
    const hasMore = userUploads.length > endIndex;
    
    console.log(`📸 [GlobalPlace API] Returning ${paginatedUploads.length} uploads (total: ${userUploads.length})`);
    
    res.status(200).json({
      success: true,
      data: paginatedUploads,
      total: userUploads.length,
      has_more: hasMore
    });
    
  } catch (error) {
    console.error('❌ [GlobalPlace API] Error getting user uploads:', error);
    next(error);
  }
};

// @desc    Get photos debug info for a Global Place
// @route   GET /api/places/global/:placeId/photos-debug
// @access  Private  
exports.getPhotosDebug = async (req, res, next) => {
  try {
    const placeId = req.params.placeId;
    
    // Get place document
    const placeDoc = await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(placeId).get();
    if (!placeDoc.exists) {
      return res.status(404).json({
        success: false,
        message: 'Place not found'
      });
    }
    
    const placeData = placeDoc.data();
    const users = await fetchUsersById(mediaUploaderIds(placeData));
    const photos = (placeData.photos || []).map(m => withCurrentUploader(m, users));
    
    console.log(`🔍 [PhotosDebug] Place ${placeId} (${placeData.name}) has ${photos.length} photos:`);
    photos.forEach((photo, index) => {
      console.log(`🔍 [PhotosDebug] Photo ${index + 1}: ID=${photo.id}, URL=${photo.url}, UploadedBy=${photo.uploadedBy}, Timestamp=${photo.uploadedAt}`);
    });
    
    res.status(200).json({
      success: true,
      data: {
        placeId: placeId,
        placeName: placeData.name,
        totalPhotos: photos.length,
        photos: photos.map(photo => ({
          id: photo.id,
          url: photo.url,
          uploadedBy: photo.uploadedBy,
          uploadedByName: photo.uploadedByName,
          uploadedAt: photo.uploadedAt,
          source: photo.source
        }))
      }
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete a user's photo from a Global Place
// @route   DELETE /api/places/global/:placeId/media/:photoId
// @access  Private
exports.deleteUserPhoto = async (req, res, next) => {
  try {
    const { placeId, photoId } = req.params;
    const currentUserId = req.user.uid;

    // Resolve the global place (the app may pass a legacy place id)
    const { globalPlaceDoc: placeDoc, legacyPlaceDoc } = await resolveGlobalPlace(placeId);
    if (!placeDoc || !placeDoc.exists) {
      return res.status(404).json({ success: false, message: 'Place not found' });
    }
    const resolvedId = placeDoc.id;
    const placeData = placeDoc.data();

    // Your own photo: deleted. Anyone's, for the place's owner, a manager or
    // a super-user: removed (and it stays removed). See placePhotoService.
    const rights = await placePhotos.rightsFor(req.user, resolvedId, placeData);
    const outcome = await placePhotos.remove(resolvedId, photoId, currentUserId, rights);

    if (outcome.mode === 'deleted') {
      await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(resolvedId).update({
        'userContributions.totalPhotos': Math.max(0, (placeData.userContributions?.totalPhotos || 1) - 1)
      });
    }

    // Scrub the mirrored copy from every save doc, or the merged carousel
    // (and any older reader) would resurrect it from place.photos
    const legacyRemoveIds = new Set(placeData.legacyPlaceIds || []);
    if (legacyPlaceDoc && legacyPlaceDoc.exists) legacyRemoveIds.add(legacyPlaceDoc.id);
    await removePhotoFromLegacyPlaces([...legacyRemoveIds], outcome.url, resolvedId);

    await updateGlobalPlaceStats(resolvedId);

    res.status(200).json({
      success: true,
      data: 'Photo deleted successfully',
      message: 'Photo removed from place',
      mode: outcome.mode,
      coverPhotoUrl: outcome.coverPhotoUrl
    });
  } catch (error) {
    if (error.status) return sendServiceError(res, error, { log: '[place-photos] delete failed' });
    console.error('❌ [GlobalPlace API] Error deleting photo:', error);
    next(error);
  }
};

// @desc    Arrange a place's photos (owner, managers, super-users). The first
//          photo everyone can see becomes the cover.
// @route   PUT /api/places/global/:placeId/photos/order  { photoIds: [...] }
// @access  Private
exports.reorderPlacePhotos = async (req, res) => {
  try {
    const { globalPlaceDoc: placeDoc } = await resolveGlobalPlace(req.params.placeId);
    if (!placeDoc || !placeDoc.exists) return res.status(404).json({ success: false, message: 'Place not found' });
    const rights = await placePhotos.rightsFor(req.user, placeDoc.id, placeDoc.data());
    const result = await placePhotos.reorder(placeDoc.id, (req.body || {}).photoIds, rights);
    res.json({
      success: true,
      photos: placePhotos.visiblePhotos(result.photos, req.user.uid),
      coverPhotoUrl: result.coverPhotoUrl
    });
  } catch (error) {
    sendServiceError(res, error, { log: '[place-photos] reorder failed', fallbackCode: 'reorder_failed', fallbackMessage: 'Couldn\'t save the new order.' });
  }
};

// @desc    Make one photo the cover (moves it to the front)
// @route   PUT /api/places/global/:placeId/photos/cover  { photoId }
// @access  Private (owner, managers, super-users)
exports.setPlaceCoverPhoto = async (req, res) => {
  try {
    const { globalPlaceDoc: placeDoc } = await resolveGlobalPlace(req.params.placeId);
    if (!placeDoc || !placeDoc.exists) return res.status(404).json({ success: false, message: 'Place not found' });
    const rights = await placePhotos.rightsFor(req.user, placeDoc.id, placeDoc.data());
    const result = await placePhotos.setCover(placeDoc.id, String((req.body || {}).photoId || ''), rights);
    res.json({
      success: true,
      photos: placePhotos.visiblePhotos(result.photos, req.user.uid),
      coverPhotoUrl: result.coverPhotoUrl
    });
  } catch (error) {
    sendServiceError(res, error, { log: '[place-photos] cover failed', fallbackCode: 'cover_failed', fallbackMessage: 'Couldn\'t set the cover photo.' });
  }
};


// Import activity tracking
const { trackGlobalPlaceLiked, trackPhotoUploaded } = require('../services/activityService');

// @desc    Like a Global Place upload (photo)
// @route   POST /api/places/global/:placeId/media/:photoId/like
// @access  Private
exports.likeGlobalPlaceUpload = async (req, res, next) => {
  try {
    const { placeId, photoId } = req.params;
    const userId = req.user.uid;

    const { globalPlaceDoc: placeDoc } = await resolveGlobalPlace(placeId);
    if (!placeDoc || !placeDoc.exists) {
      return res.status(404).json({ success: false, message: 'Global place not found' });
    }
    const resolvedId = placeDoc.id;

    // In a transaction: a like never erases a concurrent upload or reorder
    const result = await placePhotos.setLiked(resolvedId, photoId, userId, true);
    if (!result.changed) {
      return res.status(200).json({ success: true, message: 'Photo already liked', likesCount: result.likesCount });
    }
    const photo = result.photo;

    // Track comprehensive activity (includes connection notifications)
    if (photo.uploadedBy && !isSameUser(photo.uploadedBy, userId)) {
      await trackGlobalPlaceLiked(
        photoId,
        resolvedId,
        result.placeName || 'Unknown Place',
        userId,
        photo.uploadedBy,
        photo.url || null
      );
    }

    // Piggy bank: a nickel for hearting a photo — not your own uploads, one
    // per photo ever (dedup key), unlike/relike can't re-mint. Awaited so the
    // response can carry the credit and the app can play the leprechaun —
    // credit() never throws.
    let piggyBank = null;
    if (!isSameUser(photo.uploadedBy, userId)) {
      piggyBank = await require('../services/piggyBankService').credit({
        userId,
        eventType: 'photo_liked',
        sourceRef: { globalPlaceId: resolvedId, photoId }
      });
    }

    res.status(200).json({
      success: true,
      message: 'Photo liked successfully',
      likesCount: result.likesCount,
      piggyBank
    });
  } catch (error) {
    if (error.status) return sendServiceError(res, error, { log: '[place-photos] like failed' });
    console.error('❌ [GlobalPlace API] Error liking Global Place upload:', error);
    next(error);
  }
};

// @desc    Unlike a Global Place upload (photo)
// @route   DELETE /api/places/global/:placeId/media/:photoId/like
// @access  Private
exports.unlikeGlobalPlaceUpload = async (req, res, next) => {
  try {
    const { placeId, photoId } = req.params;
    const userId = req.user.uid;

    const { globalPlaceDoc: placeDoc } = await resolveGlobalPlace(placeId);
    if (!placeDoc || !placeDoc.exists) {
      return res.status(404).json({ success: false, message: 'Global place not found' });
    }
    const result = await placePhotos.setLiked(placeDoc.id, photoId, userId, false);
    res.status(200).json({
      success: true,
      message: result.changed ? 'Photo unliked successfully' : 'Photo not liked',
      likesCount: result.likesCount
    });
  } catch (error) {
    if (error.status) return sendServiceError(res, error, { log: '[place-photos] unlike failed' });
    console.error('❌ [GlobalPlace API] Error unliking Global Place upload:', error);
    next(error);
  }
};

// @desc    Change a place's shared details (name, address/location, category,
//          description, phone, website, hours) — the store's team or an admin
//          only; one write to the place record, copied to every save
// @route   PATCH /api/places/global/:placeId/details   (:placeId = venue or save id)
// @access  Venue owner/manager or super-user
exports.updatePlaceDetails = async (req, res) => {
  const venueDetails = require('../services/venueDetailsService');
  const { sendServiceError } = require('../utils/serviceError');
  try {
    const { globalPlaceDoc } = await resolveGlobalPlace(req.params.placeId);
    if (!globalPlaceDoc) return res.status(404).json({ success: false, code: 'PLACE_NOT_FOUND', message: 'Place not found' });
    const data = await venueDetails.updateVenueDetails({ globalPlaceId: globalPlaceDoc.id, user: req.user, fields: req.body || {} });
    res.status(200).json({ success: true, data });
  } catch (error) {
    sendServiceError(res, error, { log: 'Place details update failed', fallbackMessage: 'Could not update this place' });
  }
};
