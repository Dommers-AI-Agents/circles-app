// backend/controllers/network/feedPreferencesController.js
// The Activity feed's "show me less of this" lists, from the "•••" on a card
// (Wes, 2026-12-18). Owner only: there is no way to read someone else's.
const feedMutes = require('../../services/feed/feedMutes');
const { fetchUsersById } = require('../../services/userLookup');
const { sendServiceError } = require('../../utils/serviceError');

/** The lists with each person's current name and photo, for Settings */
async function present(prefs) {
  const ids = new Set();
  prefs.mutedPeople.forEach((e) => ids.add(e.actorId));
  prefs.mutedCheckIns.forEach((e) => ids.add(e.actorId));
  prefs.mutedVisits.forEach((e) => ids.add(e.actorId));
  const users = await fetchUsersById(ids);
  const person = (id) => {
    const u = users.get(String(id));
    return { actorId: id, displayName: (u && u.displayName) || 'Someone', profilePicture: (u && u.profilePicture) || null };
  };
  return {
    mutedPeople: prefs.mutedPeople.map((e) => ({ ...person(e.actorId), at: e.at || null })),
    mutedCheckIns: prefs.mutedCheckIns.map((e) => ({ ...person(e.actorId), at: e.at || null })),
    mutedVisits: prefs.mutedVisits.map((e) => ({ ...person(e.actorId), placeKey: e.placeKey, placeName: e.placeName || null, at: e.at || null })),
    hiddenCount: prefs.hiddenActivities.length
  };
}

// @route GET /api/network/feed-preferences
exports.get = async (req, res) => {
  try {
    res.json({ success: true, preferences: await present(await feedMutes.load(req.user.uid)) });
  } catch (error) {
    sendServiceError(res, error, { log: '[feed-mutes] get failed', fallbackMessage: 'Could not load your feed settings' });
  }
};

const changeHandler = (mute) => async (req, res) => {
  try {
    const next = await feedMutes.change(req.user.uid, req.body, { mute });
    res.json({ success: true, preferences: await present(next) });
  } catch (error) {
    sendServiceError(res, error, { log: `[feed-mutes] ${mute ? 'mute' : 'unmute'} failed`, fallbackMessage: 'Could not change your feed settings' });
  }
};

// @route POST /api/network/feed-preferences/mute   { kind, actorId, placeKey?, placeName?, activityId? }
exports.mute = changeHandler(true);
// @route POST /api/network/feed-preferences/unmute { kind, actorId, placeKey?, activityId? }
exports.unmute = changeHandler(false);
