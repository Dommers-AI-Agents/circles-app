// backend/routes/featureRequestRoutes.js — "FavCircles can't do that yet"
// (services/featureRequests). Mounted at /api/feature-requests.
const express = require('express');
const { protect } = require('../middleware/firebaseAuth');
const { perUserLimit } = require('../middleware/security');
const { sendServiceError } = require('../utils/serviceError');

const router = express.Router();
router.use(protect);

// body: { text, goal?, assistant?, venueId? }
router.post('/', perUserLimit({ bucket: 'feature-request', windowMs: 24 * 60 * 60 * 1000, max: 20, message: 'That’s a lot of requests for one day. Email wesley@favcircles.com with the rest.' }), async (req, res) => {
  try {
    const made = await require('../services/featureRequests').submit(req.user, req.body || {});
    res.status(201).json({ success: true, data: { ...made, message: 'FavCircles has been told. A person reads every request, and we’ll follow up by email when it’s built or if we have a question.' } });
  } catch (error) { sendServiceError(res, error, { log: 'Feature request failed', fallbackMessage: 'Couldn’t send that. Try again.' }); }
});

module.exports = router;
