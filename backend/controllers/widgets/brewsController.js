// backend/controllers/widgets/brewsController.js — Brew Journal (beer widget).
//
// RULE (Wes, 2026-10-01, re-confirmed 2026-12-07): nothing about beer or any
// alcohol ever goes to the home Activity feed. Social stays inside the widget.
// Never call createActivity / services/activity/* from here.
const catalog = require('../../services/beer/beerCatalogService');
const { sendServiceError } = require('../../utils/serviceError');

const fail = (res, error) => sendServiceError(res, error, {
  log: '[brews] request failed', fallbackCode: 'brews_failed', fallbackMessage: 'Something went wrong loading beers.'
});

exports.venues = async (req, res) => {
  try { res.json({ success: true, venues: await catalog.tapVenues() }); } catch (e) { fail(res, e); }
};

exports.taps = async (req, res) => {
  try { res.json({ success: true, ...(await catalog.tapsAt(req.params.placeId)) }); } catch (e) { fail(res, e); }
};

exports.beer = async (req, res) => {
  try { res.json({ success: true, ...(await catalog.beer(req.params.beerId)) }); } catch (e) { fail(res, e); }
};

exports.search = async (req, res) => {
  try { res.json({ success: true, beers: await catalog.search(String(req.query.q || '').slice(0, 80)) }); } catch (e) { fail(res, e); }
};

// ---- Entry: resolve a typed beer, a barcode, a label photo ----
const resolver = require('../../services/beer/beerResolveService');
const labelReader = require('../../services/beer/beerLabelReader');
const ratings = require('../../services/beer/brewsRatingsService');

exports.resolve = async (req, res) => {
  const body = req.body || {};
  try { res.json({ success: true, beer: await resolver.resolve(body, { upc: body.upc || null }) }); } catch (e) { fail(res, e); }
};

exports.upc = async (req, res) => {
  try { res.json({ success: true, ...(await resolver.lookupUpc(req.params.upc)) }); } catch (e) { fail(res, e); }
};

exports.scan = async (req, res) => {
  try { res.json({ success: true, ...(await labelReader.scan({ images: (req.body || {}).images, userId: req.user.uid })) }); } catch (e) { fail(res, e); }
};

// ---- Ratings and their social life (inside the widget only) ----
exports.saveRating = async (req, res) => {
  try { res.json({ success: true, ...(await ratings.save({ userId: req.user.uid, entryId: req.params.entryId, input: req.body || {} })) }); } catch (e) { fail(res, e); }
};

exports.deleteRating = async (req, res) => {
  try { res.json({ success: true, ...(await ratings.remove({ userId: req.user.uid, entryId: req.params.entryId })) }); } catch (e) { fail(res, e); }
};

exports.feed = async (req, res) => {
  try { res.json({ success: true, ...(await ratings.feed(req.user.uid, { before: req.query.before || null })) }); } catch (e) { fail(res, e); }
};

exports.beerRatings = async (req, res) => {
  try { res.json({ success: true, ...(await ratings.forBeer(req.user.uid, req.params.beerId)) }); } catch (e) { fail(res, e); }
};

exports.rating = async (req, res) => {
  try { res.json({ success: true, rating: await ratings.rating(req.params.ratingId, req.user.uid) }); } catch (e) { fail(res, e); }
};

exports.cheer = async (req, res) => {
  try { res.json({ success: true, ...(await ratings.cheer({ ratingId: req.params.ratingId, userId: req.user.uid, on: req.method !== 'DELETE' })) }); } catch (e) { fail(res, e); }
};

exports.comments = async (req, res) => {
  try { res.json({ success: true, comments: await ratings.comments(req.params.ratingId, req.user.uid) }); } catch (e) { fail(res, e); }
};

exports.addComment = async (req, res) => {
  try { res.status(201).json({ success: true, ...(await ratings.addComment({ ratingId: req.params.ratingId, userId: req.user.uid, text: (req.body || {}).text })) }); } catch (e) { fail(res, e); }
};

exports.deleteComment = async (req, res) => {
  try { res.json({ success: true, ...(await ratings.deleteComment({ commentId: req.params.commentId, userId: req.user.uid })) }); } catch (e) { fail(res, e); }
};

exports.report = async (req, res) => {
  const { ratingId, commentId, reason, details } = req.body || {};
  try { res.json({ success: true, ...(await ratings.report({ userId: req.user.uid, ratingId, commentId, reason, details })) }); } catch (e) { fail(res, e); }
};
