// backend/services/storeSiteDomains.js — a store's own domain for its website
// (Wes, 2026-12-10: "set that up so I can simply point a store domain").
//
// How a visit to www.salsbakery.com gets here: the owner's DNS has
// `www CNAME sites.favcircles.com`; Cloudflare (Cloudflare for SaaS, one
// "custom hostname" per domain, which is what issues its certificate) hands
// the request to the sites Worker; the Worker passes it on with the host it
// was asked for (middleware/storeSiteHost), and this file says which store
// that host is.
//
// storeSiteDomains/<hostname> = { venueId, alias, createdAt }. The doc id is
// the hostname, so one domain can only ever be one store's. A store has one
// main domain and any number of aliases (the other of www / bare) that
// redirect to it. The mapping alone only makes the domain WORK; the store's
// links, canonical address and sitemap move to it when `stickerVenues.siteDomain`
// is set (goLive), which happens once the domain is seen answering.
// Admin-only: scripts/store-domain.js. Switch: STORE_SITE_DOMAINS=1.
const net = require('net');
const { getFirestore } = require('../config/firebase');
const { ServiceError } = require('../utils/serviceError');
const { STICKER_COLLECTIONS } = require('../models/StickerModels');
const { nowIso } = require('../utils/ids');
const slugs = require('./venueSlugService');

const DOMAINS = 'storeSiteDomains';
/** The host an owner's CNAME points at (a proxied record on our zone). */
const CNAME_TARGET = `sites.${slugs.SITE_DOMAIN}`;
const HIT_TTL_MS = 5 * 60 * 1000;
const MISS_TTL_MS = 60 * 1000;
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
// Hosts that are ours or a platform's, never a store's
const NOT_A_STORE_DOMAIN = [slugs.SITE_DOMAIN, 'run.app', 'workers.dev', 'pages.dev', 'web.app', 'firebaseapp.com', 'localhost'];

const enabled = () => slugs.siteDomainsOn();
const bad = (message) => new ServiceError(400, 'bad_domain', message);

/**
 * "https://WWW.SalsBakery.com/" → "www.salsbakery.com". Throws ServiceError
 * 400 for anything that isn't a plain public hostname someone else owns. Pure.
 */
function normalizeDomain(input) {
  let host = String(input || '').trim().toLowerCase();
  host = host.replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/\.$/, '');
  if (!host) throw bad('Give the domain, like www.salsbakery.com.');
  if (host.includes(':') || host.includes('@') || /\s/.test(host)) throw bad('Give just the domain, like www.salsbakery.com: no port, path or spaces.');
  if (net.isIP(host)) throw bad('That is an IP address. Give the domain, like www.salsbakery.com.');
  if (host.length > 253) throw bad('That domain is too long.');
  const labels = host.split('.');
  if (labels.length < 2 || !labels.every((l) => LABEL.test(l)) || /^\d+$/.test(labels[labels.length - 1])) {
    throw bad('That doesn’t look like a domain. It should read like www.salsbakery.com.');
  }
  if (NOT_A_STORE_DOMAIN.some((d) => host === d || host.endsWith(`.${d}`))) {
    throw bad('That address isn’t a store’s own domain.');
  }
  return host;
}

/** Like normalizeDomain, but null instead of throwing (for hosts off the wire). */
const cleanHost = (host) => { try { return normalizeDomain(host); } catch (_) { return null; } };

// host → { at, hit: { slug, venueId, host, mainHost } | null }
const cache = new Map();
const clearCache = () => cache.clear();

/**
 * Which store a domain is: { slug, venueId, host, mainHost } (mainHost = the
 * address an alias redirects to; equal to host for the main one), or null.
 * Cached, misses too, so a flood of made-up hosts costs one read a minute each.
 */
async function storeForDomain(rawHost, { db = getFirestore(), now = Date.now() } = {}) {
  const host = cleanHost(rawHost);
  if (!host) return null;
  const cached = cache.get(host);
  if (cached && now - cached.at < (cached.hit ? HIT_TTL_MS : MISS_TTL_MS)) return cached.hit;
  let hit = null;
  const doc = await db.collection(DOMAINS).doc(host).get();
  if (doc.exists) {
    const row = doc.data();
    const venueDoc = await db.collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(String(row.venueId)).get();
    const venue = venueDoc.exists ? venueDoc.data() : null;
    if (venue && venue.active !== false && venue.slug) {
      const main = row.alias && venue.siteDomain && venue.siteDomain !== host ? venue.siteDomain : host;
      hit = { slug: venue.slug, venueId: String(row.venueId), host, mainHost: main };
    }
  }
  if (cache.size > 5000) cache.clear();
  cache.set(host, { at: now, hit });
  return hit;
}

/**
 * A browser Origin that is a store's domain this server answered for in the
 * last few minutes. The page posts orders to its own host, and the request
 * came through storeSiteHost (which looked the host up) before CORS runs.
 */
function isKnownOrigin(origin, { now = Date.now() } = {}) {
  const m = /^https:\/\/([^/:]+)$/.exec(String(origin || ''));
  if (!m || !enabled()) return false;
  const cached = cache.get(m[1].toLowerCase());
  return !!(cached && cached.hit && now - cached.at < HIT_TTL_MS);
}

/** Every domain of a store: [{ host, alias, createdAt }], main first. */
async function domainsOf(venueId, { db = getFirestore() } = {}) {
  const snap = await db.collection(DOMAINS).where('venueId', '==', String(venueId)).get();
  return snap.docs.map((d) => ({ host: d.id, alias: d.data().alias === true, createdAt: d.data().createdAt || null }))
    .sort((a, b) => Number(a.alias) - Number(b.alias) || a.host.localeCompare(b.host));
}

/**
 * Tie a domain to a store. The domain starts working as soon as its DNS and
 * certificate do; the store's links don't change until goLive. `alias` = it
 * only redirects to the store's main domain.
 */
async function addDomain(venueId, input, { alias = false, db = getFirestore(), now = nowIso() } = {}) {
  const host = normalizeDomain(input);
  const ref = db.collection(DOMAINS).doc(host);
  const venueRef = db.collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(String(venueId));
  await db.runTransaction(async (tx) => {
    const [doc, venueDoc] = await Promise.all([tx.get(ref), tx.get(venueRef)]);
    if (!venueDoc.exists) throw new ServiceError(404, 'store_not_found', 'That store wasn’t found.');
    if (!venueDoc.data().slug) throw new ServiceError(400, 'no_site', 'That store has no website address yet.');
    if (doc.exists && String(doc.data().venueId) !== String(venueId)) {
      throw new ServiceError(409, 'domain_taken', 'That domain already belongs to another store.');
    }
    tx.set(ref, { venueId: String(venueId), alias: alias === true, createdAt: (doc.exists && doc.data().createdAt) || now });
  });
  cache.delete(host);
  return { host, alias: alias === true, cnameTarget: CNAME_TARGET };
}

/** Make a store's domain the address its links, canonical tag and sitemap use. */
async function goLive(venueId, input, { db = getFirestore(), now = nowIso() } = {}) {
  const host = normalizeDomain(input);
  const doc = await db.collection(DOMAINS).doc(host).get();
  if (!doc.exists || String(doc.data().venueId) !== String(venueId)) {
    throw new ServiceError(404, 'domain_not_found', 'That domain isn’t set up for this store. Add it first.');
  }
  if (doc.data().alias === true) throw new ServiceError(400, 'domain_is_alias', 'That domain only redirects. Make the store’s main domain live instead.');
  await db.collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(String(venueId)).update({ siteDomain: host, updatedAt: now });
  clearCache();
  return { host };
}

/** Untie a domain. The store's links go back to its FavCircles address if it was the main one. */
async function removeDomain(input, { db = getFirestore(), now = nowIso() } = {}) {
  const host = normalizeDomain(input);
  const ref = db.collection(DOMAINS).doc(host);
  const doc = await ref.get();
  if (!doc.exists) return { host, removed: false };
  const venueRef = db.collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(String(doc.data().venueId));
  const venueDoc = await venueRef.get();
  if (venueDoc.exists && venueDoc.data().siteDomain === host) await venueRef.update({ siteDomain: null, updatedAt: now });
  await ref.delete();
  clearCache();
  return { host, removed: true, venueId: String(doc.data().venueId) };
}

module.exports = { DOMAINS, CNAME_TARGET, enabled, normalizeDomain, storeForDomain, isKnownOrigin, domainsOf, addDomain, goLive, removeDomain, clearCache };
