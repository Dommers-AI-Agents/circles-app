// /api/reels — Reels for You (2026-12-15). All signed in.
const express = require('express');
const { protect } = require('../middleware/firebaseAuth');
const controller = require('../controllers/reels/reelsController');

const router = express.Router();
router.use(protect);
router.get('/interests', controller.getInterests);
router.put('/interests', controller.setInterests);
router.get('/feed', controller.getFeed);
router.get('/clip/:videoId', controller.getClip);
router.get('/likes', controller.getLiked);
router.put('/likes/:videoId', controller.likeClip);
router.delete('/likes/:videoId', controller.unlikeClip);
router.post('/events', controller.recordEvents);
// Reels shared from Instagram, TikTok and YouTube (2026-12-19)
router.get('/shared/preview', controller.previewShared);
router.get('/shared/network', controller.networkShared);
router.post('/shared', controller.shareReel);
router.delete('/shared/:key', controller.removeShare);
router.post('/shared/:key/hide', controller.hideShared);
router.post('/shared/:key/report', controller.reportShared);

module.exports = router;
