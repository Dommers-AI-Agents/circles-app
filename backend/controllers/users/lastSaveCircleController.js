// backend/controllers/users/lastSaveCircleController.js
//
// The circle this person last saved a place into (Wes, 2026-12-11: Add Place
// should start on the circle you used last). The app keeps its own copy on
// the account (widget document `last_save_circle`); this answers only when
// a phone has neither, from the newest of their saves.
const { getFirestore } = require('../../config/firebase');
const { COLLECTIONS } = require('../../models/FirestoreModels');
const { normalizeUserId } = require('../../services/idService');
const { sendServiceError } = require('../../utils/serviceError');

const ms = (v) => {
  if (!v) return 0;
  if (typeof v.toDate === 'function') return v.toDate().getTime();
  const t = Date.parse(v);
  return Number.isNaN(t) ? 0 : t;
};

/** The newest live save's circle among `saves`, or null. Pure. */
function newestCircle(saves, liveCircleIds) {
  let best = null;
  for (const s of saves) {
    if (s.deletedAt || !s.circleId || (liveCircleIds && !liveCircleIds.has(s.circleId))) continue;
    if (!best || ms(s.createdAt) > ms(best.createdAt)) best = s;
  }
  return best ? best.circleId : null;
}

// GET /api/users/me/last-save-circle → { circleId }
exports.get = async (req, res) => {
  try {
    const db = getFirestore();
    const uid = normalizeUserId(req.user.uid);
    const [saves, circles] = await Promise.all([
      db.collection(COLLECTIONS.PLACES).where('addedBy', '==', uid).select('circleId', 'createdAt', 'deletedAt').get(),
      db.collection(COLLECTIONS.CIRCLES).where('owner', '==', uid).select('deletedAt').get()
    ]);
    const live = new Set(circles.docs.filter((d) => !d.data().deletedAt).map((d) => d.id));
    res.json({ success: true, circleId: newestCircle(saves.docs.map((d) => d.data()), live) });
  } catch (error) {
    sendServiceError(res, error, { log: 'last-save-circle failed', fallbackMessage: 'Something went wrong.' });
  }
};

exports.newestCircle = newestCircle;
