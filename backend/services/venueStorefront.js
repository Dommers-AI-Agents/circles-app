// backend/services/venueStorefront.js
//
// The storefront: what an owner puts on their store's page beyond loyalty —
// their menu (or services, products, rooms), the buttons that make money
// (reserve / order / catering / book), and a gallery of their own photos.
//
// Stored on the venue doc under `storefront.{offerings,actions,gallery}`.
// Pure rules here; the controller does I/O.
//
// Gating: offerings and gallery are Business-tier (they hide when the
// owner's subscription lapses, like announcements). Actions are free — a
// working Reserve button helps the customer whoever is paying.

const MAX_FEATURED_ITEMS = 8;
const MAX_MENU_FILES = 6;
const MAX_GALLERY_PHOTOS = 12;
const MAX_TAGS_PER_ITEM = 3;
// The full menu (2026-10-20): sections of items, usually filled by scanning
// the printed menu (services/scan). Featured items stay the highlights.
const MAX_MENU_SECTIONS = 30;
const MAX_MENU_ITEMS = 400;

// `menu` (2026-11-06): the owner's online menu link, free like the rest —
// the place page's Menu button opens it (after in-app ordering, before the
// website)
const ACTION_KEYS = ['reserve', 'order', 'catering', 'book', 'menu'];
const ACTION_LABELS = { reserve: 'Reserve', order: 'Order', catering: 'Catering', book: 'Book', menu: 'Menu' };
// The place page's automatic buttons an owner can turn off (Wes, 2026-11-06:
// a Greek counter-service spot doesn't take reservations)
const HIDEABLE_BUTTONS = ['delivery', 'reserve', 'ride'];

/** The word for "the thing this store sells", by venue category. */
const offeringsLabel = (category) => {
  switch (category) {
    case 'restaurant': case 'cafe': case 'bar': return 'Menu';
    case 'hotel': return 'Rooms';
    case 'retail': return 'Products';
    case 'service': case 'healthcare': case 'fitness': case 'education': case 'finance': return 'Services';
    // Everything else is a menu: the app composes this word into "Full menu",
    // "Scan your menu", "Search the menu" — a phrase like "What we offer"
    // read as "Full what we offer" (Wes, 2026-10-21).
    default: return 'Menu';
  }
};

const isHttpsUrl = (value) => {
  try {
    const u = new URL(String(value));
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch (e) { return false; }
};

const cleanText = (v, max) => String(v == null ? '' : v).trim().slice(0, max);

/**
 * Normalizes and validates a submitted offerings block. Returns
 * { value, errors }. `value` is safe to store when errors is empty.
 */
const normalizeOfferings = (input = {}) => {
  const errors = [];
  const out = { link: null, files: [], featured: [] };

  if (input.link !== undefined && input.link !== null && String(input.link).trim() !== '') {
    if (!isHttpsUrl(input.link)) errors.push('link must be a web address');
    else out.link = String(input.link).trim();
  }

  const files = Array.isArray(input.files) ? input.files : [];
  if (files.length > MAX_MENU_FILES) errors.push(`at most ${MAX_MENU_FILES} menu files`);
  files.slice(0, MAX_MENU_FILES).forEach((f, i) => {
    if (!f || !isHttpsUrl(f.url)) { errors.push(`files[${i}].url must be a web address`); return; }
    const kind = f.kind === 'pdf' ? 'pdf' : 'image';
    out.files.push({ url: String(f.url).trim(), kind, label: cleanText(f.label, 60) || null });
  });

  const featured = Array.isArray(input.featured) ? input.featured : [];
  if (featured.length > MAX_FEATURED_ITEMS) errors.push(`at most ${MAX_FEATURED_ITEMS} featured items`);
  featured.slice(0, MAX_FEATURED_ITEMS).forEach((item, i) => {
    const name = cleanText(item && item.name, 60);
    if (!name) { errors.push(`featured[${i}].name is required`); return; }
    let price = null;
    if (item.price !== undefined && item.price !== null && String(item.price).trim() !== '') {
      price = cleanText(item.price, 20);
    }
    if (item.photoUrl && !isHttpsUrl(item.photoUrl)) errors.push(`featured[${i}].photoUrl must be a web address`);
    const tags = (Array.isArray(item.tags) ? item.tags : [])
      .map((t) => cleanText(t, 24)).filter(Boolean).slice(0, MAX_TAGS_PER_ITEM);
    out.featured.push({
      itemId: cleanText(item.itemId, 40) || `item_${Date.now()}_${i}`,
      name,
      price,
      description: cleanText(item.description, 200) || null,
      photoUrl: item.photoUrl ? String(item.photoUrl).trim() : null,
      tags
    });
  });

  return { value: out, errors };
};

/**
 * The full menu: { sections: [{ id, name, items: [{ id, name, price,
 * description, tags }] }] }. Empty sections and nameless items are dropped;
 * over the limits is an error so the editor can say so.
 */
/** An item's picture: an address on our own storage, or nothing (an error says which item). */
const itemPhoto = (url, errors, name) => {
  const u = cleanText(url, 600);
  if (!u) return null;
  if (!require('./storeSiteDesign').imageUrlAllowed(u)) { errors.push(`the picture for “${name}” has to be one stored with FavCircles (add it with the website image tool first)`); return null; }
  return u;
};

/**
 * A menu save from a client that doesn't know items can have pictures (the
 * iPhone app) would drop them, because a save replaces the whole menu. An
 * item sent with no `photoUrl` key keeps the picture the saved item with the
 * same id has; an explicit null or "" removes it. Pure.
 */
const keepItemPhotos = (input = {}, existing = null) => {
  const had = new Map();
  for (const s of (existing && existing.sections) || []) for (const it of s.items || []) if (it.id && it.photoUrl) had.set(it.id, it.photoUrl);
  if (!had.size || !Array.isArray(input.sections)) return input;
  return { ...input, sections: input.sections.map((s) => (s && Array.isArray(s.items) ? { ...s, items: s.items.map((it) => (it && it.id && !Object.prototype.hasOwnProperty.call(it, 'photoUrl') && had.has(it.id) ? { ...it, photoUrl: had.get(it.id) } : it)) } : s)) };
};

const normalizeMenu = (input = {}) => {
  const errors = [];
  const sections = Array.isArray(input.sections) ? input.sections : [];
  if (sections.length > MAX_MENU_SECTIONS) errors.push(`at most ${MAX_MENU_SECTIONS} sections`);
  const total = sections.reduce((n, s) => n + (Array.isArray(s && s.items) ? s.items.length : 0), 0);
  if (total > MAX_MENU_ITEMS) errors.push(`at most ${MAX_MENU_ITEMS} items`);
  const out = [];
  sections.slice(0, MAX_MENU_SECTIONS).forEach((s, si) => {
    const items = [];
    (Array.isArray(s && s.items) ? s.items : []).forEach((it, ii) => {
      const name = cleanText(it && it.name, 80);
      if (!name) return;
      // A product's picture (online stores, 2026-12-16): only one stored with us, like a design's pictures
      const photoUrl = itemPhoto(it.photoUrl, errors, name);
      items.push({
        id: cleanText(it.id, 40) || `i_${Date.now().toString(36)}_${si}_${ii}`,
        name,
        price: cleanText(it.price, 20) || null,
        description: cleanText(it.description, 300) || null,
        tags: (Array.isArray(it.tags) ? it.tags : []).map((t) => cleanText(t, 24)).filter(Boolean).slice(0, MAX_TAGS_PER_ITEM),
        ...(photoUrl ? { photoUrl } : {})
      });
    });
    if (!items.length) return;
    out.push({ id: cleanText(s.id, 40) || `s_${Date.now().toString(36)}_${si}`, name: cleanText(s.name, 60) || 'Menu', items });
  });
  const source = input.source === 'scan' ? 'scan' : 'manual';
  return { value: { sections: out, source, updatedAt: new Date().toISOString() }, errors };
};

const hasMenu = (menu) => !!(menu && Array.isArray(menu.sections) && menu.sections.some((s) => (s.items || []).length));

/** Each action is a URL or absent. Unknown keys are dropped, not errors. */
const normalizeActions = (input = {}) => {
  const errors = [];
  const out = {};
  ACTION_KEYS.forEach((key) => {
    const v = input[key];
    if (v === undefined || v === null || String(v).trim() === '') { out[key] = null; return; }
    if (!isHttpsUrl(v)) { errors.push(`${key} must be a web address`); return; }
    out[key] = String(v).trim();
  });
  const hide = Array.isArray(input.hide) ? input.hide.map(String) : [];
  out.hide = HIDEABLE_BUTTONS.filter((k) => hide.includes(k));
  return { value: out, errors };
};

// The store's website (services/orders/webOrderService, views/orderPage):
// what the owner chooses about it (Wes, 2026-12-04: "Yes owner controls").
// A line of their own under the name, a sentence under that, which sections
// to leave out, and which one comes first. Everything else on the page is
// what they already keep in Manage Store.
const SITE_SECTIONS = ['photos', 'about', 'hours', 'score', 'news', 'menu', 'waitlist', 'rewards'];
const SITE_SECTION_LABELS = {
  photos: 'Photos', about: 'About', hours: 'Hours', score: 'Ratings', news: 'What’s on',
  menu: 'Menu and ordering', waitlist: 'Waitlist', rewards: 'Rewards'
};
// The blocks below the header, in their usual order; one may be moved first
const SITE_BLOCKS = ['photos', 'news', 'waitlist', 'menu', 'rewards'];
const MAX_SITE_HEADLINE = 80;
const MAX_SITE_TAGLINE = 200;

const normalizeSite = (input = {}) => {
  const errors = [];
  const text = (v, max, name) => {
    const t = String(v === undefined || v === null ? '' : v).replace(/\s+/g, ' ').trim();
    if (t.length > max) errors.push(`${name} can be up to ${max} characters`);
    return t.slice(0, max) || null;
  };
  const hide = Array.isArray(input.hide) ? input.hide.map(String) : [];
  const unknown = hide.filter((k) => !SITE_SECTIONS.includes(k));
  if (unknown.length) errors.push(`hide takes: ${SITE_SECTIONS.join(', ')}`);
  const first = input.first === undefined || input.first === null || input.first === '' ? null : String(input.first);
  if (first && !SITE_BLOCKS.includes(first)) errors.push(`first takes: ${SITE_BLOCKS.join(', ')}`);
  return {
    value: {
      headline: text(input.headline, MAX_SITE_HEADLINE, 'The headline'),
      tagline: text(input.tagline, MAX_SITE_TAGLINE, 'The tagline'),
      hide: SITE_SECTIONS.filter((k) => hide.includes(k)),
      first: first && SITE_BLOCKS.includes(first) ? first : null
    },
    errors
  };
};

/** What the page reads: always whole, whatever is stored. */
const siteSettings = (venue) => {
  const s = (venue && venue.storefront && venue.storefront.site) || {};
  return {
    headline: typeof s.headline === 'string' && s.headline.trim() ? s.headline.trim().slice(0, MAX_SITE_HEADLINE) : null,
    tagline: typeof s.tagline === 'string' && s.tagline.trim() ? s.tagline.trim().slice(0, MAX_SITE_TAGLINE) : null,
    hide: Array.isArray(s.hide) ? SITE_SECTIONS.filter((k) => s.hide.includes(k)) : [],
    first: SITE_BLOCKS.includes(s.first) ? s.first : null
  };
};

const hiddenButtons = (s) => (s && s.actions && Array.isArray(s.actions.hide)
  ? HIDEABLE_BUTTONS.filter((k) => s.actions.hide.includes(k)) : []);

const normalizeGallery = (input = []) => {
  const errors = [];
  const photos = Array.isArray(input) ? input : [];
  if (photos.length > MAX_GALLERY_PHOTOS) errors.push(`at most ${MAX_GALLERY_PHOTOS} gallery photos`);
  const out = [];
  photos.slice(0, MAX_GALLERY_PHOTOS).forEach((p, i) => {
    if (!p || !isHttpsUrl(p.url)) { errors.push(`photos[${i}].url must be a web address`); return; }
    out.push({
      photoId: cleanText(p.photoId, 40) || `photo_${Date.now()}_${i}`,
      url: String(p.url).trim(),
      caption: cleanText(p.caption, 80) || null
    });
  });
  return { value: out, errors };
};

/**
 * What a customer sees. `live` = the venue's paid features are on (owner
 * has Business for this venue, or it's comped). Actions always show; the
 * label rides along so the client never has to know the category rule.
 */
const publicStorefront = (venue, { live, orderingLive = live, waitlistLive = orderingLive }) => {
  const s = (venue && venue.storefront) || {};
  const actions = {};
  ACTION_KEYS.forEach((k) => { actions[k] = (s.actions && s.actions[k]) || null; });
  actions.hide = hiddenButtons(s);
  const hasAnyAction = ACTION_KEYS.some((k) => actions[k]) || actions.hide.length > 0;
  const offerings = live && s.offerings ? s.offerings : null;
  const gallery = live && Array.isArray(s.gallery) ? s.gallery : [];
  const menu = live && hasMenu(s.menu) ? { sections: s.menu.sections, updatedAt: s.menu.updatedAt || null } : null;
  const hasOfferings = !!(offerings && (offerings.link || (offerings.files || []).length || (offerings.featured || []).length));
  const waitlist = require('./waitlistService').waitlistFor(venue, { live: waitlistLive });
  if (!hasAnyAction && !hasOfferings && !gallery.length && !menu && !waitlist) return null;
  return {
    offeringsLabel: offeringsLabel(venue.category),
    offerings: hasOfferings ? offerings : null,
    menu,
    // Order ahead from the menu, pay at pickup (services/orders)
    // Order ahead (services/orders): only while the owner pays for Business
    // (no comps), so the caller passes that separately
    ordering: require('./orders/orderRules').orderingFor(venue, { live: orderingLive }),
    // The waitlist (services/waitlistService): join from the place page while it's on and the plan is live
    waitlist,
    actions: hasAnyAction ? actions : null,
    gallery
  };
};

/** The owner's own view: everything, whether or not it's live yet. */
const ownerStorefront = (venue, { isSuperUser = false } = {}) => {
  const s = (venue && venue.storefront) || {};
  return {
    offeringsLabel: offeringsLabel(venue.category),
    offerings: s.offerings || { link: null, files: [], featured: [] },
    menu: s.menu || { sections: [], source: 'manual', updatedAt: null },
    // With "require a card to order" ($0 check, services/orders/cardCheckRules):
    // whether the switch is offered to this person, and its state
    ordering: {
      ...(venue.ordering || { enabled: false, leadMinutes: 15, note: null }),
      cardCheck: require('./orders/cardCheckRules').setting(venue, { isSuperUser }),
      // Manage Store's Payments row (Square): everyone once POS_PAYMENTS is
      // 'on', super-users during the test, and any store already set up
      paymentsOffered: (() => {
        const m = require('./payments/paymentRules').mode();
        const p = venue.ordering && venue.ordering.payment;
        return m === 'on' || (m === 'test' && isSuperUser === true) || !!(p && p.provider);
      })()
    },
    // The store's web page (services/venueSlugService): menu for everyone,
    // ordering once it's on. Null until a slug exists (virtual stores never)
    orderingPage: venue.slug ? { slug: venue.slug, url: require('./venueSlugService').venuePageUrl(venue) } : null,
    // The owner's choices about that page, and what there is to choose from
    site: siteSettings(venue),
    siteOptions: {
      sections: SITE_SECTIONS.map((key) => ({ key, label: SITE_SECTION_LABELS[key] })),
      first: SITE_BLOCKS.map((key) => ({ key, label: SITE_SECTION_LABELS[key] })),
      maxHeadline: MAX_SITE_HEADLINE, maxTagline: MAX_SITE_TAGLINE
    },
    actions: { ...Object.fromEntries(ACTION_KEYS.map((k) => [k, (s.actions && s.actions[k]) || null])), hide: hiddenButtons(s) },
    gallery: Array.isArray(s.gallery) ? s.gallery : []
  };
};

module.exports = { keepItemPhotos,
  MAX_FEATURED_ITEMS, MAX_MENU_FILES, MAX_GALLERY_PHOTOS, MAX_TAGS_PER_ITEM,
  MAX_MENU_SECTIONS, MAX_MENU_ITEMS,
  ACTION_KEYS, ACTION_LABELS, HIDEABLE_BUTTONS,
  SITE_SECTIONS, SITE_SECTION_LABELS, SITE_BLOCKS, MAX_SITE_HEADLINE, MAX_SITE_TAGLINE, normalizeSite, siteSettings,
  offeringsLabel, normalizeOfferings, normalizeActions, normalizeGallery, normalizeMenu, hasMenu,
  publicStorefront, ownerStorefront
};
