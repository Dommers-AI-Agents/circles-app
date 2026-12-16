// backend/controllers/billingController.js — FavCircles Business by card
// (services/businessBilling). For owners working outside the iPhone app; the
// app itself never links here.
const { getFirestore } = require('../config/firebase');
const { sendServiceError, ServiceError } = require('../utils/serviceError');
const { STICKER_COLLECTIONS } = require('../models/StickerModels');
const { escapeHtml } = require('../utils/text');
const billing = require('../services/businessBilling');

const fail = (res, error, log) => sendServiceError(res, error, { log, fallbackMessage: 'That didn’t work. Try again.' });

async function ownedVenue(req) {
  const venueId = String((req.body && req.body.venueId) || req.query.venueId || '');
  if (!venueId) throw new ServiceError(400, 'no_store', 'Say which store this is for.');
  const doc = await getFirestore().collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(venueId).get();
  if (!doc.exists) throw new ServiceError(404, 'store_not_found', 'That store wasn’t found.');
  return { venueId: doc.id, ...doc.data() };
}

// @route GET /api/billing/business
exports.status = async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: billing.view(req.user) });
  } catch (error) { fail(res, error, 'Business billing status failed'); }
};

// @route POST /api/billing/business/checkout   body: { venueId }
exports.checkout = async (req, res) => {
  try {
    res.json({ success: true, data: await billing.checkoutLink(req.user, await ownedVenue(req)) });
  } catch (error) { fail(res, error, 'Business checkout failed'); }
};

// @route POST /api/billing/business/cancel
exports.cancel = async (req, res) => {
  try { res.json({ success: true, data: await billing.cancel(req.user) }); } catch (error) { fail(res, error, 'Business cancel failed'); }
};

// @route POST /api/billing/business/resume
exports.resume = async (req, res) => {
  try { res.json({ success: true, data: await billing.resume(req.user) }); } catch (error) { fail(res, error, 'Business resume failed'); }
};

// @route POST /api/billing/business/portal
exports.portal = async (req, res) => {
  try { res.json({ success: true, data: await billing.portalLink(req.user) }); } catch (error) { fail(res, error, 'Business portal failed'); }
};

const page = (title, lines) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title><meta name="robots" content="noindex">
<style>body{margin:0;font:17px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;color:#1A202C;background:linear-gradient(135deg,#667eea,#764ba2);min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box}
.card{background:#fff;border-radius:20px;max-width:520px;padding:32px;box-shadow:0 16px 40px rgba(0,0,0,.25)}h1{font-size:26px;margin:0 0 12px;color:#553C9A}p{margin:0 0 12px}a{color:#553C9A;font-weight:600}</style></head>
<body><div class="card"><h1>${escapeHtml(title)}</h1>${lines.map((l) => `<p>${l}</p>`).join('')}</div></body></html>`;

// @route GET /api/billing/business/done?session_id=…   (the page Stripe sends the owner back to; public)
exports.done = async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex');
  try {
    if (req.query.cancelled) {
      return res.send(page('No charge was made', ['You left the payment page, so FavCircles Business wasn’t started.', 'When you’re ready, ask your AI assistant for the link again.']));
    }
    const result = await billing.finishCheckout(req.query.session_id);
    if (!result.complete) return res.send(page('Payment not finished', ['The payment didn’t complete, so nothing was charged.', 'Ask your AI assistant for the link again to retry.']));
    if (!result.applied) {
      return res.send(page('Payment received', ['Thanks. We couldn’t switch FavCircles Business on automatically for this account, so a person will look at it today.', 'Questions: <a href="mailto:wesley@favcircles.com">wesley@favcircles.com</a>']));
    }
    res.send(page('You’re on FavCircles Business', ['Your store is going live. Go back to your AI assistant and say <b>“check my store setup”</b> to see what’s next: taking payments, your own domain, your first announcement.', 'A receipt is on its way by email. You can cancel anytime by asking your assistant.']));
  } catch (error) {
    console.error('Business checkout return failed:', error.message);
    res.status(error.status === 404 ? 404 : 500).send(page('We couldn’t confirm that payment', ['If you were charged, FavCircles Business will switch on within a few minutes. If it doesn’t, email <a href="mailto:wesley@favcircles.com">wesley@favcircles.com</a>.']));
  }
};
