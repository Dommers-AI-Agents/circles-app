// backend/services/scanActionService.js
//
// Scan Actions (Wes, 2026-11-11, at brunch): "scan this QR and it adds this
// place to your profile". A QR holds one short link,
// https://api.favcircles.com/q/<code>; the server keeps what the code does (a
// recipe) and the app or App Clip runs it:
//
//   place       one place → the scanner picks a circle → saved
//   placeSet    a frozen list of places (a filtered circle or Home view) →
//               the scanner ticks which to keep, picks a circle → saved
//   storeSetup  a super-user's QR for one store: whoever redeems it first
//               becomes its owner (pre-approved), then the rewards setup
//   guides      fixed codes from config/scanGuides (no doc, never expire)
//   friendCoin  a 3D-printed coin a super-user gives an early power user
//               (Wes, 2026-12-05): scan or tap it and the App Clip signs the
//               friend up, connects them to the coin's owner and tours the
//               owner's profile, places and map. The CODE is the invite: the
//               owner's signed token never leaves the server, so switching a
//               lost coin off (active: false) stops it connecting anyone
//               (a scan then only sends a request). Never expires.
//
// What a QR hands over is the VENUE (name, address, spot, category, a public
// photo), never anyone's notes. A creator may only put a place in a QR when
// they can see it, and a spot no map source knows (a home, a hand-named
// address) only when it isn't private. Venues waiting for approval never go.
// Saves go through the core save (placeSaveService), so the one-venue rule,
// the duplicate check across circles, approval and FavCoins all apply.

const crypto = require('crypto');
const { getFirestore, FieldValue } = require('../config/firebase');
const { COLLECTIONS } = require('../models/FirestoreModels');
const { GLOBAL_COLLECTIONS } = require('../models/GlobalPlace');
const { STICKER_COLLECTIONS, createVenueClaimRequest, sanitizeKeyPart } = require('../models/StickerModels');
const { ServiceError } = require('../utils/serviceError');
const { hasProvenEmail } = require('./provenEmail');
const { getDocsById } = require('../utils/batchGet');
const { scanGuide } = require('../config/scanGuides');
const { buildOwnerIntro } = require('./storeOwnerIntro');
const visibility = require('./visibility');
const { isHiddenVenue, needsApproval } = require('./placeApproval');

const COLLECTION = 'scanActions';
const PUBLIC_BASE_URL = process.env.API_PUBLIC_BASE_URL || 'https://api.favcircles.com';

// No 0/O, 1/I/L: a code someone reads aloud or types from a printout
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const CODE_LENGTH = 8;
const CODE_RE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/;

const DAY_MS = 24 * 60 * 60 * 1000;
const LIFETIME_DAYS = { place: 30, placeSet: 30, storeSetup: 14 };
const MAX_SET_PLACES = 50;
const MAX_NOTE = 200;
const MAX_TITLE = 80;

const urlFor = (code) => `${PUBLIC_BASE_URL}/q/${code}`;

function newCode() {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) code += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return code;
}

/** A code as typed or scanned → its canonical form, or null. Pure. */
function normalizeCode(raw) {
  const text = String(raw || '').trim();
  if (scanGuide(text)) return text.toLowerCase();
  const upper = text.toUpperCase();
  return CODE_RE.test(upper) ? upper : null;
}

const isLive = (data) => !!data && (data.deletedAt === null || data.deletedAt === undefined);
const clip = (text, max) => (typeof text === 'string' ? text.trim().slice(0, max) : '');

const coordsOf = (location) => {
  if (!location) return null;
  if (Array.isArray(location.coordinates) && location.coordinates.length === 2) {
    return { lat: Number(location.coordinates[1]), lng: Number(location.coordinates[0]) };
  }
  if (Number.isFinite(location.latitude) && Number.isFinite(location.longitude)) {
    return { lat: location.latitude, lng: location.longitude };
  }
  if (Number.isFinite(location.lat) && Number.isFinite(location.lng)) return { lat: location.lat, lng: location.lng };
  return null;
};

/** A place a map source knows (Google listing, Apple Maps place): a business, not someone's home. Pure. */
const isKnownVenue = (venue, save) =>
  !!((venue && (venue.googlePlaceId || venue.applePlaceId))
    || (save && (save.applePlaceId || save.appleMatched === true || !needsApproval(save))));

/**
 * May `creatorId` put this save's venue in a QR? Pure.
 * @returns {'ok'|'hidden'|'private'} hidden = can't see it / venue held for approval
 */
function shareVerdict({ save, circle, venue, creatorId, ctx }) {
  if (!save || !isLive(save) || !venue) return 'hidden';
  if (isHiddenVenue(venue)) return 'hidden';
  if (!visibility.canSeePlace(save, circle, creatorId, ctx)) return 'hidden';
  if (isKnownVenue(venue, save)) return 'ok';
  // A spot no map knows: shareable only when it isn't private to its saver
  if (visibility.canSeePlace(save, circle, null, null)) return 'ok';
  const own = String(save.addedBy || '') === String(creatorId || '');
  const tier = visibility.followsCircle(save) ? (circle && circle.privacy) : save.privacy;
  return own && visibility.normalizePrivacy(tier) !== 'private' ? 'ok' : 'private';
}

/** The card a scanner sees for a venue: venue fields only. Pure. */
function placeCard(venueId, venue) {
  const placePhotos = require('./placePhotoService');
  const photo = placePhotos.visiblePhotos(venue.photos || [], null)[0];
  const spot = coordsOf(venue.location);
  return {
    globalPlaceId: venueId,
    name: venue.name || 'A place',
    address: venue.address || null,
    category: venue.category || null,
    photoUrl: photo ? placePhotos.urlOf(photo) : null,
    location: spot,
    googlePlaceId: venue.googlePlaceId || null,
    applePlaceId: venue.applePlaceId || null
  };
}

class ScanActionService {
  constructor({ db, savePlace, approveClaim, buildViewerContext, defaultCircle, now, venueGallery } = {}) {
    this._db = db;
    this._venueGallery = venueGallery;
    this._savePlace = savePlace;
    this._approveClaim = approveClaim;
    this._buildViewerContext = buildViewerContext;
    this._defaultCircle = defaultCircle;
    this._now = now || (() => Date.now());
  }

  get db() { return this._db || getFirestore(); }
  get col() { return this.db.collection(COLLECTION); }
  savePlace(...args) { return (this._savePlace || require('./placeSaveService').savePlace)(...args); }
  approveClaim(...args) { return (this._approveClaim || require('./venueClaimApproval').approveClaimById)(...args); }
  viewerContext(uid) { return (this._buildViewerContext || require('./viewerContext').buildViewerContext)(uid); }
  defaultCircle(uid) { return (this._defaultCircle || defaultCircleFor)(uid); }
  venueGallery(venue) { return (this._venueGallery || require('./placePhotoService').venueGallery)(venue); }

  async uniqueCode() {
    for (let i = 0; i < 6; i += 1) {
      const code = newCode();
      const doc = await this.col.doc(code).get();
      if (!doc.exists) return code;
    }
    throw new ServiceError(503, 'code_unavailable', 'Could not make a code. Try again.');
  }

  /**
   * The venues behind the creator's picks, each judged shareable or not.
   * `saveIds` are `places` docs; `globalPlaceIds` venues straight from the
   * catalog (search results), which must be known, approved businesses.
   */
  async judgePicks({ saveIds = [], globalPlaceIds = [] }, creatorId) {
    const saves = await getDocsById(COLLECTIONS.PLACES, saveIds, { db: this.db });
    const circleIds = [...saves.values()].map((d) => d.data().circleId).filter(Boolean);
    const venueIds = [
      ...[...saves.values()].map((d) => d.data().globalPlaceId).filter(Boolean),
      ...globalPlaceIds
    ];
    const [circles, venues, ctx] = await Promise.all([
      getDocsById(COLLECTIONS.CIRCLES, circleIds, { db: this.db }),
      getDocsById(GLOBAL_COLLECTIONS.GLOBAL_PLACES, venueIds, { db: this.db }),
      this.viewerContext(creatorId)
    ]);

    const picked = new Map(); // venueId → card, in the creator's order
    let leftOutPrivate = 0;
    let leftOutHidden = 0;
    for (const saveId of saveIds) {
      const doc = saves.get(String(saveId));
      const save = doc ? doc.data() : null;
      const venueDoc = save && save.globalPlaceId ? venues.get(String(save.globalPlaceId)) : null;
      const circleDoc = save && save.circleId ? circles.get(String(save.circleId)) : null;
      const verdict = shareVerdict({
        save, circle: circleDoc ? circleDoc.data() : null, venue: venueDoc ? venueDoc.data() : null, creatorId, ctx
      });
      if (verdict === 'ok') {
        if (!picked.has(venueDoc.id)) picked.set(venueDoc.id, placeCard(venueDoc.id, venueDoc.data()));
      } else if (verdict === 'private') leftOutPrivate += 1;
      else leftOutHidden += 1;
    }
    for (const venueId of globalPlaceIds) {
      const venueDoc = venues.get(String(venueId));
      const venue = venueDoc ? venueDoc.data() : null;
      const ok = venue && !isHiddenVenue(venue) && (isKnownVenue(venue, null) || venue.approvalStatus === 'approved');
      if (ok) {
        if (!picked.has(venueDoc.id)) picked.set(venueDoc.id, placeCard(venueDoc.id, venue));
      } else leftOutHidden += 1;
    }
    return { cards: [...picked.values()], leftOutPrivate, leftOutHidden };
  }

  async creatorProfile(uid) {
    const doc = await this.db.collection(COLLECTIONS.USERS).doc(String(uid)).get();
    const data = doc.exists ? doc.data() : {};
    return {
      id: String(uid),
      displayName: data.displayName || 'A FavCircles member',
      profilePicture: data.profilePicture || null,
      email: data.email || null
    };
  }

  /**
   * Makes a QR. `user` is req.user.
   *   place:      { saveId and/or globalPlaceId (the venue, when the save isn't one), note? }
   *   placeSet:   { title, saveIds?: [], globalPlaceIds?: [], source?: {circleId?, category?, tag?, connectionId?} }
   *   storeSetup: { venueId | globalPlaceId, ownerName?, ownerEmail?, ownerPhone? }   (super-users only)
   *     ownerName = who it's for ("Maria"). ownerEmail / ownerPhone (2026-12-12, totems: a code
   *     on a store's counter that anyone can tap): only an account that has confirmed that
   *     email is approved at once; anyone else files an ordinary claim a person checks. A
   *     phone is kept for staff to see and never approves anyone (nothing verifies phone
   *     numbers; isIntendedOwner). A code with either never expires (it can sit on a totem
   *     until the owner taps it).
   * @returns {{code, url, kind, expiresAt, places, leftOutPrivate, leftOutHidden}}
   */
  async create(user, { kind, ...input } = {}) {
    if (!user || !user.uid) throw new ServiceError(401, 'unauthorized', 'Sign in first');
    const nowMs = this._now();
    const base = {
      kind,
      createdBy: user.uid,
      createdAt: new Date(nowMs).toISOString(),
      scans: 0,
      saves: 0
    };

    let doc;
    let result = { leftOutPrivate: 0, leftOutHidden: 0, places: [] };
    if (kind === 'place' || kind === 'placeSet') {
      const saveIds = (kind === 'place' ? [input.saveId] : (input.saveIds || [])).filter(Boolean).map(String);
      const globalPlaceIds = (kind === 'place' ? (input.saveId ? [] : [input.globalPlaceId]) : (input.globalPlaceIds || [])).filter(Boolean).map(String);
      if (kind === 'place' && saveIds.length + globalPlaceIds.length !== 1) {
        throw new ServiceError(400, 'invalid_place', 'Pick one place');
      }
      if (saveIds.length + globalPlaceIds.length > MAX_SET_PLACES) {
        throw new ServiceError(400, 'too_many_places', `A QR holds up to ${MAX_SET_PLACES} places`, { max: MAX_SET_PLACES });
      }
      let judged = await this.judgePicks({ saveIds, globalPlaceIds }, user.uid);
      // A place page can show the venue itself rather than a save: its id
      // then names no save, and the venue (a known business) goes instead
      if (kind === 'place' && judged.cards.length === 0 && judged.leftOutPrivate === 0 && input.saveId && input.globalPlaceId) {
        judged = await this.judgePicks({ globalPlaceIds: [String(input.globalPlaceId)] }, user.uid);
      }
      if (judged.cards.length === 0) {
        const allPrivate = judged.leftOutPrivate > 0 && judged.leftOutHidden === 0;
        throw new ServiceError(400, allPrivate ? 'all_private' : 'nothing_to_share',
          allPrivate ? 'That place is private, so it can’t go in a QR' : 'There’s nothing here to share',
          { leftOutPrivate: judged.leftOutPrivate, leftOutHidden: judged.leftOutHidden });
      }
      const source = input.source && typeof input.source === 'object' ? input.source : {};
      doc = {
        ...base,
        expiresAt: new Date(nowMs + LIFETIME_DAYS[kind] * DAY_MS).toISOString(),
        title: kind === 'placeSet' ? (clip(input.title, MAX_TITLE) || 'Places') : judged.cards[0].name,
        note: kind === 'place' ? (clip(input.note, MAX_NOTE) || null) : null,
        // Frozen at creation: the scanner gets what the creator saw, never
        // their filters re-run against the creator's live data
        places: judged.cards,
        source: {
          circleId: source.circleId ? String(source.circleId) : null,
          category: source.category ? String(source.category).slice(0, 40) : null,
          tag: source.tag ? String(source.tag).slice(0, 40) : null,
          connectionId: source.connectionId ? String(source.connectionId).slice(0, 64) : null
        }
      };
      result = { leftOutPrivate: judged.leftOutPrivate, leftOutHidden: judged.leftOutHidden, places: judged.cards };
    } else if (kind === 'storeSetup') {
      if (user.isSuperUser !== true) throw new ServiceError(403, 'forbidden', 'Only FavCircles staff can make store setup codes');
      const store = await this.storeTarget(input);
      const minter = await this.creatorProfile(user.uid);
      const ownerEmail = normalizeEmail(input.ownerEmail);
      const ownerPhone = normalizePhone(input.ownerPhone);
      if (input.ownerEmail && !ownerEmail) throw new ServiceError(400, 'invalid_email', 'That email doesn’t look right');
      if (input.ownerPhone && !ownerPhone) throw new ServiceError(400, 'invalid_phone', 'That phone number doesn’t look right');
      const matched = !!(ownerEmail || ownerPhone);
      doc = {
        ...base,
        expiresAt: matched ? null : new Date(nowMs + LIFETIME_DAYS.storeSetup * DAY_MS).toISOString(),
        // Never sent to a scanner (resolve leaves these out)
        ownerEmail,
        ownerPhone,
        title: store.name,
        store,
        // Who it's for: the App Clip greets them by name (2026-12-12)
        ownerName: clip(input.ownerName, 60) || null,
        createdByEmail: user.email || minter.email || null,
        redeemedBy: null,
        redeemedAt: null
      };
      result.places = store.globalPlaceId ? [{ globalPlaceId: store.globalPlaceId, name: store.name, address: store.address }] : [];
      result.ownerMatch = matched;
    } else {
      throw new ServiceError(400, 'invalid_kind', 'Unknown QR type');
    }

    const code = await this.uniqueCode();
    await this.col.doc(code).set(doc);
    // A setup code greets its owner on its own App Clip card (Wes, 2026-12-16)
    if (kind === 'storeSetup') require('./storeSetupClipCard').syncStoreSetupCardQuiet(code);
    return { code, url: urlFor(code), kind, title: doc.title, expiresAt: doc.expiresAt, ...result };
  }

  /** The welcome block for a storeSetup code (services/storeOwnerIntro). */
  async ownerIntro(data, { tourVersion = 1 } = {}) {
    const store = data.store || {};
    const venueId = data.redeemedVenueId || store.venueId || null;
    let venue = null;
    if (venueId) {
      const doc = await this.db.collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(String(venueId)).get();
      venue = doc.exists ? { venueId: doc.id, ...doc.data() } : null;
    }
    const globalPlaceId = (venue && venue.globalPlaceId) || store.globalPlaceId || null;
    const [gallery, maker] = await Promise.all([
      globalPlaceId ? this.venueGallery({ globalPlaceId }).catch(() => null) : null,
      data.createdBy ? this.creatorProfile(data.createdBy) : null
    ]);
    const { venuePageUrl } = require('./venueSlugService');
    return buildOwnerIntro({
      store,
      ownerName: data.ownerName || null,
      venue,
      gallery,
      websiteUrl: venue && venue.slug ? venuePageUrl(venue) : null,
      madeByName: maker ? maker.displayName : null,
      tourVersion
    });
  }

  /** The store a storeSetup code is for: an unowned program venue, or a place to enroll. */
  async storeTarget({ venueId, globalPlaceId }) {
    if (venueId) {
      const doc = await this.db.collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(String(venueId)).get();
      if (!doc.exists || doc.data().active === false) throw new ServiceError(404, 'store_not_found', 'Store not found');
      const venue = doc.data();
      if (venue.ownerUserId) throw new ServiceError(409, 'store_owned', 'This store already has an owner');
      return {
        venueId: doc.id,
        globalPlaceId: venue.globalPlaceId || null,
        googlePlaceId: venue.googlePlaceId || null,
        name: venue.venueName || venue.placeName || 'Your store',
        address: venue.placeAddress || null
      };
    }
    if (globalPlaceId) {
      const doc = await this.db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(String(globalPlaceId)).get();
      if (!doc.exists) throw new ServiceError(404, 'store_not_found', 'Place not found');
      const owned = await this.db.collection(STICKER_COLLECTIONS.STICKER_VENUES)
        .where('globalPlaceId', '==', doc.id).limit(5).get();
      const enrolled = owned.docs.find((d) => d.data().active !== false);
      if (enrolled) return this.storeTarget({ venueId: enrolled.id });
      return {
        venueId: null,
        globalPlaceId: doc.id,
        googlePlaceId: doc.data().googlePlaceId || null,
        name: doc.data().name || 'Your store',
        address: doc.data().address || null
      };
    }
    throw new ServiceError(400, 'invalid_store', 'Pick a store');
  }

  // ── Friend coins ─────────────────────────────────────────────────────────

  /** A super-user makes a coin for `userId`. Nothing personal is printed (every coin is the compass coin); `name` is only the dashboard's label. */
  async createFriendCoin(admin, { userId, name } = {}) {
    if (!admin || admin.isSuperUser !== true) throw new ServiceError(403, 'forbidden', 'Only FavCircles staff make coins');
    const { invitePreview } = require('./friendInviteProfile');
    const owner = await invitePreview(userId, null, { db: this.db });
    if (!owner) throw new ServiceError(404, 'user_not_found', 'No such person');
    const printed = clip(name, 14) || owner.firstName || owner.displayName.split(/\s+/)[0];
    const code = await this.uniqueCode();
    const nowIso = new Date(this._now()).toISOString();
    const doc = {
      kind: 'friendCoin', code, userId: owner.userId, createdBy: owner.userId, madeBy: admin.uid,
      name: printed, active: true, createdAt: nowIso, deletedAt: null, expiresAt: null, scans: 0, taps: 0
    };
    await this.col.doc(code).set(doc);
    // Its own App Clip card: "<Name> wants to connect" (Wes, 2026-12-07)
    require('./friendCoinClipCard').syncFriendCoinCardQuiet(code);
    return { code, url: urlFor(code), userId: owner.userId, name: printed, ownerName: owner.displayName, active: true, createdAt: nowIso };
  }

  /** Switch a coin off (lost) or back on. */
  async setFriendCoinActive(rawCode, active) {
    const code = normalizeCode(rawCode);
    const data = code ? await this.readDoc(code) : null;
    if (!data || data.kind !== 'friendCoin') throw new ServiceError(404, 'not_found', 'No such coin');
    await this.col.doc(code).update({ active: active === true, activeChangedAt: new Date(this._now()).toISOString() });
    // A switched-off coin's card stops serving; back on, it serves again
    require('./friendCoinClipCard').syncFriendCoinCardQuiet(code);
    return { code, active: active === true };
  }

  /** Every coin, or one person's, newest first. */
  async listFriendCoins(userId = null) {
    let query = this.col.where('kind', '==', 'friendCoin');
    if (userId) query = query.where('userId', '==', String(userId));
    const snap = await query.get();
    const owners = await getDocsById(COLLECTIONS.USERS, [...new Set(snap.docs.map((d) => String(d.data().userId)))], { db: this.db });
    return snap.docs.map((d) => {
      const c = d.data();
      const owner = owners.get(String(c.userId));
      const o = owner ? owner.data() : {};
      return {
        code: d.id, url: urlFor(d.id), userId: c.userId, name: c.name,
        ownerName: (o.displayName || '').trim() || c.name || 'Someone', ownerPhoto: o.profilePicture || null,
        active: c.active !== false, scans: c.scans || 0, createdAt: c.createdAt, lastScannedAt: c.lastScannedAt || null,
        nfcWrittenAt: c.nfcWrittenAt || null
      };
    }).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  /** The app wrote the coin's link onto its NFC chip (Settings → Admin → Friend Coins). */
  async markFriendCoinWritten(rawCode) {
    const code = normalizeCode(rawCode);
    const data = code ? await this.readDoc(code) : null;
    if (!data || data.kind !== 'friendCoin') throw new ServiceError(404, 'not_found', 'No such coin');
    const at = new Date(this._now()).toISOString();
    await this.col.doc(code).update({ nfcWrittenAt: at, nfcWrites: FieldValue.increment(1) });
    return { code, nfcWrittenAt: at };
  }

  /**
   * The owner's signed invite, server-side only, when `rawCode` is a live coin
   * of `targetId`; null otherwise (a switched-off coin just sends a request).
   */
  async coinInviteToken(rawCode, targetId) {
    const code = normalizeCode(rawCode);
    if (!code || !targetId) return null;
    const data = await this.readDoc(code);
    if (!data || data.kind !== 'friendCoin' || data.active === false || String(data.userId) !== String(targetId)) return null;
    return require('./connectionRequestPolicy').signInviteToken(data.userId);
  }

  /**
   * Whether `user` is the owner the code was made for: their account's own
   * email, confirmed, is the code's email (services/provenEmail).
   *
   * Security review 2026-12-18: this used to accept an email the account
   * never proved (an instant sign-up, `emailUnverified`) and a phone number,
   * which anyone types into their own profile (PUT /api/auth/me). Either let
   * a stranger who knew the owner's contact take the store at once. Nothing
   * verifies a phone number, so a phone never counts: a code made with only a
   * phone files a claim a person checks (fileUncheckedClaim), whoever taps it.
   * The account is read fresh: the sign-in cache can lag a just-confirmed email.
   */
  async isIntendedOwner(data, user) {
    if (!data.ownerEmail || !user || !user.uid) return false;
    const doc = await this.db.collection(COLLECTIONS.USERS).doc(String(user.uid)).get();
    return doc.exists && hasProvenEmail(doc.data(), data.ownerEmail);
  }

  /** Someone other than the named owner: a pending claim, nothing approved, the code untouched. */
  async fileUncheckedClaim(code, data, user, input) {
    const store = data.store || {};
    require('./securityWatch').note('setup_code_unchecked', { uid: user && user.uid, detail: { store: store.name, code } });
    const claimId = sanitizeKeyPart(store.venueId
      ? `${store.venueId}_${user.uid}`
      : `place_${store.globalPlaceId || store.googlePlaceId}_${user.uid}`);
    const claimRef = this.db.collection(STICKER_COLLECTIONS.VENUE_CLAIM_REQUESTS).doc(claimId);
    const existing = await claimRef.get();
    if (!existing.exists || existing.data().status !== 'pending') {
      await claimRef.set({
        ...createVenueClaimRequest({
          venueId: store.venueId,
          venueName: store.name,
          userId: user.uid,
          userEmail: user.email,
          userDisplayName: user.displayName || user.name,
          contactName: input.contactName,
          contactEmail: input.contactEmail || user.email,
          contactPhone: input.contactPhone,
          message: 'Tapped a store setup code made for someone else (not the email/phone on the code)',
          globalPlaceId: store.globalPlaceId,
          googlePlaceId: store.googlePlaceId,
          placeName: store.name,
          placeAddress: store.address
        }),
        scanCode: code,
        ownerMismatch: true
      });
    }
    return { kind: 'storeSetup', venueId: null, alreadyRedeemed: false, pending: true, storeName: store.name || null, websiteUrl: null };
  }

  /** The store's website once it has a venue row (the approval gives it a slug). */
  async websiteFor(venueId) {
    if (!venueId) return null;
    try {
      const doc = await this.db.collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(String(venueId)).get();
      if (!doc.exists || !doc.data().slug) return null;
      return require('./venueSlugService').venuePageUrl({ venueId: doc.id, ...doc.data() });
    } catch (error) {
      return null;
    }
  }

  async readDoc(code) {
    const doc = await this.col.doc(code).get();
    return doc.exists ? doc.data() : null;
  }

  isExpired(data) {
    return !!(data.expiresAt && Date.parse(data.expiresAt) < this._now());
  }

  /** Of `venueIds`, the viewer's live saves: venueId → {placeId, circleId}. */
  async ownSaves(viewerId, venueIds) {
    const out = new Map();
    if (!viewerId || venueIds.length === 0) return out;
    for (let i = 0; i < venueIds.length; i += 30) {
      const chunk = venueIds.slice(i, i + 30);
      const snap = await this.db.collection(COLLECTIONS.PLACES)
        .where('addedBy', '==', viewerId)
        .where('globalPlaceId', 'in', chunk)
        .get();
      snap.docs.forEach((d) => {
        const data = d.data();
        if (isLive(data) && !out.has(data.globalPlaceId)) out.set(data.globalPlaceId, { placeId: d.id, circleId: data.circleId || null });
      });
    }
    return out;
  }

  /**
   * What a code does, for the app, the App Clip and the landing page.
   * `viewerId` null = anonymous (the page, a Clip before sign-in).
   */
  async resolve(rawCode, viewerId = null, { countScan = true, tourVersion = 1 } = {}) {
    const code = normalizeCode(rawCode);
    if (!code) throw new ServiceError(404, 'not_found', 'This code isn’t one of ours');

    const guide = scanGuide(code);
    if (guide) {
      return {
        code, kind: guide.storeOwner ? 'storeSetup' : 'guide', url: urlFor(code), title: guide.title, expired: false,
        guide: { id: guide.id, appGuide: guide.appGuide, title: guide.title, blurb: guide.blurb },
        store: null, places: [], creator: null, note: null,
        // The coaster's code: the clip sells, then finds the store and claims it
        ...(guide.findStore && process.env.STORE_OWNER_INTRO !== '0'
          ? { ownerIntro: require('./storeOwnerIntro').buildFindStoreIntro({ tourVersion }) } : {})
      };
    }

    const data = await this.readDoc(code);
    if (!data) throw new ServiceError(404, 'not_found', 'This code isn’t one of ours');
    const creator = await this.creatorProfile(data.createdBy);
    const out = {
      code,
      kind: data.kind,
      url: urlFor(code),
      title: data.title || null,
      note: data.note || null,
      expired: this.isExpired(data),
      expiresAt: data.expiresAt || null,
      creator: { id: creator.id, displayName: creator.displayName, profilePicture: creator.profilePicture },
      guide: null,
      store: null,
      places: []
    };

    if (data.kind === 'friendCoin') {
      const { invitePreview } = require('./friendInviteProfile');
      const preview = await invitePreview(data.userId, null, { db: this.db });
      if (!preview) throw new ServiceError(404, 'not_found', 'This code isn’t one of ours');
      out.title = data.name || preview.firstName || preview.displayName;
      out.friend = { ...preview, inviteValid: data.active !== false, coinName: data.name || null };
      // For builds that don't know coins: the clip shows a guide's title and blurb (never store-setup words)
      const who = preview.firstName || preview.displayName;
      out.guide = { id: 'friend-coin', appGuide: 'friendCoin', title: `Meet ${who}`, blurb: `${who} gave you this coin. Get FavCircles to connect and see their favorite places.` };
      if (countScan && viewerId !== data.userId) {
        this.col.doc(code).update({ scans: FieldValue.increment(1), lastScannedAt: new Date(this._now()).toISOString() })
          .catch((error) => console.warn(`[scan-action] coin scan count ${code}: ${error.message}`));
      }
      return out;
    }

    if (data.kind === 'storeSetup') {
      out.expiresAt = data.expiresAt || null;
      out.store = {
        ...data.store,
        redeemed: !!data.redeemedBy,
        redeemedByViewer: !!viewerId && data.redeemedBy === viewerId,
        venueId: data.redeemedVenueId || data.store.venueId || null
      };
      out.guide = { id: 'store-setup', appGuide: 'storeSetup', title: 'Set up your store', blurb: null };
      // The store's own window code (2026-12-14): once the code is used or
      // has run out, a customer who taps it gets the store's save-and-earn
      // flow instead of a dead end
      if (out.store.venueId) {
        const venueDoc = await this.db.collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(String(out.store.venueId)).get().catch(() => null);
        const venue = venueDoc && venueDoc.exists ? venueDoc.data() : null;
        out.store.windowCode = venue && venue.active !== false && venue.windowCode ? venue.windowCode : null;
      }
      // The owner's welcome (2026-12-12): the clip's first screen, and the
      // app's welcome before the owner tour. STORE_OWNER_INTRO=0 = off.
      if (process.env.STORE_OWNER_INTRO !== '0') {
        out.ownerIntro = await this.ownerIntro(data, { tourVersion }).catch((error) => {
          console.warn(`[scan-action] owner intro ${code}: ${error.message}`);
          return null;
        });
      }
      if (countScan && viewerId !== data.createdBy) {
        this.col.doc(code).update({ scans: FieldValue.increment(1), lastScannedAt: new Date(this._now()).toISOString() })
          .catch((error) => console.warn(`[scan-action] scan count ${code}: ${error.message}`));
      }
      return out;
    }

    // Re-read the venues: a QR shows the place as it is now, and drops one
    // that has since been held for approval or removed
    const ids = (data.places || []).map((p) => p.globalPlaceId);
    const venues = await getDocsById(GLOBAL_COLLECTIONS.GLOBAL_PLACES, ids, { db: this.db });
    const saved = await this.ownSaves(viewerId, ids);
    out.places = (data.places || [])
      .filter((p) => venues.has(p.globalPlaceId) && !isHiddenVenue(venues.get(p.globalPlaceId).data()))
      .map((p) => {
        const card = placeCard(p.globalPlaceId, venues.get(p.globalPlaceId).data());
        const own = saved.get(p.globalPlaceId);
        return { ...card, alreadySaved: !!own, savedPlaceId: own ? own.placeId : null, savedCircleId: own ? own.circleId : null };
      });

    if (countScan && viewerId !== data.createdBy) {
      this.col.doc(code).update({ scans: FieldValue.increment(1), lastScannedAt: new Date(this._now()).toISOString() })
        .catch((error) => console.warn(`[scan-action] scan count ${code}: ${error.message}`));
    }
    return out;
  }

  /**
   * Does what the code says for `user` (req.user).
   *   place / placeSet: { globalPlaceIds?: subset to keep (default all), circleId? (default Want to Try) }
   *   storeSetup:       { contactName?, contactEmail?, contactPhone? }
   *   requestId: the app's id for this tap of Save, so a resend never saves twice
   */
  async complete(rawCode, user, input = {}) {
    if (!user || !user.uid) throw new ServiceError(401, 'unauthorized', 'Sign in first');
    const code = normalizeCode(rawCode);
    if (!code || scanGuide(code)) throw new ServiceError(400, 'nothing_to_complete', 'This code has nothing to save');
    const data = await this.readDoc(code);
    if (!data) throw new ServiceError(404, 'not_found', 'This code isn’t one of ours');

    if (data.kind === 'storeSetup') return this.redeemStoreSetup(code, data, user, input);
    // A coin connects through POST /connections/invite { coinCode }
    if (data.kind === 'friendCoin') throw new ServiceError(400, 'nothing_to_complete', 'Connect from the coin’s invite');
    if (this.isExpired(data)) throw new ServiceError(410, 'expired', 'This QR has expired. Ask for a new one.');

    const wanted = Array.isArray(input.globalPlaceIds) && input.globalPlaceIds.length
      ? new Set(input.globalPlaceIds.map(String))
      : null;
    const picks = (data.places || []).filter((p) => !wanted || wanted.has(p.globalPlaceId));
    if (picks.length === 0) throw new ServiceError(400, 'nothing_picked', 'Pick at least one place');

    const requestId = typeof input.requestId === 'string' && /^[A-Za-z0-9-]{8,40}$/.test(input.requestId) ? input.requestId : null;
    let circleId = input.circleId ? String(input.circleId) : null;
    if (!circleId) {
      // The App Clip has no circle picker: a place a friend shows you is one
      // to try. (A brand-new account's starter circles are made in the
      // background, so this waits for them briefly.)
      const circle = await this.defaultCircle(user.uid);
      if (!circle) throw new ServiceError(409, 'no_circle', 'Pick a circle to save to');
      circleId = circle.id;
    }

    const venues = await getDocsById(GLOBAL_COLLECTIONS.GLOBAL_PLACES, picks.map((p) => p.globalPlaceId), { db: this.db });
    const saved = [];
    const alreadySaved = [];
    const failed = [];
    const after = [];
    // One at a time: each save's duplicate check must see the one before it
    for (const pick of picks) {
      const venueDoc = venues.get(pick.globalPlaceId);
      const venue = venueDoc ? venueDoc.data() : null;
      if (!venue || isHiddenVenue(venue)) {
        failed.push({ globalPlaceId: pick.globalPlaceId, name: pick.name, message: 'This place isn’t available anymore' });
        continue;
      }
      const result = await this.savePlace(user, saveBodyFor(pick.globalPlaceId, venue, { circleId, requestId, refUserId: data.createdBy }));
      const payload = (result && result.payload) || {};
      if (result && result.status === 201 && payload.place) {
        saved.push({ globalPlaceId: pick.globalPlaceId, name: venue.name, placeId: payload.place.id });
        if (result.afterResponse) after.push(result.afterResponse);
      } else if (payload.code === 'DUPLICATE_PLACE') {
        alreadySaved.push({
          globalPlaceId: pick.globalPlaceId, name: venue.name,
          placeId: payload.existingPlaceId || null, circleId: payload.existingCircleId || null,
          circleName: payload.existingCircleName || null
        });
      } else {
        failed.push({
          globalPlaceId: pick.globalPlaceId, name: venue.name,
          message: payload.message || 'Couldn’t save this place',
          upgradeRequired: payload.upgradeRequired === true
        });
        // A full plan refuses every save after it too: stop asking
        if (payload.upgradeRequired === true) break;
      }
    }

    if (saved.length) {
      this.col.doc(code).update({ saves: FieldValue.increment(saved.length), lastSavedAt: new Date(this._now()).toISOString() })
        .catch((error) => console.warn(`[scan-action] save count ${code}: ${error.message}`));
    }
    // Activity, FavCoins and pushes, after the answer (one at a time: each
    // writes to the same activity and coin records)
    if (after.length) {
      setImmediate(async () => {
        for (const run of after) {
          await run().catch((error) => console.error('[scan-action] after-save work failed:', error.message));
        }
      });
    }
    return { kind: data.kind, circleId, saved, alreadySaved, failed };
  }

  /**
   * A super-user's store QR: the first person to redeem it becomes the owner.
   * The claim is filed in their name and approved as the super-user who made
   * the code, through the same approval as the admin's Approve button.
   */
  async redeemStoreSetup(code, data, user, input) {
    if (data.redeemedBy) {
      if (data.redeemedBy === user.uid) {
        const venueId = data.redeemedVenueId || null;
        return { kind: 'storeSetup', venueId, alreadyRedeemed: true, storeName: (data.store || {}).name || null, websiteUrl: await this.websiteFor(venueId) };
      }
      throw new ServiceError(409, 'already_redeemed', 'Someone has already used this code');
    }
    if (this.isExpired(data)) throw new ServiceError(410, 'expired', 'This code has expired. Ask FavCircles for a new one.');

    // A code made for one owner (email/phone): anyone else's tap files an
    // ordinary claim for a person to check; the code stays open for the owner
    const ref = this.col.doc(code);
    if ((data.ownerEmail || data.ownerPhone) && !(await this.isIntendedOwner(data, user))) {
      return this.fileUncheckedClaim(code, data, user, input);
    }

    // Hold the code for this person first, so two scans can't both win
    await this.db.runTransaction(async (tx) => {
      const fresh = await tx.get(ref);
      const now = fresh.exists ? fresh.data() : null;
      if (!now) throw new ServiceError(404, 'not_found', 'This code isn’t one of ours');
      if (now.redeemedBy && now.redeemedBy !== user.uid) throw new ServiceError(409, 'already_redeemed', 'Someone has already used this code');
      tx.update(ref, { redeemedBy: user.uid, redeemedAt: new Date(this._now()).toISOString() });
    });

    try {
      const store = data.store || {};
      const claimId = sanitizeKeyPart(store.venueId
        ? `${store.venueId}_${user.uid}`
        : `place_${store.globalPlaceId || store.googlePlaceId}_${user.uid}`);
      const claimRef = this.db.collection(STICKER_COLLECTIONS.VENUE_CLAIM_REQUESTS).doc(claimId);
      const existing = await claimRef.get();
      if (!existing.exists || existing.data().status !== 'pending') {
        await claimRef.set({
          ...createVenueClaimRequest({
            venueId: store.venueId,
            venueName: store.name,
            userId: user.uid,
            userEmail: user.email,
            userDisplayName: user.displayName || user.name,
            contactName: input.contactName,
            contactEmail: input.contactEmail || user.email,
            contactPhone: input.contactPhone,
            message: 'Store setup QR from FavCircles',
            globalPlaceId: store.globalPlaceId,
            googlePlaceId: store.googlePlaceId,
            placeName: store.name,
            placeAddress: store.address
          }),
          preApprovedBy: data.createdBy,
          scanCode: code
        });
      }
      const approved = await this.approveClaim(claimId, { approverId: data.createdBy, approverEmail: data.createdByEmail || null });
      const venueId = (approved && approved.data && approved.data.venueId) || store.venueId || null;
      await ref.update({ redeemedVenueId: venueId, claimId });
      // Used: its owner card goes, the shared card serves the store's customers
      require('./storeSetupClipCard').syncStoreSetupCardQuiet(code);
      return { kind: 'storeSetup', venueId, alreadyRedeemed: false, storeName: store.name || null, websiteUrl: await this.websiteFor(venueId) };
    } catch (error) {
      // Give the code back: it did nothing
      await ref.update({ redeemedBy: null, redeemedAt: null }).catch(() => {});
      throw error;
    }
  }
}

/** "maria@x.com" lower-cased, or null. */
function normalizeEmail(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

/** The last 10 digits ("(704) 555-0100" = "+1 704 555 0100"), or null. */
function normalizePhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : null;
}

/** Want to Try, else Favorite Local Spots, waiting a few seconds for a new account's starter circles. */
async function defaultCircleFor(uid, { tries = 12, gapMs = 500 } = {}) {
  const systemCircles = require('./systemCircles');
  for (let i = 0; i < tries; i += 1) {
    const circle = (await systemCircles.findOwned(uid, 'wantToTry')) || (await systemCircles.findOwned(uid, 'favoriteLocal'));
    if (circle) return circle;
    if (i < tries - 1) await new Promise((resolve) => setTimeout(resolve, gapMs));
  }
  return null;
}

/** The core save's body for a venue from a QR. Pure. */
function saveBodyFor(venueId, venue, { circleId, requestId, refUserId }) {
  const spot = coordsOf(venue.location);
  return {
    circleId,
    globalPlaceId: venueId,
    name: venue.name,
    address: venue.address || (spot ? `${spot.lat.toFixed(5)}, ${spot.lng.toFixed(5)}` : venue.name),
    ...(spot ? { location: { type: 'Point', coordinates: [spot.lng, spot.lat] } } : {}),
    category: venue.category || 'other',
    ...(venue.googlePlaceId ? { googlePlaceId: venue.googlePlaceId } : {}),
    ...(venue.applePlaceId ? { applePlaceId: venue.applePlaceId } : {}),
    refUserId: refUserId || null,
    // The app's id for this one tap of Save: a resend on a weak signal
    // never saves twice, while a later scan (after an unsave) saves again
    ...(requestId ? { clientSaveId: `scan-${crypto.createHash('sha256').update(`${requestId}|${venueId}`).digest('hex').slice(0, 40)}` } : {})
  };
}

const service = new ScanActionService();
module.exports = service;
module.exports.ScanActionService = ScanActionService;
module.exports.normalizeCode = normalizeCode;
module.exports.shareVerdict = shareVerdict;
module.exports.saveBodyFor = saveBodyFor;
module.exports.isKnownVenue = isKnownVenue;
module.exports.urlFor = urlFor;
module.exports.normalizeEmail = normalizeEmail;
module.exports.normalizePhone = normalizePhone;
module.exports.COLLECTION = COLLECTION;
module.exports.MAX_SET_PLACES = MAX_SET_PLACES;
