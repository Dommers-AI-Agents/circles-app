// backend/controllers/users/ownActivityController.js
// The profile's Activity tab: the signed-in user's own history and the
// month's summary. Owner only — there is no way to ask for someone else's.
const ownActivity = require('../../services/ownActivity');
const { clampPagination } = require('../../utils/pagination');
const { sendServiceError } = require('../../utils/serviceError');

// @route GET /api/users/me/activity?filter=all|checkins|places|moments|sent|social&cursor=<iso>&limit=30
exports.list = async (req, res) => {
  try {
    const { limit } = clampPagination(req.query, { defaultLimit: 30, maxLimit: 100 });
    const page = await ownActivity.list({ userId: req.user.uid, filter: String(req.query.filter || 'all'), cursor: req.query.cursor || null, limit,
      cards: req.query.cards === '1',
      // Builds from 2026-12-18 send order=smart ("One card per place" on) or
      // order=recent; older builds send nothing and keep one row per visit
      foldVisits: req.query.order === 'smart' });
    res.json({ success: true, ...page });
  } catch (error) {
    sendServiceError(res, error, { log: '[own-activity] list failed', fallbackMessage: 'Could not load your activity' });
  }
};

// @route GET /api/users/me/activity/history?months=12&timezone=America/New_York
exports.history = async (req, res) => {
  try {
    const months = parseInt(req.query.months, 10) || 12;
    const history = await ownActivity.history({ userId: req.user.uid, months, timezone: String(req.query.timezone || 'UTC') });
    res.json({ success: true, ...history });
  } catch (error) {
    sendServiceError(res, error, { log: '[own-activity] history failed', fallbackMessage: 'Could not load your months' });
  }
};

// @route GET /api/users/me/activity/summary?month=YYYY-MM&timezone=America/New_York
exports.summary = async (req, res) => {
  try {
    const summary = await ownActivity.summary({ userId: req.user.uid, month: req.query.month, timezone: String(req.query.timezone || 'UTC') });
    res.json({ success: true, summary });
  } catch (error) {
    sendServiceError(res, error, { log: '[own-activity] summary failed', fallbackMessage: 'Could not load your month' });
  }
};
