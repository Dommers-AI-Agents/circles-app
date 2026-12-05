// backend/controllers/venues/venueSiteDesignController.js — a store's own
// website design (services/storeSiteDesignService): the owner's assistant
// reads what's there, saves a draft, and the owner publishes it.
const designs = require('../../services/storeSiteDesignService');
const { sendServiceError } = require('../../utils/serviceError');

const fail = (res, error) => sendServiceError(res, error, { log: 'Site design failed', fallbackCode: 'site_design_failed', fallbackMessage: 'That didn’t save. Try again.' });

// @route GET /api/rewards/venues/:venueId/site-design   (the store's team)
exports.get = async (req, res) => {
  try { res.json({ success: true, data: await designs.overview(req.venue, { withHtml: req.query.html !== '0' }) }); } catch (error) { fail(res, error); }
};

// @route PUT /api/rewards/venues/:venueId/site-design/draft
//        body: { designHtml, designCss, fonts: [name], title, description }
exports.saveDraft = async (req, res) => {
  try {
    const b = req.body || {};
    const data = await designs.saveDraft(req.venue, req.user.uid, { html: b.designHtml, css: b.designCss, fonts: b.fonts, title: b.title, description: b.description });
    res.json({ success: true, data });
  } catch (error) { fail(res, error); }
};

// @route POST /api/rewards/venues/:venueId/site-design/publish   body: { version? }
exports.publish = async (req, res) => {
  try {
    const version = (req.body || {}).version;
    if (version !== undefined && version !== null && !(Number.isInteger(version) && version > 0)) {
      return res.status(400).json({ success: false, code: 'bad_version', message: 'version is a whole number from the versions list.' });
    }
    res.json({ success: true, data: await designs.publish(req.venue, req.user.uid, { version: version === undefined ? null : version }) });
  } catch (error) { fail(res, error); }
};

// @route POST /api/rewards/venues/:venueId/site-design/reset   (back to the standard page)
exports.reset = async (req, res) => {
  try { res.json({ success: true, data: await designs.reset(req.venue, req.user.uid) }); } catch (error) { fail(res, error); }
};

// @route POST /api/rewards/venues/:venueId/site-design/images   body: { url }
exports.importImage = async (req, res) => {
  try { res.json({ success: true, data: await designs.importImage(req.venue, req.user.uid, (req.body || {}).url) }); } catch (error) { fail(res, error); }
};
