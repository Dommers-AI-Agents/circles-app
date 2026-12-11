// backend/routes/widgetRoutes.js
// Home Widgets tab: generic per-widget JSON documents (optimistic
// versioning) plus the digital-postcard send. Schemas live in the iOS
// FavWidgets package; the backend never interprets a payload.

const express = require('express');
const { protect } = require('../middleware/firebaseAuth');
const requireSuperUser = require('../middleware/requireSuperUser');
const { perUserLimit } = require('../middleware/security');
const { messageLimiter } = require('../middleware/security');
const widgetData = require('../controllers/widgets/widgetDataController');
const postcard = require('../controllers/widgets/postcardController');
const drink = require('../controllers/widgets/drinkController');
const motivation = require('../controllers/widgets/motivationController');
const events = require('../controllers/widgets/eventController');
const clubs = require('../controllers/widgets/clubController');
const dogs = require('../controllers/widgets/dogParkController');
const runShare = require('../controllers/widgets/runShareController');
const { sendConnectionRequest } = require('../controllers/connectionController');
const nextBarRounds = require('../controllers/widgets/nextBarRoundController');
const postcardMail = require('../controllers/widgets/postcardMailController');
const fridgeMail = require('../controllers/widgets/fridgeMailController');
const care = require('../controllers/widgets/careCheckinController');
const quotes = require('../controllers/widgets/quotesController');
const workoutFeed = require('../controllers/widgets/workoutFeedController');
const medScan = require('../controllers/widgets/medScanController');
const widgetSuggestions = require('../controllers/widgets/widgetSuggestionController');
const storeWidgets = require('../controllers/widgets/storeWidgetController');
const garage = require('../controllers/widgets/riderGarageController');
const brews = require('../controllers/widgets/brewsController');
const health = require('../controllers/widgets/healthController');
const appAttestMonitor = require('../middleware/appAttestMonitor');
const { getMyInnerCircleLists } = require('../controllers/users/innerCircleController');

const router = express.Router();
router.use(protect);

router.get('/data', widgetData.listData);
router.get('/data/:widgetId', widgetData.getData);
router.put('/data/:widgetId', widgetData.putData);
router.delete('/data/:widgetId', widgetData.deleteData);

// Store widgets (2026-11-30): a store's own widget (stores/<widgetId>, ids
// "store-<slug>"). Static paths before /:widgetId. Redeem moves points, so it
// carries the App Attest monitor and a per-user limit like /rewards/redeem-code.
router.get('/stores/mine', storeWidgets.listMine);
router.get('/stores/:widgetId', storeWidgets.get);
router.post('/stores/:widgetId/add', perUserLimit({ bucket: 'store-widget-add', windowMs: 3600000, max: 60 }), storeWidgets.add);
router.delete('/stores/:widgetId', storeWidgets.remove);
router.post('/stores/:widgetId/redeem', perUserLimit({ bucket: 'store-widget-redeem', windowMs: 3600000, max: 30 }), appAttestMonitor, storeWidgets.redeem);
router.post('/stores/:widgetId/follow', perUserLimit({ bucket: 'store-widget-follow', windowMs: 3600000, max: 60 }), storeWidgets.follow);
// Rider garage + a store's Rider Builds wall (2026-12-01): the garage is the
// rider's own (vehicles, build log, rides); the wall shows what they share.
router.get('/stores/:widgetId/builds', garage.wall);
router.post('/stores/:widgetId/builds/block/:userId', garage.block);
router.get('/stores/:widgetId/builds/:vehicleId', garage.build);
router.post('/stores/:widgetId/builds/:vehicleId/hide', garage.hide);
router.post('/stores/:widgetId/builds/:vehicleId/report', perUserLimit({ bucket: 'rider-build-report', windowMs: 86400000, max: 50 }), garage.report);
router.get('/garage', garage.garage);
router.post('/garage/vehicles', perUserLimit({ bucket: 'garage-vehicle', windowMs: 86400000, max: 30 }), garage.addVehicle);
router.put('/garage/vehicles/:vehicleId', garage.updateVehicle);
router.delete('/garage/vehicles/:vehicleId', garage.deleteVehicle);
router.put('/garage/vehicles/:vehicleId/share', garage.share);
router.post('/garage/vehicles/:vehicleId/mods', perUserLimit({ bucket: 'garage-mod', windowMs: 3600000, max: 120 }), garage.addMod);
router.put('/garage/vehicles/:vehicleId/mods/:modId', garage.updateMod);
router.delete('/garage/vehicles/:vehicleId/mods/:modId', garage.deleteMod);
router.post('/garage/rides', perUserLimit({ bucket: 'garage-ride', windowMs: 3600000, max: 120 }), garage.addRide);
router.put('/garage/rides/:rideId', garage.updateRide);
router.delete('/garage/rides/:rideId', garage.deleteRide);

// "Suggest a widget" (the Manage sheet, 2026-11-28): stored and sent to the admin
router.post('/suggestions', perUserLimit({ bucket: 'widget-suggestion', windowMs: 86400000, max: 20 }), widgetSuggestions.submit);

// A postcard is a chat message, so it shares the messaging rate limit
router.post('/postcard/send', messageLimiter, postcard.sendPostcard);
router.post('/postcard/share', messageLimiter, postcard.createShareLink);
// A received card opened in the app (the printed QR / the page's Open button)
router.get('/postcard/share/:token', postcard.getShare);
router.post('/postcard/email', messageLimiter, postcard.emailPostcard);

// Make Me a Drink: a recipe card to a connection's chat (a message, so the
// messaging rate limit). Never posted to any feed.
router.post('/drink/send', messageLimiter, drink.sendDrink);

// Motivation: one of Coach Mane's lines to a connection's chat (a message,
// so the messaging rate limit). Never posted to any feed.
router.post('/motivation/send', messageLimiter, motivation.sendMotivation);

// Events (Party Bus): members-only photos and places; join by link token.
// Static paths before /:id.
router.get('/events', events.listEvents);
router.post('/events', perUserLimit({ bucket: 'event-create', windowMs: 86400000, max: 20 }), events.createEvent);
router.get('/events/invite/:token', events.previewInvite);
router.post('/events/join', perUserLimit({ bucket: 'event-join', windowMs: 3600000, max: 30 }), events.join);
router.post('/events/decline', perUserLimit({ bucket: 'event-join', windowMs: 3600000, max: 30 }), events.decline);
router.get('/events/:id', events.getEvent);
router.put('/events/:id', events.update); // the widget API channel has no PATCH
router.delete('/events/:id', events.end);
router.post('/events/:id/invite', messageLimiter, events.invite);
router.post('/events/:id/link/reset', events.resetLink);
router.post('/events/:id/leave', events.leave);
// Email invites + RSVPs (the service also caps emails per coordinator per day)
router.get('/events/:id/guests', events.listGuests);
router.post('/events/:id/guests', perUserLimit({ bucket: 'event-guest-invite', windowMs: 3600000, max: 20 }), events.inviteByEmail);
router.post('/events/:id/guests/message', perUserLimit({ bucket: 'event-guest-message', windowMs: 3600000, max: 10 }), events.messageGuests);
router.post('/events/:id/guests/:guestId/resend', perUserLimit({ bucket: 'event-guest-resend', windowMs: 3600000, max: 30 }), events.resendInvite);
router.delete('/events/:id/guests/:guestId', events.removeGuest);
router.post('/events/:id/rsvp', perUserLimit({ bucket: 'event-rsvp', windowMs: 3600000, max: 60 }), events.rsvp);
router.post('/events/:id/archive', events.archive);
router.post('/events/:id/unarchive', events.unarchive);
router.delete('/events/:id/members/:memberId', events.removeMember);
router.post('/events/:id/photos', perUserLimit({ bucket: 'event-photos', windowMs: 3600000, max: 300 }), events.addPhotos);
router.delete('/events/:id/photos/:photoId', events.deletePhoto);
router.post('/events/:id/videos', perUserLimit({ bucket: 'event-videos', windowMs: 3600000, max: 40 }), events.startVideo);
router.post('/events/:id/videos/:videoId/finish', perUserLimit({ bucket: 'event-videos-finish', windowMs: 3600000, max: 80 }), events.finishVideo);
router.post('/events/:id/photos/:photoId/like', events.likePhoto);
router.post('/events/:id/places', events.tagPlace);
router.post('/events/:id/places/:placeId/save', events.savePlace);
// Doing things together (2026-10-06): wall, songs, challenges, roll call, recap
router.get('/events/:id/wall', events.listWall);
router.post('/events/:id/wall', perUserLimit({ bucket: 'event-wall', windowMs: 3600000, max: 120 }), events.postToWall);
router.delete('/events/:id/wall/:postId', events.deleteWallPost);
router.post('/events/:id/wall/:postId/react', events.reactToWallPost);
router.get('/events/:id/songs', events.listSongs);
router.post('/events/:id/songs', perUserLimit({ bucket: 'event-songs', windowMs: 3600000, max: 60 }), events.requestSong);
router.post('/events/:id/songs/:songId/vote', events.voteSong);
router.post('/events/:id/songs/:songId/played', events.markSongPlayed);
router.delete('/events/:id/songs/:songId', events.deleteSong);
router.post('/events/:id/challenges', events.addChallenges);
router.delete('/events/:id/challenges/:challengeId', events.removeChallenge);
router.post('/events/:id/rollcall', events.startRollCall);
router.post('/events/:id/rollcall/here', events.answerRollCall);
router.post('/events/:id/rollcall/ping', perUserLimit({ bucket: 'event-ping', windowMs: 3600000, max: 30 }), events.pingRollCall);
router.delete('/events/:id/rollcall', events.closeRollCall);
router.get('/events/:id/recap', events.recap);

// Clubs (run clubs, book clubs…, 2026-10-21): members, weekly meetups with
// RSVPs, one-off events, the organizers' bulletin and the members' board.
// Static paths before /:id.
router.get('/clubs', clubs.list);
router.post('/clubs', perUserLimit({ bucket: 'club-create', windowMs: 86400000, max: 10 }), clubs.create);
router.get('/clubs/invite/:token', clubs.previewInvite);
router.post('/clubs/join', perUserLimit({ bucket: 'club-join', windowMs: 3600000, max: 30 }), clubs.join);
router.get('/clubs/:id', clubs.get);
router.put('/clubs/:id', clubs.update);
router.delete('/clubs/:id', clubs.end);
router.post('/clubs/:id/leave', clubs.leave);
router.post('/clubs/:id/mute', clubs.mute);
router.delete('/clubs/:id/members/:memberId', clubs.removeMember);
router.post('/clubs/:id/members/:memberId/role', clubs.setRole);
router.post('/clubs/:id/link/reset', clubs.resetLink);
router.post('/clubs/:id/invite', messageLimiter, clubs.invite);
router.post('/clubs/:id/schedule', clubs.addMeetup);
router.put('/clubs/:id/schedule/:meetupId', clubs.updateMeetup);
router.delete('/clubs/:id/schedule/:meetupId', clubs.deleteMeetup);
router.post('/clubs/:id/events', perUserLimit({ bucket: 'club-event', windowMs: 86400000, max: 30 }), clubs.addEvent);
router.delete('/clubs/:id/events/:eventId', clubs.deleteEvent);
router.post('/clubs/:id/rsvp', perUserLimit({ bucket: 'club-rsvp', windowMs: 3600000, max: 300 }), clubs.rsvp);
router.get('/clubs/:id/posts', clubs.listPosts);
router.post('/clubs/:id/posts', perUserLimit({ bucket: 'club-post', windowMs: 3600000, max: 60 }), clubs.createPost);
router.delete('/clubs/:id/posts/:postId', clubs.deletePost);
router.post('/clubs/:id/posts/:postId/react', clubs.react);
router.get('/clubs/:id/posts/:postId/replies', clubs.listReplies);
router.post('/clubs/:id/posts/:postId/replies', perUserLimit({ bucket: 'club-reply', windowMs: 3600000, max: 120 }), clubs.addReply);
router.delete('/clubs/:id/posts/:postId/replies/:replyId', clubs.deleteReply);

// Can I Pet Dat Dog (2026-10-22): the Dog Park (posts, pets, comments),
// Daily Dog, public dog cards, favorite dog places. (Vet paperwork stays on
// the phone as photos/PDFs; no paid reading — Wes, 2026-10-23.)
// Static paths before /:id.
router.get('/dogs/me', dogs.me);
router.post('/dogs/join', dogs.join);
router.post('/dogs/leave', dogs.leave);
router.post('/dogs/profiles', perUserLimit({ bucket: 'dog-profile', windowMs: 86400000, max: 30 }), dogs.createDog);
router.get('/dogs/profiles/:dogId', dogs.getDog);
router.put('/dogs/profiles/:dogId', dogs.updateDog);
router.delete('/dogs/profiles/:dogId', dogs.deleteDog);
router.get('/dogs/feed', dogs.feed);
router.post('/dogs/posts', perUserLimit({ bucket: 'dog-post', windowMs: 3600000, max: 30 }), dogs.createPost);
router.get('/dogs/posts/:postId', dogs.getPost);
router.delete('/dogs/posts/:postId', dogs.deletePost);
router.post('/dogs/videos', perUserLimit({ bucket: 'dog-video', windowMs: 3600000, max: 20 }), dogs.startVideo);
router.post('/dogs/videos/:videoId/finish', perUserLimit({ bucket: 'dog-video-finish', windowMs: 3600000, max: 40 }), dogs.finishVideo);
router.post('/dogs/posts/:postId/pet', perUserLimit({ bucket: 'dog-pet', windowMs: 3600000, max: 600 }), dogs.pet);
router.get('/dogs/posts/:postId/comments', dogs.listComments);
router.post('/dogs/posts/:postId/comments', perUserLimit({ bucket: 'dog-comment', windowMs: 3600000, max: 120 }), dogs.addComment);
router.delete('/dogs/posts/:postId/comments/:commentId', dogs.deleteComment);
router.post('/dogs/posts/:postId/report', perUserLimit({ bucket: 'dog-report', windowMs: 86400000, max: 50 }), dogs.report);
router.post('/dogs/block/:userId', dogs.block);
router.get('/dogs/daily', dogs.listDaily);
router.get('/dogs/daily/:dailyId', dogs.getDaily);
router.put('/dogs/settings', dogs.updateSettings);
router.post('/dogs/places/save', perUserLimit({ bucket: 'dog-place-save', windowMs: 3600000, max: 60 }), dogs.savePlace);

// FavRun, shared (2026-10-06): watch a run live, cheers, post to activity.
// Static paths before /:id.
router.get('/run/watching', runShare.watching);
router.post('/run/live', perUserLimit({ bucket: 'run-live', windowMs: 86400000, max: 30 }), runShare.startLive);
router.post('/run/join', perUserLimit({ bucket: 'run-join', windowMs: 3600000, max: 60 }), runShare.join);
router.post('/run/post', perUserLimit({ bucket: 'run-post', windowMs: 86400000, max: 30 }), runShare.post);
router.post('/run/coach-voice', perUserLimit({ bucket: 'run-coach-voice', windowMs: 86400000, max: 200 }), runShare.coachVoice);
router.get('/run/:id', runShare.getRun);
router.post('/run/:id/invite', messageLimiter, runShare.invite);
router.post('/run/:id/watch', runShare.watch);
router.post('/run/:id/progress', perUserLimit({ bucket: 'run-progress', windowMs: 3600000, max: 1200 }), runShare.progress);
router.post('/run/:id/finish', runShare.finish);
router.delete('/run/:id', runShare.cancel);
router.post('/run/:id/cheer', perUserLimit({ bucket: 'run-cheer', windowMs: 3600000, max: 120 }), runShare.cheer);
router.post('/events/:id/live-activity', events.registerLiveActivity);
router.delete('/events/:id/live-activity', events.unregisterLiveActivity);
// "Connect with everyone" on the event's member list: the regular connection
// request, reachable through the widget API channel (widgets/ paths only)
router.post('/connect', messageLimiter, sendConnectionRequest);

// Printed-and-mailed postcards. Print art bypasses /api/upload/image, which
// caps at 1MB and would downsize below print resolution.
router.post('/postcard/mail/upload', messageLimiter, postcardMail.uploadPrintImage);
router.get('/postcard/mail/config', postcardMail.getConfig);
// Specials ("$1.99 today only"): super-users set them from the app
router.get('/postcard/mail/specials', requireSuperUser, postcardMail.listSpecials);
router.post('/postcard/mail/specials', requireSuperUser, postcardMail.addSpecial);
router.delete('/postcard/mail/specials/:id', requireSuperUser, postcardMail.endSpecial);
router.post('/postcard/mail/quote', messageLimiter, perUserLimit({ bucket: 'postcard-quote', windowMs: 3600000, max: 60 }), postcardMail.quote);
router.post('/postcard/mail/orders', messageLimiter, perUserLimit({ bucket: 'postcard-order', windowMs: 86400000, max: 30 }), postcardMail.createOrder);
router.get('/postcard/mail/orders', postcardMail.listOrders);
router.get('/postcard/mail/orders/:id', postcardMail.getOrder);
router.post('/postcard/mail/orders/:id/confirm', postcardMail.confirmOrder);
router.post('/postcard/mail/orders/:id/cancel', postcardMail.cancelOrder);

// NOTE: the Stripe and Lob webhooks are NOT here. They arrive without a JWT
// and verify an HMAC over the raw body, so they are mounted in server.js
// above the global express.json() parser.

// Fridge Mail: weekly printed cards to grandparents. Server-owned state; the
// print image is uploaded through /postcard/mail/upload like any postcard.
router.get('/fridgemail/plan', fridgeMail.getPlan);
router.put('/fridgemail/plan', fridgeMail.updatePlan);
router.post('/fridgemail/recipients', messageLimiter, fridgeMail.addRecipient);
router.put('/fridgemail/recipients/:id', messageLimiter, fridgeMail.updateRecipient);
router.delete('/fridgemail/recipients/:id', fridgeMail.removeRecipient);
router.post('/fridgemail/queue', messageLimiter, fridgeMail.enqueue);
router.delete('/fridgemail/queue/:id', fridgeMail.removeQueued);
router.put('/fridgemail/queue/order', fridgeMail.reorderQueue);
router.get('/fridgemail/packs', fridgeMail.listPacks);
router.post('/fridgemail/packs/orders', messageLimiter, fridgeMail.createPackOrder);
router.post('/fridgemail/packs/orders/:id/confirm', fridgeMail.confirmPackOrder);
router.post('/fridgemail/subscription/setup', messageLimiter, fridgeMail.setupSubscription);
router.post('/fridgemail/subscription/start', messageLimiter, fridgeMail.startSubscription);
router.post('/fridgemail/subscription/cancel', fridgeMail.cancelSubscription);
router.post('/fridgemail/subscription/resume', fridgeMail.resumeSubscription);
router.get('/fridgemail/cards', fridgeMail.listCards);

// "How Are You?" check-ins: a child sets up questions, the parent answers
// from the Lock Screen, silence gets reported.
// Daily quote: the topics, the hour, and whether it also goes to email.
router.get('/quotes/settings', quotes.getSettings);
router.get('/quotes/feed', quotes.getFeed);
router.put('/quotes/settings', quotes.updateSettings);

// Health for How Are You: the parent's Oura ring + Apple Health, shared with their team by their choice
router.get('/health/status', health.status);
router.get('/health/mine', health.mineWithNotes);
router.put('/health/prefs', health.setPrefs);
router.post('/health/oura/connect', messageLimiter, health.connectOura);
router.delete('/health/oura', health.disconnectOura);
router.post('/health/oura/sync', perUserLimit({ bucket: 'oura-sync', windowMs: 600000, max: 6 }), health.syncOura);
router.post('/health/apple', perUserLimit({ bucket: 'apple-health', windowMs: 600000, max: 12 }), health.uploadAppleHealth);
router.put('/care/plans/:id/health-sharing', health.setSharing);
router.get('/care/plans/:id/health', health.planDashboard);
router.get('/care/plans', care.listPlans);
router.post('/care/plans', messageLimiter, care.createPlan);
router.put('/care/plans/:id', care.updatePlan);
router.delete('/care/plans/:id', care.endPlan);
router.post('/care/plans/:id/respond', care.respond);
router.post('/care/plans/:id/invite', messageLimiter, care.resendInvite);
// Watchers: the rest of the family. A sibling's own request is accepted by
// the parent; an owner's invitation is accepted by the person invited, and
// the parent is told who joined and can remove anyone.
router.post('/care/plans/:id/watchers', messageLimiter, care.requestWatcher);
router.post('/care/join', messageLimiter, care.joinForParent);
router.post('/care/plans/:id/watchers/:watcherId/respond', care.respondToWatcher);
router.post('/care/plans/:id/watchers/:watcherId/invite', messageLimiter, care.resendWatcherInvite);
router.delete('/care/plans/:id/watchers/:watcherId', care.removeWatcher);
router.get('/care/asks', care.listAsks);
router.post('/care/asks/:id/answer', care.answer);
router.post('/care/live-activity', care.registerLiveStartToken);
router.post('/care/asks/:id/live-activity', care.registerAskLiveToken);
// Family support on an answer: reactions, and responses to a heads-up
router.post('/care/asks/:id/react', care.react);
router.post('/care/asks/:id/respond', care.respondToAlert);
router.get('/care/asks/:id', care.askDetail);
router.post('/care/asks/:id/comment', messageLimiter, care.comment);
router.put('/care/plans/:id/reaction-pushes', care.setReactionPushes);

// Workouts shared with the Inner Circle (feed = grantors ∩ connections)
// Brew Journal (beer): the catalog and venue tap lists. Never posts to home Activity.
router.get('/brews/venues', brews.venues);
router.get('/brews/venues/:placeId/taps', brews.taps);
router.get('/brews/beers/search', brews.search);
router.get('/brews/beers/:beerId', brews.beer);
router.get('/brews/beers/:beerId/ratings', brews.beerRatings);
router.get('/brews/upc/:upc', brews.upc);
router.post('/brews/beers/resolve', messageLimiter, brews.resolve);
router.post('/brews/scan', perUserLimit({ bucket: 'beer-scan', windowMs: 60 * 60 * 1000, max: 20 }), brews.scan);
router.get('/brews/feed', brews.feed);
router.put('/brews/ratings/:entryId', messageLimiter, brews.saveRating);
router.delete('/brews/ratings/:entryId', brews.deleteRating);
router.get('/brews/rating/:ratingId', brews.rating);
router.post('/brews/rating/:ratingId/cheer', brews.cheer);
router.delete('/brews/rating/:ratingId/cheer', brews.cheer);
router.get('/brews/rating/:ratingId/comments', brews.comments);
router.post('/brews/rating/:ratingId/comments', messageLimiter, brews.addComment);
router.delete('/brews/comments/:commentId', brews.deleteComment);
router.post('/brews/report', messageLimiter, brews.report);

router.post('/workouts/share', messageLimiter, workoutFeed.share);
router.post('/workouts/link', messageLimiter, workoutFeed.link);
router.get('/workouts/feed', workoutFeed.feed);
router.get('/workouts/posts/:postId', workoutFeed.post);
// Workout history the author lets their Inner Circle browse
router.put('/workouts/history', messageLimiter, workoutFeed.syncHistory);
router.get('/workouts/history/:userId', workoutFeed.history);
// The widget may only call widgets/ paths; this is the Inner Circle lists
// read the share picker needs (same handler as /users/me/inner-circle/lists)
router.get('/workouts/lists', getMyInnerCircleLists);

// NextBar voting rounds: shared docs (host + tagged connections vote)
router.post('/nextbar/rounds', nextBarRounds.createRound);
router.get('/nextbar/rounds', nextBarRounds.listRounds);
router.get('/nextbar/rounds/:id', nextBarRounds.getRound);
router.post('/nextbar/rounds/:id/vote', nextBarRounds.vote);
router.post('/nextbar/rounds/:id/close', nextBarRounds.closeRound);

// Medications: label photos → draft reminders (paid read; dailyBudget aiScan,
// 12 MB body parser in server.js). Nothing saved, photos not kept.
router.post('/meds/scan', perUserLimit({ bucket: 'med-scan', windowMs: 3600000, max: 20 }), medScan.scan);

module.exports = router;
