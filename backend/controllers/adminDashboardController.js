// backend/controllers/adminDashboardController.js
//
// Read-only JSON for the admin dashboard (public/admin/index.html).
// Mounted behind protect + super-user in routes/adminDashboardRoutes.js.
const analytics = require('../services/adminAnalytics');
const { sendServiceError } = require('../utils/serviceError');
const { serializeDates } = require('../utils/wireDates');

const handle = (fn) => async (req, res) => {
  try {
    const body = await fn(req);
    if (body === null) return res.status(404).json({ success: false, message: 'Not found' });
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, ...serializeDates(body) });
  } catch (error) {
    return sendServiceError(res, error, { log: '📊 Admin dashboard error', fallbackMessage: 'Could not load the dashboard data' });
  }
};

exports.me = handle(async (req) => ({ admin: { id: req.user.uid, name: req.user.displayName || req.user.email || 'Admin' } }));
exports.overview = handle((req) => analytics.overview(req.query));
exports.people = handle((req) => analytics.people(req.query));
exports.person = handle((req) => analytics.person(String(req.params.id), req.user.uid));
exports.money = handle((req) => analytics.money(req.query));
exports.messaging = handle((req) => analytics.messaging(req.query));
// Daily activity: per-day counts, people next to Favvy (FavCircles' own account)
exports.daily = handle((req) => analytics.daily(req.query));
// Email delivery: live login check of both routes + per-day outcomes
exports.emailHealth = handle(() => require('../services/emailHealth').dashboard({ days: 14 }));
// Reels for You: is the feed's feedback good or poor (services/adminAnalytics/reels)
exports.reels = handle((req) => require('../services/adminAnalytics/reels').report({ fresh: req.query.fresh === 'true' }));
// Search: what people looked for and didn't find (services/search/searchReports)
exports.search = handle((req) => require('../services/search/searchReports').report({ days: Math.min(90, Math.max(1, parseInt(req.query.days, 10) || 14)) }));
// Web visitors: our own tracker on every web page (services/webAnalytics)
exports.webVisitors = handle((req) => require('../services/webAnalytics').report({ days: req.query.days === 'all' ? 'all' : parseInt(req.query.days, 10) || 30, fresh: req.query.fresh === 'true' }));
// Security watchdog (services/securityWatch): what was refused, by whom
exports.security = handle(async (req) => {
  const watch = require('../services/securityWatch');
  const rules = require('../services/securityWatch/rules');
  const days = Math.min(90, Math.max(1, parseInt(req.query.days, 10) || 7));
  const events = await watch.eventsSince(require('../config/firebase').getFirestore(), Date.now() - days * 24 * rules.HOUR_MS);
  const summary = rules.summarize(events);
  return {
    days,
    total: summary.total,
    urgent: summary.kinds.filter((k) => rules.KINDS[k.kind].urgent).reduce((sum, k) => sum + k.count, 0),
    kinds: summary.kinds.map((k) => ({ ...k, label: rules.KINDS[k.kind].label, meaning: rules.KINDS[k.kind].meaning, urgent: rules.KINDS[k.kind].urgent === true })),
    recent: events.slice(0, 100).map((e) => ({
      at: e.at, kind: e.kind, label: rules.KINDS[e.kind] ? rules.KINDS[e.kind].label : e.kind, urgent: e.urgent === true,
      who: rules.sourceOf(e), ip: e.ip || null, path: e.path || null, count: e.count || 1,
      detail: e.detail ? Object.entries(e.detail).map(([key, value]) => `${key}: ${value}`).join(' · ') : ''
    }))
  };
});
exports.emailEngagement = handle((req) => require('../services/emailEngagementReport').dashboard({ days: Math.min(90, Math.max(7, parseInt(req.query.days, 10) || 30)) }));
// Instagram queue (services/instagramPublisher.js): see it, pause/approve a
// post, or post the next one now
const instagram = () => require('../services/instagramPublisher').createPublisher();
exports.instagram = handle(() => instagram().dashboard());
exports.instagramStatus = async (req, res) => {
  try {
    res.json({ success: true, ...(await instagram().setStatus(req.params.id, (req.body || {}).status)) });
  } catch (error) {
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : 'Could not update the post' });
  }
};
exports.instagramPostNow = async (req, res) => {
  try {
    const result = await instagram().publishNext({ force: true });
    res.status(result.posted ? 200 : 409).json({ success: !!result.posted, ...result, message: result.posted ? 'Posted' : (result.error || result.reason) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Places saved without a Google or Apple Maps match wait here
// (services/placeApproval): approve to make them public, reject to keep them
// private to the people who saved them
exports.salesKit = handle(() => ({ sections: require('../config/salesKit').SALES_KIT }));
exports.placeApprovals = handle(async () => ({ places: await require('../services/placeApproval').listPending() }));
exports.placeDecision = async (req, res) => {
  try {
    const decision = (req.body || {}).decision === 'approve' ? 'approved' : (req.body || {}).decision === 'reject' ? 'rejected' : null;
    res.json({ success: true, ...(await require('../services/placeApproval').decide(req.params.id, decision, req.user.uid)) });
  } catch (error) {
    sendServiceError(res, error, { log: 'Place approval failed', fallbackMessage: 'Could not update the place' });
  }
};

// Online stores to approve, domains to register, and what people asked their
// AI assistant for that FavCircles can't do yet (Wes, 2026-12-16)
const onlineStores = () => require('../services/onlineStore/onlineStoreService');
const domainRequests = () => require('../services/onlineStore/domainRequests');
const featureRequests = () => require('../services/featureRequests');
exports.requests = handle(async () => {
  const [pending, approved, domains, features] = await Promise.all([
    onlineStores().listForReview({ status: 'pending' }), onlineStores().listForReview({ status: 'approved' }),
    domainRequests().list(), featureRequests().list()
  ]);
  return { onlineStores: { pending, approved }, domainRequests: domains, featureRequests: features };
});
exports.onlineStoreDecision = handle(async (req) => ({ store: await onlineStores().decide(req.params.id, (req.body || {}).decision, { adminUid: req.user.uid, reason: (req.body || {}).reason || null }) }));
exports.domainRequestStatus = handle(async (req) => ({ request: await domainRequests().setStatus(req.params.id, { status: (req.body || {}).status, note: (req.body || {}).note || null, adminUid: req.user.uid }) }));
exports.featureRequestStatus = handle(async (req) => ({ request: await featureRequests().setStatus(req.params.id, { status: (req.body || {}).status, note: (req.body || {}).note || null, tellThem: (req.body || {}).tellThem === true, adminUid: req.user.uid }) }));

// Friend coins (Wes, 2026-12-05): a 3D-printed coin for an early power user
// (services/scanActionService friendCoin). Make one, list them, switch one off.
const scanActions = () => require('../services/scanActionService');
exports.friendCoins = handle(async (req) => ({ coins: await scanActions().listFriendCoins(req.query.userId || null) }));
exports.createFriendCoin = handle(async (req) => ({ coin: await scanActions().createFriendCoin(req.user, req.body || {}) }));
exports.setFriendCoinActive = handle(async (req) => ({ coin: await scanActions().setFriendCoinActive(req.params.code, (req.body || {}).active === true) }));
