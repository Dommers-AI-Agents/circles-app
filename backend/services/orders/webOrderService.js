// backend/services/orders/webOrderService.js — a store's public ordering
// page, order.favcircles.com/<slug> (Wes, 2026-10-28): the same menu and
// the same order queue as the app, for people without the app. Guest
// checkout (name + phone, email optional); the order's status link carries
// a signed token that can only ever read or cancel that one order.
const jwt = require('jsonwebtoken');
const { jwtSecret } = require('../../config/secrets');
const { getFirestore } = require('../../config/firebase');
const { ServiceError } = require('../../utils/serviceError');
const { GLOBAL_COLLECTIONS } = require('../../models/GlobalPlace');
const { isVenueBusinessLive } = require('../ownerSubscriptionService');
const dailyBudget = require('../dailyBudget');
const slugs = require('../venueSlugService');
const { hasMenu, offeringsLabel } = require('../venueStorefront');
const { formatHours, openState } = require('../../utils/hoursText');
const { googleScore } = require('../venueInsights');
const rules = require('./orderRules');
const orders = require('./orderService');
const { cleanGuest, guestKeyFor, GUEST_LIMITS } = require('./guestRules');

const { OPEN } = rules;
const TOKEN_PURPOSE = 'web_order';
const TOKEN_TTL = '30d';

const secret = () => jwtSecret();

/** Which photo fronts the page: the owner's cover, else the first photo. */
const coverPhotoOf = (place) => {
  if (!place) return null;
  if (place.coverPhotoUrl) return place.coverPhotoUrl;
  const first = (place.photos || [])[0];
  return typeof first === 'string' ? first : (first && first.url) || null;
};

/**
 * The store behind a slug, or null when there's no page to show (unknown
 * slug, store gone). A retired alias answers
 * { redirectTo } so old links still land.
 */
async function pageFor(slug, { db = getFirestore() } = {}) {
  const hit = await slugs.resolve(slug, { db });
  if (!hit) return null;
  const venue = await orders.loadVenue(db, hit.venueId).catch(() => null);
  if (!venue || venue.active === false) return null;
  if (hit.retired && venue.slug && venue.slug !== slug) return { redirectTo: venue.slug };
  if (!venue.slug || venue.slug !== slug) return null;
  // Every store on FavCircles has a page (Wes, 2026-12-04: "set it up for
  // every claimed store (or ones opened with store admin, like the QR codes
  // today)" — a stickerVenues row exists only for those). Ordering, rewards
  // and the waitlist are still sections that need Business.
  const live = await isVenueBusinessLive(venue);
  let place = null;
  if (venue.globalPlaceId) {
    const doc = await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(venue.globalPlaceId).get().catch(() => null);
    place = doc && doc.exists ? doc.data() : null;
  }
  // A store whose Business ran out keeps everything, but its site waits
  // behind a "coming soon" page until the owner signs up again (Wes,
  // 2026-12-04: "The site should stay there but not be accessible and simply
  // have a sign up or coming soon. This way the store owner can sign up again
  // and start where they left off"). A store that never started is shown.
  let paused = false;
  if (!live) {
    const subs = require('../ownerSubscriptionService');
    const status = await subs.venueLoyaltyStatus(venue).catch(() => ({ active: true }));
    paused = !status.active && status.reason === 'lapsed' && !(await subs.loyaltyNeverStarted(venue));
  }
  // An online store (services/onlineStore): one rule says whether its
  // address opens, whether it is marked "Preview", and whether it may sell
  const store = await require('../onlineStore/onlineStoreService').stateFor(venue, { db });
  const sells = store.online ? store.canSell === true : live;
  return { venue, place, live, paused, store, ordering: rules.orderingFor(venue, { live: sells }), isTestStore: venue.isTestStore === true };
}

const MAX_PHOTOS = 8;

/**
 * The store's About words, without lines that only repeat its contact details
 * ("Phone: …", "Website: …" came in with some imports; Finders' Coffee's was
 * nothing else, 2026-12-10). Null when nothing else is left. Pure.
 */
function aboutText(raw) {
  const kept = String(raw || '').split(/\r?\n/)
    .filter((line) => !/^\s*(phone|tel|telephone|website|web|email|e-mail|address)\s*:/i.test(line))
    .join('\n').trim();
  return kept ? kept.slice(0, DESCRIPTION_MAX) : null;
}

const CATEGORY_WORDS = {
  cafe: 'Café', coffee: 'Coffee shop', restaurant: 'Restaurant', bar: 'Bar', bakery: 'Bakery', retail: 'Shop',
  fitness: 'Fitness', salon: 'Salon', beauty: 'Beauty', brewery: 'Brewery', winery: 'Winery', hotel: 'Hotel',
  market: 'Market', grocery: 'Market', dessert: 'Desserts', pizza: 'Pizza', entertainment: 'Entertainment'
};

/** "Café · Charlotte, NC" from the category and the address's city and state. Pure. */
function kickerOf(category, address) {
  const kind = CATEGORY_WORDS[String(category || '').toLowerCase()] || null;
  const parts = String(address || '').split(',').map((x) => x.trim()).filter(Boolean)
    .filter((x) => !/^(united states|usa|us)$/i.test(x))
    // A zip written as its own part ("…, NC, 28203, …")
    .filter((x) => !/^\d{5}(-\d{4})?$/.test(x));
  let city = null;
  if (parts.length >= 3) {
    const state = parts[parts.length - 1].replace(/\s*\d{5}(-\d{4})?$/, '').trim();
    city = [parts[parts.length - 2], state].filter(Boolean).join(', ');
  }
  return [kind, city].filter(Boolean).join(' · ') || null;
}

/** Google's service flags as words: Dine-in, Takeout, Delivery, Reservations, Curbside pickup. Pure. */
function goodToKnowOf(g) {
  const out = [];
  if (g.dineIn) out.push('Dine-in');
  if (g.takeout) out.push('Takeout');
  if (g.delivery) out.push('Delivery');
  if (g.curbsidePickup) out.push('Curbside pickup');
  if (g.reservable) out.push('Reservations');
  return out;
}
const DESCRIPTION_MAX = 600;

/** The store's public photos, cover first, as URLs. */
const photosOf = (place) => {
  if (!place) return [];
  const list = (place.photos || [])
    .filter((p) => p && (typeof p === 'string' || (p.url && !p.removedAt && !p.isPrivate && p.hidden !== true)))
    .map((p) => (typeof p === 'string' ? p : p.url));
  const cover = coverPhotoOf(place);
  const ordered = cover ? [cover, ...list.filter((u) => u !== cover)] : list;
  return [...new Set(ordered)].slice(0, MAX_PHOTOS);
};

/** Live announcements (not expired), events first by date. */
const announcementsOf = (venue, now = new Date()) => {
  const nowIso = now.toISOString();
  return (venue.announcements || [])
    .filter((a) => a && a.title && (!a.expiresAt || String(a.expiresAt) > nowIso))
    .filter((a) => !a.event || !a.event.endsAt || String(a.event.endsAt) > nowIso || !a.event.startsAt || String(a.event.startsAt) > nowIso)
    .map((a) => ({
      title: a.title, message: a.message || null,
      event: a.event ? { startsAt: a.event.startsAt || null, localDate: a.event.localDate || null, localTime: a.event.localTime || null, isFree: a.event.isFree === true } : null
    }))
    .sort((a, b) => (a.event ? 0 : 1) - (b.event ? 0 : 1));
};

/** The store's FavCircles score and Google rating, from the hourly Insights cache (never computed on a page view). */
const scoreOf = (venue, place) => {
  const cached = venue.insightsCache && venue.insightsCache['30d'] && venue.insightsCache['30d'].data;
  const score = cached && cached.score;
  const gd = (place && place.googleData) || {};
  const rated = googleScore(place && place.googleData);
  // Tapping the rating opens the store's Google reviews in a new tab (Wes, 2026-12-10)
  const pid = place && (place.googlePlaceId || gd.placeId);
  const url = gd.mapsUrl || (pid ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent((place && place.name) || 'place')}&query_place_id=${encodeURIComponent(pid)}` : null);
  const google = rated ? { ...rated, url } : null;
  if (!score && !google) return null;
  return {
    average: score && typeof score.average === 'number' ? score.average : null,
    ratings: (score && score.ratings) || 0,
    recommend: (score && score.recommend) || 0,
    google
  };
};

/** Earn here: the rate and the first reward, while the loyalty program is live. */
const earnOf = async (venue) => {
  const { venueLoyaltyStatus } = require('../ownerSubscriptionService');
  const status = await venueLoyaltyStatus(venue).catch(() => ({ active: false }));
  if (!status.active) return null;
  const rewardService = require('../rewardService');
  const progress = require('../rewardProgress');
  const { activeOffers } = require('../venueHelpers');
  const first = progress.firstReward(activeOffers(venue));
  return {
    earnRate: rewardService.effectiveEarnRate(venue),
    savePoints: rewardService.effectiveSavePoints(venue),
    firstReward: first ? { title: first.title, pointsCost: first.pointsCost } : null,
    offers: progress.rewardLadder(activeOffers(venue)).slice(0, 6)
  };
};

/** The store's buttons (Reserve, Order, Catering, Book, Menu): links the owner set, minus the ones hidden. */
const actionsOf = (venue) => {
  const { ACTION_KEYS, ACTION_LABELS } = require('../venueStorefront');
  const s = (venue.storefront && venue.storefront.actions) || {};
  const hidden = new Set(Array.isArray(s.hide) ? s.hide : []);
  return ACTION_KEYS.filter((k) => s[k] && !hidden.has(k)).map((k) => ({ key: k, label: ACTION_LABELS[k], url: String(s[k]) }));
};

/** Everything the store page shows beyond the menu: the website parts (2026-11-09). */
async function siteProjection(venue, place, { live = true } = {}) {
  const loc = (place && place.location) || venue.location || null;
  const coords = loc && Array.isArray(loc.coordinates) ? { latitude: loc.coordinates[1], longitude: loc.coordinates[0] }
    : loc && typeof loc.lat === 'number' ? { latitude: loc.lat, longitude: loc.lng }
      : loc && typeof loc.latitude === 'number' ? { latitude: loc.latitude, longitude: loc.longitude } : null;
  // The owner's About, else the store's story from its own site, else a
  // short intro from facts (services/storeAbout; Wes, 2026-12-10)
  const about = require('../storeAbout').aboutFor({ ownerText: aboutText((place && place.description) || venue.description || ''), venue, place });
  return {
    description: about.text,
    aboutSource: about.source,
    aboutFrom: about.from,
    // A store with no place record shows the gallery its owner built
    photos: place ? photosOf(place) : ((venue.storefront && venue.storefront.gallery) || []).map((x) => x && x.url).filter(Boolean).slice(0, MAX_PHOTOS),
    announcements: announcementsOf(venue),
    score: scoreOf(venue, place),
    earn: live ? await earnOf(venue) : null,
    actions: actionsOf(venue),
    waitlist: require('../waitlistService').waitlistFor(venue, { live }),
    location: coords,
    site: require('../venueStorefront').siteSettings(venue)
  };
}

/** The stores with a public page, for the sitemap: active, with a slug, not test stores. */
async function sitemapSlugs({ db = getFirestore() } = {}) {
  const snap = await db.collection('stickerVenues').where('active', '==', true).get();
  const out = [];
  for (const doc of snap.docs) {
    const v = doc.data();
    if (!v.slug || v.isTestStore === true) continue;
    // An online store is listed once it is approved and paid for (storeState)
    if (v.onlineStore && v.onlineStore.status) {
      const store = await require('../onlineStore/onlineStoreService').stateFor({ venueId: doc.id, ...v }, { db }).catch(() => null);
      if (!store || !store.indexable) continue;
    }
    out.push({ slug: v.slug, siteDomain: v.siteDomain || null, updatedAt: v.updatedAt || null });
  }
  return out.sort((a, b) => a.slug.localeCompare(b.slug));
}

/** What the page and menu.json carry. Nothing private: no codes, no team, no keys. */
function projection(venue, place, { live = true, ordering = null } = {}) {
  const g = (place && place.googleData) || {};
  const menu = venue.storefront && venue.storefront.menu;
  // An online store has no place record: its own profile fills in (services/onlineStore)
  const own = (venue.onlineStore && venue.onlineStore.status && venue.onlineStore) || {};
  const gallery = ((venue.storefront && venue.storefront.gallery) || []).map((x) => x && x.url).filter(Boolean);
  return {
    slug: venue.slug,
    name: venue.venueName || venue.placeName || 'This store',
    address: venue.placeAddress || (place && place.address) || null,
    phone: g.phone || (place && place.phone) || own.phone || null,
    website: g.website || (place && place.website) || own.website || null,
    email: own.contactEmail || null,
    onlineOnly: venue.isVirtual === true,
    coverPhotoUrl: coverPhotoOf(place) || own.coverPhotoUrl || gallery[0] || null,
    hours: formatHours(g.openingHours || (place && place.openingHours) || null),
    // The website's hero line (2026-12-10): "Open now · until 4 PM"
    openNow: openState(g.openingHours || (place && place.openingHours) || null, g.utcOffsetMinutes),
    // "Café · Charlotte, NC" and Google's Dine-in / Takeout / Delivery
    kicker: kickerOf(venue.category, venue.placeAddress || (place && place.address) || null),
    goodToKnow: goodToKnowOf(g),
    category: venue.category || null,
    offeringsLabel: offeringsLabel(venue.category),
    ordering: live ? ordering : null,
    menu: {
      sections: ((menu && menu.sections) || []).map((s) => ({
        id: s.id, name: s.name,
        items: (s.items || []).map((i) => ({ id: i.id, name: i.name, price: i.price || null, description: i.description || null, tags: i.tags || [], ...(i.photoUrl ? { photoUrl: i.photoUrl } : {}) }))
      })).filter((s) => s.items.length),
      updatedAt: (menu && menu.updatedAt) || null
    },
    globalPlaceId: venue.globalPlaceId || null,
    // The store's window link: "Get the app" opens the store's App Clip
    // with it (the same link its window sticker carries; saves, never points)
    windowUrl: venue.windowCode ? require('../rewardService').stickerUrl(venue.windowCode) : null,
    isTestStore: venue.isTestStore === true
  };
}

// ---------------------------------------------------------------- tokens

/** A token that can read and cancel one order; `protect` rejects any token with a purpose. */
function signOrderToken(orderId) {
  return jwt.sign({ orderId, purpose: TOKEN_PURPOSE }, secret(), { expiresIn: TOKEN_TTL });
}

function verifyOrderToken(token, orderId) {
  try {
    const decoded = jwt.verify(String(token || ''), secret(), { algorithms: ['HS256'] });
    return decoded.purpose === TOKEN_PURPOSE && decoded.orderId === String(orderId);
  } catch (e) {
    return false;
  }
}

// Links in emails: the shared host carries /o/<id> for every store
const base = () => process.env.ORDER_PAGE_BASE_URL || 'https://order.favcircles.com';
const statusUrl = (orderId, token = signOrderToken(orderId)) => `${base()}/o/${orderId}?t=${token}`;

/** The status JSON a guest polls: their order plus the store's phone; never the guest record. */
function guestView(orderId, o, venuePhone = null) {
  const v = orders.view(orderId, o);
  return { ...v, slug: o.slug || null, venuePhone };
}

// ------------------------------------------------------------------ place

/**
 * Guest checkout. `honeypot` is the hidden form field bots fill in: a
 * filled one is quietly ignored (nothing written, bare success).
 */
/**
 * The pickup time for a pickup order, the address for a shipped one; a
 * service order needs neither (orders/fulfilmentRules). Throws when missing or wrong.
 */
function checkHowItArrives(ordering, { pickup, shipTo, now }) {
  const fulfilment = require('./fulfilmentRules');
  const mode = (ordering.fulfilment && ordering.fulfilment.mode) || fulfilment.MODE.PICKUP;
  if (mode === fulfilment.MODE.PICKUP) rules.pickupFor(pickup, { leadMinutes: ordering.leadMinutes, now });
  else if (mode === fulfilment.MODE.SHIP) fulfilment.shipToFor(shipTo);
}

async function placeGuest({ slug, guest, items, note, pickup, shipTo = null, honeypot, cardCheckId = null, pay = null, ip = null }, { db = getFirestore(), now = new Date() } = {}) {
  if (honeypot) return { ignored: true };
  // A Square card token placed here authorizes on the store's account: counted per connection
  if (pay && pay.client && pay.client.sourceId) await guardIp(ip, now);
  const page = await pageFor(slug, { db });
  if (!page || page.redirectTo) throw new ServiceError(404, 'store_not_found', 'That store isn’t taking online orders.');
  if (!page.ordering) throw new ServiceError(409, 'ordering_off', 'This store isn’t taking online orders right now.');
  const customer = cleanGuest(guest);
  // A shipped or service order is followed by email (accepted, shipped with tracking): it needs one
  if (page.ordering.fulfilment && page.ordering.fulfilment.mode !== 'pickup' && !customer.email) {
    throw new ServiceError(400, 'bad_email', 'Add your email: it’s where your order updates and tracking are sent.');
  }
  // Validate the cart before any limit is spent
  rules.priceCart(page.venue.storefront.menu, items);
  checkHowItArrives(page.ordering, { pickup, shipTo, now });
  const guestKey = guestKeyFor(customer.phone);

  const open = await db.collection(orders.ORDERS).where('guestKey', '==', guestKey).where('status', 'in', [...OPEN]).get();
  if (open.size >= GUEST_LIMITS.openPerPhone) {
    throw new ServiceError(429, 'too_many_open', 'You have a few orders in progress. Pick those up first.');
  }
  const budget = await dailyBudget.consume('webOrderPlace', guestKey);
  if (!budget.allowed) throw new ServiceError(429, 'order_limit', 'That’s a lot of orders for one day. Try again tomorrow.');

  const made = await orders.createOrder(page.venue, {
    ordering: page.ordering, customerId: null, customerName: customer.name, customer, guestKey, channel: 'web', items, note, pickup, shipTo, cardCheckId, pay
  }, { db, now });
  // The slug rides on the doc so the status page can offer "Order again"
  await db.collection(orders.ORDERS).doc(made.orderId).update({ slug: page.venue.slug }).catch(() => {});
  const token = signOrderToken(made.orderId);
  const url = statusUrl(made.orderId, token);
  require('./orderEmails').sendGuestPlaced(made.orderId, made.order, url)
    .catch((e) => console.error('order: guest receipt failed', e.message));
  return { order: guestView(made.orderId, { ...made.order, slug: page.venue.slug }, projection(page.venue, page.place).phone), token, statusUrl: url };
}

/**
 * Step one at a store that asks for a card: the guest's details, cart and
 * pickup time are checked first, then a $0 card check starts on our Stripe
 * account. The page confirms it (Apple Pay, Google Pay or a typed card) and
 * sends its id with the order. Keyed by the guest's phone, like the order.
 */
async function startGuestCardCheck({ slug, guest, items, pickup, shipTo = null, honeypot }, { db = getFirestore(), now = new Date() } = {}) {
  if (honeypot) throw new ServiceError(400, 'card_check_refused', 'That didn’t go through. Try again.');
  const page = await pageFor(slug, { db });
  if (!page || page.redirectTo || page.paused) throw new ServiceError(404, 'store_not_found', 'That store isn’t taking online orders.');
  if (!page.ordering) throw new ServiceError(409, 'ordering_off', 'This store isn’t taking online orders right now.');
  if (!page.ordering.requireCard) throw new ServiceError(409, 'card_not_needed', 'This store doesn’t need a card. Place the order.');
  const customer = cleanGuest(guest);
  rules.priceCart(page.venue.storefront.menu, items);
  checkHowItArrives(page.ordering, { pickup, shipTo, now });
  const guestKey = guestKeyFor(customer.phone);
  return require('./cardCheckService').start({
    venueId: page.venue.venueId, requester: require('./cardCheckRules').requesterOf({ guestKey }), channel: 'web'
  }, { db, now });
}

/** Paying online from one internet connection: a daily cap shared by every server copy. */
async function guardIp(ip, now) {
  const key = `ip_${String(ip || 'unknown').replace(/[^A-Za-z0-9]/g, '_').slice(0, 60)}`;
  const budget = await dailyBudget.consume('posPayIp', key, 1, { now });
  if (!budget.allowed) throw new ServiceError(429, 'pay_limit', 'That’s a lot of payment tries for one day. Call the store to order.');
}

/** A store paid through its own Stripe: the held payment the page's card form confirms. */
async function startGuestPayment({ slug, guest, items, pickup, shipTo = null, tip = null, honeypot, ip = null }, { db = getFirestore(), now = new Date() } = {}) {
  if (honeypot) throw new ServiceError(400, 'pay_refused', 'That didn’t go through. Try again.');
  await guardIp(ip, now);
  const page = await pageFor(slug, { db });
  if (!page || page.redirectTo || page.paused) throw new ServiceError(404, 'store_not_found', 'That store isn’t taking online orders.');
  if (!page.ordering || !page.ordering.payment || page.ordering.payment.provider !== 'stripe') throw new ServiceError(409, 'not_needed', 'This store doesn’t need that step.');
  const customer = cleanGuest(guest);
  const priced = rules.priceCart(page.venue.storefront.menu, items);
  checkHowItArrives(page.ordering, { pickup, shipTo, now });
  const requester = require('./cardCheckRules').requesterOf({ guestKey: guestKeyFor(customer.phone) });
  return require('../payments/orderPayments').prepareIntent({ venue: page.venue, payment: page.ordering.payment, lines: priced.lines, tip, requester }, { db, now });
}

async function loadGuestOrder(orderId, token, { db }) {
  if (!verifyOrderToken(token, orderId)) throw new ServiceError(404, 'order_not_found', 'That order wasn’t found.');
  const doc = await db.collection(orders.ORDERS).doc(String(orderId)).get();
  if (!doc.exists) throw new ServiceError(404, 'order_not_found', 'That order wasn’t found.');
  const o = doc.data();
  if (!orders.isGuest(o)) throw new ServiceError(404, 'order_not_found', 'That order wasn’t found.');
  return o;
}

async function venuePhoneFor(o, { db }) {
  if (!o.globalPlaceId) return null;
  const doc = await db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(o.globalPlaceId).get().catch(() => null);
  const g = doc && doc.exists ? (doc.data().googleData || {}) : {};
  return g.phone || null;
}

async function status(orderId, token, { db = getFirestore() } = {}) {
  const o = await loadGuestOrder(orderId, token, { db });
  return guestView(orderId, o, await venuePhoneFor(o, { db }));
}

async function cancel(orderId, token, { db = getFirestore() } = {}) {
  const o = await loadGuestOrder(orderId, token, { db });
  await orders.cancelAsGuest(orderId, { db });
  const fresh = await db.collection(orders.ORDERS).doc(String(orderId)).get();
  return guestView(orderId, fresh.data(), await venuePhoneFor(o, { db }));
}

module.exports = { aboutText, kickerOf, goodToKnowOf, TOKEN_PURPOSE, pageFor, projection, siteProjection, sitemapSlugs, photosOf, announcementsOf, scoreOf, actionsOf, signOrderToken, verifyOrderToken, statusUrl, guestView, placeGuest, startGuestCardCheck, startGuestPayment, status, cancel };
