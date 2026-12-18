// services/favvy/dailyAction.js — Favvy's one action a day (Wes, 2026-12-18:
// "don't overwhelm our activity stream"). She saves ONE Charlotte venue that
// people already share publicly into one of her themed public circles, which
// puts one "Favvy added …" row in her followers' feeds. Nothing else: no
// check-in, rating, review, comment or like.
//
// Once a day at most: houseAccountLog/<local day> is created first, so a
// retried or doubled job does nothing. Switch: FAVVY_DAILY_ENABLED=0 stops it.
const { getFirestore } = require('../../config/firebase');
const { COLLECTIONS, createCircle } = require('../../models/FirestoreModels');
const { houseAccountId } = require('../houseAccount');
const { isHiddenAccount, HIDDEN_ACCOUNT_FIELDS } = require('../hiddenAccounts');
const { isHiddenVenue, isHeldVenue } = require('../placeApproval');
const { localDateKey } = require('../../utils/localClock');
const flags = require('../../config/flags');
const plan = require('./plan');

const LOG = 'houseAccountLog';
const ZONE = 'America/New_York';
/** Where she looks: the `cityKey` of saves in Charlotte itself. */
const CITY_KEYS = ['charlotte|NC'];
const db = () => getFirestore();

const getMany = async (collection, ids, fields) => {
  const out = new Map();
  const unique = [...new Set(ids)].filter(Boolean);
  for (let i = 0; i < unique.length; i += 100) {
    const refs = unique.slice(i, i + 100).map((id) => db().collection(collection).doc(String(id)));
    const docs = fields ? await db().getAll(...refs, { fieldMask: fields }) : await db().getAll(...refs);
    docs.forEach((d) => { if (d.exists) out.set(d.id, d.data()); });
  }
  return out;
};

/** Copyable Charlotte venues with how many (real) people share each, and one save to copy the venue from. */
async function publicCharlotteVenues(houseId) {
  const snaps = await Promise.all(CITY_KEYS.map((key) => db().collection(COLLECTIONS.PLACES)
    .where('cityKey', '==', key)
    .select('addedBy', 'circleId', 'privacy', 'globalPlaceId', 'googlePlaceId', 'name', 'address', 'location', 'category', 'deletedAt')
    .get()));
  const saves = snaps.flatMap((s) => s.docs.map((d) => d.data())).filter((p) => p.addedBy !== houseId);
  const [circles, users] = await Promise.all([
    getMany(COLLECTIONS.CIRCLES, saves.map((p) => p.circleId), ['privacy', 'deletedAt']),
    getMany(COLLECTIONS.USERS, saves.map((p) => p.addedBy), HIDDEN_ACCOUNT_FIELDS)
  ]);
  const venues = new Map();
  for (const save of saves) {
    const saver = users.get(String(save.addedBy));
    if (!saver || isHiddenAccount(saver)) continue;
    if (!plan.isCopyable(save, circles.get(save.circleId))) continue;
    const entry = venues.get(save.globalPlaceId) || { globalPlaceId: save.globalPlaceId, savers: new Set(), save };
    entry.savers.add(String(save.addedBy));
    venues.set(save.globalPlaceId, entry);
  }
  return [...venues.values()].map((v) => ({ globalPlaceId: v.globalPlaceId, savers: v.savers.size, save: v.save }));
}

/** Her circle of that name, made quietly (no "created a circle" row) when it isn't there yet. */
async function ensureCircle(houseId, name) {
  const mine = await db().collection(COLLECTIONS.CIRCLES).where('owner', '==', houseId).get();
  const hit = mine.docs.find((d) => !d.data().deletedAt && d.data().name === name);
  if (hit) return hit.id;
  const ref = await db().collection(COLLECTIONS.CIRCLES).add(createCircle({ name, privacy: 'public', category: 'food' }, houseId));
  return ref.id;
}

/**
 * Today's action. Resolves to what happened: { status: 'saved' | 'nothing_new'
 * | 'already_done' | 'off' | 'no_account', … }. dryRun picks and reports
 * without writing.
 */
async function runDaily({ dryRun = false, now = new Date() } = {}) {
  if (!flags.favvyDaily()) return { status: 'off' };
  const houseId = await houseAccountId(db());
  if (!houseId) return { status: 'no_account' };
  const date = localDateKey(ZONE, now);
  const logRef = db().collection(LOG).doc(date);

  const [venues, mine] = await Promise.all([
    publicCharlotteVenues(houseId),
    db().collection(COLLECTIONS.PLACES).where('addedBy', '==', houseId).select('globalPlaceId', 'deletedAt').get()
  ]);
  const have = new Set(mine.docs.map((d) => d.data()).filter((p) => !p.deletedAt).map((p) => p.globalPlaceId));

  // Best first; skip any the venue record says is hidden, held or without a picture
  const tried = new Set(have);
  let choice = null;
  for (let i = 0; i < 25 && !choice; i += 1) {
    const candidate = plan.pickDailyVenue(venues, tried, date);
    if (!candidate) break;
    tried.add(candidate.globalPlaceId);
    const venue = await db().collection('globalPlaces').doc(candidate.globalPlaceId).get();
    const data = venue.exists ? venue.data() : null;
    if (!data || data.deletedAt || isHiddenVenue(data) || isHeldVenue(data)) continue;
    if (!Array.isArray(data.photos) || data.photos.length === 0) continue;
    choice = candidate;
  }

  if (dryRun) {
    return {
      status: choice ? 'would_save' : 'nothing_new', date, candidates: venues.length, alreadySaved: have.size,
      ...(choice ? { name: choice.save.name, circleName: plan.dailyCircleName(choice.save.category), savers: choice.savers } : {})
    };
  }

  // One a day: whoever creates today's log entry does the work
  try {
    await logRef.create({ date, status: 'started', at: now.toISOString() });
  } catch (error) {
    if (error.code === 6 || /already exists/i.test(error.message)) return { status: 'already_done', date };
    throw error;
  }
  if (!choice) {
    await logRef.set({ date, status: 'nothing_new', at: now.toISOString(), candidates: venues.length });
    return { status: 'nothing_new', date };
  }

  const circleName = plan.dailyCircleName(choice.save.category);
  try {
    const circleId = await ensureCircle(houseId, circleName);
    const { savePlace } = require('../placeSaveService');
    const result = await savePlace({ uid: houseId }, plan.saveBodyFor(choice.save, circleId), { house: true });
    if (result.status !== 201) throw new Error(`save refused (${result.status}): ${(result.payload || {}).message || ''}`);
    if (result.afterResponse) await result.afterResponse();
    const saved = (result.payload || {}).place || {};
    const placeId = saved.id || saved._id || null;
    const entry = {
      date, status: 'saved', action: 'place_added', at: now.toISOString(), placeId,
      globalPlaceId: choice.globalPlaceId, name: choice.save.name, circleId, circleName, savers: choice.savers
    };
    await logRef.set(entry);
    return entry;
  } catch (error) {
    // Free the day so the next run can try again
    await logRef.delete().catch(() => {});
    throw error;
  }
}

/** Takes one of her saves back, the way the app's own remove does: off the circle, kept as a deleted record. */
async function unsave(placeId) {
  const placeRef = db().collection(COLLECTIONS.PLACES).doc(String(placeId));
  const placeDoc = await placeRef.get();
  if (!placeDoc.exists || placeDoc.data().deletedAt) return false;
  const place = placeDoc.data();
  const now = new Date().toISOString();
  const circleRef = db().collection(COLLECTIONS.CIRCLES).doc(place.circleId);
  const circle = (await circleRef.get()).data() || {};
  const batch = db().batch();
  batch.update(circleRef, {
    places: (circle.places || []).filter((id) => id !== placeDoc.id),
    placesCount: Math.max(0, (circle.placesCount || 0) - 1),
    updatedAt: now
  });
  batch.update(placeRef, { deletedAt: now, updatedAt: now });
  await batch.commit();
  require('../circleLocationSummary').indexPlaceRemoved(place.circleId, place);
  return true;
}

/** The log for the dashboard: one entry per day she ran. */
async function recentLog(limit = 60) {
  const snap = await db().collection(LOG).orderBy('date', 'desc').limit(limit).get();
  return snap.docs.map((d) => d.data());
}

module.exports = { runDaily, recentLog, unsave, publicCharlotteVenues, ensureCircle, LOG, ZONE };
