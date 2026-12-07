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
