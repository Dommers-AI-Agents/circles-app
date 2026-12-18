// backend/controllers/orders/orderWebController.js — the public ordering
// page and its guest endpoints (services/orders/webOrderService). Mounted
// at /order on the API host; the order.favcircles.com host is rewritten
// onto the same paths in server.js, so links use `base` to fit either.
const web = require('../../services/orders/webOrderService');
const pages = require('../../views/orderPage');
const slugs = require('../../services/venueSlugService');
const siteDesigns = require('../../services/storeSiteDesignService');
const designRules = require('../../services/storeSiteDesign');
const { sendServiceError } = require('../../utils/serviceError');

const fail = (res, error) => sendServiceError(res, error, { log: 'Web order failed', fallbackCode: 'order_failed', fallbackMessage: 'Something went wrong with that order. Try again.' });
const baseFor = (req) => (req.orderHost ? '' : '/order');
// The address this request was asked at: a store's own host, the ordering host, or /order on the API host
const hostFor = (req) => (req.siteHost ? `https://${req.siteHost}`
  : req.orderHost ? 'https://order.favcircles.com' : `https://${req.get('host') || 'api.favcircles.com'}/order`);

/** The request's query string as it was asked ("?preview=…"), or ''. */
const searchOf = (req) => {
  const url = String(req.originalUrl || req.url || '');
  const at = url.indexOf('?');
  return at === -1 ? '' : url.slice(at);
};

const html = (res, body, { cache = 'public, max-age=60', status = 200, noindex = false } = {}) => {
  res.set('Content-Type', 'text/html; charset=utf-8');
  res.set('Cache-Control', cache);
  if (noindex) res.set('X-Robots-Tag', 'noindex');
  res.status(status).send(body);
};

/**
 * A store that asks for a card loads Stripe's card form (Stripe.js), which
 * the site-wide CSP (middleware/security: scripts from 'self' only) would
 * block. Only that page gets Stripe's hosts added, per Stripe's CSP list.
 */
const STRIPE_CSP = {
  'script-src': ['https://js.stripe.com', 'https://*.js.stripe.com'],
  'frame-src': ['https://js.stripe.com', 'https://*.js.stripe.com', 'https://hooks.stripe.com'],
  'connect-src': ['https://api.stripe.com']
};
// A store paid through Square (services/payments): Square's Web Payments SDK
// and its card iframes, sandbox and production
const SQUARE_CSP = {
  'script-src': ['https://web.squarecdn.com', 'https://sandbox.web.squarecdn.com', 'https://*.squarecdn.com', 'https://js.squareup.com', 'https://js.squareupsandbox.com', 'https://pay.google.com'],
  'frame-src': ['https://*.squarecdn.com', 'https://*.squareup.com', 'https://*.squareupsandbox.com', 'https://pay.google.com'],
  'connect-src': ['https://*.squareup.com', 'https://*.squareupsandbox.com', 'https://*.squarecdn.com', 'https://pay.google.com']
};
// A store paid through Clover: Clover's checkout SDK and card iframes
const CLOVER_CSP = {
  'script-src': ['https://checkout.clover.com', 'https://checkout.sandbox.dev.clover.com'],
  'frame-src': ['https://checkout.clover.com', 'https://checkout.sandbox.dev.clover.com', 'https://*.clover.com'],
  'connect-src': ['https://token.clover.com', 'https://token-sandbox.dev.clover.com', 'https://*.clover.com', 'https://*.dev.clover.com']
};
const allowClover = (res) => allowHosts(res, CLOVER_CSP);
const allowStripe = (res) => allowHosts(res, STRIPE_CSP);
const allowSquare = (res) => allowHosts(res, SQUARE_CSP);
/** Adds one payment form's hosts to this page's CSP directives (no others). */
function allowHosts(res, hosts) {
  const current = String(res.getHeader('Content-Security-Policy') || '');
  if (!current) return;
  const parts = current.split(';').map((d) => d.trim()).filter(Boolean);
  const seen = new Set();
  const out = parts.map((d) => {
    const [name, ...vals] = d.split(/\s+/);
    if (!hosts[name]) return d;
    seen.add(name);
    return [name, ...vals, ...hosts[name].filter((h) => !vals.includes(h))].join(' ');
  });
  for (const name of Object.keys(hosts)) if (!seen.has(name)) out.push([name, "'self'", ...hosts[name]].join(' '));
  res.setHeader('Content-Security-Policy', out.join(';'));
}

// @route GET /order/
exports.index = (req, res) => res.redirect(302, 'https://favcircles.com/store-owners.html');

// @route GET /order/:slug
exports.page = async (req, res) => {
  try {
    // A store's own address shows that store only: another store's path goes to its own address
    if (req.siteSlug && req.params.slug !== req.siteSlug) return res.redirect(302, slugs.siteUrl(req.params.slug));
    const page = await web.pageFor(req.params.slug);
    if (page && page.redirectTo) return res.redirect(301, req.siteSlug ? slugs.siteUrl(page.redirectTo) : `${baseFor(req)}/${page.redirectTo}`);
    if (!page) return html(res, pages.renderNotFound({ base: baseFor(req) }), { status: 404, cache: 'no-store', noindex: true });
    // An online store that hasn't been approved opens only with its owner's preview link (services/onlineStore/storeState)
    const store = page.store || {};
    const ownerPreview = !!req.query.preview && siteDesigns.previewVenue(String(req.query.preview)) === String(page.venue.venueId || page.venue.id);
    if (store.online && !store.reachable && (!ownerPreview || store.status === 'declined')) return html(res, pages.renderNotFound({ base: baseFor(req) }), { status: 404, cache: 'no-store', noindex: true });
    const hidden = !!(store.online && !store.indexable);
    // Business ran out: the site waits, nothing is lost (web.pageFor)
    if (page.paused) {
      const g = (page.place && page.place.googleData) || {};
      return html(res, pages.renderPausedPage({
        name: page.venue.venueName || page.venue.placeName || 'This store',
        address: page.venue.placeAddress || (page.place && page.place.address) || null,
        phone: g.phone || (page.place && page.place.phone) || null
      }), { cache: 'no-store', noindex: true });
    }
    // The menu and ordering, plus the website parts (photos, about, what's on, score, earn, waitlist)
    const standard = { ...web.projection(page.venue, page.place, { live: page.live, ordering: page.ordering }), ...(await web.siteProjection(page.venue, page.place, { live: page.live })) };
    // The store's own design, when it has published one (or ?preview= carries its draft's link)
    const design = await siteDesigns.designForPage(page.venue, { previewToken: req.query.preview ? String(req.query.preview) : null })
      .catch((e) => { console.warn('Site design load failed:', e.message); return null; });
    // The store's own design is shown on the store's own address only, never
    // on the API's, the web app's or (when stores have addresses) the shared
    // ordering host: there the visitor is sent on, the query (a draft's
    // ?preview= link) kept (services/storeSiteOwnHost)
    const elsewhere = require('../../services/storeSiteOwnHost').designRedirect({
      hasDesign: !!design, siteSlug: req.siteSlug || null, orderHost: req.orderHost === true && !req.siteSlug,
      venue: page.venue, slug: req.params.slug, search: searchOf(req)
    });
    if (elsewhere) {
      res.set('Cache-Control', 'no-store');
      res.set('X-Robots-Tag', 'noindex');
      return res.redirect(302, elsewhere);
    }
    const p = siteDesigns.applyToPage(standard, design);
    const preview = !!(design && design.preview);
    // A design that leaves the menu off has no ordering on it, so no card form either
    const cardCheck = p.ordering && page.ordering && page.ordering.requireCard
      ? { publishableKey: require('../../services/stripeClient').publishableKey() } : null;
    // Paid on the store's own Square: its card form (services/payments)
    const payOnline = p.ordering && page.ordering && page.ordering.payment && page.ordering.payment.client ? page.ordering.payment : null;
    const body = pages.renderOrderPage(p, { base: baseFor(req), canonicalUrl: slugs.venuePageUrl(page.venue) || slugs.pageUrl(p.slug), noindex: page.isTestStore || preview || hidden, cardCheck, payment: payOnline,
      storePreview: store.online && store.preview ? (store.reachable ? 'unpaid' : 'pending') : null });
    // A designed page loads pictures from our hosts only, and Google Fonts when it names fonts
    if (design) res.setHeader('Content-Security-Policy', designRules.designCsp(res.getHeader('Content-Security-Policy'), { fonts: design.fonts || [] }));
    if (cardCheck) allowStripe(res);
    if (payOnline && payOnline.provider === 'square') allowSquare(res);
    if (payOnline && payOnline.provider === 'stripe') allowStripe(res);
    if (payOnline && payOnline.provider === 'clover') allowClover(res);
    // The card form's page must not be cached past a switch flip, nor a draft's preview past its next save
    html(res, body, { noindex: page.isTestStore || preview || hidden, ...(cardCheck || payOnline || preview || hidden ? { cache: 'no-store' } : {}) });
  } catch (error) {
    console.error('Order page failed:', error.message);
    html(res, pages.renderNotFound({ base: baseFor(req) }), { status: 500, cache: 'no-store', noindex: true });
  }
};

// @route GET /order/:slug/menu.json
exports.menu = async (req, res) => {
  try {
    const page = await web.pageFor(req.params.slug);
    if (!page || page.redirectTo || page.paused || (page.store && page.store.online && !page.store.reachable)) return res.status(404).json({ success: false, code: 'store_not_found', message: 'That store isn’t taking online orders.' });
    res.set('Cache-Control', page.store && page.store.online && page.store.preview ? 'no-store' : 'public, max-age=60');
    res.json({ success: true, data: web.projection(page.venue, page.place, { live: page.live, ordering: page.ordering }) });
  } catch (error) { fail(res, error); }
};

// @route POST /order/:slug/orders   body: { guest:{name,phone,email}, items, note, pickup, website (honeypot) }
exports.place = async (req, res) => {
  try {
    const { guest, items, note, pickup, shipTo, website, cardCheckId, pay } = req.body || {};
    const ip = req.siteClientIp || req.ip;
    const payWithIp = pay && typeof pay === 'object' ? { client: pay.client, tip: pay.tip, customerIp: ip } : null;
    const result = await web.placeGuest({ slug: req.params.slug, guest, items, note, pickup, shipTo: shipTo || null, honeypot: website, cardCheckId: cardCheckId || null, pay: payWithIp, ip });
    if (result.ignored) return res.json({ success: true });
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: { order: result.order, token: result.token, statusUrl: `${hostFor(req)}/o/${result.order.orderId}?t=${result.token}` } });
  } catch (error) { fail(res, error); }
};

// @route POST /order/:slug/card-check   body: { guest, items, pickup, website (honeypot) }
// A store that asks for a card: start the $0 check the page confirms with Stripe
exports.cardCheck = async (req, res) => {
  try {
    const { guest, items, pickup, website } = req.body || {};
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: await web.startGuestCardCheck({ slug: req.params.slug, guest, items, pickup, honeypot: website }) });
  } catch (error) { fail(res, error); }
};

// @route POST /order/:slug/pay-intent   body: { guest, items, pickup, tip?, website (honeypot) }
// A store paid through its own Stripe: the held payment the page confirms
exports.payIntent = async (req, res) => {
  try {
    const { guest, items, pickup, shipTo, tip, website } = req.body || {};
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: await web.startGuestPayment({ slug: req.params.slug, guest, items, pickup, shipTo: shipTo || null, tip: tip || null, honeypot: website, ip: req.siteClientIp || req.ip }) });
  } catch (error) { fail(res, error); }
};

// @route GET /order/pay-sheet/:venueId?t=<total cents>   (the app's card sheet)
// Square's card form for a store that takes payment online; the store's
// public Square ids come from its own setting, never from the query.
exports.paySheet = async (req, res) => {
  try {
    const orders = require('../../services/orders/orderService');
    const venue = await orders.loadVenue(require('../../config/firebase').getFirestore(), req.params.venueId).catch(() => null);
    const payment = venue && require('../../services/payments/paymentRules').paymentFor(venue);
    if (!payment || !payment.client) {
      return html(res, pages.renderNotFound({ base: baseFor(req) }), { status: 404, cache: 'no-store', noindex: true });
    }
    const totalCents = Math.max(0, Math.min(100000, Math.round(Number(req.query.t) || 0)));
    if (payment.provider === 'stripe') allowStripe(res); else if (payment.provider === 'clover') allowClover(res); else allowSquare(res);
    html(res, pages.renderPaySheet({ storeName: venue.name || venue.venueName || 'the store', client: payment.client, totalCents }), { cache: 'no-store', noindex: true });
  } catch (error) {
    console.error('Pay sheet failed:', error.message);
    html(res, pages.renderNotFound({ base: baseFor(req) }), { status: 500, cache: 'no-store', noindex: true });
  }
};

// @route GET /order/o/:orderId   (the status page shell)
exports.statusPage = (req, res) => {
  html(res, pages.renderOrderStatusPage({ base: baseFor(req), orderId: req.params.orderId }), { cache: 'no-store', noindex: true });
};

const tokenFrom = (req) => {
  const auth = String(req.headers.authorization || '');
  if (auth.startsWith('Bearer ')) return auth.slice(7);
  return req.query.t ? String(req.query.t) : '';
};

// @route GET /order/api/orders/:orderId   (token-checked)
exports.status = async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: await web.status(req.params.orderId, tokenFrom(req)) });
  } catch (error) { fail(res, error); }
};

// @route POST /order/api/orders/:orderId/cancel   (token-checked, before the store accepts)
exports.cancel = async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: await web.cancel(req.params.orderId, tokenFrom(req)) });
  } catch (error) { fail(res, error); }
};

// ---- the waitlist on the store's page (services/waitlistService, web guests)

// @route POST /order/:slug/waitlist   body: { name, email, partySize, presence, website (honeypot) }
// Joining needs `presence`, the token the store's QR page carries (Wes,
// 2026-12-04: only from the store's QR): services/waitlistPresence
exports.joinWaitlist = async (req, res) => {
  try {
    const { name, email, partySize, presence, website } = req.body || {};
    if (website) return res.json({ success: true }); // a bot filled the hidden field
    const page = await web.pageFor(req.params.slug);
    if (!page || page.redirectTo) return res.status(404).json({ success: false, code: 'store_not_found', message: 'That store isn’t on FavCircles.' });
    const result = await require('../../services/waitlistService').joinGuest({ venueId: page.venue.venueId, name, email, partySize, presenceToken: presence });
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: result });
  } catch (error) { fail(res, error); }
};

// @route POST /order/api/waitlist/join   body: { venueId, presence, name, email, partySize, website }
// The store's QR page (views/storePage.js) joins here: the page itself is
// the proof (its `presence` token is minted when the QR is opened)
exports.joinWaitlistFromQr = async (req, res) => {
  try {
    const { venueId, name, email, partySize, presence, website } = req.body || {};
    if (website) return res.json({ success: true });
    if (typeof venueId !== 'string' || !/^[A-Za-z0-9_-]{4,64}$/.test(venueId)) {
      return res.status(400).json({ success: false, code: 'bad_store', message: 'That store isn’t on FavCircles.' });
    }
    const result = await require('../../services/waitlistService').joinGuest({ venueId, name, email, partySize, presenceToken: presence });
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: result });
  } catch (error) { fail(res, error); }
};

// @route GET /order/api/waitlist/:entryId?t=   (token-checked)
exports.waitlistStatus = async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: await require('../../services/waitlistService').guestStatus(req.params.entryId, tokenFrom(req)) });
  } catch (error) { fail(res, error); }
};

// @route POST /order/api/waitlist/:entryId/leave?t=
exports.leaveWaitlist = async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: await require('../../services/waitlistService').leaveGuest(req.params.entryId, tokenFrom(req)) });
  } catch (error) { fail(res, error); }
};

// @route GET /order/sitemap.xml — every public store page (cached an hour)
exports.sitemap = async (req, res) => {
  try {
    // A store's own address lists itself; the ordering host lists every store at its main address
    const rows = req.siteSlug ? [{ slug: req.siteSlug }] : await web.sitemapSlugs();
    // A store's own host lists itself at the address it was asked at; the shared sitemap gives each store's main address
    const urls = rows.map((r) => `<url><loc>${req.siteSlug ? `https://${req.siteHost}` : slugs.venuePageUrl(r)}</loc>${r.updatedAt ? `<lastmod>${String(r.updatedAt).slice(0, 10)}</lastmod>` : ''}</url>`).join('');
    res.set('Content-Type', 'application/xml; charset=utf-8');
    // Per-host answers are never shared between hosts by a cache in front
    res.set('Cache-Control', req.siteSlug ? 'no-store' : 'public, max-age=3600');
    res.send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`);
  } catch (error) {
    console.error('Sitemap failed:', error.message);
    res.status(500).send('');
  }
};

// @route GET /order/robots.txt
exports.robots = (req, res) => {
  res.set('Content-Type', 'text/plain');
  res.set('Cache-Control', req.siteHost ? 'no-store' : 'public, max-age=86400');
  res.send(`User-agent: *\nAllow: /\nDisallow: /o/\nDisallow: /api/\nSitemap: ${req.siteHost ? `https://${req.siteHost}` : 'https://order.favcircles.com'}/sitemap.xml\n`);
};

// Anything else under /order is a page, not an API: say so in HTML
exports.notFound = (req, res) => html(res, pages.renderNotFound({ base: baseFor(req) }), { status: 404, cache: 'no-store', noindex: true });
