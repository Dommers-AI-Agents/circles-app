// backend/services/riderGarageService.js
// Rider garage + Rider Builds (2026-12-01). KnightATV: "For riders to show off
// their builds. Keep track of what they have done to their vehicles and where
// they have gone riding. And of course some way to shop at knight ATV."
//
// A store turns on two store-widget sections (storeWidgetService
// OPT_IN_SECTIONS): `garage` (the rider's own vehicles, build log and rides)
// and `builds` (the store's Rider Builds wall).
//
// Rules:
// - The garage belongs to the RIDER, not the store: `riderVehicles` and
//   `riderRides` are keyed by userId, so removing a store's widget never
//   touches them. Deletes are soft (deletedAt); caps refuse new entries and
//   never trim old ones.
// - Nothing is on a wall until the rider shares that vehicle to that store.
//   The wall shows the vehicle, its photo and its mods' titles, dates and
//   photos. Cost and notes never leave the garage; ride places show only when
//   the rider turns on "show where I ride". Rides are named places, never a
//   route.
// - A rider never types a link that reaches the wall: "bought here" is a flag,
//   and the widget shows the store's own shop links next to it.
// - The store's team (or a super-user) can hide a build from THEIR wall; it
//   stays hidden even if the rider shares again. Report → auto-hide at two
//   trusted reporters → admin; Block uses blockService. A rider who removed
//   the store's widget drops off its wall.
const { getFirestore } = require('../config/firebase');
const { COLLECTIONS } = require('../models/FirestoreModels');
const { ServiceError } = require('../utils/serviceError');
const { clean } = require('../utils/text');
const { newId, nowIso } = require('../utils/ids');
const { isAllowedImageUrl } = require('./postcardShareService');
const { isHiddenAccount } = require('./hiddenAccounts');
const { isVenueTeamMember } = require('./venueHelpers');
const { excludedUserIds } = require('./moderationService');
const storeWidgets = require('./storeWidgetService');

const db = getFirestore();
const vehiclesCol = () => db.collection(COLLECTIONS.RIDER_VEHICLES);
const ridesCol = () => db.collection(COLLECTIONS.RIDER_RIDES);
const fieldValue = () => require('../config/firebase').FieldValue;

const KINDS = ['atv', 'utv', 'dirtbike', 'motorcycle', 'truck', 'jeep', 'snowmobile', 'other'];
const MAX_VEHICLES = 25;
const MAX_MODS = 300;
const MAX_RIDES = 5000;
const RECENT_RIDES = 20;
const WALL_SCAN = 300;
const WALL_MAX = 100;
const WALL_MODS = 3;
const REPORT_HIDE_THRESHOLD = 2;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const bad = (message, code = 'INVALID_GARAGE') => new ServiceError(400, code, message);
const gone = (what = 'That vehicle') => new ServiceError(404, 'NOT_FOUND', `${what} isn’t there anymore`);

// ---------- Cleaning (pure) ----------

const cleanDay = (value, label) => {
  const day = typeof value === 'string' ? value.trim() : '';
  if (!DATE_RE.test(day) || !Number.isFinite(Date.parse(`${day}T12:00:00Z`))) throw bad(`${label} needs a date`);
  return day;
};

const cleanPhoto = (value) => {
  if (value === undefined || value === null || value === '') return null;
  if (!isAllowedImageUrl(String(value))) throw bad('Upload the photo first', 'invalid_image');
  return String(value);
};

const cleanNumber = (value, { label, max }) => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > max) throw bad(`${label} must be between 0 and ${max}`);
  return Math.round(n * 100) / 100;
};

/** A vehicle from the app's form. Pure. */
function cleanVehicle(body = {}, { now = new Date() } = {}) {
  const nickname = clean(body.nickname, 40);
  const make = clean(body.make, 40);
  const model = clean(body.model, 40);
  if (!nickname && !make && !model) throw bad('Give your ride a name, or its make and model');
  let year = null;
  if (body.year !== undefined && body.year !== null && body.year !== '') {
    year = Number(body.year);
    if (!Number.isInteger(year) || year < 1900 || year > now.getUTCFullYear() + 2) throw bad('That year doesn’t look right');
  }
  const kind = KINDS.includes(body.kind) ? body.kind : 'other';
  return { nickname, make, model, year, kind, photoUrl: cleanPhoto(body.photoUrl) };
}

/** One build-log entry (a part, a mod, a service). Pure. */
function cleanMod(body = {}) {
  const title = clean(body.title, 80);
  if (!title) throw bad('What did you do? Add a title');
  return {
    title,
    date: cleanDay(body.date, 'The work'),
    notes: clean(body.notes, 500),
    cost: cleanNumber(body.cost, { label: 'Cost', max: 1000000 }),
    photoUrl: cleanPhoto(body.photoUrl),
    // The store where the part came from (the widget's venue); a flag, not a link
    boughtAtVenueId: typeof body.boughtAtVenueId === 'string' && body.boughtAtVenueId.length <= 128 ? body.boughtAtVenueId : null
  };
}

/** One ride: a named place on a day. Never a route. Pure. */
function cleanRide(body = {}) {
  const placeName = clean(body.placeName, 80);
  if (!placeName) throw bad('Where did you ride?');
  const vehicleId = typeof body.vehicleId === 'string' && body.vehicleId ? body.vehicleId : null;
  return {
    vehicleId,
    placeName,
    globalPlaceId: typeof body.globalPlaceId === 'string' && body.globalPlaceId.length <= 128 ? body.globalPlaceId : null,
    date: cleanDay(body.date, 'The ride'),
    miles: cleanNumber(body.miles, { label: 'Miles', max: 2000 }),
    notes: clean(body.notes, 500),
    photoUrl: cleanPhoto(body.photoUrl)
  };
}

// ---------- Shapes ----------

const byDateDesc = (a, b) => String(b.date || '').localeCompare(String(a.date || ''))
  || String(b.createdAt || '').localeCompare(String(a.createdAt || ''));

const liveMods = (data) => (Array.isArray(data.mods) ? data.mods : []).filter((m) => m && !m.deletedAt).sort(byDateDesc);

/** The rider's own view of a vehicle: everything. */
const ownerVehicle = (id, data) => ({
  id,
  nickname: data.nickname || '',
  make: data.make || '',
  model: data.model || '',
  year: data.year || null,
  kind: data.kind || 'other',
  photoUrl: data.photoUrl || null,
  mods: liveMods(data).map((m) => ({
    id: m.id, title: m.title, date: m.date, notes: m.notes || '', cost: m.cost ?? null,
    photoUrl: m.photoUrl || null, boughtAtVenueId: m.boughtAtVenueId || null
  })),
  rideCount: (data.rideStats && data.rideStats.count) || 0,
  sharedVenueIds: Array.isArray(data.sharedVenueIds) ? data.sharedVenueIds : [],
  showRides: data.showRides === true,
  createdAt: data.createdAt || null
});

const ownerRide = (id, data) => ({
  id, vehicleId: data.vehicleId || null, placeName: data.placeName, globalPlaceId: data.globalPlaceId || null,
  date: data.date, miles: data.miles ?? null, notes: data.notes || '', photoUrl: data.photoUrl || null
});

/** What the wall shows of a shared vehicle: no cost, no notes, rides only by opt-in. */
function wallBuild(id, data, { venueId, viewerId, author, allMods = false }) {
  const mods = liveMods(data);
  const shown = allMods ? mods : mods.slice(0, WALL_MODS);
  const recent = data.showRides === true && data.rideStats && Array.isArray(data.rideStats.recent) ? data.rideStats.recent : [];
  return {
    id,
    authorId: data.userId,
    authorName: ((author && author.displayName) || '').trim() || 'A rider',
    authorPhotoUrl: (author && (author.profilePicture || author.photoURL || author.photoUrl)) || null,
    nickname: data.nickname || '',
    make: data.make || '',
    model: data.model || '',
    year: data.year || null,
    kind: data.kind || 'other',
    photoUrl: data.photoUrl || null,
    mods: shown.map((m) => ({ id: m.id, title: m.title, date: m.date, photoUrl: m.photoUrl || null, boughtHere: m.boughtAtVenueId === venueId })),
    modCount: mods.length,
    boughtHereCount: mods.filter((m) => m.boughtAtVenueId === venueId).length,
    rideCount: (data.rideStats && data.rideStats.count) || 0,
    rides: recent.map((r) => ({ placeName: r.placeName, date: r.date })),
    sharedAt: (data.sharedAt && data.sharedAt[venueId]) || data.updatedAt || null,
    isMine: data.userId === viewerId
  };
}

// ---------- Rider's garage ----------

async function ownVehicle(uid, vehicleId) {
  const doc = await vehiclesCol().doc(String(vehicleId || '')).get();
  if (!doc.exists || doc.data().deletedAt || doc.data().userId !== uid) throw gone();
  return doc;
}

/** GET /widgets/garage → { vehicles, rides } (the rider's, newest rides first). */
async function garage(uid) {
  const [vehicleSnap, rideSnap] = await Promise.all([
    vehiclesCol().where('userId', '==', uid).get(),
    ridesCol().where('userId', '==', uid).get()
  ]);
  const vehicles = vehicleSnap.docs.filter((d) => !d.data().deletedAt)
    .map((d) => ownerVehicle(d.id, d.data()))
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  const rides = rideSnap.docs.filter((d) => !d.data().deletedAt)
    .map((d) => ({ ...ownerRide(d.id, d.data()), createdAt: d.data().createdAt }))
    .sort(byDateDesc)
    .map(({ createdAt, ...ride }) => ride);
  return { vehicles, rides };
}

async function addVehicle(uid, body) {
  const vehicle = cleanVehicle(body);
  const existing = await vehiclesCol().where('userId', '==', uid).get();
  if (existing.docs.filter((d) => !d.data().deletedAt).length >= MAX_VEHICLES) {
    throw bad(`Your garage holds ${MAX_VEHICLES} vehicles`, 'GARAGE_FULL');
  }
  const stamp = nowIso();
  const id = newId();
  const data = {
    ...vehicle, userId: uid, mods: [], rideStats: { count: 0, recent: [] },
    sharedVenueIds: [], sharedAt: {}, hiddenVenueIds: [], showRides: false,
    moderationStatus: null, createdAt: stamp, updatedAt: stamp, deletedAt: null
  };
  await vehiclesCol().doc(id).set(data);
  return { vehicle: ownerVehicle(id, data) };
}

async function updateVehicle(uid, vehicleId, body) {
  const doc = await ownVehicle(uid, vehicleId);
  const vehicle = cleanVehicle({ ...doc.data(), ...body });
  await doc.ref.update({ ...vehicle, updatedAt: nowIso() });
  return { vehicle: ownerVehicle(doc.id, { ...doc.data(), ...vehicle }) };
}

/** Soft delete: off every wall, kept on the server. */
async function deleteVehicle(uid, vehicleId) {
  const doc = await ownVehicle(uid, vehicleId);
  await doc.ref.update({ deletedAt: nowIso(), updatedAt: nowIso() });
  return { ok: true };
}

async function saveMod(uid, vehicleId, modId, body) {
  const doc = await ownVehicle(uid, vehicleId);
  const mod = cleanMod(body);
  const mods = Array.isArray(doc.data().mods) ? [...doc.data().mods] : [];
  const stamp = nowIso();
  let saved;
  if (modId) {
    const i = mods.findIndex((m) => m && m.id === modId && !m.deletedAt);
    if (i < 0) throw gone('That entry');
    saved = { ...mods[i], ...mod, updatedAt: stamp };
    mods[i] = saved;
  } else {
    if (mods.filter((m) => m && !m.deletedAt).length >= MAX_MODS) throw bad(`A build log holds ${MAX_MODS} entries`, 'LOG_FULL');
    saved = { id: newId(), ...mod, createdAt: stamp, updatedAt: stamp, deletedAt: null };
    mods.push(saved);
  }
  await doc.ref.update({ mods, updatedAt: stamp });
  return { vehicle: ownerVehicle(doc.id, { ...doc.data(), mods }) };
}

async function deleteMod(uid, vehicleId, modId) {
  const doc = await ownVehicle(uid, vehicleId);
  const stamp = nowIso();
  const mods = (Array.isArray(doc.data().mods) ? doc.data().mods : [])
    .map((m) => (m && m.id === modId && !m.deletedAt ? { ...m, deletedAt: stamp } : m));
  await doc.ref.update({ mods, updatedAt: stamp });
  return { vehicle: ownerVehicle(doc.id, { ...doc.data(), mods }) };
}

/** Recounts one vehicle's rides onto it (what the wall reads). */
async function refreshRideStats(vehicleId) {
  if (!vehicleId) return;
  const snap = await ridesCol().where('vehicleId', '==', vehicleId).get();
  const rides = snap.docs.map((d) => d.data()).filter((r) => !r.deletedAt).sort(byDateDesc);
  await vehiclesCol().doc(vehicleId).update({
    rideStats: { count: rides.length, recent: rides.slice(0, RECENT_RIDES).map((r) => ({ placeName: r.placeName, date: r.date })) }
  });
}

async function saveRide(uid, rideId, body) {
  const ride = cleanRide(body);
  if (ride.vehicleId) await ownVehicle(uid, ride.vehicleId);
  const stamp = nowIso();
  let id = rideId;
  let previousVehicle = null;
  if (rideId) {
    const doc = await ridesCol().doc(String(rideId)).get();
    if (!doc.exists || doc.data().deletedAt || doc.data().userId !== uid) throw gone('That ride');
    previousVehicle = doc.data().vehicleId || null;
    await doc.ref.update({ ...ride, updatedAt: stamp });
  } else {
    const mine = await ridesCol().where('userId', '==', uid).get();
    if (mine.docs.filter((d) => !d.data().deletedAt).length >= MAX_RIDES) throw bad(`Your ride log holds ${MAX_RIDES} rides`, 'LOG_FULL');
    id = newId();
    await ridesCol().doc(id).set({ ...ride, userId: uid, createdAt: stamp, updatedAt: stamp, deletedAt: null });
  }
  await Promise.all([...new Set([ride.vehicleId, previousVehicle].filter(Boolean))].map(refreshRideStats));
  return { ride: ownerRide(id, ride) };
}

async function deleteRide(uid, rideId) {
  const doc = await ridesCol().doc(String(rideId || '')).get();
  if (!doc.exists || doc.data().deletedAt || doc.data().userId !== uid) throw gone('That ride');
  await doc.ref.update({ deletedAt: nowIso() });
  await refreshRideStats(doc.data().vehicleId);
  return { ok: true };
}

// ---------- Sharing to a store's wall ----------

const buildsOn = (venue) => {
  const config = storeWidgets.configOf(venue);
  return !!(config && config.sections.builds);
};

/** PUT /widgets/garage/vehicles/:id/share { widgetId, shared, showRides } */
async function share(uid, vehicleId, { widgetId, shared, showRides } = {}) {
  const doc = await ownVehicle(uid, vehicleId);
  const venue = await storeWidgets.resolveLive(widgetId);
  if (typeof shared !== 'boolean') throw bad('shared must be true or false');
  if (showRides !== undefined && typeof showRides !== 'boolean') throw bad('showRides must be true or false');
  if (shared && !buildsOn(venue)) throw bad('This store doesn’t have a builds wall', 'BUILDS_OFF');
  // Sharing happens inside the store's widget: the rider has it (idempotent)
  if (shared) await storeWidgets.addMember(uid, widgetId);
  const FieldValue = fieldValue();
  const update = {
    sharedVenueIds: shared ? FieldValue.arrayUnion(venue.venueId) : FieldValue.arrayRemove(venue.venueId),
    updatedAt: nowIso()
  };
  // A store's hide stays: sharing again doesn't put it back on that wall
  if (shared) update[`sharedAt.${venue.venueId}`] = nowIso();
  if (showRides !== undefined) update.showRides = showRides;
  await doc.ref.update(update);
  const fresh = await doc.ref.get();
  return { vehicle: ownerVehicle(fresh.id, fresh.data()), hiddenByStore: (fresh.data().hiddenVenueIds || []).includes(venue.venueId) };
}

// ---------- The wall ----------

const viewerOf = async (uid) => {
  const doc = await db.collection(COLLECTIONS.USERS).doc(uid).get();
  return doc.exists ? doc.data() : {};
};

/** Can this viewer see this shared vehicle on this store's wall? Pure. */
function onWall(data, { venueId, viewerId, excluded, author, member }) {
  if (!data || data.deletedAt) return false;
  if (!(data.sharedVenueIds || []).includes(venueId)) return false;
  if ((data.hiddenVenueIds || []).includes(venueId)) return false;
  if (['under_review', 'removed'].includes(data.moderationStatus)) return false;
  if (data.userId === viewerId) return true; // your own, always
  if (excluded.has(data.userId)) return false;
  if (!author || author.banned === true || isHiddenAccount(author)) return false;
  return member === true;
}

async function wallContext(venue, viewerId, docs) {
  const authorIds = [...new Set(docs.map((d) => d.data().userId).filter(Boolean))];
  const [authorDocs, memberDocs, viewer] = await Promise.all([
    authorIds.length ? db.getAll(...authorIds.map((id) => db.collection(COLLECTIONS.USERS).doc(String(id)))) : [],
    authorIds.length ? db.getAll(...authorIds.map((id) => db.collection(COLLECTIONS.STORE_WIDGET_MEMBERS).doc(`${venue.venueId}_${id}`))) : [],
    viewerOf(viewerId)
  ]);
  const authors = new Map(authorDocs.filter((d) => d.exists).map((d) => [d.id, d.data()]));
  const members = new Set(memberDocs.filter((d) => d.exists && !d.data().removedAt).map((d) => d.data().userId));
  return { authors, members, excluded: excludedUserIds(viewer) };
}

/** GET /widgets/stores/:widgetId/builds → { builds } newest share first. */
async function wall(viewerId, widgetId) {
  const venue = await storeWidgets.resolveLive(widgetId);
  if (!buildsOn(venue)) return { builds: [] };
  const snap = await vehiclesCol().where('sharedVenueIds', 'array-contains', venue.venueId).limit(WALL_SCAN).get();
  const ctx = await wallContext(venue, viewerId, snap.docs);
  const builds = snap.docs
    .filter((d) => onWall(d.data(), { venueId: venue.venueId, viewerId, excluded: ctx.excluded, author: ctx.authors.get(d.data().userId), member: ctx.members.has(d.data().userId) }))
    .map((d) => wallBuild(d.id, d.data(), { venueId: venue.venueId, viewerId, author: ctx.authors.get(d.data().userId) }))
    .sort((a, b) => String(b.sharedAt || '').localeCompare(String(a.sharedAt || '')))
    .slice(0, WALL_MAX);
  return { builds };
}

async function visibleBuild(viewerId, widgetId, vehicleId) {
  const venue = await storeWidgets.resolveLive(widgetId);
  if (!buildsOn(venue)) throw gone('That build');
  const doc = await vehiclesCol().doc(String(vehicleId || '')).get();
  if (!doc.exists) throw gone('That build');
  const ctx = await wallContext(venue, viewerId, [doc]);
  const author = ctx.authors.get(doc.data().userId);
  if (!onWall(doc.data(), { venueId: venue.venueId, viewerId, excluded: ctx.excluded, author, member: ctx.members.has(doc.data().userId) })) {
    throw gone('That build');
  }
  return { venue, doc, author };
}

/** GET /widgets/stores/:widgetId/builds/:vehicleId → { build } with every mod. */
async function build(viewerId, widgetId, vehicleId) {
  const { venue, doc, author } = await visibleBuild(viewerId, widgetId, vehicleId);
  return { build: wallBuild(doc.id, doc.data(), { venueId: venue.venueId, viewerId, author, allMods: true }) };
}

/** POST /widgets/stores/:widgetId/builds/:vehicleId/hide { hidden } — the store's team only. */
async function hide(caller, widgetId, vehicleId, { hidden } = {}) {
  const venue = await storeWidgets.resolveLive(widgetId);
  if (caller.isSuperUser !== true && !isVenueTeamMember(venue, caller.uid)) {
    throw new ServiceError(403, 'NOT_STORE_TEAM', 'Only the store’s team can hide builds');
  }
  if (typeof hidden !== 'boolean') throw bad('hidden must be true or false');
  const ref = vehiclesCol().doc(String(vehicleId || ''));
  const doc = await ref.get();
  if (!doc.exists) throw gone('That build');
  const FieldValue = fieldValue();
  await ref.update({ hiddenVenueIds: hidden ? FieldValue.arrayUnion(venue.venueId) : FieldValue.arrayRemove(venue.venueId) });
  return { ok: true, hidden };
}

/** POST /widgets/stores/:widgetId/builds/:vehicleId/report { reason, details } */
async function report(uid, widgetId, vehicleId, { reason, details } = {}) {
  const { doc } = await visibleBuild(uid, widgetId, vehicleId);
  if (doc.data().userId === uid) throw bad('You can’t report your own build', 'own_build');
  const stamp = nowIso();
  const entry = {
    type: 'content',
    reporterId: uid,
    reportedItemId: doc.id,
    reportedItemType: 'rider_build',
    reportedUserId: doc.data().userId,
    reason: clean(reason, 60) || 'inappropriate',
    details: clean(details, 500) || '',
    status: 'pending',
    createdAt: stamp,
    updatedAt: stamp
  };
  const id = `rider_build_${doc.id}_${uid}`.replace(/[/.]/g, '_');
  try {
    await db.collection(COLLECTIONS.REPORTS).doc(id).create(entry);
  } catch (e) {
    return { ok: true, alreadyReported: true }; // one report per person per build
  }
  const moderation = require('./moderationService');
  let hidden = { hidden: false };
  try {
    hidden = await moderation.applyAutoHideIfNeeded('rider_build', doc.id, { threshold: REPORT_HIDE_THRESHOLD });
  } catch (e) {
    console.error('🛡️ rider build auto-hide failed:', e.message);
  }
  moderation.notifyAdmin({ id, ...entry }, { autoHidden: hidden.hidden, reporterCount: hidden.count, trustedCount: hidden.trustedCount });
  return { ok: true };
}

/** POST /widgets/stores/:widgetId/builds/block/:userId */
async function blockRider(uid, otherId) {
  await require('./blockService').block(uid, String(otherId || ''));
  return { ok: true };
}

module.exports = {
  KINDS, MAX_VEHICLES, MAX_MODS, WALL_MODS,
  cleanVehicle, cleanMod, cleanRide, wallBuild, onWall,
  garage, addVehicle, updateVehicle, deleteVehicle, saveMod, deleteMod, saveRide, deleteRide,
  share, wall, build, hide, report, blockRider
};
