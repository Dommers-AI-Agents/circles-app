// backend/routes/networkRoutes.js
const express = require('express');
const {
  getSharedCircles,
  getCirclesSharedWithMe,
  getMyNetworkCircles,
  getUsersWithCircles,
  getUserCircles
} = require('../controllers/circleSharingController');
const { getNetworkPlacesInViewport, searchNetworkPlaces } = require('../controllers/networkPlacesController');
const lovedPlaces = require('../controllers/network/lovedPlacesController');
const searchReport = require('../controllers/network/searchReportController');
const { protect } = require('../middleware/firebaseAuth');

const router = express.Router();

// Apply authentication middleware to all routes
router.use(protect);

// Get network places within a map viewport (center + radius)
router.route('/places/viewport')
  .get(getNetworkPlacesInViewport);

// How a finished search went, for the admin dashboard's Search tab (no user id kept)
router.post('/search-report', searchReport.record);

// Network saves whose venue name matches the typed text (home search)
router.route('/places/search')
  .get(searchNetworkPlaces);

// Network overview routes
router.route('/shared-circles')
  .get(getSharedCircles);

// Get circles that others have shared with me (editable)
router.route('/circles-shared-with-me')
  .get(getCirclesSharedWithMe);

// Get all circles from my network connections with myNetwork privacy
router.route('/my-network-circles')
  .get(getMyNetworkCircles);

// Get connected users with their circle counts
router.route('/users-with-circles')
  .get(getUsersWithCircles);

// Get circles for a specific connected user
router.route('/user-circles/:userId')
  .get(getUserCircles);

// Places two or more of your connections saved (My Network → Discover)
router.get('/loved-places', protect, lovedPlaces.list);
router.get('/loved-places/nearby', protect, lovedPlaces.nearby);

module.exports = router;