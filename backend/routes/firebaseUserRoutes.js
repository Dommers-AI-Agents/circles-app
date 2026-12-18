// backend/routes/firebaseUserRoutes.js
const express = require('express');
const {
  getUser,
  updateUser,
  searchUsers,
  reorderCircles,
  getUserPublicCircles,
  getDailySummary
} = require('../controllers/users/userController');
const {
  getFriends,
  sendFriendRequest,
  getFriendRequests,
  respondToFriendRequest,
  removeFriend
} = require('../controllers/users/friendRequestController');
const {
  followUser,
  unfollowUser,
  getUserFollowers,
  getUserFollowing,
  recalculateFollowerCounts,
  setProfilePrivacy,
  getFollowRequests,
  acceptFollowRequest,
  declineFollowRequest
} = require('../controllers/users/followController');
const {
  registerDeviceToken,
  removeDeviceToken,
  updateNotificationPreferences,
  updatePushStatus
} = require('../controllers/users/deviceTokenController');
const {
  addPinnedPlace,
  removePinnedPlace,
  getPinnedPlaces,
  reorderPinnedPlaces
} = require('../controllers/users/pinnedPlacesController');
const {
  getMyInnerCircle,
  replaceMyInnerCircle,
  addMyInnerCircleMember,
  removeMyInnerCircleMember,
  getMyInnerCircleLists,
  createMyInnerCircleList,
  updateMyInnerCircleList,
  deleteMyInnerCircleList
} = require('../controllers/users/innerCircleController');
const {
  getTutorialStatus,
  completeTutorial,
  recordAppOpen,
  retryOnboarding
} = require('../controllers/users/onboardingController');
const {
  findDuplicateAccounts,
  checkDuplicateConnections,
  mergeUserAccounts,
  deleteMyAccount
} = require('../controllers/users/accountAdminController');
const { changePassword } = require('../controllers/firebaseAuthController');
const { protect } = require('../middleware/firebaseAuth');
// Profile names are checked on every update, not just at signup (security audit 2026-10-01)
const { validateProfileUpdate } = require('../middleware/validation');

const router = express.Router();

// Apply auth middleware to all routes
router.use(protect);

// The profile's Activity tab (owner only): own history + the month's summary.
// Before any '/:id' route so "me" is never read as a user id.
const ownActivityController = require('../controllers/users/ownActivityController');
router.get('/me/activity', ownActivityController.list);
router.get('/me/activity/summary', ownActivityController.summary);
router.get('/me/activity/history', ownActivityController.history);
// Your month of adding places (the top-contributor / milestone push's screen)
router.get('/me/contributions', require('../controllers/users/contributionsController').mine);
// Birthday, month and day: stores where they earn can send a treat (2026-11-09)
const birthday = require('../controllers/users/birthdayController');
router.get('/me/birthday', birthday.get);
router.put('/me/birthday', birthday.set);

// User routes
router.route('/search')
  .get(searchUsers);

router.route('/me')
  .get(getUser)
  .put(validateProfileUpdate, updateUser)
  // Settings → Delete account (App Store 5.1.1(v)); the app always called
  // this but the route was missing
  .delete(deleteMyAccount);

// Private profile + follow requests (2026-11-02)
router.route('/me/profile-privacy')
  .put(setProfilePrivacy);
router.route('/me/follow-requests')
  .get(getFollowRequests);
router.route('/me/follow-requests/:requesterId/accept')
  .post(acceptFollowRequest);
router.route('/me/follow-requests/:requesterId/decline')
  .post(declineFollowRequest);

router.route('/me/friends')
  .get(getFriends);

router.route('/me/friend-requests')
  .get(getFriendRequests);

router.route('/me/daily-summary')
  .get(getDailySummary);

router.route('/me/circles/reorder')
  .put(reorderCircles);

// Super-user only (security audit 2026-12-18): it reads the whole users
// collection on every call, and no app has ever called it
router.route('/me/duplicate-connections')
  .get(require('../middleware/requireSuperUser'), checkDuplicateConnections);

router.route('/find-duplicates')
  .post(findDuplicateAccounts);

router.route('/device-token')
  .post(registerDeviceToken)
  .delete(removeDeviceToken);

router.route('/push-status')
  .put(updatePushStatus);

router.route('/notification-preferences')
  .put(updateNotificationPreferences);

// The email switches (services/emailPreferences): the same opt-outs the
// unsubscribe link in each email flips, changeable while signed in
router.route('/me/email-preferences')
  .get(async (req, res) => {
    try {
      res.json({ success: true, data: { switches: await require('../services/emailPreferences').read(req.user.uid) } });
    } catch (error) {
      require('../utils/serviceError').sendServiceError(res, error, { log: 'Email preferences read failed', fallbackMessage: "Couldn't load your email settings." });
    }
  })
  .put(async (req, res) => {
    try {
      res.json({ success: true, data: { switches: await require('../services/emailPreferences').update(req.user.uid, req.body) } });
    } catch (error) {
      require('../utils/serviceError').sendServiceError(res, error, { log: 'Email preferences save failed', fallbackMessage: "Couldn't save that. Please try again." });
    }
  });

router.route('/change-password')
  .post(changePassword);

router.route('/friend-request')
  .post(sendFriendRequest);

router.route('/friend-request/:id/accept')
  .post(respondToFriendRequest);

router.route('/friend-request/:id/reject')
  .post(respondToFriendRequest);

router.route('/friend/:id')
  .delete(removeFriend);

router.route('/:id/circles')
  .get(getUserPublicCircles);

router.route('/me')
  .put(validateProfileUpdate, updateUser);

router.route('/:id')
  .get(getUser);

// Follow/unfollow routes
router.route('/:id/follow')
  .post(followUser);

router.route('/:id/unfollow')
  .post(unfollowUser);

// Get followers/following (owner only)
router.route('/:id/followers')
  .get(getUserFollowers);

router.route('/:id/following')
  .get(getUserFollowing);

// Pinned places routes
router.route('/me/pinned-places')
  .get(getPinnedPlaces)
  .post(addPinnedPlace);

router.route('/me/pinned-places/reorder')
  .put(reorderPinnedPlaces);

router.route('/me/pinned-places/:placeId')
  .delete(removePinnedPlace);

// "Who can see my activity": the account-level audience × category grid.
const { getMyActivityPrivacy, replaceMyActivityPrivacy } = require('../controllers/users/activityPrivacyController');
router.route('/me/activity-privacy')
  .get(getMyActivityPrivacy)
  .put(replaceMyActivityPrivacy);

// Inner Circle: the reusable list behind the innerCircle privacy tier.
// Sits above the /:id routes for the same reason pinned-places does.
router.route('/me/inner-circle')
  .get(getMyInnerCircle)
  .put(replaceMyInnerCircle);

// Named lists. Above /:userId so "lists" is never read as a user id.
router.route('/me/inner-circle/lists')
  .get(getMyInnerCircleLists)
  .post(createMyInnerCircleList);

router.route('/me/inner-circle/lists/:listId')
  .put(updateMyInnerCircleList)
  .delete(deleteMyInnerCircleList);

router.route('/me/inner-circle/:userId')
  .post(addMyInnerCircleMember)
  .delete(removeMyInnerCircleMember);

// Tutorial routes
router.route('/me/tutorial-status')
  .get(getTutorialStatus);

router.route('/me/complete-tutorial')
  .post(completeTutorial);

// Onboarding retry route
router.route('/me/complete-onboarding')
  .post(retryOnboarding);

// The circle saved into last (Add Place's default, 2026-12-11)
router.get('/me/last-save-circle', require('../controllers/users/lastSaveCircleController').get);

// App-open tracking (launch / return to foreground)
router.route('/me/app-open')
  .post(recordAppOpen);

// Recalculate follower counts
router.route('/:id/recalculate-counts')
  .post(recalculateFollowerCounts);

// Merge user accounts (admin or user who owns one of the accounts)
router.route('/merge-accounts')
  .post(mergeUserAccounts);

// Import getUserCircles from circleSharingController
const { getUserCircles } = require('../controllers/circleSharingController');

// Import getUserUploads from globalPlaceController
const { getUserUploads } = require('../controllers/globalPlaceController');

router.route('/:userId/circles')
  .get(getUserCircles);

router.route('/:userId/uploads')
  .get(getUserUploads);

module.exports = router;