// backend/services/storeWidgetService.js
// Store Widgets (2026-11-30): a store builds its own widget inside FavCircles
// instead of having its own app. Customers add it to their Widgets tab, pin
// it to the app icon and long-press straight into it. First store: KnightATV.
//
// Config lives on the stickerVenues doc as `storeWidget` (see the contract:
// enabled, slug, tagline, accentHex, symbolName, sections, eventsCircleId,
// shopLinks, createdAt, updatedAt, plus previousSlugs so an old link or an
// installed widget keeps finding the store after a rename). Who added it:
// `storeWidgetMembers/${venueId}_${uid}` (removedAt on remove, never deleted).
//
// Rules:
// - Widget id = `store-<slug>`; slug ^[a-z0-9][a-z0-9-]{1,29}$, unique across
//   stores (current AND previous slugs of other stores).
// - Free for 90 days from the widget's creation, then the owner needs
//   Business to keep EDITING it. Customers keep seeing it either way.
// - Offers, announcements and the next reward show only while the store's
//   loyalty is live (the same gate as the place page and Specials tab).
// - "Find us at" lists only places in the owner's circle that anyone may see.
const { getFirestore } = require('../config/firebase');
const { COLLECTIONS } = require('../models/FirestoreModels');
const { STICKER_COLLECTIONS } = require('../models/StickerModels');
const { GLOBAL_COLLECTIONS } = require('../models/GlobalPlace');
const { ServiceError } = require('../utils/serviceError');
const { nowIso } = require('../utils/ids');
const { isSameUser } = require('./idService');
const { canSeePlace } = require('./visibility');
const { isOwnerPremiumForVenue, isCompActive, isVenueLoyaltyActive } = require('./ownerSubscriptionService');
const rewardService = require('./rewardService');
const rewardProgress = require('./rewardProgress');
const { coverUrlFor } = require('./storeCoverPhoto');
const { activeOffers, venueGlobalPlaceId, isVenueTeamMember } = require('./venueHelpers');
const { alertAudience, setAlerts } = require('./placeAlerts');
const placeFollow = require('./placeFollowService');
const redemptionCodes = require('./redemptionCodeService');

const db = getFirestore();

const WIDGET_PREFIX = 'store-';
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,29}$/;
const SLUG_MAX = 30;
// The free window is shared with the loyalty check (loyalty comes with the widget)
const { FREE_DAYS, FREE_MS } = require('./storeWidgetWindow');
// Sections a store gets unless it turns them off…
const DEFAULT_ON_SECTIONS = ['points', 'specials', 'events', 'shop', 'redeem', 'alerts'];
// …and ones it has to turn on (2026-12-01, KnightATV: "for riders to show off
// their builds"): the rider's garage and the store's Rider Builds wall
const OPT_IN_SECTIONS = ['garage', 'builds'];
const SECTION_KEYS = [...DEFAULT_ON_SECTIONS, ...OPT_IN_SECTIONS];
const DEFAULT_ACCENT = '#1F6FEB';
const DEFAULT_SYMBOL = 'storefront.fill';
const DEFAULT_SUBTITLE = 'Points, specials and more';
const ACCENT_RE = /^#[0-9A-Fa-f]{6}$/;
const SYMBOL_RE = /^[a-z0-9]+(\.[a-z0-9]+)*$/;
const MAX_TAGLINE = 80;
const MAX_SHOP_LINKS = 6;
const MAX_SHOP_TITLE = 30;
const MAX_PREVIOUS_SLUGS = 10;
const MAX_EVENTS = 20;
const INSTALL_BASE = 'https://api.favcircles.com/app/widget/';

const notFound = () => new ServiceError(404, 'STORE_WIDGET_NOT_FOUND', 'This store widget isn’t available');

// ---------- Ids and slugs ----------

const isValidSlug = (slug) => typeof slug === 'string' && SLUG_RE.test(slug);
const widgetIdFor = (slug) => `${WIDGET_PREFIX}${slug}`;
const installUrlFor = (slug) => `${INSTALL_BASE}${widgetIdFor(slug)}`;

/** `store-knightatv` → `knightatv`; null for anything that isn't a store widget id. */
const slugFromWidgetId = (widgetId) => {
  const id = String(widgetId || '');
  if (!id.startsWith(WIDGET_PREFIX)) return null;
  const slug = id.slice(WIDGET_PREFIX.length);
  return isValidSlug(slug) ? slug : null;
};

/** "Sal’s Café & Bar" → "sals-cafe-bar"; "store" when nothing usable is left. */
const slugify = (name) => {
  const base = String(name || '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/g, '');
  return isValidSlug(base) ? base : 'store';
};

/** The store whose current (else previous) slug this is, or null. */
async function findVenueBySlug(slug) {
  if (!isValidSlug(slug)) return null;
  const venues = db.collection(STICKER_COLLECTIONS.STICKER_VENUES);
  const current = await venues.where('storeWidget.slug', '==', slug).limit(1).get();
  const doc = current.docs[0]
    || (await venues.where('storeWidget.previousSlugs', 'array-contains', slug).limit(1).get()).docs[0];
  return doc ? { venueId: doc.id, ...doc.data() } : null;
}

/** Venues (other than `venueId`) holding this slug now or before. */
const slugHolders = async (slug, venueId, reader = (q) => q.get()) => {
  const venues = db.collection(STICKER_COLLECTIONS.STICKER_VENUES);
  const [current, previous] = await Promise.all([
    reader(venues.where('storeWidget.slug', '==', slug).limit(5)),
    reader(venues.where('storeWidget.previousSlugs', 'array-contains', slug).limit(5))
  ]);
  return [...current.docs, ...previous.docs].filter((doc) => doc.id !== venueId);
};

/** The store's name as a slug, with -2, -3… until it's free. */
async function suggestSlug(venue) {
  const base = slugify(venue && (venue.venueName || venue.placeName));
  for (let n = 1; n <= 50; n++) {
    const suffix = n === 1 ? '' : `-${n}`;
    const slug = `${base.slice(0, SLUG_MAX - suffix.length).replace(/-+$/g, '')}${suffix}`;
    if (!isValidSlug(slug)) continue;
    if ((await slugHolders(slug, venue && venue.venueId)).length === 0) return slug;
  }
  return `${base.slice(0, 21)}-${Date.now().toString(36).slice(-8)}`.replace(/-+/g, '-');
}

// ---------- Config ----------

const sectionsOf = (config) => {
  const saved = (config && config.sections) || {};
  return Object.fromEntries(SECTION_KEYS.map((key) =>
    [key, OPT_IN_SECTIONS.includes(key) ? saved[key] === true : saved[key] !== false]));
};

/** The saved config with every default filled in; null when there is none. */
const configOf = (venue) => {
  const raw = venue && venue.storeWidget;
  if (!raw || typeof raw !== 'object' || !isValidSlug(raw.slug)) return null;
  return {
    enabled: raw.enabled !== false,
    slug: raw.slug,
    tagline: typeof raw.tagline === 'string' && raw.tagline.trim() ? raw.tagline.trim() : null,
    accentHex: ACCENT_RE.test(raw.accentHex || '') ? raw.accentHex.toUpperCase() : DEFAULT_ACCENT,
    symbolName: SYMBOL_RE.test(raw.symbolName || '') ? raw.symbolName : DEFAULT_SYMBOL,
    sections: sectionsOf(raw),
    eventsCircleId: raw.eventsCircleId || null,
    ridesCircleId: raw.ridesCircleId || null,
    shopLinks: Array.isArray(raw.shopLinks) ? raw.shopLinks : [],
    createdAt: raw.createdAt || null,
    updatedAt: raw.updatedAt || null
  };
};

/** Customers can see it: the widget is on and the store is active. */
const isLive = (venue) => {
  const config = configOf(venue);
  // An online store waiting for approval has no public widget page either (onlineStore/storeState)
  return !!(config && config.enabled && venue.active !== false) && !require('./onlineStore/storeState').hiddenFromPublic(venue);
};

const isHttps = (url) => {
  try { return new URL(url).protocol === 'https:'; } catch (e) { return false; }
};
const isHttp = (url) => {
  try { return ['http:', 'https:'].includes(new URL(url).protocol); } catch (e) { return false; }
};

/**
 * An owner's edits, checked. Pure: slug uniqueness and circle ownership are
 * checked by saveConfig. `createdAt` is never taken from the body (the free
 * 90 days can't be restarted). Returns { config, errors }.
 */
function cleanConfig(input, current = null) {
  const body = input && typeof input === 'object' ? input : {};
  const next = { ...(current || {}) };
  const errors = [];

  if ('enabled' in body) {
    if (typeof body.enabled !== 'boolean') errors.push('enabled must be true or false');
    else next.enabled = body.enabled;
  }
  if ('slug' in body) {
    const slug = typeof body.slug === 'string' ? body.slug.trim().toLowerCase() : '';
    if (!isValidSlug(slug)) errors.push('The link name must be 2–30 letters, numbers or dashes, starting with a letter or number');
    else next.slug = slug;
  }
  if ('tagline' in body) {
    if (body.tagline === null || body.tagline === '') next.tagline = null;
    else if (typeof body.tagline !== 'string') errors.push('tagline must be text');
    else if (body.tagline.trim().length > MAX_TAGLINE) errors.push(`The tagline is ${body.tagline.trim().length} characters; ${MAX_TAGLINE} at most`);
    else next.tagline = body.tagline.trim() || null;
  }
  if ('accentHex' in body) {
    if (body.accentHex === null || body.accentHex === '') next.accentHex = DEFAULT_ACCENT;
    else if (!ACCENT_RE.test(String(body.accentHex))) errors.push('accentHex must look like #1F6FEB');
    else next.accentHex = String(body.accentHex).toUpperCase();
  }
  if ('symbolName' in body) {
    if (body.symbolName === null || body.symbolName === '') next.symbolName = DEFAULT_SYMBOL;
    else if (typeof body.symbolName !== 'string' || body.symbolName.length > 60 || !SYMBOL_RE.test(body.symbolName)) errors.push('symbolName must be an SF Symbol name');
    else next.symbolName = body.symbolName;
  }
  if ('sections' in body) {
    const sections = body.sections;
    if (!sections || typeof sections !== 'object' || Array.isArray(sections)) errors.push('sections must be an object');
    else {
      const unknown = Object.keys(sections).filter((key) => !SECTION_KEYS.includes(key));
      const notBool = Object.entries(sections).filter(([, value]) => typeof value !== 'boolean').map(([key]) => key);
      if (unknown.length) errors.push(`Unknown sections: ${unknown.join(', ')}`);
      else if (notBool.length) errors.push(`Sections must be true or false: ${notBool.join(', ')}`);
      else next.sections = { ...sectionsOf(next), ...sections };
    }
  }
  if ('eventsCircleId' in body) {
    if (body.eventsCircleId === null || body.eventsCircleId === '') next.eventsCircleId = null;
    else if (typeof body.eventsCircleId !== 'string' || body.eventsCircleId.length > 128) errors.push('eventsCircleId must be a circle id');
    else next.eventsCircleId = body.eventsCircleId;
  }
  if ('ridesCircleId' in body) {
    if (body.ridesCircleId === null || body.ridesCircleId === '') next.ridesCircleId = null;
    else if (typeof body.ridesCircleId !== 'string' || body.ridesCircleId.length > 128) errors.push('ridesCircleId must be a circle id');
    else next.ridesCircleId = body.ridesCircleId;
  }
  if ('shopLinks' in body) {
    if (body.shopLinks === null) next.shopLinks = [];
    else if (!Array.isArray(body.shopLinks)) errors.push('shopLinks must be a list');
    else if (body.shopLinks.length > MAX_SHOP_LINKS) errors.push(`At most ${MAX_SHOP_LINKS} shop links`);
    else {
      const links = [];
      body.shopLinks.forEach((link, i) => {
        const title = link && typeof link.title === 'string' ? link.title.trim() : '';
        const url = link && typeof link.url === 'string' ? link.url.trim() : '';
        if (!title || title.length > MAX_SHOP_TITLE) errors.push(`Shop link ${i + 1} needs a title of ${MAX_SHOP_TITLE} characters or fewer`);
        else if (!isHttps(url) || url.length > 500) errors.push(`Shop link ${i + 1} must be an https:// link`);
        else links.push({ title, url });
      });
      next.shopLinks = links;
    }
  }
  return { config: next, errors };
}

// ---------- Access (owner editing) ----------

/**
 * May the store's team edit its widget? Business (or a comp), or within 90
 * days of the widget's creation; a store with no widget yet may create one
 * (that starts the 90 days). `ownerUser` is the venue OWNER's user doc
 * (the subscription belongs to the store), not the caller's.
 * reason ∈ 'super_user' | 'business' | 'not_started' | 'free_window' | 'upgrade_required'
 */
function accessFor(venue, ownerUser, { now = Date.now(), callerIsSuperUser = false } = {}) {
  const config = configOf(venue);
  const createdMs = config && config.createdAt ? Date.parse(config.createdAt) : NaN;
  const freeUntil = Number.isFinite(createdMs) ? new Date(createdMs + FREE_MS).toISOString() : null;
  if (callerIsSuperUser) return { allowed: true, freeUntil, reason: 'super_user' };
  if (isCompActive(venue) || isOwnerPremiumForVenue(ownerUser, venue && venue.venueId, venue)) {
    return { allowed: true, freeUntil, reason: 'business' };
  }
  if (!freeUntil) return { allowed: true, freeUntil: null, reason: 'not_started' };
  if (now < Date.parse(freeUntil)) return { allowed: true, freeUntil, reason: 'free_window' };
  return { allowed: false, freeUntil, reason: 'upgrade_required' };
}

const ownerUserOf = async (venue) => {
  if (!venue || !venue.ownerUserId) return null;
  const doc = await db.collection(COLLECTIONS.USERS).doc(venue.ownerUserId).get();
  return doc.exists ? doc.data() : null;
};

/**
 * Whose circles "Find us at" may use: the caller's own; a super-user setting
 * up someone's store also gets the store owner's (a manager never sees the
 * owner's personal circles).
 */
const circleOwnersFor = (venue, caller) => [...new Set([
  caller.uid,
  caller.isSuperUser === true && venue ? venue.ownerUserId : null
].filter(Boolean))];

/**
 * The circles the editor offers: the caller's own (a super-user also gets the
 * venue owner's), plus whatever the widget already uses. A circle picked from
 * another account (KnightATV's come from its brand account) used to be
 * missing here, so the editor showed "None" for it and offered only a red
 * "None" to tap, which cleared it (Wes, 2026-12-02).
 */
async function circleChoices(venue, caller) {
  const owners = circleOwnersFor(venue, caller);
  const widget = (venue && venue.storeWidget) || {};
  const chosenIds = [...new Set([widget.eventsCircleId, widget.ridesCircleId].filter(Boolean))];
  const [snaps, chosen] = await Promise.all([
    Promise.all(owners.map((uid) =>
      db.collection(COLLECTIONS.CIRCLES).where('owner', '==', uid).limit(200).get())),
    Promise.all(chosenIds.map((id) => db.collection(COLLECTIONS.CIRCLES).doc(id).get()))
  ]);
  const seen = new Set();
  return [...snaps.flatMap((snap) => snap.docs), ...chosen.filter((doc) => doc.exists)]
    .filter((doc) => !doc.data().deletedAt && !seen.has(doc.id) && seen.add(doc.id))
    .map((doc) => ({ id: doc.id, name: doc.data().name || 'Untitled circle' }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function memberCount(venueId) {
  const snap = await db.collection(COLLECTIONS.STORE_WIDGET_MEMBERS).where('venueId', '==', venueId).get();
  return snap.docs.filter((doc) => !doc.data().removedAt).length;
}

/** The owner's screen: GET /rewards/venues/:venueId/store-widget */
async function ownerView(venue, caller) {
  const config = configOf(venue);
  const [ownerUser, members, circles, suggestedSlug] = await Promise.all([
    ownerUserOf(venue),
    memberCount(venue.venueId),
    circleChoices(venue, caller),
    config ? Promise.resolve(config.slug) : suggestSlug(venue)
  ]);
  return {
    config,
    suggestedSlug,
    members,
    access: accessFor(venue, ownerUser, { callerIsSuperUser: caller.isSuperUser === true }),
    circles,
    installUrl: config ? installUrlFor(config.slug) : null
  };
}

/** PUT /rewards/venues/:venueId/store-widget: create or change the widget. */
async function saveConfig(venue, caller, body, { now = Date.now() } = {}) {
  const ownerUser = await ownerUserOf(venue);
  const access = accessFor(venue, ownerUser, { now, callerIsSuperUser: caller.isSuperUser === true });
  if (!access.allowed) {
    throw new ServiceError(403, 'UPGRADE_REQUIRED',
      'Your store widget’s free 90 days are over. Upgrade to FavCircles Business to keep editing it; customers still see it.',
      { upgradeRequired: true, freeUntil: access.freeUntil });
  }

  const current = venue.storeWidget && typeof venue.storeWidget === 'object' ? venue.storeWidget : null;
  const { config, errors } = cleanConfig(body, current);
  if (errors.length) throw new ServiceError(400, 'INVALID_STORE_WIDGET', errors.join('. '));

  for (const [key, label] of [['eventsCircleId', 'Find us at'], ['ridesCircleId', 'Places to ride']]) {
    if (!config[key] || config[key] === (current && current[key])) continue;
    const circle = await db.collection(COLLECTIONS.CIRCLES).doc(config[key]).get();
    const ownerOk = circle.exists && !circle.data().deletedAt
      && circleOwnersFor(venue, caller).some((uid) => isSameUser(circle.data().owner, uid));
    if (!ownerOk) throw new ServiceError(400, 'CIRCLE_NOT_YOURS', `Pick one of your own circles for “${label}”`);
  }

  if (!config.slug) config.slug = await suggestSlug(venue);
  const stamp = new Date(now).toISOString();
  const venueRef = db.collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(venue.venueId);

  const saved = await db.runTransaction(async (tx) => {
    const fresh = await tx.get(venueRef);
    if (!fresh.exists) throw new ServiceError(404, 'VENUE_NOT_FOUND', 'Store not found');
    const stored = fresh.data().storeWidget || {};
    const holders = await slugHolders(config.slug, venue.venueId, (q) => tx.get(q));
    if (holders.length) throw new ServiceError(409, 'SLUG_TAKEN', 'Another store already uses that link name');

    const previous = Array.isArray(stored.previousSlugs) ? stored.previousSlugs : [];
    const previousSlugs = stored.slug && stored.slug !== config.slug
      ? [stored.slug, ...previous].filter((s) => s !== config.slug).slice(0, MAX_PREVIOUS_SLUGS)
      : previous.filter((s) => s !== config.slug);
    const next = {
      enabled: config.enabled !== false,
      slug: config.slug,
      tagline: config.tagline || null,
      accentHex: config.accentHex || DEFAULT_ACCENT,
      symbolName: config.symbolName || DEFAULT_SYMBOL,
      sections: sectionsOf(config),
      eventsCircleId: config.eventsCircleId || null,
      ridesCircleId: config.ridesCircleId || null,
      shopLinks: config.shopLinks || [],
      previousSlugs,
      // Write-once: the free 90 days run from here
      createdAt: stored.createdAt || stamp,
      updatedAt: stamp
    };
    tx.update(venueRef, { storeWidget: next, updatedAt: stamp });
    return next;
  });

  const configOut = configOf({ storeWidget: saved });
  return { config: configOut, installUrl: installUrlFor(saved.slug) };
}

// ---------- Customer reads ----------

/** The store behind a widget id, live for customers; 404 otherwise. */
async function resolveLive(widgetId) {
  const venue = await findVenueBySlug(slugFromWidgetId(widgetId));
  if (!venue || !isLive(venue)) throw notFound();
  return venue;
}

/** StoreDescriptor: what a Widgets tab row and the "My Stores" stack show. */
async function descriptorFor(venue, { coverUrl } = {}) {
  const config = configOf(venue) || {};
  let cover = coverUrl;
  if (cover === undefined) {
    const globalPlaceId = await venueGlobalPlaceId(venue).catch(() => null);
    cover = await coverUrlFor({ ...venue, globalPlaceId }).catch(() => null);
  }
  return {
    widgetId: widgetIdFor(config.slug),
    venueId: venue.venueId,
    title: venue.venueName || venue.placeName || 'Store',
    subtitle: config.tagline || DEFAULT_SUBTITLE,
    symbolName: config.symbolName || DEFAULT_SYMBOL,
    accentHex: config.accentHex || DEFAULT_ACCENT,
    coverUrl: cover || null
  };
}

const latLngOf = (venue, globalPlace) => {
  const loc = venue && venue.location;
  if (loc && Number.isFinite(loc.lat) && Number.isFinite(loc.lng)) return { lat: loc.lat, lng: loc.lng };
  const geo = globalPlace && globalPlace.location;
  if (geo && Array.isArray(geo.coordinates) && geo.coordinates.length === 2) {
    // GeoJSON: [lng, lat]
    return { lat: geo.coordinates[1], lng: geo.coordinates[0] };
  }
  if (geo && Number.isFinite(geo.latitude) && Number.isFinite(geo.longitude)) return { lat: geo.latitude, lng: geo.longitude };
  return { lat: null, lng: null };
};

/** Offers and announcements, as the widget's Specials list. */
const specialsFor = (venue) => [
  ...activeOffers(venue)
    .filter((o) => o && o.title)
    .map((o) => ({
      id: o.offerId,
      kind: 'offer',
      title: String(o.title),
      body: Number.isInteger(o.pointsCost) && o.pointsCost > 0 ? `${o.pointsCost} points` : null,
      endsAt: null,
      imageUrl: null
    })),
  ...rewardService.activeAnnouncements(venue).map((a) => ({
    id: a.announcementId,
    kind: 'announcement',
    title: String(a.title || ''),
    body: a.message ? String(a.message) : null,
    endsAt: a.expiresAt || null,
    imageUrl: a.imageUrl && isHttps(a.imageUrl) ? a.imageUrl : null
  }))
];

/** "Find us at": places in the chosen circle that anyone may see. */
async function eventsFor(circleId) {
  if (!circleId) return [];
  const circleDoc = await db.collection(COLLECTIONS.CIRCLES).doc(circleId).get();
  if (!circleDoc.exists || circleDoc.data().deletedAt) return [];
  const circle = { id: circleDoc.id, ...circleDoc.data() };
  const snap = await db.collection(COLLECTIONS.PLACES).where('circleId', '==', circleId).limit(200).get();
  return snap.docs
    .map((doc) => ({ id: doc.id, ...doc.data() }))
    // No viewer: only what a stranger could see (the place's own tier, else
    // the circle's, must be public on a public profile)
    .filter((place) => !place.deletedAt && canSeePlace(place, circle, null, null))
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))
    .slice(0, MAX_EVENTS)
    .map((place) => ({
      id: place.globalPlaceId || place.id,
      title: place.name || 'A place',
      subtitle: (typeof place.publicNotes === 'string' && place.publicNotes.trim()) || place.address || null,
      date: null,
      globalPlaceId: place.globalPlaceId || null
    }));
}

/** The owner's links, then the brand storefront's website and catalog. */
const shopFor = (config, ownerUser) => {
  const rows = [...(config.shopLinks || [])];
  const storefront = ownerUser && ownerUser.storefront && ownerUser.storefront.enabled === true ? ownerUser.storefront : null;
  if (storefront && isHttp(storefront.catalogUrl)) rows.push({ title: 'Shop', url: storefront.catalogUrl });
  if (storefront && isHttp(storefront.website)) rows.push({ title: 'Website', url: storefront.website });
  const seen = new Set();
  return rows.filter((row) => row && row.url && !seen.has(row.url) && seen.add(row.url))
    .map(({ title, url }) => ({ title, url }));
};

/** StoreWidgetPayload for one customer (GET /widgets/stores/:widgetId). */
async function payloadFor(venue, uid, { isSuperUser = false } = {}) {
  const config = configOf(venue);
  if (!config) throw notFound();
  const sections = config.sections;
  const globalPlaceId = await venueGlobalPlaceId(venue).catch(() => null);

  const [globalDoc, ownerUser, userDoc, memberDoc, loyaltyLive, coverUrl, events] = await Promise.all([
    globalPlaceId ? db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(globalPlaceId).get() : null,
    ownerUserOf(venue),
    db.collection(COLLECTIONS.USERS).doc(uid).get(),
    db.collection(COLLECTIONS.STORE_WIDGET_MEMBERS).doc(memberId(venue.venueId, uid)).get(),
    isVenueLoyaltyActive(venue).catch(() => false),
    coverUrlFor({ ...venue, globalPlaceId }).catch(() => null),
    sections.events ? eventsFor(config.eventsCircleId).catch(() => []) : []
  ]);
  // Where riders log rides: the store's "places to ride" circle
  const rideSpots = sections.garage && config.ridesCircleId
    ? (await eventsFor(config.ridesCircleId).catch(() => [])).map((e) => ({ title: e.title, globalPlaceId: e.globalPlaceId }))
    : [];
  const globalPlace = globalDoc && globalDoc.exists ? globalDoc.data() : null;
  const google = (globalPlace && globalPlace.googleData) || {};
  const storefront = ownerUser && ownerUser.storefront && ownerUser.storefront.enabled === true ? ownerUser.storefront : {};
  const userData = userDoc.exists ? userDoc.data() : {};
  const points = rewardService.venuePointsFrom(userData, venue.venueId);
  const next = loyaltyLive
    ? rewardProgress.nextReward(activeOffers(venue), points, rewardService.effectiveEarnRate(venue))
    : null;
  const isVirtual = venue.isVirtual === true;
  const { lat, lng } = isVirtual ? { lat: null, lng: null } : latLngOf(venue, globalPlace);

  return {
    store: {
      ...(await descriptorFor(venue, { coverUrl })),
      about: storefront.about || (globalPlace && globalPlace.description) || null,
      website: (isHttp(storefront.website) && storefront.website) || (isHttp(google.website) && google.website) || null,
      phone: google.phone || null,
      email: storefront.contactEmail || null,
      address: isVirtual ? null : (venue.placeAddress || (globalPlace && globalPlace.address) || null),
      isVirtual,
      globalPlaceId: globalPlaceId || null,
      lat,
      lng
    },
    sections,
    me: {
      added: memberDoc.exists && !memberDoc.data().removedAt,
      points,
      nextReward: next ? { title: next.title, points: next.pointsCost } : null,
      following: !!(globalPlace && (globalPlace.followers || []).includes(uid)),
      alerts: !!(globalPlace && alertAudience(globalPlace).includes(uid)),
      // The store's team may hide a build from its wall
      isTeam: isSuperUser === true || isVenueTeamMember(venue, uid)
    },
    specials: sections.specials && loyaltyLive ? specialsFor(venue) : [],
    events: sections.events ? events : [],
    shop: sections.shop ? shopFor(config, ownerUser) : [],
    rideSpots,
    installUrl: installUrlFor(config.slug)
  };
}

// ---------- Membership ----------

const memberId = (venueId, uid) => `${venueId}_${uid}`;

/** POST /widgets/stores/:widgetId/add — idempotent; re-adding clears removedAt. */
async function addMember(uid, widgetId) {
  const venue = await resolveLive(widgetId);
  const ref = db.collection(COLLECTIONS.STORE_WIDGET_MEMBERS).doc(memberId(venue.venueId, uid));
  const existing = await ref.get();
  const id = widgetIdFor(configOf(venue).slug);
  if (existing.exists && !existing.data().removedAt) {
    if (existing.data().widgetId !== id) await ref.update({ widgetId: id });
  } else {
    await ref.set({ venueId: venue.venueId, userId: uid, widgetId: id, addedAt: nowIso(), removedAt: null });
  }
  return { store: await descriptorFor(venue) };
}

/** DELETE /widgets/stores/:widgetId — sets removedAt (the row is kept). */
async function removeMember(uid, widgetId) {
  const venue = await findVenueBySlug(slugFromWidgetId(widgetId));
  if (!venue) return { ok: true };
  const ref = db.collection(COLLECTIONS.STORE_WIDGET_MEMBERS).doc(memberId(venue.venueId, uid));
  const existing = await ref.get();
  if (existing.exists && !existing.data().removedAt) await ref.update({ removedAt: nowIso() });
  return { ok: true };
}

/** GET /widgets/stores/mine — stores this user added that are still live. */
async function listMine(uid) {
  // One equality (no composite index); removed rows filtered here
  const snap = await db.collection(COLLECTIONS.STORE_WIDGET_MEMBERS).where('userId', '==', uid).get();
  const rows = snap.docs.map((doc) => doc.data()).filter((row) => !row.removedAt && row.venueId)
    .sort((a, b) => String(a.addedAt || '').localeCompare(String(b.addedAt || '')));
  if (!rows.length) return { stores: [] };
  const venueRefs = rows.map((row) => db.collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(row.venueId));
  const venueDocs = await db.getAll(...venueRefs);
  const venues = venueDocs.filter((doc) => doc.exists)
    .map((doc) => ({ venueId: doc.id, ...doc.data() }))
    .filter(isLive);
  return { stores: await Promise.all(venues.map((venue) => descriptorFor(venue))) };
}

/**
 * The place page's ⋯ menu offers "Add <store>'s widget" (Wes, 2026-12-01:
 * "lets not clutter the placeview with yet another button"). Null when the
 * store has no live widget. Pure apart from the one membership read.
 */
async function placePageWidget(venue, uid) {
  if (!isLive(venue)) return null;
  const config = configOf(venue);
  const member = uid
    ? await db.collection(COLLECTIONS.STORE_WIDGET_MEMBERS).doc(memberId(venue.venueId, uid)).get().catch(() => null)
    : null;
  return {
    widgetId: widgetIdFor(config.slug),
    title: venue.venueName || venue.placeName || 'Store',
    added: !!(member && member.exists && !member.data().removedAt)
  };
}

// ---------- Customer actions ----------

/** POST /widgets/stores/:widgetId/redeem — a code for THIS store only. */
async function redeemAtStore(uid, widgetId, code) {
  const venue = await resolveLive(widgetId);
  if (!configOf(venue).sections.redeem) {
    throw new ServiceError(400, 'REDEEM_OFF', 'This store isn’t taking codes in its widget');
  }
  const result = await redemptionCodes.redeem({ userId: uid, code, venueId: venue.venueId });
  const userDoc = await db.collection(COLLECTIONS.USERS).doc(uid).get();
  const balance = rewardService.venuePointsFrom(userDoc.exists ? userDoc.data() : {}, venue.venueId);
  const name = venue.venueName || 'this store';
  return {
    points: result.duplicate ? 0 : result.points,
    balance,
    message: result.duplicate
      ? `That code is already on your card at ${name}.`
      : `+${result.points} ${result.points === 1 ? 'point' : 'points'} at ${name}`
  };
}

/**
 * POST /widgets/stores/:widgetId/follow { follow, alerts } — the place
 * follow and the store's bell, by the same rules as the place page.
 * Following never turns alerts on by itself; unfollowing turns them off.
 */
async function setFollow(uid, widgetId, { follow, alerts } = {}) {
  const venue = await resolveLive(widgetId);
  if (typeof follow !== 'boolean') throw new ServiceError(400, 'FOLLOW_REQUIRED', 'follow must be true or false');
  if (alerts !== undefined && typeof alerts !== 'boolean') throw new ServiceError(400, 'ALERTS_INVALID', 'alerts must be true or false');
  const globalPlaceId = await venueGlobalPlaceId(venue).catch(() => null);
  if (!globalPlaceId) throw new ServiceError(400, 'NO_PLACE', 'This store has no place page to follow yet');
  const ref = db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(globalPlaceId);
  try {
    if (follow) {
      await placeFollow.followPlace(uid, ref);
      if (alerts !== undefined) await setAlerts(ref, uid, alerts);
    } else {
      await placeFollow.unfollowPlace(uid, ref);
    }
  } catch (error) {
    // A store pointing at a place record that is gone
    if (error.statusCode === 404) throw new ServiceError(400, 'NO_PLACE', 'This store has no place page to follow yet');
    throw error;
  }
  const fresh = await ref.get();
  const data = fresh.exists ? fresh.data() : {};
  return {
    following: (data.followers || []).includes(uid),
    alerts: alertAudience(data).includes(uid)
  };
}

module.exports = {
  WIDGET_PREFIX,
  FREE_DAYS,
  SECTION_KEYS,
  OPT_IN_SECTIONS,
  DEFAULT_ACCENT,
  DEFAULT_SYMBOL,
  isValidSlug,
  slugify,
  widgetIdFor,
  slugFromWidgetId,
  installUrlFor,
  findVenueBySlug,
  suggestSlug,
  configOf,
  isLive,
  cleanConfig,
  accessFor,
  ownerView,
  saveConfig,
  resolveLive,
  descriptorFor,
  payloadFor,
  addMember,
  removeMember,
  listMine,
  placePageWidget,
  ownerUserOf,
  shopFor,
  redeemAtStore,
  setFollow
};
