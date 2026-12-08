// backend/controllers/placeFollowController.js
// Follow-a-place HTTP layer. The rules (followers[] on the canonical
// globalPlaces record, the "Places I Follow" circle copy) live in
// services/placeFollowService.js, shared with the store widget's Follow.
const { getFirestore } = require('../config/firebase');
const { COLLECTIONS } = require('../models/FirestoreModels');
const { setAlerts, PlaceAlertError } = require('../services/placeAlerts');
const { showsInPeopleList } = require('../services/hiddenAccounts');
const {
  findOrCreateFollowCircle,
  resolveFollowTarget,
  followPlace,
  unfollowPlace
} = require('../services/placeFollowService');

const db = getFirestore();

// @desc    Follow a place
// @route   POST /api/places/:id/follow
// @access  Private
exports.followPlace = async (req, res, next) => {
  try {
    const userId = req.user.uid;
    const globalPlaceRef = await resolveFollowTarget(req.params.id);
    if (!globalPlaceRef) {
      return res.status(404).json({ success: false, message: 'Place not found' });
    }

    const { followers, circle } = await followPlace(userId, globalPlaceRef);

    res.status(200).json({
      success: true,
      following: true,
      followersCount: followers.length,
      globalPlaceId: globalPlaceRef.id,
      circleId: circle.id
    });
  } catch (error) {
    if (error.statusCode === 404) {
      return res.status(404).json({ success: false, message: error.message });
    }
    console.error('Error following place:', error);
    next(error);
  }
};

// @desc    Unfollow a place
// @route   DELETE /api/places/:id/follow
// @access  Private
exports.unfollowPlace = async (req, res, next) => {
  try {
    const userId = req.user.uid;
    const globalPlaceRef = await resolveFollowTarget(req.params.id);
    if (!globalPlaceRef) {
      return res.status(404).json({ success: false, message: 'Place not found' });
    }

    const { followers } = await unfollowPlace(userId, globalPlaceRef);

    res.status(200).json({
      success: true,
      following: false,
      followersCount: followers.length,
      globalPlaceId: globalPlaceRef.id
    });
  } catch (error) {
    if (error.statusCode === 404) {
      return res.status(404).json({ success: false, message: error.message });
    }
    console.error('Error unfollowing place:', error);
    next(error);
  }
};

// @desc    List a place's followers (profiles)
// @route   GET /api/places/:id/followers
// @access  Private
exports.getPlaceFollowers = async (req, res, next) => {
  try {
    const globalPlaceRef = await resolveFollowTarget(req.params.id);
    if (!globalPlaceRef) {
      return res.status(404).json({ success: false, message: 'Place not found' });
    }
    const globalDoc = await globalPlaceRef.get();
    const followerIds = (globalDoc.exists && globalDoc.data().followers) || [];
    if (followerIds.length === 0) {
      return res.status(200).json({ success: true, followers: [], followersCount: 0 });
    }

    const userDocs = await db.getAll(
      ...followerIds.map(id => db.collection(COLLECTIONS.USERS).doc(id))
    );
    // Test and App Review accounts are neither listed nor counted (2026-12-08)
    const shown = userDocs.filter(doc => doc.exists && showsInPeopleList(doc.id, doc.data(), req.user && req.user.uid));
    const followers = shown
      .map(doc => {
        const data = doc.data();
        return {
          id: doc.id,
          displayName: data.displayName || null,
          username: data.username || null,
          profilePicture: data.profilePicture || null
        };
      });

    res.status(200).json({ success: true, followers, followersCount: followers.length });
  } catch (error) {
    console.error('Error fetching place followers:', error);
    next(error);
  }
};

// @desc    Turn a followed place's alerts on or off (the bell)
// @route   POST /api/places/:id/follow/alerts   (on)
// @route   DELETE /api/places/:id/follow/alerts (off)
// @access  Private (on: followers only)
const setPlaceAlerts = (on) => async (req, res, next) => {
  try {
    const globalPlaceRef = await resolveFollowTarget(req.params.id);
    if (!globalPlaceRef) {
      return res.status(404).json({ success: false, message: 'Place not found' });
    }
    const result = await setAlerts(globalPlaceRef, req.user.uid, on);
    res.status(200).json({ success: true, globalPlaceId: globalPlaceRef.id, ...result });
  } catch (error) {
    if (error instanceof PlaceAlertError) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Error updating place alerts:', error);
    next(error);
  }
};
exports.turnOnPlaceAlerts = setPlaceAlerts(true);
exports.turnOffPlaceAlerts = setPlaceAlerts(false);

exports.findOrCreateFollowCircle = findOrCreateFollowCircle;
