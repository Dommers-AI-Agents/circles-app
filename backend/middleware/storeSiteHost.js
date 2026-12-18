// backend/middleware/storeSiteHost.js — a store's own address,
// <slug>.favcircles.com (Wes, 2026-12-04). Cloud Run can't answer a wildcard
// host, so a Cloudflare Worker (sites-worker/) does, and passes each request
// here with the host it was asked for, the visitor's address, and a key only
// the two of them hold. With the key, the request is treated like the
// ordering host with "/" meaning that store; without it the headers mean
// nothing, so nobody reaching this server directly can pose as a store host
// or as another visitor. No SITE_PROXY_KEY set = the feature is off.
const net = require('net');
const slugs = require('../services/venueSlugService');

const MIN_KEY = 24;
const REELS_HOST = `reels.${slugs.SITE_DOMAIN}`;
// The addresses shared links carry, by what is shared (Wes, 2026-12-17: "api
// is a large term while order and reels etc are more understandable to a
// layman receiving a share"). The same pages as on api., at the same paths;
// the app claims each as a link domain (ios Logic/ShareAddress).
const SHARE_LABELS = ['places', 'circles', 'friends', 'moments', 'reels', 'widgets'];
const SHARE_HOSTS = new Set(SHARE_LABELS.map((label) => `${label}.${slugs.SITE_DOMAIN}`));

const sameKey = (given, key) => require('../utils/safeEqual').safeEqual(String(given || ''), key);

/** The host and visitor of a request that carries the key: { host, clientIp }, or null. */
function readKeyed(headers, key = process.env.SITE_PROXY_KEY) {
  if (!key || key.length < MIN_KEY) return null;
  if (!sameKey(headers['x-fc-site-key'], key)) return null;
  const host = String(headers['x-fc-site-host'] || '').toLowerCase();
  const ip = String(headers['x-fc-client-ip'] || '').trim();
  return { host, clientIp: net.isIP(ip) ? ip : null };
}

/** What a keyed request says it is: { slug, host, clientIp }, or null. */
function readSiteRequest(headers, key = process.env.SITE_PROXY_KEY) {
  const keyed = readKeyed(headers, key);
  const slug = keyed && slugs.slugFromHost(keyed.host);
  return slug ? { slug, host: keyed.host, clientIp: keyed.clientIp } : null;
}

/** Where a path on a store's host lands in this app: "/" is the store. */
function sitePath(url, slug) {
  const at = url.indexOf('?');
  const path = at === -1 ? url : url.slice(0, at);
  const query = at === -1 ? '' : url.slice(at);
  if (path === '/' || path === '') return `/order/${slug}${query}`;
  if (/^\/(order(\/|$)|public\/|\.well-known\/)/.test(path)) return url;
  return `/order${url}`;
}

const asSite = (req, site) => {
  req.siteSlug = site.slug;
  req.siteHost = site.host;
  req.siteClientIp = site.clientIp;
  req.orderHost = true; // links are rooted at "/", as on the ordering host
  req.url = sitePath(req.url, site.slug);
};

/**
 * The path the router will match, for a block on it: lower-cased, percent
 * decoded, doubled slashes folded. Null when it can't be decoded (refused).
 */
function routedPath(url) {
  try {
    return decodeURIComponent(String(url).split('?')[0]).replace(/\\/g, '/').replace(/\/{2,}/g, '/').toLowerCase();
  } catch (error) { return null; }
}

const notFound = (res) => res.status(404).set({ 'Content-Type': 'text/plain; charset=utf-8', 'X-Robots-Tag': 'noindex', 'Cache-Control': 'no-store' }).send('Not found');

function storeSiteHost(req, res, next) {
  const site = readSiteRequest(req.headers);
  if (site) { asSite(req, site); return next(); }
  // A store's own domain (services/storeSiteDomains): the same Worker, a host
  // that isn't ours. Only this server knows which store it is.
  const keyed = readKeyed(req.headers);
  // reels.favcircles.com: the address a shared reel carries (Wes, 2026-12-17).
  // Not a store; the share page and the app-link file answer on it as they are.
  if (keyed && keyed.host === REELS_HOST) req.reelsHost = true;
  if (keyed && SHARE_HOSTS.has(keyed.host)) {
    // Share pages only: the app's API is never served on a share address.
    // Express matches paths in any letter case ("/API/auth/login" reaches
    // the same route), so the block reads the path the same way, and reads
    // it decoded and with doubled slashes folded ("//api", "/%61pi").
    const path = routedPath(req.url);
    const reading = req.method === 'GET' || req.method === 'HEAD';
    if (path === null || /^\/api(\/|$)/.test(path) || !(reading || (req.method === 'POST' && path === '/public/t'))) return notFound(res);
    const origin = `https://${keyed.host}`;
    req.shareHost = origin;
    // The visitor, as the Worker saw them: without this every visitor of a
    // share address counts as the Worker's own address in the rate limits
    // (the same rule as a store's address, asSite)
    req.siteClientIp = keyed.clientIp;
    // The page's card names the address it was asked at (pages write api.)
    const send = res.send.bind(res);
    res.send = (body) => send(typeof body === 'string'
      ? body.replace(/(property="og:url" content=")https:\/\/api\.favcircles\.com/g, `$1${origin}`) : body);
    return next();
  }
  if (!keyed) return next();
  // A keyed request names the host it was asked at. The Worker forwards every
  // <label>.favcircles.com, so a name that is neither a store's address nor a
  // share address (login., admin., help., …) used to fall through and get the
  // whole app, API included, on that host, every visitor counted as the
  // Worker's address (security review 2026-12-18). Those are nobody's site.
  // (A store's slug never reaches here: readSiteRequest took it above.)
  if (!keyed.host || keyed.host === slugs.SITE_DOMAIN || keyed.host.endsWith(`.${slugs.SITE_DOMAIN}`)) return notFound(res);
  const domains = require('../services/storeSiteDomains');
  if (!domains.enabled()) return notFound(res);
  return domains.storeForDomain(keyed.host).then((store) => {
    if (!store) return notFound(res);
    // The store's other domain (bare or www) sends visitors to its main one
    if (store.mainHost !== store.host) return res.redirect(301, `https://${store.mainHost}${req.url}`);
    asSite(req, { slug: store.slug, host: store.host, clientIp: keyed.clientIp });
    return next();
  }).catch((error) => {
    console.error('Store domain lookup failed:', error.message);
    res.status(503).set('Retry-After', '30').send('Try again in a moment.');
  });
}

module.exports = { storeSiteHost, readSiteRequest, sitePath, REELS_HOST, SHARE_LABELS, SHARE_HOSTS };
