// backend/services/onlineStore/onlineStoreService.js — a store with no
// street address: a product seller, a service provider, a maker (Wes,
// 2026-12-16). The owner creates it (through their AI assistant, or any
// client), a person at FavCircles approves it, it gets a website at
// <name>.favcircles.com to build and preview, and FavCircles Business takes
// it live. What it may do at each step is storeState's one rule.
//
// The store is a stickerVenues row with isVirtual: true (so it never reaches
// a map; see virtual stores, 2026-08-09) plus `onlineStore`, its profile and
// approval: { status, about, contactEmail, phone, website, coverPhotoUrl,
// requestedAt, decidedAt, decidedBy, declineReason }. One per account.
const { getFirestore } = require('../../config/firebase');
const { ServiceError } = require('../../utils/serviceError');
const { STICKER_COLLECTIONS } = require('../../models/StickerModels');
const { COLLECTIONS } = require('../../models/FirestoreModels');
const { clean } = require('../../utils/text');
const { nowIso } = require('../../utils/ids');
const state = require('./storeState');

const VENUES = STICKER_COLLECTIONS.STICKER_VENUES;
// What an online store may call itself; the page words its catalog from this
// (venueStorefront.offeringsLabel: Products, Services, …)
const CATEGORIES = ['retail', 'service', 'healthcare', 'fitness', 'education', 'finance', 'entertainment', 'restaurant', 'cafe', 'other'];
const LIMITS = { name: 80, about: 1200, phone: 30, website: 200, email: 120 };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const off = () => new ServiceError(503, 'online_stores_off', 'Creating an online store isn’t available right now.');
const bad = (message, code = 'bad_store') => new ServiceError(400, code, message);

/** An https address, or null. Throws for anything that isn't a web address. */
function cleanWebsite(input) {
  const raw = clean(input, LIMITS.website);
  if (!raw) return null;
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  let url;
  try { url = new URL(withScheme); } catch (e) { throw bad('That website doesn’t look like a web address.'); }
  if (!/^https?:$/.test(url.protocol) || !url.hostname.includes('.')) throw bad('That website doesn’t look like a web address.');
  return url.toString().replace(/\/$/, '');
}

/**
 * The owner's words about the store, checked. `partial` (an edit) only
 * touches the keys that were sent; a create needs a name. Pure.
 */
function normalizeProfile(input = {}, { partial = false, fallbackEmail = null } = {}) {
  const out = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(input || {}, k) && input[k] !== undefined;
  if (!partial || has('name')) {
    const name = clean(input.name, LIMITS.name + 1);
    if (!name || name.length < 2) throw bad('Give the store’s name.');
    if (name.length > LIMITS.name) throw bad(`Keep the store’s name to ${LIMITS.name} characters.`);
    out.name = name;
  }
  if (!partial || has('category')) {
    const category = String(input.category || 'retail').toLowerCase();
    if (!CATEGORIES.includes(category)) throw bad(`Pick what kind of store it is: ${CATEGORIES.join(', ')}.`);
    out.category = category;
  }
  if (!partial || has('about')) {
    const about = clean(input.about, LIMITS.about + 1) || null;
    if (about && about.length > LIMITS.about) throw bad(`Keep the About to ${LIMITS.about} characters.`);
    out.about = about;
  }
  if (!partial || has('contactEmail')) {
    const email = (clean(input.contactEmail, LIMITS.email) || fallbackEmail || '').toLowerCase() || null;
    if (!email || !EMAIL_RE.test(email)) throw bad('Give an email customers and FavCircles can reach the store at.');
    out.contactEmail = email;
  }
  if (!partial || has('phone')) out.phone = clean(input.phone, LIMITS.phone) || null;
  if (!partial || has('website')) out.website = cleanWebsite(input.website);
  if (has('coverPhotoUrl')) {
    const url = clean(input.coverPhotoUrl, 600) || null;
    if (url && !require('../storeSiteDesign').imageUrlAllowed(url)) {
      throw bad('The cover photo has to be a picture stored with FavCircles. Add it with the website image tool first, then use the address it gives back.', 'bad_image');
    }
    out.coverPhotoUrl = url;
  }
  return out;
}

const ownerOf = async (db, venue) => {
  if (!venue || !venue.ownerUserId) return null;
  const doc = await db.collection(COLLECTIONS.USERS).doc(String(venue.ownerUserId)).get().catch(() => null);
  return doc && doc.exists ? doc.data() : null;
};

/**
 * storeState for a venue. The owner is read only when the answer depends on
 * them: an online store, or `withOwner` (a domain request from any store).
 * Every store page asks this, so a store that isn't an online store costs no read.
 */
async function stateFor(venue, { db = getFirestore(), now = new Date(), owner = undefined, withOwner = false } = {}) {
  const needed = withOwner || state.isOnlineStore(venue);
  const o = owner !== undefined ? owner : (needed ? await ownerOf(db, venue) : null);
  return state.storeState(venue, o, { now });
}

const NEXT = {
  waiting_for_approval: 'A person at FavCircles is checking the store, usually within a day. Until then only you can open its website, with your preview link. You can already build the catalog and design the website.',
  subscribe: 'The store is approved and its website opens for anyone who has the address, marked “Preview”. To go live (search engines, taking orders and card payments, your own domain) FavCircles Business has to be paid: $49.99 a month by card, cancel anytime. A free period (the free months when subscribing in the iPhone app) doesn’t take an online store live.',
  live: 'The store is live.',
  declined: 'FavCircles couldn’t approve this store. Email wesley@favcircles.com if you think that’s a mistake.'
};

/** What the owner (or their assistant) is shown: where the store stands and what comes next. */
async function ownerView(venue, { db = getFirestore(), now = new Date() } = {}) {
  const s = await stateFor(venue, { db, now });
  const slugs = require('../venueSlugService');
  const designs = require('../storeSiteDesignService');
  const siteUrl = venue.slug ? slugs.venuePageUrl(venue) : null;
  const step = state.nextStep(s);
  const o = venue.onlineStore || {};
  return {
    venueId: venue.venueId || venue.id,
    name: venue.venueName || venue.placeName || null,
    category: venue.category || null,
    about: o.about || null,
    contactEmail: o.contactEmail || venue.contactEmail || null,
    phone: o.phone || null,
    website: o.website || null,
    coverPhotoUrl: o.coverPhotoUrl || null,
    status: s.status,
    paid: s.paid,
    live: s.online && !s.preview,
    canSell: s.canSell === true,
    canRequestDomain: s.canRequestDomain === true,
    siteUrl,
    // Always works for the owner, approved or not, and shows the newest draft
    previewUrl: venue.slug ? designs.previewUrl(venue) : null,
    ownDomain: venue.siteDomain || null,
    nextStep: step,
    nextStepText: step ? NEXT[step] : null,
    declineReason: s.status === state.STATUS.DECLINED ? (o.declineReason || null) : null
  };
}

async function mintSlug(venue, { db }) {
  const slugs = require('../venueSlugService');
  for (const candidate of slugs.slugCandidates(venue)) {
    try { return await slugs.claim(venue.venueId, candidate, { db }); } catch (error) {
      if (!(error instanceof ServiceError && error.code === 'slug_taken')) throw error;
    }
  }
  return null;
}

/**
 * Create the account's online store. Free: Business comes later, to go
 * live. An account that already has an online store gets 409 with it; one
 * that made a virtual store in the app before this (no profile) has that
 * store sent for approval instead of a second one.
 */
async function create(user, input, { db = getFirestore(), now = nowIso(), createVenue = null, alert = null } = {}) {
  if (!state.enabled()) throw off();
  if (!user || !user.uid) throw new ServiceError(401, 'sign_in', 'Sign in to FavCircles first.');
  const profile = normalizeProfile(input, { fallbackEmail: user.email || null });
  const existing = await db.collection(VENUES).where('ownerUserId', '==', user.uid).where('isVirtual', '==', true).limit(1).get();
  let venue;
  if (!existing.empty) {
    const doc = existing.docs[0];
    venue = { venueId: doc.id, ...doc.data() };
    if (state.isOnlineStore(venue)) {
      throw new ServiceError(409, 'already_have_store', `This account already has an online store, ${venue.venueName || 'your store'}. One account runs one online store.`, { venueId: venue.venueId });
    }
  } else {
    const make = createVenue || ((data) => require('../rewardService').createVenue(data));
    venue = await make({
      venueName: profile.name, isVirtual: true, category: profile.category,
      ownerUserId: user.uid, contactEmail: profile.contactEmail, contactName: user.displayName || null
    });
  }
  const onlineStore = {
    status: state.STATUS.PENDING, about: profile.about, contactEmail: profile.contactEmail, phone: profile.phone,
    website: profile.website, coverPhotoUrl: profile.coverPhotoUrl || null, requestedAt: now, decidedAt: null, decidedBy: null, declineReason: null
  };
  // The About is written only when given: a store that existed before keeps its own words
  const about = profile.about ? { description: profile.about } : {};
  if (!profile.about && venue.description) onlineStore.about = venue.description;
  await db.collection(VENUES).doc(venue.venueId).update({ onlineStore, ...about, updatedAt: now });
  venue = { ...venue, onlineStore, ...about };
  if (!venue.slug) venue.slug = await mintSlug(venue, { db }).catch((e) => { console.warn('Online store slug mint failed:', e.message); return null; });
  const view = await ownerView(venue, { db });
  const send = alert || ((a) => require('../adminAlerts').alertAdmin(a));
  await Promise.resolve(send({
    key: `online-store:${venue.venueId}`,
    title: `Online store to approve: ${venue.venueName || profile.name}`,
    body: [
      `${venue.venueName || profile.name} (${profile.category})`,
      `Owner: ${user.displayName || '(no name)'} <${user.email || 'no email'}>`,
      `Contact: ${profile.contactEmail}${profile.phone ? ` · ${profile.phone}` : ''}`,
      profile.website ? `Their site: ${profile.website}` : null,
      profile.about ? `\n${profile.about}` : null,
      `\nPreview: ${view.previewUrl || '(no address yet)'}`,
      'Approve or decline: admin dashboard → Approvals → Online stores.'
    ].filter(Boolean).join('\n'),
    minIntervalMs: 0
  })).catch((e) => console.warn('Online store alert failed:', e.message));
  return view;
}

/** The owner edits the store's name, kind, About, contact details or cover. */
async function updateProfile(venue, input, { db = getFirestore(), now = nowIso(), alert = null } = {}) {
  if (!state.enabled()) throw off();
  if (!state.isOnlineStore(venue)) throw new ServiceError(409, 'not_online_store', 'This store isn’t an online store. Its details come from its place page.');
  const p = normalizeProfile(input, { partial: true });
  const patch = { updatedAt: now };
  if (p.name !== undefined) { patch.venueName = p.name; patch.placeName = p.name; }
  if (p.category !== undefined) patch.category = p.category;
  if (p.about !== undefined) { patch['onlineStore.about'] = p.about; patch.description = p.about; }
  for (const k of ['contactEmail', 'phone', 'website', 'coverPhotoUrl']) if (p[k] !== undefined) patch[`onlineStore.${k}`] = p[k];
  if (p.contactEmail !== undefined) patch.contactEmail = p.contactEmail;
  if (Object.keys(patch).length === 1) throw bad('Nothing to change was sent.');
  const ref = db.collection(VENUES).doc(venue.venueId);
  await ref.update(patch);
  // A store was approved under its name: a new name is told to FavCircles
  // (it stays up; the dashboard can take it down)
  if (p.name !== undefined && p.name !== venue.venueName) {
    const send = alert || ((a) => require('../adminAlerts').alertAdmin(a));
    await Promise.resolve(send({ key: `online-store-rename:${venue.venueId}:${Date.now()}`, minIntervalMs: 0,
      title: `Online store renamed: ${venue.venueName} → ${p.name}`,
      body: `${venue.venueName} (${venue.venueId}, ${venue.onlineStore.status}) is now called “${p.name}”.\nIf that isn’t right: admin dashboard → Approvals → Online stores → Take down.` }))
      .catch((e) => console.warn('Online store rename alert failed:', e.message));
  }
  const fresh = await ref.get();
  return ownerView({ venueId: venue.venueId, ...fresh.data() }, { db });
}

/** Stores a person at FavCircles hasn't decided on (or `status`), oldest first. */
async function listForReview({ status = state.STATUS.PENDING, db = getFirestore(), limit = 100 } = {}) {
  const snap = await db.collection(VENUES).where('onlineStore.status', '==', status).limit(limit).get();
  const rows = await Promise.all(snap.docs.map(async (doc) => {
    const venue = { venueId: doc.id, ...doc.data() };
    const owner = await ownerOf(db, venue);
    const view = await ownerView(venue, { db });
    return { ...view, requestedAt: venue.onlineStore.requestedAt || null, owner: owner ? { uid: venue.ownerUserId, name: owner.displayName || null, email: owner.email || null } : null };
  }));
  return rows.sort((a, b) => String(a.requestedAt || '').localeCompare(String(b.requestedAt || '')));
}

/** A person at FavCircles approves or declines the store; the owner is emailed. */
async function decide(venueId, decision, { adminUid = null, reason = null, db = getFirestore(), now = nowIso(), email = null } = {}) {
  if (!['approve', 'decline'].includes(decision)) throw bad('Decision is approve or decline.', 'bad_decision');
  const ref = db.collection(VENUES).doc(String(venueId));
  const doc = await ref.get();
  if (!doc.exists) throw new ServiceError(404, 'store_not_found', 'That store wasn’t found.');
  let venue = { venueId: doc.id, ...doc.data() };
  if (!state.isOnlineStore(venue)) throw new ServiceError(409, 'not_online_store', 'That store isn’t an online store.');
  const status = decision === 'approve' ? state.STATUS.APPROVED : state.STATUS.DECLINED;
  await ref.update({
    'onlineStore.status': status, 'onlineStore.decidedAt': now, 'onlineStore.decidedBy': adminUid,
    'onlineStore.declineReason': decision === 'decline' ? (clean(reason, 300) || null) : null, updatedAt: now
  });
  venue = { ...venue, onlineStore: { ...venue.onlineStore, status, declineReason: decision === 'decline' ? (clean(reason, 300) || null) : null } };
  const view = await ownerView(venue, { db });
  const to = (venue.onlineStore && venue.onlineStore.contactEmail) || venue.contactEmail || null;
  if (to) {
    const name = venue.venueName || 'your store';
    const lines = decision === 'approve'
      ? [`${name} is approved on FavCircles.`, '', `Its website: ${view.siteUrl}`, 'It opens for anyone with that address and is marked “Preview” until you go live.', '',
        'Next: build your catalog and design the site with your AI assistant, then start FavCircles Business ($49.99 a month) to go live, take orders and card payments, and use your own domain.',
        '', 'Questions? Reply to this email.']
      : [`We couldn’t approve ${name} on FavCircles.`, venue.onlineStore.declineReason ? `\n${venue.onlineStore.declineReason}` : '', '', 'If you think that’s a mistake, reply to this email.'];
    const send = email || ((m) => require('../emailService').sendEmail(m));
    await Promise.resolve(send({ to, subject: decision === 'approve' ? `${name} is approved on FavCircles` : `About ${name} on FavCircles`, text: lines.join('\n'), html: `<div style="font:15px/1.6 -apple-system,Helvetica,Arial,sans-serif;white-space:pre-wrap">${require('../../utils/text').escapeHtml(lines.join('\n'))}</div>` }))
      .catch((e) => console.warn('Online store decision email failed:', e.message));
  }
  return view;
}

module.exports = { CATEGORIES, LIMITS, normalizeProfile, cleanWebsite, stateFor, ownerView, create, updateProfile, listForReview, decide };
