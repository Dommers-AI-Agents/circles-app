// backend/routes/taskRoutes.js
const express = require('express');
const { verifyScheduler } = require('../middleware/verifyScheduler');
const postcardMail = require('../controllers/widgets/postcardMailController');
const fridgeMail = require('../controllers/widgets/fridgeMailController');
const care = require('../controllers/widgets/careCheckinController');
const quotes = require('../controllers/widgets/quotesController');
const dogPark = require('../controllers/widgets/dogParkController');
const tasks = require('../controllers/tasks/scheduledTasksController');
const orphanUploads = require('../controllers/tasks/orphanUploadsController');
const momentExpiryTask = require('../controllers/tasks/momentExpiryController');
const searchIndexTask = require('../controllers/tasks/searchIndexController');
const ordersSweepTask = require('../controllers/tasks/ordersSweepController');
const receiptExpiryTask = require('../controllers/tasks/receiptExpiryController');
const posTokenRefreshTask = require('../controllers/tasks/posTokenRefreshController');
const emailHealthTask = require('../controllers/tasks/emailHealthController');
const appClipSyncTask = require('../controllers/tasks/appClipSyncController');
const storeAboutTask = require('../controllers/tasks/storeAboutController');
const firstPlaceTask = require('../controllers/tasks/firstPlaceNudgeController');
const walletCertRenewTask = require('../controllers/tasks/walletCertRenewController');
const voucherExpiryTask = require('../controllers/tasks/voucherExpiryController');
const clipRemindersTask = require('../controllers/tasks/clipRemindersController');
const eventRemindersTask = require('../controllers/tasks/eventRemindersController');
const farmersMarketsTask = require('../controllers/tasks/farmersMarketsController');
const localCoverageTask = require('../controllers/tasks/localCoverageController');
const instagramTask = require('../controllers/tasks/instagramController');
const tapListsTask = require('../controllers/tasks/tapListsController');
const reelsTask = require('../controllers/tasks/reelsTasksController');
const healthSyncTask = require('../controllers/tasks/healthSyncController');
const activityCleanupTask = require('../controllers/tasks/activityCleanupController');

const securityWatchTask = require('../controllers/tasks/securityWatchController');

const router = express.Router();

// Authenticates every task endpoint below. See middleware/verifyScheduler.js —
// it accepts a Google-signed OIDC token from Cloud Scheduler, or the
// SCHEDULER_SECRET bearer token for manual runs, and nothing else.
//
// This replaced a check that trusted the `X-Cloudscheduler` header and the
// User-Agent string. Both are set by the caller, so anyone could trigger a
// push-notification blast to the whole user base with a single curl.
const verifyCloudScheduler = verifyScheduler;

// Printed postcards. The release job closes cancel windows: it submits each
// due order to the printer and only then captures the money, so a card that
// can't be printed costs the customer nothing. Every 10 minutes, because that
// interval is the slack on the advertised cancel window.
router.post('/postcard-orders-release', verifyCloudScheduler, postcardMail.releaseDue);
// Hourly cleanup: retry captures for cards already at the printer, unstick
// claims from a job that died mid-flight, expire holds nobody completed.
router.post('/postcard-orders-reconcile', verifyCloudScheduler, postcardMail.reconcile);
// Fridge Mail: daily at 15:00 UTC (before Lob's 10 AM Pacific cutoff); each
// plan actually sends only on its own weekday, once per rolling week.
router.post('/fridgemail-send', verifyCloudScheduler, fridgeMail.runWeekly);

// Care check-ins: send due questions, raise silence alerts (every 15 min)
router.post('/care-checkins', verifyCloudScheduler, care.runDue);

// Daily quote — hourly tick, each user delivered at the hour they chose in
// their own timezone. A per-day document id makes a retried run a no-op.
router.post('/daily-quotes', verifyCloudScheduler, quotes.runDue);
// Daily Dog (Can I Pet Dat Dog), every 15 minutes; each person on their own clock
router.post('/daily-dogs', verifyCloudScheduler, dogPark.runDailyDue);

// Notification and maintenance jobs. Handlers live in
// controllers/tasks/scheduledTasksController.js, one per line here.
router.post('/daily-summary', verifyCloudScheduler, tasks.dailySummary);
router.post('/morning-discovery', verifyCloudScheduler, tasks.morningDiscovery);
router.post('/lunch-discovery', verifyCloudScheduler, tasks.lunchDiscovery);
router.post('/weekend-recommendations', verifyCloudScheduler, tasks.weekendRecommendations);
router.post('/reengagement', verifyCloudScheduler, tasks.reengagement);
router.post('/tips', verifyCloudScheduler, tasks.tips);
router.post('/starter-pushes', verifyCloudScheduler, tasks.starterPushes);
router.post('/engagement-reminders', verifyCloudScheduler, tasks.engagementReminders);
router.post('/weekly-summary', verifyCloudScheduler, tasks.weeklySummary);
router.post('/monthly-summary', verifyCloudScheduler, tasks.monthlySummary);
router.post('/network-growth', verifyCloudScheduler, tasks.networkGrowth);
router.post('/build-suggestions', verifyCloudScheduler, tasks.buildSuggestions);
router.post('/follow-suggestions', verifyCloudScheduler, tasks.followSuggestions);
router.post('/map-digest', verifyCloudScheduler, tasks.mapDigest);
router.post('/opentable-directory-sync', verifyCloudScheduler, tasks.opentableDirectorySync);
router.post('/email-fallback-digests', verifyCloudScheduler, tasks.emailFallbackDigests);
router.post('/message-emails', verifyCloudScheduler, tasks.messageEmails);
router.post('/sweep-categories', verifyCloudScheduler, tasks.sweepCategories);
router.post('/top-contributors', verifyCloudScheduler, tasks.topContributors);
router.post('/special-event/:eventType', verifyCloudScheduler, tasks.specialEvent);
router.post('/send-venue-reports', verifyCloudScheduler, tasks.sendVenueReports);
router.post('/piggy-bank-clearing', verifyCloudScheduler, tasks.piggyBankClearing);
router.post('/piggy-bank-settlement', verifyCloudScheduler, tasks.piggyBankSettlement);
router.post('/piggy-bank-resolve-claim', verifyCloudScheduler, tasks.piggyBankResolveClaim);

// Hourly: moment uploads still unfinished 2 h after initiate are marked
// 'abandoned' and their Storage objects deleted (≤200 per run, resumable).
router.post('/orphan-uploads', verifyCloudScheduler, orphanUploads.sweep);
// Every 15 min: disappearing moments past their 24 hours are deleted for good
router.post('/moments-expire', verifyCloudScheduler, momentExpiryTask.sweep);
// Venues' search fields (name tokens, initials, nicknames, what-it-is): every 6 hours
router.post('/search-index-refresh', verifyCloudScheduler, searchIndexTask.refresh);
// Every 5 min: unanswered order-ahead orders expire, stale ready ones close
router.post('/orders-sweep', verifyCloudScheduler, ordersSweepTask.sweep);
router.post('/receipts-expire', verifyCloudScheduler, receiptExpiryTask.sweep);
router.post('/pos-token-refresh', verifyCloudScheduler, posTokenRefreshTask.refresh);
router.post('/email-health', verifyCloudScheduler, emailHealthTask.check);
router.post('/app-clip-sync', verifyCloudScheduler, appClipSyncTask.sync);
router.post('/store-about-import', verifyCloudScheduler, storeAboutTask.importAbouts);
router.post('/first-place-nudge', verifyCloudScheduler, firstPlaceTask.send);
// Monthly: renew the Apple Wallet pass certificate when ≤45 days are left
router.post('/wallet-cert-renew', verifyCloudScheduler, walletCertRenewTask.renew);
// Every 5 minutes: unclaimed reward tickets expire and refund their points
router.post('/reward-tickets-expire', verifyCloudScheduler, voucherExpiryTask.expire);
// Every 15 minutes: the App Clip's one reminder, two hours after a clip
// sign-in, to people who still haven't installed the app
router.post('/clip-reminders', verifyCloudScheduler, clipRemindersTask.send);
// Hourly: day-before reminders for events with a start time (email + push)
router.post('/event-reminders', verifyCloudScheduler, eventRemindersTask.send);
// Monthly: copy the USDA farmers market directory (Locals tab markets)
router.post('/farmers-markets-sync', verifyCloudScheduler, farmersMarketsTask.sync);
// Fridays 8:23 AM ET: venue tap lists (Brew Journal); unchanged pages write nothing
router.post('/tap-lists-sync', verifyCloudScheduler, tapListsTask.sync);
// Reels for You: nightly YouTube import, weekly 30-day recheck (2026-12-15)
router.post('/reels-ingest', verifyCloudScheduler, reelsTask.ingest);
router.post('/reels-recheck', verifyCloudScheduler, reelsTask.recheck);
// Hourly: Oura rings for How Are You (heads-ups at most once a day per check-in)
router.post('/health-sync', verifyCloudScheduler, healthSyncTask.sync);
// Daily: old "recent activity" entries off connection records (was a start-up scan in every instance)
router.post('/activity-cleanup', verifyCloudScheduler, activityCleanupTask.cleanup);
// Weekly: where people opened the Local tab with no library calendar
router.post('/local-coverage-report', verifyCloudScheduler, localCoverageTask.report);
// Daily noon ET: the next approved post on @favcircles (admin dashboard → Instagram)
router.post('/instagram-post', verifyCloudScheduler, instagramTask.post);
// Daily: Business stores' automatic nudges (win-back, birthday, almost there); ?dryRun=1 previews
router.post('/store-automations', verifyCloudScheduler, require('../controllers/tasks/storeAutomationsController').run);
// Daily 11:30 ET: Favvy, FavCircles' own account, saves one public Charlotte place; ?dryRun=1 previews
router.post('/favvy-daily', verifyCloudScheduler, require('../controllers/tasks/favvyController').daily);

// Health check endpoint for scheduled tasks
// Security watchdog: hourly burst check, daily account check + report (services/securityWatch)
router.post('/security-watch', verifyCloudScheduler, securityWatchTask.run);

router.get('/health', (req, res) => {
  res.json({
    success: true,
    message: 'Task routes are healthy',
    endpoints: [
      '/api/tasks/daily-summary',
      '/api/tasks/morning-discovery',
      '/api/tasks/lunch-discovery',
      '/api/tasks/weekend-recommendations',
      '/api/tasks/engagement-reminders',
      '/api/tasks/weekly-summary',
      '/api/tasks/monthly-summary',
      '/api/tasks/network-growth',
      '/api/tasks/top-contributors',
      '/api/tasks/build-suggestions',
      '/api/tasks/special-event/:eventType',
      '/api/tasks/piggy-bank-clearing',
      '/api/tasks/piggy-bank-settlement',
      '/api/tasks/orphan-uploads',
      '/api/tasks/email-health',
      '/api/tasks/app-clip-sync',
      '/api/tasks/wallet-cert-renew',
      '/api/tasks/reward-tickets-expire',
      '/api/tasks/instagram-post',
      '/api/tasks/favvy-daily'
    ]
  });
});

module.exports = router;