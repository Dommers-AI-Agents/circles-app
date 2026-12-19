// backend/controllers/network/searchReportController.js
// The app tells us how a search went (services/search/searchReports); never fails the app.
const searchReports = require('../../services/search/searchReports');

// @route POST /api/network/search-report { query, counts:{own,network,catalog,apple,people}, tapped, tappedName }
exports.record = async (req, res) => {
  try {
    await searchReports.record(req.body, { user: req.user || {} });
  } catch (error) {
    console.error('[search-report] not recorded:', error.message);
  }
  res.json({ success: true });
};
