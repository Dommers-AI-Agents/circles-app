// backend/routes/globalPlaceRoutes.js
// Routes for global place management

const express = require('express');
const requireSuperUser = require('../middleware/requireSuperUser');
const router = express.Router();
const { protect } = require('../middleware/firebaseAuth');
const { perUserLimit } = require('../middleware/security');
const webVenueSearch = require('../services/webVenueSearch');
const { sendServiceError } = require('../utils/serviceError');
const beerCatalog = require('../services/beer/beerCatalogService');

const {
  getGlobalPlace,
  matchGlobalPlace,
  searchGlobalPlaces,
  createOrGetGlobalPlace,
  createUserPlaceRelation,
  addPublicReview,
  uploadPlaceMedia,
  getUserPlaceRelation,
  updateUserPlaceRelation,
  getPhotosDebug
} = require('../controllers/globalPlaceController');

// All routes require authentication
router.use(protect);

// Venue search for the web app's Add Place (no MapKit in a browser): Photon /
// OpenStreetMap, cached and polite (services/webVenueSearch). This router is
// mounted before firebasePlaceRoutes, so '/:id' there never sees it. The
// per-account limit is the fleet-wide one (perUserLimit), not an
// in-memory express-rate-limit that each instance counts on its own.
router.get('/web-search', perUserLimit({ bucket: 'web-venue-search', windowMs: 3600000, max: 300 }), async (req, res) => {
  try {
    const data = await webVenueSearch.searchVenues({ q: req.query.q, lat: req.query.lat, lng: req.query.lng });
    res.status(200).json({ success: true, data, attribution: webVenueSearch.ATTRIBUTION });
  } catch (error) {
    sendServiceError(res, error, { log: 'web venue search', fallbackMessage: 'Place search failed. Please try again.' });
  }
});

// What's on tap now at a place (Brew Journal): the place page's "On tap now"
// section. Read from the memory-cached tap list (services/beer/beerCatalogService).
router.get('/global/:placeId/taps', async (req, res) => {
  try {
    const { taps, changedAt, source } = await beerCatalog.tapsAt(req.params.placeId);
    res.status(200).json({ success: true, data: { taps, onTapCount: taps.length, changedAt, source } });
  } catch (error) {
    sendServiceError(res, error, { log: 'place taps', fallbackMessage: 'Could not load what’s on tap.' });
  }
});

// Global place routes
router.route('/global/search')
  .get(perUserLimit({ bucket: 'global-search', windowMs: 3600000, max: 600 }), searchGlobalPlaces);

// Literal segment — must be declared before '/global/:placeId'
router.route('/global/match')
  .get(matchGlobalPlace);

router.route('/global')
  .post(createOrGetGlobalPlace);

// A place tapped in search becomes a venue (find, or make once and fill from Google)
router.post('/global/lookup', perUserLimit({ bucket: 'venue-lookup', windowMs: 3600000, max: 120 }), async (req, res) => {
  try {
    const result = await require('../services/venueLookupService').lookupVenue(req.body || {});
    res.status(result.created ? 201 : 200).json({ success: true, data: result });
  } catch (error) {
    sendServiceError(res, error, { log: '❌ [VenueLookup] failed', fallbackMessage: 'Could not look up this place' });
  }
});

router.route('/global/:placeId')
  .get(getGlobalPlace);

// Debug route for photos
// A debugging dump of a venue's photo pool (uploader ids, private entries):
// super-users only (security audit 2026-12-18; it needed only a login)
router.route('/global/:placeId/photos-debug')
  .get(requireSuperUser, getPhotosDebug);

// User-place relationship routes
router.route('/global/:placeId/relations')
  .post(createUserPlaceRelation);

router.route('/global/:placeId/relations/:relationId')
  .put(updateUserPlaceRelation);

router.route('/global/:placeId/user-relation')
  .get(getUserPlaceRelation);

// Public content routes
router.route('/global/:placeId/reviews')
  .post(addPublicReview);

router.route('/global/:placeId/media')
  .post(uploadPlaceMedia);

// Import deleteUserPhoto from globalPlaceController
const { deleteUserPhoto } = require('../controllers/globalPlaceController');

router.route('/global/:placeId/media/:photoId')
  .delete(deleteUserPhoto);

// Like endpoints for Global Place uploads
// One photo library per place: owner/manager/super-user arrange it
router.route('/global/:placeId/photos/order')
  .put(require('../controllers/globalPlaceController').reorderPlacePhotos);
router.route('/global/:placeId/photos/cover')
  .put(require('../controllers/globalPlaceController').setPlaceCoverPhoto);

// Shared details: store team / super-user, one path (venueDetailsService)
router.route('/global/:placeId/details')
  .patch(require('../controllers/globalPlaceController').updatePlaceDetails);

router.route('/global/:placeId/media/:photoId/like')
  .post(require('../controllers/globalPlaceController').likeGlobalPlaceUpload)
  .delete(require('../controllers/globalPlaceController').unlikeGlobalPlaceUpload);

module.exports = router;