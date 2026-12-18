// backend/services/rewardService.js
// Points ledger + venue stats for the sticker rewards program.
// Singleton, following the milestoneService pattern.

const crypto = require('crypto');
const { getFirestore, FieldValue } = require('../config/firebase');
const QRCode = require('qrcode');
const { Client } = require('@googlemaps/google-maps-services-js');
const { googleMapsApiKey } = require('../config/config');
const { venueCandidates } = require('./googleAddressGuard');
const { COLLECTIONS } = require('../models/FirestoreModels');
const {
  STICKER_COLLECTIONS,
  createStickerVenue,
  createRewardEvent,
  sanitizeKeyPart
} = require('../models/StickerModels');
const rewardConfig = require('../config/rewardConfig');

const CODE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

class RewardService {
  get db() {
    return getFirestore();
  }

  // ---------- Venue codes ----------

  randomCode() {
    let code = '';
    for (let i = 0; i < rewardConfig.CODE_LENGTH; i++) {
      code += CODE_CHARS.charAt(crypto.randomInt(CODE_CHARS.length));
    }
    return code;
  }

  async codeInUse(code) {
    const venues = this.db.collection(STICKER_COLLECTIONS.STICKER_VENUES);
    const [windowHit, registerHit] = await Promise.all([
      venues.where('windowCode', '==', code).limit(1).get(),
      venues.where('registerCode', '==', code).limit(1).get()
    ]);
    return !(windowHit.empty && registerHit.empty);
  }

  async generateUniqueCode() {
    for (let attempt = 0; attempt < 10; attempt++) {
      const code = this.randomCode();
      if (!(await this.codeInUse(code))) return code;
    }
    throw new Error('Failed to generate a unique sticker code');
  }

  // Resolve a googlePlaceId from name + address/coordinates so venues created
  // from the phone (MapKit search has no Google IDs) still match place saves.
  async resolveGooglePlaceId(name, address, lat, lng) {
    if (!googleMapsApiKey) return null;
    try {
      const client = new Client({});
      const params = {
        input: [name, address].filter(Boolean).join(', '),
        inputtype: 'textquery',
        fields: ['place_id', 'types'],
        key: googleMapsApiKey
      };
      if (typeof lat === 'number' && typeof lng === 'number') {
        params.locationbias = `circle:250@${lat},${lng}`;
      }
      const response = await client.findPlaceFromText({ params });
      // An address entry is never the store (services/googleAddressGuard)
      return venueCandidates(response.data.candidates)[0]?.place_id || null;
    } catch (error) {
      console.error('⚠️ googlePlaceId resolution failed:', error.message);
      return null;
    }
  }

  stickerUrl(code) {
    const baseUrl = process.env.STICKER_LINK_BASE_URL
      || 'https://api.favcircles.com';
    return `${baseUrl}/s/${code}`;
  }

  // Print-resolution QR PNG buffers for both codes (1200px, error correction H)
  async generateQRBuffers(venue) {
    const options = {
      errorCorrectionLevel: 'H',
      width: 1200,
      margin: 4,
      color: { dark: '#000000', light: '#FFFFFF' }
    };
    const [windowQR, registerQR] = await Promise.all([
      QRCode.toBuffer(this.stickerUrl(venue.windowCode), options),
      QRCode.toBuffer(this.stickerUrl(venue.registerCode), options)
    ]);
    return { windowQR, registerQR };
  }

  async createVenue(data) {
    const windowCode = await this.generateUniqueCode();
    let registerCode;
    do {
      registerCode = await this.generateUniqueCode();
    } while (registerCode === windowCode);

    const venue = createStickerVenue(data, windowCode, registerCode);
    // Link the venue to its owner's account when the contact email matches an
    // existing user; otherwise getMyVenues lazily claims it by email later.
    // Never an instant sign-up that merely typed the owner's address and has
    // not confirmed it (services/provenEmail.confirmedEmailOf, the rule
    // getMyVenues claims by): getMyVenues hands it over once they confirm.
    if (!venue.ownerUserId && venue.ownerEmail) {
      venue.ownerUserId = await this.resolveOwnerUserId(venue.ownerEmail, { provenOnly: true });
    }
    const ref = await this.db.collection(STICKER_COLLECTIONS.STICKER_VENUES).add(venue);
    const created = { venueId: ref.id, ...venue };
    // Its web address (order.favcircles.com/<slug>), best-effort: Manage
    // Store mints one later if this fails
    if (venue.isVirtual !== true) {
      await require('./venueSlugService').ensureSlug(created, { db: this.db })
        .catch((e) => console.warn('Venue slug mint failed:', e.message));
    }
    return created;
  }

  // `provenOnly`: skip instant sign-ups that never confirmed the address
  // (emailUnverified); null when no other account has it.
  async resolveOwnerUserId(email, { provenOnly = false } = {}) {
    const normalized = String(email || '').trim().toLowerCase();
    if (!normalized) return null;
    try {
      const snapshot = await this.db.collection(COLLECTIONS.USERS)
        .where('email', '==', normalized)
        .limit(provenOnly ? 5 : 1)
        .get();
      if (snapshot.empty) return null;
      if (!provenOnly) return snapshot.docs[0].id;
      const { confirmedEmailOf } = require('./provenEmail');
      const proven = snapshot.docs.find((doc) => confirmedEmailOf(doc.data()) === normalized);
      return proven ? proven.id : null;
    } catch (error) {
      console.error('⚠️ Owner lookup by email failed:', error.message);
      return null;
    }
  }

  // Single write path for ownership — used by the super-user assign-by-email
  // endpoint and by claim approval, so both stamp the same fields.
  async assignVenueOwner(venueId, { ownerUserId, ownerEmail }) {
    await this.db.collection(STICKER_COLLECTIONS.STICKER_VENUES)
      .doc(venueId)
      .update({
        ownerUserId,
        ownerEmail: (ownerEmail || '').trim().toLowerCase() || null,
        updatedAt: new Date().toISOString()
      });
  }

  // Announcements shown to place-page visitors: unexpired only, newest first.
  activeAnnouncements(venue) {
    const now = new Date();
    return (venue.announcements || [])
      .filter((a) => !a.expiresAt || new Date(a.expiresAt) > now)
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }

  // Find the (active) venue for a place the app is showing. Tries the ids the
  // place view has on hand; the last tier covers legacy save-doc ids whose
  // googlePlaceId isn't known client-side.
  async findVenueByPlace(placeId, googlePlaceId) {
    const venues = this.db.collection(STICKER_COLLECTIONS.STICKER_VENUES);
    const lookup = async (field, value) => {
      if (!value) return null;
      const hit = await venues.where(field, '==', value).limit(1).get();
      if (hit.empty) return null;
      const venue = { venueId: hit.docs[0].id, ...hit.docs[0].data() };
      return venue.active === false ? null : venue;
    };

    let venue = await lookup('globalPlaceId', placeId)
      || await lookup('googlePlaceId', placeId)
      || await lookup('googlePlaceId', googlePlaceId);
    if (venue) return venue;

    try {
      const legacyDoc = await this.db.collection(COLLECTIONS.PLACES).doc(placeId).get();
      if (legacyDoc.exists) {
        const legacy = legacyDoc.data();
        venue = await lookup('globalPlaceId', legacy.globalPlaceId)
          || await lookup('googlePlaceId', legacy.googlePlaceId);
      }
    } catch (error) {
      console.error('⚠️ Venue-by-place legacy lookup failed:', error.message);
    }
    return venue || null;
  }

  // Replace the register card's code (e.g. after a leak, or to bind a new
  // points value to a freshly printed card). The old code stops resolving
  // immediately because scans look venues up by field value.
  async rotateRegisterCode(venue, earnRate) {
    let registerCode;
    do {
      registerCode = await this.generateUniqueCode();
    } while (registerCode === venue.windowCode);

    const update = { registerCode, updatedAt: new Date().toISOString() };
    if (Number.isInteger(earnRate) && earnRate > 0) {
      update.earnRate = earnRate;
    }
    await this.db.collection(STICKER_COLLECTIONS.STICKER_VENUES)
      .doc(venue.venueId).update(update);
    return registerCode;
  }

  // Returns { venueId, kind: 'window' | 'register', ...venueData } or null
  async findVenueByCode(code) {
    const normalized = String(code || '').trim().toUpperCase();
    if (!normalized) return null;

    const venues = this.db.collection(STICKER_COLLECTIONS.STICKER_VENUES);
    // Both lookups at once: a scan is waited on at the counter (2026-10-30)
    const [windowHit, registerHit] = await Promise.all([
      venues.where('windowCode', '==', normalized).limit(1).get(),
      venues.where('registerCode', '==', normalized).limit(1).get()
    ]);
    // An online store waiting for approval (or declined) answers to no code yet (onlineStore/storeState)
    const { hiddenFromPublic } = require('./onlineStore/storeState');
    if (!windowHit.empty && !hiddenFromPublic(windowHit.docs[0].data())) {
      const doc = windowHit.docs[0];
      return { venueId: doc.id, kind: 'window', ...doc.data() };
    }
    if (!registerHit.empty && !hiddenFromPublic(registerHit.docs[0].data())) {
      const doc = registerHit.docs[0];
      return { venueId: doc.id, kind: 'register', ...doc.data() };
    }
    return null;
  }

  // ---------- Ledger ----------

  currentMonthKey() {
    return new Date().toISOString().slice(0, 7); // "2026-07"
  }

  async incrementVenueStats(venueId, field, amount = 1) {
    if (!venueId) return;
    try {
      const monthKey = this.currentMonthKey();
      await this.db.collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(venueId).update({
        [`stats.${field}`]: FieldValue.increment(amount),
        [`statsMonthly.${monthKey}.${field}`]: FieldValue.increment(amount),
        updatedAt: new Date().toISOString()
      });
    } catch (error) {
      console.error(`⚠️ Failed to increment venue stat ${field} for ${venueId}:`, error.message);
    }
  }

  // Awards points exactly once per idempotencyKey.
  // Returns { awarded: true, points } or { awarded: false, duplicate: true }.
  async awardPoints({ userId, type, points, idempotencyKey, venueId, venueName, code, googlePlaceId, sourceUserId, location, via, bonus = null, role = null, bucketUpdate }) {
    const eventRef = this.db
      .collection(STICKER_COLLECTIONS.REWARD_EVENTS)
      .doc(sanitizeKeyPart(idempotencyKey));

    const event = createRewardEvent({
      userId, type, points, venueId, venueName, code, googlePlaceId, sourceUserId, location, via, bonus, role
    });

    try {
      if (typeof eventRef.create === 'function') {
        await eventRef.create(event); // fails with ALREADY_EXISTS on duplicates
      } else {
        // Mock Firestore in dev has no .create()
        await eventRef.set(event);
      }
    } catch (error) {
      if (error.code === 6 || /already exists/i.test(error.message || '')) {
        return { awarded: false, duplicate: true };
      }
      throw error;
    }

    // Per-store loyalty: the venue bucket is the spendable balance — points
    // earned at a shop are only good at that shop. The flat rewardPoints
    // counter stays as the display total (kept equal to the sum of buckets).
    // venueName rides along denormalized so balance reads need no venue fetch.
    const userUpdate = { rewardPoints: FieldValue.increment(points) };
    if (venueId) {
      userUpdate[`rewardPointsByVenue.${venueId}.points`] = FieldValue.increment(points);
      if (venueName) {
        userUpdate[`rewardPointsByVenue.${venueId}.venueName`] = venueName;
      }
      Object.entries(bucketUpdate || {}).forEach(([field, value]) => {
        userUpdate[`rewardPointsByVenue.${venueId}.${field}`] = value;
      });
    } else {
      // Every live award type is venue-stamped; a venue-less award would mint
      // points spendable nowhere. Loud so a future caller gets caught in dev.
      console.warn(`⚠️ awardPoints without venueId (type=${type}) — points have no shop to be spent at`);
    }
    await this.db.collection(COLLECTIONS.USERS).doc(userId).update(userUpdate);
    this.walletBalanceChanged(userId, venueId);

    return { awarded: true, type, points };
  }

  // { venueId, venueName, points } for every shop where the user holds
  // points, richest first.
  venueBalancesFrom(userData) {
    const byVenue = (userData && userData.rewardPointsByVenue) || {};
    return Object.entries(byVenue)
      .map(([venueId, bucket]) => ({
        venueId,
        venueName: (bucket && bucket.venueName) || '',
        points: (bucket && bucket.points) || 0
      }))
      .filter((v) => v.points > 0)
      .sort((a, b) => b.points - a.points);
  }

  /**
   * venueBalancesFrom with each store's CURRENT name. The name stored with a
   * balance is a copy written when the points were earned, so after a store
   * is renamed it is stale until the next award; the store record is the
   * one the rename updates (Wes, 2026-10-31: one name, everywhere).
   */
  async venueBalancesWithNames(userData) {
    const balances = this.venueBalancesFrom(userData);
    if (balances.length === 0) return balances;
    return this.withCurrentStoreNames(balances);
  }

  /**
   * Rows carrying { venueId, venueName } with each store's CURRENT name from
   * its store record (one read per distinct store). A stored name stays only
   * when the store is gone. Returns new rows.
   */
  async withCurrentStoreNames(rows) {
    const ids = [...new Set(rows.map((r) => r && r.venueId).filter(Boolean).map(String))];
    if (ids.length === 0) return rows;
    const docs = await Promise.all(ids.map((id) =>
      this.db.collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(id).get().catch(() => null)));
    const names = new Map();
    // The store's place record too, so a row can open the store's page
    const places = new Map();
    // ...and, for a balance, what its points buy there and how fast they
    // come: the Store Rewards card draws its progress bar from these
    // (Wes, 2026-11-02; same rule as the scan's "75 more points for…")
    const terms = new Map();
    const { rewardLadder } = require('./rewardProgress');
    docs.forEach((doc, i) => {
      const venue = doc && doc.exists ? doc.data() : null;
      const name = venue && (venue.venueName || venue.placeName);
      if (name) names.set(ids[i], name);
      if (venue && venue.globalPlaceId) places.set(ids[i], venue.globalPlaceId);
      if (venue) {
        terms.set(ids[i], {
          offers: rewardLadder((venue.offers || []).filter((o) => o.active !== false))
            .map(({ title, pointsCost }) => ({ title, pointsCost })),
          earnRate: this.effectiveEarnRate(venue)
        });
      }
    });
    return rows.map((r) => {
      if (!r) return r;
      const id = String(r.venueId);
      // Balance rows only (history events carry a type)
      const isBalance = r.type === undefined && terms.has(id);
      return {
        ...r,
        ...(names.has(id) ? { venueName: names.get(id) } : {}),
        ...(places.has(id) ? { globalPlaceId: places.get(id) } : {}),
        ...(isBalance ? terms.get(id) : {})
      };
    });
  }

  // The customer's Apple Wallet card for this store, if they added it,
  // refreshes itself. Fire and forget (2026-11-01).
  walletBalanceChanged(userId, venueId) {
    if (!venueId) return;
    require('./wallet/walletPassService').balanceChanged(userId, venueId);
  }

  venuePointsFrom(userData, venueId) {
    const bucket = userData && userData.rewardPointsByVenue
      && userData.rewardPointsByVenue[venueId];
    return (bucket && bucket.points) || 0;
  }

  // Which of these stores has the user saved? Same rule as the scan's
  // userHasSavedVenuePlace, batched: a save matching the store's canonical
  // venue id or Google id (chunked `in` queries); a store carrying
  // neither id (enrolled by hand) is looked up by name near its spot.
  async getSavedVenueIds(userId, venues) {
    const saved = new Set();
    const list = (venues || []).filter((v) => v && v.venueId);
    const byGlobal = new Map();
    const byGoogle = new Map();
    const unkeyed = [];
    list.forEach((v) => {
      if (v.globalPlaceId) byGlobal.set(v.globalPlaceId, [...(byGlobal.get(v.globalPlaceId) || []), v.venueId]);
      if (v.googlePlaceId) byGoogle.set(v.googlePlaceId, [...(byGoogle.get(v.googlePlaceId) || []), v.venueId]);
      if (!v.globalPlaceId && !v.googlePlaceId) unkeyed.push(v);
    });
    const { queryInChunks } = require('../utils/firestoreChunks');
    const own = this.db.collection(COLLECTIONS.PLACES)
      .where('addedBy', '==', userId)
      .where('deletedAt', '==', null);
    const lookups = [
      queryInChunks([...byGlobal.keys()], (chunk) => own.where('globalPlaceId', 'in', chunk).get())
        .then((docs) => docs.forEach((doc) => (byGlobal.get(doc.data().globalPlaceId) || []).forEach((id) => saved.add(id)))),
      queryInChunks([...byGoogle.keys()], (chunk) => own.where('googlePlaceId', 'in', chunk).get())
        .then((docs) => docs.forEach((doc) => (byGoogle.get(doc.data().googlePlaceId) || []).forEach((id) => saved.add(id)))),
      ...unkeyed.map(async (venue) => {
        const { findOwnSaveOfStore } = require('./ownSaveOfVenue');
        if (await findOwnSaveOfStore({ userId, venue })) saved.add(venue.venueId);
      })
    ];
    await Promise.all(lookups.map((p) => p.catch((error) => {
      console.error('⚠️ Saved-store batch lookup failed:', error.message);
    })));
    return saved;
  }

  /** `withEvents: false` skips the history query (a scan only needs balances). */
  async getBalance(userId, { withEvents = true } = {}) {
    const userDoc = await this.db.collection(COLLECTIONS.USERS).doc(userId).get();
    const userData = userDoc.exists ? userDoc.data() : {};
    const rewardPoints = userData.rewardPoints || 0;
    const balances = this.venueBalancesFrom(userData);

    let events = [];
    // Paid visits per store (counted on every award), for "Visit 12" on a scan
    const visitsByVenue = {};
    Object.entries(userData.rewardPointsByVenue || {}).forEach(([venueId, bucket]) => {
      visitsByVenue[venueId] = (bucket && Number(bucket.purchases)) || 0;
    });
    if (!withEvents) return { rewardPoints, venueBalances: await this.withCurrentStoreNames(balances), events, visitsByVenue };
    try {
      const snapshot = await this.db
        .collection(STICKER_COLLECTIONS.REWARD_EVENTS)
        .where('userId', '==', userId)
        .orderBy('createdAt', 'desc')
        .limit(25)
        .get();
      events = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
    } catch (error) {
      // Composite index may still be building; balance is more important than history
      console.error('⚠️ Failed to load reward history:', error.message);
    }

    // Balances and history rows name the store as it is called NOW (the
    // event's venueName is a copy from when the points were earned); one
    // read per distinct store covers both
    const named = await this.withCurrentStoreNames([...balances, ...events]);
    return { rewardPoints, venueBalances: named.slice(0, balances.length), events: named.slice(balances.length), visitsByVenue };
  }

  // ---------- Earning rules ----------

  isWithinSignupWindow(userData) {
    if (!userData || !userData.createdAt) return false;
    const createdAt = new Date(userData.createdAt).getTime();
    if (Number.isNaN(createdAt)) return false;
    const windowMs = rewardConfig.SIGNUP_WINDOW_DAYS * 24 * 60 * 60 * 1000;
    return Date.now() - createdAt <= windowMs;
  }

  async awardStickerSignup(userId, venue) {
    const userDoc = await this.db.collection(COLLECTIONS.USERS).doc(userId).get();
    if (!userDoc.exists || !this.isWithinSignupWindow(userDoc.data())) {
      return { awarded: false, reason: 'not_new_user' };
    }
    const result = await this.awardPoints({
      userId,
      type: 'sticker_signup',
      points: rewardConfig.POINTS.STICKER_SIGNUP,
      idempotencyKey: `signup:${userId}`, // once per user, ever
      venueId: venue.venueId,
      venueName: venue.venueName,
      code: venue.windowCode,
      googlePlaceId: venue.googlePlaceId
    });
    if (result.awarded) {
      await this.incrementVenueStats(venue.venueId, 'signups');
    }
    return result;
  }

  async awardStickerSave(userId, venue) {
    const points = this.effectiveSavePoints(venue);
    if (points <= 0) return { awarded: false, reason: 'off' };
    const result = await this.awardPoints({
      userId,
      type: 'sticker_save',
      points,
      idempotencyKey: `save:${userId}:${venue.venueId}`,
      venueId: venue.venueId,
      venueName: venue.venueName,
      code: venue.windowCode,
      googlePlaceId: venue.googlePlaceId
    });
    if (result.awarded) {
      await this.incrementVenueStats(venue.venueId, 'saves');
    }
    return result;
  }

  // ---------- App Clip funnel ----------

  // Stamps acquisition fields on a freshly created user and counts the clip
  // signup for the venue. Attribution must never fail a signup — log and move on.
  //
  // Reward split by entry point:
  //   - generic "Join FavCircles" code (genericJoin): 50 FavCoins here, because
  //     no store was scanned — store points would be meaningless.
  //   - a real enrolled store code: NO FavCoins here; they earn 100 store points
  //     via the authenticated POST /api/rewards/scan (awardStickerSignup).
  /// A new clip account's starting location from the store it joined at:
  /// lastKnownLocation from the store's coordinates, and zipcode + "City, ST"
  /// from the ZIP in its address. Nothing for the generic code or an online-only brand.
  async homeFromStore(venue) {
    if (venue.genericJoin || venue.isVirtual === true) return {};
    const home = {};
    const loc = venue.location || {};
    const latitude = Number(loc.lat ?? loc.latitude);
    const longitude = Number(loc.lng ?? loc.longitude);
    if (Number.isFinite(latitude) && Number.isFinite(longitude) && !(latitude === 0 && longitude === 0)) {
      home.lastKnownLocation = { latitude, longitude, updatedAt: new Date().toISOString(), source: 'store_scan' };
    }
    // The last 5-digit run in the address is the ZIP ("…, Charlotte, NC 28203")
    const zips = String(venue.placeAddress || '').match(/\b\d{5}(?=(?:-\d{4})?\b)/g);
    const zipcode = zips && zips[zips.length - 1];
    if (zipcode) {
      try {
        const { geocodeZipcode } = require('./zipcodeService');
        const geo = await geocodeZipcode(zipcode);
        home.zipcode = zipcode;
        if (geo && geo.city && geo.state) home.location = `${geo.city}, ${geo.state}`;
      } catch (error) {
        console.warn('⚠️ Clip signup: store ZIP lookup failed:', error.message);
      }
    }
    return home;
  }

  async attributeClipSignup(userId, stickerCode, { source = 'app_clip', stat = 'clipSignups' } = {}) {
    try {
      const venue = await this.findVenueByCode(stickerCode);
      const update = {
        // 'app_clip', or 'store_web' for the store's web page (no app on that phone)
        acquisitionSource: source,
        acquisitionStickerCode: String(stickerCode || '').trim().toUpperCase(),
        acquisitionAt: new Date().toISOString()
      };
      if (venue && venue.active !== false) {
        update.acquisitionVenueId = venue.venueId;
        update.acquisitionVenueName = venue.venueName;
        // The generic code's accounts get the generic welcome email; a
        // store's get the store welcome (storeWelcomeEmailService)
        update.acquisitionGeneric = venue.genericJoin === true;
        // Their home starts where they joined (Wes, 2026-10-31): the store's
        // spot and ZIP, so the map, Locals and the starter place open there
        // and no ZIP prompt. The app's first location fix replaces the spot.
        Object.assign(update, await this.homeFromStore(venue));
      }
      await this.db.collection(COLLECTIONS.USERS).doc(userId).update(update);
      if (update.acquisitionVenueId) {
        await this.incrementVenueStats(update.acquisitionVenueId, stat);
      }

      // Generic signup FavCoin bonus (fire-and-forget; dedup'd once per user)
      if (venue && venue.active !== false && venue.genericJoin) {
        require('./piggyBankService').credit({
          userId,
          eventType: 'clip_signup',
          sourceRef: {}
        }).catch(() => {});
      }

      return { attributed: true, venueId: update.acquisitionVenueId || null };
    } catch (error) {
      console.error(`⚠️ Clip signup attribution failed for ${userId}:`, error.message);
      return { attributed: false };
    }
  }

  // Called by the full app once on first launch after a clip handoff. The
  // transaction makes the conversion count exactly once per user; organic
  // users (no acquisitionSource) resolve to a successful no-op.
  async markClipInstallConverted(userId) {
    const userRef = this.db.collection(COLLECTIONS.USERS).doc(userId);
    const outcome = await this.db.runTransaction(async (tx) => {
      const doc = await tx.get(userRef);
      if (!doc.exists) return { converted: false, reason: 'user_not_found' };
      const data = doc.data();
      if (data.acquisitionSource !== 'app_clip') {
        return { converted: false, reason: 'not_clip_user' };
      }
      if (data.clipInstallConvertedAt) {
        return { converted: false, alreadyConverted: true, venueId: data.acquisitionVenueId || null };
      }
      tx.update(userRef, { clipInstallConvertedAt: new Date().toISOString() });
      return { converted: true, venueId: data.acquisitionVenueId || null };
    });
    if (outcome.converted && outcome.venueId) {
      await this.incrementVenueStats(outcome.venueId, 'clipInstalls');
    }
    return outcome;
  }

  // Points per register-code (purchase) scan; legacy venues have no earnRate
  /** Points for saving this store to a circle (owner-set; 0 = off). */
  effectiveSavePoints(venue) {
    return Number.isInteger(venue && venue.savePoints) && venue.savePoints >= 0
      ? venue.savePoints : rewardConfig.POINTS.STICKER_SAVE;
  }

  effectiveEarnRate(venue) {
    return Number.isInteger(venue.earnRate) && venue.earnRate > 0
      ? venue.earnRate
      : rewardConfig.POINTS.VENUE_VISIT;
  }

  // Register-code (purchase) scan, on the honor system (Wes, 2026-11-02:
  // small giveaways): the card sits at the register, the clerk sees the sale.
  // Backstops: once per store per day, the location check in the scan handler
  // (services/scanLocation), the owner's "Remove from rewards", and
  // owner-initiated code rotation. `location` is stamped on the event so the
  // owner's Activity shows "location off". Returns { awarded, reason? }.
  // `via: 'delivery_receipt'` (services/receiptClaims): a delivery order's
  // receipt, approved — the same visit, keyed to the day it was sent
  async awardVenueVisit(userId, venue, { location = null, via = null, day: onDay = null } = {}) {
    const userDoc = await this.db.collection(COLLECTIONS.USERS).doc(userId).get();
    const bucket = ((userDoc.exists && userDoc.data().rewardPointsByVenue) || {})[venue.venueId] || {};
    if (bucket.removedFromRewards) {
      return { awarded: false, reason: 'removed' };
    }
    const nowDate = new Date();
    const now = nowDate.toISOString();
    const day = onDay || now.slice(0, 10);
    // A win-back or birthday bonus promised by the store's automations rides
    // on this visit (services/storeAutomations); a repeat scan today leaves it
    // waiting, since the bucket isn't touched on a duplicate
    const { bonus, consume } = require('./storeAutomations').applyPendingBonus(bucket, nowDate);
    const bucketUpdate = { purchases: FieldValue.increment(1), lastScanAt: now };
    if (consume) bucketUpdate.pendingBonus = FieldValue.delete();
    const result = await this.awardPoints({
      userId,
      type: 'venue_visit',
      via,
      points: this.effectiveEarnRate(venue) + bonus,
      bonus: bonus || null,
      // 1/venue/day. A marked test account (services/scanLocation
      // isLocationExemptTester) earns once a minute instead, so a store's
      // whole punch card can be tried in one sitting (Wes, 2026-11-28)
      idempotencyKey: require('./scanLocation').isLocationExemptTester(userDoc.exists ? userDoc.data() : null) && !onDay
        ? `visit:${userId}:${venue.venueId}:${now.slice(0, 16)}`
        : `visit:${userId}:${venue.venueId}:${day}`,
      venueId: venue.venueId,
      venueName: venue.venueName,
      code: venue.registerCode,
      googlePlaceId: venue.googlePlaceId,
      location,
      bucketUpdate
    });
    if (result.awarded) {
      if (bonus) result.bonus = bonus;
      await this.incrementVenueStats(venue.venueId, 'visits');
      // A friend's first purchase pays the person who brought them (services/storeReferrals)
      if (bucket.referredBy && !(bucket.purchases > 0)) {
        require('./storeReferrals').creditOnVisit({ venue, friendUserId: userId, bucketBefore: bucket })
          .then((r) => { if (r && r.credited) result.referral = r; })
          .catch((e) => console.error('referral credit failed', e.message));
      }
    } else if (result.duplicate) {
      result.reason = 'already_today';
    }
    return result;
  }

  // (Share conversions no longer pay store points — they aren't tied to any
  // shop, so under per-store loyalty they had nowhere to be spent. The same
  // trigger already pays the sharer FavCoins via the piggy bank's
  // place_adopted earn; historical share_conversion points were converted to
  // FavCoins by scripts/backfill-per-venue-points.js. Retired 2026-08-10.)

  // ---------- Redemption ----------

  generateVoucherCode() {
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += CODE_CHARS.charAt(crypto.randomInt(CODE_CHARS.length));
    }
    return code;
  }

  // Atomically checks balance, deducts points, and issues a timed voucher.
  // `askShare`: the app can show the share step (older apps can't, so they
  // redeem as before until they update)
  async redeemOffer(userId, venueId, offerId, { askShare = false } = {}) {
    const venueDoc = await this.db.collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(venueId).get();
    if (!venueDoc.exists) {
      return { success: false, error: 'Venue not found' };
    }
    const venue = venueDoc.data();
    const offer = (venue.offers || []).find((o) => o.offerId === offerId && o.active !== false);
    if (!offer) {
      return { success: false, error: 'Offer not found or inactive' };
    }

    const userRef = this.db.collection(COLLECTIONS.USERS).doc(userId);
    const expiresAt = new Date(Date.now() + rewardConfig.VOUCHER_TTL_MINUTES * 60 * 1000).toISOString();
    const voucherCode = this.generateVoucherCode();
    const eventRef = this.db
      .collection(STICKER_COLLECTIONS.REWARD_EVENTS)
      .doc(sanitizeKeyPart(`redeem:${userId}:${venueId}:${offerId}:${Date.now()}`));

    const event = createRewardEvent({
      userId,
      type: 'redemption',
      points: -offer.pointsCost,
      venueId,
      venueName: venue.venueName,
      offerId: offer.offerId,
      offerTitle: offer.title,
      voucherCode,
      expiresAt,
      status: 'issued'
    });

    // True per-store loyalty: an offer is paid for with points earned at THAT
    // shop — the venue bucket, not the account-wide total, is what's checked
    // and spent.
    let shortBy = 0;
    try {
      await this.db.runTransaction(async (transaction) => {
        const userDoc = await transaction.get(userRef);
        const userData = userDoc.exists ? userDoc.data() : {};
        const bucket = (userData.rewardPointsByVenue || {})[venueId] || {};
        // Rewards are claimed by name (Wes, 2026-11-02): the first one at a
        // store asks to share name, photo and email with it
        if (bucket.removedFromRewards) throw new Error('REMOVED');
        if (askShare && !bucket.sharedWithStore) throw new Error('SHARE_REQUIRED');
        const balanceHere = this.venuePointsFrom(userData, venueId);
        if (balanceHere < offer.pointsCost) {
          shortBy = offer.pointsCost - balanceHere;
          throw new Error('INSUFFICIENT_POINTS');
        }
        transaction.update(userRef, {
          rewardPoints: FieldValue.increment(-offer.pointsCost),
          [`rewardPointsByVenue.${venueId}.points`]: FieldValue.increment(-offer.pointsCost),
          [`rewardPointsByVenue.${venueId}.venueName`]: venue.venueName,
          [`rewardPointsByVenue.${venueId}.rewardsClaimed`]: FieldValue.increment(1)
        });
        transaction.set(eventRef, event);
        // The ticket the customer shows at the counter (2026-11-01): staff
        // tap "Given" on it, or it expires and the points come back
        transaction.set(require('./rewardVoucherService').voucherRef(eventRef.id), require('./rewardVoucherService').newVoucher({
          voucherId: eventRef.id, userId, venueId, venueName: venue.venueName, offer, voucherCode, expiresAt
        }));
      });
    } catch (error) {
      if (error.message === 'SHARE_REQUIRED') {
        return { success: false, code: 'share_required', error: `Rewards at ${venue.venueName} are claimed by name. Share your name, photo and email with ${venue.venueName} to claim this one.` };
      }
      if (error.message === 'REMOVED') {
        return { success: false, code: 'removed', error: `${venue.venueName} has taken you off its rewards. Ask at the counter if that's a mistake.` };
      }
      if (error.message === 'INSUFFICIENT_POINTS') {
        return {
          success: false,
          error: `Not enough points at ${venue.venueName} — you need ${shortBy} more. Points are earned and spent per shop.`
        };
      }
      throw error;
    }

    await this.incrementVenueStats(venueId, 'redemptions');
    this.walletBalanceChanged(userId, venueId);

    return {
      success: true,
      voucher: {
        voucherId: eventRef.id,
        voucherCode,
        offerTitle: offer.title,
        pointsCost: offer.pointsCost,
        venueId,
        venueName: venue.venueName,
        expiresAt,
        status: 'issued'
      }
    };
  }
}

module.exports = new RewardService();
