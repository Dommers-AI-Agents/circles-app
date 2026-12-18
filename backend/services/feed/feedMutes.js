// backend/services/feed/feedMutes.js
//
// What a viewer asked to see less of in their Activity feed, from the "•••"
// on a card (Wes, 2026-12-18: "let the algorithm and receiving user manage
// what they want to see on their feed"). Muting is not unfollowing: the
// person stays connected, their places stay on the map, only the feed
// changes. Kept per viewer in feedPreferences/{viewerId}, never on the user
// doc (the public user projection must not carry it), and never shown to
// the people muted.
//
//   person    → none of that person's activity
//   checkIns  → that person's check-ins (their new places still show)
//   visits    → that person's check-ins at one place
//   activity  → one card
const { getFirestore, FieldValue } = require('../../config/firebase');
const { ServiceError } = require('../../utils/serviceError');

const COLLECTION = 'feedPreferences';
const KINDS = ['person', 'checkIns', 'visits', 'activity'];
/** One viewer's lists stay small: oldest entries drop past this */
const MAX_ENTRIES = 500;

const empty = () => ({ mutedPeople: [], mutedCheckIns: [], mutedVisits: [], hiddenActivities: [] });

const str = (v) => (typeof v === 'string' ? v.trim() : '');
/** One person, whichever id shape a row carries ("000454.<uid>.2127" → "<uid>"), like services/idService */
const person = (v) => {
  const id = str(v == null ? '' : String(v));
  if (!id.includes('.')) return id;
  const parts = id.split('.');
  return parts.length >= 2 ? parts[1] : id;
};

/** The stored doc in a fixed shape */
function normalize(raw) {
  const d = raw || {};
  const list = (v) => (Array.isArray(v) ? v : []);
  return {
    mutedPeople: list(d.mutedPeople).filter((e) => e && str(e.actorId)),
    mutedCheckIns: list(d.mutedCheckIns).filter((e) => e && str(e.actorId)),
    mutedVisits: list(d.mutedVisits).filter((e) => e && str(e.actorId) && str(e.placeKey)),
    hiddenActivities: list(d.hiddenActivities).filter((e) => e && str(e.activityId))
  };
}

/** Fast sets for the feed's filter */
function compile(prefs) {
  const p = normalize(prefs);
  return {
    people: new Set(p.mutedPeople.map((e) => person(e.actorId))),
    checkIns: new Set(p.mutedCheckIns.map((e) => person(e.actorId))),
    visits: new Set(p.mutedVisits.map((e) => `${person(e.actorId)}|${e.placeKey}`)),
    activities: new Set(p.hiddenActivities.map((e) => e.activityId)),
    isEmpty: p.mutedPeople.length + p.mutedCheckIns.length + p.mutedVisits.length + p.hiddenActivities.length === 0
  };
}

/** Whether a row is muted for this viewer. `viewerId`'s own rows never are. */
function isMuted(row, compiled, viewerId) {
  if (!row || !compiled || compiled.isEmpty) return false;
  const actor = person(row.actorId);
  if (viewerId && actor === person(viewerId)) return false;
  if (compiled.activities.has(String(row._id || row.id || ''))) return true;
  if (compiled.people.has(actor)) return true;
  if (row.type !== 'check_in') return false;
  if (compiled.checkIns.has(actor)) return true;
  const m = row.metadata || {};
  return [m.globalPlaceId, m.placeId].some((k) => k && compiled.visits.has(`${actor}|${k}`));
}

const withoutMuted = (rows, compiled, viewerId) =>
  (compiled && !compiled.isEmpty ? (rows || []).filter((r) => !isMuted(r, compiled, viewerId)) : rows || []);

/**
 * The change a mute or unmute makes: returns the new lists. Pure; refuses
 * bad input with a ServiceError.
 */
function applyChange(current, { kind, actorId, placeKey, placeName, activityId }, { mute, viewerId, now = new Date() }) {
  if (!KINDS.includes(kind)) throw new ServiceError(400, 'FEED_MUTE_KIND', 'Unknown kind of mute');
  const p = normalize(current);
  const at = now.toISOString();
  const actor = str(actorId);
  if (kind !== 'activity' && !actor) throw new ServiceError(400, 'FEED_MUTE_ACTOR', 'Who to mute is missing');
  if (actor && viewerId && person(actor) === person(viewerId)) {
    throw new ServiceError(400, 'FEED_MUTE_SELF', "You can't mute your own activity");
  }
  const cap = (list) => list.slice(-MAX_ENTRIES);
  switch (kind) {
    case 'person':
      p.mutedPeople = p.mutedPeople.filter((e) => e.actorId !== actor);
      if (mute) p.mutedPeople = cap([...p.mutedPeople, { actorId: actor, at }]);
      break;
    case 'checkIns':
      p.mutedCheckIns = p.mutedCheckIns.filter((e) => e.actorId !== actor);
      if (mute) p.mutedCheckIns = cap([...p.mutedCheckIns, { actorId: actor, at }]);
      break;
    case 'visits': {
      const key = str(placeKey);
      if (!key) throw new ServiceError(400, 'FEED_MUTE_PLACE', 'Which place is missing');
      p.mutedVisits = p.mutedVisits.filter((e) => !(e.actorId === actor && e.placeKey === key));
      if (mute) p.mutedVisits = cap([...p.mutedVisits, { actorId: actor, placeKey: key, placeName: str(placeName).slice(0, 200) || null, at }]);
      break;
    }
    case 'activity': {
      const id = str(activityId);
      if (!id) throw new ServiceError(400, 'FEED_MUTE_ACTIVITY', 'Which activity is missing');
      p.hiddenActivities = p.hiddenActivities.filter((e) => e.activityId !== id);
      if (mute) p.hiddenActivities = cap([...p.hiddenActivities, { activityId: id, actorId: actor || null, at }]);
      break;
    }
    default:
      break;
  }
  return p;
}

const ref = (db, viewerId) => db.collection(COLLECTION).doc(String(viewerId));

/** The viewer's lists (empty when none). A failed read mutes nothing. */
async function load(viewerId, { db = getFirestore() } = {}) {
  try {
    const doc = await ref(db, viewerId).get();
    return normalize(doc.exists ? doc.data() : null);
  } catch (error) {
    console.error(`[feed-mutes] read failed for ${viewerId}: ${error.message}`);
    return empty();
  }
}

/** Mute or unmute, in a transaction; returns the new lists */
async function change(viewerId, body, { mute, db = getFirestore() } = {}) {
  return db.runTransaction(async (tx) => {
    const r = ref(db, viewerId);
    const doc = await tx.get(r);
    const next = applyChange(doc.exists ? doc.data() : null, body || {}, { mute, viewerId });
    tx.set(r, { ...next, updatedAt: FieldValue.serverTimestamp() });
    return next;
  });
}

module.exports = { COLLECTION, KINDS, MAX_ENTRIES, applyChange, change, compile, empty, isMuted, load, normalize, withoutMuted };
