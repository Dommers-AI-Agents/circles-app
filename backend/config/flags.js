// backend/config/flags.js
//
// Every feature switch in one place, read from the environment at CALL time
// (tests and Cloud Run env updates flip them without a reload). Each keeps the
// exact rule it had where it used to be parsed inline — some are "on when
// '1'", some "on when 'true'", some "on unless '0'" — so nothing changes in
// production. New flags go here, never as a bare process.env read.
const on = (name, value = '1') => process.env[name] === value;

const flags = {
  /** Favvy, FavCircles' own account, saves one place a day (on unless explicitly '0'). */
  favvyDaily: () => process.env.FAVVY_DAILY_ENABLED !== '0',
  /** Widgets pay FavCoins (drinks, postcards, events, clubs, widget data). */
  widgetPiggy: () => on('WIDGET_PIGGY_ENABLED'),
  /** Printed postcards and Fridge Mail. */
  postcardMail: () => on('POSTCARD_MAIL_ENABLED'),
  /** Server-picked home prompt cards. */
  homePrompts: () => on('HOME_PROMPTS_ENABLED'),
  /** The postcard nudge (on unless explicitly '0'). */
  postcardNudge: () => process.env.POSTCARD_NUDGE_ENABLED !== '0',
  /** Proximity check-in banners (on unless explicitly '0'). */
  proximityBanners: () => process.env.PROXIMITY_BANNERS_ENABLED !== '0',
  /** FavCoin claims to the Cactus wallet. */
  piggyClaims: () => on('PIGGY_CLAIMS_ENABLED', 'true'),
  /** Weekly map digest email job. */
  weeklyMapDigest: () => on('WEEKLY_MAP_DIGEST_ENABLED', 'true'),
  /** Kill switch for mail people trigger toward other people (account mail still goes). */
  emailSendingDisabled: () => on('EMAIL_SENDING_DISABLED', 'true'),
  // A copy of the server that must never reach a real person (staging, load
  // tests). All unset in production: nothing changes there.
  /** No email leaves at all: every path, every kind. */
  outboundEmailDisabled: () => on('OUTBOUND_EMAIL_DISABLED'),
  /** No push of any kind (FCM, APNs, Wallet, browser), and no email in its place. */
  pushDisabled: () => on('PUSH_DISABLED'),
  /** No alerts or notices to the admin's address or account. */
  adminAlertsDisabled: () => on('ADMIN_ALERTS_DISABLED'),
  /** Refuse to start on the mock database instead of quietly using it. */
  requireRealDatabase: () => on('REQUIRE_REAL_DATABASE'),
  /** This copy says which project it is on /readiness, so a load generator can check its target. */
  loadTestTarget: () => on('LOAD_TEST_TARGET'),
  /** Edit Circle's suggested category (on unless explicitly '0'). */
  circleCategorySuggestions: () => process.env.CIRCLE_CATEGORY_SUGGESTIONS_ENABLED !== '0',
  /** Sending photos/videos in chat (on unless explicitly '0'): the kill switch. */
  chatMedia: () => process.env.CHAT_MEDIA_ENABLED !== '0',
  /** Reels for You's nightly YouTube import (on unless explicitly '0'; needs the key). */
  reelsIngest: () => process.env.REELS_INGEST_ENABLED !== '0' && Boolean(process.env.YOUTUBE_API_KEY),
  /** Claude tags new reel clips at import (on unless '0'; needs the key). */
  reelsTagging: () => process.env.REELS_LLM_ENABLED !== '0' && Boolean(process.env.ANTHROPIC_API_KEY),
  /** Paid LLM tiers need the flag AND a key. */
  categoryLlm: () => on('CATEGORY_LLM_ENABLED', 'true') && Boolean(process.env.ANTHROPIC_API_KEY),
  circleAdvisor: () => on('CIRCLE_ADVISOR_ENABLED', 'true') && Boolean(process.env.ANTHROPIC_API_KEY)
};

module.exports = flags;
