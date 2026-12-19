// backend/services/reels/reelFeedService.js — Reels for You for one person
// (2026-12-15): their interests, the next page (YouTube catalog + friends'
// Moments, ranked near-first), and what their watching teaches the ranker.
const { getFirestore, FieldValue } = require('../../config/firebase');
const { COLLECTIONS } = require('../../models/FirestoreModels');
const { ServiceError } = require('../../utils/serviceError');
const { REEL_INTERESTS, INTEREST_IDS, cleanInterests, interestForPlaceCategory } = require('../../config/reelInterests');
const { loadCatalog } = require('./reelCatalog');
const { rankPage, parseSession } = require('./reelRanker');
const { foldEvents } = require('./reelEventFolder');
const { visibleNetworkMoments, decorateMoments } = require('../momentFeedService');
const clipCounters = require('./reelClipCounters');
const { sharedCache } = require('../../utils/sharedCache');
const sharedReels = require('./sharedReelService');

const PROFILES = 'reelProfiles';
// Hearted YouTube clips, one doc per person and clip (`${uid}_${videoId}`)
// (Wes, 2026-12-15: hearts stay hearted and can be found again). A friend's
// Moment is hearted with the Moment's own like instead.
const LIKES = 'reelLikes';
const EVENTS = 'reelEvents';
const PAGE = 10;
const MAX_EVENTS = 100;
const MOMENT_POOL = 60;
const { noteViewerCity } = require('./reelCityRequests');
const db = () => getFirestore();

// MARK: - Interests

/**
 * First-time interests from the person's own saves: the kinds of places they
 * keep most (a cafe person gets Coffee), plus Local and Comedy. Never empty.
 */
function defaultInterests(userId) {
  return defaultInterestsCache.get(userId, () => readDefaultInterests(userId));
}

// Someone who never picked interests had their saves re-read (up to 500) for
// every page; what they save changes slowly, so the answer is kept a while
const defaultInterestsCache = sharedCache({ ttlMs: 30 * 60 * 1000, max: 2000 });

async function readDefaultInterests(userId) {
  const snap = await db().collection(COLLECTIONS.PLACES).where('addedBy', '==', userId).select('category', 'deletedAt').limit(500).get();
  const counts = {};
  snap.docs.forEach((d) => {
    const data = d.data();
    if (data.deletedAt) return;
    const interest = interestForPlaceCategory(data.category);
    if (interest) counts[interest] = (counts[interest] || 0) + 1;
  });
  const fromSaves = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([id]) => id);
  return cleanInterests([...fromSaves, 'local', 'comedy', ...(fromSaves.length < 2 ? ['food', 'coffee', 'outdoors'] : [])]);
}

async function readProfile(userId) {
  const doc = await db().collection(PROFILES).doc(userId).get();
  return doc.exists ? doc.data() : null;
}

/** The Modify sheet: the list, what's picked (suggested the first time), the toggles. */
async function getInterests(userId) {
  const profile = await readProfile(userId);
  const chosen = !!(profile && Array.isArray(profile.interests));
  return {
    chosen,
    interests: chosen ? profile.interests : await defaultInterests(userId),
    nearMe: profile ? profile.nearMe !== false : true,
    familyOnly: profile ? profile.familyOnly === true : false,
    sound: profile ? profile.sound !== false : true,
    // Home opens on the reels instead of Activity (Wes, 2026-12-17). Kept on
    // the account so it survives a reinstall.
    homeFirst: profile ? profile.homeFirst === true : false,
    options: REEL_INTERESTS.map((i) => ({ id: i.id, title: i.title }))
  };
}

async function setInterests(userId, body = {}) {
  const interests = cleanInterests(body.interests);
  if (!Array.isArray(body.interests)) throw new ServiceError(400, 'interests_required', 'Pick at least one interest.');
  if (interests.length === 0) throw new ServiceError(400, 'interests_empty', 'Pick at least one interest.');
  const update = { interests, updatedAt: new Date().toISOString() };
  for (const key of ['nearMe', 'familyOnly', 'sound', 'homeFirst']) {
    if (typeof body[key] === 'boolean') update[key] = body[key];
  }
  await db().collection(PROFILES).doc(userId).set(update, { merge: true });
  return getInterests(userId);
}

// MARK: - Feed

/** Cursor: the keys already served this session (so pages never repeat). */
const encodeCursor = (keys) => Buffer.from(JSON.stringify({ x: keys.slice(-120) })).toString('base64url');
function decodeCursor(text) {
  if (!text) return [];
  try {
    const parsed = JSON.parse(Buffer.from(String(text), 'base64url').toString('utf8'));
    return Array.isArray(parsed.x) ? parsed.x.filter((k) => typeof k === 'string').slice(-120) : [];
  } catch (error) {
    return [];
  }
}

/** Catalog entries → ranker candidates. */
const youtubeCandidates = (catalog) => catalog.map((c) => ({
  key: `yt:${c.id}`, kind: 'youtube', videoId: c.id, title: c.t, channel: c.ci || c.ch, channelTitle: c.ch,
  durationSec: c.s, interests: c.i || [], familySafe: c.f, quality: c.q || 0, publishedAt: c.p,
  lat: c.la, lng: c.lo, elsewhere: c.e === 1, place: c.g ? { globalPlaceId: c.g, name: c.gn } : null
}));

/**
 * Friends' Moments → candidates, each placed where its save is (location and
 * kind of place from the save's cache), so a friend's cafe clip counts as
 * Coffee and as near you.
 */
function momentCandidates(userId) {
  return momentCandidatesCache.get(userId, () => readMomentCandidates(userId));
}

// Each page of one sitting used to re-read the person's whole network and its
// Moments. Kept per person (never shared between people) for two minutes: the
// pages of one sitting reuse it, and a new Moment or a block shows up within
// two minutes.
const momentCandidatesCache = sharedCache({ ttlMs: 2 * 60 * 1000, max: 1000 });

async function readMomentCandidates(userId) {
  const { videos, userDoc } = await visibleNetworkMoments(userId, { need: MOMENT_POOL });
  // Your own Moments aren't news to you; a pasted TikTok/Instagram link would
  // need a second web player inside a YouTube stream, so those stay in Moments
  const pool = videos.filter((v) => v.userId !== userId && v.videoType !== 'embedded').slice(0, MOMENT_POOL);
  const placeIds = [...new Set(pool.map((v) => v.placeId).filter(Boolean))];
  const saves = new Map();
  for (let i = 0; i < placeIds.length; i += 300) {
    const docs = await db().getAll(...placeIds.slice(i, i + 300).map((id) => db().collection(COLLECTIONS.PLACES).doc(id)));
    docs.forEach((d) => { if (d.exists) saves.set(d.id, d.data()); });
  }
  const candidates = pool.map((v) => {
    const save = saves.get(v.placeId) || {};
    const coords = save.location && save.location.coordinates;
    const interest = interestForPlaceCategory(save.category);
    return {
      key: `m:${v.id}`, kind: 'moment', momentId: v.id, channel: `user:${v.userId}`,
      interests: interest ? [interest, 'local'] : ['local'],
      quality: Math.min(1, 0.5 + Math.log10((v.viewCount || 0) + 1) / 8),
      publishedAt: v.createdAt, familySafe: true,
      lat: Array.isArray(coords) ? coords[1] : undefined, lng: Array.isArray(coords) ? coords[0] : undefined,
      video: v
    };
  });
  return { candidates, userDoc };
}

const validOrigin = (lat, lng) => {
  const la = Number(lat);
  const lo = Number(lng);
  return Number.isFinite(la) && Number.isFinite(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180 && !(la === 0 && lo === 0)
    ? { lat: la, lng: lo } : null;
};

// Reels people in your network shared from Instagram, TikTok or YouTube (Wes,
// 2026-12-19). Only phones that say they can show them (`kinds=shared`) get
// them, so older builds never see a kind they can't decode. Up to this many
// the person hasn't seen yet lead the first page; seen ones stay on the
// "Shared by your network" screen. SHARED_REELS=false stops them, no release.
const SHARED_LEAD = 3;
const sharedEnabled = () => process.env.SHARED_REELS !== 'false';
const wantsShared = (kinds) => String(kinds || '').split(',').map((k) => k.trim()).includes('shared');

/** Pure (tested): the unseen, unhidden shared reels to lead a page with, as feed items. */
function sharedLeadItems(network, profile, excluded, max = SHARED_LEAD) {
  const seen = (profile && profile.seen) || {};
  const hidden = (profile && profile.hidden) || {};
  return network
    .filter((r) => !r.mine && !seen[`s:${r.key}`] && !hidden[`s:${r.key}`] && !excluded.has(`s:${r.key}`))
    .slice(0, max)
    .map((r) => ({ key: `s:${r.key}`, kind: 'shared', interests: [], distanceKm: null, why: 'network', shared: r }));
}

async function getFeed(userId, { lat, lng, cursor, session, limit = PAGE, kinds, rng = Math.random, now = Date.now() } = {}) {
  const pageSize = Math.max(1, Math.min(20, Number(limit) || PAGE));
  const withShared = sharedEnabled() && wantsShared(kinds) && !cursor;
  const [stored, catalog, moments, network] = await Promise.all([
    readProfile(userId), loadCatalog(), momentCandidates(userId),
    withShared ? sharedReels.networkSharedReels(userId, { sinceDays: 14, limit: 20 })
      .catch((e) => { console.warn(`⚠️ [reels] shared: ${e.message}`); return []; }) : []
  ]);
  const profile = stored && Array.isArray(stored.interests) ? stored : { ...(stored || {}), interests: await defaultInterests(userId) };
  const excluded = decodeCursor(cursor);
  // Few clips near this viewer: their city joins the next import (never waited on)
  const here = validOrigin(lat, lng);
  if (here && !cursor) noteViewerCity({ db: db(), origin: here, catalog, now }).catch(() => {});
  const page = rankPage({
    candidates: [...youtubeCandidates(catalog), ...moments.candidates],
    profile, origin: validOrigin(lat, lng), now, limit: pageSize, rng,
    session: parseSession(session), excluded
  });

  const pageMoments = page.filter((c) => c.kind === 'moment').map((c) => c.video);
  const decorated = pageMoments.length ? await decorateMoments(pageMoments, userId, moments.userDoc) : [];
  const momentById = new Map(decorated.map((m) => [m.id, m]));
  const items = page.map((c) => {
    const common = { key: c.key, kind: c.kind, interests: c.interests, distanceKm: c.distanceKm, why: c.why };
    if (c.kind === 'moment') return { ...common, moment: momentById.get(c.momentId) || null };
    return { ...common, videoId: c.videoId, title: c.title, channel: c.channelTitle, durationSec: c.durationSec, place: c.place };
  }).filter((i) => i.kind !== 'moment' || i.moment);
  // Second, not first: Reels still opens on a clip that plays by itself
  // (a shared Instagram reel waits for a tap, a TikTok opens TikTok)
  items.splice(Math.min(1, items.length), 0, ...sharedLeadItems(network, stored, new Set(excluded)));

  // Clips this person hearted come back hearted
  const ytIds = items.filter((i) => i.kind === 'youtube').map((i) => i.videoId);
  if (ytIds.length) {
    const likes = await db().getAll(...ytIds.map((id) => db().collection(LIKES).doc(`${userId}_${id}`)));
    const liked = new Set(likes.filter((d) => d.exists).map((d) => d.data().videoId));
    items.forEach((i) => { if (i.kind === 'youtube' && liked.has(i.videoId)) i.liked = true; });
  }

  return {
    items,
    cursor: encodeCursor([...excluded, ...items.map((i) => i.key)]),
    hasMore: items.length > 0,
    sound: profile.sound !== false
  };
}

// MARK: - Events

const bool = (v) => v === true;
const num = (v, max) => Math.max(0, Math.min(max, Number(v) || 0));

// yt:<clip>, m:<moment>, s:<platform>_<id> (a reel someone shared)
const EVENT_KEY = /^(yt:[A-Za-z0-9_-]{11}|m:[A-Za-z0-9_-]{1,64}|s:(instagram|tiktok|youtube)_[A-Za-z0-9_-]{1,64})$/;

/** Client events → the folder's shape (clamped; nothing trusted beyond its range). Pure. */
function cleanEvents(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_EVENTS).filter((e) => e && typeof e.key === 'string' && EVENT_KEY.test(e.key))
    .map((e) => ({
      key: e.key,
      kind: e.key.startsWith('yt:') ? 'youtube' : e.key.startsWith('s:') ? 'shared' : 'moment',
      interests: cleanInterests(e.interests).slice(0, 3),
      channel: typeof e.channel === 'string' ? e.channel.slice(0, 80) : null,
      dwellMs: num(e.dwellMs, 3600000), watchedMs: num(e.watchedMs, 3600000), durationMs: num(e.durationMs, 600000),
      completed: bool(e.completed), replays: num(e.replays, 20),
      liked: bool(e.liked), notForMe: bool(e.notForMe), hidden: bool(e.hidden), hideChannel: bool(e.hideChannel),
      reported: bool(e.reported), unplayable: bool(e.unplayable)
    }));
}

/**
 * Records a batch once (its id makes a retried send a no-op), folds it into
 * the person's learning, and adds to each clip's counters. The batch itself
 * is kept forever, by month.
 */
async function recordEvents(userId, { batchId, events } = {}, now = new Date()) {
  if (typeof batchId !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(batchId)) {
    throw new ServiceError(400, 'batch_id_required', 'A batch id is required.');
  }
  const clean = cleanEvents(events);
  if (!clean.length) return { recorded: 0, duplicate: false };
  const month = now.toISOString().slice(0, 7);
  const batchRef = db().collection(EVENTS).doc(userId).collection('months').doc(month).collection('batches').doc(batchId);
  try {
    await batchRef.create({ events: clean, createdAt: now.toISOString() });
  } catch (error) {
    if (/already exists/i.test(error.message)) return { recorded: 0, duplicate: true };
    throw error;
  }

  const profileRef = db().collection(PROFILES).doc(userId);
  let folded;
  await db().runTransaction(async (tx) => {
    const snap = await tx.get(profileRef);
    folded = foldEvents(snap.exists ? snap.data() : {}, clean, now);
    tx.set(profileRef, folded.profile, { merge: true });
  });

  // Shared clips: added up in memory and written every few seconds (reelClipCounters)
  await clipCounters.add(folded.clipDeltas, now.getTime()).catch((e) => console.warn(`⚠️ [reels] counters: ${e.message}`));
  if (folded.momentViews.length) {
    const writes = db().batch();
    for (const momentId of folded.momentViews) {
      writes.update(db().collection(COLLECTIONS.PLACE_VIDEOS).doc(momentId), { viewCount: FieldValue.increment(1) });
    }
    await writes.commit().catch((e) => console.warn(`⚠️ [reels] moment views: ${e.message}`));
  }
  return { recorded: clean.length, duplicate: false };
}

// MARK: - Account deletion and merge

/** A deleted account's interests, learning and watch history go with it. */
async function deleteReelData(uid) {
  const months = await db().collection(EVENTS).doc(uid).collection('months').get();
  let removed = 0;
  for (const month of months.docs) {
    const batches = await month.ref.collection('batches').get();
    for (let i = 0; i < batches.docs.length; i += 400) {
      const batch = db().batch();
      batches.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
    removed += batches.size;
    await month.ref.delete();
  }
  await db().collection(EVENTS).doc(uid).delete().catch(() => {});
  await db().collection(PROFILES).doc(uid).delete().catch(() => {});
  const likes = await db().collection(LIKES).where('userId', '==', uid).get();
  for (let i = 0; i < likes.docs.length; i += 400) {
    const batch = db().batch();
    likes.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
  return removed;
}

/**
 * Two accounts become one: the secondary's watch history moves under the
 * survivor (never dropped), and its interests are kept only if the survivor
 * never chose any.
 */
async function mergeReelData(secondaryId, primaryId) {
  let moved = 0;
  const months = await db().collection(EVENTS).doc(secondaryId).collection('months').get();
  for (const month of months.docs) {
    const batches = await month.ref.collection('batches').get();
    for (const doc of batches.docs) {
      const target = db().collection(EVENTS).doc(primaryId).collection('months').doc(month.id).collection('batches').doc(doc.id);
      await target.create(doc.data()).catch((e) => { if (!/already exists/i.test(e.message)) throw e; });
      moved++;
    }
  }
  const [mine, theirs] = await Promise.all([readProfile(primaryId), readProfile(secondaryId)]);
  if (theirs && !(mine && Array.isArray(mine.interests))) {
    await db().collection(PROFILES).doc(primaryId).set(theirs, { merge: true });
  }
  const likes = await db().collection(LIKES).where('userId', '==', secondaryId).get();
  for (const doc of likes.docs) {
    const data = doc.data();
    await db().collection(LIKES).doc(`${primaryId}_${data.videoId}`).set({ ...data, userId: primaryId }, { merge: true });
    moved++;
  }
  await deleteReelData(secondaryId);
  return moved;
}

/**
 * A clip someone shared (Wes, 2026-12-15: "share the video and bring the user
 * back to circles to watch it"): the clip as a feed item, so the app can put
 * it first in Reels for You, and who shared it. Only an active clip is handed
 * out; a hidden one (gone from YouTube, reported) answers 404. The sharer is
 * named only when they are a real, visible account.
 */
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
async function getSharedClip(videoId, { fromUserId } = {}) {
  const id = String(videoId || '');
  if (!VIDEO_ID.test(id)) throw new ServiceError(400, 'bad_clip', 'That clip link isn\'t valid.');
  const snap = await db().collection('reelClips').doc(id).get();
  const c = snap.exists ? snap.data() : null;
  if (!c || c.status !== 'active') throw new ServiceError(404, 'clip_gone', 'That clip isn\'t available anymore.');
  const item = {
    key: `yt:${id}`, kind: 'youtube', interests: c.interests || [], distanceKm: null, why: 'shared',
    videoId: id, title: c.title || null, channel: c.channelTitle || null, durationSec: c.durationSec || null,
    place: c.globalPlaceId ? { globalPlaceId: c.globalPlaceId, name: c.placeName || '' } : null
  };
  return { item, sharedBy: await sharerFor(fromUserId) };
}

/** The sharer's public name, or null (unknown, hidden or test account). */
async function sharerFor(fromUserId) {
  const uid = String(fromUserId || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 128);
  if (!uid) return null;
  try {
    const { isHiddenAccount } = require('../hiddenAccounts');
    const user = await db().collection(COLLECTIONS.USERS).doc(uid).get();
    if (!user.exists || isHiddenAccount(user.data())) return null;
    const name = String(user.data().displayName || '').trim();
    return name ? { id: uid, name } : null;
  } catch (error) {
    return null;
  }
}

/** Hearts a clip (idempotent). */
async function likeClip(userId, videoId) {
  const id = String(videoId || '');
  if (!VIDEO_ID.test(id)) throw new ServiceError(400, 'bad_clip', 'That clip isn\'t valid.');
  const clip = await db().collection('reelClips').doc(id).get();
  if (!clip.exists) throw new ServiceError(404, 'clip_gone', 'That clip isn\'t available anymore.');
  await db().collection(LIKES).doc(`${userId}_${id}`).set({ userId, videoId: id, likedAt: new Date().toISOString() }, { merge: true });
  return { liked: true };
}

/** Un-hearts a clip (idempotent). */
async function unlikeClip(userId, videoId) {
  const id = String(videoId || '');
  if (!VIDEO_ID.test(id)) throw new ServiceError(400, 'bad_clip', 'That clip isn\'t valid.');
  await db().collection(LIKES).doc(`${userId}_${id}`).delete();
  return { liked: false };
}

/**
 * The clips this person hearted, newest first, as feed items (only ones still
 * active). `before` (an ISO time) pages back.
 */
async function likedClips(userId, { before, limit = 30 } = {}) {
  const size = Math.max(1, Math.min(50, Number(limit) || 30));
  let query = db().collection(LIKES).where('userId', '==', userId).orderBy('likedAt', 'desc');
  if (before) query = query.startAfter(String(before));
  const likes = await query.limit(size).get();
  if (likes.empty) return { items: [], before: null };
  const clips = await db().getAll(...likes.docs.map((d) => db().collection('reelClips').doc(d.data().videoId)));
  const items = clips.filter((c) => c.exists && c.data().status === 'active').map((c) => {
    const v = c.data();
    return { key: `yt:${c.id}`, kind: 'youtube', interests: v.interests || [], distanceKm: null, why: 'liked', liked: true,
      videoId: c.id, title: v.title || null, channel: v.channelTitle || null, durationSec: v.durationSec || null,
      place: v.globalPlaceId ? { globalPlaceId: v.globalPlaceId, name: v.placeName || '' } : null };
  });
  const last = likes.docs[likes.docs.length - 1].data().likedAt;
  return { items, before: likes.size === size ? last : null };
}

module.exports = {
  _resetCaches: () => { defaultInterestsCache.clear(); momentCandidatesCache.clear(); clipCounters._reset(); },
  deleteReelData, mergeReelData,
  getInterests, setInterests, defaultInterests, getFeed, recordEvents, cleanEvents, sharedLeadItems, wantsShared, getSharedClip, sharerFor, likeClip, unlikeClip, likedClips, LIKES,
  encodeCursor, decodeCursor, youtubeCandidates, PROFILES, EVENTS, INTEREST_IDS
};
