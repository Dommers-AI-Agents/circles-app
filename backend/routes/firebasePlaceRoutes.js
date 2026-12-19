// backend/routes/firebasePlaceRoutes.js
const express = require('express');
const { sendServiceError } = require('../utils/serviceError');
const {
  getPlacesByCircleId,
  getPlace,
  createPlace,
  updatePlace,
  deletePlace,
  updatePlaceAddress,
  addExistingPlaceToCircle,
  movePlace,
  getPlacesByMultipleCircles,
  getMySaveOfVenue,
  getMyPlacesForCheckIn
} = require('../controllers/places/placeController');
const {
  likePlace,
  getPlaceLikes,
  getPlaceSavers,
  getPlaceComments,
  addPlaceComment,
  deletePlaceComment,
  editPlaceComment,
  likeComment,
  addPlaceCommentReply,
  getPlaceCommentReplies,
  trackPlaceView
} = require('../controllers/places/placeSocialController');
const {
  refreshPlaceFromGoogle,
  flagPlaceInfo,
  getUnresolvedPlaces,
  getPlacesNeedingPhoto,
  setPlacePhotoFallback,
  resolveImportedPlace,
  migrateGooglePhotosToFirebase
} = require('../controllers/places/placeVenueMaintenanceController');
const {
  followPlace,
  unfollowPlace,
  turnOnPlaceAlerts,
  turnOffPlaceAlerts,
  getPlaceFollowers
} = require('../controllers/placeFollowController');
const { protect } = require('../middleware/firebaseAuth');
const { perUserLimit } = require('../middleware/security');

const router = express.Router();

// Apply auth middleware to all routes
router.use(protect);

// Place routes
router.route('/')
  // per-account ceiling: invisible to people, a wall for scripts (security audit 2026-10-01)
  .post(perUserLimit({ bucket: 'place-create', windowMs: 86400000, max: 300 }), createPlace);

// Batch endpoint for fetching places from multiple circles
router.route('/batch')
  .post(getPlacesByMultipleCircles);

// Own saves near photo spots (share sheet, 2026-12-19)
router.route('/my-saves-near')
  .post(require('../controllers/places/placeController').mySavesNearSpots);

// Get all user's places for check-in
router.route('/my-places')
  .get(getMyPlacesForCheckIn);

// The caller's own save of a venue (by canonical/global place id) — powers
// per-save actions while viewing another user's copy of the venue
router.route('/my-save/:globalPlaceId')
  .get(getMySaveOfVenue);

// Own places awaiting on-device location resolution (background import queue)
router.route('/unresolved')
  .get(getUnresolvedPlaces);

// Own imported places without a photo (background Look Around fallback queue)
router.route('/needs-photo')
  .get(getPlacesNeedingPhoto);

// Migration endpoint for Google API photos
// Rewrites every place's photos: super-users only (it had no check at all)
router.route('/migrate-photos')
  .post((req, res, next) => (req.user && req.user.isSuperUser === true
    ? next()
    : res.status(403).json({ success: false, message: 'Super-users only' })), migrateGooglePhotosToFirebase);

// GET /search retired 2026-10-29: case-sensitive, platform-wide, filtered
// after its limit. Home search uses /network/places/search + /places/global/search.

// More specific routes before generic :id route
// Billed Google Places calls: 30 per account per day across all instances
// (security audit 2026-10-01; no current client calls this route)
router.route('/:id/refresh-google')
  .post(perUserLimit({ bucket: 'refresh-google', windowMs: 24 * 60 * 60 * 1000, max: 30 }), refreshPlaceFromGoogle);

router.route('/:id/update-address')
  .put(updatePlaceAddress);

// Stamp on-device Apple resolution onto an unmapped import
router.route('/:id/resolve')
  .put(resolveImportedPlace);

// Attach an on-device Apple Look Around snapshot as an import's photo
router.route('/:id/photo-fallback')
  .put(setPlacePhotoFallback);

// The place's Google photo as the default for a save made without one
router.route('/:id/default-photo')
  .post(require('../controllers/places/placeVenueMaintenanceController').setDefaultGooglePhoto);

router.route('/:id/flag')
  .post(flagPlaceInfo);

router.route('/:id/like')
  .post(likePlace);

router.route('/:id/likes')
  .get(getPlaceLikes);

router.route('/:id/savers')
  .get(getPlaceSavers);

router.route('/:id/follow')
  .post(followPlace)
  .delete(unfollowPlace);
// The bell: a follower's opt-in to the store's alerts
router.route('/:id/follow/alerts')
  .post(turnOnPlaceAlerts)
  .delete(turnOffPlaceAlerts);

router.route('/:id/followers')
  .get(getPlaceFollowers);

router.route('/:id/comments')
  .get(getPlaceComments)
  .post(addPlaceComment);

router.route('/:placeId/comments/:commentId')
  .patch(editPlaceComment)
  .delete(deletePlaceComment);

router.route('/:placeId/comments/:commentId/like')
  .post(likeComment);

// Comment reply routes
router.route('/:id/comments/:commentId/replies')
  .get(getPlaceCommentReplies)
  .post(addPlaceCommentReply);

router.route('/:id/add-to-circle/:circleId')
  .post(addExistingPlaceToCircle);

router.route('/:id/track-view')
  .post(trackPlaceView);

router.route('/:id/move')
  .post(movePlace);

// Mark place as viewed
router.route('/:id/mark-viewed')
  .post(async (req, res) => {
    try {
      const userId = req.user.firebaseDocId || req.user.uid;
      const { id: placeId } = req.params;
      const { circleId } = req.body;
      
      const activityService = require('../services/activityService');
      await activityService.markPlaceAsViewed(userId, placeId, circleId);
      
      res.status(200).json({
        success: true,
        message: 'Place marked as viewed'
      });
    } catch (error) {
      sendServiceError(res, error, { log: 'Error marking place as viewed', fallbackMessage: 'Failed to mark place as viewed' });
    }
  });

router.route('/:id')
  .get(getPlace)
  .put(updatePlace)
  .delete(deletePlace);

module.exports = router;