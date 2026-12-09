// backend/routes/clipRoutes.js
// Routes backing the iOS App Clip (scan store QR → sign up → get points).

const express = require('express');
const rateLimit = require('express-rate-limit');
const { protect } = require('../middleware/firebaseAuth');
const clipController = require('../controllers/clipController');

const router = express.Router();

// The venue preview is public (the clip runs before the user has an account),
// so rate-limit it tighter than the general API limiter it also sits behind.
// Per address, and a store's guests share its Wi-Fi's one address: 60 locked
// a crowd out after the first few dozen scans (capacity audit, 2026-12-09).
// 600 matches what the sign-in limiter learned on 2026-10-01.
const clipPreviewLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 600,
  message: { success: false, error: 'Too many requests — please try again later.' }
});

router.get('/venue/:code', clipPreviewLimiter, clipController.getVenuePreview);
router.post('/sticker-tap', clipPreviewLimiter, clipController.recordStickerTap);
router.post('/install-converted', protect, clipController.installConverted);
router.post('/device', protect, clipController.registerDevice);
// The steps after the save (2026-11-24): first favorites, and what was finished
router.post('/favorites', protect, clipController.saveFavorites);
router.post('/onboarding', protect, clipController.recordOnboarding);
// A friend's card or profile QR (2026-12-03): who invited them (public), then
// their profile once signed in and connected
router.get('/friend/:userId', clipPreviewLimiter, clipController.getFriendInvite);
router.get('/friend/:userId/profile', protect, clipController.getFriendProfile);

module.exports = router;
