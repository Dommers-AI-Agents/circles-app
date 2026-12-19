// backend/services/venueSlugService.js — the store's web address:
// order.favcircles.com/<slug> (Wes, 2026-10-28). One slug per store, minted
// from its name, owner-editable. Firestore has no unique constraint, so a
// reservation doc venueSlugs/{slug} = { venueId, createdAt, retiredAt } is
// claimed in a transaction; a renamed store keeps its old slug as a retired
// alias so links already printed or published still land (301).
const { getFirestore } = require('../config/firebase');
const { ServiceError } = require('../utils/serviceError');
const { STICKER_COLLECTIONS } = require('../models/StickerModels');
const { nowIso } = require('../utils/ids');

const SLUGS = 'venueSlugs';
const ORDER_PAGE_BASE = process.env.ORDER_PAGE_BASE_URL || 'https://order.favcircles.com';

// A store's own address, <slug>.favcircles.com (Wes, 2026-12-04: "should we
// offer stores a basic website such as store-name.favcircles.com"). A
// Cloudflare Worker (sites-worker/) answers the wildcard and hands the
// request to this server (middleware/storeSiteHost). STORE_SITE_HOSTS=1 makes
// it the address the owner is given and search engines are told; unset, that
// stays order.favcircles.com/<slug>. Both addresses always work.
const SITE_DOMAIN = (process.env.STORE_SITE_DOMAIN || 'favcircles.com').toLowerCase();
const siteHostsOn = () => process.env.STORE_SITE_HOSTS === '1';
// A store's own domain (services/storeSiteDomains). STORE_SITE_DOMAINS=1.
const siteDomainsOn = () => process.env.STORE_SITE_DOMAINS === '1';

// Paths the ordering host serves itself, words that would mislead, and
// host names favcircles.com uses or may use (a slug is also a subdomain)
const RESERVED = new Set([
  'mail', 'mcp', 'email', 'smtp', 'imap', 'pop', 'pop3', 'ftp', 'sftp', 'webmail', 'cpanel', 'whm',
  'autodiscover', 'autoconfig', 'ns1', 'ns2', 'mx', 'dev', 'staging', 'status', 'help', 'support',
  'blog', 'docs', 'cdn', 'img', 'images', 'media', 'files', 'store', 'stores', 'shop', 'pay', 'billing',
  'account', 'accounts', 'auth', 'oauth', 'sso', 'dashboard', 'widgets', 'site', 'sites', 'web', 'link', 'links',
  'o', 'api', 'public', 'admin', 'app', 's', 'place', 'user', 'connect', 'circle', 'video', 'share',
  'static', 'assets', 'health', 'order', 'orders', 'favcircles', 'www', 'demo', 'test', 'menu',
  'favicon.ico', 'robots.txt', 'well-known', 'login', 'signup',
  // The addresses shared links carry (2026-12-17, middleware/storeSiteHost SHARE_LABELS)
  'my', // the web app, config/webAppHost (shorter than MIN anyway)
  'reels', 'reel', 'places', 'circles', 'friends', 'friend', 'moments', 'moment', 'widget', 'people', 'apps'
]);
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])?$/;
const MIN = 3;
const MAX = 48;

/** "Café & Co." → "cafe-and-co". Empty when nothing usable is left. */
function slugify(name) {
  return String(name || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    // "Maya's Candles" reads mayas-candles, not maya-s-candles
    .replace(/['’‘`]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX)
    .replace(/-+$/g, '');
}

/** "123 Main St, Charlotte, NC 28202, USA" → "charlotte" (the segment before the state). */
function cityFromAddress(address) {
  const parts = String(address || '').split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length < 3) return parts.length === 2 ? slugify(parts[1].replace(/\s+[A-Z]{2}\s*\d{5}(-\d{4})?$/, '')) : '';
  // Drop a trailing country, then the "NC 28202" segment, and take what's left at the end
  const tail = /^(usa|united states|us|canada)$/i.test(parts[parts.length - 1]) ? parts.slice(0, -1) : parts;
  const city = tail.length >= 2 ? tail[tail.length - 2] : tail[tail.length - 1];
  return slugify(city);
}

/** The names to try, best first. */
function slugCandidates(venue, { attempts = 6 } = {}) {
  const base = slugify(venue.venueName || venue.placeName) || 'store';
  const padded = base.length < MIN ? `${base}-store` : base;
  const city = cityFromAddress(venue.placeAddress);
  const out = [padded];
  if (city && !padded.endsWith(`-${city}`)) out.push(`${padded}-${city}`.slice(0, MAX).replace(/-+$/g, ''));
  for (let n = 2; out.length < attempts + 2; n += 1) out.push(`${padded.slice(0, MAX - String(n).length - 1)}-${n}`);
  return out.filter((s) => !RESERVED.has(s));
}

function validateSlug(slug) {
  const s = String(slug || '').trim().toLowerCase();
  if (!SLUG_RE.test(s) || s.length < MIN) {
    throw new ServiceError(400, 'bad_slug', 'Use 3 to 48 letters, numbers and dashes, like wooden-robot-brewery.');
  }
  if (RESERVED.has(s)) throw new ServiceError(400, 'bad_slug', 'That address is reserved. Try another.');
  return s;
}

/** The address on the shared ordering host; always works. */
const orderPageUrl = (slug) => `${ORDER_PAGE_BASE}/${slug}`;
/** The store's own address. */
const siteUrl = (slug) => `https://${slug}.${SITE_DOMAIN}`;
/** The address the owner is given and search engines are told. */
const pageUrl = (slug) => (siteHostsOn() ? siteUrl(slug) : orderPageUrl(slug));

/**
 * The address of this store's website: its own domain once that is live
 * (venue.siteDomain, services/storeSiteDomains), else pageUrl. Null without a slug.
 */
const venuePageUrl = (venue) => {
  if (!venue || !venue.slug) return null;
  return siteDomainsOn() && venue.siteDomain ? `https://${venue.siteDomain}` : pageUrl(venue.slug);
};

/** "wooden-robot.favcircles.com" → "wooden-robot"; null for any other host. */
function slugFromHost(host) {
  const h = String(host || '').split(':')[0].toLowerCase();
  if (!h.endsWith(`.${SITE_DOMAIN}`)) return null;
  const label = h.slice(0, -(SITE_DOMAIN.length + 1));
  return SLUG_RE.test(label) && label.length >= MIN && !RESERVED.has(label) ? label : null;
}

/** A browser Origin that is a store's own address (exact shape, https only). */
const isSiteOrigin = (origin) => {
  const m = /^https:\/\/([^/:]+)$/.exec(String(origin || ''));
  return !!(m && slugFromHost(m[1]));
};

/** { venueId, retired } for a slug or a retired alias; null when unknown. */
async function resolve(slug, { db = getFirestore() } = {}) {
  const s = String(slug || '').toLowerCase();
  if (!SLUG_RE.test(s)) return null;
  const doc = await db.collection(SLUGS).doc(s).get();
  if (!doc.exists) return null;
  const data = doc.data();
  return { venueId: data.venueId, retired: !!data.retiredAt };
}

/**
 * Reserve `slug` for the venue in one transaction: free (or already this
 * venue's), retire the venue's old slug, stamp the venue. Throws
 * ServiceError 409 slug_taken when another store holds it.
 */
async function claim(venueId, slug, { db = getFirestore(), now = nowIso() } = {}) {
  const venueRef = db.collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(venueId);
  const slugRef = db.collection(SLUGS).doc(slug);
  return db.runTransaction(async (tx) => {
    const [venueDoc, slugDoc] = await Promise.all([tx.get(venueRef), tx.get(slugRef)]);
    if (!venueDoc.exists) throw new ServiceError(404, 'store_not_found', 'That store wasn’t found.');
    const current = venueDoc.data().slug || null;
    if (slugDoc.exists && slugDoc.data().venueId !== venueId) {
      throw new ServiceError(409, 'slug_taken', 'Another store already has that address. Try another.');
    }
    if (current === slug) return slug;
    tx.set(slugRef, { venueId, createdAt: (slugDoc.exists && slugDoc.data().createdAt) || now, retiredAt: null });
    if (current && current !== slug) {
      tx.set(db.collection(SLUGS).doc(current), { venueId, retiredAt: now }, { merge: true });
    }
    tx.update(venueRef, { slug, slugUpdatedAt: now, updatedAt: now });
    return slug;
  });
}

/** The venue's slug, minting one from its name when it has none. Null for virtual stores that aren't online stores (services/onlineStore). */
async function ensureSlug(venue, { db = getFirestore() } = {}) {
  if (!venue || !venue.venueId) return null;
  if (venue.slug) return venue.slug;
  if (venue.isVirtual === true && !(venue.onlineStore && venue.onlineStore.status)) return null;
  for (const candidate of slugCandidates(venue)) {
    try {
      const slug = await claim(venue.venueId, candidate, { db });
      venue.slug = slug;
      return slug;
    } catch (error) {
      if (!(error instanceof ServiceError && error.code === 'slug_taken')) throw error;
    }
  }
  return null;
}

/** Owner picks the address. Returns { slug, url }. */
async function setSlug(venue, requested, { db = getFirestore() } = {}) {
  const slug = validateSlug(requested);
  await claim(venue.venueId, slug, { db });
  venue.slug = slug;
  return { slug, url: pageUrl(slug) };
}

/**
 * The website of the store at this place, or null when the place has no
 * store with an address. For links that should land on the store's own site.
 */
async function siteForGlobalPlace(globalPlaceId, { db = getFirestore() } = {}) {
  if (!globalPlaceId) return null;
  const snap = await db.collection(STICKER_COLLECTIONS.STICKER_VENUES).where('globalPlaceId', '==', String(globalPlaceId)).get();
  const venue = snap.docs.map((d) => d.data()).find((v) => v.active !== false && v.slug && v.isVirtual !== true);
  return venue ? venuePageUrl(venue) : null;
}

module.exports = { siteForGlobalPlace, SLUGS, RESERVED, SITE_DOMAIN, siteHostsOn, siteDomainsOn, venuePageUrl, slugify, cityFromAddress, slugCandidates, validateSlug, pageUrl, orderPageUrl, siteUrl, slugFromHost, isSiteOrigin, resolve, claim, ensureSlug, setSlug };
