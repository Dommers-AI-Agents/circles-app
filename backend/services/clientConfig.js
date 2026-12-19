// backend/services/clientConfig.js
//
// The business values the app and the widgets show, served from ONE place
// (Wes, 2026-10-31: "make sure data points … are stored in the db and pulled
// from one place"). The app caches the last answer and keeps its built-in
// copy only as an offline fallback, so changing a limit, an amount or the
// App Store link here changes it everywhere on the next launch.
const { SUBSCRIPTION_LIMITS } = require('../config/subscriptionLimits');
const piggy = require('../config/piggyBankConfig');
const rewards = require('../config/rewardConfig');
const TIPS = require('../config/weeklyTips');

const finite = (n) => (Number.isFinite(n) ? n : null);

/** Pure (tested): the JSON the app reads. Keys are part of the app contract. */
const wholeSeconds = (value, fallback) => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

function buildClientConfig() {
  const free = SUBSCRIPTION_LIMITS.FREE;
  const coins = piggy.COINS || {};
  return {
    version: 1,
    appStoreUrl: rewards.APP_STORE_URL,
    freeLimits: {
      maxCircles: finite(free.MAX_CIRCLES),
      maxPlacesPerCircle: finite(free.MAX_PLACES_PER_CIRCLE),
      photoPlaces: finite(free.PHOTO_PLACES),
      eventVideoMaxSeconds: finite(free.EVENT_VIDEO_MAX_SECONDS),
      eventVideosPerEvent: finite(free.EVENT_VIDEOS_PER_EVENT)
    },
    // Defaults until a store sets its own (each store's real amounts ride on
    // its own venue data)
    storeRewardDefaults: {
      pointsPerPurchase: rewards.POINTS.VENUE_VISIT,
      pointsForSaving: rewards.POINTS.STICKER_SAVE
    },
    favCoins: {
      firstPlaceAdded: finite(coins.FIRST_PLACE_ADDED),
      drinkReceived: finite(coins.DRINK_RECEIVED),
      eventJoined: finite(coins.EVENT_JOINED)
    },
    // First-run steps the app can be told to skip without a build
    // (ONBOARDING_FIRST_FAVORITE=false turns the "place you love most"
    // step off; Wes, 2026-10-31)
    onboarding: {
      firstFavorite: process.env.ONBOARDING_FIRST_FAVORITE !== 'false',
      // The friend's profile and its guide on the first launch after a
      // friend's card brought someone in through the App Clip (2026-12-03).
      // CLIP_FRIEND_WALK=false = the plain first run, no release.
      friendWalk: process.env.CLIP_FRIEND_WALK !== 'false',
      // A store owner's welcome and owner tour after a store setup code made
      // the store theirs (2026-12-12). STORE_OWNER_TOUR=false = the old
      // four bubbles on Manage Store, no release.
      ownerTour: process.env.STORE_OWNER_TOUR !== 'false',
      // A walk through a new connection's profile for both people, when the
      // request is accepted (2026-12-14). CONNECTION_WALK=false = the old
      // plain alert / network list, no release.
      connectionWalk: process.env.CONNECTION_WALK !== 'false'
    },
    // The Activity feed's look (Wes, 2026-11-16): hero cards and motion for
    // check-ins, places and photos. ACTIVITY_FEED_ALIVE=false puts every
    // phone back on the compact list at its next launch, no release.
    // groupPages (Wes, 2026-11-24): a few activities by one person are one
    // card you swipe through. ACTIVITY_FEED_GROUP_PAGES=false puts every
    // phone back on the small rows that open under a group, no release.
    // groupByPlace (Wes, 2026-12-16): different people's activity at one
    // place, close in time, is one card you swipe through.
    // ACTIVITY_FEED_GROUP_BY_PLACE=false puts every phone back on one card
    // per person, no release.
    // smartOrder (Wes, 2026-12-18, Brittany's feedback): a person's visits
    // to one place are one card that moves up with each visit, and the feed
    // is recent first with small nudges for new places, first visits and
    // photos. ACTIVITY_FEED_SMART_ORDER=false puts every phone back on one
    // row per visit in time order, no release. cardMenu: the "•••" on each
    // card (save, share, show fewer, mute, hide). ACTIVITY_FEED_CARD_MENU=false
    // hides it, no release.
    activityFeed: {
      alive: process.env.ACTIVITY_FEED_ALIVE !== 'false',
      groupPages: process.env.ACTIVITY_FEED_GROUP_PAGES !== 'false',
      groupByPlace: process.env.ACTIVITY_FEED_GROUP_BY_PLACE !== 'false',
      smartOrder: process.env.ACTIVITY_FEED_SMART_ORDER !== 'false',
      cardMenu: process.env.ACTIVITY_FEED_CARD_MENU !== 'false'
    },
    // The chat screen's look (Wes, 2026-11-23): color wash, grouped bubbles,
    // day dividers. CHAT_POLISHED=false puts every phone back on the classic
    // chat at its next launch, no release.
    // The place page's row of tiles under the photo (Wes, 2026-12-04):
    // Order, the line, rewards and Check in. PLACE_ACTION_BAR=false puts
    // every phone back on the old check-in strip at its next launch.
    placePage: {
      actionBar: process.env.PLACE_ACTION_BAR !== 'false',
      // The store card leads the page for the store's own team (Wes,
      // 2026-12-14). PLACE_OWNER_CARD_TOP=false = back under the map.
      ownerCardTop: process.env.PLACE_OWNER_CARD_TOP !== 'false',
      // A store's team gets "Your store" on Home (Wes, 2026-12-14).
      // HOME_STORE_CARD=false = gone from every phone, no release.
      homeStoreCard: process.env.HOME_STORE_CARD !== 'false',
      // Scanning a store they already saved opens a "Welcome back" card with
      // next steps (Wes, 2026-12-18). STORE_WELCOME_BACK_CARD=false = the
      // earlier plain alert on every phone, no release.
      welcomeBackCard: process.env.STORE_WELCOME_BACK_CARD !== 'false'
    },
    chat: {
      polished: process.env.CHAT_POLISHED !== 'false'
    },
    // Sharing a Moment (Wes, 2026-12-14): a labeled "Share a Moment" button on
    // the Moments tab, a Photo / Video screen with the social link as its own
    // smaller way in, and tagging friends up front on the place step.
    // MOMENT_SHARE_SIMPLE=false puts every phone back on the old four-card
    // screen and the camera icon at its next launch, no release.
    momentShare: {
      simple: process.env.MOMENT_SHARE_SIMPLE !== 'false'
    },
    // Reels for You (Wes, 2026-12-15: "make it easy to turn this off if the
    // feedback is poor"): the bar at the top of Activity that opens a stream
    // of YouTube Shorts and friends' Moments, near you first. REELS_FOR_YOU=false
    // removes the bar from every phone within the 30-minute config refresh,
    // no release; Activity is then exactly as before. (Release builds treat a
    // missing switch as off, so an older server never shows the bar.)
    reels: {
      forYou: process.env.REELS_FOR_YOU !== 'false',
      // One bar that swaps Activity and Reels, the same in both views (Wes,
      // 2026-12-17: "rather than have different looking nav bars"). Off
      // (REELS_SWITCHER=false) puts back the two bars at the next launch.
      switcher: process.env.REELS_SWITCHER !== 'false',
      // Reels shared from Instagram, TikTok and YouTube show in Reels for the
      // sharer's network, and the share sheet offers "Share to your Reels"
      // (Wes, 2026-12-19). SHARED_REELS=false hides both on every phone at
      // the next config refresh, and the server stops handing them out.
      shared: process.env.SHARED_REELS !== 'false'
    },
    // How earning FavCoins looks (Wes, 2026-12-08: the dancing leprechaun
    // read as tacky; coins should feel like real money). One gold coin drops
    // into a slot, for every amount. COIN_DEPOSIT_SLOT=false puts every phone
    // back on the piggy bank and the leprechaun at its next launch.
    coinDeposit: {
      slot: process.env.COIN_DEPOSIT_SLOT !== 'false'
    },
    // Every list screen's look (Wes, 2026-12-08: "all screen views are pretty
    // and rich"): the brand wash, a big header, rows as cards.
    // RICH_SCREENS=false puts every phone back on the plain lists at its next
    // launch, no release.
    screens: {
      rich: process.env.RICH_SCREENS !== 'false'
    },
    // The live-updates stream and the polling behind it (capacity audit,
    // 2026-12-09). REALTIME_STREAM=false: no phone opens a stream, polling
    // only, at its next launch. MESSAGE_POLL_SECONDS / _NO_STREAM: seconds
    // between unread-message checks with and without a healthy stream (the
    // app enforces floors of 15 and 5). Builds before these switches ignore
    // them: they always open the stream and check every 10 seconds.
    // Without a stream it is 20, not 10 (2026-12-16): when the server is full
    // most phones have no stream, and 10 doubled the load exactly then. A
    // message still arrives at once by push.
    realtime: {
      stream: process.env.REALTIME_STREAM !== 'false',
      messagePollSeconds: wholeSeconds(process.env.MESSAGE_POLL_SECONDS, 60),
      messagePollSecondsNoStream: wholeSeconds(process.env.MESSAGE_POLL_SECONDS_NO_STREAM, 20)
    },
    // "Did you know" lines the app shows while it waits (the circle
    // organizer's ~30 s run; Wes, 2026-11-04). Same list as the weekly email.
    tips: TIPS.map(({ emoji, text }) => ({ emoji, text }))
  };
}

module.exports = { buildClientConfig };
