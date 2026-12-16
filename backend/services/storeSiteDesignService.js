// backend/services/storeSiteDesignService.js — a store's own website design
// (rules and cleaning: services/storeSiteDesign.js). The owner's assistant
// saves a draft, the owner looks at it on a private preview link, and
// publishing makes it the store's website. Every published version is kept,
// so "go back to yesterday's" works; "reset" returns to the standard page
// without losing any of them.
//
// Stored in storeSiteDesigns/<venueId> (draft + published copy) with a
// `versions` subcollection; the venue row only carries `siteDesign.on`, so a
// store without a design costs its page no extra read. Kept apart from
// storefront.site on purpose: the app replaces that object whole when the
// owner saves the standard page's choices.
const jwt = require('jsonwebtoken');
const { jwtSecret } = require('../config/secrets');
const { getFirestore } = require('../config/firebase');
const { ServiceError } = require('../utils/serviceError');
const { STICKER_COLLECTIONS } = require('../models/StickerModels');
const rules = require('./storeSiteDesign');
const slugs = require('./venueSlugService');

const COLLECTION = 'storeSiteDesigns';
const PREVIEW_PURPOSE = 'site_preview';
const PREVIEW_TTL = '7d';
const MAX_IMAGE_EDGE = 2000;
const VERSIONS_LISTED = 20;

/** The server switch (reversible: off shows every store's standard page and refuses edits). */
const enabled = () => process.env.STORE_SITE_DESIGN === '1';

const ref = (db, venueId) => db.collection(COLLECTION).doc(String(venueId));

/**
 * Whether this store may design its site right now: the same rule that
 * shows or holds back its website (webOrderService.pageFor). A store whose
 * Business ran out keeps its design, but can't change or show it until the
 * owner signs up again (Wes, 2026-12-04).
 */
async function assertOpen(venue, { db = getFirestore() } = {}) {
  if (!enabled()) throw new ServiceError(503, 'site_design_off', 'Designing your website isn’t available right now.');
  if (!venue || !venue.slug) throw new ServiceError(409, 'no_site', 'This store doesn’t have a website address yet. Open Manage Store in the app once, then try again.');
  const page = await require('./orders/webOrderService').pageFor(venue.slug, { db });
  if (!page || page.redirectTo) throw new ServiceError(409, 'no_site', 'This store’s website isn’t available.');
  if (page.store && page.store.online && page.store.status === 'declined') {
    throw new ServiceError(403, 'store_declined', 'FavCircles couldn’t approve this store, so its website is closed. Email wesley@favcircles.com if you think that’s a mistake.');
  }
  if (page.paused) {
    throw new ServiceError(403, 'business_required', 'This store’s FavCircles Business has ended, so its website is paused. The design is saved: sign up again in the app (Me → My Storefront) and it comes back as you left it.');
  }
  return page;
}

const previewToken = (venueId) => jwt.sign({ venueId: String(venueId), purpose: PREVIEW_PURPOSE }, jwtSecret(), { expiresIn: PREVIEW_TTL });

/** The venue a preview token is for, or null. */
function previewVenue(token) {
  try {
    const decoded = jwt.verify(String(token || ''), jwtSecret(), { algorithms: ['HS256'] });
    return decoded.purpose === PREVIEW_PURPOSE ? decoded.venueId : null;
  } catch (e) { return null; }
}

const previewUrl = (venue) => `${slugs.venuePageUrl(venue)}?preview=${previewToken(venue.venueId || venue.id)}`;

const meta = (d) => (d ? {
  title: d.title || null, description: d.description || null, fonts: (d.fonts || []).map((f) => (f.weights && f.weights.length ? `${f.family}:${f.weights.join(',')}` : f.family)),
  blocks: d.blocks || [], savedAt: d.savedAt || null, publishedAt: d.publishedAt || null, version: d.version || null
} : null);

/** The store's public photos an assistant may use in the design. */
async function photosFor(venue, { db }) {
  if (!venue.globalPlaceId) return [];
  const doc = await db.collection('globalPlaces').doc(venue.globalPlaceId).get().catch(() => null);
  const place = doc && doc.exists ? doc.data() : null;
  return require('./orders/webOrderService').photosOf(place).filter(rules.imageUrlAllowed);
}

/** Everything the owner (and their assistant) needs: what's live, the draft, the versions, and how to write a page. */
async function overview(venue, { db = getFirestore(), withHtml = true } = {}) {
  const venueId = venue.venueId || venue.id;
  const snap = await ref(db, venueId).get();
  const d = snap.exists ? snap.data() : {};
  const live = !!(venue.siteDesign && venue.siteDesign.on) && !!d.published;
  const versions = await ref(db, venueId).collection('versions').orderBy('version', 'desc').limit(VERSIONS_LISTED).get();
  let open = true;
  let closedReason = null;
  try { await assertOpen(venue, { db }); } catch (error) { open = false; closedReason = error.message; }
  return {
    url: slugs.venuePageUrl(venue),
    available: open, unavailableReason: closedReason,
    custom: live,
    published: live ? { ...meta(d.published), ...(withHtml ? { html: d.published.html, css: d.published.css } : {}) } : null,
    draft: d.draft ? { ...meta(d.draft), ...(withHtml ? { html: d.draft.html, css: d.draft.css } : {}), previewUrl: venue.slug ? previewUrl(venue) : null } : null,
    versions: versions.docs.map((v) => ({ version: v.data().version, publishedAt: v.data().publishedAt, title: v.data().title || null, live: live && d.published.version === v.data().version })),
    photos: await photosFor(venue, { db }),
    guide: rules.guide()
  };
}

/** Save the assistant's page as the draft (cleaned). Nothing customers see changes. */
async function saveDraft(venue, uid, input, { db = getFirestore(), now = new Date() } = {}) {
  await assertOpen(venue, { db });
  const { design, removed, notes, errors } = rules.cleanDesign(input || {});
  if (errors.length) throw new ServiceError(400, 'bad_design', errors.join(' '), { removed });
  const venueId = venue.venueId || venue.id;
  const draft = { ...design, savedAt: now.toISOString(), savedBy: uid || null };
  await ref(db, venueId).set({ venueId, draft, updatedAt: draft.savedAt }, { merge: true });
  return { draft: { ...meta(draft), html: draft.html, css: draft.css, previewUrl: previewUrl(venue) }, removed, notes };
}

const flag = (db, venueId, value, at) => db.collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(String(venueId))
  .update({ siteDesign: value, updatedAt: at });

/**
 * Make a design the store's website: the draft, or (with `version`) an
 * earlier published version brought back. Either way it becomes a new
 * version, so the history only ever grows.
 */
async function publish(venue, uid, { version = null } = {}, { db = getFirestore(), now = new Date() } = {}) {
  await assertOpen(venue, { db });
  const venueId = venue.venueId || venue.id;
  const doc = ref(db, venueId);
  const at = now.toISOString();
  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(doc);
    const d = snap.exists ? snap.data() : {};
    let source;
    if (version !== null && version !== undefined) {
      const hit = await tx.get(doc.collection('versions').doc(String(version)));
      if (!hit.exists) throw new ServiceError(404, 'no_version', `There is no version ${version}.`);
      source = hit.data();
    } else {
      if (!d.draft) throw new ServiceError(409, 'no_draft', 'There is no draft to publish. Save a design first.');
      source = d.draft;
    }
    const next = (d.versionCount || 0) + 1;
    const published = {
      html: source.html, css: source.css || '', fonts: source.fonts || [], title: source.title || null,
      description: source.description || null, blocks: source.blocks || [],
      version: next, publishedAt: at, publishedBy: uid || null,
      ...(version !== null && version !== undefined ? { restoredFrom: Number(version) } : {})
    };
    tx.set(doc.collection('versions').doc(String(next)), published);
    tx.set(doc, { venueId, published, versionCount: next, updatedAt: at, ...(version === null || version === undefined ? { draft: null } : {}) }, { merge: true });
    return published;
  });
  await flag(db, venueId, { on: true, version: result.version, at }, at);
  return { url: slugs.venuePageUrl(venue), published: meta(result) };
}

/** Back to the standard page. The design, its draft and every version stay saved. */
async function reset(venue, uid, { db = getFirestore(), now = new Date() } = {}) {
  if (!enabled()) throw new ServiceError(503, 'site_design_off', 'Designing your website isn’t available right now.');
  const venueId = venue.venueId || venue.id;
  const at = now.toISOString();
  await flag(db, venueId, { on: false, at, by: uid || null }, at);
  return { url: slugs.venuePageUrl(venue), custom: false };
}

/**
 * The design a page view should show, or null for the standard page.
 * `previewToken` (from ?preview=) shows the draft to whoever holds the link.
 */
async function designForPage(venue, { previewToken: token = null, db = getFirestore() } = {}) {
  if (!enabled() || !venue) return null;
  const venueId = venue.venueId || venue.id;
  const previewing = token ? previewVenue(token) === String(venueId) : false;
  if (!previewing && !(venue.siteDesign && venue.siteDesign.on)) return null;
  const snap = await ref(db, venueId).get();
  if (!snap.exists) return null;
  const d = snap.data();
  if (previewing) return d.draft ? { ...d.draft, preview: true } : (d.published && venue.siteDesign && venue.siteDesign.on ? d.published : null);
  return d.published || null;
}

/**
 * The page's data with a design applied: the standard page's own choices
 * (hidden sections, what comes first) no longer apply, and a design without
 * the menu block has no ordering on it.
 */
function applyToPage(p, design) {
  if (!design) return p;
  const blocks = new Set(design.blocks || []);
  const out = { ...p, site: { headline: null, tagline: null, hide: [], first: null }, design };
  if (!blocks.has('menu')) { out.menu = { ...(p.menu || {}), sections: [] }; out.ordering = null; }
  if (!blocks.has('waitlist')) out.waitlist = null;
  return out;
}

/** Copy a picture from anywhere on the web into our storage, so the design can use it. */
async function importImage(venue, uid, url, { db = getFirestore(), fetchImage = require('../utils/safeImageFetch').fetchPublicImage, upload = require('./storage').uploadImage } = {}) {
  await assertOpen(venue, { db });
  if (rules.imageUrlAllowed(url)) return { url: String(url).trim(), copied: false };
  const body = await fetchImage(url);
  let out;
  let ext = 'jpg';
  try {
    const sharp = require('sharp');
    const info = await sharp(body, { limitInputPixels: 50e6 }).metadata();
    const sized = sharp(body, { limitInputPixels: 50e6 }).rotate()
      .resize({ width: MAX_IMAGE_EDGE, height: MAX_IMAGE_EDGE, fit: 'inside', withoutEnlargement: true });
    // A logo with a see-through background keeps it; photos become JPEG
    if (info.hasAlpha) { ext = 'png'; out = await sized.png({ compressionLevel: 9 }).toBuffer(); } else out = await sized.jpeg({ quality: 84 }).toBuffer();
  } catch (error) {
    throw new ServiceError(400, 'not_an_image', 'That file isn’t a picture we can read (use a JPEG, PNG or WebP).');
  }
  const stored = await upload(out.toString('base64'), `store-site.${ext}`);
  if (!rules.imageUrlAllowed(stored)) throw new ServiceError(500, 'image_store_failed', 'The picture could not be saved. Try again.');
  return { url: stored, copied: true };
}

module.exports = {
  COLLECTION, enabled, assertOpen, previewUrl, previewVenue, overview, saveDraft, publish, reset, designForPage, applyToPage, importImage
};
