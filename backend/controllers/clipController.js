// backend/controllers/clipController.js
// App Clip support endpoints.
//
// The App Clip claims /s/* via the AASA appclips key, so QR scans on iOS open
// the clip instead of the HTML landing page. The clip is unauthenticated until
// the user signs up, so the venue preview here is public — keep the projection
// minimal (no codes, owner contact info, stats, or place IDs).

const rewardService = require('../services/rewardService');
const nfcStickers = require('../services/nfcStickerService');
const rewardConfig = require('../config/rewardConfig');
const placePhotos = require('../services/placePhotoService');
const { sendServiceError } = require('../utils/serviceError');

// {latitude, longitude} or null, whichever shape the venue stored
const clipLocation = require('../services/scanLocation').pointOf;
exports.clipLocation = clipLocation;

// GET /api/clip/venue/:code — public offer-screen data for the clip.
// Counts a clipScan (top of the clip funnel). Preview refetches on clip
// relaunch each count one — accepted slop, it's a directional metric.
exports.getVenuePreview = async (req, res) => {
  try {
    const code = String(req.params.code || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    if (!code) {
      return res.status(400).json({ success: false, error: 'Missing code' });
    }

    const venue = await rewardService.findVenueByCode(code);
    if (!venue || venue.active === false) {
      return res.status(404).json({ success: false, error: 'Unknown code' });
    }

    rewardService.incrementVenueStats(venue.venueId, 'clipScans');
    // An NFC sticker's tap (/s/<code>?t=<tag>): the clip passes the tag
    if (req.query?.t) nfcStickers.recordTap(venue, code, String(req.query.t));

    // Generic "Join FavCircles" code (window-sticker QR with no store attached):
    // the clip shows a welcome signup instead of a store offer, and no store
    // points are promised — the welcome gifts are the first-place FavCoin bonus
    // and the standard first-partner-store signup bonus.
    if (venue.genericJoin) {
      const piggyConfig = require('../config/piggyBankConfig');
      return res.json({
        success: true,
        data: {
          venueName: 'FavCircles',
          placeName: null,
          placeAddress: null,
          category: null,
          kind: 'window',
          generic: true,
          signupBonusPoints: 0,          // no store points for a generic join
          signupBonusCoins: piggyConfig.COINS.CLIP_SIGNUP, // FavCoins instead
          coverUrl: null,
          location: null
        }
      });
    }

    // The store's own terms (Wes, 2026-10-29): points per visit and the
    // first thing they buy, only while the store's loyalty program is live
    const { registerScanEarns, isVenueLoyaltyActive } = require('../services/ownerSubscriptionService');
    const { activeOffers } = require('../services/venueHelpers');
    const rewardProgress = require('../services/rewardProgress');
    // Points only at a store whose rewards are live: a register code pays the
    // visit; a window code pays the save bonus, since the clip saves the
    // store as it signs them in (Wes, 2026-11-01; 10-30 to 11-01 it paid nothing)
    // A points sticker or Favvy (window link + its tag, 2026-11-20) earns the
    // visit like a register card, so the clip shows the earn card
    const isRegister = venue.kind === 'register' || !!nfcStickers.pointsStickerTag(venue, req.query?.t);
    const loyaltyLive = isRegister ? (await registerScanEarns(venue)).earns : await isVenueLoyaltyActive(venue);
    const offers = loyaltyLive ? rewardProgress.rewardLadder(activeOffers(venue)) : [];
    const scanPoints = !loyaltyLive ? 0
      : isRegister ? rewardService.effectiveEarnRate(venue) : rewardService.effectiveSavePoints(venue);
    // The clip's backdrop is the store's own photo (the same cover as its
    // App Clip card), and Apple's location confirmation checks the scan
    // against where the store is. Both are public on the store's page anyway.
    const gallery = await placePhotos.venueGallery(venue).catch(() => ({ globalPlace: null, coverUrl: null, photoUrls: [] }));
    const coverUrl = gallery.coverUrl;
    const earnRate = loyaltyLive ? rewardService.effectiveEarnRate(venue) : null;
    // The screens after Open (Welcome, sign-in, connected), 2026-11-26: a
    // window code only, behind CLIP_STORE_WELCOME until Wes turns it on
    const { clipExperienceEnabled } = require('../services/clipExperience');
    const experience = clipExperienceEnabled() && !isRegister
      ? (await require('../services/clipExperienceStore').experienceForVenue(venue, { gallery }).catch(() => null))?.experience || null
      : null;
    return res.json({
      success: true,
      data: {
        venueName: venue.venueName,
        placeName: venue.placeName || null,
        placeAddress: venue.placeAddress || null,
        category: venue.category || null,
        kind: isRegister ? 'register' : 'window', // a points sticker reads as 'register'
        // What THIS code awards (Wes, 2026-10-29): the signup bonus comes
        // only from a window code; a register code gives that visit's points
        // where it earns, else nothing. The clip used to promise 100 for both.
        signupBonusPoints: scanPoints,
        scanPoints,
        scanPointsKind: isRegister ? 'visit' : 'save',
        loyaltyLive,
        earnRate,
        offers,
        firstReward: offers[0] || null,
        coverUrl,
        location: clipLocation(venue.location),
        // The store's waitlist, when it's on and the plan is live: the clip offers "Join the line" (2026-11-09)
        waitlist: await clipWaitlist(venue),
        // The coupon on the link (/s/<code>?c=<coupon>): the clip says it's waiting (2026-11-14)
        coupon: req.query?.c ? require('../services/storeCoupons').preview(venue, String(req.query.c)) : null,
        experience
      }
    });
  } catch (error) {
    console.error('⚠️ Clip venue preview failed:', error.message);
    return res.status(500).json({ success: false, error: 'Something went wrong' });
  }
};

// POST /api/clip/install-converted — the full app calls this once on first
// launch when it adopted clip credentials. Idempotent per user; a successful
// no-op for organic users so the client never needs to special-case.
/** The store's waitlist for the clip, or null; never fails the preview. */
async function clipWaitlist(venue) {
  try {
    const { isVenueBusinessLive } = require('../services/ownerSubscriptionService');
    const live = typeof isVenueBusinessLive === 'function' ? await isVenueBusinessLive(venue) : false;
    return require('../services/waitlistService').waitlistFor(venue, { live });
  } catch (error) {
    return null;
  }
}

exports.installConverted = async (req, res) => {
  try {
    const userId = req.user.uid;
    const outcome = await rewardService.markClipInstallConverted(userId);
    return res.json({ success: true, ...outcome });
  } catch (error) {
    console.error('⚠️ Clip install conversion failed:', error.message);
    return res.status(500).json({ success: false, error: 'Something went wrong' });
  }
};

// POST /api/clip/device {token, code, environment?} — the clip's APNs token,
// for its one reminder two hours later (services/clipReminderService).
// environment: 'development' for a debug build, else production.
exports.registerDevice = async (req, res) => {
  try {
    const result = await require('../services/clipReminderService').registerDevice(req.user.uid, req.body || {});
    return res.json({ success: true, ...result });
  } catch (error) {
    return sendServiceError(res, error, { log: '⚠️ Clip device registration failed', fallbackMessage: 'Something went wrong' });
  }
};

// POST /api/clip/favorites { places: [{name, address, lat, lng, category,
// phone?, website?, neighborhood?, applePoiCategory?, applePlaceId?,
// clientSaveId?}] } — the clip's first favorites, up to three, into Favorite
// Local Spots through the core save (2026-11-24).
exports.saveFavorites = async (req, res) => {
  try {
    const data = await require('../services/clipOnboardingService').saveFavoritesForClip(req.user, (req.body || {}).places);
    return res.json({ success: true, data });
  } catch (error) {
    return sendServiceError(res, error, { log: '⚠️ Clip favorites failed', fallbackMessage: 'Something went wrong' });
  }
};

// POST /api/clip/onboarding { zipcodeSet, favoritesSaved, followed, skipped,
// code } — what the clip's steps finished, kept on the user (2026-11-24)
exports.recordOnboarding = async (req, res) => {
  try {
    const data = await require('../services/clipOnboardingService').recordClipOnboarding(req.user.uid, req.body || {});
    return res.json({ success: true, data });
  } catch (error) {
    return sendServiceError(res, error, { log: '⚠️ Clip onboarding record failed', fallbackMessage: 'Something went wrong' });
  }
};

// POST /api/clip/sticker-tap { code, tag } — public. The full app opens a
// tapped NFC sticker as a universal link and never asks for the clip
// preview, so it reports the tap here (signed in or not). The clip counts
// through its preview; the no-app landing page through /s/<code>.
exports.recordStickerTap = async (req, res) => {
  const code = String(req.body?.code || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const tag = typeof req.body?.tag === 'string' ? req.body.tag : '';
  if (!code || !tag) return res.status(400).json({ success: false, error: 'code and tag are required' });
  try {
    const venue = await rewardService.findVenueByCode(code);
    const counted = venue && venue.active !== false ? await nfcStickers.recordTap(venue, code, tag) : false;
    res.json({ success: true, data: { counted } });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Tap not recorded' });
  }
};

// GET /api/clip/friend/:userId?t=<invite> (a friend coin: t=coin:<code>) — public. A friend's card or
// profile QR opened in the clip (2026-12-03): who invited them, as the
// /connect page already shows anyone, and whether the invite is genuine.
exports.getFriendInvite = async (req, res) => {
  try {
    const data = await require('../services/friendInviteProfile').invitePreview(req.params.userId, req.query.t);
    if (!data) return res.status(404).json({ success: false, error: 'This invite isn\u2019t working anymore.' });
    return res.json({ success: true, data });
  } catch (error) {
    return sendServiceError(res, error, { log: '⚠️ Clip friend invite failed', fallbackMessage: 'Something went wrong' });
  }
};

// GET /api/clip/friend/:userId/profile — signed in. The friend's circles and
// places this person may see (after connecting, that includes the ones the
// friend keeps for their network), for the clip's tour of their profile.
exports.getFriendProfile = async (req, res) => {
  try {
    const viewerId = req.user.firebaseDocId || req.user.uid;
    const data = await require('../services/friendInviteProfile').friendProfile(req.params.userId, viewerId);
    if (!data) return res.status(404).json({ success: false, error: 'This profile isn\u2019t available.' });
    return res.json({ success: true, data });
  } catch (error) {
    return sendServiceError(res, error, { log: '⚠️ Clip friend profile failed', fallbackMessage: 'Something went wrong' });
  }
};
