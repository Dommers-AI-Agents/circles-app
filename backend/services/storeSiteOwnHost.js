// backend/services/storeSiteOwnHost.js
//
// A store's OWN design (services/storeSiteDesign: the owner's HTML and CSS)
// is shown on the store's own address only.
//
// The same page used to render wherever /order/<slug> was asked for:
// api.favcircles.com (the admin dashboard's origin), app.favcircles.com (the
// web app's origin, where the signed-in session lives) and the shared
// order.favcircles.com. A page an owner wrote has no business on an origin
// that belongs to someone else's session, however carefully it is cleaned
// (security review 2026-12-18). Anywhere else, a store that has its own
// design answers with a redirect to its own address; a store with the
// standard page is unchanged everywhere.
//
// Pure rules; the page handler (controllers/orders/orderWebController) asks.
const slugs = require('./venueSlugService');

// The same minimum as middleware/storeSiteHost: no key = no store addresses
const MIN_KEY = 24;

/** Whether <slug>.favcircles.com answers at all: the sites Worker's key is configured here. */
const ownHostsWork = (env = process.env) => String(env.SITE_PROXY_KEY || '').length >= MIN_KEY;

/**
 * The store's own address: its own domain once live, else <slug>.favcircles.com.
 * Never the shared ordering host (venueSlugService.pageUrl may be that one,
 * which would send a visitor round in a circle).
 */
const ownSiteUrl = (venue, slug) => (slugs.siteDomainsOn() && venue && venue.siteDomain
  ? `https://${venue.siteDomain}` : slugs.siteUrl(slug));

/**
 * Where a request for a store's page must go instead of being answered
 * here, or null to answer it here.
 * @param {object} p
 * @param {boolean} p.hasDesign    the page about to be sent carries the store's own design (published, or a draft's preview)
 * @param {string|null} p.siteSlug the store whose own address this request came in on (req.siteSlug), if any
 * @param {boolean} p.orderHost    the request is on the shared ordering host (order.favcircles.com)
 * @param {object} p.venue
 * @param {string} p.slug          the store's slug
 * @param {string} [p.search]      the request's query string, "?preview=…" included, kept as is
 */
function designRedirect({ hasDesign, siteSlug = null, orderHost = false, venue, slug, search = '' }, env = process.env) {
  if (!hasDesign || !slug) return null;
  if (siteSlug && siteSlug === slug) return null;
  const query = typeof search === 'string' && search.startsWith('?') ? search : '';
  if (ownHostsWork(env)) return `${ownSiteUrl(venue, slug)}/${query}`;
  // No store addresses on this server: the ordering host is the only address
  // the store has, so its design stays there, and only there
  if (orderHost) return null;
  return `${slugs.orderPageUrl(slug)}${query}`;
}

module.exports = { designRedirect, ownSiteUrl, ownHostsWork };
