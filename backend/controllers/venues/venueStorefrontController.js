// backend/controllers/venues/venueStorefrontController.js
// The owner's storefront: menu/services/products, the money buttons, and a
// gallery. Each block is replaced whole on PUT — the editor screens hold the
// full list, so partial merges would only invent ordering bugs.
const { getFirestore } = require('../../config/firebase');
const { STICKER_COLLECTIONS } = require('../../models/StickerModels');
const storefront = require('../../services/venueStorefront');
const { sendServiceError } = require('../../utils/serviceError');
const db = getFirestore();

const save = async (venueId, key, value) => {
  const now = new Date().toISOString();
  await db.collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(venueId)
    .update({ [`storefront.${key}`]: value, 'storefront.updatedAt': now, updatedAt: now });
};

const reply = (req, res, key, value) => {
  const venue = req.venue;
  const merged = { ...venue, storefront: { ...(venue.storefront || {}), [key]: value } };
  res.json({ success: true, data: storefront.ownerStorefront(merged, { isSuperUser: req.user && req.user.isSuperUser === true }) });
};

// @route GET /api/rewards/venues/:venueId/storefront   (owner view)
exports.getStorefront = async (req, res) => {
  // A store gets its web address the first time its owner opens Manage
  // Store (best-effort: the rest of the screen never waits on it)
  try {
    if (!req.venue.slug && (req.venue.isVirtual !== true || (req.venue.onlineStore && req.venue.onlineStore.status))) {
      await require('../../services/venueSlugService').ensureSlug(req.venue)
        .catch((e) => console.warn('Venue slug mint failed:', e.message));
    }
    res.json({ success: true, data: storefront.ownerStorefront(req.venue, { isSuperUser: req.user && req.user.isSuperUser === true }) });
  } catch (error) {
    // Answered, never left hanging
    console.error('❌ Failed to load the store page settings:', error);
    if (!res.headersSent) res.status(500).json({ success: false, error: 'Failed to load storefront' });
  }
};

// @route PUT /api/rewards/venues/:venueId/slug   body: { slug }   (primary owner)
// The store's web address (<slug>.favcircles.com and order.favcircles.com/<slug>). Old addresses keep
// working as redirects.
exports.setSlug = async (req, res) => {
  try {
    if (!req.isPrimaryVenueOwner) {
      return res.status(403).json({ success: false, code: 'owner_only', message: 'Only the store’s owner can change its web address.' });
    }
    const result = await require('../../services/venueSlugService').setSlug(req.venue, (req.body || {}).slug);
    res.json({ success: true, data: result });
  } catch (error) {
    require('../../utils/serviceError').sendServiceError(res, error, { log: 'Slug change failed', fallbackCode: 'slug_failed', fallbackMessage: 'Couldn’t change the web address. Try again.' });
  }
};

// @route PUT /api/rewards/venues/:venueId/storefront/offerings   (Business)
exports.updateOfferings = async (req, res) => {
  try {
    const { value, errors } = storefront.normalizeOfferings(req.body || {});
    if (errors.length) return res.status(400).json({ success: false, error: errors.join('. ') });
    await save(req.venue.venueId, 'offerings', value);
    reply(req, res, 'offerings', value);
  } catch (error) {
    console.error('❌ Failed to update offerings:', error);
    res.status(500).json({ success: false, error: 'Failed to save' });
  }
};

// @route PUT /api/rewards/venues/:venueId/storefront/menu   (Business)
//        body: { sections: [{ id?, name, items: [{ id?, name, price?, description?, tags? }] }], source? }
exports.updateMenu = async (req, res) => {
  try {
    const { value, errors } = storefront.normalizeMenu(storefront.keepItemPhotos(req.body || {}, req.venue.storefront && req.venue.storefront.menu));
    if (errors.length) return res.status(400).json({ success: false, error: errors.join('. ') });
    await save(req.venue.venueId, 'menu', value);
    reply(req, res, 'menu', value);
  } catch (error) {
    console.error('❌ Failed to update menu:', error);
    res.status(500).json({ success: false, error: 'Failed to save' });
  }
};

// @route POST /api/rewards/venues/:venueId/scan   (Business)
//        body: { kind: 'menu' | 'hours' | 'flyer', images: [base64] }
//              or, for a menu, { kind: 'menu', pdf: base64 } (2026-11-01)
//              or { kind: 'menu', url } — the store's menu page, PDF or photo (2026-12-05)
// A draft for the matching editor; nothing is saved (services/scan).
exports.scan = async (req, res) => {
  try {
    const result = await require('../../services/scan').scan({
      kind: (req.body || {}).kind, images: (req.body || {}).images, pdf: (req.body || {}).pdf, url: (req.body || {}).url, venue: req.venue, userId: req.user.uid
    });
    res.json({ success: true, data: result });
  } catch (error) {
    sendServiceError(res, error, { log: 'Venue scan failed', fallbackCode: 'scan_failed', fallbackMessage: 'Couldn\u2019t read that photo. Try again or fill it in by hand.' });
  }
};

// @route PUT /api/rewards/venues/:venueId/storefront/actions   (free)
exports.updateActions = async (req, res) => {
  try {
    const { value, errors } = storefront.normalizeActions(req.body || {});
    if (errors.length) return res.status(400).json({ success: false, error: errors.join('. ') });
    await save(req.venue.venueId, 'actions', value);
    reply(req, res, 'actions', value);
  } catch (error) {
    console.error('❌ Failed to update actions:', error);
    res.status(500).json({ success: false, error: 'Failed to save' });
  }
};

// @route PUT /api/rewards/venues/:venueId/storefront/site   (the store's team)
//        body: { headline, tagline, hide: [section], first: section|null }
// The owner's choices about the store's website; replaced whole.
exports.updateSite = async (req, res) => {
  try {
    const { value, errors } = storefront.normalizeSite(req.body || {});
    if (errors.length) return res.status(400).json({ success: false, error: errors.join('. ') });
    await save(req.venue.venueId, 'site', value);
    reply(req, res, 'site', value);
  } catch (error) {
    console.error('❌ Failed to update the site:', error);
    res.status(500).json({ success: false, error: 'Failed to save' });
  }
};

// @route PUT /api/rewards/venues/:venueId/storefront/gallery   (Business)
//        body: { photos: [{ photoId?, url, caption? }] }
exports.updateGallery = async (req, res) => {
  try {
    const { value, errors } = storefront.normalizeGallery((req.body || {}).photos);
    if (errors.length) return res.status(400).json({ success: false, error: errors.join('. ') });
    await save(req.venue.venueId, 'gallery', value);
    reply(req, res, 'gallery', value);
  } catch (error) {
    console.error('❌ Failed to update gallery:', error);
    res.status(500).json({ success: false, error: 'Failed to save' });
  }
};
