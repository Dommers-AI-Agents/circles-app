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
    const { lat, lng, cursor, session, limit, kinds } = req.query;
    res.json({ success: true, data: await reels.getFeed(req.user.uid, { lat, lng, cursor, session, limit, kinds }) });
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

// MARK: - Shared reels (Wes, 2026-12-19): Instagram, TikTok and YouTube links
// shared to FavCircles, seen by the sharer's network. services/reels/sharedReelService.

const shared = require('../../services/reels/sharedReelService');

exports.previewShared = async (req, res) => {
  try {
    res.json({ success: true, data: await shared.previewReel(req.user.uid, { url: req.query.url }) });
  } catch (error) {
    sendServiceError(res, error, { log: 'shared reel preview failed', fallbackMessage: 'Could not read that reel.' });
  }
};

exports.shareReel = async (req, res) => {
  try {
    const { url, note, visibility, clientMeta } = req.body || {};
    res.json({ success: true, data: await shared.shareReel(req.user.uid, { url, note, visibility, clientMeta }) });
  } catch (error) {
    sendServiceError(res, error, { log: 'shared reel save failed', fallbackMessage: 'Could not share that reel.' });
  }
};

exports.removeShare = async (req, res) => {
  try {
    res.json({ success: true, data: await shared.removeShare(req.user.uid, req.params.key) });
  } catch (error) {
    sendServiceError(res, error, { log: 'shared reel remove failed', fallbackMessage: 'Could not remove your share.' });
  }
};

exports.hideShared = async (req, res) => {
  try {
    res.json({ success: true, data: await shared.hideReel(req.user.uid, req.params.key) });
  } catch (error) {
    sendServiceError(res, error, { log: 'shared reel hide failed', fallbackMessage: 'Could not hide that reel.' });
  }
};

exports.reportShared = async (req, res) => {
  try {
    res.json({ success: true, data: await shared.reportReel(req.user.uid, req.params.key, (req.body || {}).reason) });
  } catch (error) {
    sendServiceError(res, error, { log: 'shared reel report failed', fallbackMessage: 'Could not report that reel.' });
  }
};

exports.networkShared = async (req, res) => {
  try {
    const days = Math.max(1, Math.min(30, Number(req.query.days) || 7));
    const items = await shared.networkSharedReels(req.user.uid, { sinceDays: days, includeOwn: req.query.mine === '1' });
    res.json({ success: true, data: { items, days } });
  } catch (error) {
    sendServiceError(res, error, { log: 'shared reels list failed', fallbackMessage: 'Could not load shared reels.' });
  }
};
