// backend/middleware/storeSiteHost.js — a store's own address,
// <slug>.favcircles.com (Wes, 2026-12-04). Cloud Run can't answer a wildcard
// host, so a Cloudflare Worker (sites-worker/) does, and passes each request
// here with the host it was asked for, the visitor's address, and a key only
// the two of them hold. With the key, the request is treated like the
// ordering host with "/" meaning that store; without it the headers mean
// nothing, so nobody reaching this server directly can pose as a store host
// or as another visitor. No SITE_PROXY_KEY set = the feature is off.
const crypto = require('crypto');
const net = require('net');
const slugs = require('../services/venueSlugService');

const MIN_KEY = 24;

const sameKey = (given, key) => {
  const a = Buffer.from(String(given || ''));
  const b = Buffer.from(key);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

/** What a keyed request says it is: { slug, host, clientIp }, or null. */
function readSiteRequest(headers, key = process.env.SITE_PROXY_KEY) {
  if (!key || key.length < MIN_KEY) return null;
  if (!sameKey(headers['x-fc-site-key'], key)) return null;
  const host = String(headers['x-fc-site-host'] || '').toLowerCase();
  const slug = slugs.slugFromHost(host);
  if (!slug) return null;
  const ip = String(headers['x-fc-client-ip'] || '').trim();
  return { slug, host, clientIp: net.isIP(ip) ? ip : null };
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

function storeSiteHost(req, res, next) {
  const site = readSiteRequest(req.headers);
  if (site) {
    req.siteSlug = site.slug;
    req.siteHost = site.host;
    req.siteClientIp = site.clientIp;
    req.orderHost = true; // links are rooted at "/", as on the ordering host
    req.url = sitePath(req.url, site.slug);
  }
  next();
}

module.exports = { storeSiteHost, readSiteRequest, sitePath };
