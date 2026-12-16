// backend/routes/billingRoutes.js — FavCircles Business by card. Mounted at /api/billing.
const express = require('express');
const { protect } = require('../middleware/firebaseAuth');
const { perUserLimit } = require('../middleware/security');
const c = require('../controllers/billingController');

const router = express.Router();

// Where Stripe sends the owner back to: no sign-in, the session id is the proof
router.get('/business/done', c.done);

router.use(protect);
const limit = perUserLimit({ bucket: 'business-billing', windowMs: 60 * 60 * 1000, max: 20, message: 'Too many tries. Wait an hour, or email wesley@favcircles.com.' });
router.get('/business', c.status);
router.post('/business/checkout', limit, c.checkout);
router.post('/business/cancel', limit, c.cancel);
router.post('/business/resume', limit, c.resume);
router.post('/business/portal', limit, c.portal);

module.exports = router;
