// backend/models/FirestoreModels.js
// Firestore collection models and validation

const { getFirestore } = require('../config/firebase');
const geofire = require('geofire-common');
const { CIRCLE_PRIVACY_LEVELS, MOMENT_PRIVACY_LEVELS } = require('../services/visibility');

// Collection names
const COLLECTIONS = {
  USERS: 'users',
  CIRCLES: 'circles', 
  PLACES: 'places',
  FRIEND_REQUESTS: 'friendRequests',
  CONNECTIONS: 'connections',
  FOLLOW_REQUESTS: 'followRequests',   // asks to follow a private profile (services/followRequestService)
  CIRCLE_SHARES: 'circleShares',
  CONVERSATIONS: 'conversations',
  MESSAGES: 'messages',
  MESSAGE_READS: 'messageReads',
  SUGGESTIONS: 'suggestions',
  COMMENTS: 'comments',
  PLACE_COMMENTS: 'placeComments',
  CIRCLE_COMMENTS: 'circleComments',
  NOTIFICATIONS: 'notifications',
  ACTIVITIES: 'activities',
  REPORTS: 'reports',
  USER_CATEGORIES: 'userCategories',
  PLACE_VISITS: 'placeVisits',
  VISIT_DRAFTS: 'visitDrafts',
  CHECK_INS: 'checkIns',
  // Subcollection under users/{uid}: per-venue check-in aggregate (see
  // services/checkInStatsService.js)
  CHECK_IN_STATS: 'checkInStats',
  ACTIVITY_REACTIONS: 'activityReactions',
  ACTIVITY_COMMENTS: 'activityComments',
  PLACE_VIDEOS: 'placeVideos',
  USER_VIDEO_QUOTAS: 'userVideoQuotas',
  VIDEO_LIKES: 'videoLikes',
  VIDEO_VIEWS: 'videoViews',
  CIRCLE_GROUPS: 'circleGroups',
  STICKER_VENUES: 'stickerVenues',
  REWARD_EVENTS: 'rewardEvents',
  // Passkeys (WebAuthn): credentials keyed by credentialId; challenges keyed
  // by the challenge itself (single-use, 5-min TTL)
  WEBAUTHN_CREDENTIALS: 'webauthnCredentials',
  WEBAUTHN_CHALLENGES: 'webauthnChallenges',
  // Home Widgets tab: opaque per-user JSON docs keyed `${uid}_${widgetId}`
  WIDGET_DATA: 'widgetData',
  // Store widgets: who added a store's widget, doc id `${venueId}_${uid}`
  // (services/storeWidgetService; removedAt set on remove, never deleted)
  STORE_WIDGET_MEMBERS: 'storeWidgetMembers',
  // Rider garage (2026-12-01): a rider's vehicles + build log, and their rides
  RIDER_VEHICLES: 'riderVehicles',
  RIDER_RIDES: 'riderRides',
  // One doc per block (blocker → blocked); users.blockedUsers/blockedBy are the fast filters
  BLOCKS: 'blocks',
  // NextBar widget social rounds: shared docs, participantIds array-contains
  NEXTBAR_ROUNDS: 'nextbarRounds',
  POSTCARD_SHARES: 'postcardShares', // public postcard pages, doc id = share token
  POSTCARD_ORDERS: 'postcardOrders', // paid printed-postcard orders, doc id = client orderId
  // Fridge Mail: weekly printed cards to grandparents (server-owned state)
  FRIDGE_MAIL_PLANS: 'fridgeMailPlans',       // doc id = userId
  FRIDGE_MAIL_PACK_ORDERS: 'fridgeMailPackOrders', // doc id = client orderId
  // "How Are You?" check-ins between an adult child and a parent
  QUOTES: 'quotes',          // the catalog: text, author, categories[]
  QUOTE_SENDS: 'quoteSends', // doc id = userId_YYYY-MM-DD — one a day, retry-safe
  CARE_PLANS: 'carePlans',   // doc id = ownerId_parentId
  CARE_ASKS: 'careAsks',     // doc id = planId_YYYY-MM-DD_HHMM
  // Brew Journal (2026-12-07): the shared beer catalog (doc id = beerKeys.beerIdFor),
  // a venue's tap list state (doc id = globalPlaceId) and its taps
  // (doc id = globalPlaceId_beerId; onTap=false when a beer leaves, never deleted)
  BEERS: 'beers',
  TAP_LISTS: 'tapLists',
  TAP_LIST_ITEMS: 'tapListItems',
  // Workouts posted to the Inner Circle feed, doc id = userId_startedAtMs
  WORKOUT_POSTS: 'workoutPosts',
  WORKOUT_LINKS: 'workoutLinks',    // doc id = the link's random token → { postId, userId }
  WORKOUT_HISTORY: 'workoutHistory', // doc id = userId → { workouts: [summary…] } their Inner Circle may browse
  // Events widget (Party Bus): shared event docs (memberIds array-contains),
  // member photos and tagged places keyed by eventId
  EVENTS: 'events',
  EVENT_PHOTOS: 'eventPhotos',
  EVENT_PLACES: 'eventPlaces',
  // Clubs widget (run clubs, book clubs…), 2026-10-21
  CLUBS: 'clubs',
  CLUB_RSVPS: 'clubRsvps',
  CLUB_POSTS: 'clubPosts',
  CLUB_REPLIES: 'clubReplies',
  // Can I Pet Dat Dog widget (2026-10-22): public dog cards, Dog Park posts,
  // pets (doc id = postId_userId), comments, Dog of the Day (doc id = date)
  // and each person's daily sends (doc id = userId_YYYY-MM-DD_HHMM)
  DOG_PROFILES: 'dogProfiles',
  DOG_POSTS: 'dogPosts',
  DOG_PETS: 'dogPets',
  DOG_COMMENTS: 'dogComments',
  DOG_OF_THE_DAY: 'dogOfTheDay',
  DOG_DAILY_SENDS: 'dogDailySends'
};

// User model structure
const createUser = (userData) => {
  const user = buildUserDoc(userData);
  // Findable by name from the first request (services/userSearchService)
  return { ...user, ...require('../services/userSearchService').userSearchFields(user) };
};

const buildUserDoc = (userData) => {
  const now = new Date().toISOString();
  return {
    email: userData.email || null,
    alternateEmails: userData.alternateEmails || [],
    displayName: userData.displayName || userData.name,
    firstName: userData.firstName || null,
    lastName: userData.lastName || null,
    phoneNumber: userData.phoneNumber || null,
    profilePicture: userData.profilePicture || userData.picture || null,
    bio: userData.bio || null,
    location: userData.location || null,
    zipcode: userData.zipcode || null,
    friends: userData.friends || [],
    // The people this user has given Inner Circle access to. Connections only;
    // see services/innerCircleService.js.
    innerCircle: userData.innerCircle || [],
    friendRequests: userData.friendRequests || [],
    linkedProviders: userData.linkedProviders || {},
    circleOrder: userData.circleOrder || [],
    deviceTokens: userData.deviceTokens || [],
    // Instagram-style follower system
    followers: userData.followers || [],
    following: userData.following || [],
    followersCount: userData.followersCount || 0,
    followingCount: userData.followingCount || 0,
    connectionsCount: userData.connectionsCount || 0,
    // Pinned places (max 6)
    pinnedPlaces: userData.pinnedPlaces || [],
    // Subscription fields
    subscriptionStatus: userData.subscriptionStatus || 'none',
    subscriptionExpiryDate: userData.subscriptionExpiryDate || null,
    trialStartDate: userData.trialStartDate || null,
    trialEndDate: userData.trialEndDate || null,
    // Referral fields
    referralCode: userData.referralCode || null,
    referredBy: userData.referredBy || null,
    referralCount: userData.referralCount || 0,
    referralRewards: userData.referralRewards || [],
    notificationPreferences: userData.notificationPreferences || {
      newMessages: true,
      newSuggestions: true,
      newPlaces: true,
      connectionRequests: true,
      circleInvites: true,
      newFollowers: true,
      dailyDigest: false,
      // New notification preferences
      // Digest/promo pushes are opt-in (App Review 4.5.4: promotional pushes
      // need consent). Personal, actionable pushes above stay default-on.
      dailySummary: false,
      summaryTime: '12:00',
      timezone: 'America/New_York',
      socialActivity: true,
      discoveryPrompts: false,
      milestones: true,
      weekendRecommendations: true,
      reengagement: true,
      frequency: 'normal', // 'minimal', 'normal', 'all'
      // Quiet hours
      quietHoursEnabled: false,
      quietHoursStart: '22:00',
      quietHoursEnd: '08:00'
    },
    preferences: userData.preferences || {
      defaultHomeView: 'map', // 'list' or 'map'
      visitTracking: {
        enabled: false,
        minVisitDuration: 5, // minutes
        excludeHomeWork: true,
        trackingSchedule: null, // e.g., { start: '09:00', end: '18:00' }
        autoSuggestCircles: true
      }
    },
    // Onboarding status
    onboardingCompleted: userData.onboardingCompleted || false,
    hasCompletedTutorial: userData.hasCompletedTutorial || false,
    createdAt: now,
    updatedAt: now,
    // Firebase UID from authentication
    uid: userData.uid
  };
};

// Circle model structure  
const createCircle = (circleData, ownerId) => {
  const now = new Date().toISOString();
  return {
    name: circleData.name,
    description: circleData.description || null,
    // No photo of its own yet (or just an app icon): the real photo that fits
    // it, replaced by its first place's photo (config/circleCovers.js)
    ...(() => {
      const { stockCoverFor, isPlaceholderCover } = require('../config/circleCovers');
      return isPlaceholderCover(circleData)
        ? { coverImage: stockCoverFor(circleData), coverImageSource: 'stock' }
        : { coverImage: circleData.coverImage, coverImageSource: circleData.coverImageSource || 'user' };
    })(),
    owner: ownerId,
    editors: circleData.editors || [], // Array of user IDs who can edit this circle
    places: circleData.places || [],
    placesCount: circleData.placesCount || 0, // Count of places for efficient display
    privacy: circleData.privacy || 'public', // public, myNetwork, private
    // Which named Inner Circle list this is for, when the tier is
    // innerCircle and one was chosen. Absent means any of the owner's lists,
    // which is what everything written before lists existed meant.
    audienceListId: circleData.audienceListId || null,
    // Owner's choice: false keeps this circle's places off the big home map
    // (viewport + own-pins) while the circle itself stays fully browsable.
    // Import circles default to false — a 500-place Takeout dump shouldn't
    // bury the map. Missing/undefined means true everywhere it's read.
    showOnMap: circleData.showOnMap !== undefined ? !!circleData.showOnMap : true,
    allowNetworkEdit: circleData.allowNetworkEdit || false,
    isSystemCircle: circleData.isSystemCircle || false, // Flag for system-created circles like "My Moments"
    isCheckInCircle: circleData.isCheckInCircle || false, // Flag for the auto-created "Check-in Places" circle (dedup lookup key)
    isFollowedPlacesCircle: circleData.isFollowedPlacesCircle || false, // Flag for the auto-created "Places I Follow" circle (dedup lookup key)
    category: circleData.category || 'other', // travel, food, services, shopping, healthcare, entertainment, other
    customCategoryId: circleData.customCategoryId || null, // Reference to user's custom category
    location: circleData.location || null,
    tags: circleData.tags || [],
    sharedWith: circleData.sharedWith || [],
    followers: circleData.followers || [],
    activeShares: circleData.activeShares || [],
    shareSettings: circleData.shareSettings || {
      allowGuestShares: true,
      defaultAccessLevel: 'view_only',
      requireApproval: false,
      maxShareDuration: null,
      allowReshare: false
    },
    likes: circleData.likes || [],
    likesCount: circleData.likesCount || 0,
    commentsCount: circleData.commentsCount || 0,
    groupId: circleData.groupId || null, // ID of the circle group this circle belongs to
    orderInGroup: circleData.orderInGroup || null, // Position within the group
    createdAt: now,
    updatedAt: now
  };
};

// Circle Group model structure
const createCircleGroup = (groupData, ownerId) => {
  const now = new Date().toISOString();
  return {
    name: groupData.name,
    circleIds: groupData.circleIds || [], // Array of circle IDs in this group
    coverImages: groupData.coverImages || [], // Up to 4 cover images from member circles
    owner: ownerId,
    circleCount: groupData.circleIds ? groupData.circleIds.length : 0,
    privacy: groupData.privacy || 'private', // Inherited from member circles
    createdAt: now,
    updatedAt: now
  };
};

// Place model structure
// Clamp the saver's personal score to an integer 0-10; anything unparseable
// becomes null rather than an error (older clients never send it)
const sanitizeUserRating = (value) => {
  const num = Number(value);
  if (value === null || value === undefined || Number.isNaN(num)) return null;
  return Math.min(10, Math.max(0, Math.round(num)));
};

const createPlace = (placeData, circleId, addedBy) => {
  const now = new Date().toISOString();
  
  // Validate and sanitize location coordinates
  let location = null;
  let geohash = null;
  if (placeData.location && placeData.location.coordinates) {
    const [longitude, latitude] = placeData.location.coordinates;

    // Validate coordinates are within valid ranges
    if (typeof longitude === 'number' && typeof latitude === 'number' &&
        longitude >= -180 && longitude <= 180 &&
        latitude >= -90 && latitude <= 90 &&
        // Reject coordinates at exactly -180, -180 (invalid/default values)
        !(longitude === -180 && latitude === -180)) {
      location = {
        type: 'Point',
        coordinates: [longitude, latitude]
      };
      // geofire expects [lat, lng]; GeoJSON stores [lng, lat]
      geohash = geofire.geohashForLocation([latitude, longitude]);
    } else {
      console.warn('⚠️ Invalid coordinates rejected:', { longitude, latitude, placeName: placeData.name });
    }
  }

  return {
    name: placeData.name,
    description: placeData.description || null,
    address: placeData.address,
    location: location,
    geohash: geohash,
    website: placeData.website || null,
    phone: placeData.phone || null,
    googlePlaceId: placeData.googlePlaceId || null,
    photos: placeData.photos || [],
    videos: placeData.videos || [],
    category: placeData.category, // restaurant, cafe, bar, hotel, retail, service, attraction, entertainment, healthcare, fitness, education, outdoor, transport, finance, other
    customCategoryId: placeData.customCategoryId || null, // Reference to user's custom category
    subcategory: placeData.subcategory || null,
    // Raw category/location signals forwarded by the client so the backend can
    // derive a good category + neighborhood (see placeCategoryDerivation /
    // placeLocationDerivation). Copied onto the canonical venue at link time.
    neighborhood: placeData.neighborhood || null,       // e.g. Apple placemark.subLocality
    applePoiCategory: placeData.applePoiCategory || null, // MKPointOfInterestCategory rawValue
    applePlaceId: placeData.applePlaceId || null,       // MKMapItem.identifier (iOS 18+); dedup key too
    appleMatched: placeData.appleMatched === true,      // picked from an Apple Maps POI result (vouches on older iOS)
    pinDropped: placeData.pinDropped === true,          // a spot tapped on the map and named by hand (public, reviewed after)
    googleTypes: placeData.googleTypes || [],
    googlePrimaryType: placeData.googlePrimaryType || null,
    rating: placeData.rating || null,
    userRatingsTotal: placeData.userRatingsTotal || null,
    // Google Atmosphere service options (?? — false is a real value); venue
    // fields, stripped to the canonical record once the global link exists
    delivery: placeData.delivery ?? null,
    dineIn: placeData.dineIn ?? null,
    reservable: placeData.reservable ?? null,
    takeout: placeData.takeout ?? null,
    curbsidePickup: placeData.curbsidePickup ?? null,
    notes: placeData.notes || null, // Legacy field - kept for backward compatibility
    // publicNotes REMOVED (2026-07-30): a shared opinion about a venue is a
    // comment (placeComments, keyed by globalPlaceId, visible to anyone who
    // opens the venue). Existing notes were migrated by
    // scripts/migrate-public-notes-to-comments.js. privateNotes stay per-save
    // and are stripped from every read for anyone but the saver.
    privateNotes: placeData.privateNotes || null, // Notes only visible to the user who added them
    // Saver's own 0-10 score for the venue. Per-user opinion, so it lives on
    // the save record — NOT on globalPlaces, and deliberately not named
    // `rating` (that's the Google venue field, stripped/propagated by
    // globalPlaceResolver). Null = unrated / "haven't been yet".
    userRating: sanitizeUserRating(placeData.userRating),
    // "Latest wins, history kept": every score the saver ever gave, oldest
    // first (see utils/ratingHistory.js). Seeded from the save-time rating.
    userRatedAt: sanitizeUserRating(placeData.userRating) === null ? null : now,
    ratingHistory: sanitizeUserRating(placeData.userRating) === null
      ? []
      : [{ rating: sanitizeUserRating(placeData.userRating), at: now }],
    tags: placeData.tags || [],
    reviews: placeData.reviews || [],
    openingHours: placeData.openingHours || null,
    priceLevel: placeData.priceLevel || null,
    likes: placeData.likes || [],
    likesCount: placeData.likesCount || 0,
    circleId: circleId,
    addedBy: addedBy,
    privacy: placeData.privacy || 'followCircle', // followCircle, public, myNetwork, innerCircle, private
    // Which named Inner Circle list this is for, when the tier is
    // innerCircle and one was chosen. Absent means any of the owner's lists,
    // which is what everything written before lists existed meant.
    audienceListId: placeData.audienceListId || null,
    // Per-place guest list, the same shape circles have had all along: named
    // people who may see this one save whatever its tier says. Connections
    // only, enforced on write.
    sharedWith: placeData.sharedWith || [],
    addedViaCheckIn: placeData.addedViaCheckIn || false, // Track places created from check-ins
    importSource: placeData.importSource || null, // 'mapstr', 'google_maps', 'swarm' when imported from another platform
    sourceExternalId: placeData.sourceExternalId || null, // Stable per-source id (fsq:<venueId>, cid:<hexCid>, pin:<lat>,<lng>, mapstr:<hash>) for re-import idempotency
    importedAt: placeData.importSource ? now : null,
    deletedAt: null, // Soft delete timestamp
    lastRefreshedAt: placeData.lastRefreshedAt || null, // Last time data was refreshed from Google Places API
    createdAt: now,
    updatedAt: now
  };
};

// Friend request model
const createFriendRequest = (fromUserId, toUserId) => {
  const now = new Date().toISOString();
  return {
    from: fromUserId,
    to: toUserId,
    status: 'pending', // pending, accepted, rejected
    createdAt: now,
    updatedAt: now
  };
};

// Connection model
const createConnection = (userId, connectedUserId, message = null) => {
  const now = new Date().toISOString();
  return {
    userId: userId,
    connectedUserId: connectedUserId,
    status: 'pending', // pending, accepted, blocked
    message: message,
    sharedCircles: [],
    // Activity tracking fields
    lastInteractionAt: null,
    interactionCount: 0,
    lastAccessedCircles: [], // Array of {circleId, accessedAt}
    recentActivity: [], // Array of {type: 'circle'|'place'|'suggestion', entityId, entityName, circleId?, circleName?, createdAt, viewedBy: []}
    hasNewActivity: false, // Flag for red dot notification
    viewCount: 0, // Number of times this connection's profile was viewed
    lastViewedAt: null, // Last time this connection was viewed
    // Notification preferences
    activityNotificationsEnabled: false, // Whether user wants push notifications for this connection's activities (default OFF - user must opt-in)
    createdAt: now,
    acceptedAt: null,
    updatedAt: now
  };
};

// Circle share model
const createCircleShare = (shareData) => {
  const now = new Date().toISOString();
  return {
    circleId: shareData.circleId,
    sharedBy: shareData.sharedBy,
    sharedWith: shareData.sharedWith || null, // userId or email
    shareType: shareData.shareType, // 'registered_user', 'email', 'link'
    accessLevel: shareData.accessLevel || 'view_only', // 'view_only', 'can_add_places', 'can_edit'
    shareLink: shareData.shareLink || null,
    expiresAt: shareData.expiresAt || null,
    lastAccessedAt: null,
    createdAt: now,
    updatedAt: now
  };
};

// Suggestion model structure
const createSuggestion = (suggestionData, userId) => {
  const now = new Date().toISOString();
  
  return {
    userId: userId,
    message: suggestionData.message,
    placeId: suggestionData.placeId || null,
    placeDetails: suggestionData.placeDetails || null,
    imageUrl: suggestionData.imageUrl || null,
    mentionedPlaces: suggestionData.mentionedPlaces || [],
    // Directed suggestion: a recommendation sent to ONE specific person
    // (e.g. long-press their avatar → "Suggest a place"). null = the legacy
    // behavior, a broadcast to the author's whole network.
    recipientId: suggestionData.recipientId || null,
    recipientName: suggestionData.recipientName || null,
    likes: suggestionData.likes || [],
    likesCount: suggestionData.likesCount || 0,
    createdAt: now,
    updatedAt: now
    // Removed expiresAt - suggestions no longer expire
  };
};

// Validation functions
const validateCircle = (circleData) => {
  const errors = [];
  
  if (!circleData.name || circleData.name.trim().length === 0) {
    errors.push('Circle name is required');
  }
  
  if (circleData.name && circleData.name.length > 50) {
    errors.push('Circle name must be 50 characters or less');
  }
  
  if (circleData.description && circleData.description.length > 500) {
    errors.push('Description must be 500 characters or less');
  }
  
  const validPrivacyLevels = CIRCLE_PRIVACY_LEVELS;
  if (circleData.privacy && !validPrivacyLevels.includes(circleData.privacy)) {
    errors.push(`Privacy must be one of: ${validPrivacyLevels.join(', ')}`);
  }
  
  const validCategories = ['travel', 'food', 'services', 'shopping', 'healthcare', 'entertainment', 'other'];
  if (circleData.category && !validCategories.includes(circleData.category)) {
    errors.push('Invalid category');
  }
  
  return errors;
};

const validatePlace = (placeData) => {
  const errors = [];
  
  if (!placeData.name || placeData.name.trim().length === 0) {
    errors.push('Place name is required');
  }
  
  if (!placeData.address || placeData.address.trim().length === 0) {
    errors.push('Place address is required');
  }
  
  if (!placeData.location || !placeData.location.coordinates || 
      !Array.isArray(placeData.location.coordinates) || 
      placeData.location.coordinates.length !== 2) {
    errors.push('Valid location coordinates are required');
  } else {
    // Validate coordinate values
    const [longitude, latitude] = placeData.location.coordinates;
    if (typeof longitude !== 'number' || typeof latitude !== 'number' ||
        longitude < -180 || longitude > 180 ||
        latitude < -90 || latitude > 90 ||
        (longitude === -180 && latitude === -180)) {
      errors.push('Location coordinates must be valid latitude (-90 to 90) and longitude (-180 to 180) values');
    }
  }
  
  if (!placeData.category) {
    errors.push('Place category is required');
  }
  
  // The one category list: config/placeCategories.js
  if (placeData.category && !require('../config/placeCategories').isPlaceCategory(placeData.category)) {
    errors.push('Invalid place category');
  }
  
  return errors;
};

// PlaceVideo model structure
const createPlaceVideo = (videoData, userId) => {
  const now = new Date().toISOString();
  return {
    userId: userId,
    placeId: videoData.placeId,
    placeName: videoData.placeName,
    contentType: videoData.contentType || 'video', // 'photo', 'video', 'carousel'
    videoUrl: videoData.videoUrl || null,
    previewUrl: videoData.previewUrl || null,
    thumbnailUrl: videoData.thumbnailUrl || null,
    title: videoData.title || '',
    description: videoData.description || '',
    duration: videoData.duration || 0, // seconds, max 30 for videos, 0 for photos
    fileSize: videoData.fileSize || 0, // bytes after compression
    originalSize: videoData.originalSize || 0, // bytes before compression
    compressionRatio: videoData.compressionRatio || 0,
    visibility: videoData.visibility || 'followers', // public, followers, network(=connections), private
    // Which named Inner Circle list this is for, when the tier is
    // innerCircle and one was chosen. Absent means any of the owner's lists,
    // which is what everything written before lists existed meant.
    audienceListId: videoData.audienceListId || null,
    // People tagged in the moment: accepted connections only, validated
    // server-side; denormalized {id, displayName, profilePicture} ride along
    // so every read path gets them without a join (names may drift — accepted)
    taggedUserIds: videoData.taggedUserIds || [],
    taggedUsers: videoData.taggedUsers || [],
    // Where and when the photo was taken, from the file's own GPS/EXIF
    // (null when it had none; videos and embeds never carry them)
    takenAt: videoData.takenAt || null,
    takenLocation: videoData.takenLocation || null,   // { lat, lng }
    viewCount: 0,
    lastViewedAt: null,
    likeCount: 0,
    commentCount: 0,
    tags: videoData.tags || [],
    uploadProgress: 0,
    uploadStatus: 'uploading', // uploading, processing, ready, failed
    storageClass: 'standard', // standard, archive
    createdAt: now,
    updatedAt: now,
    deletedAt: null
  };
};

// Validate place video
const validatePlaceVideo = (videoData) => {
  const errors = [];
  
  if (!videoData.placeId || videoData.placeId.trim().length === 0) {
    errors.push('Place ID is required');
  }
  
  if (!videoData.placeName || videoData.placeName.trim().length === 0) {
    errors.push('Place name is required');
  }
  
  if (videoData.duration && videoData.duration > 15) {
    errors.push('Video duration cannot exceed 15 seconds for Reels');
  }
  
  if (videoData.fileSize && videoData.fileSize > 52428800) { // 50MB
    errors.push('Video file size cannot exceed 50MB');
  }
  
  if (videoData.title && videoData.title.length > 100) {
    errors.push('Title must be 100 characters or less');
  }
  
  if (videoData.description && videoData.description.length > 500) {
    errors.push('Description must be 500 characters or less');
  }
  
  const validVisibility = MOMENT_PRIVACY_LEVELS;
  if (videoData.visibility && !validVisibility.includes(videoData.visibility)) {
    errors.push('Invalid visibility setting');
  }
  
  return errors;
};

// UserVideoQuota model structure
const createUserVideoQuota = (userId, tier = 'free') => {
  const now = new Date();
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  
  return {
    userId: userId,
    currentMonth: currentMonth,
    videosUploaded: 0,
    totalSize: 0, // Total bytes this month
    subscriptionTier: tier, // free or premium
    quotaLimit: tier === 'free' ? 100 : 500, // Videos per month - increased for testing
    sizeLimit: tier === 'free' ? 262144000 : 2147483648, // 250MB for free, 2GB for premium
    lastResetDate: now.toISOString(),
    createdAt: now.toISOString(),
    updatedAt: now.toISOString()
  };
};

// Helper function to serialize document for API response
const serializeDoc = (doc) => {
  if (!doc.exists) return null;
  
  const data = doc.data();
  // Ensure we always have an id field
  const id = doc.id || data.uid || data.id;
  
  // Remove uid from data to avoid duplication
  const { uid, ...restData } = data;
  
  // Convert any Firestore timestamps and GeoPoints to proper format
  const serializedData = {};
  for (const [key, value] of Object.entries(restData)) {
    if (value && value._seconds) {
      // Firestore timestamp object
      serializedData[key] = new Date(value._seconds * 1000).toISOString();
    } else if (value && value.toDate && typeof value.toDate === 'function') {
      // Firestore Timestamp class
      serializedData[key] = value.toDate().toISOString();
    } else if (value instanceof Date) {
      // JavaScript Date object
      serializedData[key] = value.toISOString();
    } else if (value && typeof value === 'object' && '_latitude' in value && '_longitude' in value) {
      // Firestore GeoPoint object
      serializedData[key] = {
        latitude: value._latitude,
        longitude: value._longitude
      };
    } else {
      serializedData[key] = value;
    }
  }
  
  return {
    _id: id, // Use _id for consistency with iOS models
    id: id, // Also include id for backward compatibility
    ...serializedData
  };
};

// Helper function to serialize query snapshot
const serializeQuerySnapshot = (querySnapshot) => {
  return querySnapshot.docs.map(doc => serializeDoc(doc)).filter(doc => doc !== null);
};

// Validation functions for new models
const validateConnection = (connectionData) => {
  const errors = [];
  
  if (!connectionData.connectedUserId || connectionData.connectedUserId.trim().length === 0) {
    errors.push('Connected user ID is required');
  }
  
  return errors;
};

const validateCircleShare = (shareData) => {
  const errors = [];
  
  if (!shareData.circleId || shareData.circleId.trim().length === 0) {
    errors.push('Circle ID is required');
  }
  
  if (!shareData.shareType || !['registered_user', 'email', 'link'].includes(shareData.shareType)) {
    errors.push('Valid share type is required (registered_user, email, or link)');
  }
  
  if (!shareData.accessLevel || !['view_only', 'can_add_places', 'can_edit'].includes(shareData.accessLevel)) {
    errors.push('Valid access level is required (view_only, can_add_places, or can_edit)');
  }
  
  if (shareData.shareType === 'registered_user' && (!shareData.sharedWith || shareData.sharedWith.trim().length === 0)) {
    errors.push('User ID is required for registered user shares');
  }
  
  if (shareData.shareType === 'email' && (!shareData.sharedWith || !shareData.sharedWith.includes('@'))) {
    errors.push('Valid email is required for email shares');
  }
  
  return errors;
};

const validateSuggestion = (suggestionData) => {
  const errors = [];
  
  if (!suggestionData.message || suggestionData.message.trim().length === 0) {
    errors.push('Suggestion message is required');
  }
  
  if (suggestionData.message && suggestionData.message.length > 500) {
    errors.push('Suggestion message must be 500 characters or less');
  }
  
  return errors;
};

// Helper function to generate default group name
const generateDefaultGroupName = (participants, createdBy) => {
  // If we have participant count, create a generic name
  if (participants && participants.length > 0) {
    const participantCount = participants.length;
    return `Group Chat (${participantCount} members)`;
  }
  return 'Group Chat';
};

// Conversation model structure
const createConversation = (conversationData) => {
  const now = new Date().toISOString();
  
  // Auto-generate group name if not provided for group conversations
  let conversationName = conversationData.name;
  if (conversationData.type === 'group' && (!conversationName || conversationName.trim().length === 0)) {
    conversationName = generateDefaultGroupName(conversationData.participants, conversationData.createdBy);
  }
  
  return {
    type: conversationData.type || 'direct', // direct or group
    participants: conversationData.participants || [], // Array of user IDs
    name: conversationName || null, // For group chats
    avatar: conversationData.avatar || null, // For group chats
    lastMessage: conversationData.lastMessage || null,
    lastMessageTime: conversationData.lastMessageTime || now, // Initialize with current time if not provided
    lastMessageSenderId: conversationData.lastMessageSenderId || null,
    lastMessageSenderName: conversationData.lastMessageSenderName || null,
    unreadCounts: conversationData.unreadCounts || {}, // Map of userId to unread count
    notificationSettings: conversationData.notificationSettings || {}, // Map of userId to boolean (true = notifications on)
    createdAt: now,
    updatedAt: now,
    createdBy: conversationData.createdBy || null
  };
};

// Message model structure
const createMessage = (messageData, conversationId, senderId) => {
  const now = new Date().toISOString();
  return {
    conversationId: conversationId,
    senderId: senderId,
    type: messageData.type || 'text', // text, image, location, circle_share, place_share
    content: messageData.content || '',
    mediaUrl: messageData.mediaUrl || null,
    metadata: messageData.metadata || {}, // For attachments, shares, etc.
    readBy: messageData.readBy || [senderId], // Array of user IDs who have read
    deliveredTo: messageData.deliveredTo || [], // Array of user IDs
    editedAt: messageData.editedAt || null,
    deletedAt: messageData.deletedAt || null,
    createdAt: now
  };
};

// Message read receipt model
const createMessageRead = (messageId, userId, conversationId) => {
  const now = new Date().toISOString();
  return {
    messageId: messageId,
    userId: userId,
    conversationId: conversationId,
    readAt: now
  };
};

// Validation functions for messaging
const validateConversation = (conversation) => {
  const errors = [];
  
  if (!conversation.type || !['direct', 'group'].includes(conversation.type)) {
    errors.push('Invalid conversation type');
  }
  
  if (!conversation.participants || conversation.participants.length < 2) {
    errors.push('Conversation must have at least 2 participants');
  }
  
  if (conversation.type === 'direct' && conversation.participants.length > 2) {
    errors.push('Direct conversation can only have 2 participants');
  }
  
  if (conversation.type === 'group' && !conversation.name) {
    errors.push('Group conversation must have a name');
  }
  
  return errors;
};

const validateMessage = (message) => {
  const errors = [];
  
  if (!message.conversationId) {
    errors.push('Message must belong to a conversation');
  }
  
  if (!message.senderId) {
    errors.push('Message must have a sender');
  }
  
  if (!message.type || !['text', 'image', 'location', 'circle_share', 'place_share', 'connection_request'].includes(message.type)) {
    errors.push('Invalid message type');
  }
  
  if (message.type === 'text' && !message.content) {
    errors.push('Text message must have content');
  }
  
  if (['image', 'location'].includes(message.type) && !message.mediaUrl) {
    errors.push(`${message.type} message must have mediaUrl`);
  }
  
  return errors;
};

// Create comment object for Firestore
const createComment = (commentData) => {
  const now = new Date().toISOString();
  return {
    suggestionId: commentData.suggestionId,
    userId: commentData.userId,
    message: commentData.message,
    createdAt: now,
    updatedAt: now
  };
};

// Create circle comment object for Firestore
const createCircleComment = (commentData) => {
  const now = new Date().toISOString();
  return {
    circleId: commentData.circleId,
    userId: commentData.userId,
    text: commentData.text,
    likes: commentData.likes || [],
    likesCount: commentData.likesCount || 0,
    parentCommentId: commentData.parentCommentId || null, // For replies
    replyCount: commentData.replyCount || 0, // Number of replies to this comment
    createdAt: now
  };
};

// Create place comment object for Firestore
const createPlaceComment = (commentData) => {
  const now = new Date().toISOString();
  return {
    placeId: commentData.placeId,
    userId: commentData.userId,
    text: commentData.text,
    likes: commentData.likes || [],
    likesCount: commentData.likesCount || 0,
    parentCommentId: commentData.parentCommentId || null, // For replies
    replyCount: commentData.replyCount || 0, // Number of replies to this comment
    createdAt: now
  };
};

// Validate comment
const validateComment = (commentData) => {
  const errors = [];
  
  if (!commentData.message || commentData.message.trim().length === 0) {
    errors.push('Comment message is required');
  }
  
  if (commentData.message && commentData.message.length > 500) {
    errors.push('Comment must be 500 characters or less');
  }
  
  if (!commentData.suggestionId) {
    errors.push('Suggestion ID is required');
  }
  
  return errors;
};

// Validate circle comment
const validateCircleComment = (commentData) => {
  const errors = [];
  
  if (!commentData.text || commentData.text.trim().length === 0) {
    errors.push('Comment text is required');
  }
  
  if (commentData.text && commentData.text.length > 500) {
    errors.push('Comment must be 500 characters or less');
  }
  
  if (!commentData.circleId) {
    errors.push('Circle ID is required');
  }
  
  // If parentCommentId is provided, validate it's a valid string
  if (commentData.parentCommentId && typeof commentData.parentCommentId !== 'string') {
    errors.push('Parent comment ID must be a valid string');
  }
  
  return errors;
};

// Validate place comment
const validatePlaceComment = (commentData) => {
  const errors = [];
  
  if (!commentData.text || commentData.text.trim().length === 0) {
    errors.push('Comment text is required');
  }
  
  if (commentData.text && commentData.text.length > 500) {
    errors.push('Comment must be 500 characters or less');
  }
  
  if (!commentData.placeId) {
    errors.push('Place ID is required');
  }
  
  // If parentCommentId is provided, validate it's a valid string
  if (commentData.parentCommentId && typeof commentData.parentCommentId !== 'string') {
    errors.push('Parent comment ID must be a valid string');
  }
  
  return errors;
};

// Create notification object for Firestore
const createNotification = (notificationData) => {
  const now = new Date().toISOString();
  return {
    userId: notificationData.userId, // Recipient user ID
    type: notificationData.type, // 'place_like', 'place_comment'
    title: notificationData.title,
    body: notificationData.body,
    data: notificationData.data || {}, // Additional data (fromUserId, placeId, etc.)
    read: false,
    archived: false, // Explicitly set archived to false for new notifications
    createdAt: now
  };
};

// Validate notification
const validateNotification = (notificationData) => {
  const errors = [];
  
  if (!notificationData.userId) {
    errors.push('User ID is required');
  }
  
  const validTypes = [
    'place_like',
    'place_comment',
    'new_follower',
    'new_message',
    'connection_request',
    'connection_accepted',
    'activity_reaction',
    'activity_comment',
    'check_in',
    'new_suggestion',
    'moment_tag',
    'circle_invite',
    'store_claim',
    'store_claim_approved',
    'premium_signup',
    'did_you_know'   // low-cadence educational tips (tipsService) — persisted so
                     // a missed push still lives in the Notifications list
  ];
  
  // Every push type the server knows is storable — the hard-coded list above
  // silently dropped any newer type's row (How Are You? invitations never
  // reached the bell, 2026-10-01)
  const { isKnownType } = require('../services/notificationTypes');
  if (!notificationData.type || !(validTypes.includes(notificationData.type) || isKnownType(notificationData.type))) {
    errors.push('Valid notification type is required');
  }
  
  if (!notificationData.title) {
    errors.push('Title is required');
  }
  
  if (!notificationData.body) {
    errors.push('Body is required');
  }
  
  return errors;
};

// PlaceVisit model structure
const createPlaceVisit = (visitData, userId) => {
  const now = new Date().toISOString();
  return {
    userId: userId,
    placeId: visitData.placeId || null,
    placeName: visitData.placeName,
    placeAddress: visitData.placeAddress,
    location: visitData.location || null, // Firestore GeoPoint
    category: visitData.category || null,
    visitedAt: visitData.visitedAt || now,
    duration: visitData.duration || 0, // minutes
    autoDetected: visitData.autoDetected || false,
    reviewed: visitData.reviewed || false,
    dismissed: visitData.dismissed || false,
    addedToCircles: visitData.addedToCircles || [], // circle IDs
    placeData: visitData.placeData || {}, // Cached place details from API
    notes: visitData.notes || null,
    photos: visitData.photos || [],
    createdAt: now,
    updatedAt: now
  };
};

// Validate place visit
const validatePlaceVisit = (visitData) => {
  const errors = [];
  
  if (!visitData.placeName || visitData.placeName.trim().length === 0) {
    errors.push('Place name is required');
  }
  
  if (!visitData.placeAddress || visitData.placeAddress.trim().length === 0) {
    errors.push('Place address is required');
  }
  
  if (visitData.duration && visitData.duration < 0) {
    errors.push('Visit duration cannot be negative');
  }
  
  if (visitData.notes && visitData.notes.length > 1000) {
    errors.push('Notes must be 1000 characters or less');
  }
  
  return errors;
};

// Check-in model
const createCheckIn = (checkInData, userId, userData) => {
  const now = new Date().toISOString();
  const startTime = checkInData.startTime || now;
  
  // Calculate end time based on duration
  let endTime;
  if (checkInData.duration === 'until_leave') {
    // Max 6 hours for "until I leave" option
    endTime = new Date(new Date(startTime).getTime() + 6 * 60 * 60 * 1000).toISOString();
  } else {
    // Optional since 2026-09-16: no pick means "a couple of hours" — the
    // window only decides how long connections see you as here now
    const durationMinutes = parseInt(checkInData.duration) || 120;
    endTime = new Date(new Date(startTime).getTime() + durationMinutes * 60 * 1000).toISOString();
  }
  
  return {
    userId: userId,
    userName: userData.displayName || userData.firstName || 'User',
    userPhoto: userData.profilePicture || null,
    placeId: checkInData.placeId || null,
    placeName: checkInData.placeName,
    placeAddress: checkInData.placeAddress,
    location: checkInData.location || null, // GeoPoint will be created in controller
    placeCategory: checkInData.placeCategory || 'other',
    circleId: checkInData.circleId || null, // if place is from user's circle
    message: checkInData.message || '',
    startTime: startTime,
    endTime: endTime,
    duration: checkInData.duration || '120', // '30', '60', '120', 'until_leave'; absent = 2h default
    
    // Notification settings. A private check-in notifies no one and stays
    // off the feed — it exists only for the owner's own history/stats.
    // Explicitly private, or implicitly: nobody notified and feed off is a
    // personal record and must never leak through "visible to connections"
    isPrivate: checkInData.isPrivate === true
      || (checkInData.showInActivityFeed === false
          && !(checkInData.notifiedGroups || []).length
          && !(checkInData.notifiedUsers || []).length),
    notifiedGroups: checkInData.isPrivate === true ? [] : (checkInData.notifiedGroups || []), // conversation IDs
    notifiedUsers: checkInData.isPrivate === true ? [] : (checkInData.notifiedUsers || []), // individual user IDs

    // Audience tier. null = the historic behaviour (connections see it if it's
    // on the feed). 'innerCircle' narrows it to the owner's Inner Circle list
    // however the feed flag is set, so it can't be widened by accident.
    // 'public' (Wes, 2026-09-25: "some like being public"; shown as
    // "Followers" since 2026-11-02) widens THIS check-in to the owner's
    // followers and connections, past the owner's activity grid.
    audience: checkInData.isPrivate === true
      ? null
      : (['innerCircle', 'public'].includes(checkInData.audience) ? checkInData.audience : null),
    // Which named list, when the person picked one. Absent means any of
    // them, which is what every check-in written before lists existed meant.
    audienceListId: checkInData.isPrivate !== true
      && checkInData.audience === 'innerCircle'
      && typeof checkInData.audienceListId === 'string'
      && checkInData.audienceListId
      ? checkInData.audienceListId
      : null,
    
    // Activity feed visibility
    showInActivityFeed: checkInData.isPrivate === true ? false : checkInData.showInActivityFeed !== false, // default true
    
    // Responses
    responses: [],
    
    active: true,
    createdAt: now,
    updatedAt: now
  };
};

// Validate check-in
const validateCheckIn = (checkInData) => {
  const errors = [];
  
  if (!checkInData.placeName || checkInData.placeName.trim().length === 0) {
    errors.push('Place name is required');
  }
  
  if (!checkInData.placeAddress || checkInData.placeAddress.trim().length === 0) {
    errors.push('Place address is required');
  }
  
  // Recipients are optional (2026-09-16): a check-in with nobody notified is
  // still a feed post, or — with the feed off too — a private record.
  
  // The note can also be a place comment, so it gets comment-sized room
  if (checkInData.message && checkInData.message.length > 500) {
    errors.push('Note must be 500 characters or less');
  }
  
  const validDurations = ['30', '60', '120', 'until_leave'];
  if (checkInData.duration && !validDurations.includes(checkInData.duration)) {
    errors.push('Invalid duration');
  }
  
  return errors;
};

// Create activity reaction object for Firestore
const createActivityReaction = (reactionData) => {
  const now = new Date().toISOString();
  return {
    activityId: reactionData.activityId,
    userId: reactionData.userId,
    userName: reactionData.userName || 'User',
    userPhoto: reactionData.userPhoto || null,
    emoji: reactionData.emoji, // '❤️', '😍', '😂', '😮', '👍', etc.
    createdAt: now
  };
};

// Create activity comment object for Firestore
const createActivityComment = (commentData) => {
  const now = new Date().toISOString();
  return {
    activityId: commentData.activityId,
    userId: commentData.userId,
    userName: commentData.userName || 'User',
    userPhoto: commentData.userPhoto || null,
    text: commentData.text,
    likes: [],
    likesCount: 0,
    parentCommentId: commentData.parentCommentId || null, // For replies
    replyCount: 0,
    createdAt: now
  };
};

// Validate activity reaction
const validateActivityReaction = (reactionData) => {
  const errors = [];
  
  if (!reactionData.activityId || reactionData.activityId.trim().length === 0) {
    errors.push('Activity ID is required');
  }
  
  if (!reactionData.emoji || reactionData.emoji.trim().length === 0) {
    errors.push('Reaction emoji is required');
  }
  
  // Validate emoji is one of the allowed ones (LinkedIn-style reactions)
  const allowedEmojis = ['👍', '❤️', '🎉', '💪', '💡', '😆', '😋'];
  if (!allowedEmojis.includes(reactionData.emoji)) {
    errors.push('Invalid reaction emoji');
  }
  
  return errors;
};

// Validate activity comment
const validateActivityComment = (commentData) => {
  const errors = [];
  
  if (!commentData.activityId || commentData.activityId.trim().length === 0) {
    errors.push('Activity ID is required');
  }
  
  if (!commentData.text || commentData.text.trim().length === 0) {
    errors.push('Comment text is required');
  }
  
  if (commentData.text && commentData.text.length > 500) {
    errors.push('Comment must be 500 characters or less');
  }
  
  return errors;
};

// Validate circle group
const validateCircleGroup = (groupData) => {
  const errors = [];
  
  if (!groupData.name || groupData.name.trim().length === 0) {
    errors.push('Group name is required');
  }
  
  if (!groupData.circleIds || !Array.isArray(groupData.circleIds)) {
    errors.push('Circle IDs must be an array');
  }
  
  if (groupData.circleIds && groupData.circleIds.length < 2) {
    errors.push('A group must contain at least 2 circles');
  }
  
  if (groupData.name && groupData.name.length > 100) {
    errors.push('Group name must be 100 characters or less');
  }
  
  return errors;
};

module.exports = {
  COLLECTIONS,
  createUser,
  createCircle,
  createCircleGroup,
  createPlace,
  createFriendRequest,
  createConnection,
  createCircleShare,
  createSuggestion,
  createComment,
  createCircleComment,
  createPlaceComment,
  createConversation,
  createMessage,
  createMessageRead,
  createNotification,
  createPlaceVisit,
  createCheckIn,
  createActivityReaction,
  createActivityComment,
  createPlaceVideo,
  createUserVideoQuota,
  validateCircle,
  validateCircleGroup,
  validatePlace,
  validateConnection,
  validateCircleShare,
  validateSuggestion,
  validateComment,
  validateCircleComment,
  validatePlaceComment,
  validateConversation,
  validateMessage,
  validateNotification,
  validatePlaceVisit,
  validateCheckIn,
  validateActivityReaction,
  validateActivityComment,
  validatePlaceVideo,
  serializeDoc,
  serializeQuerySnapshot
};