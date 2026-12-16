// Reels for You (2026-12-15): the person's interests, the next page, and
// their watch events. services/reels/reelFeedService does the work.
const { sendServiceError } = require('../../utils/serviceError');
const reels = require('../../services/reels/reelFeedService');

exports.getInterests = async (req, res) => {
  try {
    res.json({ success: true, data: await reels.getInterests(req.user.uid) });
  } catch (error) {
    sendServiceError(res, error, { log: 'reels interests read failed', fallbackMessage: 'Could not load your interests.' });
  }
};

exports.setInterests = async (req, res) => {
  try {
    res.json({ success: true, data: await reels.setInterests(req.user.uid, req.body || {}) });
  } catch (error) {
    sendServiceError(res, error, { log: 'reels interests save failed', fallbackMessage: 'Could not save your interests.' });
  }
};

exports.getFeed = async (req, res) => {
  try {
    const { lat, lng, cursor, session, limit } = req.query;
    res.json({ success: true, data: await reels.getFeed(req.user.uid, { lat, lng, cursor, session, limit }) });
  } catch (error) {
    sendServiceError(res, error, { log: 'reels feed failed', fallbackMessage: 'Could not load reels.' });
  }
};

exports.recordEvents = async (req, res) => {
  try {
    res.json({ success: true, data: await reels.recordEvents(req.user.uid, req.body || {}) });
  } catch (error) {
    sendServiceError(res, error, { log: 'reels events failed', fallbackMessage: 'Could not save what you watched.' });
  }
};

exports.getClip = async (req, res) => {
  try {
    res.json({ success: true, data: await reels.getSharedClip(req.params.videoId, { fromUserId: req.query.from }) });
  } catch (error) {
    sendServiceError(res, error, { log: 'reels shared clip failed', fallbackMessage: 'Could not load that clip.' });
  }
};

exports.likeClip = async (req, res) => {
  try {
    res.json({ success: true, data: await reels.likeClip(req.user.uid, req.params.videoId) });
  } catch (error) {
    sendServiceError(res, error, { log: 'reels like failed', fallbackMessage: 'Could not save that heart.' });
  }
};

exports.unlikeClip = async (req, res) => {
  try {
    res.json({ success: true, data: await reels.unlikeClip(req.user.uid, req.params.videoId) });
  } catch (error) {
    sendServiceError(res, error, { log: 'reels unlike failed', fallbackMessage: 'Could not remove that heart.' });
  }
};

exports.getLiked = async (req, res) => {
  try {
    res.json({ success: true, data: await reels.likedClips(req.user.uid, { before: req.query.before, limit: req.query.limit }) });
  } catch (error) {
    sendServiceError(res, error, { log: 'reels liked list failed', fallbackMessage: 'Could not load your liked reels.' });
  }
};
