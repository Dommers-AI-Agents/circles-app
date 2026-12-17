// controllers/venues/venueAdminController.js
// Superuser/admin: create/list venues, set owner, superusers, email QR
// Split out of rewardController.js (handlers unchanged).
const appClipExperiences = require('../../services/appClipExperienceService');
const { getFirestore } = require('../../config/firebase');
const { COLLECTIONS } = require('../../models/FirestoreModels');
const { validateStickerVenue, STICKER_COLLECTIONS } = require('../../models/StickerModels');
const rewardService = require('../../services/rewardService');
const emailService = require('../../services/emailService');
const db = getFirestore();
const { venueManagerIds, venueGlobalPlaceId, ownerVenueInfo } = require('../../services/venueHelpers.js');
const { venueLoyaltyStatus } = require('../../services/ownerSubscriptionService');
const { GLOBAL_COLLECTIONS } = require('../../models/GlobalPlace');
const { serializeDates } = require('../../utils/wireDates');
const { enrollPlace } = require('../../services/venueEnrollmentService');
const { sendServiceError, ServiceError } = require('../../utils/serviceError');
const printAssetService = require('../../services/printAssetService');
const { getDocsById } = require('../../utils/batchGet');

// @desc    Create a venue from the app; QR codes are emailed to the requester
// @route   POST /api/rewards/venues
// @access  Super user
exports.createVenueFromApp = async (req, res) => {
  try {
    const payload = { ...req.body };

    // Phone place pickers (MapKit) don't have Google IDs — resolve one so
    // place saves can be attributed to this venue
    if (!payload.googlePlaceId && !payload.globalPlaceId) {
      payload.googlePlaceId = await rewardService.resolveGooglePlaceId(
        payload.venueName,
        payload.placeAddress,
        payload.location?.lat,
        payload.location?.lng
      );
    }

    const errors = validateStickerVenue(payload);
    if (errors.length > 0) {
      return res.status(400).json({ success: false, error: errors.join('. ') });
    }

    const venue = await rewardService.createVenue(payload);
    appClipExperiences.syncVenueQuiet(venue);   // a new store gets its own App Clip card

    let emailSent = false;
    const toEmail = req.user.email;
    if (toEmail) {
      try {
        const { windowQR, registerQR } = await rewardService.generateQRBuffers(venue);
        await emailService.sendStickerQREmail(toEmail, venue, windowQR, registerQR);
        emailSent = true;
      } catch (error) {
        console.error('⚠️ QR email failed (venue still created):', error.message);
      }
    }

    res.status(201).json({
      success: true,
      data: {
        venueId: venue.venueId,
        venueName: venue.venueName,
        windowCode: venue.windowCode,
        registerCode: venue.registerCode,
        windowStickerUrl: rewardService.stickerUrl(venue.windowCode),
  ownerUserId: venue.ownerUserId || null,
  managerUserIds: venueManagerIds(venue),
        registerCardUrl: rewardService.stickerUrl(venue.registerCode),
        googlePlaceId: venue.googlePlaceId,
        offers: venue.offers,
        emailSent,
        emailedTo: emailSent ? toEmail : null
      }
    });
  } catch (error) {
    console.error('❌ In-app venue creation failed:', error);
    res.status(500).json({ success: false, error: 'Failed to create venue' });
  }
};

// @desc    The store's codes for a place on the map, enrolling the place when
//          nobody has: a super-user prints QR codes for any store, claimed or
//          not. Idempotent — an already-enrolled place returns its venue. A
//          new venue has no owner, so the business can still claim it.
// @route   POST /api/rewards/venues/from-place/:placeId?googlePlaceId=
// @access  Super user
exports.enrollPlaceVenue = async (req, res) => {
  try {
    const { venue, created } = await enrollPlace(req.params.placeId, {
      googlePlaceId: req.query.googlePlaceId || null
    });
    res.status(created ? 201 : 200).json({
      success: true,
      data: {
        created,
        venue: {
          ...ownerVenueInfo(venue),
          registerCardUrl: rewardService.stickerUrl(venue.registerCode),
          active: venue.active !== false
        }
      }
    });
  } catch (error) {
    sendServiceError(res, error, { log: 'Enroll place venue', fallbackCode: 'ENROLL_FAILED', fallbackMessage: 'Could not set up this store' });
  }
};

// @desc    Re-send a venue's QR codes to the requesting super user
// @route   POST /api/rewards/venues/:venueId/email-qr
// @access  Super user
exports.emailVenueQR = async (req, res) => {
  try {
    const toEmail = req.user.email;
    if (!toEmail) {
      return res.status(400).json({ success: false, error: 'Your account has no email address' });
    }

    const venueDoc = await db.collection(STICKER_COLLECTIONS.STICKER_VENUES)
      .doc(req.params.venueId).get();
    if (!venueDoc.exists) {
      return res.status(404).json({ success: false, error: 'Venue not found' });
    }

    const venue = { venueId: venueDoc.id, ...venueDoc.data() };
    const { windowQR, registerQR } = await rewardService.generateQRBuffers(venue);
    await emailService.sendStickerQREmail(toEmail, venue, windowQR, registerQR);

    res.json({ success: true, data: { emailedTo: toEmail } });
  } catch (error) {
    console.error('❌ QR re-send failed:', error);
    res.status(500).json({ success: false, error: 'Failed to email QR codes' });
  }
};

// @desc    Grant or revoke super-user status by email
// @route   POST /api/rewards/superusers
// @access  Super user
exports.setSuperUser = async (req, res) => {
  try {
    const { email, isSuperUser } = req.body;
    if (!email || typeof isSuperUser !== 'boolean') {
      return res.status(400).json({ success: false, error: 'email and isSuperUser (boolean) are required' });
    }

    const normalizedEmail = String(email).trim().toLowerCase();

    if (!isSuperUser && normalizedEmail === (req.user.email || '').toLowerCase()) {
      return res.status(400).json({ success: false, error: "You can't revoke your own super-user access" });
    }

    const snapshot = await db.collection(COLLECTIONS.USERS)
      .where('email', '==', normalizedEmail)
      .limit(1)
      .get();
    if (snapshot.empty) {
      return res.status(404).json({ success: false, error: `No user found with email ${normalizedEmail}` });
    }

    await snapshot.docs[0].ref.update({ isSuperUser });

    res.json({
      success: true,
      data: {
        email: normalizedEmail,
        isSuperUser,
        message: isSuperUser
          ? `${normalizedEmail} can now sign up venues for the sticker program`
          : `Super-user access removed for ${normalizedEmail}`
      }
    });
  } catch (error) {
    console.error('❌ setSuperUser failed:', error);
    res.status(500).json({ success: false, error: 'Failed to update super-user status' });
  }
};

// @desc    Assign a venue's owner by email
// @route   POST /api/rewards/venues/:venueId/owner
// @access  Super user
exports.setVenueOwner = async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) {
      return res.status(400).json({ success: false, error: 'email is required' });
    }
    const normalizedEmail = String(email).trim().toLowerCase();

    const ownerUserId = await rewardService.resolveOwnerUserId(normalizedEmail);
    if (!ownerUserId) {
      return res.status(404).json({ success: false, error: `No user found with email ${normalizedEmail}` });
    }

    const venueDoc = await db.collection(STICKER_COLLECTIONS.STICKER_VENUES)
      .doc(req.params.venueId).get();
    if (!venueDoc.exists) {
      return res.status(404).json({ success: false, error: 'Venue not found' });
    }

    await rewardService.assignVenueOwner(venueDoc.id, { ownerUserId, ownerEmail: normalizedEmail });

    res.json({
      success: true,
      data: { venueId: venueDoc.id, ownerEmail: normalizedEmail }
    });
  } catch (error) {
    console.error('❌ setVenueOwner failed:', error);
    res.status(500).json({ success: false, error: 'Failed to assign venue owner' });
  }
};

// ---------- Admin (guarded by ADMIN_SECRET in the router) ----------

// @desc    Create a sticker venue; returns both codes + QR target URLs
// @route   POST /api/rewards/admin/venues
// @access  Admin
exports.createVenue = async (req, res) => {
  try {
    const errors = validateStickerVenue(req.body);
    if (errors.length > 0) {
      return res.status(400).json({ success: false, error: 'Validation error', errors });
    }

    const venue = await rewardService.createVenue(req.body);
    appClipExperiences.syncVenueQuiet(venue);
    const baseUrl = process.env.STICKER_LINK_BASE_URL
      || 'https://api.favcircles.com';

    res.status(201).json({
      success: true,
      data: {
        venueId: venue.venueId,
        venueName: venue.venueName,
        windowCode: venue.windowCode,
        registerCode: venue.registerCode,
        windowStickerUrl: `${baseUrl}/s/${venue.windowCode}`,
        registerCardUrl: `${baseUrl}/s/${venue.registerCode}`,
        offers: venue.offers
      }
    });
  } catch (error) {
    console.error('❌ Venue creation failed:', error);
    res.status(500).json({ success: false, error: 'Failed to create venue' });
  }
};

// @desc    One Avery 22805 sheet (or more) with a sticker per store: each
//          store's own code, its name underneath, in the order picked.
//          startAt (1–24) skips stickers already used on the sheet.
// @route   GET /api/rewards/stickers/print?venueIds=a,b,c&kind=window&startAt=1
// @access  Super user
exports.printStoreStickers = async (req, res) => {
  try {
    const ids = String(req.query.venueIds || '').split(',').map(s => s.trim()).filter(Boolean);
    const unique = [...new Set(ids)];
    if (unique.length > printAssetService.MAX_STORE_STICKERS) {
      throw new ServiceError(400, 'TOO_MANY_STORES', `At most ${printAssetService.MAX_STORE_STICKERS} stores at a time`);
    }
    const docs = await getDocsById(STICKER_COLLECTIONS.STICKER_VENUES, unique);
    const venues = unique.filter(id => docs.has(id)).map(id => ({ venueId: id, ...docs.get(id).data() }));
    if (venues.length < unique.length) throw new ServiceError(404, 'STORE_NOT_FOUND', 'One of those stores no longer exists');
    const pdf = await printAssetService.renderStoreStickers(venues, {
      kind: req.query.kind || 'window',
      startAt: req.query.startAt || 1
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="FavCircles stickers - ${venues.length} stores - Avery 22805.pdf"`);
    res.send(pdf);
  } catch (error) {
    sendServiceError(res, error, { log: 'Store stickers', fallbackCode: 'PRINT_FAILED', fallbackMessage: 'Could not build the stickers' });
  }
};

// @desc    Round 1½ in labels on Avery 8293 / Presta 94506, one per picked
//          store, from any label on the sheet:
//          Totem QR labels, linking to the store's "totem" NFC sticker, and
//          table stickers ("Psst… regulars scan this"), the window code
// @route   GET /api/rewards/stickers/totem?venueIds=a,b&startAt=1
// @route   GET /api/rewards/stickers/table?venueIds=a,b&startAt=1&copies=12
//          (copies: that many of each store's, one for every table;
//          stock=clear: for transparent labels, no cream behind the print)
// @access  Super user
const ROUND_LABEL_PRINTS = {
  totem: { render: printAssetService.renderTotemLabels, file: 'Totem labels', failed: 'Could not build the Totem labels' },
  table: { render: printAssetService.renderTableStickers, file: 'table stickers', failed: 'Could not build the table stickers' },
  // Small table tents on Avery 5302: one stock, so the sheet's name is fixed
  tent: { render: printAssetService.renderTentCards, file: 'table tents', failed: 'Could not build the table tents', sheet: 'Avery 5302' },
  // Cup sleeve labels on Avery 5163 (2 × 4 in), for blank kraft sleeves
  sleeve: { render: printAssetService.renderSleeveLabels, file: 'cup sleeve labels', failed: 'Could not build the cup sleeve labels', sheet: 'Avery 5163' }
};
const printRoundLabels = (design) => async (req, res) => {
  const { render, file, failed, sheet: fixedSheet } = ROUND_LABEL_PRINTS[design];
  try {
    const ids = String(req.query.venueIds || '').split(',').map(s => s.trim()).filter(Boolean);
    const unique = [...new Set(ids)];
    if (unique.length > printAssetService.MAX_TOTEM_LABELS) {
      throw new ServiceError(400, 'TOO_MANY_STORES', `At most ${printAssetService.MAX_TOTEM_LABELS} stores at a time`);
    }
    const docs = await getDocsById(STICKER_COLLECTIONS.STICKER_VENUES, unique);
    const venues = unique.filter(id => docs.has(id)).map(id => ({ venueId: id, ...docs.get(id).data() }));
    if (venues.length < unique.length) throw new ServiceError(404, 'STORE_NOT_FOUND', 'One of those stores no longer exists');
    const copies = Number(req.query.copies || 1);
    const stock = String(req.query.stock || 'white');
    const sheet = fixedSheet || printAssetService.roundLabelStock(design, stock).file;
    const pdf = await render(venues, { startAt: req.query.startAt || 1, copies, stock });
    // A Totem's label carries the points address: give each store its points
    // card (Apple's card for /s/<code>/p) now, not at the nightly job
    if (design === 'totem') markTotemsPrinted(venues);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="FavCircles ${file} - ${venues.length} ${venues.length === 1 ? 'store' : 'stores'}${copies > 1 ? `, ${copies} each` : ''} - ${sheet}.pdf"`);
    res.send(pdf);
  } catch (error) {
    sendServiceError(res, error, { log: `Round labels (${design})`, fallbackCode: 'PRINT_FAILED', fallbackMessage: failed });
  }
};
/** Stamps each store's Totem print and publishes its points card. Fire and forget. */
function markTotemsPrinted(venues) {
  const at = new Date().toISOString();
  const cards = require('../../services/appClipExperienceService');
  venues.forEach((venue) => {
    db.collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(venue.venueId).update({ totemLabelsPrintedAt: at })
      .then(() => cards.publishNewVenueQuiet(venue.venueId))
      .catch((error) => console.error('⚠️ Totem print stamp failed:', venue.venueId, error.message));
  });
}

exports.printTotemLabels = printRoundLabels('totem');
exports.printTableStickers = printRoundLabels('table');
// GET /api/rewards/stickers/tents?venueIds=a,b&startAt=1&copies=4 (super user)
exports.printTentCards = printRoundLabels('tent');
// GET /api/rewards/stickers/sleeves?venueIds=a,b&startAt=1&copies=10 (super user)
exports.printSleeveLabels = printRoundLabels('sleeve');

// @desc    Coaster stickers on ¾ in Avery 94102 squares, two per coaster (one
//          each side): the generic "Join FavCircles" App Clip code, or with
//          venueIds each picked store's own window code with its name under
//          it, `coasters` coasters per store (Wes, 2026-11-24)
// @route   GET /api/rewards/stickers/coasters?coasters=40&startAt=1
// @route   GET /api/rewards/stickers/coasters?venueIds=a,b&coasters=1&startAt=1
// @access  Super user
exports.printCoasterStickers = async (req, res) => {
  try {
    const ids = String(req.query.venueIds || '').split(',').map(s => s.trim()).filter(Boolean);
    const unique = [...new Set(ids)];
    let venues = null;
    if (unique.length) {
      if (unique.length > printAssetService.MAX_COASTER_STORES) {
        throw new ServiceError(400, 'TOO_MANY_STORES', `At most ${printAssetService.MAX_COASTER_STORES} stores at a time`);
      }
      const docs = await getDocsById(STICKER_COLLECTIONS.STICKER_VENUES, unique);
      venues = unique.filter(id => docs.has(id)).map(id => ({ venueId: id, ...docs.get(id).data() }));
      if (venues.length < unique.length) throw new ServiceError(404, 'STORE_NOT_FOUND', 'One of those stores no longer exists');
    }
    const coasters = Number(req.query.coasters || (venues ? 1 : printAssetService.COASTER_STICKERS_PER_SHEET / 2));
    const pdf = await printAssetService.renderCoasterStickers({ coasters, startAt: req.query.startAt || 1, venues });
    const what = venues
      ? `${venues.length} ${venues.length === 1 ? 'store' : 'stores'}${coasters > 1 ? `, ${coasters} coasters each` : ''}`
      : `${coasters} coasters`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="FavCircles coaster stickers - ${what} - Avery 94102.pdf"`);
    res.send(pdf);
  } catch (error) {
    sendServiceError(res, error, { log: 'Coaster stickers', fallbackCode: 'PRINT_FAILED', fallbackMessage: 'Could not build the coaster stickers' });
  }
};

// @desc    List sticker venues with their stats
// @route   GET /api/rewards/admin/venues
// @access  Admin
const VENUE_LIST_CEILING = 2000;

exports.listVenues = async (req, res) => {
  try {
    // Every store, newest first. This was capped at the newest 200, so once
    // there were 203 the oldest ones silently vanished from the admin list,
    // the Join FavCircles code (Aug 2026) with them: Settings → Join
    // FavCircles Code said "wasn't found" (Wes, 2026-11-27). The cap is now a
    // safety ceiling well above the store count, and the response says when
    // it bites instead of dropping stores quietly.
    const snapshot = await db.collection(STICKER_COLLECTIONS.STICKER_VENUES)
      .orderBy('createdAt', 'desc')
      .limit(VENUE_LIST_CEILING + 1)
      .get();

    const docs = snapshot.docs.slice(0, VENUE_LIST_CEILING);
    const venues = docs.map((doc) => ({ venueId: doc.id, ...doc.data() }));
    const truncated = snapshot.docs.length > VENUE_LIST_CEILING;
    // The generic Join code is always in the list, whatever its age
    if (truncated && !venues.some((v) => v.genericJoin === true)) {
      const generic = await db.collection(STICKER_COLLECTIONS.STICKER_VENUES).where('genericJoin', '==', true).get();
      generic.docs.forEach((doc) => venues.push({ venueId: doc.id, ...doc.data() }));
    }
    if (truncated) console.warn(`⚠️ Venue listing hit its ${VENUE_LIST_CEILING}-store ceiling: page it`);
    res.json({ success: true, data: { venues, count: venues.length, truncated } });
  } catch (error) {
    console.error('❌ Venue listing failed:', error);
    res.status(500).json({ success: false, error: 'Failed to list venues' });
  }
};

// Lightweight account row for the admin store page
const accountRow = async (userId) => {
  try {
    const doc = await db.collection(COLLECTIONS.USERS).doc(userId).get();
    const u = doc.exists ? doc.data() : {};
    return {
      userId,
      displayName: u.displayName || u.name || null,
      email: u.email || null,
      username: u.username || null,
      subscriptionStatus: u.ownerSubscriptionStatus || null,
      subscriptionExpiresAt: u.ownerSubscriptionExpiryDate || null,
      subscriptionVenueId: u.ownerSubscriptionVenueId || null,
      manuallyVerified: u.ownerManuallyVerified === true,
      // Super-users pass every Business gate, so their stores read as live
      isSuperUser: u.isSuperUser === true
    };
  } catch (error) {
    return { userId, displayName: null, email: null, username: null };
  }
};

// @desc    Everything a super-user needs about one store on one page:
//          identity, both QR codes, loyalty status and why, owner + team,
//          pending claims, all counters and this month's, storefront size.
// @route   GET /api/rewards/venues/:venueId/admin
// @access  Super user (requireVenueOwner loads req.venue)
// @route PUT /api/rewards/venues/:venueId/demo   body: { on: boolean, days?: number }   (super user)
// Demo rewards: the store runs like a subscriber's (scans pay the owner's
// points, offers redeem, the App Clip card shows points) for `days` (default
// 7, at most 30), then switches itself off (Wes, 2026-10-30).
exports.setLoyaltyDemo = async (req, res) => {
  try {
    const on = req.body && req.body.on === true;
    const days = Math.min(30, Math.max(1, parseInt((req.body || {}).days, 10) || 7));
    const until = on ? new Date(Date.now() + days * 86400000).toISOString() : null;
    const update = { loyaltyDemoUntil: until, loyaltyDemoBy: on ? req.user.uid : null, updatedAt: new Date().toISOString() };
    await db.collection(STICKER_COLLECTIONS.STICKER_VENUES).doc(req.venue.venueId).update(update);
    console.info(`[loyalty-integrity] demo ${on ? `on until ${until}` : 'off'} venue=${req.venue.venueId} by=${req.user.uid}`);
    appClipExperiences.syncVenueQuiet({ ...req.venue, ...update }, { live: on });   // the card shows points while live
    res.json({ success: true, data: { demoUntil: until } });
  } catch (error) {
    console.error('❌ Failed to set loyalty demo:', error);
    res.status(500).json({ success: false, error: 'Failed to set demo' });
  }
};

exports.getVenueAdminDetail = async (req, res) => {
  try {
    const venue = req.venue;
    const globalPlaceId = await venueGlobalPlaceId(venue);
    const monthKey = rewardService.currentMonthKey();

    const [loyalty, owner, managers, claimsSnap, globalDoc, saveDocs] = await Promise.all([
      venueLoyaltyStatus(venue),
      venue.ownerUserId ? accountRow(venue.ownerUserId) : null,
      Promise.all(venueManagerIds(venue).map(accountRow)),
      db.collection(STICKER_COLLECTIONS.VENUE_CLAIM_REQUESTS)
        .where('venueId', '==', venue.venueId).get(),
      globalPlaceId
        ? db.collection(GLOBAL_COLLECTIONS.GLOBAL_PLACES).doc(globalPlaceId).get()
        : null,
      // Everyone who saved the place (any route in), distinct by saver
      globalPlaceId
        ? db.collection(COLLECTIONS.PLACES)
          .where('globalPlaceId', '==', globalPlaceId)
          .where('deletedAt', '==', null)
          .select('addedBy')
          .get()
          .then((snap) => snap.docs.map((d) => d.data()))
        : []
    ]);

    const pendingClaims = claimsSnap.docs
      .map((doc) => ({ claimId: doc.id, ...doc.data() }))
      .filter((c) => c.status === 'pending')
      .map((c) => ({
        claimId: c.claimId,
        name: c.contactName || c.userDisplayName || null,
        email: c.contactEmail || c.userEmail || null,
        phone: c.contactPhone || null,
        message: c.message || null,
        createdAt: c.createdAt || null
      }));

    const stats = venue.stats || {};
    const month = (venue.statsMonthly || {})[monthKey] || {};
    const storefront = venue.storefront || {};
    const count = (v) => (Array.isArray(v) ? v.length : 0);

    const data = {
      venue: {
        ...ownerVenueInfo(venue),
        registerCardUrl: rewardService.stickerUrl(venue.registerCode),
        active: venue.active !== false,
        updatedAt: venue.updatedAt || null
      },
      loyalty: {
        active: loyalty.active,
        reason: loyalty.reason,
        demoUntil: venue.loyaltyDemoUntil && new Date(venue.loyaltyDemoUntil) > new Date() ? venue.loyaltyDemoUntil : null,
        comped: venue.loyaltyComped === true,
        compedUntil: venue.loyaltyCompedUntil || null,
        compReason: venue.loyaltyCompReason || null
      },
      // The store's own widget (2026-11-30): the super-user switch beside
      // Demo rewards turns it on; its free 90 days include loyalty
      storeWidget: venue.storeWidget && venue.storeWidget.slug ? {
        enabled: venue.storeWidget.enabled === true,
        slug: venue.storeWidget.slug,
        freeUntil: require('../../services/storeWidgetWindow').freeUntil(venue),
        loyaltyLive: require('../../services/storeWidgetWindow').isWidgetLoyaltyWindow(venue)
      } : null,
      owner,
      managers,
      pendingClaims,
      stats: {
        scans: stats.scans || 0,
        signups: stats.signups || 0,
        stickerSaves: stats.saves || 0,
        savers: new Set(saveDocs.map((d) => d.addedBy).filter(Boolean)).size,
        followers: (globalDoc && globalDoc.exists && globalDoc.data().followersCount) || 0,
        visits: stats.visits || 0,
        redemptions: stats.redemptions || 0,
        codeRedemptions: stats.codeRedemptions || 0,
        clipScans: stats.clipScans || 0,
        clipSignups: stats.clipSignups || 0,
        clipInstalls: stats.clipInstalls || 0
      },
      thisMonth: {
        scans: month.scans || 0,
        signups: month.signups || 0,
        stickerSaves: month.saves || 0,
        visits: month.visits || 0,
        redemptions: month.redemptions || 0
      },
      storefront: {
        actions: count(storefront.actions),
        offerings: count(storefront.offerings),
        gallery: count(storefront.gallery)
      }
    };

    res.json({ success: true, data: serializeDates(data) });
  } catch (error) {
    console.error('❌ Venue admin detail failed:', error);
    res.status(500).json({ success: false, error: 'Failed to load store' });
  }
};

// @desc    Publish (or refresh) the store's own App Clip cards in App Store
//          Connect: one per code URL, with the store's name, points and cover.
//          force=1 republishes even when nothing changed.
// @route   POST /api/rewards/venues/:venueId/app-clip-sync
// @access  Super-user
exports.syncAppClipExperiences = async (req, res) => {
  try {
    const result = await appClipExperiences.syncVenue(req.venue, { force: req.body?.force === true || req.query.force === '1' });
    res.json({ success: true, data: result });
  } catch (error) {
    const { sendServiceError } = require('../../utils/serviceError');
    sendServiceError(res, error, { log: 'App Clip sync', fallbackCode: 'APP_CLIP_SYNC_FAILED', fallbackMessage: 'Could not publish the App Clip card' });
  }
};
