// backend/services/storeOwnerIntro.js
//
// A store owner's welcome (Wes, 2026-12-12: "an nfc tap code that owner taps
// and it introduces them to FavCircles and all the great features they get
// when they join the business program ... speaks to that unique store owner,
// entices them to sign up in the app clip, and then download the app").
//
// A storeSetup Scan Action (a super-user's QR / NFC for one store) carries an
// optional `ownerName`. The App Clip shows this block before sign-in: the
// store's photo, a line to the owner by name, what FavCircles does for their
// store, and their website. Pure: the service reads the records and passes
// them in.
//
// Copy rules (store-owner pitch, Wes 2026-11-27): a save puts the store on the
// customer's map and their friends' maps, then the owner can reach everyone
// who saved it. Circles are not the owner's benefit. "Saves your store",
// never "saves you". No price and no "free for 3 months". No counts unless
// they're real and worth saying.

const MIN_SAVES_TO_SAY = 5;

// The owner tour's chapters, as the App Clip previews them before install.
// Same order and titles as the app's Logic/StoreOwnerTourPlan.swift.
const APP_TOUR = [
  'Your store page',
  'Your website',
  'Points & rewards',
  'Your QR codes & NFC',
  'Reach your customers',
  'Menu & ordering',
  'Know your regulars',
  'Turn on Business',
  'FavCircles for you, too'
];
// Builds before the Business step (app 1.6.7) have no 'Turn on Business'
const appTourFor = (version) => (Number(version) >= 2 ? APP_TOUR : APP_TOUR.filter((t) => t !== 'Turn on Business'));

const str = (value, max = 120) => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().replace(/\s+/g, ' ');
  return trimmed ? trimmed.slice(0, max) : null;
};

/** "Maria" from "Maria Lopez"; null for nothing usable. */
function firstNameOf(name) {
  const clean = str(name, 60);
  if (!clean) return null;
  const first = clean.split(' ')[0].replace(/[^\p{L}\p{M}'’-]/gu, '');
  return first.length >= 2 ? first : null;
}

/** "Charlotte" from "123 Main St, Charlotte, NC 28202, USA". */
function cityOf(address) {
  const parts = String(address || '').split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 3) return parts[parts.length - 3] || null;
  return null;
}

/** What FavCircles does for the store, one row each (the clip and the app show the same rows). */
function benefitRows(storeName, { websiteUrl } = {}) {
  const host = websiteUrl ? websiteUrl.replace(/^https?:\/\//, '').replace(/\/$/, '') : null;
  return [
    {
      kind: 'map',
      symbol: 'mappin.and.ellipse',
      title: 'On their map, and their friends’ maps',
      detail: `Every customer who saves ${storeName} puts it on their map, where their friends see it too.`
    },
    {
      kind: 'reach',
      symbol: 'megaphone.fill',
      title: 'Yours to reach, any time',
      detail: 'Specials, news and events go straight to the phones of everyone who saved your store. More than a mailing list.'
    },
    {
      kind: 'rewards',
      symbol: 'gift.fill',
      title: 'Rewards that bring them back',
      detail: 'Customers scan your register code to earn points, no app needed, and keep your card in Apple Wallet. You choose the rewards.'
    },
    {
      kind: 'website',
      symbol: 'globe',
      title: 'Your own website',
      detail: host
        ? `${host} is already up, filled from what you keep in FavCircles.`
        : 'A page for your store with your photos, hours, menu and rewards, filled from what you keep in FavCircles.'
    },
    {
      kind: 'ordering',
      symbol: 'bag.fill',
      title: 'Your menu, ready to order from',
      detail: 'Photograph your printed menu and customers order ahead and pay at pickup. No fees, no cut.'
    },
    {
      kind: 'insights',
      symbol: 'chart.bar.fill',
      title: 'Know your regulars',
      detail: 'Who’s new, who came back, your busiest hours, and reviews waiting for your reply.'
    }
  ];
}

/**
 * The welcome block for a storeSetup code.
 * @param {object} p
 * @param {object} p.store       the code's frozen store {name, address, venueId, globalPlaceId}
 * @param {string} [p.ownerName] who the code was made for (the super-user typed it)
 * @param {object} [p.venue]     the stickerVenues row, when the store has one
 * @param {object} [p.gallery]   placePhotoService.venueGallery result
 * @param {string} [p.websiteUrl]
 * @param {string} [p.madeByName] the super-user's first name ("Wes")
 */
/** The store's spot {lat, lng} from its venue record, or null. */
function spotOf(globalPlace) {
  const coords = globalPlace && globalPlace.location && globalPlace.location.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) return null;
  const [lng, lat] = coords.map(Number);
  return Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0) ? { lat, lng } : null;
}

/** "28203" from "1617 S Tryon St, Charlotte, NC 28203, USA". */
function zipOf(address) {
  const match = String(address || '').match(/\b(\d{5})(?:-\d{4})?\b(?!.*\b\d{5}\b)/);
  return match ? match[1] : null;
}

function buildOwnerIntro({ store = {}, ownerName = null, venue = null, gallery = null, websiteUrl = null, madeByName = null, tourVersion = 1 } = {}) {
  const storeName = str(store.name, 80) || str(venue && venue.venueName, 80) || 'your store';
  const firstName = firstNameOf(ownerName);
  const photos = (gallery && Array.isArray(gallery.photoUrls) ? gallery.photoUrls : []).filter((u) => typeof u === 'string' && /^https:\/\//.test(u));
  const saves = Number(venue && venue.stats && venue.stats.saves) || 0;
  const city = cityOf(store.address || (venue && venue.placeAddress));
  const from = firstNameOf(madeByName);
  return {
    storeName,
    ownerFirstName: firstName,
    city,
    coverPhotoUrl: photos[0] || null,
    photoUrls: photos.slice(0, 4),
    hook: firstName ? [`${firstName},`, `this is for ${storeName}.`] : [`${storeName},`, 'this is yours.'],
    welcomeLine: saves >= MIN_SAVES_TO_SAY
      ? `${saves} people already have ${storeName} on their map. FavCircles lets you reach every one of them.`
      : `FavCircles puts ${storeName} on your customers’ maps, and lets you reach every one of them.`,
    fromLine: from ? `${from} from FavCircles set this up for you.` : null,
    benefits: benefitRows(storeName, { websiteUrl }),
    websiteUrl: websiteUrl || null,
    claimButton: `${storeName} is my store`,
    afterLine: 'Next, the app walks you through your store, step by step.',
    appTour: appTourFor(tourVersion),
    // The clip's steps after the claim (2026-12-12): confirm the store's zip,
    // favorites near it, then what matters most to them
    location: spotOf(gallery && gallery.globalPlace),
    zipcode: zipOf(store.address || (venue && venue.placeAddress)),
    goals: require('./storeOwnerGoals').OWNER_GOALS
  };
}

module.exports = { buildOwnerIntro, benefitRows, firstNameOf, cityOf, zipOf, spotOf, MIN_SAVES_TO_SAY, APP_TOUR };
